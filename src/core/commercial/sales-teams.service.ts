import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SalesTeam, SalesTeamMember, User } from '@prisma/client';
import type {
  SalesTeamAcceptEmailsFrom,
  SalesTeamDomainPreviewDto,
  SalesTeamDto,
} from '@nusa-erp/core-manifest';
import { lockNames, sameName } from '../../common/unique-name';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService, providedFields } from '../audit/audit.service';
import { assertCompanyUser } from '../modules/company-users';
import { assertOwned } from './ownership';
import { matchesAssignmentDomain } from '../../modules/crm/crm-domain-engine';
import {
  AMOUNT_MAX,
  CreateSalesTeamDto,
  INT_MAX,
  PreviewSalesTeamDomainDto,
  SALES_TEAM_NAME_MAX,
  SalesTeamMemberConfigDto,
  UpdateSalesTeamDto,
} from './dto/commercial.dto';

export interface CommercialActor {
  tenantId: string;
  companyId: string;
  userId: string;
}

type TeamWithRelations = SalesTeam & {
  company?: { name: string } | null;
  leader: Pick<User, 'id' | 'fullName' | 'email'> | null;
  members: Array<
    SalesTeamMember & {
      user: Pick<User, 'id' | 'fullName' | 'email'>;
      level?: { id: string; name: string; levelWeight: number } | null;
    }
  >;
};

const TEAM_INCLUDE = {
  company: { select: { name: true } },
  leader: { select: { id: true, fullName: true, email: true } },
  members: {
    include: {
      user: { select: { id: true, fullName: true, email: true } },
      level: { select: { id: true, name: true, levelWeight: true } },
    },
    orderBy: { createdAt: 'asc' as const },
  },
} as const;

interface TeamTelemetry {
  monthLoads: Map<string, number>;
  dayLoads: Map<string, number>;
  unassignedByTeam: Map<string, number>;
  matchingByTeam: Map<string, number>;
  leadsCountByTeam: Map<string, number>;
  oppCountByTeam: Map<string, number>;
  oppRevenueByTeam: Map<string, number>;
  overdueOppByTeam: Map<string, number>;
  quoteCountByTeam: Map<string, number>;
  quoteTotalByTeam: Map<string, number>;
  orderCountByTeam: Map<string, number>;
  invoicedByTeam: Map<string, number>;
  autoEnabled: boolean;
}

