import { startOfLocalDay, endOfLocalDay, jakartaDay } from '../../common/date-range';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { assertActorCompanyAccess } from '../../common/company-scope';
import type { SalesActor } from './quotation-templates.service';
import type {
  CommissionAchievementRowDto,
  CommissionAdjustmentDto,
  CommissionPeriodicity,
  CommissionPlanAchievementDto,
  CommissionPlanDto,
  CommissionPlanLevelDto,
  CommissionPlanState,
  CommissionPlanTargetDto,
  CommissionPlanUserDto,
  CommissionReportRowDto,
  CreateCommissionAdjustmentInput,
  CreateCommissionPlanInput,
  UpdateCommissionAdjustmentInput,
  UpdateCommissionPlanInput,
} from '@nusa-erp/core-manifest';

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function buildGeneratedTargets(
  dateFrom: Date,
  dateTo: Date,
  periodicity: CommissionPeriodicity,
): CommissionPlanTargetDto[] {
  const start = new Date(Date.UTC(dateFrom.getUTCFullYear(), dateFrom.getUTCMonth(), dateFrom.getUTCDate()));
  const end = new Date(Date.UTC(dateTo.getUTCFullYear(), dateTo.getUTCMonth(), dateTo.getUTCDate()));
  if (end < start) return [];

  const targets: CommissionPlanTargetDto[] = [];
  let cursor = new Date(start);

  while (cursor <= end && targets.length < 60) {
    const year = cursor.getUTCFullYear();
    const month = cursor.getUTCMonth();
    let nextEnd: Date;
    let label: string;

    if (periodicity === 'YEAR') {
      nextEnd = new Date(Date.UTC(year, 11, 31));
      label = `${year}`;
    } else if (periodicity === 'QUARTER') {
      const q = Math.floor(month / 3);
      const qEndMonth = q * 3 + 2;
      nextEnd = new Date(Date.UTC(year, qEndMonth + 1, 0));
      label = `${year} Q${q + 1}`;
    } else {
      nextEnd = new Date(Date.UTC(year, month + 1, 0));
      label = `${MONTH_LABELS[month]} ${year}`;
    }

    const periodEnd = nextEnd > end ? end : nextEnd;
    targets.push({
      name: label,
      dateFrom: cursor.toISOString(),
      dateTo: periodEnd.toISOString(),
      paymentDate: periodEnd.toISOString(),
      amount: 0,
      paymentAmount: 0,
    });

    cursor = new Date(Date.UTC(periodEnd.getUTCFullYear(), periodEnd.getUTCMonth(), periodEnd.getUTCDate() + 1));
  }

  return targets;
}

function interpolateTargetCommission(
  achievedRate: number,
  commissionAmount: number,
  levels: CommissionPlanLevelDto[],
): number {
  if (levels.length === 0) {
    return achievedRate <= 0 ? 0 : Math.round(((commissionAmount * Math.min(achievedRate, 100)) / 100) * 100) / 100;
  }
  const sorted = [...levels]
    .sort((a, b) => a.targetRate - b.targetRate)
    .map((lvl) => ({
      targetRate: lvl.targetRate,
      payout: lvl.amount > 0 ? lvl.amount : (commissionAmount * lvl.amountRate) / 100,
    }));

  if (achievedRate < sorted[0].targetRate) {
    return 0;
  }
  if (achievedRate === sorted[0].targetRate) {
    return Math.round(sorted[0].payout * 100) / 100;
  }
  const last = sorted[sorted.length - 1];
  if (achievedRate >= last.targetRate) {
    return Math.round(last.payout * 100) / 100;
  }
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const low = sorted[i];
    const high = sorted[i + 1];
    if (achievedRate >= low.targetRate && achievedRate <= high.targetRate) {
      const span = high.targetRate - low.targetRate;
      if (span <= 0) return Math.round(high.payout * 100) / 100;
      const ratio = (achievedRate - low.targetRate) / span;
      return Math.round((low.payout + ratio * (high.payout - low.payout)) * 100) / 100;
    }
  }
  return 0;
}

@Injectable()
export class CommissionsService {
  constructor(private readonly prisma: PrismaService) {}

