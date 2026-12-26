import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { DunningLevelDto, FollowUpInvoiceDto, FollowUpLogDto, FollowUpOptionsDto, FollowUpPartnerDto } from '@nusa-erp/core-manifest';
import { jakartaDay } from '../../common/date-range';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { MailService } from '../../common/mail/mail.service';
import { PdfService } from '../../common/pdf/pdf.service';
import { unpackFile } from '../../common/uploads';
import { CompanyProfileService } from '../../core/companies/company-profile.service';
import { assertCompanyUser, companyUsers } from '../../core/modules/company-users';
import { ActivitiesService } from '../../core/collaboration/activities.service';
import { MailTemplatesService, MAIL_TEMPLATE_DOCUMENT } from '../../core/collaboration/mail-templates.service';
import { InvoicingPdfService } from '../invoicing/invoicing-pdf.service';
import type { AccountingActor } from './accounts.service';
import type { SendFollowUpDto, UpdateDunningLevelDto } from './dto/analytic.dto';

const DAY_MS = 86_400_000;
/** "Applies to" of the reminder templates: the customer */
const TEMPLATE_MODEL = 'res.partner';
const letterName = (sequence: number, partner: string) => `Surat-Pengingat-${sequence}-${partner.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40)}.pdf`;
const idr = (n: number) => `Rp ${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(n)}`;
const idDate = (d: Date) => d.toLocaleDateString('id-ID', { year: 'numeric', month: 'long', day: 'numeric' });

/** Printed and emailed reminders stay Indonesian; placeholders: {{partner}} {{company}} {{amount}} {{invoices}} */
const DEFAULT_LEVELS = [
  {
    sequence: 1,
    name: 'Reminder',
    delayDays: 1,
    subject: 'Pengingat pembayaran faktur jatuh tempo',
    body: 'Yth. {{partner}},\n\nKami mengingatkan bahwa faktur berikut telah melewati jatuh tempo dengan total {{amount}}:\n\n{{invoices}}\n\nBila pembayaran sudah dilakukan, mohon abaikan pesan ini. Terima kasih.\n\nHormat kami,\n{{company}}',
  },
  {
    sequence: 2,
    name: 'Urgent',
    delayDays: 15,
    subject: 'PENTING: Faktur belum dibayar melewati jatuh tempo',
    body: 'Yth. {{partner}},\n\nHingga hari ini kami belum menerima pembayaran atas faktur berikut dengan total {{amount}}:\n\n{{invoices}}\n\nMohon segera lakukan pembayaran atau hubungi kami bila ada kendala.\n\nHormat kami,\n{{company}}',
  },
  {
    sequence: 3,
    name: 'Final Notice',
    delayDays: 30,
    subject: 'PERINGATAN TERAKHIR: Tunggakan pembayaran faktur',
    body: 'Yth. {{partner}},\n\nIni adalah peringatan terakhir. Faktur berikut dengan total {{amount}} masih belum dilunasi:\n\n{{invoices}}\n\nBila tidak ada pembayaran dalam waktu dekat, kami akan menempuh langkah penagihan lebih lanjut.\n\nHormat kami,\n{{company}}',
  },
];

