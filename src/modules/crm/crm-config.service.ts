import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CrmPriority, Prisma } from '@prisma/client';
import type {
  CrmActivityPlanDto,
  CrmLeadMiningRequestDto,
  CrmMemberLevelDto,
  CrmRecurringPlanDto,
  CrmSettingsDto,
  CrmVisitRuleDto,
  EvaluateCrmVisitResultDto,
  RecordActivityDto,
} from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { assertOwned } from '../../core/commercial/ownership';
import { CrmService } from './crm.service';
import { assertSafeUrlRegex, evaluateVisitAgainstRules } from './crm-domain-engine';
import {
  ActivityPlanTemplateDto,
  CreateActivityPlanDto,
  CreateLeadMiningRequestDto,
  CreateMemberLevelDto,
  CreateRecurringPlanDto,
  CreateVisitRuleDto,
  EvaluateVisitRuleDto,
  QueryCrmPlansDto,
  UpdateActivityPlanDto,
  UpdateCrmSettingsBodyDto,
  UpdateLeadMiningRequestDto,
  UpdateMemberLevelDto,
  UpdateRecurringPlanDto,
  UpdateVisitRuleDto,
} from './dto/crm-config.dto';

type Page<T> = { data: T[]; meta: { total: number; page: number; limit: number; totalPages: number } };

const planInclude = {
  company: { select: { name: true } },
  templates: {
    orderBy: [{ sequence: 'asc' as const }, { createdAt: 'asc' as const }],
    include: {
      activityType: { select: { name: true } },
      responsibleUser: { select: { fullName: true } },
    },
  },
} satisfies Prisma.CrmActivityPlanInclude;
type PlanRow = Prisma.CrmActivityPlanGetPayload<{ include: typeof planInclude }>;

const DEFAULT_MEMBER_LEVELS = [
  { name: 'Gold', sequence: 10, levelWeight: 3, description: 'Strategic partner tier with 3x lead allocation weight.' },
  { name: 'Silver', sequence: 20, levelWeight: 2, description: 'Certified partner tier with 2x lead allocation weight.' },
  { name: 'Bronze', sequence: 30, levelWeight: 1, description: 'Registered partner tier with standard allocation weight.' },
];

const PROSPECT_COMPANIES = [
  { base: 'PT Krakatau Logistik Nusantara', domain: 'krakataulogistik.co.id', city: 'Jakarta Selatan', province: 'DKI Jakarta' },
  { base: 'PT Suryakencana Manufaktur Utama', domain: 'suryakencanamfg.co.id', city: 'Bekasi', province: 'Jawa Barat' },
  { base: 'PT Bhinneka Agro Lestari', domain: 'bhinnekaagro.co.id', city: 'Surabaya', province: 'Jawa Timur' },
  { base: 'PT Samudera Tekno Solusi', domain: 'samuderatekno.id', city: 'Bandung', province: 'Jawa Barat' },
  { base: 'PT Mandala Medika Pratama', domain: 'mandalamedika.co.id', city: 'Semarang', province: 'Jawa Tengah' },
  { base: 'PT Cakrawala Energi Terpadu', domain: 'cakrawalaenergi.co.id', city: 'Balikpapan', province: 'Kalimantan Timur' },
  { base: 'PT Dwiputra Niaga Distribusi', domain: 'dwiputraniaga.co.id', city: 'Medan', province: 'Sumatera Utara' },
  { base: 'PT Artha Graha Konstruksi', domain: 'arthakonstruksi.co.id', city: 'Tangerang', province: 'Banten' },
  { base: 'PT Mahakam Kimia Industri', domain: 'mahakamkimia.co.id', city: 'Gresik', province: 'Jawa Timur' },
  { base: 'PT Pelita Retailindo Perkasa', domain: 'pelitaretail.co.id', city: 'Yogyakarta', province: 'DI Yogyakarta' },
];

const PROSPECT_CONTACTS = [
  { name: 'Hendra Wijaya', role: 'Procurement Director' },
  { name: 'Ratna Kusumawardhani', role: 'VP of Operations' },
  { name: 'Arif Budiman Santoso', role: 'Head of IT & Digital' },
  { name: 'nadia.prameswari', fullName: 'Nadia Prameswari', role: 'Finance Controller' },
  { name: 'Dharmawan Saputra', role: 'Commercial General Manager' },
  { name: 'Larasati Handayani', role: 'Supply Chain Manager' },
];

function priorityFromInput(priority?: CrmPriority, stars?: number): { priority: CrmPriority; priorityStars: number } {
  if (stars !== undefined && stars !== null) {
    const s = Math.min(3, Math.max(0, stars));
    const map: Record<number, CrmPriority> = { 0: 'LOW', 1: 'MEDIUM', 2: 'HIGH', 3: 'URGENT' };
    return { priority: priority || map[s] || 'MEDIUM', priorityStars: s };
  }
  if (priority) {
    const map: Record<CrmPriority, number> = { LOW: 0, MEDIUM: 1, HIGH: 2, URGENT: 3 };
    return { priority, priorityStars: map[priority] ?? 1 };
  }
  return { priority: 'MEDIUM', priorityStars: 1 };
}

function addMonthsUtc(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/** Due date of a template: the base date plus its delay (days, weeks or calendar months). */
export function addDelay(base: Date, count: number, unit: 'DAYS' | 'WEEKS' | 'MONTHS'): Date {
  if (unit === 'MONTHS') return addMonthsUtc(base, count);
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + count * (unit === 'WEEKS' ? 7 : 1));
  return d;
}

