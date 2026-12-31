import { resolveOrderBy } from '../../common/sorting';
import { CRM_SORT } from './crm-sort';
import { assertOwned } from '../../core/commercial/ownership';
import {
  computePredictiveProbability,
  deriveLeadEnrichmentFromDomain,
  isRecordStageRotting,
  planLeadAssignments,
  planOpportunityMerge,
} from './crm-domain-engine';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { Prisma, CrmPriority } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { CrmRepository } from './crm.repository';
import { ContactsService } from '../contacts/contacts.service';
import {
  CreateLeadDto,
  UpdateLeadDto,
  ConvertLeadDto,
  CreateOpportunityDto,
  UpdateOpportunityDto,
  ChangeOpportunityStageDto,
  OpportunityLostDto,
  QueryCrmRecordDto,
  MergeOpportunitiesDto,
  QueryCrmCustomersDto,
  CreateActivityDto,
  UpdateActivityDto,
  QueryActivityDto,
  CreateStageDto,
  UpdateStageDto,
  PredictProbabilityDto,
} from './dto/crm.dto';
import {
  CrmRecordListItemDto,
  CrmRecordDetailDto,
  CrmEnrichResultDto,
  CrmNextActivityDto,
  PaginatedCrmRecordsResponse,
  PaginatedCrmActivitiesResponse,
  CrmActivityDto,
  CrmStageDto,
  AutoAssignLeadsResultDto,
  CrmForecastReportDto,
  CrmProbabilityPredictionDto,
} from '@nusa-erp/core-manifest';

function normalizePriority(
  priority?: CrmPriority,
  priorityStars?: number,
): { priority: CrmPriority; priorityStars: number } {
  if (priorityStars !== undefined && priorityStars !== null) {
    const stars = Math.min(3, Math.max(0, priorityStars));
    const starToPriority: Record<number, CrmPriority> = {
      0: 'LOW',
      1: 'MEDIUM',
      2: 'HIGH',
      3: 'URGENT',
    };
    return { priority: priority || starToPriority[stars] || 'MEDIUM', priorityStars: stars };
  }
  if (priority) {
    const priorityToStar: Record<CrmPriority, number> = {
      LOW: 0,
      MEDIUM: 1,
      HIGH: 2,
      URGENT: 3,
    };
    return { priority, priorityStars: priorityToStar[priority] ?? 1 };
  }
  return { priority: 'MEDIUM', priorityStars: 1 };
}

@Injectable()
export class CrmService {
  private readonly logger = new Logger(CrmService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crmRepo: CrmRepository,
    private readonly contactsService: ContactsService,
    private readonly audit: AuditService,
  ) { }

  /**
   * Verify that the CRM module is installed and active for the tenant
   */
  async assertModuleActive(tenantId: string): Promise<void> {
    const installation = await this.prisma.moduleInstallation.findUnique({
      where: {
        tenantId_moduleId: {
          tenantId,
          moduleId: 'crm',
        },
      },
    });

    if (!installation || installation.status !== 'INSTALLED') {
      throw new ForbiddenException(
        'The CRM module is not installed or is disabled for this company',
      );
    }
  }

  private async validateUserInCompany(
    tenantId: string,
    companyId: string,
    userId: string,
  ): Promise<void> {
    const membership = await this.prisma.membership.findFirst({
      where: { tenantId, companyId, userId, isActive: true },
    });
    if (!membership) {
      throw new BadRequestException(
        'The selected user is not an active member of this company',
      );
    }
  }

  /** Builds composite Prisma AND clauses for date range, Member Level, Lead Generation, UTM, overdue, and activity filters. */
  private async buildExtraRecordFilters(
    tenantId: string,
    companyId: string,
    query: QueryCrmRecordDto,
    dateField: 'createdAt' | 'expectedClosingDate',
    actorUserId?: string,
  ): Promise<Prisma.CrmRecordWhereInput[]> {
    const and: Prisma.CrmRecordWhereInput[] = [];

    if (query.dateFrom || query.dateTo) {
      const gte = query.dateFrom ? new Date(`${query.dateFrom.slice(0, 10)}T00:00:00.000Z`) : undefined;
      const lt = query.dateTo
        ? new Date(new Date(`${query.dateTo.slice(0, 10)}T00:00:00.000Z`).getTime() + 86_400_000)
        : undefined;
      and.push({ [dateField]: { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) } });
    }

    if (query.unassignedOnly) and.push({ ownerId: null });
    if (query.overdueOnly) {
      const startToday = new Date();
      startToday.setUTCHours(0, 0, 0, 0);
      and.push({ expectedClosingDate: { lt: startToday }, status: 'ACTIVE' });
    }
    if (query.rottingOnly) {
      const stages = await this.prisma.crmStage.findMany({
        where: { tenantId, companyId, isActive: true, rottingThresholdDays: { gt: 0 } },
        select: { id: true, rottingThresholdDays: true },
      });
      if (stages.length === 0) {
        and.push({ id: '00000000-0000-0000-0000-000000000000' });
      } else {
        const now = Date.now();
        and.push({
          status: 'ACTIVE',
          OR: stages.map((st) => {
            const cutoff = new Date(now - st.rottingThresholdDays * 86_400_000);
            return {
              stageId: st.id,
              OR: [
                { dateStageChange: { lt: cutoff } },
                { dateStageChange: null, updatedAt: { lt: cutoff } },
              ],
            };
          }),
        });
      }
    }
    if (query.utmCampaignId) and.push({ utmCampaignId: query.utmCampaignId });
    if (query.utmMediumId) and.push({ utmMediumId: query.utmMediumId });
    if (query.utmSourceId) and.push({ utmSourceId: query.utmSourceId });

    if (query.hasActivity || query.activityState) {
      const todayStr = new Date().toISOString().slice(0, 10);
      const dayStart = new Date(`${todayStr}T00:00:00.000Z`);
      const dayEnd = new Date(dayStart.getTime() + 86_400_000);
      const dateCond =
        query.activityState === 'overdue'
          ? { lt: dayStart }
          : query.activityState === 'today'
            ? { gte: dayStart, lt: dayEnd }
            : query.activityState === 'planned'
              ? { gte: dayEnd }
              : undefined;
      const assignedFilter = query.myOnly && actorUserId ? { assignedToId: actorUserId } : {};

      const [recActs, crmActs] = await Promise.all([
        this.prisma.recordActivity.findMany({
          where: {
            tenantId,
            companyId,
            documentType: 'CRM_RECORD',
            status: 'PLANNED',
            ...assignedFilter,
            ...(dateCond ? { dueDate: dateCond } : {}),
          },
          select: { documentId: true },
        }),
        this.prisma.crmActivity.findMany({
          where: {
            tenantId,
            companyId,
            status: 'PENDING',
            ...assignedFilter,
            ...(dateCond ? { dueAt: dateCond } : {}),
          },
          select: { crmRecordId: true },
        }),
      ]);
      const matchingIds = Array.from(
        new Set([...recActs.map((r) => r.documentId), ...crmActs.map((a) => a.crmRecordId)]),
      );
      and.push({ id: { in: matchingIds } });
    }

    if (query.leadGeneration === 'LEAD_MINING') {
      and.push({
        OR: [
          { leadMiningRequestId: { not: null } },
          { source: { equals: 'Lead Mining', mode: 'insensitive' } },
        ],
      });
    } else if (query.leadGeneration === 'VISIT_RULE') {
      and.push({
        OR: [
          { visitRuleId: { not: null } },
          { source: { equals: 'Website Visit', mode: 'insensitive' } },
        ],
      });
    } else if (query.leadGeneration === 'ORGANIC') {
      and.push({
        leadMiningRequestId: null,
        visitRuleId: null,
        OR: [
          { source: null },
          {
            AND: [
              { NOT: { source: { equals: 'Lead Mining', mode: 'insensitive' } } },
              { NOT: { source: { equals: 'Website Visit', mode: 'insensitive' } } },
            ],
          },
        ],
      });
    }

    if (query.memberLevelId) {
      const teamMembers = await this.prisma.salesTeamMember.findMany({
        where: { tenantId, companyId, levelId: query.memberLevelId },
        select: { teamId: true, userId: true },
      });
      const orClauses: Prisma.CrmRecordWhereInput[] = [
        { contact: { memberLevelId: query.memberLevelId } },
      ];
      for (const tm of teamMembers) {
        orClauses.push({ teamId: tm.teamId, ownerId: tm.userId });
      }
      const userIds = Array.from(new Set(teamMembers.map((m) => m.userId)));
      if (userIds.length) {
        orClauses.push({ teamId: null, ownerId: { in: userIds } });
      }
      and.push({ OR: orClauses });
    }

