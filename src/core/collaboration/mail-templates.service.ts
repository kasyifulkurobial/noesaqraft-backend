import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { lockNames, sameName } from '../../common/unique-name';
import { assertActorCompanyAccess } from '../../common/company-scope';
import type {
  CreateMailTemplateInput,
  MailTemplateDto,
  UpdateMailTemplateInput,
} from '@nusa-erp/core-manifest';

export interface MailTemplateActor {
  tenantId: string;
  companyId: string;
  userId?: string;
  isSystemAdmin?: boolean;
}

/**
 * Shared email templates (`mail.template` in Odoo `mail` module): independent of Sales so Invoicing, Products,
 * CRM, and Sales all share a single template store.
 */
@Injectable()
export class MailTemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  private toDto(t: any): MailTemplateDto {
    return {
      id: t.id,
      companyId: t.companyId ?? null,
      companyName: t.company?.name ?? null,
      name: t.name,
      model: t.model,
      subject: t.subject,
      body: t.body,
      isActive: Boolean(t.isActive),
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
        ...(model ? { model } : {}),
      },
      orderBy: [{ name: 'asc' }],
      include: { company: { select: { name: true } } },
    });
    return rows.map((r) => this.toDto(r));
  }

  async getById(actor: MailTemplateActor, id: string): Promise<MailTemplateDto> {
    const row = await this.prisma.mailTemplate.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      include: { company: { select: { name: true } } },
    });
    if (!row) throw new NotFoundException('Email template not found');
    return this.toDto(row);
  }

  async create(actor: MailTemplateActor, dto: CreateMailTemplateInput): Promise<MailTemplateDto> {
    const name = dto.name?.trim();
    const subject = dto.subject?.trim();
    const body = dto.body?.trim();
    if (!name) throw new BadRequestException('Template name is required');
    if (!subject) throw new BadRequestException('Email subject is required');
    if (!body) throw new BadRequestException('Email body is required');

    const resolvedCompanyId = dto.companyId === undefined ? actor.companyId : dto.companyId;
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
        },
        include: { company: { select: { name: true } } },
      });
    });
    return this.toDto(created);
  }

  async update(actor: MailTemplateActor, id: string, dto: UpdateMailTemplateInput): Promise<MailTemplateDto> {
    const existing = await this.getById(actor, id);
    if (existing.companyId === null && actor.userId && actor.isSystemAdmin === false) {
      throw new BadRequestException('Only a system administrator can modify a tenant-wide email template');
    }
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
        },
        include: { company: { select: { name: true } } },
      });
    });
    return this.toDto(updated);
  }

  async delete(actor: MailTemplateActor, id: string): Promise<{ deleted: true; id: string }> {
    const existing = await this.getById(actor, id);
    if (existing.companyId === null && actor.userId && actor.isSystemAdmin === false) {
      throw new BadRequestException('Only a system administrator can delete a tenant-wide email template');
    }
    await this.prisma.mailTemplate.delete({ where: { id } });
    return { deleted: true, id };
  }
}
