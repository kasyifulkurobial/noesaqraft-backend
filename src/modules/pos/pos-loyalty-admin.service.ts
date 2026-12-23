import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PosLoyaltyProgramDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { assertPromoCodeFree, normalizePromoCode } from '../../common/loyalty-promo-code';
import { salesUsesByProgram } from '../../common/loyalty-usage';
import { programDateIso, programDateOf } from '../../common/loyalty-program-days';
import { PosActor } from './pos-access';
import { PosConfigService } from './pos-config.service';
import { LoyaltyProgramDto } from './dto/pos.dto';

type Row = Prisma.LoyaltyProgramGetPayload<object>;

const toDto = (p: Row): PosLoyaltyProgramDto => ({
  id: p.id,
  name: p.name,
  programType: p.programType as PosLoyaltyProgramDto['programType'],
  rewardType: p.rewardType as PosLoyaltyProgramDto['rewardType'],
  rewardValue: Number(p.rewardValue),
  minPurchase: Number(p.minPurchase),
  promoCode: p.promoCode,
  usageLimit: p.usageLimit,
  perCustomerLimit: p.perCustomerLimit,
  spendPerPoint: Number(p.spendPerPoint),
  pointValue: Number(p.pointValue),
  isActive: p.isActive,
  startDate: programDateIso(p.startDate),
  endDate: programDateIso(p.endDate),
});

/** Configuration > Loyalty: create and change promotions, voucher codes and the loyalty card. */
@Injectable()
export class PosLoyaltyAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: PosConfigService,
  ) {}

  async list(actor: PosActor): Promise<Array<PosLoyaltyProgramDto & { uses: number }>> {
    const rows = await this.prisma.loyaltyProgram.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId }, orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }] });
    const counts = await this.prisma.posOrder.groupBy({ by: ['loyaltyProgramId'], where: { tenantId: actor.tenantId, companyId: actor.companyId, loyaltyProgramId: { not: null }, status: { not: 'CANCELLED' } }, _count: { _all: true } });
    const salesUses = await salesUsesByProgram(this.prisma, actor.tenantId, actor.companyId);
    const uses = new Map(counts.map((c) => [c.loyaltyProgramId, c._count._all]));
    return rows.map((r) => ({ ...toDto(r), uses: (uses.get(r.id) ?? 0) + (salesUses.get(r.id) ?? 0) }));
  }

  async get(actor: PosActor, id: string): Promise<PosLoyaltyProgramDto> {
    const row = await this.prisma.loyaltyProgram.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!row) throw new NotFoundException('Loyalty program not found');
    return toDto(row);
  }

  async save(actor: PosActor, id: string | null, dto: LoyaltyProgramDto): Promise<PosLoyaltyProgramDto> {
    const code = normalizePromoCode(dto.promoCode, dto.programType);
    if (dto.rewardType === 'PERCENT' && dto.rewardValue > 100) throw new BadRequestException('A percentage reward cannot be more than 100');
    const start = programDateOf(dto.startDate);
    const end = programDateOf(dto.endDate);
    if (start && end && end < start) throw new BadRequestException('The end date is before the start date');
    if (id) await this.get(actor, id);
    if (code) await assertPromoCodeFree(this.prisma, actor.tenantId, actor.companyId, code, id ?? undefined);
    const data = {
      name: dto.name.trim(),
      programType: dto.programType,
      rewardType: dto.rewardType,
      rewardValue: dto.rewardValue,
      minPurchase: dto.minPurchase,
      promoCode: code,
      usageLimit: dto.usageLimit ?? null,
      perCustomerLimit: dto.perCustomerLimit ?? null,
      ...(dto.spendPerPoint ? { spendPerPoint: dto.spendPerPoint } : {}),
      ...(dto.pointValue ? { pointValue: dto.pointValue } : {}),
      startDate: start,
      endDate: end,
      isActive: dto.isActive,
    };
    const row = id
      ? await this.prisma.$transaction(async (tx) => {
          const updated = await tx.loyaltyProgram.update({ where: { id }, data, include: { rules: { orderBy: { sequence: 'asc' } }, rewards: { orderBy: { sequence: 'asc' } } } });
          // Sales reads the rule and reward rows, not these header fields: carry them over, keeping the other conditions
          const rule = updated.rules[0];
          if (rule) await tx.loyaltyRule.update({ where: { id: rule.id }, data: { minimumAmount: updated.minPurchase, code: updated.promoCode } });
          const reward = updated.rewards[0];
          // A free product or free shipping reward is set up in Sales and has no header equivalent: left as it is
          if (reward && (reward.rewardType === 'discount' || reward.rewardType === 'points')) {
            const points = updated.rewardType === 'POINTS';
            await tx.loyaltyReward.update({
              where: { id: reward.id },
              data: { rewardType: points ? 'points' : 'discount', discount: updated.rewardValue, ...(points ? {} : { discountMode: updated.rewardType === 'FIXED' ? 'per_order' : 'percent' }) },
            });
          }
          return updated;
        })
      : await this.prisma.loyaltyProgram.create({ data: { ...data, tenantId: actor.tenantId, companyId: actor.companyId } });
    await this.config.log(actor, id ? 'pos.loyalty.updated' : 'pos.loyalty.created', row.id, { name: row.name, type: row.programType, active: row.isActive }, 'LoyaltyProgram');
    return toDto(row);
  }
}