  private toPlanDto(plan: any): CommissionPlanDto {
    return {
      id: plan.id,
      companyId: plan.companyId,
      companyName: plan.company?.name ?? null,
      name: plan.name,
      state: plan.state as CommissionPlanState,
      isActive: Boolean(plan.isActive),
      planType: plan.planType,
      userType: plan.userType,
      teamId: plan.teamId ?? null,
      teamName: plan.team?.name ?? null,
      commissionAmount: Number(plan.commissionAmount ?? 0),
      dateFrom: plan.dateFrom.toISOString(),
      dateTo: plan.dateTo.toISOString(),
      periodicity: plan.periodicity,
      levels: (plan.levels ?? []).map((l: any) => ({
        id: l.id,
        sequence: l.sequence,
        targetRate: Number(l.targetRate ?? 0),
        amount: Number(l.amount ?? 0),
        amountRate: Number(l.amountRate ?? 0),
      })),
      targets: (plan.targets ?? []).map((t: any) => ({
        id: t.id,
        name: t.name,
        dateFrom: t.dateFrom.toISOString(),
        dateTo: t.dateTo.toISOString(),
        paymentDate: t.paymentDate.toISOString(),
        amount: Number(t.amount ?? 0),
        paymentAmount: Number(t.paymentAmount ?? 0),
      })),
      achievements: (plan.achievements ?? []).map((a: any) => ({
        id: a.id,
        achievementType: a.achievementType,
        rate: Number(a.rate ?? 0),
        productId: a.productId ?? null,
        productName: a.product?.name ?? null,
        productCategoryId: a.productCategoryId ?? null,
        productCategoryName: a.productCategory?.name ?? null,
      })),
      users: (plan.users ?? []).map((u: any) => ({
        id: u.id,
        userId: u.userId,
        userName: u.user?.fullName ?? u.user?.email ?? null,
        userEmail: u.user?.email ?? null,
        dateFrom: u.dateFrom ? u.dateFrom.toISOString() : null,
        dateTo: u.dateTo ? u.dateTo.toISOString() : null,
      })),
      createdAt: plan.createdAt.toISOString(),
      updatedAt: plan.updatedAt.toISOString(),
    };
  }

  private planInclude() {
    return {
      company: { select: { name: true } },
      team: { select: { name: true } },
      levels: { orderBy: [{ sequence: 'asc' as const }, { targetRate: 'asc' as const }] },
      targets: { orderBy: [{ dateFrom: 'asc' as const }] },
      achievements: {
        include: {
          product: { select: { name: true } },
          productCategory: { select: { name: true } },
        },
      },
      users: {
        include: {
          user: { select: { id: true, fullName: true, email: true } },
        },
      },
    };
  }

  private isCommissionManager(actor: SalesActor): boolean {
    if (!actor.permissions || actor.isSystemAdmin) return true;
    return actor.permissions.includes('sales.manage');
  }

  private assertCompanyOwned(actor: SalesActor, companyId: string) {
    return assertActorCompanyAccess(this.prisma, actor, companyId, { allowNull: false, resourceLabel: 'commission plan' });
  }

  private async assertPlanRelationsOwned(
    tenantId: string,
    companyId: string,
    input: {
      teamId?: string | null;
      userIds?: string[];
      productIds?: string[];
      categoryIds?: string[];
    },
  ) {
    if (input.teamId) {
      const team = await this.prisma.salesTeam.findFirst({
        where: { id: input.teamId, tenantId, companyId },
        select: { id: true },
      });
      if (!team) throw new BadRequestException('Selected sales team does not belong to your company');
    }

    const userIds = Array.from(new Set((input.userIds ?? []).filter(Boolean)));
    if (userIds.length > 0) {
      const foundUsers = await this.prisma.user.findMany({
        where: { id: { in: userIds }, tenantId },
        select: { id: true },
      });
      if (foundUsers.length !== userIds.length) {
        throw new BadRequestException('One or more selected salespersons do not belong to your tenant');
      }
    }

    const productIds = Array.from(new Set((input.productIds ?? []).filter(Boolean)));
    if (productIds.length > 0) {
      const foundProducts = await this.prisma.product.findMany({
        where: { id: { in: productIds }, tenantId, companyId },
        select: { id: true },
      });
      if (foundProducts.length !== productIds.length) {
        throw new BadRequestException('One or more selected achievement products do not belong to your company');
      }
    }

    const categoryIds = Array.from(new Set((input.categoryIds ?? []).filter(Boolean)));
    if (categoryIds.length > 0) {
      const foundCats = await this.prisma.productCategory.findMany({
        where: { id: { in: categoryIds }, tenantId },
        select: { id: true },
      });
      if (foundCats.length !== categoryIds.length) {
        throw new BadRequestException('One or more selected achievement categories do not belong to your tenant');
      }
    }
  }