    return and;
  }

  /** Attaches nextActivity & accurate pendingActivitiesCount across universal RecordActivity & legacy CrmActivity in 2 batch queries. */
  private async attachNextActivities(
    tenantId: string,
    companyId: string,
    items: CrmRecordListItemDto[],
  ): Promise<void> {
    if (items.length === 0) return;
    const ids = items.map((i) => i.id);
    const todayStr = new Date().toISOString().slice(0, 10);
    const urgencyOf = (dueStr: string): CrmNextActivityDto['urgency'] =>
      dueStr < todayStr ? 'OVERDUE' : dueStr === todayStr ? 'TODAY' : 'PLANNED';

    const [recordActs, crmActs] = await Promise.all([
      this.prisma.recordActivity.findMany({
        where: { tenantId, companyId, documentType: 'CRM_RECORD', status: 'PLANNED', documentId: { in: ids } },
        orderBy: { dueDate: 'asc' },
        include: {
          activityType: { select: { id: true, name: true, icon: true } },
          assignedTo: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.crmActivity.findMany({
        where: { tenantId, companyId, status: 'PENDING', crmRecordId: { in: ids } },
        orderBy: { dueAt: 'asc' },
        include: { assignee: { select: { id: true, fullName: true } } },
      }),
    ]);

    const grouped = new Map<string, CrmNextActivityDto[]>();
    for (const r of recordActs) {
      const dueStr = r.dueDate.toISOString().slice(0, 10);
      const list = grouped.get(r.documentId) ?? [];
      list.push({
        id: r.id,
        source: 'RECORD',
        typeId: r.activityTypeId,
        typeName: r.activityType?.name || 'Activity',
        typeIcon: r.activityType?.icon || 'mdi-checkbox-marked-circle-outline',
        summary: r.summary,
        dueDate: dueStr,
        urgency: urgencyOf(dueStr),
        assignedToId: r.assignedToId,
        assignedToName: r.assignedTo?.fullName || null,
      });
      grouped.set(r.documentId, list);
    }
    const CRM_TYPE_META: Record<string, { label: string; icon: string }> = {
      CALL: { label: 'Call', icon: 'mdi-phone-outline' },
      EMAIL: { label: 'Email', icon: 'mdi-email-outline' },
      MEETING: { label: 'Meeting', icon: 'mdi-account-group-outline' },
      TODO: { label: 'To-Do', icon: 'mdi-checkbox-marked-circle-outline' },
    };
    for (const c of crmActs) {
      const dueStr = c.dueAt.toISOString().slice(0, 10);
      const meta = CRM_TYPE_META[c.type] ?? { label: 'Activity', icon: 'mdi-calendar-check-outline' };
      const list = grouped.get(c.crmRecordId) ?? [];
      list.push({
        id: c.id,
        source: 'CRM',
        typeId: null,
        typeName: meta.label,
        typeIcon: meta.icon,
        summary: c.title,
        dueDate: dueStr,
        urgency: urgencyOf(dueStr),
        assignedToId: c.assignedToId,
        assignedToName: c.assignee?.fullName || null,
      });
      grouped.set(c.crmRecordId, list);
    }

    for (const item of items) {
      const acts = (grouped.get(item.id) ?? []).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      item.nextActivity = acts[0] ?? null;
      item.pendingActivitiesCount = acts.length;
      const stageRef = item.dateStageChange || item.updatedAt;
      if (item.status === 'ACTIVE' && stageRef) {
        const diffDays = Math.floor((Date.now() - new Date(stageRef).getTime()) / 86_400_000);
        item.daysInStage = diffDays >= 0 ? diffDays : 0;
      }
    }

    const stageIds = Array.from(new Set(items.map((i) => i.stageId).filter(Boolean) as string[]));
    if (stageIds.length > 0) {
      const stages = await this.prisma.crmStage.findMany({
        where: { tenantId, companyId, id: { in: stageIds } },
        select: { id: true, rottingThresholdDays: true },
      });
      const thresholdByStage = new Map(stages.map((s) => [s.id, s.rottingThresholdDays]));
      for (const item of items) {
        item.isRotting = isRecordStageRotting({
          status: item.status,
          daysInStage: item.daysInStage,
          rottingThresholdDays: item.stageId ? thresholdByStage.get(item.stageId) : 0,
        });
      }
    }
  }

  async predictOpportunityProbability(
    tenantId: string,
    companyId: string,
    input: PredictProbabilityDto,
  ): Promise<CrmProbabilityPredictionDto> {
    await this.assertModuleActive(tenantId);
    const [stages, history] = await Promise.all([
      this.prisma.crmStage.findMany({
        where: { tenantId, companyId, isActive: true },
        select: { id: true, name: true, sequence: true, isWonStage: true },
        orderBy: { sequence: 'asc' },
      }),
      this.prisma.crmRecord.findMany({
        where: { tenantId, companyId, recordType: 'OPPORTUNITY', status: { in: ['WON', 'LOST'] } },
        select: { status: true, stageId: true, teamId: true, source: true, email: true, phone: true },
        orderBy: { dateClosed: 'desc' },
        take: 500,
      }),
    ]);

    const targetStage = input.stageId ? stages.find((s) => s.id === input.stageId) : stages[0];
    const maxSequence = stages.reduce((m, s) => Math.max(m, s.sequence), 1);

    return computePredictiveProbability(input, history, targetStage ? {
      name: targetStage.name,
      sequence: targetStage.sequence,
      maxSequence,
      isWonStage: targetStage.isWonStage,
    } : null);
  }

  async createLead(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: CreateLeadDto,
  ) {
    await this.assertModuleActive(tenantId);

    if (dto.ownerId) {
      await this.validateUserInCompany(tenantId, companyId, dto.ownerId);
    }

    if (dto.teamId) {
      const team = await this.prisma.salesTeam.findFirst({
        where: { id: dto.teamId, tenantId, companyId, isActive: true },
      });
      if (!team) {
        throw new BadRequestException('The selected sales team is invalid or inactive');
      }
    }

    if (dto.contactId) {
      await assertOwned(this.prisma, { tenantId, companyId }, { contact: [dto.contactId] });
    }

    const { priority, priorityStars } = normalizePriority(dto.priority, dto.priorityStars);

    await assertOwned(this.prisma, { tenantId, companyId }, {
      utmCampaign: [dto.utmCampaignId],
      utmMedium: [dto.utmMediumId],
      utmSource: [dto.utmSourceId],
      crmRecurringPlan: [dto.recurringPlanId],
      tag: dto.tagIds,
    });

    const lead = await this.crmRepo.createRecord({
      tenant: { connect: { id: tenantId } },
      company: { connect: { id: companyId } },
      recordType: 'LEAD',
      title: dto.title,
      contactName: dto.contactName || null,
      companyName: dto.companyName || null,
      contactTitle: dto.contactTitle || null,
      email: dto.email || null,
      emailCc: dto.emailCc || null,
      phone: dto.phone || null,
      website: dto.website || null,
      language: dto.language || null,
      street: dto.street || null,
      street2: dto.street2 || null,
      city: dto.city || null,
      province: dto.province || null,
      country: dto.country || null,
      postalCode: dto.postalCode || null,
      description: dto.description || null,
      source: dto.source || null,
      referred: dto.referred || null,
      expectedRevenue: dto.expectedRevenue != null ? new Prisma.Decimal(dto.expectedRevenue) : new Prisma.Decimal(0),
      recurringRevenue: dto.recurringRevenue != null ? new Prisma.Decimal(dto.recurringRevenue) : new Prisma.Decimal(0),
      probability: dto.probability != null ? dto.probability : 0,
      expectedClosingDate: dto.expectedClosingDate ? new Date(dto.expectedClosingDate) : null,
      priority,
      priorityStars,
      status: 'ACTIVE',
      assignedAt: dto.ownerId ? new Date() : null,
      createdById: userId,
      ...(dto.contactId ? { contact: { connect: { id: dto.contactId } } } : {}),
      ...(dto.ownerId ? { owner: { connect: { id: dto.ownerId } } } : {}),
      ...(dto.teamId ? { team: { connect: { id: dto.teamId } } } : {}),
      ...(dto.recurringPlanId ? { recurringPlan: { connect: { id: dto.recurringPlanId } } } : {}),
      ...(dto.utmCampaignId ? { utmCampaign: { connect: { id: dto.utmCampaignId } } } : {}),
      ...(dto.utmMediumId ? { utmMedium: { connect: { id: dto.utmMediumId } } } : {}),
      ...(dto.utmSourceId ? { utmSource: { connect: { id: dto.utmSourceId } } } : {}),
      ...(dto.tagIds?.length
        ? {
          tags: {
            create: dto.tagIds.map((tagId) => ({ tagId })),
          },
        }
        : {}),
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_LEAD_CREATED',
      entity: 'CrmRecord',
      entityId: lead.id,
      payload: { title: lead.title, source: lead.source, priority: lead.priority },
    });

    return this.findLeadById(tenantId, companyId, lead.id);
  }

  async findCustomers(tenantId: string, companyId: string, query: QueryCrmCustomersDto) {
    await this.assertModuleActive(tenantId);
    return this.crmRepo.findCustomers(tenantId, companyId, {
      search: query.search,
      page: query.page ?? 1,
      limit: Math.min(100, query.limit ?? 20),
      sortBy: query.sortBy ?? 'name',
      sortOrder: query.sortOrder ?? 'asc',
    });
  }

  async findLeads(
    tenantId: string,
    companyId: string,
    query: QueryCrmRecordDto,
    actorUserId?: string,
  ): Promise<PaginatedCrmRecordsResponse> {
    await this.assertModuleActive(tenantId);

    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 20));
    const skip = (page - 1) * limit;

    const where: Prisma.CrmRecordWhereInput = {
      tenantId,
      companyId,
      recordType: 'LEAD',
    };

    if (query.status) {
      where.status = query.status;
    } else {
      where.status = { not: 'ARCHIVED' };
    }

    if (query.priority) where.priority = query.priority;
    if (query.priorityStars !== undefined) where.priorityStars = query.priorityStars;
    if (query.ownerId) where.ownerId = query.ownerId;
    if (query.teamId) where.teamId = query.teamId;
    if (query.contactId) where.contactId = query.contactId;
    if (query.source) where.source = query.source;
    if (query.leadMiningRequestId) where.leadMiningRequestId = query.leadMiningRequestId;
    if (query.visitRuleId) where.visitRuleId = query.visitRuleId;
    if (query.tagId) {
      where.tags = { some: { tagId: query.tagId } };
    }

    const andFilters = await this.buildExtraRecordFilters(tenantId, companyId, query, 'createdAt', actorUserId);
    if (andFilters.length) where.AND = andFilters;

    if (query.search && query.search.trim()) {
      const q = query.search.trim();
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { companyName: { contains: q, mode: 'insensitive' } },
        { contactName: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [total, records] = await Promise.all([
      this.crmRepo.countRecords(where),
      this.crmRepo.findRecords({
        where,
        skip,
        take: limit,
        orderBy: resolveOrderBy(query.sortBy, query.sortOrder, CRM_SORT, 'createdAt'),
      }),
    ]);

    const data: CrmRecordListItemDto[] = records.map((r: any) => this.mapToListItemDto(r));
    await this.attachNextActivities(tenantId, companyId, data);

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  async findLeadById(
    tenantId: string,
    companyId: string,
    id: string,
  ): Promise<CrmRecordDetailDto> {
    await this.assertModuleActive(tenantId);

    const record = await this.crmRepo.findRecordById(tenantId, companyId, id);
    if (!record || record.recordType !== 'LEAD') {
      throw new NotFoundException(`Lead "${id}" not found`);
    }

    return this.mapToDetailDto(record);
  }

  async updateLead(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: UpdateLeadDto,
  ) {
    await this.assertModuleActive(tenantId);

    const existing = await this.crmRepo.findRecordById(tenantId, companyId, id);
    if (!existing || existing.recordType !== 'LEAD') {
      throw new NotFoundException(`Lead "${id}" not found`);
    }

    if (dto.version !== undefined && dto.version !== existing.version) {
      throw new BadRequestException(
        'This lead was updated by another user. Reload the page and try again',
      );
    }

    if (dto.ownerId && dto.ownerId !== existing.ownerId) {
      await this.validateUserInCompany(tenantId, companyId, dto.ownerId);
    }

    if (dto.teamId && dto.teamId !== existing.teamId) {
      const team = await this.prisma.salesTeam.findFirst({
        where: { id: dto.teamId, tenantId, companyId, isActive: true },
      });
      if (!team) {
        throw new BadRequestException('The selected sales team is invalid or inactive');
      }
    }

    await assertOwned(this.prisma, { tenantId, companyId }, {
      contact: [dto.contactId],
      utmCampaign: [dto.utmCampaignId],
      utmMedium: [dto.utmMediumId],
      utmSource: [dto.utmSourceId],
      crmRecurringPlan: [dto.recurringPlanId],
      tag: dto.tagIds,
    });

    const updateData: Prisma.CrmRecordUpdateInput = {
      updatedById: userId,
      version: { increment: 1 },
    };

    if (dto.title !== undefined) updateData.title = dto.title;
    if (dto.contactId !== undefined) {
      updateData.contact = dto.contactId ? { connect: { id: dto.contactId } } : { disconnect: true };
    }
    if (dto.contactName !== undefined) updateData.contactName = dto.contactName || null;
    if (dto.companyName !== undefined) updateData.companyName = dto.companyName || null;
    if (dto.contactTitle !== undefined) updateData.contactTitle = dto.contactTitle || null;
    if (dto.email !== undefined) updateData.email = dto.email || null;
    if (dto.emailCc !== undefined) updateData.emailCc = dto.emailCc || null;
    if (dto.phone !== undefined) updateData.phone = dto.phone || null;
    if (dto.website !== undefined) updateData.website = dto.website || null;
    if (dto.language !== undefined) updateData.language = dto.language || null;
    if (dto.street !== undefined) updateData.street = dto.street || null;
    if (dto.street2 !== undefined) updateData.street2 = dto.street2 || null;
    if (dto.city !== undefined) updateData.city = dto.city || null;
    if (dto.province !== undefined) updateData.province = dto.province || null;
    if (dto.country !== undefined) updateData.country = dto.country || null;
    if (dto.postalCode !== undefined) updateData.postalCode = dto.postalCode || null;
    if (dto.description !== undefined) updateData.description = dto.description || null;
    if (dto.source !== undefined) updateData.source = dto.source || null;
    if (dto.referred !== undefined) updateData.referred = dto.referred || null;
    if (dto.expectedRevenue !== undefined) {
      updateData.expectedRevenue = new Prisma.Decimal(dto.expectedRevenue);
    }
    if (dto.recurringRevenue !== undefined) {
      updateData.recurringRevenue = new Prisma.Decimal(dto.recurringRevenue);
    }
    if (dto.recurringPlanId !== undefined) {
      updateData.recurringPlan = dto.recurringPlanId ? { connect: { id: dto.recurringPlanId } } : { disconnect: true };
    }
    if (dto.expectedClosingDate !== undefined) {
      updateData.expectedClosingDate = dto.expectedClosingDate ? new Date(dto.expectedClosingDate) : null;
    }
    if (dto.probability !== undefined) updateData.probability = dto.probability;
    if (dto.priority !== undefined || dto.priorityStars !== undefined) {
      const { priority, priorityStars } = normalizePriority(
        dto.priority || (existing.priority as CrmPriority),
        dto.priorityStars ?? existing.priorityStars,
      );
      updateData.priority = priority;
      updateData.priorityStars = priorityStars;
    }
    this.assertNoDirectStatusChange(dto.status, existing.status);
    if (dto.ownerId !== undefined) {
      updateData.owner = dto.ownerId ? { connect: { id: dto.ownerId } } : { disconnect: true };
    }
    if (dto.teamId !== undefined) {
      updateData.team = dto.teamId ? { connect: { id: dto.teamId } } : { disconnect: true };
    }
    if (dto.utmCampaignId !== undefined) {
      updateData.utmCampaign = dto.utmCampaignId ? { connect: { id: dto.utmCampaignId } } : { disconnect: true };
    }
    if (dto.utmMediumId !== undefined) {
      updateData.utmMedium = dto.utmMediumId ? { connect: { id: dto.utmMediumId } } : { disconnect: true };
    }
    if (dto.utmSourceId !== undefined) {
      updateData.utmSource = dto.utmSourceId ? { connect: { id: dto.utmSourceId } } : { disconnect: true };
    }

    // The tags and the record change together: a failure in between must not leave the record without its tags
    await this.prisma.$transaction(async (tx) => {
      if (dto.tagIds !== undefined) {
        await tx.crmRecordTag.deleteMany({ where: { crmRecordId: id } });
        if (dto.tagIds.length > 0) {
          await tx.crmRecordTag.createMany({
            data: Array.from(new Set(dto.tagIds)).map((tagId) => ({ crmRecordId: id, tagId })),
          });
        }
      }
      const resolvedContactId = dto.contactId !== undefined ? dto.contactId : existing.contactId;
      if (dto.syncContact && resolvedContactId && (dto.email !== undefined || dto.phone !== undefined)) {
        await tx.contact.updateMany({
          where: { id: resolvedContactId, tenantId, companyId },
          data: {
            ...(dto.email !== undefined ? { email: dto.email || null } : {}),
            ...(dto.phone !== undefined ? { phone: dto.phone || null } : {}),
          },
        });
      }
      await this.crmRepo.updateRecord(id, existing.version, updateData, tx);
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_LEAD_UPDATED',
      entity: 'CrmRecord',
      entityId: id,
      payload: { title: dto.title, priority: dto.priority, status: dto.status },
    });

    return this.findLeadById(tenantId, companyId, id);
  }

  async archiveLead(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ) {
    await this.assertModuleActive(tenantId);

    const existing = await this.crmRepo.findRecordById(tenantId, companyId, id);
    if (!existing || existing.recordType !== 'LEAD') {
      throw new NotFoundException(`Lead "${id}" not found`);
    }

    await this.crmRepo.updateRecord(id, existing.version, {
      status: 'ARCHIVED',
      updatedById: userId,
      version: { increment: 1 },
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_LEAD_ARCHIVED',
      entity: 'CrmRecord',
      entityId: id,
      payload: { title: existing.title },
    });

    return { success: true, message: 'Lead archived' };
  }

  async convertLead(
    tenantId: string,
    companyId: string,
    userId: string,
    leadId: string,
    dto: ConvertLeadDto,
  ) {
    await this.assertModuleActive(tenantId);

    return this.prisma.$transaction(async (tx) => {
      const lead = await tx.crmRecord.findFirst({
        where: { id: leadId, tenantId, companyId },
      });

      if (!lead || lead.recordType !== 'LEAD') {
        throw new NotFoundException(`Lead "${leadId}" not found`);
      }

      if (lead.convertedAt || lead.status === 'ARCHIVED') {
        throw new BadRequestException(
          'This lead has already been converted or archived',
        );
      }
      if (lead.status !== 'ACTIVE') {
        throw new BadRequestException('A lost lead cannot be converted: reopen it first');
      }

      let contactId = dto.contactId || lead.contactId;

      if (dto.createNewContact) {
        // Odoo links the lead to the customer that already has its email instead of creating a second one
        const sameEmail = lead.email
          ? await tx.contact.findFirst({
            where: { tenantId, companyId, isActive: true, email: { equals: lead.email.trim(), mode: 'insensitive' } },
            orderBy: { createdAt: 'asc' },
            select: { id: true },
          })
          : null;
        if (sameEmail) {
          contactId = sameEmail.id;
        } else {
          const contactName = (dto.newContactName || lead.companyName || lead.contactName || lead.title).trim();
          const newContact = await tx.contact.create({
            data: {
              tenantId,
              companyId,
              name: contactName,
              email: lead.email,
              phone: lead.phone,
              website: lead.website,
              jobPosition: lead.contactTitle,
              type: lead.companyName && !lead.contactName ? 'COMPANY' : 'PERSON',
              isCustomer: true,
              notes: `Created automatically when the CRM lead was converted: ${lead.title}`,
              createdById: userId,
            },
          });
          contactId = newContact.id;
        }
      } else if (contactId) {
        const existingContact = await tx.contact.findFirst({
          where: { id: contactId, tenantId, companyId },
        });
        if (!existingContact) {
          throw new BadRequestException('The selected contact is not valid for the active company');
        }
      }

      let stageId = dto.stageId;
      let intoWonStage = false;
      if (stageId) {
        const stage = await tx.crmStage.findFirst({
          where: { id: stageId, tenantId, companyId, isActive: true },
        });
        if (!stage) {
          throw new BadRequestException('The selected stage is invalid or inactive');
        }
        intoWonStage = stage.isWonStage;
      } else {
        const defaultStage =
          (await tx.crmStage.findFirst({ where: { tenantId, companyId, isDefault: true, isActive: true } })) ??
          (await tx.crmStage.findFirst({ where: { tenantId, companyId, isActive: true, isWonStage: false }, orderBy: { sequence: 'asc' } }));
        stageId = defaultStage?.id || undefined;
      }

      const convertedOpp = await tx.crmRecord.update({
        where: { id: leadId },
        data: {
          recordType: 'OPPORTUNITY',
          stageId,
          contactId,
          contactName: dto.newContactName || lead.contactName,
          convertedAt: new Date(),
          // Converting straight into a won stage wins the opportunity, as moving an opportunity there does
          status: intoWonStage ? 'WON' : 'ACTIVE',
          ...(intoWonStage ? { dateClosed: new Date() } : {}),
          expectedRevenue: dto.expectedRevenue != null ? new Prisma.Decimal(dto.expectedRevenue) : lead.expectedRevenue,
          probability: intoWonStage ? 100 : dto.probability != null ? dto.probability : (lead.probability > 0 ? lead.probability : 20),
          expectedClosingDate: dto.expectedClosingDate ? new Date(dto.expectedClosingDate) : lead.expectedClosingDate,
          updatedById: userId,
          version: { increment: 1 },
        },
        include: {
          stage: { select: { id: true, name: true, sequence: true } },
          owner: { select: { id: true, fullName: true, email: true } },
          contact: { select: { id: true, name: true, email: true, phone: true, type: true } },
          activities: {
            orderBy: { dueAt: 'asc' },
            include: { assignee: { select: { id: true, fullName: true, email: true } } },
          },
        },
      });

      await this.audit.log({
        tenantId,
        companyId,
        userId,
        action: 'CRM_LEAD_CONVERTED',
        entity: 'CrmRecord',
        entityId: leadId,
        payload: {
          title: convertedOpp.title,
          stageId,
          contactId,
          expectedRevenue: convertedOpp.expectedRevenue.toString(),
        },
      });

      return this.mapToDetailDto(convertedOpp);
    });
  }

  async createOpportunity(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: CreateOpportunityDto,
  ) {
    await this.assertModuleActive(tenantId);

    if (dto.ownerId) {
      await this.validateUserInCompany(tenantId, companyId, dto.ownerId);
    }

    if (dto.teamId) {
      const team = await this.prisma.salesTeam.findFirst({
        where: { id: dto.teamId, tenantId, companyId, isActive: true },
      });
      if (!team) {
        throw new BadRequestException('The selected sales team is invalid or inactive');
      }
    }

    if (dto.contactId) {
      const contact = await this.prisma.contact.findFirst({
        where: { id: dto.contactId, tenantId, companyId },
      });
      if (!contact) {
        throw new BadRequestException('The selected contact is not valid for the active company');
      }
    }

    await assertOwned(this.prisma, { tenantId, companyId }, {
      utmCampaign: [dto.utmCampaignId],
      utmMedium: [dto.utmMediumId],
      utmSource: [dto.utmSourceId],
      crmRecurringPlan: [dto.recurringPlanId],
      tag: dto.tagIds,
    });

    let stageId = dto.stageId;
    let targetStage: any = null;
    if (stageId) {
      targetStage = await this.crmRepo.findStageById(tenantId, companyId, stageId);
      if (!targetStage || !targetStage.isActive) {
        throw new BadRequestException('The selected stage is invalid or inactive');
      }
    } else {
      const defaultStage = await this.crmRepo.findDefaultStage(tenantId, companyId);
      stageId = defaultStage?.id || undefined;
      targetStage = defaultStage;
    }

    const { priority, priorityStars } = normalizePriority(dto.priority, dto.priorityStars);

    const isWon = targetStage?.isWonStage === true;
    const now = new Date();
    const prediction = await this.predictOpportunityProbability(tenantId, companyId, {
      stageId,
      teamId: dto.teamId,
      source: dto.source,
      email: dto.email,
      phone: dto.phone,
    });

    const opp = await this.crmRepo.createRecord({
      tenant: { connect: { id: tenantId } },
      company: { connect: { id: companyId } },
      recordType: 'OPPORTUNITY',
      title: dto.title,
      contactName: dto.contactName || null,
      companyName: dto.companyName || null,
      contactTitle: dto.contactTitle || null,
      email: dto.email || null,
      emailCc: dto.emailCc || null,
      phone: dto.phone || null,
      website: dto.website || null,
      language: dto.language || null,
      street: dto.street || null,
      street2: dto.street2 || null,
      city: dto.city || null,
      province: dto.province || null,
      country: dto.country || null,
      postalCode: dto.postalCode || null,
      description: dto.description || null,
      source: dto.source || null,
      referred: dto.referred || null,
      expectedRevenue: dto.expectedRevenue != null ? new Prisma.Decimal(dto.expectedRevenue) : new Prisma.Decimal(0),
      recurringRevenue: dto.recurringRevenue != null ? new Prisma.Decimal(dto.recurringRevenue) : new Prisma.Decimal(0),
      probability: isWon ? 100 : (dto.probability != null ? dto.probability : prediction.automatedProbability),
      automatedProbability: isWon ? 100 : prediction.automatedProbability,
      colorHex: dto.colorHex || null,
      expectedClosingDate: dto.expectedClosingDate ? new Date(dto.expectedClosingDate) : null,
      priority,
      priorityStars,
      status: isWon ? 'WON' : 'ACTIVE',
      assignedAt: dto.ownerId ? now : null,
      dateClosed: isWon ? now : null,
      dateStageChange: now,
      createdById: userId,
      ...(stageId ? { stage: { connect: { id: stageId } } } : {}),
      ...(dto.contactId ? { contact: { connect: { id: dto.contactId } } } : {}),
      ...(dto.ownerId ? { owner: { connect: { id: dto.ownerId } } } : {}),
      ...(dto.teamId ? { team: { connect: { id: dto.teamId } } } : {}),
      ...(dto.recurringPlanId ? { recurringPlan: { connect: { id: dto.recurringPlanId } } } : {}),
      ...(dto.utmCampaignId ? { utmCampaign: { connect: { id: dto.utmCampaignId } } } : {}),
      ...(dto.utmMediumId ? { utmMedium: { connect: { id: dto.utmMediumId } } } : {}),
      ...(dto.utmSourceId ? { utmSource: { connect: { id: dto.utmSourceId } } } : {}),
      ...(dto.tagIds?.length
        ? {
          tags: {
            create: dto.tagIds.map((tagId) => ({ tagId })),
          },
        }
        : {}),
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_OPPORTUNITY_CREATED',
      entity: 'CrmRecord',
      entityId: opp.id,
      payload: { title: opp.title, stageId, expectedRevenue: opp.expectedRevenue.toString() },
    });

    return this.findOpportunityById(tenantId, companyId, opp.id);
  }

  async findOpportunities(
    tenantId: string,
    companyId: string,
    query: QueryCrmRecordDto,
    actorUserId?: string,
  ): Promise<PaginatedCrmRecordsResponse> {
    await this.assertModuleActive(tenantId);

    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 20));
    const skip = (page - 1) * limit;

    const where: Prisma.CrmRecordWhereInput = {
      tenantId,
      companyId,
      recordType: 'OPPORTUNITY',
    };

    if (query.status) {
      where.status = query.status;
    } else {
      where.status = { not: 'ARCHIVED' };
    }

    if (query.stageId) where.stageId = query.stageId;
    if (query.priority) where.priority = query.priority;
    if (query.priorityStars !== undefined) where.priorityStars = query.priorityStars;
    if (query.ownerId) where.ownerId = query.ownerId;
    if (query.teamId) where.teamId = query.teamId;
    if (query.contactId) where.contactId = query.contactId;
    if (query.source) where.source = query.source;
    if (query.leadMiningRequestId) where.leadMiningRequestId = query.leadMiningRequestId;
    if (query.visitRuleId) where.visitRuleId = query.visitRuleId;
    if (query.tagId) {
      where.tags = { some: { tagId: query.tagId } };
    }

    const andFilters = await this.buildExtraRecordFilters(tenantId, companyId, query, 'createdAt', actorUserId);
    if (andFilters.length) where.AND = andFilters;

    if (query.search && query.search.trim()) {
      const q = query.search.trim();
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { companyName: { contains: q, mode: 'insensitive' } },
        { contactName: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [total, records] = await Promise.all([
      this.crmRepo.countRecords(where),
      this.crmRepo.findRecords({
        where,
        skip,
        take: limit,
        orderBy: resolveOrderBy(query.sortBy, query.sortOrder, CRM_SORT, 'createdAt'),
      }),
    ]);

    const data: CrmRecordListItemDto[] = records.map((r: any) => this.mapToListItemDto(r));
    await this.attachNextActivities(tenantId, companyId, data);

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  async findOpportunityById(
    tenantId: string,
    companyId: string,
    id: string,
  ): Promise<CrmRecordDetailDto> {
    await this.assertModuleActive(tenantId);

    const record = await this.crmRepo.findRecordById(tenantId, companyId, id);
    if (!record || record.recordType !== 'OPPORTUNITY') {
      throw new NotFoundException(`Opportunity "${id}" not found`);
    }

    return this.mapToDetailDto(record);
  }

  async updateOpportunity(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: UpdateOpportunityDto,
  ) {
    await this.assertModuleActive(tenantId);

    const existing = await this.crmRepo.findRecordById(tenantId, companyId, id);
    if (!existing || existing.recordType !== 'OPPORTUNITY') {
      throw new NotFoundException(`Opportunity "${id}" not found`);
    }

    if (dto.version !== undefined && dto.version !== existing.version) {
      throw new BadRequestException(
        'This opportunity was updated by another user. Reload the page and try again',
      );
    }

    if (dto.ownerId && dto.ownerId !== existing.ownerId) {
      await this.validateUserInCompany(tenantId, companyId, dto.ownerId);
    }

    if (dto.teamId && dto.teamId !== existing.teamId) {
      const team = await this.prisma.salesTeam.findFirst({
        where: { id: dto.teamId, tenantId, companyId, isActive: true },
      });
      if (!team) {
        throw new BadRequestException('The selected sales team is invalid or inactive');
      }
    }

    await assertOwned(
      this.prisma,
      { tenantId, companyId },
      {
        contact: [dto.contactId],
        crmLostReason: [dto.lostReasonId],
        crmStage: [dto.stageId],
        crmRecurringPlan: [dto.recurringPlanId],
        utmCampaign: [dto.utmCampaignId],
        utmMedium: [dto.utmMediumId],
        utmSource: [dto.utmSourceId],
        tag: dto.tagIds,
      },
    );

    if (dto.stageId === null) {
      throw new BadRequestException('An opportunity always has a stage');
    }
    let isAutoWon = false;
    if (dto.stageId && dto.stageId !== existing.stageId) {
      if (existing.status !== 'ACTIVE') {
        throw new BadRequestException(
          'A won, lost or archived opportunity cannot change stage. Reopen the opportunity first',
        );
      }
      const stage = await this.crmRepo.findStageById(tenantId, companyId, dto.stageId);
      if (!stage || !stage.isActive) {
        throw new BadRequestException('The stage is invalid or inactive');
      }
      if (stage.isWonStage) {
        isAutoWon = true;
      }
    }

    const updateData: Prisma.CrmRecordUpdateInput = {
      updatedById: userId,
      version: { increment: 1 },
    };

    if (dto.title !== undefined) updateData.title = dto.title;
    if (dto.contactId !== undefined) {
      updateData.contact = dto.contactId ? { connect: { id: dto.contactId } } : { disconnect: true };
    }
    if (dto.contactName !== undefined) updateData.contactName = dto.contactName || null;
    if (dto.companyName !== undefined) updateData.companyName = dto.companyName || null;
    if (dto.contactTitle !== undefined) updateData.contactTitle = dto.contactTitle || null;
    if (dto.email !== undefined) updateData.email = dto.email || null;
    if (dto.emailCc !== undefined) updateData.emailCc = dto.emailCc || null;
    if (dto.phone !== undefined) updateData.phone = dto.phone || null;
    if (dto.website !== undefined) updateData.website = dto.website || null;
    if (dto.language !== undefined) updateData.language = dto.language || null;
    if (dto.street !== undefined) updateData.street = dto.street || null;
    if (dto.street2 !== undefined) updateData.street2 = dto.street2 || null;
    if (dto.city !== undefined) updateData.city = dto.city || null;
    if (dto.province !== undefined) updateData.province = dto.province || null;
    if (dto.country !== undefined) updateData.country = dto.country || null;
    if (dto.postalCode !== undefined) updateData.postalCode = dto.postalCode || null;
    if (dto.description !== undefined) updateData.description = dto.description || null;
    if (dto.source !== undefined) updateData.source = dto.source || null;
    if (dto.referred !== undefined) updateData.referred = dto.referred || null;
    if (dto.expectedRevenue !== undefined) {
      updateData.expectedRevenue = new Prisma.Decimal(dto.expectedRevenue);
    }
    if (dto.recurringRevenue !== undefined) {
      updateData.recurringRevenue = new Prisma.Decimal(dto.recurringRevenue);
    }
    if (dto.recurringPlanId !== undefined) {
      updateData.recurringPlan = dto.recurringPlanId ? { connect: { id: dto.recurringPlanId } } : { disconnect: true };
    }
    if (dto.probability !== undefined) updateData.probability = dto.probability;
    if (dto.expectedClosingDate !== undefined) {
      updateData.expectedClosingDate = dto.expectedClosingDate ? new Date(dto.expectedClosingDate) : null;
    }
    if (dto.priority !== undefined || dto.priorityStars !== undefined) {
      const { priority, priorityStars } = normalizePriority(
        dto.priority || (existing.priority as CrmPriority),
        dto.priorityStars ?? existing.priorityStars,
      );
      updateData.priority = priority;
      updateData.priorityStars = priorityStars;
    }
    this.assertNoDirectStatusChange(dto.status, existing.status);
    if (dto.lostReason !== undefined) updateData.lostReason = dto.lostReason || null;
    if (dto.lostReasonId !== undefined) {
      updateData.lostReasonRef = dto.lostReasonId ? { connect: { id: dto.lostReasonId } } : { disconnect: true };
    }
    if (dto.lostReasonDetail !== undefined) updateData.lostReasonDetail = dto.lostReasonDetail || null;
    if (dto.colorHex !== undefined) updateData.colorHex = dto.colorHex || null;

    const predictorTouched =
      dto.stageId !== undefined ||
      dto.teamId !== undefined ||
      dto.source !== undefined ||
      dto.email !== undefined ||
      dto.phone !== undefined;
    if (predictorTouched && existing.status === 'ACTIVE' && !isAutoWon) {
      const prediction = await this.predictOpportunityProbability(tenantId, companyId, {
        stageId: dto.stageId ?? existing.stageId ?? undefined,
        teamId: dto.teamId !== undefined ? dto.teamId : existing.teamId ?? undefined,
        source: dto.source !== undefined ? dto.source : existing.source ?? undefined,
        email: dto.email !== undefined ? dto.email : existing.email ?? undefined,
        phone: dto.phone !== undefined ? dto.phone : existing.phone ?? undefined,
      });
      updateData.automatedProbability = prediction.automatedProbability;
      const wasAuto = Math.abs(existing.probability - (existing.automatedProbability || existing.probability)) <= 1;
      if (dto.probability === undefined && wasAuto) {
        updateData.probability = prediction.automatedProbability;
      }
    }

    if (dto.stageId && dto.stageId !== existing.stageId) {
      updateData.stage = { connect: { id: dto.stageId } };
      updateData.dateStageChange = new Date();
      if (isAutoWon) {
        updateData.status = 'WON';
        updateData.probability = 100;
        updateData.automatedProbability = 100;
        updateData.dateClosed = new Date();
      }
    }
    if (dto.ownerId !== undefined) {
      updateData.owner = dto.ownerId ? { connect: { id: dto.ownerId } } : { disconnect: true };
      if (dto.ownerId && !existing.assignedAt) {
        updateData.assignedAt = new Date();
      }
    }
    if (dto.teamId !== undefined) {
      updateData.team = dto.teamId ? { connect: { id: dto.teamId } } : { disconnect: true };
    }
    if (dto.utmCampaignId !== undefined) {
      updateData.utmCampaign = dto.utmCampaignId ? { connect: { id: dto.utmCampaignId } } : { disconnect: true };
    }
    if (dto.utmMediumId !== undefined) {
      updateData.utmMedium = dto.utmMediumId ? { connect: { id: dto.utmMediumId } } : { disconnect: true };
    }
    if (dto.utmSourceId !== undefined) {
      updateData.utmSource = dto.utmSourceId ? { connect: { id: dto.utmSourceId } } : { disconnect: true };
    }

    // The tags and the record change together: a failure in between must not leave the record without its tags
    await this.prisma.$transaction(async (tx) => {
      if (dto.tagIds !== undefined) {
        await tx.crmRecordTag.deleteMany({ where: { crmRecordId: id } });
        if (dto.tagIds.length > 0) {
          await tx.crmRecordTag.createMany({
            data: Array.from(new Set(dto.tagIds)).map((tagId) => ({ crmRecordId: id, tagId })),
          });
        }
      }
      const resolvedContactId = dto.contactId !== undefined ? dto.contactId : existing.contactId;
      if (dto.syncContact && resolvedContactId && (dto.email !== undefined || dto.phone !== undefined)) {
        await tx.contact.updateMany({
          where: { id: resolvedContactId, tenantId, companyId },
          data: {
            ...(dto.email !== undefined ? { email: dto.email || null } : {}),
            ...(dto.phone !== undefined ? { phone: dto.phone || null } : {}),
          },
        });
      }
      await this.crmRepo.updateRecord(id, existing.version, updateData, tx);
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_OPPORTUNITY_UPDATED',
      entity: 'CrmRecord',
      entityId: id,
      payload: { title: dto.title, stageId: dto.stageId, status: dto.status },
    });

    return this.findOpportunityById(tenantId, companyId, id);
  }

  async changeOpportunityStage(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: ChangeOpportunityStageDto,
  ) {
    await this.assertModuleActive(tenantId);

    const existing = await this.crmRepo.findRecordById(tenantId, companyId, id);
    if (!existing || existing.recordType !== 'OPPORTUNITY') {
      throw new NotFoundException(`Opportunity "${id}" not found`);
    }

    if (existing.status === 'WON' || existing.status === 'LOST') {
      throw new BadRequestException(
        'A won or lost opportunity cannot change stage. Reopen the opportunity first',
      );
    }

    const stage = await this.crmRepo.findStageById(tenantId, companyId, dto.stageId);
    if (!stage || !stage.isActive) {
      throw new BadRequestException('The target stage is invalid or inactive');
    }

    const now = new Date();
    const isWonStage = stage.isWonStage === true;
    const prediction = await this.predictOpportunityProbability(tenantId, companyId, {
      stageId: dto.stageId,
      teamId: existing.teamId ?? undefined,
      source: existing.source ?? undefined,
      email: existing.email ?? undefined,
      phone: existing.phone ?? undefined,
    });
    const wasAuto = Math.abs(existing.probability - (existing.automatedProbability || existing.probability)) <= 1;

    await this.crmRepo.updateRecord(id, existing.version, {
      stage: { connect: { id: dto.stageId } },
      dateStageChange: now,
      automatedProbability: isWonStage ? 100 : prediction.automatedProbability,
      ...(!isWonStage && wasAuto ? { probability: prediction.automatedProbability } : {}),
      ...(isWonStage
        ? {
          status: 'WON',
          probability: 100,
          dateClosed: now,
        }
        : {}),
      updatedById: userId,
      version: { increment: 1 },
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: isWonStage ? 'CRM_OPPORTUNITY_WON' : 'CRM_STAGE_CHANGED',
      entity: 'CrmRecord',
      entityId: id,
      payload: {
        fromStageId: existing.stageId,
        toStageId: dto.stageId,
        stageName: stage.name,
        autoWon: isWonStage,
      },
    });

    return this.findOpportunityById(tenantId, companyId, id);
  }

  /**
   * The status moves only through the actions that carry its side effects (won: probability and close date, lost: a reason,
   * reopen, archive). Writing it through an update used to leave a "won" opportunity at its old probability.
   */
  private assertNoDirectStatusChange(requested: string | undefined, current: string): void {
    if (requested !== undefined && requested !== current) {
      throw new BadRequestException('The status cannot be edited directly: use Mark won, Mark lost, Reopen or Archive');
    }
  }

  async markWon(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ) {
    await this.assertModuleActive(tenantId);

    const existing = await this.crmRepo.findRecordById(tenantId, companyId, id);
    if (!existing || existing.recordType !== 'OPPORTUNITY') {
      throw new NotFoundException(`Opportunity "${id}" not found`);
    }

    if (existing.status !== 'ACTIVE') {
      throw new BadRequestException(
        existing.status === 'WON' ? 'This opportunity is already won' : `A ${existing.status.toLowerCase()} opportunity cannot be won: reopen it first`,
      );
    }

    const now = new Date();

    // Check if there is a stage flagged with isWonStage
    const wonStage = await this.prisma.crmStage.findFirst({
      where: { tenantId, companyId, isWonStage: true, isActive: true },
    });

    await this.crmRepo.updateRecord(id, existing.version, {
      status: 'WON',
      probability: 100,
      dateClosed: now,
      dateStageChange: now,
      ...(wonStage && existing.stageId !== wonStage.id
        ? { stage: { connect: { id: wonStage.id } } }
        : {}),
      updatedById: userId,
      version: { increment: 1 },
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_OPPORTUNITY_WON',
      entity: 'CrmRecord',
      entityId: id,
      payload: { title: existing.title, expectedRevenue: existing.expectedRevenue.toString() },
    });

    return this.findOpportunityById(tenantId, companyId, id);
  }

  async markLost(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: OpportunityLostDto,
    type: 'LEAD' | 'OPPORTUNITY' = 'OPPORTUNITY',
  ) {
    await this.assertModuleActive(tenantId);

    const existing = await this.crmRepo.findRecordById(tenantId, companyId, id);
    if (!existing || existing.recordType !== type) {
      throw new NotFoundException(`${type === 'LEAD' ? 'Lead' : 'Opportunity'} "${id}" not found`);
    }

    if (existing.status !== 'ACTIVE') {
      throw new BadRequestException(
        existing.status === 'LOST' ? 'This record is already lost' : `A ${existing.status.toLowerCase()} record cannot be marked lost: reopen it first`,
      );
    }

    let lostReasonText = dto.lostReason;
    if (dto.lostReasonId) {
      const reason = await this.prisma.crmLostReason.findFirst({
        where: { id: dto.lostReasonId, tenantId, companyId },
      });
      // The id is connected below: it must be a lost reason of this company
      if (!reason) throw new BadRequestException('The selected lost reason was not found in the active company');
      if (!lostReasonText) {
        lostReasonText = reason.name;
      }
    }

    if (!lostReasonText) {
      lostReasonText = 'Lost';
    }

    const now = new Date();

    await this.crmRepo.updateRecord(id, existing.version, {
      status: 'LOST',
      lostReason: lostReasonText,
      lostReasonDetail: dto.lostReasonDetail || null,
      ...(dto.lostReasonId
        ? { lostReasonRef: { connect: { id: dto.lostReasonId } } }
        : { lostReasonRef: { disconnect: true } }),
      probability: 0,
      dateClosed: now,
      updatedById: userId,
      version: { increment: 1 },
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: type === 'LEAD' ? 'CRM_LEAD_LOST' : 'CRM_OPPORTUNITY_LOST',
      entity: 'CrmRecord',
      entityId: id,
      payload: {
        title: existing.title,
        lostReason: lostReasonText,
        lostReasonId: dto.lostReasonId,
      },
    });

    return type === 'LEAD' ? this.findLeadById(tenantId, companyId, id) : this.findOpportunityById(tenantId, companyId, id);
  }

  async reopen(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    type: 'LEAD' | 'OPPORTUNITY' = 'OPPORTUNITY',
  ) {
    await this.assertModuleActive(tenantId);

    const existing = await this.crmRepo.findRecordById(tenantId, companyId, id);
    if (!existing || existing.recordType !== type) {
      throw new NotFoundException(`${type === 'LEAD' ? 'Lead' : 'Opportunity'} "${id}" not found`);
    }

    if (existing.status === 'ACTIVE') throw new BadRequestException('This record is already open');

    // A reopened opportunity must not stay in the won stage: it goes back to the last open one
    const inWonStage = existing.status === 'WON' && existing.stageId
      ? await this.prisma.crmStage.findFirst({ where: { id: existing.stageId, tenantId, companyId, isWonStage: true } })
      : null;
    const backTo = inWonStage
      ? await this.prisma.crmStage.findFirst({ where: { tenantId, companyId, isActive: true, isWonStage: false }, orderBy: { sequence: 'desc' } })
      : null;

    // Restoring an archived opportunity gives it back as it was; a won or lost one starts again
    await this.crmRepo.updateRecord(id, existing.version, existing.status === 'ARCHIVED'
      ? { status: 'ACTIVE', updatedById: userId, version: { increment: 1 } }
      : {
        status: 'ACTIVE',
        lostReason: null,
        lostReasonRef: { disconnect: true },
        lostReasonDetail: null,
        dateClosed: null,
        probability: type === 'LEAD' ? 0 : 20,
        ...(backTo ? { stage: { connect: { id: backTo.id } } } : {}),
        updatedById: userId,
        version: { increment: 1 },
      });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: type === 'LEAD' ? 'CRM_LEAD_REOPENED' : 'CRM_OPPORTUNITY_REOPENED',
      entity: 'CrmRecord',
      entityId: id,
      payload: { title: existing.title },
    });

    return type === 'LEAD' ? this.findLeadById(tenantId, companyId, id) : this.findOpportunityById(tenantId, companyId, id);
  }

  async archiveOpportunity(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ) {
    await this.assertModuleActive(tenantId);

    const existing = await this.crmRepo.findRecordById(tenantId, companyId, id);
    if (!existing || existing.recordType !== 'OPPORTUNITY') {
      throw new NotFoundException(`Opportunity "${id}" not found`);
    }

    await this.crmRepo.updateRecord(id, existing.version, {
      status: 'ARCHIVED',
      updatedById: userId,
      version: { increment: 1 },
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_OPPORTUNITY_ARCHIVED',
      entity: 'CrmRecord',
      entityId: id,
      payload: { title: existing.title },
    });

    return { success: true, message: 'Opportunity archived' };
  }

  async getPipeline(
    tenantId: string,
    companyId: string,
    query: QueryCrmRecordDto = {},
    actorUserId?: string,
  ) {
    await this.assertModuleActive(tenantId);

    const extraWhere: Prisma.CrmRecordWhereInput = {};
    if (query.ownerId) extraWhere.ownerId = query.ownerId;
    if (query.teamId) extraWhere.teamId = query.teamId;
    if (query.priority) extraWhere.priority = query.priority;
    if (query.priorityStars !== undefined) extraWhere.priorityStars = query.priorityStars;
    if (query.source) extraWhere.source = query.source;
    if (query.leadMiningRequestId) extraWhere.leadMiningRequestId = query.leadMiningRequestId;
    if (query.visitRuleId) extraWhere.visitRuleId = query.visitRuleId;
    if (query.tagId) extraWhere.tags = { some: { tagId: query.tagId } };
    if (query.stageId) extraWhere.stageId = query.stageId;

    const andFilters = await this.buildExtraRecordFilters(tenantId, companyId, query, 'createdAt', actorUserId);
    if (andFilters.length) extraWhere.AND = andFilters;

    if (query.search && query.search.trim()) {
      const q = query.search.trim();
      extraWhere.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { companyName: { contains: q, mode: 'insensitive' } },
        { contactName: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
      ];
    }

    const board = await this.crmRepo.getPipelineBoard(tenantId, companyId, {
      extraWhere,
      statusFilter: query.status ?? 'ACTIVE',
    });

    const allCards = board.stages.flatMap((col) => col.opportunities as CrmRecordListItemDto[]);
    await this.attachNextActivities(tenantId, companyId, allCards);

    return board;
  }

  /** Odoo crm.merge.opportunity wizard: consolidates multiple records into one primary opportunity. */
  async mergeOpportunities(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: MergeOpportunitiesDto,
  ): Promise<CrmRecordDetailDto> {
    await this.assertModuleActive(tenantId);
    const ids = Array.from(new Set(dto.opportunityIds));
    if (ids.length < 2) {
      throw new BadRequestException('Select at least 2 distinct records to merge');
    }

    if (dto.ownerId) await this.validateUserInCompany(tenantId, companyId, dto.ownerId);
    if (dto.teamId) {
      const team = await this.prisma.salesTeam.findFirst({
        where: { id: dto.teamId, tenantId, companyId, isActive: true },
        select: { id: true },
      });
      if (!team) throw new BadRequestException('The selected sales team is invalid or inactive');
    }

    const records = await this.prisma.crmRecord.findMany({
      where: { id: { in: ids }, tenantId, companyId, status: { not: 'ARCHIVED' } },
      include: {
        stage: { select: { sequence: true } },
        tags: { select: { tagId: true } },
      },
      orderBy: [{ createdAt: 'asc' }],
    });
    if (records.length !== ids.length) {
      throw new BadRequestException('One or more selected opportunities could not be found or are archived');
    }

    const plan = planOpportunityMerge(records, {
      ownerId: dto.ownerId,
      teamId: dto.teamId,
    });
    const primary = plan.primary;
    const secondaryIds = plan.secondaryIds;

    await this.prisma.$transaction(async (tx) => {
      await tx.crmRecordTag.deleteMany({ where: { crmRecordId: primary.id } });
      if (plan.mergedTagIds.length > 0) {
        await tx.crmRecordTag.createMany({
          data: plan.mergedTagIds.map((tagId) => ({ crmRecordId: primary.id, tagId })),
          skipDuplicates: true,
        });
      }

      await tx.crmActivity.updateMany({
        where: { tenantId, companyId, crmRecordId: { in: secondaryIds } },
        data: { crmRecordId: primary.id },
      });
      await tx.recordActivity.updateMany({
        where: { tenantId, companyId, documentType: 'CRM_RECORD', documentId: { in: secondaryIds } },
        data: { documentId: primary.id, documentNumber: primary.title },
      });
      await tx.chatterMessage.updateMany({
        where: { tenantId, companyId, documentType: 'CRM_RECORD', documentId: { in: secondaryIds } },
        data: { documentId: primary.id },
      });
      await tx.salesOrder.updateMany({
        where: { tenantId, companyId, opportunityId: { in: secondaryIds } },
        data: { opportunityId: primary.id },
      });

      await tx.crmRecord.update({
        where: { id: primary.id },
        data: {
          recordType: 'OPPORTUNITY',
          ...plan.patch,
          expectedRevenue: new Prisma.Decimal(plan.expectedRevenueTotal.toFixed(2)),
          recurringRevenue: new Prisma.Decimal(plan.recurringRevenueTotal.toFixed(2)),
          updatedById: userId,
          version: { increment: 1 },
        },
      });

      await tx.crmRecord.updateMany({
        where: { id: { in: secondaryIds } },
        data: {
          status: 'ARCHIVED',
          updatedById: userId,
        },
      });
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_OPPORTUNITIES_MERGED',
      entity: 'CrmRecord',
      entityId: primary.id,
      payload: { primaryId: primary.id, mergedIds: secondaryIds },
    });

    return this.findOpportunityById(tenantId, companyId, primary.id);
  }

  async createActivity(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: CreateActivityDto,
  ) {
    await this.assertModuleActive(tenantId);

    const record = await this.crmRepo.findRecordById(tenantId, companyId, dto.crmRecordId);
    if (!record) {
      throw new NotFoundException('The related CRM record was not found in the active company');
    }

    if (dto.assignedToId) {
      await this.validateUserInCompany(tenantId, companyId, dto.assignedToId);
    }

    const activity = await this.crmRepo.createActivity({
      tenant: { connect: { id: tenantId } },
      company: { connect: { id: companyId } },
      crmRecord: { connect: { id: dto.crmRecordId } },
      type: dto.type,
      title: dto.title,
      description: dto.description || null,
      dueAt: new Date(dto.dueAt),
      status: 'PENDING',
      createdById: userId,
      ...(dto.assignedToId ? { assignee: { connect: { id: dto.assignedToId } } } : {}),
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_ACTIVITY_CREATED',
      entity: 'CrmActivity',
      entityId: activity.id,
      payload: { title: activity.title, type: activity.type, dueAt: activity.dueAt.toISOString() },
    });

    return this.findActivityById(tenantId, companyId, activity.id);
  }

  async findActivities(
    tenantId: string,
    companyId: string,
    query: QueryActivityDto,
  ): Promise<PaginatedCrmActivitiesResponse> {
    await this.assertModuleActive(tenantId);

    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 20));
    const skip = (page - 1) * limit;

    const where: Prisma.CrmActivityWhereInput = {
      tenantId,
      companyId,
    };

    if (query.crmRecordId) where.crmRecordId = query.crmRecordId;
    if (query.type) where.type = query.type;
    if (query.status) where.status = query.status;
    if (query.assignedToId) where.assignedToId = query.assignedToId;

    if (query.isOverdue) {
      where.status = 'PENDING';
      where.dueAt = { lt: new Date() };
    } else if (query.dateFrom || query.dateTo) {
      const gte = query.dateFrom ? new Date(`${query.dateFrom.slice(0, 10)}T00:00:00.000Z`) : undefined;
      const lt = query.dateTo ? new Date(new Date(`${query.dateTo.slice(0, 10)}T00:00:00.000Z`).getTime() + 86_400_000) : undefined;
      where.dueAt = { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) };
    }

    if (query.search && query.search.trim()) {
      const q = query.search.trim();
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { crmRecord: { title: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const [total, activities] = await Promise.all([
      this.crmRepo.countActivities(where),
      this.crmRepo.findActivities({
        where,
        skip,
        take: limit,
        orderBy: { dueAt: 'asc' },
      }),
    ]);

    const now = new Date();
    const data: CrmActivityDto[] = activities.map((act) => ({
      id: act.id,
      companyId: act.companyId,
      crmRecordId: act.crmRecordId,
      crmRecordTitle: act.crmRecord?.title || undefined,
      crmRecordType: act.crmRecord?.recordType || undefined,
      type: act.type,
      title: act.title,
      description: act.description,
      assignedToId: act.assignedToId,
      assignedToName: act.assignee?.fullName || null,
      dueAt: act.dueAt.toISOString(),
      completedAt: act.completedAt ? act.completedAt.toISOString() : null,
      status: act.status,
      createdById: act.createdById,
      createdAt: act.createdAt.toISOString(),
      updatedAt: act.updatedAt.toISOString(),
      isOverdue: act.status === 'PENDING' && act.dueAt < now,
    }));

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  async findActivityById(
    tenantId: string,
    companyId: string,
    id: string,
  ): Promise<CrmActivityDto> {
    await this.assertModuleActive(tenantId);

    const act = await this.crmRepo.findActivityById(tenantId, companyId, id);
    if (!act) {
      throw new NotFoundException(`Activity "${id}" not found`);
    }

    const now = new Date();
    return {
      id: act.id,
      companyId: act.companyId,
      crmRecordId: act.crmRecordId,
      crmRecordTitle: act.crmRecord?.title || undefined,
      crmRecordType: act.crmRecord?.recordType || undefined,
      type: act.type,
      title: act.title,
      description: act.description,
      assignedToId: act.assignedToId,
      assignedToName: act.assignee?.fullName || null,
      dueAt: act.dueAt.toISOString(),
      completedAt: act.completedAt ? act.completedAt.toISOString() : null,
      status: act.status,
      createdById: act.createdById,
      createdAt: act.createdAt.toISOString(),
      updatedAt: act.updatedAt.toISOString(),
      isOverdue: act.status === 'PENDING' && act.dueAt < now,
    };
  }

  async updateActivity(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: UpdateActivityDto,
  ) {
    await this.assertModuleActive(tenantId);

    const existing = await this.crmRepo.findActivityById(tenantId, companyId, id);
    if (!existing) {
      throw new NotFoundException(`Activity "${id}" not found`);
    }

    if (dto.assignedToId && dto.assignedToId !== existing.assignedToId) {
      await this.validateUserInCompany(tenantId, companyId, dto.assignedToId);
    }

    const updateData: Prisma.CrmActivityUpdateInput = {
      updatedById: userId,
    };

    if (dto.type !== undefined) updateData.type = dto.type;
    if (dto.title !== undefined) updateData.title = dto.title;
    if (dto.description !== undefined) updateData.description = dto.description || null;
    if (dto.dueAt !== undefined) updateData.dueAt = new Date(dto.dueAt);
    if (dto.status !== undefined) {
      updateData.status = dto.status;
      if (dto.status === 'COMPLETED' && !existing.completedAt) {
        updateData.completedAt = new Date();
      } else if (dto.status === 'PENDING') {
        updateData.completedAt = null;
      }
    }
    if (dto.completedAt !== undefined) {
      updateData.completedAt = dto.completedAt ? new Date(dto.completedAt) : null;
    }
    if (dto.assignedToId !== undefined) {
      updateData.assignee = dto.assignedToId ? { connect: { id: dto.assignedToId } } : { disconnect: true };
    }

    await this.crmRepo.updateActivity(id, updateData);

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: dto.status === 'COMPLETED' ? 'CRM_ACTIVITY_COMPLETED' : 'CRM_ACTIVITY_UPDATED',
      entity: 'CrmActivity',
      entityId: id,
      payload: { title: existing.title, status: dto.status },
    });

    return this.findActivityById(tenantId, companyId, id);
  }

  async findStages(tenantId: string, companyId: string): Promise<CrmStageDto[]> {
    await this.assertModuleActive(tenantId);

    const stages = await this.crmRepo.findAllStages(tenantId, companyId);
    return stages.map((s) => ({
      id: s.id,
      companyId: s.companyId,
      name: s.name,
      sequence: s.sequence,
      isActive: s.isActive,
      isDefault: s.isDefault,
      isWonStage: s.isWonStage,
      isFolded: s.isFolded,
      requirements: s.requirements,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    }));
  }

  async createStage(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: CreateStageDto,
  ) {
    await this.assertModuleActive(tenantId);

    const existingName = await this.crmRepo.findStageByName(companyId, dto.name.trim());
    if (existingName) {
      throw new BadRequestException(`A stage named "${dto.name}" already exists`);
    }

    if (dto.isDefault) {
      await this.prisma.crmStage.updateMany({
        where: { tenantId, companyId, isDefault: true },
        data: { isDefault: false },
      });
    }

    const stage = await this.crmRepo.createStage({
      tenant: { connect: { id: tenantId } },
      company: { connect: { id: companyId } },
      name: dto.name.trim(),
      sequence: dto.sequence !== undefined ? dto.sequence : 10,
      isDefault: dto.isDefault || false,
      isWonStage: dto.isWonStage || false,
      isFolded: dto.isFolded || false,
      rottingThresholdDays: dto.rottingThresholdDays ?? 0,
      requirements: dto.requirements?.trim() || null,
      isActive: true,
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_STAGE_CREATED',
      entity: 'CrmStage',
      entityId: stage.id,
      payload: { name: stage.name, sequence: stage.sequence },
    });

    return stage;
  }

  async updateStage(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: UpdateStageDto,
  ) {
    await this.assertModuleActive(tenantId);

    const existing = await this.crmRepo.findStageById(tenantId, companyId, id);
    if (!existing) {
      throw new NotFoundException(`Stage "${id}" not found`);
    }

    if (dto.name && dto.name.trim() !== existing.name) {
      const existingName = await this.crmRepo.findStageByName(companyId, dto.name.trim(), id);
      if (existingName) {
        throw new BadRequestException(`A stage named "${dto.name}" already exists`);
      }
    }

    // Without a default stage new opportunities and conversions would have no stage and vanish from the pipeline
    if (existing.isDefault && dto.isDefault === false) {
      throw new BadRequestException('The default stage cannot stop being the default: set another stage as the default instead');
    }
    if (existing.isDefault && dto.isActive === false) {
      throw new BadRequestException('The default stage cannot be deactivated: set another stage as the default first');
    }

    if (dto.isDefault) {
      await this.prisma.crmStage.updateMany({
        where: { tenantId, companyId, isDefault: true, NOT: { id } },
        data: { isDefault: false },
      });
    }

    const stage = await this.crmRepo.updateStage(id, {
      ...(dto.name ? { name: dto.name.trim() } : {}),
      ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
      ...(dto.isWonStage !== undefined ? { isWonStage: dto.isWonStage } : {}),
      ...(dto.isFolded !== undefined ? { isFolded: dto.isFolded } : {}),
      ...(dto.rottingThresholdDays !== undefined ? { rottingThresholdDays: dto.rottingThresholdDays } : {}),
      ...(dto.requirements !== undefined ? { requirements: dto.requirements?.trim() || null } : {}),
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_STAGE_UPDATED',
      entity: 'CrmStage',
      entityId: id,
      payload: { name: stage.name, sequence: stage.sequence, isActive: stage.isActive },
    });

    return stage;
  }

  async deleteStage(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ) {
    await this.assertModuleActive(tenantId);

    const stage = await this.crmRepo.findStageById(tenantId, companyId, id);
    if (!stage) {
      throw new NotFoundException(`Stage "${id}" not found`);
    }

    if (stage.isDefault) {
      throw new BadRequestException(
        'The default stage cannot be deleted. Set another stage as default first',
      );
    }

    const inUse = await this.crmRepo.countStageOpportunities(companyId, id);
    if (inUse > 0) {
      throw new BadRequestException(
        `This stage cannot be deleted because ${inUse} opportunities (open, won, lost or archived) still use it. Deactivate it instead`,
      );
    }

    await this.crmRepo.deleteStage(id);

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_STAGE_DELETED',
      entity: 'CrmStage',
      entityId: id,
      payload: { name: stage.name },
    });

    return { success: true, message: 'Stage deleted' };
  }

  async getDashboard(tenantId: string, companyId: string) {
    await this.assertModuleActive(tenantId);
    return this.crmRepo.getDashboardMetrics(tenantId, companyId);
  }

  async checkDuplicates(
    tenantId: string,
    companyId: string,
    dto: { email?: string; phone?: string; name?: string; excludeRecordId?: string },
  ) {
    await this.assertModuleActive(tenantId);
    return this.crmRepo.findDuplicates(tenantId, companyId, dto);
  }

  async enrichRecord(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    recordType: 'LEAD' | 'OPPORTUNITY',
  ): Promise<CrmEnrichResultDto> {
    await this.assertModuleActive(tenantId);
    const existing = await this.crmRepo.findRecordById(tenantId, companyId, id);
    if (!existing || existing.recordType !== recordType) {
      throw new NotFoundException(`${recordType === 'LEAD' ? 'Lead' : 'Opportunity'} "${id}" not found`);
    }

    const { domain, isFreeEmail, patch: initialPatch } = deriveLeadEnrichmentFromDomain({
      email: existing.email,
      website: existing.website,
      companyName: existing.companyName,
      phone: existing.phone,
      street: existing.street,
      city: existing.city,
      province: existing.province,
      country: existing.country,
      postalCode: existing.postalCode,
    });

    let partnerMatch = null;
    if (domain) {
      const contact = await this.prisma.contact.findFirst({
        where: {
          tenantId,
          companyId,
          isActive: true,
          OR: [
            { website: { contains: domain, mode: 'insensitive' } },
            { email: { endsWith: `@${domain}`, mode: 'insensitive' } },
          ],
        },
        include: { addresses: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }], take: 1 } },
      });
      if (contact) {
        const addr = contact.addresses[0];
        partnerMatch = {
          id: contact.id,
          name: contact.name,
          phone: contact.phone ?? contact.mobile,
          website: contact.website,
          street: addr?.street ?? null,
          city: addr?.city ?? null,
          province: addr?.province ?? null,
          country: addr?.countryCode === 'ID' ? 'Indonesia' : (addr?.countryCode ?? null),
          postalCode: addr?.postalCode ?? null,
        };
      }
    }

    const resolved = partnerMatch
      ? deriveLeadEnrichmentFromDomain(
          {
            email: existing.email,
            website: existing.website,
            companyName: existing.companyName,
            phone: existing.phone,
            street: existing.street,
            city: existing.city,
            province: existing.province,
            country: existing.country,
            postalCode: existing.postalCode,
          },
          partnerMatch,
        )
      : { domain, isFreeEmail, patch: initialPatch };

    const fieldsUpdated = Object.keys(resolved.patch);
    const updateData: Prisma.CrmRecordUpdateInput = {
      enrichedAt: new Date(),
      updatedById: userId,
      version: { increment: 1 },
      ...resolved.patch,
      ...(partnerMatch && !existing.contactId ? { contact: { connect: { id: partnerMatch.id } } } : {}),
    };
    await this.crmRepo.updateRecord(id, existing.version, updateData);

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'CRM_RECORD_ENRICHED',
      entity: 'CrmRecord',
      entityId: id,
      payload: { domain: resolved.domain, isFreeEmail: resolved.isFreeEmail, fieldsUpdated },
    });

    const record = recordType === 'LEAD'
      ? await this.findLeadById(tenantId, companyId, id)
      : await this.findOpportunityById(tenantId, companyId, id);

    const message = fieldsUpdated.length
      ? `Enriched ${fieldsUpdated.length} field(s) from ${resolved.domain ?? 'directory'}.`
      : resolved.isFreeEmail && !resolved.domain
        ? 'Consumer webmail domain skipped; enter a corporate email or website to enrich company info.'
        : 'Enrichment checked; no blank fields needed updates.';

    return { enriched: fieldsUpdated.length > 0, message, fieldsUpdated, record };
  }

  private mapToListItemDto(r: any): CrmRecordListItemDto {
    return {
      id: r.id,
      companyId: r.companyId,
      recordType: r.recordType,
      title: r.title,
      contactId: r.contactId,
      contactName: r.contactName || r.contact?.name || null,
      companyName: r.companyName || null,
      contactTitle: r.contactTitle || null,
      email: r.email,
      emailCc: r.emailCc || null,
      phone: r.phone,
      website: r.website || null,
      language: r.language || null,
      street: r.street || null,
      street2: r.street2 || null,
      city: r.city || null,
      province: r.province || null,
      country: r.country || null,
      postalCode: r.postalCode || null,
      source: r.source,
      referred: r.referred || null,
      stageId: r.stageId,
      stageName: r.stage?.name || null,
      ownerId: r.ownerId,
      ownerName: r.owner?.fullName || null,
      teamId: r.teamId || null,
      teamName: r.team?.name || null,
      expectedRevenue: r.expectedRevenue.toFixed(2),
      recurringRevenue: r.recurringRevenue ? r.recurringRevenue.toFixed(2) : '0.00',
      recurringPlanId: r.recurringPlanId || null,
      recurringPlanName: r.recurringPlan?.name || null,
      currencyCode: r.currencyCode,
      probability: r.probability,
      automatedProbability: r.automatedProbability ?? r.probability,
      isAutomatedProbability: Math.abs(r.probability - (r.automatedProbability ?? r.probability)) <= 1,
      colorHex: r.colorHex || null,
      expectedClosingDate: r.expectedClosingDate ? r.expectedClosingDate.toISOString() : null,
      priority: r.priority,
      priorityStars: r.priorityStars ?? 0,
      status: r.status,
      lostReason: r.lostReason,
      lostReasonId: r.lostReasonId || null,
      lostReasonName: r.lostReasonRef?.name || null,
      lostReasonDetail: r.lostReasonDetail || null,
      convertedAt: r.convertedAt ? r.convertedAt.toISOString() : null,
      dateClosed: r.dateClosed ? r.dateClosed.toISOString() : null,
      dateStageChange: r.dateStageChange ? r.dateStageChange.toISOString() : null,
      utmCampaignId: r.utmCampaignId || null,
      utmCampaignName: r.utmCampaign?.name || null,
      utmMediumId: r.utmMediumId || null,
      utmMediumName: r.utmMedium?.name || null,
      utmSourceId: r.utmSourceId || null,
      utmSourceName: r.utmSource?.name || null,
      leadMiningRequestId: r.leadMiningRequestId || null,
      leadMiningRequestName: r.leadMiningRequest?.name || null,
      visitRuleId: r.visitRuleId || null,
      visitRuleName: r.visitRule?.name || null,
      tags: (r.tags || []).map((t: any) => t.tag),
      version: r.version,
      autoAssigned: r.autoAssigned ?? false,
      assignedAt: r.assignedAt ? r.assignedAt.toISOString() : null,
      enrichedAt: r.enrichedAt ? r.enrichedAt.toISOString() : null,
      daysInStage: r.status === 'ACTIVE' && (r.dateStageChange || r.updatedAt)
        ? Math.max(0, Math.floor((Date.now() - new Date(r.dateStageChange || r.updatedAt).getTime()) / 86_400_000))
        : 0,
      isRotting: isRecordStageRotting({
        status: r.status,
        daysInStage: r.status === 'ACTIVE' && (r.dateStageChange || r.updatedAt)
          ? Math.max(0, Math.floor((Date.now() - new Date(r.dateStageChange || r.updatedAt).getTime()) / 86_400_000))
          : 0,
        rottingThresholdDays: r.stage?.rottingThresholdDays ?? 0,
      }),
      pendingActivitiesCount: r._count?.activities || 0,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  private mapToDetailDto(record: any): CrmRecordDetailDto {
    const now = new Date();
    return {
      ...this.mapToListItemDto(record),
      description: record.description,
      createdById: record.createdById,
      updatedById: record.updatedById,
      contact: record.contact
        ? {
          id: record.contact.id,
          name: record.contact.name,
          email: record.contact.email,
          phone: record.contact.phone,
          type: record.contact.type,
        }
        : null,
      owner: record.owner
        ? {
          id: record.owner.id,
          fullName: record.owner.fullName,
          email: record.owner.email,
        }
        : null,
      activities: (record.activities || []).map((act: any) => ({
        id: act.id,
        companyId: act.companyId,
        crmRecordId: act.crmRecordId,
        type: act.type,
        title: act.title,
        description: act.description,
        assignedToId: act.assignedToId,
        assignedToName: act.assignee?.fullName || null,
        dueAt: act.dueAt.toISOString(),
        completedAt: act.completedAt ? act.completedAt.toISOString() : null,
        status: act.status,
        createdById: act.createdById,
        createdAt: act.createdAt.toISOString(),
        updatedAt: act.updatedAt.toISOString(),
        isOverdue: act.status === 'PENDING' && act.dueAt < now,
      })),
    };
  }

  async autoAssignLeads(
    tenantId: string,
    companyId: string,
    leadIds?: string[],
    options: { teamId?: string; manual?: boolean } = {},
  ): Promise<AutoAssignLeadsResultDto> {
    await this.assertModuleActive(tenantId);

    const teams = await this.prisma.salesTeam.findMany({
      where: {
        tenantId,
        companyId,
        isActive: true,
        ...(options.teamId ? { id: options.teamId } : { assignmentEnabled: true }),
      },
      include: {
        members: {
          include: {
            user: { select: { id: true, fullName: true, isActive: true } },
            level: { select: { levelWeight: true } },
          },
        },
      },
      orderBy: { sequence: 'asc' },
    });

    if (teams.length === 0) {
      return {
        totalProcessed: 0,
        totalAssigned: 0,
        skippedCount: 0,
        assignments: [],
      };
    }

    const whereClause: Prisma.CrmRecordWhereInput = {
      tenantId,
      companyId,
      recordType: 'LEAD',
      status: 'ACTIVE',
      ownerId: null,
      ...(options.teamId ? { OR: [{ teamId: null }, { teamId: options.teamId }] } : {}),
    };
    if (leadIds && leadIds.length > 0) {
      whereClause.id = { in: leadIds };
    }

    const unassignedLeads = await this.prisma.crmRecord.findMany({
      where: whereClause,
      include: { tags: { include: { tag: true } } },
      orderBy: { createdAt: 'asc' },
    });

    const memberIds = Array.from(new Set(teams.flatMap((t) => t.members.map((m) => m.userId))));
    const setting = await this.prisma.crmSetting.findUnique({
      where: { companyId },
      select: { assignmentWindowDays: true },
    });
    const since = new Date(Date.now() - (setting?.assignmentWindowDays ?? 30) * 86_400_000);
    const recent = memberIds.length
      ? await this.prisma.crmRecord.groupBy({
          by: ['ownerId'],
          where: {
            tenantId,
            companyId,
            status: { not: 'ARCHIVED' },
            ownerId: { in: memberIds },
            OR: [{ autoAssigned: true, assignedAt: { gte: since } }, { assignedAt: { gte: since } }],
          },
          _count: { _all: true },
        })
      : [];
    const initialLoads = new Map<string, number>(recent.map((r) => [r.ownerId as string, r._count._all]));

    const { planned } = planLeadAssignments(
      unassignedLeads.map((l) => ({
        id: l.id,
        title: l.title,
        recordType: l.recordType,
        probability: l.probability,
        expectedRevenue: l.expectedRevenue.toString(),
        priority: l.priority,
        city: l.city,
        province: l.province,
        country: l.country,
        source: l.source,
        email: l.email,
        phone: l.phone,
        teamId: l.teamId,
        tags: (l.tags ?? []).map((t) => ({ tagId: t.tagId })),
      })),
      teams.map((t) => ({
        id: t.id,
        name: t.name,
        sequence: t.sequence,
        assignmentEnabled: t.assignmentEnabled,
        assignmentOptout: t.assignmentOptout,
        assignmentDomain: t.assignmentDomain,
        members: t.members.map((m) => ({
          id: m.id,
          userId: m.userId,
          userName: m.user.fullName,
          isActive: m.user.isActive,
          assignmentMax: m.assignmentMax || 30,
          assignmentOptout: m.assignmentOptout ?? false,
          assignmentDomain: m.assignmentDomain ?? null,
          levelWeight: m.level?.levelWeight ?? null,
        })),
      })),
      initialLoads,
      {
        targetTeamId: options.teamId,
        respectTeamOptout: !options.manual || !options.teamId,
      },
    );

    const leadTitles = new Map(unassignedLeads.map((l) => [l.id, l.title]));
    const assignments: AutoAssignLeadsResultDto['assignments'] = [];
    let claimedCount = 0;

    for (const item of planned) {
      const assigned = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.crmRecord.updateMany({
          where: { id: item.leadId, tenantId, companyId, recordType: 'LEAD', ownerId: null },
          data: {
            teamId: item.teamId,
            ownerId: item.salespersonId,
            autoAssigned: true,
            assignedAt: new Date(),
          },
        });
        if (claimed.count === 0) return false;
        await tx.salesTeamMember.update({
          where: { id: item.memberRowId },
          data: { leadsAssignedMonth: item.nextLoad },
        });
        return true;
      });
      if (!assigned) continue;
      claimedCount++;
      assignments.push({
        leadId: item.leadId,
        leadTitle: leadTitles.get(item.leadId) ?? 'Lead',
        teamId: item.teamId,
        teamName: item.teamName,
        salespersonId: item.salespersonId,
        salespersonName: item.salespersonName,
      });
    }

    await this.prisma.crmSetting.upsert({
      where: { companyId },
      create: { tenantId, companyId, lastAssignmentRunAt: new Date() },
      update: { lastAssignmentRunAt: new Date() },
    });

    return {
      totalProcessed: unassignedLeads.length,
      totalAssigned: claimedCount,
      skippedCount: Math.max(0, unassignedLeads.length - claimedCount),
      assignments,
    };
  }

  async getSalesForecast(
    tenantId: string,
    companyId: string,
  ): Promise<CrmForecastReportDto> {
    await this.assertModuleActive(tenantId);

    const [opps, stages] = await Promise.all([
      this.prisma.crmRecord.findMany({
        where: {
          tenantId,
          companyId,
          recordType: 'OPPORTUNITY',
          status: 'ACTIVE',
        },
        include: {
          stage: true,
        },
      }),
      this.prisma.crmStage.findMany({
        where: { tenantId, companyId, isActive: true },
        orderBy: { sequence: 'asc' },
      }),
    ]);

    let totalPipelineRevenue = 0;
    let weightedForecastRevenue = 0;
    let totalProbabilitySum = 0;

    const monthlyMap = new Map<string, { unweighted: number; weighted: number; count: number }>();
    const stageMap = new Map<string, { stageId: string; stageName: string; probability: number; count: number; totalRevenue: number; weightedRevenue: number }>();

    for (const stage of stages) {
      stageMap.set(stage.id, {
        stageId: stage.id,
        stageName: stage.name,
        probability: stage.isWonStage ? 100 : Math.min(100, Math.max(10, stage.sequence * 20)),
        count: 0,
        totalRevenue: 0,
        weightedRevenue: 0,
      });
    }

    for (const opp of opps) {
      const revenue = Number(opp.expectedRevenue) || 0;
      // The probability of the record is the probability: an explicit 0% is not replaced by a guess from the stage
      const prob = opp.probability;
      const weighted = Math.round(revenue * (prob / 100));

      totalPipelineRevenue += revenue;
      weightedForecastRevenue += weighted;
      totalProbabilitySum += prob;

      const date = opp.expectedClosingDate || opp.createdAt;
      const period = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      const mEntry = monthlyMap.get(period) ?? { unweighted: 0, weighted: 0, count: 0 };
      mEntry.unweighted += revenue;
      mEntry.weighted += weighted;
      mEntry.count += 1;
      monthlyMap.set(period, mEntry);

      if (opp.stageId) {
        const sEntry = stageMap.get(opp.stageId);
        if (sEntry) {
          sEntry.count += 1;
          sEntry.totalRevenue += revenue;
          sEntry.weightedRevenue += weighted;
          stageMap.set(opp.stageId, sEntry);
        }
      }
    }

    const trajectory = Array.from(monthlyMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([period, d]) => ({
        period,
        unweightedRevenue: d.unweighted,
        weightedRevenue: d.weighted,
        dealCount: d.count,
      }));

    const stageBreakdown = Array.from(stageMap.values())
      .filter((s) => s.count > 0 || stages.length <= 6);

    const avgWinProbability = opps.length > 0 ? Math.round(totalProbabilitySum / opps.length) : 0;

    return {
      kpis: {
        totalPipelineRevenue,
        weightedForecastRevenue,
        totalOpenOpportunities: opps.length,
        avgWinProbability,
      },
      trajectory,
      stageBreakdown,
    };
  }
}