/** Customer payment follow-ups: overdue invoices per customer, the reminder levels, a log of what was sent. */
@Injectable()
export class FollowUpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly pdf: PdfService,
    private readonly companyProfile: CompanyProfileService,
    private readonly activities: ActivitiesService,
    private readonly invoicePdfs: InvoicingPdfService,
    private readonly mailTemplates: MailTemplatesService,
  ) {}

  private readonly logger = new Logger(FollowUpsService.name);

  async listLevels(actor: AccountingActor): Promise<DunningLevelDto[]> {
    const count = await this.prisma.dunningLevel.count({ where: { companyId: actor.companyId } });
    if (count === 0) {
      await this.prisma.dunningLevel.createMany({
        data: DEFAULT_LEVELS.map((l) => ({ ...l, tenantId: actor.tenantId, companyId: actor.companyId })),
        skipDuplicates: true,
      });
    }
    await this.linkTemplates(actor);
    const levels = await this.prisma.dunningLevel.findMany({
      where: { companyId: actor.companyId },
      orderBy: [{ delayDays: 'asc' }, { sequence: 'asc' }],
      include: { mailTemplate: { select: { name: true, subject: true, body: true } } },
    });
    const typeIds = levels.map((l) => l.activityTypeId).filter((v): v is string => Boolean(v));
    const types = typeIds.length ? await this.prisma.activityType.findMany({ where: { id: { in: typeIds }, companyId: actor.companyId }, select: { id: true, name: true } }) : [];
    // Levels are numbered by their delay, as in Odoo: the stored sequence only keeps rows unique
    return levels.map((l, i) => toLevelDto(l, i + 1, types.find((t) => t.id === l.activityTypeId)?.name ?? null));
  }

  /** A level without an email template gets one made from its own text (new companies, and levels from before templates). */
  private async linkTemplates(actor: AccountingActor) {
    const where = { companyId: actor.companyId, mailTemplateId: null };
    if (!(await this.prisma.dunningLevel.count({ where }))) return;
    await this.withLevelLock(actor, async (tx) => {
      for (const level of await tx.dunningLevel.findMany({ where, orderBy: { delayDays: 'asc' } })) {
        const base = `Follow-up: ${level.name}`;
        let name = base;
        for (let i = 2; await tx.mailTemplate.findFirst({ where: { tenantId: actor.tenantId, name }, select: { id: true } }); i++) name = `${base} (${i})`;
        const original = DEFAULT_LEVELS.find((d) => d.name === level.name);
        const template = await tx.mailTemplate.create({
          data: {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            name,
            model: TEMPLATE_MODEL,
            subject: level.subject,
            body: level.body,
            originalSubject: original?.subject ?? level.subject,
            originalBody: original?.body ?? level.body,
          },
        });
        await tx.dunningLevel.update({ where: { id: level.id }, data: { mailTemplateId: template.id } });
      }
    });
  }

  async options(actor: AccountingActor): Promise<FollowUpOptionsDto> {
    const [users, types] = await Promise.all([
      companyUsers(this.prisma, actor.tenantId, actor.companyId),
      this.activities.listActivityTypes({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId ?? '' }),
    ]);
    return { users, activityTypes: types.map((t) => ({ id: t.id, name: t.name })) };
  }

  async createLevel(actor: AccountingActor, dto: UpdateDunningLevelDto): Promise<DunningLevelDto> {
    if (!dto.name?.trim() || dto.delayDays === undefined) throw new BadRequestException('Enter a description and the number of days after the due date');
    await this.listLevels(actor); // the default levels exist before the first own one
    const data = await this.levelData(actor, dto);
    const created = await this.withLevelLock(actor, async (tx) => {
      await this.assertDelayFree(tx, actor, dto.delayDays!);
      const last = await tx.dunningLevel.aggregate({ where: { companyId: actor.companyId }, _max: { sequence: true } });
      return tx.dunningLevel.create({
        data: {
          subject: DEFAULT_LEVELS[0]!.subject,
          body: DEFAULT_LEVELS[0]!.body,
          ...data,
          name: dto.name!.trim(),
          delayDays: dto.delayDays!,
          sequence: (last._max.sequence ?? 0) + 1,
          tenantId: actor.tenantId,
          companyId: actor.companyId,
        },
      });
    });
    await this.auditLevel(actor, 'created', created.id, dto);
    return (await this.listLevels(actor)).find((l) => l.id === created.id)!;
  }

  async updateLevel(actor: AccountingActor, id: string, dto: UpdateDunningLevelDto): Promise<DunningLevelDto> {
    const current = (await this.listLevels(actor)).find((l) => l.id === id);
    if (!current) throw new NotFoundException('Follow-up level not found');
    const data = await this.levelData(actor, dto, current);
    await this.withLevelLock(actor, async (tx) => {
      if (dto.delayDays !== undefined) await this.assertDelayFree(tx, actor, dto.delayDays, id);
      await tx.dunningLevel.update({ where: { id }, data });
    });
    await this.auditLevel(actor, 'updated', id, dto);
    return (await this.listLevels(actor)).find((l) => l.id === id)!;
  }

  async deleteLevel(actor: AccountingActor, id: string): Promise<{ deleted: true; id: string }> {
    const levels = await this.listLevels(actor);
    if (!levels.some((l) => l.id === id)) throw new NotFoundException('Follow-up level not found');
    // With none left the default levels would come back on the next read
    if (levels.length === 1) throw new BadRequestException('Keep at least one follow-up level: switch it off instead');
    if (await this.prisma.dunningLog.count({ where: { levelId: id } })) {
      throw new ConflictException('This level was used in reminders and cannot be deleted. Archive it instead.');
    }
    await this.prisma.dunningLevel.delete({ where: { id } });
    await this.auditLevel(actor, 'deleted', id, {});
    return { deleted: true, id };
  }

  /** The fields to store, with every reference checked against this company */
  private async levelData(actor: AccountingActor, dto: UpdateDunningLevelDto, current?: DunningLevelDto) {
    const createActivity = dto.createActivity ?? current?.createActivity ?? false;
    const activityTypeId = dto.activityTypeId !== undefined ? dto.activityTypeId : current?.activityTypeId ?? null;
    if (createActivity && !activityTypeId) throw new BadRequestException('Choose the activity type to schedule');
    if (dto.activityTypeId) {
      const type = await this.prisma.activityType.findFirst({ where: { id: dto.activityTypeId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
      if (!type) throw new BadRequestException('The activity type was not found');
    }
    if (dto.mailTemplateId && dto.mailTemplateId !== current?.mailTemplateId) {
      const template = await this.mailTemplates.getById({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId ?? undefined, isSystemAdmin: actor.isSystemAdmin }, dto.mailTemplateId);
      if (template.model !== TEMPLATE_MODEL) throw new BadRequestException('Choose an email template that applies to contacts');
    }
    if (dto.activityUserId) await assertCompanyUser(this.prisma, actor.tenantId, actor.companyId, dto.activityUserId, 'The responsible user');
    for (const userId of dto.followerIds ?? []) await assertCompanyUser(this.prisma, actor.tenantId, actor.companyId, userId, 'A follower');
    // A validated DTO carries every property, unset ones as undefined: those must not hide the defaults of a new level
    const set = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)) as UpdateDunningLevelDto;
    return { ...set, ...(set.name !== undefined ? { name: set.name.trim() } : {}) };
  }

  private withLevelLock<T>(actor: AccountingActor, run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`dunning-levels:${actor.companyId}`}))`;
      return run(tx);
    });
  }

  private async assertDelayFree(tx: Prisma.TransactionClient, actor: AccountingActor, delayDays: number, exceptId?: string) {
    const clash = await tx.dunningLevel.findFirst({ where: { companyId: actor.companyId, delayDays, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } });
    if (clash) throw new BadRequestException(`"${clash.name}" already uses ${delayDays} days: each level needs its own number of days`);
  }

  private auditLevel(actor: AccountingActor, what: string, id: string, dto: UpdateDunningLevelDto) {
    return this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: `accounting.follow-up-level.${what}`, entity: 'DunningLevel', entityId: id, payload: { ...dto } });
  }

  async list(actor: AccountingActor, search?: string): Promise<FollowUpPartnerDto[]> {
    const [levels, invoices] = await Promise.all([this.listLevels(actor), this.overdueInvoices(actor)]);
    const active = levels.filter((l) => l.isActive);
    const byPartner = new Map<string, typeof invoices>();
    for (const inv of invoices) byPartner.set(inv.partnerId, [...(byPartner.get(inv.partnerId) ?? []), inv]);

    const partnerIds = Array.from(byPartner.keys());
    const [partners, logs] = await Promise.all([
      this.prisma.contact.findMany({ where: { id: { in: partnerIds } }, select: { id: true, name: true, email: true } }),
      this.prisma.dunningLog.findMany({ where: { companyId: actor.companyId, partnerId: { in: partnerIds } }, orderBy: { sentAt: 'desc' } }),
    ]);
    const partnerOf = new Map(partners.map((p) => [p.id, p]));
    // A customer whose open credit (a payment ahead or over) covers what is overdue is not chased
    const payments = await this.prisma.payment.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, status: 'POSTED', partnerType: 'CUSTOMER', direction: 'INBOUND', partnerId: { in: partnerIds } },
      select: { partnerId: true, amount: true, allocations: { where: { status: 'ACTIVE' }, select: { amount: true } } },
    });
    const creditOf = new Map<string, number>();
    for (const p of payments) {
      const open = Number(p.amount) - p.allocations.reduce((s, a) => s + Number(a.amount), 0);
      if (open > 0) creditOf.set(p.partnerId, (creditOf.get(p.partnerId) ?? 0) + open);
    }
    const lastOf = new Map<string, (typeof logs)[number]>();
    for (const l of logs) if (!lastOf.has(l.partnerId)) lastOf.set(l.partnerId, l);

    const rows: FollowUpPartnerDto[] = [];
    for (const [partnerId, list] of byPartner) {
      const partner = partnerOf.get(partnerId);
      const name = partner?.name ?? list[0]!.partnerNameSnapshot;
      if (search && !name.toLowerCase().includes(search.toLowerCase())) continue;
      if ((creditOf.get(partnerId) ?? 0) >= list.reduce((s, i) => s + i.amountDue, 0)) continue;
      const oldest = Math.max(...list.map((i) => i.daysOverdue));
      const suggested = [...active].reverse().find((l) => l.delayDays <= oldest) ?? null;
      const last = lastOf.get(partnerId);
      rows.push({
        partnerId,
        partnerName: name,
        email: partner?.email ?? null,
        overdueAmount: list.reduce((s, i) => s + i.amountDue, 0),
        oldestDaysOverdue: oldest,
        invoiceCount: list.length,
        suggestedLevel: suggested ? { id: suggested.id, name: suggested.name, sequence: suggested.sequence } : null,
        lastReminder: last ? { levelName: last.levelName, sentAt: last.sentAt.toISOString() } : null,
        invoices: list.map(({ partnerId: _p, partnerNameSnapshot: _n, ...inv }) => inv).sort((a, b) => b.daysOverdue - a.daysOverdue),
      });
    }
    return rows.sort((a, b) => b.oldestDaysOverdue - a.oldestDaysOverdue);
  }

  async send(actor: AccountingActor, partnerId: string, dto: SendFollowUpDto): Promise<FollowUpLogDto> {
    const row = (await this.list(actor)).find((r) => r.partnerId === partnerId);
    if (!row) throw new BadRequestException('This customer has no overdue invoices');

    const levels = await this.listLevels(actor);
    const level = dto.levelId ? levels.find((l) => l.id === dto.levelId) : levels.find((l) => l.id === row.suggestedLevel?.id);
    if (!level) throw new BadRequestException(dto.levelId ? 'Follow-up level not found' : 'No follow-up level applies yet: the oldest invoice is not overdue long enough');
    if (!level.isActive) throw new BadRequestException('This follow-up level is inactive');
    const byEmail = !dto.recordOnly;
    if (byEmail && !level.sendEmail) throw new BadRequestException(`Email is not switched on for the "${level.name}" level. Record the reminder instead.`);
    if (byEmail && !row.email) throw new BadRequestException('The customer has no email address. Add one, or record the reminder without sending.');
    return this.deliver(actor, row, level, byEmail, Boolean(dto.sendAgain));
  }

  /** Levels marked Automatic: each is sent once to a customer for the invoices that are overdue now. Returns how many went out. */
  async runAutomatic(actor: AccountingActor): Promise<number> {
    const levels = await this.listLevels(actor);
    let sent = 0;
    // Customers reminded by hand, or not before a later day
    const skipped = new Set((await this.prisma.contact.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId, OR: [{ followUpMode: 'MANUAL' }, { nextFollowUpDate: { gt: jakartaDay() } }] }, select: { id: true } })).map((c) => c.id));
    for (const row of await this.list(actor)) {
      if (skipped.has(row.partnerId)) continue;
      const level = levels.find((l) => l.id === row.suggestedLevel?.id);
      if (!level?.isAutomatic) continue;
      if (level.sendEmail && (!row.email || !this.mail.isConfigured())) continue;
      // Rows list the oldest invoice first: a reminder of this level since its due date means it was already sent
      const since = new Date(row.invoices[0]!.dueDate);
      if (await this.prisma.dunningLog.count({ where: { companyId: actor.companyId, partnerId: row.partnerId, levelId: level.id, sentAt: { gte: since } } })) continue;
      try {
        await this.deliver(actor, row, level, level.sendEmail, false);
        sent++;
      } catch (err) {
        this.logger.warn(`Automatic reminder to ${row.partnerName} not sent: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return sent;
  }

  private async deliver(actor: AccountingActor, row: FollowUpPartnerDto, level: DunningLevelDto, byEmail: boolean, sendAgain: boolean): Promise<FollowUpLogDto> {
    const { partnerId } = row;
    const { fill, letter } = await this.compose(actor, row, level);

    // The reminder is claimed (logged) before the email goes out: the "already sent" check and the log row are written together
    // under a lock per customer and level, so two clicks at once cannot both pass the check and send twice. Nothing holds the
    // transaction while the email is sent.
    const log = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`dunning:${actor.companyId}:${partnerId}:${level.id}`}))`;
      if (!sendAgain) {
        const recent = await tx.dunningLog.findFirst({
          where: { tenantId: actor.tenantId, companyId: actor.companyId, partnerId, levelId: level.id, sentAt: { gte: new Date(Date.now() - 7 * DAY_MS) } },
          orderBy: { sentAt: 'desc' },
          select: { sentAt: true },
        });
        if (recent) {
          throw new BadRequestException(`The "${level.name}" reminder was already sent to this customer on ${recent.sentAt.toISOString().slice(0, 10)}. Wait, choose the next level, or send it again on purpose.`);
        }
      }
      return tx.dunningLog.create({
        data: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          partnerId,
          levelId: level.id,
          levelName: level.name,
          overdueAmount: new Prisma.Decimal(row.overdueAmount),
          invoiceCount: row.invoiceCount,
          invoiceNumbers: row.invoices.map((i) => i.documentNumber).join(', ').slice(0, 2000),
          channel: byEmail ? 'EMAIL' : 'MANUAL',
          recipientEmail: byEmail ? row.email : null,
          createdById: actor.userId,
        },
      });
    });
    const channel = log.channel as 'EMAIL' | 'MANUAL';

    if (byEmail) {
      try {
        const files = level.mailTemplateId
          ? await this.prisma.chatterAttachment.findMany({
              where: { tenantId: actor.tenantId, companyId: actor.companyId, documentType: MAIL_TEMPLATE_DOCUMENT, documentId: level.mailTemplateId },
              select: { fileName: true, mimeType: true, fileData: true, content: true },
            })
          : [];
        // shortcut: the 20 oldest invoices are attached, so that the mail stays within what mail servers accept
        const invoices = level.attachInvoices ? await Promise.all(row.invoices.slice(0, 20).map((i) => this.invoicePdfs.invoicePdf(actor, i.id))) : [];
        const followers = level.followerIds.length
          ? await this.prisma.user.findMany({ where: { id: { in: level.followerIds }, tenantId: actor.tenantId, isActive: true, memberships: { some: { companyId: actor.companyId, isActive: true } } }, select: { email: true } })
          : [];
        await this.mail.sendDocumentEmail(
          { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId },
          {
            recipientEmail: row.email!,
            recipientName: row.partnerName,
            subject: fill(level.subject),
            bodyText: fill(level.body),
            documentType: 'FOLLOW_UP',
            documentId: partnerId,
            documentNumber: `FU-L${level.sequence}`,
            attachment: level.printLetter ? { buffer: letter, filename: letterName(level.sequence, row.partnerName) } : null,
            extraAttachments: [...invoices, ...(await Promise.all(files.map(async (f) => ({ filename: f.fileName, contentType: f.mimeType, buffer: await unpackFile(f) }))))],
            cc: followers.map((u) => u.email),
          },
        );
      } catch (err) {
        // The email did not go out: the claim is released so that the reminder can be sent again
        await this.prisma.dunningLog.delete({ where: { id: log.id } }).catch(() => undefined);
        throw err;
      }
    }
    await this.audit.log({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      userId: actor.userId,
      action: 'accounting.follow-up.sent',
      entity: 'DunningLog',
      entityId: log.id,
      payload: { partnerId, level: level.name, channel, overdueAmount: row.overdueAmount },
    });
    if (level.createActivity) await this.scheduleActivity(actor, row, level);
    return toLogDto(log, row.partnerName);
  }

  /** The reminder is already out: a problem here is logged, not reported as a failed reminder */
  private async scheduleActivity(actor: AccountingActor, row: FollowUpPartnerDto, level: DunningLevelDto) {
    try {
      let assignee = (await this.prisma.contact.findUnique({ where: { id: row.partnerId }, select: { followUpUserId: true } }))?.followUpUserId ?? level.activityUserId;
      if (!assignee) {
        const invoice = await this.prisma.invoice.findUnique({ where: { id: row.invoices[0]!.id }, select: { createdById: true, salesOrder: { select: { salespersonId: true } } } });
        assignee = invoice?.salesOrder?.salespersonId ?? invoice?.createdById ?? actor.userId;
      }
      if (!assignee || !level.activityTypeId) throw new Error('no responsible user or activity type');
      await this.activities.createActivity(
        { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId ?? assignee },
        {
          documentType: 'CONTACT',
          documentId: row.partnerId,
          documentNumber: row.partnerName,
          activityTypeId: level.activityTypeId,
          summary: level.activitySummary?.trim() || `${level.name}: follow up ${row.partnerName}`,
          note: level.activityNote,
          dueDate: new Date().toISOString().slice(0, 10),
          assignedToId: assignee,
        },
      );
    } catch (err) {
      this.logger.warn(`Follow-up activity for ${row.partnerName} not scheduled: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** The reminder letter as PDF (Indonesian), for the level given or the one the customer has reached. */
  async letter(actor: AccountingActor, partnerId: string, levelId?: string): Promise<{ buffer: Buffer; filename: string }> {
    const row = (await this.list(actor)).find((r) => r.partnerId === partnerId);
    if (!row) throw new BadRequestException('This customer has no overdue invoices');
    const levels = await this.listLevels(actor);
    const level = levelId ? levels.find((l) => l.id === levelId) : levels.find((l) => l.id === row.suggestedLevel?.id);
    if (!level) throw new BadRequestException(levelId ? 'Follow-up level not found' : 'No follow-up level applies yet');
    const { letter } = await this.compose(actor, row, level);
    return { buffer: letter, filename: letterName(level.sequence, row.partnerName) };
  }

  /** Filled email text and the PDF letter for one customer and level. */
  private async compose(actor: AccountingActor, row: FollowUpPartnerDto, level: DunningLevelDto) {
    const company = await this.companyProfile.documentHeader(actor.tenantId, actor.companyId);
    const invoiceLines = row.invoices.map((i) => `- ${i.documentNumber}, jatuh tempo ${idDate(new Date(i.dueDate))}, sisa ${idr(i.amountDue)}`).join('\n');
    const base = (t: string, invoices: string) =>
      t.replace(/{{partner}}/g, row.partnerName).replace(/{{company}}/g, company.name).replace(/{{amount}}/g, idr(row.overdueAmount)).replace(/{{invoices}}/g, invoices);
    const fill = (t: string) => base(t, invoiceLines);
    const letter = await this.pdf.generateReminderLetterPdf({
      company,
      recipientName: row.partnerName,
      dateLabel: idDate(new Date()),
      levelName: level.name,
      subject: base(level.subject, ''),
      bodyBefore: base(level.body.split('{{invoices}}')[0] ?? '', ''),
      bodyAfter: base(level.body.split('{{invoices}}').slice(1).join(''), ''),
      invoices: row.invoices.map((i) => ({ number: i.documentNumber, dueDate: idDate(new Date(i.dueDate)), daysOverdue: i.daysOverdue, amountDue: i.amountDue })),
      total: row.overdueAmount,
    });
    return { fill, letter };
  }

  async logs(actor: AccountingActor, partnerId?: string): Promise<FollowUpLogDto[]> {
    const rows = await this.prisma.dunningLog.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, ...(partnerId ? { partnerId } : {}) },
      include: { partner: { select: { name: true } } },
      orderBy: { sentAt: 'desc' },
      take: 200,
    });
    return rows.map((r) => toLogDto(r, r.partner.name));
  }

  /** Posted customer invoices past their due date with an open balance (down-payment invoices included, credit notes excluded). */
  private async overdueInvoices(actor: AccountingActor) {
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const invoices = await this.prisma.invoice.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, documentType: 'CUSTOMER_INVOICE', status: 'POSTED', dueDate: { lt: today } },
      select: { id: true, partnerId: true, partnerNameSnapshot: true, documentNumber: true, dueDate: true, totalAmount: true, amountPaid: true },
    });
    return invoices
      .map((i) => ({
        partnerId: i.partnerId,
        partnerNameSnapshot: i.partnerNameSnapshot,
        id: i.id,
        documentNumber: i.documentNumber ?? '',
        dueDate: i.dueDate!.toISOString(),
        daysOverdue: Math.floor((today.getTime() - i.dueDate!.getTime()) / DAY_MS),
        amountDue: Number(i.totalAmount.sub(i.amountPaid)),
      }))
      .filter((i) => i.amountDue > 0) as Array<FollowUpInvoiceDto & { partnerId: string; partnerNameSnapshot: string }>;
  }
}