function toDto(t: TeamWithRelations, telemetry?: TeamTelemetry): SalesTeamDto {
  const members = (t.members || []).map((m) => {
    const key = `${t.id}:${m.userId}`;
    const userLoad = telemetry?.monthLoads.get(key) ?? telemetry?.monthLoads.get(m.userId) ?? m.leadsAssignedMonth ?? 0;
    const dayLoad = telemetry?.dayLoads.get(key) ?? 0;
    return {
      id: m.id,
      userId: m.userId,
      userName: m.user.fullName,
      userEmail: m.user.email,
      assignmentMax: m.assignmentMax ?? 30,
      assignmentOptout: m.assignmentOptout ?? false,
      assignmentDomain: m.assignmentDomain ?? null,
      levelId: m.levelId ?? null,
      levelName: m.level?.name ?? null,
      levelWeight: m.level?.levelWeight ?? null,
      leadsAssignedMonth: userLoad,
      leadsAssignedDay: dayLoad,
      createdAt: m.createdAt.toISOString(),
    };
  });

  const activeMemberCapacity = members
    .filter((m) => !m.assignmentOptout)
    .reduce((sum, m) => sum + (m.assignmentMax ?? 0), 0);
  const totalAssignedMonth = members.reduce((sum, m) => sum + (m.leadsAssignedMonth ?? 0), 0);

  return {
    id: t.id,
    companyId: t.companyId,
    companyName: t.company?.name ?? null,
    name: t.name,
    leaderId: t.leaderId,
    leaderName: t.leader?.fullName ?? null,
    leaderEmail: t.leader?.email ?? null,
    invoicingTarget: t.invoicingTarget.toFixed(2),
    currencyCode: t.currencyCode,
    colorHex: t.colorHex ?? null,
    sequence: t.sequence,
    isActive: t.isActive,
    useOpportunities: t.useOpportunities ?? true,
    useLeads: t.useLeads ?? true,
    emailAlias: t.emailAlias ?? null,
    acceptEmailsFrom: (t.acceptEmailsFrom as SalesTeamAcceptEmailsFrom) || 'EVERYONE',
    assignmentEnabled: t.assignmentEnabled ?? false,
    assignmentAutoEnabled: telemetry?.autoEnabled ?? true,
    assignmentOptout: t.assignmentOptout ?? false,
    assignmentDomain: t.assignmentDomain ?? null,
    assignmentMax: members.length > 0 ? activeMemberCapacity : (t.assignmentMax ?? 30),
    leadsAssignedMonthCount: totalAssignedMonth,
    unassignedLeadCount: telemetry?.unassignedByTeam.get(t.id) ?? 0,
    matchingDomainCount: telemetry?.matchingByTeam.get(t.id) ?? 0,
    leadsCount: telemetry?.leadsCountByTeam.get(t.id) ?? 0,
    openOpportunitiesCount: telemetry?.oppCountByTeam.get(t.id) ?? 0,
    openOpportunitiesRevenue: (telemetry?.oppRevenueByTeam.get(t.id) ?? 0).toFixed(2),
    overdueOpportunitiesCount: telemetry?.overdueOppByTeam.get(t.id) ?? 0,
    quotationsCount: telemetry?.quoteCountByTeam.get(t.id) ?? 0,
    quotationsTotal: (telemetry?.quoteTotalByTeam.get(t.id) ?? 0).toFixed(2),
    ordersCount: telemetry?.orderCountByTeam.get(t.id) ?? 0,
    invoicedThisMonth: (telemetry?.invoicedByTeam.get(t.id) ?? 0).toFixed(2),
    memberCount: members.length,
    members,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

function assertTeamValues(dto: UpdateSalesTeamDto): void {
  if (dto.name !== undefined && dto.name.trim().length > SALES_TEAM_NAME_MAX) {
    throw new BadRequestException(`Sales team name must be at most ${SALES_TEAM_NAME_MAX} characters`);
  }
  if (dto.invoicingTarget !== undefined) {
    const target = Number(dto.invoicingTarget);
    if (!Number.isFinite(target) || target < 0 || target > AMOUNT_MAX) {
      throw new BadRequestException('Invoicing target must be between 0 and 9,999,999,999,999.99');
    }
  }
  if (dto.sequence !== undefined && (!Number.isInteger(dto.sequence) || dto.sequence < 0 || dto.sequence > INT_MAX)) {
    throw new BadRequestException('Sequence must be a whole number of 0 or more');
  }
}

@Injectable()
export class SalesTeamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async ensureDefaults(tenantId: string, companyId: string): Promise<void> {
    const count = await this.prisma.salesTeam.count({ where: { companyId } });
    if (count > 0) return;

    const firstUser = await this.prisma.membership.findFirst({
      where: { companyId, isActive: true, user: { isActive: true } },
      select: { userId: true },
      orderBy: { createdAt: 'asc' },
    });

    const team = await this.prisma.salesTeam.create({
      data: {
        tenantId,
        companyId,
        name: 'Sales Team',
        leaderId: firstUser?.userId ?? null,
        invoicingTarget: new Prisma.Decimal('100000000.00'),
        sequence: 10,
        assignmentEnabled: true,
      },
    });

    if (firstUser?.userId) {
      await this.prisma.salesTeamMember.create({
        data: {
          tenantId,
          companyId,
          teamId: team.id,
          userId: firstUser.userId,
        },
      });
    }
  }

  private async buildTelemetry(tenantId: string, companyId: string, teams: TeamWithRelations[]): Promise<TeamTelemetry> {
    const setting = await this.prisma.crmSetting.findUnique({
      where: { companyId },
      select: {
        assignmentWindowDays: true,
        ruleBasedAssignmentEnabled: true,
        assignmentMode: true,
        scheduledAssignmentEnabled: true,
      },
    });
    const windowDays = setting?.assignmentWindowDays ?? 30;
    const sinceMonth = new Date(Date.now() - windowDays * 86_400_000);
    const sinceDay = new Date(Date.now() - 86_400_000);
    const autoEnabled =
      (setting?.ruleBasedAssignmentEnabled ?? true) &&
      (setting?.assignmentMode ?? 'AUTO') === 'AUTO' &&
      (setting?.scheduledAssignmentEnabled ?? true);

    const memberUserIds = Array.from(new Set(teams.flatMap((t) => t.members.map((m) => m.userId))));
    const teamIds = teams.map((t) => t.id);
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

    const [assignedRecords, unassignedPool, activeOppsGrouped, overdueOppsGrouped, activeLeadsGrouped, salesOrdersGrouped, monthInvoices] = await Promise.all([
      memberUserIds.length > 0
        ? this.prisma.crmRecord.findMany({
            where: {
              tenantId,
              companyId,
              ownerId: { in: memberUserIds },
              status: { not: 'ARCHIVED' },
              OR: [{ assignedAt: { gte: sinceMonth } }, { assignedAt: null, createdAt: { gte: sinceMonth } }],
            },
            select: { ownerId: true, teamId: true, assignedAt: true, createdAt: true },
          })
        : Promise.resolve([]),
      this.prisma.crmRecord.findMany({
        where: {
          tenantId,
          companyId,
          recordType: 'LEAD',
          status: 'ACTIVE',
          ownerId: null,
        },
        select: {
          id: true,
          title: true,
          recordType: true,
          probability: true,
          expectedRevenue: true,
          priority: true,
          city: true,
          province: true,
          country: true,
          source: true,
          email: true,
          phone: true,
          teamId: true,
          tags: { select: { tagId: true } },
        },
      }),
      teamIds.length > 0
        ? this.prisma.crmRecord.groupBy({
            by: ['teamId'],
            where: { tenantId, companyId, teamId: { in: teamIds }, recordType: 'OPPORTUNITY', status: 'ACTIVE' },
            _count: { _all: true },
            _sum: { expectedRevenue: true },
          })
        : Promise.resolve([]),
      teamIds.length > 0
        ? this.prisma.crmRecord.groupBy({
            by: ['teamId'],
            where: {
              tenantId,
              companyId,
              teamId: { in: teamIds },
              recordType: 'OPPORTUNITY',
              status: 'ACTIVE',
              expectedClosingDate: { lt: sinceDay },
            },
            _count: { _all: true },
          })
        : Promise.resolve([]),
      teamIds.length > 0
        ? this.prisma.crmRecord.groupBy({
            by: ['teamId'],
            where: { tenantId, companyId, teamId: { in: teamIds }, recordType: 'LEAD', status: 'ACTIVE' },
            _count: { _all: true },
          })
        : Promise.resolve([]),
      teamIds.length > 0
        ? this.prisma.salesOrder.groupBy({
            by: ['teamId', 'status'],
            where: { tenantId, companyId, teamId: { in: teamIds }, status: { in: ['DRAFT', 'SENT', 'CONFIRMED'] } },
            _count: { _all: true },
            _sum: { totalAmount: true },
          })
        : Promise.resolve([]),
      teamIds.length > 0
        ? this.prisma.invoice.findMany({
            where: {
              tenantId,
              companyId,
              documentType: { in: ['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE'] },
              status: 'POSTED',
              invoiceDate: { gte: monthStart, lte: now },
              salesOrder: { teamId: { in: teamIds } },
            },
            select: {
              documentType: true,
              subtotal: true,
              salesOrder: { select: { teamId: true } },
            },
          })
        : Promise.resolve([]),
    ]);

    const monthLoads = new Map<string, number>();
    const dayLoads = new Map<string, number>();
    for (const rec of assignedRecords) {
      if (!rec.ownerId) continue;
      const stamp = rec.assignedAt ?? rec.createdAt;
      const key = rec.teamId ? `${rec.teamId}:${rec.ownerId}` : rec.ownerId;
      monthLoads.set(key, (monthLoads.get(key) ?? 0) + 1);
      monthLoads.set(rec.ownerId, (monthLoads.get(rec.ownerId) ?? 0) + 1);
      if (stamp >= sinceDay) {
        dayLoads.set(key, (dayLoads.get(key) ?? 0) + 1);
      }
    }

    const unassignedByTeam = new Map<string, number>();
    const matchingByTeam = new Map<string, number>();
    const leadsCountByTeam = new Map<string, number>();
    const oppCountByTeam = new Map<string, number>();
    const oppRevenueByTeam = new Map<string, number>();
    const overdueOppByTeam = new Map<string, number>();
    const quoteCountByTeam = new Map<string, number>();
    const quoteTotalByTeam = new Map<string, number>();
    const orderCountByTeam = new Map<string, number>();
    const invoicedByTeam = new Map<string, number>();
    for (const tid of teamIds) {
      unassignedByTeam.set(tid, 0);
      matchingByTeam.set(tid, 0);
    }
    for (const rec of unassignedPool) {
      if (rec.teamId && unassignedByTeam.has(rec.teamId)) {
        unassignedByTeam.set(rec.teamId, (unassignedByTeam.get(rec.teamId) ?? 0) + 1);
      }
      for (const t of teams) {
        if (rec.teamId && rec.teamId !== t.id) continue;
        if (matchesAssignmentDomain(rec, t.assignmentDomain)) {
          matchingByTeam.set(t.id, (matchingByTeam.get(t.id) ?? 0) + 1);
        }
      }
    }
    for (const g of activeLeadsGrouped) {
      if (g.teamId) leadsCountByTeam.set(g.teamId, g._count._all);
    }
    for (const g of activeOppsGrouped) {
      if (g.teamId) {
        oppCountByTeam.set(g.teamId, g._count._all);
        oppRevenueByTeam.set(g.teamId, Number(g._sum.expectedRevenue ?? 0));
      }
    }
    for (const g of overdueOppsGrouped) {
      if (g.teamId) overdueOppByTeam.set(g.teamId, g._count._all);
    }
    for (const g of salesOrdersGrouped) {
      if (!g.teamId) continue;
      if (g.status === 'CONFIRMED') {
        orderCountByTeam.set(g.teamId, (orderCountByTeam.get(g.teamId) ?? 0) + g._count._all);
      } else {
        quoteCountByTeam.set(g.teamId, (quoteCountByTeam.get(g.teamId) ?? 0) + g._count._all);
        quoteTotalByTeam.set(g.teamId, (quoteTotalByTeam.get(g.teamId) ?? 0) + Number(g._sum.totalAmount ?? 0));
      }
    }
    for (const inv of monthInvoices) {
      const tid = inv.salesOrder?.teamId;
      if (!tid) continue;
      const sign = inv.documentType === 'CUSTOMER_CREDIT_NOTE' ? -1 : 1;
      invoicedByTeam.set(tid, (invoicedByTeam.get(tid) ?? 0) + sign * Number(inv.subtotal ?? 0));
    }

    return {
      monthLoads,
      dayLoads,
      unassignedByTeam,
      matchingByTeam,
      leadsCountByTeam,
      oppCountByTeam,
      oppRevenueByTeam,
      overdueOppByTeam,
      quoteCountByTeam,
      quoteTotalByTeam,
      orderCountByTeam,
      invoicedByTeam,
      autoEnabled,
    };
  }

  async previewDomain(actor: CommercialActor, dto: PreviewSalesTeamDomainDto): Promise<SalesTeamDomainPreviewDto> {
    const candidates = await this.prisma.crmRecord.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        status: 'ACTIVE',
      },
      select: {
        id: true,
        title: true,
        recordType: true,
        ownerId: true,
        teamId: true,
        probability: true,
        expectedRevenue: true,
        priority: true,
        city: true,
        province: true,
        country: true,
        source: true,
        email: true,
        phone: true,
        tags: { select: { tagId: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });

    const matchedAll = candidates.filter((r) => matchesAssignmentDomain(r, dto.domain));
    const matchedUnassigned = matchedAll.filter(
      (r) => r.recordType === 'LEAD' && !r.ownerId && (!dto.teamId || !r.teamId || r.teamId === dto.teamId),
    );

    return {
      matchingUnassignedCount: matchedUnassigned.length,
      matchingTotalCount: matchedAll.length,
      sampleRecords: matchedUnassigned.slice(0, 5).map((r) => ({
        id: r.id,
        title: r.title,
        recordType: r.recordType,
        city: r.city,
        source: r.source,
        probability: r.probability,
        expectedRevenue: r.expectedRevenue.toFixed(2),
      })),
    };
  }

  async getCompanyUsers(actor: CommercialActor): Promise<Array<{ id: string; fullName: string; email: string }>> {
    const memberships = await this.prisma.membership.findMany({
      where: { companyId: actor.companyId, isActive: true, user: { isActive: true } },
      select: {
        user: { select: { id: true, fullName: true, email: true } },
      },
      orderBy: { user: { fullName: 'asc' } },
    });
    return memberships.map((m) => ({ id: m.user.id, fullName: m.user.fullName, email: m.user.email }));
  }

  async list(actor: CommercialActor, includeInactive = false): Promise<SalesTeamDto[]> {
    await this.ensureDefaults(actor.tenantId, actor.companyId);
    const rows = await this.prisma.salesTeam.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      include: TEAM_INCLUDE,
      orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
    });
    const telemetry = await this.buildTelemetry(actor.tenantId, actor.companyId, rows);
    return rows.map((r) => toDto(r, telemetry));
  }

  async get(actor: CommercialActor, id: string): Promise<SalesTeamDto> {
    const row = await this.prisma.salesTeam.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: TEAM_INCLUDE,
    });
    if (!row) throw new NotFoundException(`Sales team with id ${id} not found`);
    const telemetry = await this.buildTelemetry(actor.tenantId, actor.companyId, [row]);
    return toDto(row, telemetry);
  }

  private async assertNameFree(tx: Prisma.TransactionClient, companyId: string, name: string, exceptId?: string) {
    await lockNames(tx, 'sales-team', companyId);
    const existing = await tx.salesTeam.findFirst({
      where: { companyId, name: sameName(name), ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    if (existing) throw new ConflictException(`Sales team "${name}" already exists`);
  }

  private normalizeMembersInput(
    dto: CreateSalesTeamDto | UpdateSalesTeamDto,
    defaultMax: number,
  ): SalesTeamMemberConfigDto[] | undefined {
    if (dto.memberConfigs !== undefined) {
      const seen = new Set<string>();
      const out: SalesTeamMemberConfigDto[] = [];
      for (const m of dto.memberConfigs) {
        if (seen.has(m.userId)) continue;
        seen.add(m.userId);
        out.push({
          userId: m.userId,
          assignmentMax: m.assignmentMax ?? defaultMax,
          assignmentOptout: m.assignmentOptout ?? false,
          assignmentDomain: m.assignmentDomain?.trim() || null,
          levelId: m.levelId || null,
        });
      }
      return out;
    }
    if (dto.memberIds !== undefined) {
      return Array.from(new Set(dto.memberIds)).map((userId) => ({
        userId,
        assignmentMax: defaultMax,
      }));
    }
    return undefined;
  }

  private async validateMemberConstraints(
    actor: CommercialActor,
    configs: SalesTeamMemberConfigDto[] | undefined,
    excludeTeamId?: string,
  ): Promise<void> {
    if (!configs || configs.length === 0) return;
    for (const cfg of configs) {
      await assertCompanyUser(this.prisma, actor.tenantId, actor.companyId, cfg.userId, 'Member');
    }
    await assertOwned(
      this.prisma,
      { tenantId: actor.tenantId, companyId: actor.companyId },
      { crmMemberLevel: configs.map((c) => c.levelId) },
    );

    const setting = await this.prisma.crmSetting.findUnique({
      where: { companyId: actor.companyId },
      select: { multiTeamMembership: true },
    });
    if (setting && !setting.multiTeamMembership) {
      const conflict = await this.prisma.salesTeamMember.findFirst({
        where: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          userId: { in: configs.map((c) => c.userId) },
          team: { isActive: true, ...(excludeTeamId ? { id: { not: excludeTeamId } } : {}) },
        },
        include: { user: { select: { fullName: true } }, team: { select: { name: true } } },
      });
      if (conflict) {
        throw new BadRequestException(
          `${conflict.user.fullName} is already in "${conflict.team.name}". Enable Multi Teams in CRM Settings to assign one salesperson to multiple teams.`,
        );
      }
    }
  }

  async create(actor: CommercialActor, dto: CreateSalesTeamDto): Promise<SalesTeamDto> {
    assertTeamValues(dto);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Sales team name is required');

    if (dto.leaderId) {
      await assertCompanyUser(this.prisma, actor.tenantId, actor.companyId, dto.leaderId, 'Leader');
    }

    const defaultMax = dto.assignmentMax ?? 30;
    const configs = this.normalizeMembersInput(dto, defaultMax);
    await this.validateMemberConstraints(actor, configs);

    const computedMax =
      configs && configs.length > 0
        ? configs.filter((c) => !c.assignmentOptout).reduce((s, c) => s + (c.assignmentMax ?? defaultMax), 0)
        : defaultMax;

    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertNameFree(tx, actor.companyId, name);
      return tx.salesTeam.create({
        data: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          name,
          leaderId: dto.leaderId || null,
          invoicingTarget: new Prisma.Decimal(dto.invoicingTarget || 0),
          colorHex: dto.colorHex ?? null,
          sequence: dto.sequence ?? 10,
          isActive: dto.isActive ?? true,
          useOpportunities: dto.useOpportunities ?? true,
          useLeads: dto.useLeads ?? true,
          emailAlias: dto.emailAlias?.trim().toLowerCase() || null,
          acceptEmailsFrom: dto.acceptEmailsFrom ?? 'EVERYONE',
          assignmentEnabled: dto.assignmentEnabled ?? false,
          assignmentOptout: dto.assignmentOptout ?? false,
          assignmentDomain: dto.assignmentDomain?.trim() || null,
          assignmentMax: computedMax,
          createdById: actor.userId,
          members: configs?.length
            ? {
                create: configs.map((c) => ({
                  tenantId: actor.tenantId,
                  companyId: actor.companyId,
                  userId: c.userId,
                  assignmentMax: c.assignmentMax ?? defaultMax,
                  assignmentOptout: c.assignmentOptout ?? false,
                  assignmentDomain: c.assignmentDomain ?? null,
                  levelId: c.levelId ?? null,
                  createdById: actor.userId,
                })),
              }
            : undefined,
        },
        include: TEAM_INCLUDE,
      });
    });

    await this.audit.log({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      userId: actor.userId,
      action: 'sales-team.created',
      entity: 'SalesTeam',
      entityId: created.id,
      payload: { name: created.name },
    });

    const telemetry = await this.buildTelemetry(actor.tenantId, actor.companyId, [created]);
    return toDto(created, telemetry);
  }

  async update(actor: CommercialActor, id: string, dto: UpdateSalesTeamDto): Promise<SalesTeamDto> {
    const team = await this.prisma.salesTeam.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!team) throw new NotFoundException(`Sales team with id ${id} not found`);
    assertTeamValues(dto);

    if (dto.leaderId) {
      await assertCompanyUser(this.prisma, actor.tenantId, actor.companyId, dto.leaderId, 'Leader');
    }

    const defaultMax = dto.assignmentMax ?? team.assignmentMax;
    const configs = this.normalizeMembersInput(dto, defaultMax);
    await this.validateMemberConstraints(actor, configs, id);

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.name) await this.assertNameFree(tx, actor.companyId, dto.name.trim(), id);

      if (dto.memberConfigs !== undefined && configs) {
        const wantedIds = configs.map((c) => c.userId);
        await tx.salesTeamMember.deleteMany({ where: { teamId: id, userId: { notIn: wantedIds } } });
        for (const c of configs) {
          await tx.salesTeamMember.upsert({
            where: { teamId_userId: { teamId: id, userId: c.userId } },
            create: {
              tenantId: actor.tenantId,
              companyId: actor.companyId,
              teamId: id,
              userId: c.userId,
              assignmentMax: c.assignmentMax ?? defaultMax,
              assignmentOptout: c.assignmentOptout ?? false,
              assignmentDomain: c.assignmentDomain ?? null,
              levelId: c.levelId ?? null,
              createdById: actor.userId,
            },
            update: {
              assignmentMax: c.assignmentMax ?? defaultMax,
              assignmentOptout: c.assignmentOptout ?? false,
              assignmentDomain: c.assignmentDomain ?? null,
              levelId: c.levelId ?? null,
            },
          });
        }
      } else if (dto.memberIds !== undefined) {
        const wanted = Array.from(new Set(dto.memberIds));
        await tx.salesTeamMember.deleteMany({ where: { teamId: id, userId: { notIn: wanted } } });
        const staying = new Set(
          (await tx.salesTeamMember.findMany({ where: { teamId: id }, select: { userId: true } })).map((m) => m.userId),
        );
        const joining = wanted.filter((uid) => !staying.has(uid));
        if (joining.length > 0) {
          await tx.salesTeamMember.createMany({
            data: joining.map((uid) => ({
              tenantId: actor.tenantId,
              companyId: actor.companyId,
              teamId: id,
              userId: uid,
              assignmentMax: defaultMax,
              createdById: actor.userId,
            })),
          });
        }
        if (dto.assignmentMax !== undefined) {
          await tx.salesTeamMember.updateMany({ where: { teamId: id }, data: { assignmentMax: dto.assignmentMax } });
        }
      } else if (dto.assignmentMax !== undefined) {
        await tx.salesTeamMember.updateMany({ where: { teamId: id }, data: { assignmentMax: dto.assignmentMax } });
      }

      const currentMembers = await tx.salesTeamMember.findMany({
        where: { teamId: id },
        select: { assignmentMax: true, assignmentOptout: true },
      });
      const nextTeamMax =
        currentMembers.length > 0
          ? currentMembers.filter((m) => !m.assignmentOptout).reduce((s, m) => s + m.assignmentMax, 0)
          : (dto.assignmentMax ?? team.assignmentMax);

      return tx.salesTeam.update({
        where: { id },
        data: {
          ...(dto.name ? { name: dto.name.trim() } : {}),
          ...(dto.leaderId !== undefined ? { leaderId: dto.leaderId || null } : {}),
          ...(dto.invoicingTarget !== undefined ? { invoicingTarget: new Prisma.Decimal(dto.invoicingTarget) } : {}),
          ...(dto.colorHex !== undefined ? { colorHex: dto.colorHex || null } : {}),
          ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(dto.useOpportunities !== undefined ? { useOpportunities: dto.useOpportunities } : {}),
          ...(dto.useLeads !== undefined ? { useLeads: dto.useLeads } : {}),
          ...(dto.emailAlias !== undefined ? { emailAlias: dto.emailAlias?.trim().toLowerCase() || null } : {}),
          ...(dto.acceptEmailsFrom !== undefined ? { acceptEmailsFrom: dto.acceptEmailsFrom } : {}),
          ...(dto.assignmentEnabled !== undefined ? { assignmentEnabled: dto.assignmentEnabled } : {}),
          ...(dto.assignmentOptout !== undefined ? { assignmentOptout: dto.assignmentOptout } : {}),
          ...(dto.assignmentDomain !== undefined ? { assignmentDomain: dto.assignmentDomain?.trim() || null } : {}),
          assignmentMax: nextTeamMax,
          version: { increment: 1 },
        },
        include: TEAM_INCLUDE,
      });
    });

    await this.audit.log({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      userId: actor.userId,
      action: 'sales-team.updated',
      entity: 'SalesTeam',
      entityId: updated.id,
      payload: { changes: providedFields(dto) },
    });

    const telemetry = await this.buildTelemetry(actor.tenantId, actor.companyId, [updated]);
    return toDto(updated, telemetry);
  }

  async delete(actor: CommercialActor, id: string): Promise<void> {
    const team = await this.prisma.salesTeam.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!team) throw new NotFoundException(`Sales team with id ${id} not found`);

    await this.prisma.salesTeam.delete({ where: { id } });

    await this.audit.log({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      userId: actor.userId,
      action: 'sales-team.deleted',
      entity: 'SalesTeam',
      entityId: id,
      payload: { name: team.name },
    });
  }
}