@Injectable()
export class CrmConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly crm: CrmService,
  ) {}

  private paging(q: QueryCrmPlansDto) {
    const page = Math.max(1, q.page || 1);
    const limit = Math.min(100, Math.max(1, q.limit || 20));
    return { page, limit, skip: (page - 1) * limit };
  }

  private async assertUniqueName(
    model: 'crmRecurringPlan' | 'crmActivityPlan' | 'crmMemberLevel' | 'crmVisitRule',
    tenantId: string,
    companyId: string,
    name: string,
    excludeId?: string,
    label = 'plan',
  ): Promise<void> {
    const delegate = this.prisma[model] as unknown as { findFirst(args: Record<string, unknown>): Promise<{ id: string } | null> };
    const clash = await delegate.findFirst({
      where: { tenantId, companyId, name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { NOT: { id: excludeId } } : {}) },
      select: { id: true },
    });
    if (clash) throw new ConflictException(`A ${label} named "${name}" already exists`);
  }

  private toRecurringDto(p: Prisma.CrmRecurringPlanGetPayload<object>): CrmRecurringPlanDto {
    return {
      id: p.id,
      companyId: p.companyId,
      name: p.name,
      numberOfMonths: p.numberOfMonths,
      sequence: p.sequence,
      isActive: p.isActive,
      version: p.version,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  async listRecurringPlans(tenantId: string, companyId: string, q: QueryCrmPlansDto): Promise<Page<CrmRecurringPlanDto>> {
    await this.crm.assertModuleActive(tenantId);
    const { page, limit, skip } = this.paging(q);
    const where: Prisma.CrmRecurringPlanWhereInput = {
      tenantId,
      companyId,
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.search?.trim() ? { name: { contains: q.search.trim(), mode: 'insensitive' } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.crmRecurringPlan.count({ where }),
      this.prisma.crmRecurringPlan.findMany({ where, orderBy: [{ sequence: 'asc' }, { name: 'asc' }], skip, take: limit }),
    ]);
    return { data: rows.map((r) => this.toRecurringDto(r)), meta: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 } };
  }

  async createRecurringPlan(tenantId: string, companyId: string, userId: string, dto: CreateRecurringPlanDto): Promise<CrmRecurringPlanDto> {
    await this.crm.assertModuleActive(tenantId);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Name is required');
    await this.assertUniqueName('crmRecurringPlan', tenantId, companyId, name);
    const created = await this.prisma.crmRecurringPlan.create({
      data: {
        tenantId, companyId, name,
        numberOfMonths: dto.numberOfMonths,
        sequence: dto.sequence ?? 10,
        isActive: dto.isActive ?? true,
        createdById: userId,
        updatedById: userId,
      },
    });
    await this.audit.log({ tenantId, companyId, userId, action: 'CRM_RECURRING_PLAN_CREATED', entity: 'CrmRecurringPlan', entityId: created.id, payload: { name, numberOfMonths: created.numberOfMonths } });
    return this.toRecurringDto(created);
  }

  async updateRecurringPlan(tenantId: string, companyId: string, userId: string, id: string, dto: UpdateRecurringPlanDto): Promise<CrmRecurringPlanDto> {
    await this.crm.assertModuleActive(tenantId);
    const existing = await this.prisma.crmRecurringPlan.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Recurring plan not found');
    const name = dto.name?.trim();
    if (dto.name !== undefined && !name) throw new BadRequestException('Name is required');
    if (name && name.toLowerCase() !== existing.name.toLowerCase()) await this.assertUniqueName('crmRecurringPlan', tenantId, companyId, name, id);
    const updated = await this.prisma.crmRecurringPlan.update({
      where: { id },
      data: {
        ...(name ? { name } : {}),
        ...(dto.numberOfMonths !== undefined ? { numberOfMonths: dto.numberOfMonths } : {}),
        ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        updatedById: userId,
        version: { increment: 1 },
      },
    });
    await this.audit.log({ tenantId, companyId, userId, action: 'CRM_RECURRING_PLAN_UPDATED', entity: 'CrmRecurringPlan', entityId: id, payload: { name: updated.name, changed: Object.keys(dto) } });
    return this.toRecurringDto(updated);
  }

  async deleteRecurringPlan(tenantId: string, companyId: string, userId: string, id: string): Promise<{ success: boolean }> {
    await this.crm.assertModuleActive(tenantId);
    const existing = await this.prisma.crmRecurringPlan.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Recurring plan not found');
    await this.prisma.crmRecurringPlan.delete({ where: { id } });
    await this.audit.log({ tenantId, companyId, userId, action: 'CRM_RECURRING_PLAN_DELETED', entity: 'CrmRecurringPlan', entityId: id, payload: { name: existing.name } });
    return { success: true };
  }

  private toPlanDto(p: PlanRow): CrmActivityPlanDto {
    return {
      id: p.id,
      companyId: p.companyId,
      companyName: p.company?.name ?? null,
      name: p.name,
      resModel: p.resModel,
      isActive: p.isActive,
      version: p.version,
      templates: p.templates.map((t) => ({
        id: t.id,
        sequence: t.sequence,
        activityTypeId: t.activityTypeId,
        activityTypeName: t.activityType.name,
        summary: t.summary,
        note: t.note,
        responsibleType: t.responsibleType,
        responsibleUserId: t.responsibleUserId,
        responsibleUserName: t.responsibleUser?.fullName ?? null,
        delayCount: t.delayCount,
        delayUnit: t.delayUnit,
        delayFrom: t.delayFrom,
        nextActivityIds: t.nextActivityIds ?? [],
      })),
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  async listActivityPlans(tenantId: string, companyId: string, q: QueryCrmPlansDto): Promise<Page<CrmActivityPlanDto>> {
    await this.crm.assertModuleActive(tenantId);
    const { page, limit, skip } = this.paging(q);
    const where: Prisma.CrmActivityPlanWhereInput = {
      tenantId,
      companyId,
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.search?.trim() ? { name: { contains: q.search.trim(), mode: 'insensitive' } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.crmActivityPlan.count({ where }),
      this.prisma.crmActivityPlan.findMany({ where, include: planInclude, orderBy: { name: 'asc' }, skip, take: limit }),
    ]);
    return { data: rows.map((r) => this.toPlanDto(r)), meta: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 } };
  }

  async getActivityPlan(tenantId: string, companyId: string, id: string): Promise<CrmActivityPlanDto> {
    await this.crm.assertModuleActive(tenantId);
    const plan = await this.prisma.crmActivityPlan.findFirst({ where: { id, tenantId, companyId }, include: planInclude });
    if (!plan) throw new NotFoundException('Activity plan not found');
    return this.toPlanDto(plan);
  }

  private async validateTemplates(tenantId: string, companyId: string, templates: ActivityPlanTemplateDto[]): Promise<void> {
    const scope = { tenantId, companyId };
    templates.forEach((t, i) => {
      const type = t.responsibleType ?? 'SALESPERSON';
      if (type === 'OTHER' && !t.responsibleUserId) {
        throw new BadRequestException(`Template ${i + 1}: choose the responsible user, or set the responsible to the salesperson`);
      }
    });
    await assertOwned(this.prisma, scope, {
      activityType: [
        ...templates.map((t) => t.activityTypeId),
        ...templates.flatMap((t) => t.nextActivityIds ?? []),
      ],
      user: templates.filter((t) => (t.responsibleType ?? 'SALESPERSON') === 'OTHER').map((t) => t.responsibleUserId),
    });
    const typeIds = Array.from(new Set(templates.map((t) => t.activityTypeId)));
    if (typeIds.length) {
      const inactive = await this.prisma.activityType.count({ where: { id: { in: typeIds }, isActive: false } });
      if (inactive > 0) throw new BadRequestException('An archived activity type cannot be used in a plan');
    }
  }

  private templateRows(tenantId: string, companyId: string, templates: ActivityPlanTemplateDto[]) {
    return templates.map((t, i) => {
      const responsibleType = t.responsibleType ?? 'SALESPERSON';
      return {
        tenantId,
        companyId,
        sequence: t.sequence ?? (i + 1) * 10,
        activityTypeId: t.activityTypeId,
        summary: t.summary?.trim() || null,
        note: t.note?.trim() || null,
        responsibleType,
        responsibleUserId: responsibleType === 'OTHER' ? t.responsibleUserId ?? null : null,
        delayCount: t.delayCount ?? 0,
        delayUnit: t.delayUnit ?? 'DAYS',
        delayFrom: t.delayFrom ?? 'PLAN_DATE',
        nextActivityIds: Array.from(new Set(t.nextActivityIds ?? [])),
      };
    });
  }

  async createActivityPlan(tenantId: string, companyId: string, userId: string, dto: CreateActivityPlanDto): Promise<CrmActivityPlanDto> {
    await this.crm.assertModuleActive(tenantId);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Name is required');
    await this.assertUniqueName('crmActivityPlan', tenantId, companyId, name);
    const templates = dto.templates ?? [];
    await this.validateTemplates(tenantId, companyId, templates);
    const id = await this.prisma.$transaction(async (tx) => {
      const plan = await tx.crmActivityPlan.create({
        data: {
          tenantId,
          companyId,
          name,
          resModel: dto.resModel?.trim() || 'SALES_ORDER',
          isActive: dto.isActive ?? true,
          createdById: userId,
          updatedById: userId,
        },
      });
      if (templates.length) await tx.crmActivityPlanTemplate.createMany({ data: this.templateRows(tenantId, companyId, templates).map((r) => ({ ...r, planId: plan.id })) });
      return plan.id;
    });
    await this.audit.log({ tenantId, companyId, userId, action: 'CRM_ACTIVITY_PLAN_CREATED', entity: 'CrmActivityPlan', entityId: id, payload: { name, templates: templates.length } });
    return this.getActivityPlan(tenantId, companyId, id);
  }

  async updateActivityPlan(tenantId: string, companyId: string, userId: string, id: string, dto: UpdateActivityPlanDto): Promise<CrmActivityPlanDto> {
    await this.crm.assertModuleActive(tenantId);
    const existing = await this.prisma.crmActivityPlan.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Activity plan not found');
    const name = dto.name?.trim();
    if (dto.name !== undefined && !name) throw new BadRequestException('Name is required');
    if (name && name.toLowerCase() !== existing.name.toLowerCase()) await this.assertUniqueName('crmActivityPlan', tenantId, companyId, name, id);
    if (dto.templates) await this.validateTemplates(tenantId, companyId, dto.templates);
    await this.prisma.$transaction(async (tx) => {
      await tx.crmActivityPlan.update({
        where: { id },
        data: {
          ...(name ? { name } : {}),
          ...(dto.resModel !== undefined ? { resModel: dto.resModel.trim() || 'SALES_ORDER' } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          updatedById: userId,
          version: { increment: 1 },
        },
      });
      if (dto.templates) {
        await tx.crmActivityPlanTemplate.deleteMany({ where: { planId: id } });
        if (dto.templates.length) await tx.crmActivityPlanTemplate.createMany({ data: this.templateRows(tenantId, companyId, dto.templates).map((r) => ({ ...r, planId: id })) });
      }
    });
    await this.audit.log({ tenantId, companyId, userId, action: 'CRM_ACTIVITY_PLAN_UPDATED', entity: 'CrmActivityPlan', entityId: id, payload: { name: name ?? existing.name, changed: Object.keys(dto) } });
    return this.getActivityPlan(tenantId, companyId, id);
  }

  async deleteActivityPlan(tenantId: string, companyId: string, userId: string, id: string): Promise<{ success: boolean }> {
    await this.crm.assertModuleActive(tenantId);
    const existing = await this.prisma.crmActivityPlan.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Activity plan not found');
    await this.prisma.crmActivityPlan.delete({ where: { id } });
    await this.audit.log({ tenantId, companyId, userId, action: 'CRM_ACTIVITY_PLAN_DELETED', entity: 'CrmActivityPlan', entityId: id, payload: { name: existing.name } });
    return { success: true };
  }

  async launchPlan(
    tenantId: string,
    companyId: string,
    userId: string,
    recordType: 'LEAD' | 'OPPORTUNITY',
    recordId: string,
    planId: string,
    date?: string,
  ): Promise<RecordActivityDto[]> {
    await this.crm.assertModuleActive(tenantId);
    const record = await this.prisma.crmRecord.findFirst({
      where: { id: recordId, tenantId, companyId, recordType },
      select: { id: true, title: true, ownerId: true, status: true },
    });
    if (!record) throw new NotFoundException(`${recordType === 'LEAD' ? 'Lead' : 'Opportunity'} not found`);
    if (record.status === 'ARCHIVED') throw new BadRequestException('An archived record cannot get new activities');

    const plan = await this.prisma.crmActivityPlan.findFirst({
      where: { id: planId, tenantId, companyId },
      include: { templates: { orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }], include: { activityType: true } } },
    });
    if (!plan) throw new NotFoundException('Activity plan not found');
    if (!plan.isActive) throw new BadRequestException('This activity plan is archived');
    if (plan.templates.length === 0) throw new BadRequestException('This activity plan has no activities to launch');

    const planDate = date ? new Date(`${date.slice(0, 10)}T12:00:00.000Z`) : new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00.000Z`);

    let previous = planDate;
    const planned = plan.templates.map((t) => {
      if (!t.activityType.isActive) throw new BadRequestException(`The activity type "${t.activityType.name}" is archived`);
      const assignee =
        t.responsibleType === 'OTHER'
          ? t.responsibleUserId
          : t.responsibleType === 'ON_DEMAND'
            ? (record.ownerId || userId)
            : record.ownerId;
      if (!assignee) {
        throw new BadRequestException(
          t.responsibleType === 'OTHER'
            ? `The activity "${t.activityType.name}" has no responsible user`
            : 'Assign a salesperson to this record first: the plan gives its activities to the salesperson',
        );
      }
      const base = t.delayFrom === 'PREVIOUS_ACTIVITY' ? previous : planDate;
      const offset = t.delayFrom === 'BEFORE_PLAN_DATE' ? -Math.abs(t.delayCount) : t.delayCount;
      const dueDate = addDelay(base, offset, t.delayUnit);
      previous = dueDate;
      return { t, assignee, dueDate };
    });
    await assertOwned(this.prisma, { tenantId, companyId }, { user: planned.map((p) => p.assignee) });

    const created = await this.prisma.$transaction(async (tx) => {
      const out: string[] = [];
      for (const { t, assignee, dueDate } of planned) {
        const summary = t.summary?.trim() || t.activityType.defaultSummary?.trim() || t.activityType.name;
        const row = await tx.recordActivity.create({
          data: {
            tenantId,
            companyId,
            documentType: 'CRM_RECORD',
            documentId: record.id,
            documentNumber: record.title.slice(0, 100),
            activityTypeId: t.activityTypeId,
            summary: summary.slice(0, 255),
            note: t.note,
            dueDate,
            assignedToId: assignee,
            createdById: userId,
            status: 'PLANNED',
          },
        });
        await tx.chatterMessage.create({
          data: {
            tenantId,
            companyId,
            documentType: 'CRM_RECORD',
            documentId: record.id,
            messageType: 'TRACKING',
            body: `Scheduled activity: ${t.activityType.name} "${row.summary}" due on ${dueDate.toISOString().slice(0, 10)} (plan "${plan.name}")`,
            authorId: userId,
          },
        });
        out.push(row.id);
      }
      return out;
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_ACTIVITY_PLAN_LAUNCHED',
      entity: 'CrmRecord',
      entityId: record.id,
      payload: { planId: plan.id, plan: plan.name, activities: created.length, date: planDate.toISOString().slice(0, 10) },
    });

    const rows = await this.prisma.recordActivity.findMany({
      where: { id: { in: created } },
      include: {
        activityType: true,
        assignedTo: { select: { fullName: true } },
        createdBy: { select: { fullName: true } },
      },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const todayStr = new Date().toISOString().slice(0, 10);
    return created.map((rid) => {
      const r = byId.get(rid)!;
      const due = r.dueDate.toISOString().slice(0, 10);
      return {
        id: r.id,
        companyId: r.companyId,
        documentType: r.documentType,
        documentId: r.documentId,
        documentNumber: r.documentNumber,
        activityTypeId: r.activityTypeId,
        activityTypeName: r.activityType.name,
        activityTypeIcon: r.activityType.icon,
        summary: r.summary,
        note: r.note,
        dueDate: due,
        assignedToId: r.assignedToId,
        assignedToName: r.assignedTo.fullName,
        createdById: r.createdById,
        createdByName: r.createdBy.fullName,
        status: 'PLANNED' as const,
        urgency: due < todayStr ? ('OVERDUE' as const) : due === todayStr ? ('TODAY' as const) : ('PLANNED' as const),
        doneAt: null,
        feedback: null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      };
    });
  }

  // SETTINGS (Odoo 19 res.config.settings for CRM)

  async getSettings(tenantId: string, companyId: string): Promise<CrmSettingsDto> {
    await this.crm.assertModuleActive(tenantId);
    const row = await this.prisma.crmSetting.findUnique({ where: { companyId } });
    return this.toSettingsDto(row);
  }

  async updateSettings(tenantId: string, companyId: string, userId: string, dto: UpdateCrmSettingsBodyDto): Promise<CrmSettingsDto> {
    await this.crm.assertModuleActive(tenantId);
    const nextMode =
      dto.assignmentMode !== undefined
        ? dto.assignmentMode
        : dto.scheduledAssignmentEnabled !== undefined
          ? (dto.scheduledAssignmentEnabled ? 'AUTO' : 'MANUAL')
          : undefined;
    const nextScheduled =
      dto.scheduledAssignmentEnabled !== undefined
        ? dto.scheduledAssignmentEnabled
        : dto.assignmentMode !== undefined
          ? dto.assignmentMode === 'AUTO'
          : undefined;

    const data: Prisma.CrmSettingUpdateInput = {
      ...(dto.useLeads !== undefined ? { useLeads: dto.useLeads } : {}),
      ...(dto.useRecurringRevenues !== undefined ? { useRecurringRevenues: dto.useRecurringRevenues } : {}),
      ...(dto.multiTeamMembership !== undefined ? { multiTeamMembership: dto.multiTeamMembership } : {}),
      ...(dto.enableMemberLevels !== undefined ? { enableMemberLevels: dto.enableMemberLevels } : {}),
      ...(dto.partnershipLabel !== undefined ? { partnershipLabel: dto.partnershipLabel || 'Members' } : {}),
      ...(dto.ruleBasedAssignmentEnabled !== undefined ? { ruleBasedAssignmentEnabled: dto.ruleBasedAssignmentEnabled } : {}),
      ...(nextMode !== undefined ? { assignmentMode: nextMode } : {}),
      ...(nextScheduled !== undefined ? { scheduledAssignmentEnabled: nextScheduled } : {}),
      ...(dto.assignmentIntervalNumber !== undefined ? { assignmentIntervalNumber: dto.assignmentIntervalNumber } : {}),
      ...(dto.assignmentIntervalUnit !== undefined ? { assignmentIntervalUnit: dto.assignmentIntervalUnit } : {}),
      ...(dto.assignmentWindowDays !== undefined ? { assignmentWindowDays: dto.assignmentWindowDays } : {}),
      ...(dto.leadMiningEnabled !== undefined ? { leadMiningEnabled: dto.leadMiningEnabled } : {}),
      ...(dto.visitsToLeadsEnabled !== undefined ? { visitsToLeadsEnabled: dto.visitsToLeadsEnabled } : {}),
    };

    const row = await this.prisma.crmSetting.upsert({
      where: { companyId },
      create: {
        tenantId,
        companyId,
        useLeads: dto.useLeads ?? true,
        useRecurringRevenues: dto.useRecurringRevenues ?? true,
        multiTeamMembership: dto.multiTeamMembership ?? true,
        enableMemberLevels: dto.enableMemberLevels ?? true,
        partnershipLabel: dto.partnershipLabel || 'Members',
        ruleBasedAssignmentEnabled: dto.ruleBasedAssignmentEnabled ?? true,
        assignmentMode: nextMode ?? 'AUTO',
        scheduledAssignmentEnabled: nextScheduled ?? true,
        assignmentIntervalNumber: dto.assignmentIntervalNumber ?? 1,
        assignmentIntervalUnit: dto.assignmentIntervalUnit ?? 'DAYS',
        assignmentWindowDays: dto.assignmentWindowDays ?? 30,
        leadMiningEnabled: dto.leadMiningEnabled ?? true,
        visitsToLeadsEnabled: dto.visitsToLeadsEnabled ?? true,
        updatedById: userId,
      },
      update: { ...data, updatedById: userId, version: { increment: 1 } },
    });
    await this.audit.log({ tenantId, companyId, userId, action: 'CRM_SETTINGS_UPDATED', entity: 'CrmSetting', entityId: row.id, payload: { ...dto } });
    return this.toSettingsDto(row);
  }

  private toSettingsDto(row: Prisma.CrmSettingGetPayload<object> | null): CrmSettingsDto {
    const interval = Number(process.env.CRM_ASSIGNMENT_INTERVAL_MINUTES ?? 360);
    return {
      useLeads: row?.useLeads ?? true,
      useRecurringRevenues: row?.useRecurringRevenues ?? true,
      multiTeamMembership: row?.multiTeamMembership ?? true,
      enableMemberLevels: row?.enableMemberLevels ?? true,
      partnershipLabel: row?.partnershipLabel ?? 'Members',
      ruleBasedAssignmentEnabled: row?.ruleBasedAssignmentEnabled ?? true,
      assignmentMode: ((row?.assignmentMode as any) === 'MANUAL' ? 'MANUAL' : 'AUTO'),
      scheduledAssignmentEnabled: row?.scheduledAssignmentEnabled ?? true,
      assignmentIntervalNumber: row?.assignmentIntervalNumber ?? 1,
      assignmentIntervalUnit: (row?.assignmentIntervalUnit as any) ?? 'DAYS',
      assignmentWindowDays: row?.assignmentWindowDays ?? 30,
      lastAssignmentRunAt: row?.lastAssignmentRunAt ? row.lastAssignmentRunAt.toISOString() : null,
      leadMiningEnabled: row?.leadMiningEnabled ?? true,
      visitsToLeadsEnabled: row?.visitsToLeadsEnabled ?? true,
      schedulerIntervalMinutes: interval > 0 ? interval : 0,
      version: row?.version ?? 0,
      updatedAt: row ? row.updatedAt.toISOString() : null,
    };
  }

  // MEMBERS > LEVELS (Odoo 19 res.partner.grade: partnership + website_crm_partner_assign)

  private async ensureDefaultMemberLevels(tenantId: string, companyId: string): Promise<void> {
    const count = await this.prisma.crmMemberLevel.count({ where: { companyId } });
    if (count > 0) return;
    for (const item of DEFAULT_MEMBER_LEVELS) {
      await this.prisma.crmMemberLevel.upsert({
        where: { companyId_name: { companyId, name: item.name } },
        create: {
          tenantId,
          companyId,
          name: item.name,
          sequence: item.sequence,
          levelWeight: item.levelWeight,
          description: item.description,
          isActive: true,
        },
        update: {},
      });
    }
  }

  private toMemberLevelDto(row: any): CrmMemberLevelDto {
    return {
      id: row.id,
      companyId: row.companyId,
      name: row.name,
      sequence: row.sequence,
      levelWeight: row.levelWeight,
      defaultPriceListId: row.defaultPriceListId ?? null,
      defaultPriceListName: row.defaultPriceList?.name ?? null,
      description: row.description ?? null,
      partnersCount: row._count?.contacts ?? 0,
      membersCount: row._count?.teamMembers ?? 0,
      isActive: row.isActive,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listMemberLevels(tenantId: string, companyId: string, q: QueryCrmPlansDto): Promise<Page<CrmMemberLevelDto>> {
    await this.crm.assertModuleActive(tenantId);
    await this.ensureDefaultMemberLevels(tenantId, companyId);
    const { page, limit, skip } = this.paging(q);
    const where: Prisma.CrmMemberLevelWhereInput = {
      tenantId,
      companyId,
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.search?.trim() ? { name: { contains: q.search.trim(), mode: 'insensitive' } } : {}),
    };
    const include = {
      defaultPriceList: { select: { name: true } },
      _count: { select: { contacts: true, teamMembers: true } },
    };
    const [total, rows] = await Promise.all([
      this.prisma.crmMemberLevel.count({ where }),
      this.prisma.crmMemberLevel.findMany({
        where,
        include,
        orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
        skip,
        take: limit,
      }),
    ]);
    return {
      data: rows.map((r) => this.toMemberLevelDto(r)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
    };
  }

  async createMemberLevel(tenantId: string, companyId: string, userId: string, dto: CreateMemberLevelDto): Promise<CrmMemberLevelDto> {
    await this.crm.assertModuleActive(tenantId);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Level name is required');
    await this.assertUniqueName('crmMemberLevel', tenantId, companyId, name, undefined, 'member level');
    await assertOwned(this.prisma, { tenantId, companyId }, { priceList: [dto.defaultPriceListId] });

    const created = await this.prisma.crmMemberLevel.create({
      data: {
        tenantId,
        companyId,
        name,
        sequence: dto.sequence ?? 10,
        levelWeight: dto.levelWeight ?? 1,
        defaultPriceListId: dto.defaultPriceListId || null,
        description: dto.description?.trim() || null,
        isActive: dto.isActive ?? true,
        createdById: userId,
        updatedById: userId,
      },
      include: {
        defaultPriceList: { select: { name: true } },
        _count: { select: { contacts: true, teamMembers: true } },
      },
    });
    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_MEMBER_LEVEL_CREATED',
      entity: 'CrmMemberLevel',
      entityId: created.id,
      payload: { name: created.name, levelWeight: created.levelWeight },
    });
    return this.toMemberLevelDto(created);
  }

  async updateMemberLevel(tenantId: string, companyId: string, userId: string, id: string, dto: UpdateMemberLevelDto): Promise<CrmMemberLevelDto> {
    await this.crm.assertModuleActive(tenantId);
    const existing = await this.prisma.crmMemberLevel.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Member level not found');
    const name = dto.name?.trim();
    if (dto.name !== undefined && !name) throw new BadRequestException('Level name is required');
    if (name && name.toLowerCase() !== existing.name.toLowerCase()) {
      await this.assertUniqueName('crmMemberLevel', tenantId, companyId, name, id, 'member level');
    }
    await assertOwned(this.prisma, { tenantId, companyId }, { priceList: [dto.defaultPriceListId] });

    const updated = await this.prisma.crmMemberLevel.update({
      where: { id },
      data: {
        ...(name ? { name } : {}),
        ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
        ...(dto.levelWeight !== undefined ? { levelWeight: dto.levelWeight } : {}),
        ...(dto.defaultPriceListId !== undefined ? { defaultPriceListId: dto.defaultPriceListId || null } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        updatedById: userId,
        version: { increment: 1 },
      },
      include: {
        defaultPriceList: { select: { name: true } },
        _count: { select: { contacts: true, teamMembers: true } },
      },
    });
    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_MEMBER_LEVEL_UPDATED',
      entity: 'CrmMemberLevel',
      entityId: id,
      payload: { name: updated.name, changed: Object.keys(dto) },
    });
    return this.toMemberLevelDto(updated);
  }

  async deleteMemberLevel(tenantId: string, companyId: string, userId: string, id: string): Promise<{ success: boolean }> {
    await this.crm.assertModuleActive(tenantId);
    const existing = await this.prisma.crmMemberLevel.findFirst({
      where: { id, tenantId, companyId },
      include: { _count: { select: { contacts: true, teamMembers: true } } },
    });
    if (!existing) throw new NotFoundException('Member level not found');
    if (existing._count.contacts > 0 || existing._count.teamMembers > 0) {
      throw new ConflictException(
        `This level is assigned to ${existing._count.contacts} partner(s) and ${existing._count.teamMembers} team member(s). Archive it instead of deleting.`,
      );
    }
    await this.prisma.crmMemberLevel.delete({ where: { id } });
    await this.audit.log({ tenantId, companyId, userId, action: 'CRM_MEMBER_LEVEL_DELETED', entity: 'CrmMemberLevel', entityId: id, payload: { name: existing.name } });
    return { success: true };
  }

  // LEAD GENERATION > LEAD MINING REQUESTS (Odoo 19 crm.iap.lead.mining.request)

  private async nextMiningNumber(tx: Prisma.TransactionClient, tenantId: string, companyId: string): Promise<string> {
    const year = new Date().getUTCFullYear();
    const seq = await tx.companyDocumentSequence.upsert({
      where: { companyId_type_year: { companyId, type: 'CRM_MINING', year } },
      create: { tenantId, companyId, type: 'CRM_MINING', year, lastNumber: 1 },
      update: { lastNumber: { increment: 1 } },
    });
    return `MINE/${year}/${String(seq.lastNumber).padStart(4, '0')}`;
  }

  private async resolveTagMap(tenantId: string, companyId: string, ids: string[]) {
    const unique = Array.from(new Set(ids.filter(Boolean)));
    if (unique.length === 0) return new Map<string, { id: string; name: string; colorHex: string | null }>();
    const tags = await this.prisma.tag.findMany({
      where: { id: { in: unique }, tenantId, companyId },
      select: { id: true, name: true, colorHex: true },
    });
    return new Map(tags.map((t) => [t.id, t]));
  }

  private toMiningDto(row: any, tagMap: Map<string, { id: string; name: string; colorHex: string | null }>): CrmLeadMiningRequestDto {
    const tagIds: string[] = row.tagIds ?? [];
    return {
      id: row.id,
      companyId: row.companyId,
      name: row.name,
      state: (row.state as any) || 'DRAFT',
      leadNumber: row.leadNumber,
      searchType: (row.searchType as any) || 'COMPANIES',
      leadType: row.leadType,
      countries: row.countries ?? [],
      states: row.states ?? [],
      industries: row.industries ?? [],
      filterOnSize: row.filterOnSize ?? false,
      companySizeMin: row.companySizeMin ?? 1,
      companySizeMax: row.companySizeMax ?? 1000,
      contactNumber: row.contactNumber ?? 2,
      contactFilterType: (row.contactFilterType as any) || 'ROLE',
      preferredRole: row.preferredRole ?? null,
      otherRoles: row.otherRoles ?? [],
      seniority: row.seniority ?? null,
      teamId: row.teamId ?? null,
      teamName: row.team?.name ?? null,
      ownerId: row.ownerId ?? null,
      ownerName: row.owner?.fullName ?? null,
      tagIds,
      tags: tagIds.map((tid) => tagMap.get(tid)).filter((x): x is { id: string; name: string; colorHex: string | null } => Boolean(x)),
      generatedCount: row._count?.generatedRecords ?? 0,
      errorType: row.errorType ?? null,
      errorMessage: row.errorMessage ?? null,
      executedAt: row.executedAt ? row.executedAt.toISOString() : null,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listLeadMiningRequests(tenantId: string, companyId: string, q: QueryCrmPlansDto): Promise<Page<CrmLeadMiningRequestDto>> {
    await this.crm.assertModuleActive(tenantId);
    const { page, limit, skip } = this.paging(q);
    const where: Prisma.CrmLeadMiningRequestWhereInput = {
      tenantId,
      companyId,
      ...(q.state ? { state: q.state.toUpperCase() } : {}),
      ...(q.leadType ? { leadType: q.leadType } : {}),
      ...(q.search?.trim()
        ? {
            OR: [
              { name: { contains: q.search.trim(), mode: 'insensitive' } },
              { industries: { has: q.search.trim() } },
              { countries: { has: q.search.trim() } },
            ],
          }
        : {}),
    };
    const include = {
      team: { select: { name: true } },
      owner: { select: { fullName: true } },
      _count: { select: { generatedRecords: true } },
    };
    const [total, rows] = await Promise.all([
      this.prisma.crmLeadMiningRequest.count({ where }),
      this.prisma.crmLeadMiningRequest.findMany({
        where,
        include,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);
    const tagMap = await this.resolveTagMap(tenantId, companyId, rows.flatMap((r) => r.tagIds ?? []));
    return {
      data: rows.map((r) => this.toMiningDto(r, tagMap)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
    };
  }

  async getLeadMiningRequest(tenantId: string, companyId: string, id: string): Promise<CrmLeadMiningRequestDto> {
    await this.crm.assertModuleActive(tenantId);
    const row = await this.prisma.crmLeadMiningRequest.findFirst({
      where: { id, tenantId, companyId },
      include: {
        team: { select: { name: true } },
        owner: { select: { fullName: true } },
        _count: { select: { generatedRecords: true } },
      },
    });
    if (!row) throw new NotFoundException('Lead mining request not found');
    const tagMap = await this.resolveTagMap(tenantId, companyId, row.tagIds ?? []);
    return this.toMiningDto(row, tagMap);
  }

  private validateSizeBounds(filterOnSize?: boolean, min?: number, max?: number) {
    if (filterOnSize && min !== undefined && max !== undefined && min > max) {
      throw new BadRequestException('Minimum company size cannot exceed maximum company size');
    }
  }

  async createLeadMiningRequest(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: CreateLeadMiningRequestDto,
  ): Promise<CrmLeadMiningRequestDto> {
    await this.crm.assertModuleActive(tenantId);
    this.validateSizeBounds(dto.filterOnSize, dto.companySizeMin, dto.companySizeMax);
    await assertOwned(this.prisma, { tenantId, companyId }, {
      salesTeam: [dto.teamId],
      user: [dto.ownerId],
      tag: dto.tagIds,
    });

    const createdId = await this.prisma.$transaction(async (tx) => {
      const name = await this.nextMiningNumber(tx, tenantId, companyId);
      const row = await tx.crmLeadMiningRequest.create({
        data: {
          tenantId,
          companyId,
          name,
          state: 'DRAFT',
          leadNumber: dto.leadNumber,
          searchType: dto.searchType ?? 'COMPANIES',
          leadType: dto.leadType ?? 'LEAD',
          countries: (dto.countries ?? ['Indonesia']).map((c) => c.trim()).filter(Boolean),
          states: (dto.states ?? []).map((s) => s.trim()).filter(Boolean),
          industries: (dto.industries ?? []).map((i) => i.trim()).filter(Boolean),
          filterOnSize: dto.filterOnSize ?? false,
          companySizeMin: dto.companySizeMin ?? 1,
          companySizeMax: dto.companySizeMax ?? 1000,
          contactNumber: dto.contactNumber ?? 2,
          contactFilterType: dto.contactFilterType ?? 'ROLE',
          preferredRole: dto.preferredRole || null,
          otherRoles: (dto.otherRoles ?? []).map((r) => r.trim()).filter(Boolean),
          seniority: dto.seniority || null,
          teamId: dto.teamId || null,
          ownerId: dto.ownerId !== undefined ? (dto.ownerId || null) : userId,
          tagIds: Array.from(new Set(dto.tagIds ?? [])),
          createdById: userId,
          updatedById: userId,
        },
      });
      return row.id;
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_LEAD_MINING_CREATED',
      entity: 'CrmLeadMiningRequest',
      entityId: createdId,
      payload: { leadNumber: dto.leadNumber, leadType: dto.leadType ?? 'LEAD' },
    });

    if (dto.submitNow) {
      return this.submitLeadMiningRequest(tenantId, companyId, userId, createdId);
    }
    return this.getLeadMiningRequest(tenantId, companyId, createdId);
  }

  async updateLeadMiningRequest(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: UpdateLeadMiningRequestDto,
  ): Promise<CrmLeadMiningRequestDto> {
    await this.crm.assertModuleActive(tenantId);
    const existing = await this.prisma.crmLeadMiningRequest.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Lead mining request not found');
    if (existing.state === 'DONE') {
      throw new BadRequestException('Completed lead mining requests cannot be modified; create a new request instead.');
    }
    const nextMin = dto.companySizeMin ?? existing.companySizeMin;
    const nextMax = dto.companySizeMax ?? existing.companySizeMax;
    this.validateSizeBounds(dto.filterOnSize ?? existing.filterOnSize, nextMin, nextMax);
    await assertOwned(this.prisma, { tenantId, companyId }, {
      salesTeam: [dto.teamId],
      user: [dto.ownerId],
      tag: dto.tagIds,
    });

    await this.prisma.crmLeadMiningRequest.update({
      where: { id },
      data: {
        ...(dto.leadNumber !== undefined ? { leadNumber: dto.leadNumber } : {}),
        ...(dto.searchType !== undefined ? { searchType: dto.searchType } : {}),
        ...(dto.leadType !== undefined ? { leadType: dto.leadType } : {}),
        ...(dto.countries !== undefined ? { countries: dto.countries.map((c) => c.trim()).filter(Boolean) } : {}),
        ...(dto.states !== undefined ? { states: dto.states.map((s) => s.trim()).filter(Boolean) } : {}),
        ...(dto.industries !== undefined ? { industries: dto.industries.map((i) => i.trim()).filter(Boolean) } : {}),
        ...(dto.filterOnSize !== undefined ? { filterOnSize: dto.filterOnSize } : {}),
        ...(dto.companySizeMin !== undefined ? { companySizeMin: dto.companySizeMin } : {}),
        ...(dto.companySizeMax !== undefined ? { companySizeMax: dto.companySizeMax } : {}),
        ...(dto.contactNumber !== undefined ? { contactNumber: dto.contactNumber } : {}),
        ...(dto.contactFilterType !== undefined ? { contactFilterType: dto.contactFilterType } : {}),
        ...(dto.preferredRole !== undefined ? { preferredRole: dto.preferredRole || null } : {}),
        ...(dto.otherRoles !== undefined ? { otherRoles: dto.otherRoles.map((r) => r.trim()).filter(Boolean) } : {}),
        ...(dto.seniority !== undefined ? { seniority: dto.seniority || null } : {}),
        ...(dto.teamId !== undefined ? { teamId: dto.teamId || null } : {}),
        ...(dto.ownerId !== undefined ? { ownerId: dto.ownerId || null } : {}),
        ...(dto.tagIds !== undefined ? { tagIds: Array.from(new Set(dto.tagIds)) } : {}),
        state: 'DRAFT',
        errorType: null,
        errorMessage: null,
        updatedById: userId,
        version: { increment: 1 },
      },
    });
    return this.getLeadMiningRequest(tenantId, companyId, id);
  }

  async submitLeadMiningRequest(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ): Promise<CrmLeadMiningRequestDto> {
    await this.crm.assertModuleActive(tenantId);
    const req = await this.prisma.crmLeadMiningRequest.findFirst({ where: { id, tenantId, companyId } });
    if (!req) throw new NotFoundException('Lead mining request not found');
    if (req.state === 'DONE') {
      throw new BadRequestException('This lead mining request has already been executed.');
    }

    const defaultStage =
      req.leadType === 'OPPORTUNITY'
        ? ((await this.prisma.crmStage.findFirst({ where: { tenantId, companyId, isDefault: true, isActive: true } })) ??
          (await this.prisma.crmStage.findFirst({ where: { tenantId, companyId, isActive: true, isWonStage: false }, orderBy: { sequence: 'asc' } })))
        : null;

    // 1. Discover matching unengaged B2B contacts from the company directory first
    const directoryContacts = await this.prisma.contact.findMany({
      where: {
        tenantId,
        companyId,
        isActive: true,
        crmRecords: { none: { status: { in: ['ACTIVE', 'WON'] } } },
        ...(req.industries.length > 0
          ? { OR: req.industries.map((ind) => ({ industry: { contains: ind, mode: 'insensitive' as const } })) }
          : {}),
      },
      include: { addresses: { where: { isPrimary: true }, take: 1 } },
      take: req.leadNumber,
      orderBy: { createdAt: 'desc' },
    });

    const chosenCountry = req.countries[0] || 'Indonesia';
    const chosenIndustry = req.industries[0] || 'Enterprise Services';
    const estEmployees = req.filterOnSize
      ? Math.round((req.companySizeMin + Math.min(req.companySizeMax, req.companySizeMin * 4)) / 2)
      : 120;
    const estRevenue = Math.max(15_000_000, Math.min(750_000_000, estEmployees * 450_000));

    await this.prisma.$transaction(async (tx) => {
      let createdCount = 0;

      for (const c of directoryContacts) {
        if (createdCount >= req.leadNumber) break;
        const addr = c.addresses[0];
        const title = `${c.name} — ${chosenIndustry} Expansion`;
        const rec = await tx.crmRecord.create({
          data: {
            tenantId,
            companyId,
            recordType: req.leadType,
            title,
            contactId: c.id,
            contactName: c.name,
            contactTitle: c.jobPosition || req.preferredRole || null,
            email: c.email,
            phone: c.phone || c.mobile,
            website: c.website,
            city: addr?.city || req.states[0] || null,
            province: addr?.province || req.states[0] || null,
            country: chosenCountry,
            source: 'Lead Mining',
            description: `Discovered from unengaged directory partner via ${req.name} (${chosenIndustry}).`,
            stageId: defaultStage?.id ?? null,
            teamId: req.teamId,
            ownerId: req.ownerId,
            expectedRevenue: new Prisma.Decimal(estRevenue),
            probability: req.leadType === 'OPPORTUNITY' ? 25 : 15,
            priority: 'MEDIUM',
            priorityStars: 1,
            status: 'ACTIVE',
            leadMiningRequestId: req.id,
            createdById: userId,
            ...(req.tagIds.length > 0
              ? { tags: { create: req.tagIds.map((tagId) => ({ tagId })) } }
              : {}),
          },
        });
        await tx.chatterMessage.create({
          data: {
            tenantId,
            companyId,
            documentType: 'CRM_RECORD',
            documentId: rec.id,
            messageType: 'NOTE',
            body: `Generated by Lead Mining Request ${req.name} (Directory discovery • Industry: ${c.industry || chosenIndustry} • Country: ${chosenCountry}).`,
            authorId: userId,
          },
        });
        createdCount++;
      }

      // 2. Synthesize structured B2B prospects matching request filters for remaining count
      let seedIdx = 0;
      while (createdCount < req.leadNumber) {
        const corp = PROSPECT_COMPANIES[(createdCount + seedIdx) % PROSPECT_COMPANIES.length]!;
        const person = PROSPECT_CONTACTS[(createdCount + seedIdx) % PROSPECT_CONTACTS.length]!;
        seedIdx++;
        const industryLabel = req.industries[createdCount % Math.max(1, req.industries.length)] || 'B2B Operations';
        const regionLabel = req.states[createdCount % Math.max(1, req.states.length)] || corp.province;
        const cityLabel = req.states.length > 0 ? req.states[createdCount % req.states.length]! : corp.city;
        const roleLabel =
          req.searchType === 'PEOPLE'
            ? (req.contactFilterType === 'SENIORITY' && req.seniority
                ? `${req.seniority} — ${person.role}`
                : (req.preferredRole || person.role))
            : null;
        const contactDisplayName = req.searchType === 'PEOPLE' ? (person.fullName || person.name) : corp.base;
        const emailHandle =
          req.searchType === 'PEOPLE'
            ? (person.fullName || person.name).toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.+|\.+$/g, '')
            : 'inquiry';
        const sizeSample = req.filterOnSize
          ? Math.min(
              req.companySizeMax,
              Math.max(
                req.companySizeMin,
                req.companySizeMin + Math.floor(((req.companySizeMax - req.companySizeMin) * ((createdCount + 1) / (req.leadNumber + 1)))),
              ),
            )
          : 85 + createdCount * 35;
        const dealEstimate = Math.max(12_000_000, Math.min(950_000_000, sizeSample * 350_000));

        const extraContactsText =
          req.searchType === 'PEOPLE' && req.contactNumber > 1
            ? ` • ${req.contactNumber} key contacts profiled (${roleLabel})`
            : '';

        const rec = await tx.crmRecord.create({
          data: {
            tenantId,
            companyId,
            recordType: req.leadType,
            title: `${corp.base} — ${industryLabel} (${req.name})`,
            contactName: contactDisplayName,
            contactTitle: roleLabel,
            email: `${emailHandle}@${corp.domain}`,
            website: `https://${corp.domain}`,
            city: cityLabel,
            province: regionLabel,
            country: chosenCountry,
            source: 'Lead Mining',
            description: `Target profile: ${industryLabel} • ~${sizeSample} employees • ${chosenCountry} (${regionLabel})${extraContactsText}.`,
            stageId: defaultStage?.id ?? null,
            teamId: req.teamId,
            ownerId: req.ownerId,
            expectedRevenue: new Prisma.Decimal(dealEstimate),
            probability: req.leadType === 'OPPORTUNITY' ? 20 : 10,
            priority: sizeSample >= 250 ? 'HIGH' : 'MEDIUM',
            priorityStars: sizeSample >= 250 ? 2 : 1,
            status: 'ACTIVE',
            leadMiningRequestId: req.id,
            createdById: userId,
            ...(req.tagIds.length > 0
              ? { tags: { create: req.tagIds.map((tagId) => ({ tagId })) } }
              : {}),
          },
        });

        await tx.chatterMessage.create({
          data: {
            tenantId,
            companyId,
            documentType: 'CRM_RECORD',
            documentId: rec.id,
            messageType: 'NOTE',
            body: `Lead Mining profile (${req.name}): ${corp.base} • Industry: ${industryLabel} • Est. Headcount: ${sizeSample} employees • Location: ${cityLabel}, ${chosenCountry}${extraContactsText}.`,
            authorId: userId,
          },
        });
        createdCount++;
      }

      await tx.crmLeadMiningRequest.update({
        where: { id: req.id },
        data: {
          state: 'DONE',
          executedAt: new Date(),
          errorType: null,
          errorMessage: null,
          updatedById: userId,
          version: { increment: 1 },
        },
      });
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_LEAD_MINING_EXECUTED',
      entity: 'CrmLeadMiningRequest',
      entityId: req.id,
      payload: { name: req.name, generated: req.leadNumber, leadType: req.leadType },
    });

    return this.getLeadMiningRequest(tenantId, companyId, req.id);
  }

  async deleteLeadMiningRequest(tenantId: string, companyId: string, userId: string, id: string): Promise<{ success: boolean }> {
    await this.crm.assertModuleActive(tenantId);
    const existing = await this.prisma.crmLeadMiningRequest.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Lead mining request not found');
    await this.prisma.crmLeadMiningRequest.delete({ where: { id } });
    await this.audit.log({ tenantId, companyId, userId, action: 'CRM_LEAD_MINING_DELETED', entity: 'CrmLeadMiningRequest', entityId: id, payload: { name: existing.name } });
    return { success: true };
  }

  // LEAD GENERATION > VISITS TO LEADS RULES (Odoo 19 crm.reveal.rule)

  private toVisitRuleDto(
    row: any,
    tagMap: Map<string, { id: string; name: string; colorHex: string | null }>,
    counts: Map<string, { leads: number; opps: number }>,
  ): CrmVisitRuleDto {
    const tagIds: string[] = row.tagIds ?? [];
    const c = counts.get(row.id) ?? { leads: 0, opps: 0 };
    return {
      id: row.id,
      companyId: row.companyId,
      name: row.name,
      isActive: row.isActive,
      sequence: row.sequence,
      leadFor: (row.leadFor as any) || 'COMPANIES',
      countries: row.countries ?? [],
      states: row.states ?? [],
      urlRegex: row.urlRegex ?? null,
      industries: row.industries ?? [],
      filterOnSize: row.filterOnSize ?? false,
      companySizeMin: row.companySizeMin ?? 1,
      companySizeMax: row.companySizeMax ?? 1000,
      contactFilterType: (row.contactFilterType as any) || 'ROLE',
      preferredRole: row.preferredRole ?? null,
      otherRoles: row.otherRoles ?? [],
      seniority: row.seniority ?? null,
      extraContacts: row.extraContacts ?? 1,
      leadType: row.leadType,
      suffix: row.suffix ?? null,
      teamId: row.teamId ?? null,
      teamName: row.team?.name ?? null,
      ownerId: row.ownerId ?? null,
      ownerName: row.owner?.fullName ?? null,
      tagIds,
      tags: tagIds.map((tid) => tagMap.get(tid)).filter((x): x is { id: string; name: string; colorHex: string | null } => Boolean(x)),
      priority: row.priority,
      priorityStars: row.priorityStars ?? 1,
      leadCount: c.leads,
      opportunityCount: c.opps,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async resolveVisitRuleCounts(tenantId: string, companyId: string, ruleIds: string[]) {
    const map = new Map<string, { leads: number; opps: number }>();
    if (ruleIds.length === 0) return map;
    const grouped = await this.prisma.crmRecord.groupBy({
      by: ['visitRuleId', 'recordType'],
      where: { tenantId, companyId, visitRuleId: { in: ruleIds }, status: { not: 'ARCHIVED' } },
      _count: { _all: true },
    });
    for (const g of grouped) {
      if (!g.visitRuleId) continue;
      const cur = map.get(g.visitRuleId) ?? { leads: 0, opps: 0 };
      if (g.recordType === 'LEAD') cur.leads += g._count._all;
      else cur.opps += g._count._all;
      map.set(g.visitRuleId, cur);
    }
    return map;
  }

  async listVisitRules(tenantId: string, companyId: string, q: QueryCrmPlansDto): Promise<Page<CrmVisitRuleDto>> {
    await this.crm.assertModuleActive(tenantId);
    const { page, limit, skip } = this.paging(q);
    const where: Prisma.CrmVisitRuleWhereInput = {
      tenantId,
      companyId,
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.leadType ? { leadType: q.leadType } : {}),
      ...(q.search?.trim()
        ? {
            OR: [
              { name: { contains: q.search.trim(), mode: 'insensitive' } },
              { urlRegex: { contains: q.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const include = {
      team: { select: { name: true } },
      owner: { select: { fullName: true } },
    };
    const [total, rows] = await Promise.all([
      this.prisma.crmVisitRule.count({ where }),
      this.prisma.crmVisitRule.findMany({
        where,
        include,
        orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
        skip,
        take: limit,
      }),
    ]);
    const [tagMap, counts] = await Promise.all([
      this.resolveTagMap(tenantId, companyId, rows.flatMap((r) => r.tagIds ?? [])),
      this.resolveVisitRuleCounts(tenantId, companyId, rows.map((r) => r.id)),
    ]);
    return {
      data: rows.map((r) => this.toVisitRuleDto(r, tagMap, counts)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 },
    };
  }

  async getVisitRule(tenantId: string, companyId: string, id: string): Promise<CrmVisitRuleDto> {
    await this.crm.assertModuleActive(tenantId);
    const row = await this.prisma.crmVisitRule.findFirst({
      where: { id, tenantId, companyId },
      include: {
        team: { select: { name: true } },
        owner: { select: { fullName: true } },
      },
    });
    if (!row) throw new NotFoundException('Visits to leads rule not found');
    const [tagMap, counts] = await Promise.all([
      this.resolveTagMap(tenantId, companyId, row.tagIds ?? []),
      this.resolveVisitRuleCounts(tenantId, companyId, [row.id]),
    ]);
    return this.toVisitRuleDto(row, tagMap, counts);
  }

  private assertValidVisitRegex(urlRegex?: string | null) {
    try {
      assertSafeUrlRegex(urlRegex);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : 'Invalid URL expression');
    }
  }

  async createVisitRule(tenantId: string, companyId: string, userId: string, dto: CreateVisitRuleDto): Promise<CrmVisitRuleDto> {
    await this.crm.assertModuleActive(tenantId);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Rule name is required');
    this.assertValidVisitRegex(dto.urlRegex);
    this.validateSizeBounds(dto.filterOnSize, dto.companySizeMin, dto.companySizeMax);
    await this.assertUniqueName('crmVisitRule', tenantId, companyId, name, undefined, 'visit rule');
    await assertOwned(this.prisma, { tenantId, companyId }, {
      salesTeam: [dto.teamId],
      user: [dto.ownerId],
      tag: dto.tagIds,
    });
    const { priority, priorityStars } = priorityFromInput(dto.priority, dto.priorityStars);

    const created = await this.prisma.crmVisitRule.create({
      data: {
        tenantId,
        companyId,
        name,
        isActive: dto.isActive ?? true,
        sequence: dto.sequence ?? 10,
        leadFor: dto.leadFor ?? 'COMPANIES',
        countries: (dto.countries ?? []).map((c) => c.trim()).filter(Boolean),
        states: (dto.states ?? []).map((s) => s.trim()).filter(Boolean),
        urlRegex: dto.urlRegex?.trim() || null,
        industries: (dto.industries ?? []).map((i) => i.trim()).filter(Boolean),
        filterOnSize: dto.filterOnSize ?? false,
        companySizeMin: dto.companySizeMin ?? 1,
        companySizeMax: dto.companySizeMax ?? 1000,
        contactFilterType: dto.contactFilterType ?? 'ROLE',
        preferredRole: dto.preferredRole || null,
        otherRoles: (dto.otherRoles ?? []).map((r) => r.trim()).filter(Boolean),
        seniority: dto.seniority || null,
        extraContacts: dto.extraContacts ?? 1,
        leadType: dto.leadType ?? 'OPPORTUNITY',
        suffix: dto.suffix?.trim() || null,
        teamId: dto.teamId || null,
        ownerId: dto.ownerId || null,
        tagIds: Array.from(new Set(dto.tagIds ?? [])),
        priority,
        priorityStars,
        createdById: userId,
        updatedById: userId,
      },
    });
    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_VISIT_RULE_CREATED',
      entity: 'CrmVisitRule',
      entityId: created.id,
      payload: { name: created.name, urlRegex: created.urlRegex },
    });
    return this.getVisitRule(tenantId, companyId, created.id);
  }

  async updateVisitRule(tenantId: string, companyId: string, userId: string, id: string, dto: UpdateVisitRuleDto): Promise<CrmVisitRuleDto> {
    await this.crm.assertModuleActive(tenantId);
    const existing = await this.prisma.crmVisitRule.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Visits to leads rule not found');
    const name = dto.name?.trim();
    if (dto.name !== undefined && !name) throw new BadRequestException('Rule name is required');
    if (dto.urlRegex !== undefined) this.assertValidVisitRegex(dto.urlRegex);
    this.validateSizeBounds(
      dto.filterOnSize ?? existing.filterOnSize,
      dto.companySizeMin ?? existing.companySizeMin,
      dto.companySizeMax ?? existing.companySizeMax,
    );
    if (name && name.toLowerCase() !== existing.name.toLowerCase()) {
      await this.assertUniqueName('crmVisitRule', tenantId, companyId, name, id, 'visit rule');
    }
    await assertOwned(this.prisma, { tenantId, companyId }, {
      salesTeam: [dto.teamId],
      user: [dto.ownerId],
      tag: dto.tagIds,
    });
    const pr =
      dto.priority !== undefined || dto.priorityStars !== undefined
        ? priorityFromInput(dto.priority ?? existing.priority, dto.priorityStars ?? existing.priorityStars)
        : null;

    await this.prisma.crmVisitRule.update({
      where: { id },
      data: {
        ...(name ? { name } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
        ...(dto.leadFor !== undefined ? { leadFor: dto.leadFor } : {}),
        ...(dto.countries !== undefined ? { countries: dto.countries.map((c) => c.trim()).filter(Boolean) } : {}),
        ...(dto.states !== undefined ? { states: dto.states.map((s) => s.trim()).filter(Boolean) } : {}),
        ...(dto.urlRegex !== undefined ? { urlRegex: dto.urlRegex?.trim() || null } : {}),
        ...(dto.industries !== undefined ? { industries: dto.industries.map((i) => i.trim()).filter(Boolean) } : {}),
        ...(dto.filterOnSize !== undefined ? { filterOnSize: dto.filterOnSize } : {}),
        ...(dto.companySizeMin !== undefined ? { companySizeMin: dto.companySizeMin } : {}),
        ...(dto.companySizeMax !== undefined ? { companySizeMax: dto.companySizeMax } : {}),
        ...(dto.contactFilterType !== undefined ? { contactFilterType: dto.contactFilterType } : {}),
        ...(dto.preferredRole !== undefined ? { preferredRole: dto.preferredRole || null } : {}),
        ...(dto.otherRoles !== undefined ? { otherRoles: dto.otherRoles.map((r) => r.trim()).filter(Boolean) } : {}),
        ...(dto.seniority !== undefined ? { seniority: dto.seniority || null } : {}),
        ...(dto.extraContacts !== undefined ? { extraContacts: dto.extraContacts } : {}),
        ...(dto.leadType !== undefined ? { leadType: dto.leadType } : {}),
        ...(dto.suffix !== undefined ? { suffix: dto.suffix?.trim() || null } : {}),
        ...(dto.teamId !== undefined ? { teamId: dto.teamId || null } : {}),
        ...(dto.ownerId !== undefined ? { ownerId: dto.ownerId || null } : {}),
        ...(dto.tagIds !== undefined ? { tagIds: Array.from(new Set(dto.tagIds)) } : {}),
        ...(pr ? { priority: pr.priority, priorityStars: pr.priorityStars } : {}),
        updatedById: userId,
        version: { increment: 1 },
      },
    });
    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_VISIT_RULE_UPDATED',
      entity: 'CrmVisitRule',
      entityId: id,
      payload: { name: name ?? existing.name, changed: Object.keys(dto) },
    });
    return this.getVisitRule(tenantId, companyId, id);
  }

  async deleteVisitRule(tenantId: string, companyId: string, userId: string, id: string): Promise<{ success: boolean }> {
    await this.crm.assertModuleActive(tenantId);
    const existing = await this.prisma.crmVisitRule.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Visits to leads rule not found');
    await this.prisma.crmVisitRule.delete({ where: { id } });
    await this.audit.log({ tenantId, companyId, userId, action: 'CRM_VISIT_RULE_DELETED', entity: 'CrmVisitRule', entityId: id, payload: { name: existing.name } });
    return { success: true };
  }

  async evaluateVisit(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: EvaluateVisitRuleDto,
  ): Promise<EvaluateCrmVisitResultDto> {
    await this.crm.assertModuleActive(tenantId);
    const activeRules = await this.prisma.crmVisitRule.findMany({
      where: { tenantId, companyId, isActive: true },
      orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
    });

    const { matchedRule, evaluations } = evaluateVisitAgainstRules(dto, activeRules);
    if (!matchedRule || dto.dryRun !== false) {
      return {
        matched: Boolean(matchedRule),
        matchedRuleId: matchedRule?.id ?? null,
        matchedRuleName: matchedRule?.name ?? null,
        createdRecordId: null,
        createdRecordTitle: null,
        createdRecordType: null,
        deduplicatedExistingId: null,
        evaluations,
      };
    }

    const fullRule = activeRules.find((r) => r.id === matchedRule.id)!;

    // Odoo 19 DEFAULT_REVEAL_MONTH_VALID = 6 months deduplication by visitor IP
    if (dto.ipAddress) {
      const sixMonthsAgo = new Date(Date.now() - 180 * 86_400_000);
      const existingByIp = await this.prisma.crmRecord.findFirst({
        where: {
          tenantId,
          companyId,
          visitorIp: dto.ipAddress,
          createdAt: { gte: sixMonthsAgo },
          status: { not: 'ARCHIVED' },
        },
        select: { id: true },
      });
      if (existingByIp) {
        return {
          matched: true,
          matchedRuleId: fullRule.id,
          matchedRuleName: fullRule.name,
          createdRecordId: null,
          createdRecordTitle: null,
          createdRecordType: null,
          deduplicatedExistingId: existingByIp.id,
          evaluations,
        };
      }
    }

    const defaultStage =
      fullRule.leadType === 'OPPORTUNITY'
        ? ((await this.prisma.crmStage.findFirst({ where: { tenantId, companyId, isDefault: true, isActive: true } })) ??
          (await this.prisma.crmStage.findFirst({ where: { tenantId, companyId, isActive: true, isWonStage: false }, orderBy: { sequence: 'asc' } })))
        : null;

    const visitorCompany = dto.companyName?.trim() || 'Identified Web Visitor';
    const suffixText = fullRule.suffix ? ` ${fullRule.suffix}` : '';
    const recordTitle = `${visitorCompany} — ${dto.url}${suffixText}`.slice(0, 220);

    const created = await this.prisma.$transaction(async (tx) => {
      const rec = await tx.crmRecord.create({
        data: {
          tenantId,
          companyId,
          recordType: fullRule.leadType,
          title: recordTitle,
          contactName: dto.contactName || visitorCompany,
          contactTitle: dto.contactRole || fullRule.preferredRole || null,
          email: dto.email || null,
          phone: dto.phone || null,
          city: dto.state || null,
          province: dto.state || null,
          country: dto.country || null,
          source: 'Website Visit',
          description: `Converted from web visit to ${dto.url} via rule "${fullRule.name}".`,
          stageId: defaultStage?.id ?? null,
          teamId: fullRule.teamId,
          ownerId: fullRule.ownerId,
          probability: fullRule.leadType === 'OPPORTUNITY' ? 25 : 15,
          priority: fullRule.priority,
          priorityStars: fullRule.priorityStars,
          status: 'ACTIVE',
          visitRuleId: fullRule.id,
          visitorIp: dto.ipAddress || null,
          createdById: userId,
          ...(fullRule.tagIds.length > 0
            ? { tags: { create: fullRule.tagIds.map((tagId) => ({ tagId })) } }
            : {}),
        },
      });
      await tx.chatterMessage.create({
        data: {
          tenantId,
          companyId,
          documentType: 'CRM_RECORD',
          documentId: rec.id,
          messageType: 'NOTE',
          body: `Website visit matched rule "${fullRule.name}": URL ${dto.url} • Country: ${dto.country || '—'} • Industry: ${dto.industry || '—'} • Size: ${dto.companySize ?? '—'} • IP: ${dto.ipAddress || '—'}.`,
          authorId: userId,
        },
      });
      return rec;
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_VISIT_RULE_CONVERTED',
      entity: 'CrmRecord',
      entityId: created.id,
      payload: { ruleId: fullRule.id, ruleName: fullRule.name, url: dto.url },
    });

    return {
      matched: true,
      matchedRuleId: fullRule.id,
      matchedRuleName: fullRule.name,
      createdRecordId: created.id,
      createdRecordTitle: created.title,
      createdRecordType: created.recordType,
      deduplicatedExistingId: null,
      evaluations,
    };
  }
}
