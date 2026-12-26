import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { assertCompanyUser } from '../modules/company-users';
import { DATA_URI, MAX_FILE_DATA_LENGTH } from './chatter.service';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { lockNames, sameName } from '../../common/unique-name';
import { assertActorCompanyAccess } from '../../common/company-scope';
import type {
  CreateMailTemplateInput,
  MailTemplateAttachmentDto,
  MailTemplateDto,
  UpdateMailTemplateInput,
} from '@nusa-erp/core-manifest';

/** `documentType` of template files in the attachment table. Not listed in collaboration-access, so the chatter endpoints refuse it. */
export const MAIL_TEMPLATE_DOCUMENT = 'MAIL_TEMPLATE';

/**
 * "res.partner" templates are the customer reminders of the follow-ups. The store is shared with Sales, Products and CRM, so
 * their rights must not be enough to change what is sent to customers. An actor without permissions counts as having none.
 */
const REMINDER_MODEL = 'res.partner';
const REMINDER_MANAGE = ['invoicing.manage', 'accounting.followups.manage'];

function assertMayChange(actor: MailTemplateActor, ...models: Array<string | undefined>) {
  if (!models.includes(REMINDER_MODEL) || actor.isSystemAdmin) return;
  if (!actor.permissions?.some((p) => REMINDER_MANAGE.includes(p))) {
    throw new ForbiddenException('Changing reminder email templates needs the right to manage follow-ups');
  }
}

/** Templates with an owner are for that user and administrators */
const visibleTo = (actor: MailTemplateActor): Prisma.MailTemplateWhereInput =>
  actor.isSystemAdmin ? {} : { OR: [{ ownerId: null }, { ownerId: actor.userId ?? null }] };

export interface MailTemplateActor {
  tenantId: string;
  companyId: string;
  userId?: string;
  isSystemAdmin?: boolean;
  permissions?: string[];
}

/**
 * Shared email templates (`mail.template` in Odoo `mail` module): independent of Sales so Invoicing, Products,
 * CRM, and Sales all share a single template store.
 */