  async listPlans(actor: SalesActor): Promise<CommissionPlanDto[]> {
    const canManage = this.isCommissionManager(actor);
    const plans = await this.prisma.commissionPlan.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        ...(!canManage && actor.userId
          ? {
              isActive: true,
              state: { in: ['APPROVED', 'DONE'] },
              OR: [
                { users: { some: { userId: actor.userId } } },
                { team: { members: { some: { userId: actor.userId } } } },
              ],
            }
          : {}),
      },
      orderBy: [{ dateFrom: 'desc' }, { name: 'asc' }],
      include: this.planInclude(),
    });
    return plans.map((p) => {
      const dto = this.toPlanDto(p);
      if (!canManage) {
        return {
          ...dto,
          users: dto.users.filter((u) => u.userId === actor.userId),
        };
      }
      return dto;
    });
  }

  async getPlan(actor: SalesActor, id: string): Promise<CommissionPlanDto> {
    const plan = await this.prisma.commissionPlan.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: this.planInclude(),
    });
    if (!plan) throw new NotFoundException('Commission plan not found');
    if (!this.isCommissionManager(actor)) {
      const isParticipant = plan.users.some((u) => u.userId === actor.userId);
      const isTeamMember = plan.teamId
        ? Boolean(
            await this.prisma.salesTeamMember.findFirst({
              where: { teamId: plan.teamId, userId: actor.userId, tenantId: actor.tenantId },
              select: { id: true },
            }),
          )
        : false;
      if (!isParticipant && !isTeamMember) {
        throw new ForbiddenException('You do not have permission to view this commission plan');
      }
    }
    return this.toPlanDto(plan);
  }

  async createPlan(actor: SalesActor, dto: CreateCommissionPlanInput): Promise<CommissionPlanDto> {
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('Plan name is required');
    const dateFrom = new Date(dto.dateFrom);
    const dateTo = new Date(dto.dateTo);
    if (Number.isNaN(dateFrom.getTime()) || Number.isNaN(dateTo.getTime()) || dateTo < dateFrom) {
      throw new BadRequestException('Valid Effective Period dates are required');
    }

    const companyId = dto.companyId || actor.companyId;
    await this.assertCompanyOwned(actor, companyId);

    const periodicity = dto.periodicity ?? 'MONTH';
    const planType = dto.planType ?? 'TARGET';

    const achievementsInput: CommissionPlanAchievementDto[] =
      dto.achievements && dto.achievements.length > 0
        ? dto.achievements
        : [{ achievementType: 'AMOUNT_INVOICED', rate: planType === 'TARGET' ? 100 : 5 }];

    await this.assertPlanRelationsOwned(actor.tenantId, companyId, {
      teamId: dto.teamId,
      userIds: (dto.users ?? []).map((u) => u.userId),
      productIds: achievementsInput.map((a) => a.productId).filter(Boolean) as string[],
      categoryIds: achievementsInput.map((a) => a.productCategoryId).filter(Boolean) as string[],
    });

    const targetsInput =
      dto.targets && dto.targets.length > 0 ? dto.targets : buildGeneratedTargets(dateFrom, dateTo, periodicity);

    const levelsInput: CommissionPlanLevelDto[] =
      dto.levels && dto.levels.length > 0
        ? dto.levels
        : planType === 'TARGET'
          ? [
              { sequence: 10, targetRate: 0, amount: 0, amountRate: 0 },
              { sequence: 20, targetRate: 50, amount: (dto.commissionAmount ?? 0) * 0.5, amountRate: 50 },
              { sequence: 30, targetRate: 100, amount: dto.commissionAmount ?? 0, amountRate: 100 },
              { sequence: 40, targetRate: 120, amount: (dto.commissionAmount ?? 0) * 1.5, amountRate: 150 },
            ]
          : [];

    const created = await this.prisma.commissionPlan.create({
      data: {
        tenantId: actor.tenantId,
        companyId,
        name,
        state: 'DRAFT',
        isActive: dto.isActive ?? true,
        planType,
        userType: dto.userType ?? 'PERSON',
        teamId: dto.teamId ?? null,
        commissionAmount: dto.commissionAmount ?? 0,
        dateFrom,
        dateTo,
        periodicity,
        levels: {
          create: levelsInput.map((l, idx) => ({
            sequence: l.sequence ?? (idx + 1) * 10,
            targetRate: l.targetRate ?? 0,
            amount: l.amount ?? 0,
            amountRate: l.amountRate ?? 0,
          })),
        },
        targets: {
          create: targetsInput.map((t) => ({
            name: t.name,
            dateFrom: new Date(t.dateFrom),
            dateTo: new Date(t.dateTo),
            paymentDate: new Date(t.paymentDate),
            amount: t.amount ?? 0,
            paymentAmount: t.paymentAmount ?? 0,
          })),
        },
        achievements: {
          create: achievementsInput.map((a) => ({
            achievementType: a.achievementType,
            rate: a.rate ?? 100,
            productId: a.productId ?? null,
            productCategoryId: a.productCategoryId ?? null,
          })),
        },
        users: {
          create: (dto.users ?? []).map((u) => ({
            userId: u.userId,
            dateFrom: u.dateFrom ? new Date(u.dateFrom) : null,
            dateTo: u.dateTo ? new Date(u.dateTo) : null,
          })),
        },
      },
      include: this.planInclude(),
    });

    return this.toPlanDto(created);
  }

  async updatePlan(actor: SalesActor, id: string, dto: UpdateCommissionPlanInput): Promise<CommissionPlanDto> {
    const existing = await this.getPlan(actor, id);
    const nextDateFrom = dto.dateFrom ? new Date(dto.dateFrom) : new Date(existing.dateFrom);
    const nextDateTo = dto.dateTo ? new Date(dto.dateTo) : new Date(existing.dateTo);
    if (nextDateTo < nextDateFrom) {
      throw new BadRequestException('Date To must be on or after Date From');
    }

    await this.assertPlanRelationsOwned(actor.tenantId, actor.companyId, {
      teamId: dto.teamId,
      userIds: dto.users?.map((u) => u.userId),
      productIds: dto.achievements?.map((a) => a.productId).filter(Boolean) as string[] | undefined,
      categoryIds: dto.achievements?.map((a) => a.productCategoryId).filter(Boolean) as string[] | undefined,
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.commissionPlan.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(dto.planType !== undefined ? { planType: dto.planType } : {}),
          ...(dto.userType !== undefined ? { userType: dto.userType } : {}),
          ...(dto.teamId !== undefined ? { teamId: dto.teamId ?? null } : {}),
          ...(dto.commissionAmount !== undefined ? { commissionAmount: dto.commissionAmount } : {}),
          ...(dto.dateFrom !== undefined ? { dateFrom: nextDateFrom } : {}),
          ...(dto.dateTo !== undefined ? { dateTo: nextDateTo } : {}),
          ...(dto.periodicity !== undefined ? { periodicity: dto.periodicity } : {}),
        },
      });

      if (dto.levels !== undefined) {
        await tx.commissionPlanLevel.deleteMany({ where: { planId: id } });
        if (dto.levels.length > 0) {
          await tx.commissionPlanLevel.createMany({
            data: dto.levels.map((l, idx) => ({
              planId: id,
              sequence: l.sequence ?? (idx + 1) * 10,
              targetRate: l.targetRate ?? 0,
              amount: l.amount ?? 0,
              amountRate: l.amountRate ?? 0,
            })),
          });
        }
      }

      if (dto.targets !== undefined) {
        await tx.commissionPlanTarget.deleteMany({ where: { planId: id } });
        if (dto.targets.length > 0) {
          await tx.commissionPlanTarget.createMany({
            data: dto.targets.map((t) => ({
              planId: id,
              name: t.name,
              dateFrom: new Date(t.dateFrom),
              dateTo: new Date(t.dateTo),
              paymentDate: new Date(t.paymentDate),
              amount: t.amount ?? 0,
              paymentAmount: t.paymentAmount ?? 0,
            })),
          });
        }
      }

      if (dto.achievements !== undefined) {
        await tx.commissionPlanAchievement.deleteMany({ where: { planId: id } });
        if (dto.achievements.length > 0) {
          await tx.commissionPlanAchievement.createMany({
            data: dto.achievements.map((a) => ({
              planId: id,
              achievementType: a.achievementType,
              rate: a.rate ?? 100,
              productId: a.productId ?? null,
              productCategoryId: a.productCategoryId ?? null,
            })),
          });
        }
      }

      if (dto.users !== undefined) {
        await tx.commissionPlanUser.deleteMany({ where: { planId: id } });
        const deduped = new Map<string, CommissionPlanUserDto>();
        for (const u of dto.users) deduped.set(u.userId, u);
        if (deduped.size > 0) {
          await tx.commissionPlanUser.createMany({
            data: Array.from(deduped.values()).map((u) => ({
              planId: id,
              userId: u.userId,
              dateFrom: u.dateFrom ? new Date(u.dateFrom) : null,
              dateTo: u.dateTo ? new Date(u.dateTo) : null,
            })),
          });
        }
      }
    });

    return this.getPlan(actor, id);
  }

  async transitionPlanState(actor: SalesActor, id: string, state: CommissionPlanState): Promise<CommissionPlanDto> {
    await this.getPlan(actor, id);
    await this.prisma.commissionPlan.update({ where: { id }, data: { state } });
    return this.getPlan(actor, id);
  }

  async regenerateTargets(actor: SalesActor, id: string): Promise<CommissionPlanDto> {
    const plan = await this.getPlan(actor, id);
    const targets = buildGeneratedTargets(new Date(plan.dateFrom), new Date(plan.dateTo), plan.periodicity);
    return this.updatePlan(actor, id, { targets });
  }

  async deletePlan(actor: SalesActor, id: string) {
    await this.getPlan(actor, id);
    await this.prisma.commissionPlan.delete({ where: { id } });
    return { deleted: true, id };
  }

  // -----------------------------------------------------------
  // ADJUSTMENTS (sale.commission.achievement manual entries)
  // -----------------------------------------------------------

  private toAdjustmentDto(row: any): CommissionAdjustmentDto {
    return {
      id: row.id,
      planId: row.planId,
      planName: row.plan?.name ?? null,
      userId: row.userId,
      userName: row.user?.fullName ?? row.user?.email ?? null,
      companyName: row.company?.name ?? null,
      currencyCode: 'IDR',
      date: row.date.toISOString(),
      achieved: Number(row.achieved ?? 0),
      note: row.note ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async listAdjustments(actor: SalesActor, planId?: string): Promise<CommissionAdjustmentDto[]> {
    const canManage = this.isCommissionManager(actor);
    const rows = await this.prisma.commissionAdjustment.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        ...(planId ? { planId } : {}),
        ...(!canManage && actor.userId ? { userId: actor.userId } : {}),
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      include: {
        plan: { select: { name: true } },
        user: { select: { fullName: true, email: true } },
        company: { select: { name: true } },
      },
    });
    return rows.map((r) => this.toAdjustmentDto(r));
  }

  async createAdjustment(actor: SalesActor, dto: CreateCommissionAdjustmentInput): Promise<CommissionAdjustmentDto> {
    const [plan, user] = await Promise.all([
      this.prisma.commissionPlan.findFirst({
        where: { id: dto.planId, tenantId: actor.tenantId, companyId: actor.companyId },
        select: { id: true },
      }),
      this.prisma.user.findFirst({
        where: { id: dto.userId, tenantId: actor.tenantId },
        select: { id: true },
      }),
    ]);
    if (!plan) throw new BadRequestException('Commission plan not found');
    if (!user) throw new BadRequestException('Selected salesperson does not belong to your tenant');

    const created = await this.prisma.commissionAdjustment.create({
      data: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        planId: dto.planId,
        userId: dto.userId,
        date: dto.date ? new Date(dto.date) : new Date(),
        achieved: dto.achieved,
        note: dto.note?.trim() || null,
      },
      include: {
        plan: { select: { name: true } },
        user: { select: { fullName: true, email: true } },
        company: { select: { name: true } },
      },
    });
    return this.toAdjustmentDto(created);
  }

  async updateAdjustment(
    actor: SalesActor,
    id: string,
    dto: UpdateCommissionAdjustmentInput,
  ): Promise<CommissionAdjustmentDto> {
    const existing = await this.prisma.commissionAdjustment.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!existing) throw new NotFoundException('Commission adjustment not found');

    if (dto.planId !== undefined) {
      const plan = await this.prisma.commissionPlan.findFirst({
        where: { id: dto.planId, tenantId: actor.tenantId, companyId: actor.companyId },
        select: { id: true },
      });
      if (!plan) throw new BadRequestException('Commission plan not found');
    }
    if (dto.userId !== undefined) {
      const user = await this.prisma.user.findFirst({
        where: { id: dto.userId, tenantId: actor.tenantId },
        select: { id: true },
      });
      if (!user) throw new BadRequestException('Selected salesperson does not belong to your tenant');
    }

    const updated = await this.prisma.commissionAdjustment.update({
      where: { id },
      data: {
        ...(dto.planId !== undefined ? { planId: dto.planId } : {}),
        ...(dto.userId !== undefined ? { userId: dto.userId } : {}),
        ...(dto.date !== undefined ? { date: new Date(dto.date) } : {}),
        ...(dto.achieved !== undefined ? { achieved: dto.achieved } : {}),
        ...(dto.note !== undefined ? { note: dto.note?.trim() || null } : {}),
      },
      include: {
        plan: { select: { name: true } },
        user: { select: { fullName: true, email: true } },
        company: { select: { name: true } },
      },
    });
    return this.toAdjustmentDto(updated);
  }

  async deleteAdjustment(actor: SalesActor, id: string) {
    const existing = await this.prisma.commissionAdjustment.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!existing) throw new NotFoundException('Commission adjustment not found');
    await this.prisma.commissionAdjustment.delete({ where: { id } });
    return { deleted: true, id };
  }

  // -----------------------------------------------------------
  // ACHIEVEMENTS & COMMISSION REPORT COMPUTATION
  // -----------------------------------------------------------

  private async resolveTeamMembersMap(tenantId: string, plans: any[]) {
    const teamIds = Array.from(
      new Set(
        plans
          .filter((p) => (!p.users || p.users.length === 0) && p.userType === 'TEAM' && p.teamId)
          .map((p) => p.teamId as string),
      ),
    );
    const map = new Map<string, Array<{ userId: string; userName: string }>>();
    if (teamIds.length === 0) return map;

    const members = await this.prisma.salesTeamMember.findMany({
      where: { teamId: { in: teamIds }, tenantId },
      include: { user: { select: { id: true, fullName: true, email: true } } },
    });
    for (const m of members) {
      const arr = map.get(m.teamId) ?? [];
      arr.push({
        userId: m.userId,
        userName: m.user?.fullName || m.user?.email || 'Salesperson',
      });
      map.set(m.teamId, arr);
    }
    return map;
  }

  private resolvePlanParticipantsFromMap(
    plan: any,
    teamMembersMap: Map<string, Array<{ userId: string; userName: string }>>,
  ): Array<{ userId: string; userName: string; teamId: string | null; teamName: string | null; dateFrom: Date | null; dateTo: Date | null }> {
    if (plan.users && plan.users.length > 0) {
      return plan.users.map((u: any) => ({
        userId: u.userId,
        userName: u.user?.fullName || u.user?.email || 'Salesperson',
        teamId: plan.teamId ?? null,
        teamName: plan.team?.name ?? null,
        dateFrom: u.dateFrom ? new Date(u.dateFrom) : null,
        dateTo: u.dateTo ? new Date(u.dateTo) : null,
      }));
    }

    if (plan.userType === 'TEAM' && plan.teamId) {
      const members = teamMembersMap.get(plan.teamId) ?? [];
      return members.map((m) => ({
        userId: m.userId,
        userName: m.userName,
        teamId: plan.teamId,
        teamName: plan.team?.name ?? null,
        dateFrom: null,
        dateTo: null,
      }));
    }

    return [];
  }

  private async gatherRawSources(actor: SalesActor, plans: any[]) {
    if (plans.length === 0) return { orders: [], invoices: [], adjustments: [] };

    const minRaw = new Date(Math.min(...plans.map((p) => p.dateFrom.getTime())));
    const maxRaw = new Date(Math.max(...plans.map((p) => p.dateTo.getTime())));
    // Plan dates are calendar days in Jakarta; date-only invoice dates fall inside the same bounds
    const minDate = startOfLocalDay(minRaw.toISOString().slice(0, 10));
    const maxDate = endOfLocalDay(maxRaw.toISOString().slice(0, 10));

    const [orders, invoices, adjustments] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          status: 'CONFIRMED',
          currencyCode: 'IDR', // no exchange rates yet: other currencies would be added up as Rupiah
          OR: [
            { confirmedAt: { gte: minDate, lte: maxDate } },
            { confirmedAt: null, quotationDate: { gte: minDate, lte: maxDate } },
          ],
        },
        select: {
          id: true,
          documentNumber: true,
          confirmedAt: true,
          quotationDate: true,
          salespersonId: true,
          createdById: true,
          teamId: true,
          currencyCode: true,
          customerNameSnapshot: true,
          salesperson: { select: { id: true, fullName: true, email: true } },
          team: { select: { name: true } },
          lines: {
            // Promotion lines are negative: they lower what was sold
            where: { lineType: { in: ['PRODUCT', 'REWARD'] }, isOptional: false },
            select: {
              id: true,
              lineType: true,
              productId: true,
              quantity: true,
              subtotal: true,
              totalAmount: true,
              taxAmount: true,
              taxPriceIncluded: true,
              product: { select: { categoryId: true } },
            },
          },
        },
      }),
      this.prisma.invoice.findMany({
        where: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          status: 'POSTED',
          currencyCode: 'IDR',
          documentType: { in: ['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE'] },
          invoiceDate: { gte: minDate, lte: maxDate },
        },
        select: {
          id: true,
          documentNumber: true,
          documentType: true,
          invoiceDate: true,
          createdById: true,
          currencyCode: true,
          partnerNameSnapshot: true,
          salesOrder: {
            select: {
              salespersonId: true,
              teamId: true,
              salesperson: { select: { id: true, fullName: true, email: true } },
              team: { select: { name: true } },
            },
          },
          createdBy: { select: { id: true, fullName: true, email: true } },
          lines: {
            where: { lineKind: 'PRODUCT' },
            select: {
              id: true,
              productId: true,
              quantity: true,
              subtotal: true,
              totalAmount: true,
              taxAmount: true,
              taxPriceIncluded: true,
              product: { select: { categoryId: true } },
            },
          },
        },
      }),
      this.prisma.commissionAdjustment.findMany({
        where: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          planId: { in: plans.map((p) => p.id) },
        },
        include: { user: { select: { fullName: true, email: true } } },
      }),
    ]);

    return { orders, invoices, adjustments };
  }

  private isWithinUserRange(date: Date, from: Date, to: Date, userFrom: Date | null, userTo: Date | null): boolean {
    const t = date.getTime();
    const start = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())).getTime();
    const end = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate(), 23, 59, 59, 999)).getTime();
    if (t < start || t > end) return false;
    if (userFrom && t < userFrom.getTime()) return false;
    if (userTo) {
      const uEnd = new Date(Date.UTC(userTo.getUTCFullYear(), userTo.getUTCMonth(), userTo.getUTCDate(), 23, 59, 59, 999)).getTime();
      if (t > uEnd) return false;
    }
    return true;
  }

  private matchingRuleValue(rule: any, line: any, sign = 1): number | null {
    if (rule.productId && line.productId !== rule.productId) return null;
    if (rule.productCategoryId && line.product?.categoryId !== rule.productCategoryId) return null;
    const isQty = rule.achievementType === 'QTY_INVOICED' || rule.achievementType === 'QTY_SOLD';
    if (isQty) {
      if (line.lineType === 'REWARD') return null; // a discount is not an item sold
      return Number(line.quantity ?? 0) * sign;
    }
    const total = Number(line.totalAmount ?? line.subtotal ?? 0);
    const untaxed = line.taxPriceIncluded ? total - Number(line.taxAmount ?? 0) : total;
    return untaxed * sign;
  }

  async listAchievements(
    actor: SalesActor,
    options?: { myOnly?: boolean; planId?: string },
  ): Promise<CommissionAchievementRowDto[]> {
    const plans = await this.prisma.commissionPlan.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        isActive: true,
        state: { in: ['APPROVED', 'DONE'] },
        ...(options?.planId ? { id: options.planId } : {}),
      },
      include: this.planInclude(),
    });
    if (plans.length === 0) return [];

    const [{ orders, invoices, adjustments }, teamMembersMap] = await Promise.all([
      this.gatherRawSources(actor, plans),
      this.resolveTeamMembersMap(actor.tenantId, plans),
    ]);
    const findPeriod = (plan: any, d: Date) => {
      const t = d.getTime();
      return (plan.targets ?? []).find((trg: any) => {
        const s = new Date(Date.UTC(trg.dateFrom.getUTCFullYear(), trg.dateFrom.getUTCMonth(), trg.dateFrom.getUTCDate())).getTime();
        const e = new Date(Date.UTC(trg.dateTo.getUTCFullYear(), trg.dateTo.getUTCMonth(), trg.dateTo.getUTCDate(), 23, 59, 59, 999)).getTime();
        return t >= s && t <= e;
      });
    };

    const rows: CommissionAchievementRowDto[] = [];

    for (const plan of plans) {
      const participants = this.resolvePlanParticipantsFromMap(plan, teamMembersMap);
      const participantMap = new Map(participants.map((p) => [p.userId, p]));
      const commissionTargetAmount = Number(plan.commissionAmount ?? 0);

      const enrichPeriod = (d: Date, achieved: number) => {
        const period = findPeriod(plan, d);
        const targetAmount = Number(period?.amount ?? 0);
        const commTarget = Number(period?.paymentAmount ?? 0) || commissionTargetAmount;
        return {
          targetName: period?.name ?? null,
          targetAmount,
          commissionTargetAmount: commTarget,
          achievedRate: targetAmount > 0 ? Math.round(((achieved / targetAmount) * 100) * 100) / 100 : 0,
          commissionRate: commTarget > 0 ? Math.round(((achieved / commTarget) * 100) * 100) / 100 : 0,
        };
      };

      for (const rule of plan.achievements) {
        const isSoldRule = rule.achievementType === 'AMOUNT_SOLD' || rule.achievementType === 'QTY_SOLD';

        if (isSoldRule) {
          for (const order of orders) {
            const uid = order.salespersonId || order.createdById;
            if (!uid) continue;
            const part = participantMap.get(uid);
            if (!part) continue;
            if (options?.myOnly && uid !== actor.userId) continue;

            const orderDate = jakartaDay(order.confirmedAt ?? order.quotationDate);
            if (!this.isWithinUserRange(orderDate, plan.dateFrom, plan.dateTo, part.dateFrom, part.dateTo)) continue;

            for (const line of order.lines) {
              const amount = this.matchingRuleValue(rule, line, 1);
              if (amount === null || amount === 0) continue;
              const rate = Number(rule.rate ?? 0);
              const achieved = Math.round(((amount * rate) / 100) * 100) / 100;
              rows.push({
                id: `${plan.id}-${rule.id}-${line.id}`,
                planId: plan.id,
                planName: plan.name,
                userId: uid,
                userName: part.userName,
                teamId: order.teamId ?? part.teamId,
                teamName: order.team?.name ?? part.teamName,
                ...enrichPeriod(orderDate, achieved),
                customerName: order.customerNameSnapshot ?? null,
                date: orderDate.toISOString(),
                sourceType: 'SALES_ORDER',
                documentId: order.id,
                documentNumber: order.documentNumber,
                achievementType: rule.achievementType,
                rate,
                amount,
                achieved,
                currencyCode: order.currencyCode,
                note: null,
              });
            }
          }
        } else {
          for (const inv of invoices) {
            const uid = inv.salesOrder?.salespersonId || inv.createdById;
            if (!uid) continue;
            const part = participantMap.get(uid);
            if (!part) continue;
            if (options?.myOnly && uid !== actor.userId) continue;
            if (!this.isWithinUserRange(inv.invoiceDate, plan.dateFrom, plan.dateTo, part.dateFrom, part.dateTo)) continue;

            const sign = inv.documentType === 'CUSTOMER_CREDIT_NOTE' ? -1 : 1;
            for (const line of inv.lines) {
              const amount = this.matchingRuleValue(rule, line, sign);
              if (amount === null || amount === 0) continue;
              const rate = Number(rule.rate ?? 0);
              const achieved = Math.round(((amount * rate) / 100) * 100) / 100;
              rows.push({
                id: `${plan.id}-${rule.id}-${line.id}`,
                planId: plan.id,
                planName: plan.name,
                userId: uid,
                userName: part.userName,
                teamId: inv.salesOrder?.teamId ?? part.teamId,
                teamName: inv.salesOrder?.team?.name ?? part.teamName,
                ...enrichPeriod(inv.invoiceDate, achieved),
                customerName: inv.partnerNameSnapshot ?? null,
                date: inv.invoiceDate.toISOString(),
                sourceType: 'INVOICE',
                documentId: inv.id,
                documentNumber: inv.documentNumber ?? '(Draft)',
                achievementType: rule.achievementType,
                rate,
                amount,
                achieved,
                currencyCode: inv.currencyCode,
                note: null,
              });
            }
          }
        }
      }

      for (const adj of adjustments.filter((a) => a.planId === plan.id)) {
        if (options?.myOnly && adj.userId !== actor.userId) continue;
        const part = participantMap.get(adj.userId);
        const achieved = Number(adj.achieved ?? 0);
        rows.push({
          id: adj.id,
          planId: plan.id,
          planName: plan.name,
          userId: adj.userId,
          userName: part?.userName || adj.user?.fullName || adj.user?.email || 'Salesperson',
          teamId: part?.teamId ?? plan.teamId ?? null,
          teamName: part?.teamName ?? plan.team?.name ?? null,
          ...enrichPeriod(adj.date, achieved),
          customerName: null,
          date: adj.date.toISOString(),
          sourceType: 'ADJUSTMENT',
          documentId: adj.id,
          documentNumber: adj.note || 'Manual Adjustment',
          achievementType: 'ADJUSTMENT',
          rate: 100,
          amount: achieved,
          achieved,
          currencyCode: 'IDR',
          note: adj.note ?? null,
        });
      }
    }

    rows.sort((a, b) => b.date.localeCompare(a.date));
    return rows;
  }

  async getReport(
    actor: SalesActor,
    options?: { myOnly?: boolean; planId?: string },
  ): Promise<CommissionReportRowDto[]> {
    const plans = await this.prisma.commissionPlan.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        isActive: true,
        state: { in: ['APPROVED', 'DONE'] },
        ...(options?.planId ? { id: options.planId } : {}),
      },
      orderBy: [{ dateFrom: 'desc' }, { name: 'asc' }],
      include: this.planInclude(),
    });
    if (plans.length === 0) return [];

    const [{ orders, invoices, adjustments }, teamMembersMap] = await Promise.all([
      this.gatherRawSources(actor, plans),
      this.resolveTeamMembersMap(actor.tenantId, plans),
    ]);
    const reportRows: CommissionReportRowDto[] = [];

    for (const plan of plans) {
      const participants = this.resolvePlanParticipantsFromMap(plan, teamMembersMap);
      const levels: CommissionPlanLevelDto[] = plan.levels.map((l: any) => ({
        id: l.id,
        sequence: l.sequence,
        targetRate: Number(l.targetRate ?? 0),
        amount: Number(l.amount ?? 0),
        amountRate: Number(l.amountRate ?? 0),
      }));

      for (const target of plan.targets) {
        const targetAmount = Number(target.amount ?? 0);

        for (const part of participants) {
          if (options?.myOnly && part.userId !== actor.userId) continue;

          let achieved = 0;

          for (const rule of plan.achievements) {
            const isSoldRule = rule.achievementType === 'AMOUNT_SOLD' || rule.achievementType === 'QTY_SOLD';
            const rate = Number(rule.rate ?? 0);

            if (isSoldRule) {
              for (const order of orders) {
                const uid = order.salespersonId || order.createdById;
                if (uid !== part.userId) continue;
                const orderDate = jakartaDay(order.confirmedAt ?? order.quotationDate);
                if (!this.isWithinUserRange(orderDate, target.dateFrom, target.dateTo, part.dateFrom, part.dateTo)) continue;
                for (const line of order.lines) {
                  const val = this.matchingRuleValue(rule, line, 1);
                  if (val !== null) achieved += (val * rate) / 100;
                }
              }
            } else {
              for (const inv of invoices) {
                const uid = inv.salesOrder?.salespersonId || inv.createdById;
                if (uid !== part.userId) continue;
                if (!this.isWithinUserRange(inv.invoiceDate, target.dateFrom, target.dateTo, part.dateFrom, part.dateTo)) continue;
                const sign = inv.documentType === 'CUSTOMER_CREDIT_NOTE' ? -1 : 1;
                for (const line of inv.lines) {
                  const val = this.matchingRuleValue(rule, line, sign);
                  if (val !== null) achieved += (val * rate) / 100;
                }
              }
            }
          }

          for (const adj of adjustments) {
            if (adj.planId !== plan.id || adj.userId !== part.userId) continue;
            if (!this.isWithinUserRange(adj.date, target.dateFrom, target.dateTo, part.dateFrom, part.dateTo)) continue;
            achieved += Number(adj.achieved ?? 0);
          }

          achieved = Math.round(achieved * 100) / 100;
          const achievedRate =
            targetAmount > 0 ? Math.round(((achieved / targetAmount) * 100) * 100) / 100 : 0;

          const commission =
            plan.planType === 'ACHIEVE'
              ? achieved
              : interpolateTargetCommission(achievedRate, Number(plan.commissionAmount ?? 0), levels);

          reportRows.push({
            id: `${plan.id}-${target.id}-${part.userId}`,
            planId: plan.id,
            planName: plan.name,
            planType: plan.planType,
            targetId: target.id,
            targetName: target.name,
            dateFrom: target.dateFrom.toISOString(),
            dateTo: target.dateTo.toISOString(),
            paymentDate: target.paymentDate.toISOString(),
            userId: part.userId,
            userName: part.userName,
            teamId: part.teamId,
            teamName: part.teamName,
            targetAmount,
            achieved,
            achievedRate,
            commission: Math.round(commission * 100) / 100,
            settledAmount: Number(target.paymentAmount ?? 0),
            currencyCode: 'IDR',
          });
        }
      }
    }

    return reportRows;
  }
}