type LevelRow = Prisma.DunningLevelGetPayload<{ include: { mailTemplate: { select: { name: true; subject: true; body: true } } } }>;

function toLevelDto(l: LevelRow, sequence: number, activityTypeName: string | null): DunningLevelDto {
  const { tenantId: _t, companyId: _c, createdAt: _a, updatedAt: _u, sequence: _s, mailTemplate, ...fields } = l;
  return {
    ...fields,
    subject: mailTemplate?.subject ?? fields.subject,
    body: mailTemplate?.body ?? fields.body,
    mailTemplateName: mailTemplate?.name ?? null,
    sequence,
    activityTypeName,
  };
}

function toLogDto(
  l: { id: string; partnerId: string; levelName: string; overdueAmount: Prisma.Decimal; invoiceCount: number; invoiceNumbers: string; channel: string; recipientEmail: string | null; sentAt: Date },
  partnerName: string,
): FollowUpLogDto {
  return {
    id: l.id,
    partnerId: l.partnerId,
    partnerName,
    levelName: l.levelName,
    overdueAmount: Number(l.overdueAmount),
    invoiceCount: l.invoiceCount,
    invoiceNumbers: l.invoiceNumbers,
    channel: l.channel as 'EMAIL' | 'MANUAL',
    recipientEmail: l.recipientEmail,
    sentAt: l.sentAt.toISOString(),
  };
}