@Injectable()
export class MailTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private log(actor: MailTemplateActor, what: string, id: string, payload: Record<string, unknown> = {}) {
    return this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: `mail-template.${what}`, entity: 'MailTemplate', entityId: id, payload });
  }

  private async ownerNames(ownerIds: Array<string | null>) {
    const ids = ownerIds.filter((v): v is string => Boolean(v));
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }) : [];
    return new Map(users.map((u) => [u.id, u.fullName]));
  }

  private toDto(t: any, owners = new Map<string, string>()): MailTemplateDto {
    return {
      id: t.id,
      companyId: t.companyId ?? null,
      companyName: t.company?.name ?? null,
      name: t.name,
      model: t.model,
      subject: t.subject,
      body: t.body,
      isActive: Boolean(t.isActive),
      description: t.description ?? null,
      ownerId: t.ownerId ?? null,
      ownerName: t.ownerId ? owners.get(t.ownerId) ?? null : null,
      canReset: t.originalBody != null,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    };
  }

  private assertCompanyOwned(tx: Prisma.TransactionClient, actor: MailTemplateActor, companyId?: string | null) {
    return assertActorCompanyAccess(tx, actor, companyId, { allowNull: true, resourceLabel: 'email templates' });
  }

  private async assertNameFree(tx: Prisma.TransactionClient, tenantId: string, name: string, exceptId?: string) {
    await lockNames(tx, 'mail-template', tenantId);
    const clash = await tx.mailTemplate.findFirst({
      where: {
        tenantId,
        name: sameName(name),
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw new ConflictException(`Email template "${name}" already exists`);
  }

  async list(actor: MailTemplateActor, model?: string): Promise<MailTemplateDto[]> {
    const rows = await this.prisma.mailTemplate.findMany({
      where: {
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
        AND: visibleTo(actor),
        ...(model ? { model } : {}),
      },
      orderBy: [{ name: 'asc' }],
      include: { company: { select: { name: true } } },
    });
    const owners = await this.ownerNames(rows.map((r) => r.ownerId));
    return rows.map((r) => this.toDto(r, owners));
  }

  async getById(actor: MailTemplateActor, id: string): Promise<MailTemplateDto> {
    const row = await this.prisma.mailTemplate.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
        AND: visibleTo(actor),
      },
      include: { company: { select: { name: true } } },
    });
    if (!row) throw new NotFoundException('Email template not found');
    return this.toDto(row, await this.ownerNames([row.ownerId]));
  }

  async create(actor: MailTemplateActor, dto: CreateMailTemplateInput): Promise<MailTemplateDto> {
    const name = dto.name?.trim();
    const subject = dto.subject?.trim();
    const body = dto.body?.trim();
    if (!name) throw new BadRequestException('Template name is required');
    if (!subject) throw new BadRequestException('Email subject is required');
    if (!body) throw new BadRequestException('Email body is required');

    assertMayChange(actor, dto.model?.trim());
    const resolvedCompanyId = dto.companyId === undefined ? actor.companyId : dto.companyId;
    if (dto.ownerId) await assertCompanyUser(this.prisma, actor.tenantId, actor.companyId, dto.ownerId, 'The owner');
    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertCompanyOwned(tx, actor, resolvedCompanyId);
      await this.assertNameFree(tx, actor.tenantId, name);
      return tx.mailTemplate.create({
        data: {
          tenantId: actor.tenantId,
          companyId: resolvedCompanyId,
          name,
          model: dto.model?.trim() || 'sales.order',
          subject,
          body,
          isActive: dto.isActive ?? true,
          description: dto.description?.trim() || null,
          ownerId: dto.ownerId || null,
        },
        include: { company: { select: { name: true } } },
      });
    });
    await this.log(actor, 'created', created.id, { name });
    return this.toDto(created, await this.ownerNames([created.ownerId]));
  }

  async update(actor: MailTemplateActor, id: string, dto: UpdateMailTemplateInput): Promise<MailTemplateDto> {
    const existing = await this.getById(actor, id);
    if (existing.companyId === null && actor.userId && actor.isSystemAdmin === false) {
      throw new BadRequestException('Only a system administrator can modify a tenant-wide email template');
    }
    assertMayChange(actor, existing.model, dto.model?.trim());
    if (dto.ownerId && dto.ownerId !== existing.ownerId) await assertCompanyUser(this.prisma, actor.tenantId, actor.companyId, dto.ownerId, 'The owner');
    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.companyId !== undefined) {
        await this.assertCompanyOwned(tx, actor, dto.companyId);
      }
      if (dto.name !== undefined) {
        const trimmed = dto.name.trim();
        if (!trimmed) throw new BadRequestException('Template name is required');
        await this.assertNameFree(tx, actor.tenantId, trimmed, id);
      }
      return tx.mailTemplate.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.model !== undefined ? { model: dto.model.trim() || 'sales.order' } : {}),
          ...(dto.subject !== undefined ? { subject: dto.subject.trim() } : {}),
          ...(dto.body !== undefined ? { body: dto.body.trim() } : {}),
          ...(dto.companyId !== undefined ? { companyId: dto.companyId } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
          ...(dto.ownerId !== undefined ? { ownerId: dto.ownerId || null } : {}),
        },
        include: { company: { select: { name: true } } },
      });
    });
    await this.log(actor, 'updated', id, { ...dto });
    return this.toDto(updated, await this.ownerNames([updated.ownerId]));
  }

  async delete(actor: MailTemplateActor, id: string): Promise<{ deleted: true; id: string }> {
    const existing = await this.getById(actor, id);
    if (existing.companyId === null && actor.userId && actor.isSystemAdmin === false) {
      throw new BadRequestException('Only a system administrator can delete a tenant-wide email template');
    }
    assertMayChange(actor, existing.model);
    const level = await this.prisma.dunningLevel.findFirst({ where: { mailTemplateId: id }, select: { name: true } });
    if (level) throw new ConflictException(`Follow-up level "${level.name}" uses this template. Choose another template there first.`);
    await this.prisma.$transaction([
      this.prisma.chatterAttachment.deleteMany({ where: { tenantId: actor.tenantId, documentType: MAIL_TEMPLATE_DOCUMENT, documentId: id } }),
      this.prisma.mailTemplate.delete({ where: { id } }),
    ]);
    await this.log(actor, 'deleted', id, { name: existing.name });
    return { deleted: true, id };
  }

  /** Puts back the text a system template was created with */
  async reset(actor: MailTemplateActor, id: string): Promise<MailTemplateDto> {
    await this.getById(actor, id);
    const row = await this.prisma.mailTemplate.findUniqueOrThrow({ where: { id } });
    if (row.originalSubject == null || row.originalBody == null) throw new BadRequestException('This template has no original text to go back to');
    return this.update(actor, id, { subject: row.originalSubject, body: row.originalBody });
  }

  // ---------------------------------------------------------------
  // FILES sent along with every email of the template
  // ---------------------------------------------------------------

  private attachmentsOf(actor: MailTemplateActor, id: string) {
    return { tenantId: actor.tenantId, companyId: actor.companyId, documentType: MAIL_TEMPLATE_DOCUMENT, documentId: id };
  }

  async listAttachments(actor: MailTemplateActor, id: string): Promise<MailTemplateAttachmentDto[]> {
    await this.getById(actor, id);
    return this.prisma.chatterAttachment.findMany({
      where: this.attachmentsOf(actor, id),
      select: { id: true, fileName: true, fileSize: true, mimeType: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async getAttachment(actor: MailTemplateActor, id: string, attachmentId: string) {
    await this.getById(actor, id);
    const file = await this.prisma.chatterAttachment.findFirst({
      where: { ...this.attachmentsOf(actor, id), id: attachmentId },
      select: { id: true, fileName: true, fileSize: true, mimeType: true, fileData: true },
    });
    if (!file) throw new NotFoundException('Attachment not found');
    return file;
  }

  async addAttachment(actor: MailTemplateActor, id: string, dto: { fileName: string; fileData: string; fileSize?: number }): Promise<MailTemplateAttachmentDto> {
    assertMayChange(actor, (await this.getById(actor, id)).model);
    if (!actor.userId) throw new BadRequestException('No user in your session');
    if (!DATA_URI.test(dto.fileData)) throw new BadRequestException('The file must be a document or an image (PDF, Office, PNG, JPG, …)');
    const held = await this.prisma.chatterAttachment.findMany({ where: this.attachmentsOf(actor, id), select: { fileData: true } });
    // Everything goes into one email: keep the total within what mail servers accept
    if (held.reduce((sum, f) => sum + f.fileData.length, dto.fileData.length) > MAX_FILE_DATA_LENGTH) {
      throw new BadRequestException('The attachments of a template can be about 5 MB together');
    }
    const created = await this.prisma.chatterAttachment.create({
      data: {
        ...this.attachmentsOf(actor, id),
        fileName: dto.fileName.trim().slice(0, 255),
        fileSize: Math.max(0, Math.floor(dto.fileSize ?? 0)),
        // The type is read from the file itself, not from what the client says
        mimeType: dto.fileData.slice(5, dto.fileData.indexOf(';')),
        fileData: dto.fileData,
        uploadedById: actor.userId,
      },
      select: { id: true, fileName: true, fileSize: true, mimeType: true },
    });
    await this.log(actor, 'attachment-added', id, { fileName: created.fileName });
    return created;
  }

  async deleteAttachment(actor: MailTemplateActor, id: string, attachmentId: string): Promise<{ deleted: true; id: string }> {
    assertMayChange(actor, (await this.getById(actor, id)).model);
    const file = await this.getAttachment(actor, id, attachmentId);
    await this.prisma.chatterAttachment.delete({ where: { id: file.id } });
    await this.log(actor, 'attachment-removed', id, { fileName: file.fileName });
    return { deleted: true, id: file.id };
  }
}
