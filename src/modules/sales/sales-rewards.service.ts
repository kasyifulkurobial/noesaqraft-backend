import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { LoyaltyProgram } from '@prisma/client';
import type { SalesOrderDetailDto, SalesPromotionDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { isModuleInstalled } from '../../core/modules/module-active.guard';
import { jakartaDay } from '../../common/date-range';
import { normalizePromoCode } from '../../common/loyalty-promo-code';
import { programDayProblem } from '../../common/loyalty-program-days';
import { countProgramUses, lockProgramUsage } from '../../common/loyalty-usage';
import { lineUntaxed, snapshotOfLine, taxRuleOfLine, taxedLineAmounts } from '../../core/taxes/tax-amounts';
import { SalesRepository } from './sales.repository';
import { ComputedOrderLine, orderTotalsOf } from './sales-totals';

type Db = Prisma.TransactionClient | PrismaService;

export const REWARD_NAME_PREFIX = 'Discount - ';

const ZERO = new Prisma.Decimal(0);
const ONE = new Prisma.Decimal(1);
const money = (v: Prisma.Decimal) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
const idr = (v: Prisma.Decimal.Value) => `Rp ${Number(v).toLocaleString('id-ID')}`;

/** The lines a reward is worked out on: products of the order that are sold (not optional), with the tax they carry */
export interface RewardBasisLine {
  sequence?: number;
  lineType?: string | null;
  isOptional?: boolean | null;
  productId?: string | null;
  quantity?: Prisma.Decimal | number | null;
  unitPrice?: Prisma.Decimal | number | null;
  taxCodeId: string | null;
  taxNameSnapshot: string | null;
  taxRate: Prisma.Decimal;
  taxDppNumerator: number;
  taxDppDenominator: number;
  taxPriceIncluded: boolean;
  totalAmount: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
}

interface OrderFacts {
  tenantId: string;
  companyId: string;
  orderId?: string;
  customerId?: string;
  priceListId?: string | null;
  /** Jakarta day of the quotation date, YYYY-MM-DD */
  day: string;
  isSubscription: boolean;
}

interface Actor {
  tenantId: string;
  companyId: string;
  userId: string;
}

const isSold = (l: RewardBasisLine) => l.lineType === 'PRODUCT' && !l.isOptional;
const untaxedOf = (lines: RewardBasisLine[]) => lines.filter(isSold).reduce((acc, l) => acc.add(lineUntaxed(l)), ZERO);

/** The untaxed price of one unit of a line; a line of less than one unit counts as one */
const unitNet = (l: RewardBasisLine) => lineUntaxed(l).div(Prisma.Decimal.max(new Prisma.Decimal(l.quantity ?? 1), ONE));

export function rewardTextOf(program: Pick<LoyaltyProgram, 'rewardType' | 'rewardValue'>): string {
  return program.rewardType === 'PERCENT' ? `${Number(program.rewardValue)}% off` : `${idr(program.rewardValue)} off`;
}

export type ProgramWithRulesAndRewards = LoyaltyProgram & {
  rules?: Array<{
    code?: string | null;
    minimumQty?: number;
    minimumAmount?: Prisma.Decimal | number;
    minimumAmountTaxMode?: string;
    productIds?: string[];
    categoryIds?: string[];
    productTagId?: string | null;
  }>;
  rewards?: Array<{
    rewardType: string;
    discount: Prisma.Decimal | number;
    discountMode: string;
    discountApplicability: string;
    discountMaxAmount: Prisma.Decimal | number;
    discountProductIds?: string[];
    discountProductCategoryIds?: string[];
    rewardProductId?: string | null;
    rewardProductQty?: number;
    description?: string | null;
  }>;
};

/**
 * The reward lines of one program (Odoo's discount line of a loyalty reward). Supports legacy header programs as well as
 * child LoyaltyReward rules (`discount` on `'order'|'cheapest'|'specific'`, `discountMaxAmount`, `free_shipping`, and `product`).
 */
export function rewardLinesOf(
  program: Pick<LoyaltyProgram, 'id' | 'name' | 'rewardType' | 'rewardValue'> & {
    rewards?: ProgramWithRulesAndRewards['rewards'];
  },
  lines: RewardBasisLine[],
  alreadyGiven: Prisma.Decimal,
  lastSequence: number,
  options?: { productCategoryById?: Map<string, string | null>; deliveryProductIds?: Set<string> },
): { lines: ComputedOrderLine[]; untaxed: Prisma.Decimal } | null {
  const soldLines = lines.filter(isSold);
  const allBase = untaxedOf(soldLines);
  if (!allBase.gt(0)) return null;

  const rw = program.rewards?.[0];
  let targetLines = soldLines;
  let wanted = ZERO;

  if (!rw) {
    wanted =
      program.rewardType === 'PERCENT'
        ? allBase.mul(program.rewardValue).div(100)
        : Prisma.Decimal.min(program.rewardValue, allBase);
  } else if (rw.rewardType === 'points') {
    return null;
  } else if (rw.rewardType === 'free_shipping') {
    // No carrier means no delivery line, so nothing to discount
    targetLines = soldLines.filter((l) => l.productId && options?.deliveryProductIds?.has(l.productId));
    if (targetLines.length === 0) return null;
    const shipBase = untaxedOf(targetLines);
    const cap = new Prisma.Decimal(rw.discountMaxAmount ?? 0);
    wanted = cap.gt(0) ? Prisma.Decimal.min(shipBase, cap) : shipBase;
  } else if (rw.rewardType === 'product') {
    if (!rw.rewardProductId) return null;
    targetLines = soldLines.filter((l) => l.productId === rw.rewardProductId);
    if (targetLines.length === 0) return null;
    const qtyReward = new Prisma.Decimal(rw.rewardProductQty ?? 1);
    wanted = Prisma.Decimal.min(untaxedOf(targetLines), money(unitNet(targetLines[0]!).mul(qtyReward)));
  } else {
    // rewardType === 'discount'
    if (rw.discountApplicability === 'cheapest') {
      const cheapest = soldLines.filter((l) => lineUntaxed(l).gt(0)).sort((a, b) => unitNet(a).comparedTo(unitNet(b)))[0];
      targetLines = cheapest ? [cheapest] : [];
    } else if (rw.discountApplicability === 'specific') {
      const allowedProducts = new Set(rw.discountProductIds ?? []);
      const allowedCats = new Set(rw.discountProductCategoryIds ?? []);
      if (allowedProducts.size > 0 || allowedCats.size > 0) {
        targetLines = soldLines.filter((l) => {
          if (l.productId && allowedProducts.has(l.productId)) return true;
          const catId = l.productId ? options?.productCategoryById?.get(l.productId) : null;
          return Boolean(catId && allowedCats.has(catId));
        });
      }
    }
    if (targetLines.length === 0) return null;
    // "Cheapest product" is one unit of it, not the whole line (Odoo)
    const targetBase = rw.discountApplicability === 'cheapest' ? money(unitNet(targetLines[0]!)) : untaxedOf(targetLines);
    const val = new Prisma.Decimal(rw.discount ?? 0);
    wanted = rw.discountMode === 'per_order' ? Prisma.Decimal.min(val, targetBase) : targetBase.mul(val).div(100);
    const cap = new Prisma.Decimal(rw.discountMaxAmount ?? 0);
    if (cap.gt(0)) {
      wanted = Prisma.Decimal.min(wanted, cap);
    }
  }

  const targetBase = untaxedOf(targetLines);
  if (!targetBase.gt(0)) return null;
  const groups = new Map<string, { line: RewardBasisLine; untaxed: Prisma.Decimal; gross: Prisma.Decimal }>();
  for (const l of targetLines) {
    const key = l.taxCodeId ?? 'none';
    const g = groups.get(key) ?? { line: l, untaxed: ZERO, gross: ZERO };
    g.untaxed = g.untaxed.add(lineUntaxed(l));
    g.gross = g.gross.add(l.totalAmount);
    groups.set(key, g);
  }
  const reward = Prisma.Decimal.min(money(wanted), Prisma.Decimal.min(targetBase, allBase.sub(alreadyGiven)));
  if (!reward.gt(0)) return null;

  const list = [...groups.values()];
  let left = reward;
  const out: ComputedOrderLine[] = [];
  list.forEach((g, i) => {
    const part = Prisma.Decimal.min(i === list.length - 1 ? left : money(reward.mul(g.untaxed).div(targetBase)), left);
    left = left.sub(part);
    if (!part.gt(0) || !g.untaxed.gt(0)) return;
    // A tax-inclusive price carries its PPN: the discount is stated the same way so the tax of the line comes out of it
    const gross = money(part.mul(g.gross).div(g.untaxed));
    const snapshot = snapshotOfLine(g.line);
    const amounts = taxedLineAmounts(ONE, gross.neg(), ZERO, taxRuleOfLine(snapshot));
    const taxLabel = list.length > 1 && snapshot.taxNameSnapshot ? ` - ${snapshot.taxNameSnapshot}` : '';
    const title = rw?.description?.trim() ? `${REWARD_NAME_PREFIX}${rw.description.trim()}${taxLabel}` : `${REWARD_NAME_PREFIX}${program.name}${taxLabel}`;
    out.push({
      sequence: lastSequence + 10 * (out.length + 1),
      lineType: 'REWARD',
      isOptional: false,
      productId: null,
      productNameSnapshot: title.slice(0, 255),
      productSkuSnapshot: null,
      description: null,
      quantity: ONE,
      uomId: null,
      uomNameSnapshot: null,
      unitPrice: gross.neg(),
      discountPercent: ZERO,
      costPrice: ZERO,
      marginPercent: ZERO,
      analyticDistribution: null,
      loyaltyProgramId: program.id,
      ...snapshot,
      ...amounts,
      margin: lineUntaxed({ ...snapshot, ...amounts }),
    });
  });
  return out.length > 0 ? { lines: out, untaxed: reward } : null;
}

/**
 * Discount & Loyalty programs on Sales orders (Odoo sale_loyalty). A reward is a separate negative order line the server owns: the
 * form never sends it, every save of the lines works it out again, and an order that no longer qualifies loses it. Programs are
 * applied only when someone picks them (a promo code, or a code-less promotion from the list), never automatically.
 */
@Injectable()
export class SalesRewardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly repository: SalesRepository,
  ) {}

  // -------------------------------------------------------------
  // WHAT AN ORDER MAY USE
  // -------------------------------------------------------------

  /** Why the program cannot discount an order (null when it can); `checkUsage` adds the limits, counted from the confirmed sales */
  private async problemOf(
    db: Db,
    program: ProgramWithRulesAndRewards,
    facts: OrderFacts,
    lines: RewardBasisLine[],
    checkUsage: boolean,
  ): Promise<string | null> {
    if (
      (program.programType !== 'PROMOTION' && program.programType !== 'COUPON') ||
      (program.rewardType !== 'PERCENT' && program.rewardType !== 'FIXED') ||
      program.rewards?.[0]?.rewardType === 'points'
    ) {
      return 'This program type can only be used at the Point of Sale';
    }
    if (!program.availableOnSales) return `The program "${program.name}" is not enabled for Sales`;
    if (!program.isActive) return `The program "${program.name}" is not active`;
    if (facts.isSubscription) return 'Promotions cannot be applied to a subscription order';
    if (program.pricelistIds && program.pricelistIds.length > 0 && !program.pricelistIds.includes(facts.priceListId ?? '')) {
      return `The program "${program.name}" is not valid for the selected price list`;
    }
    const dayProblem = programDayProblem(program, facts.day);
    if (dayProblem?.reason === 'upcoming') return `The program "${program.name}" starts on ${dayProblem.on}`;
    if (dayProblem?.reason === 'expired') return `The program "${program.name}" expired on ${dayProblem.on}`;

    const primaryRule = program.rules?.[0];
    const soldLines = await this.linesCountedBy(db, primaryRule, facts.tenantId, lines.filter(isSold));
    if (soldLines.length === 0) return `No product on this order qualifies for "${program.name}"`;
    const untaxedBase = untaxedOf(soldLines);
    const taxedBase = soldLines.reduce((acc, l) => acc.add(l.taxPriceIncluded ? l.totalAmount : l.totalAmount.add(l.taxAmount)), ZERO);
    if (primaryRule) {
      const ruleMin = new Prisma.Decimal(primaryRule.minimumAmount ?? 0);
      const effectiveBase = primaryRule.minimumAmountTaxMode === 'tax_included' ? taxedBase : untaxedBase;
      if (effectiveBase.lt(ruleMin)) return `Minimum purchase of ${idr(ruleMin)} not reached`;
      const minQty = Number(primaryRule.minimumQty ?? 1);
      const totalQty = soldLines.reduce((acc, l) => acc + Number(l.quantity ?? 0), 0);
      if (minQty > 0 && totalQty < minQty) return `Minimum quantity of ${minQty} item(s) not reached`;
    } else if (untaxedBase.lt(program.minPurchase)) {
      return `Minimum purchase of ${idr(program.minPurchase)} not reached`;
    }
    if (checkUsage) {
      if (program.usageLimit !== null && (await countProgramUses(db, program.id, undefined, facts.orderId)) >= program.usageLimit) {
        return `The program "${program.name}" has reached its usage limit`;
      }
      if (program.perCustomerLimit !== null && facts.customerId && (await countProgramUses(db, program.id, facts.customerId, facts.orderId)) >= program.perCustomerLimit) {
        return `This customer already used "${program.name}" the maximum number of times`;
      }
    }
    return null;
  }

  /** The lines that count towards a rule's minimum: all of them, or only the products, categories and tag the rule names */
  private async linesCountedBy(db: Db, rule: NonNullable<ProgramWithRulesAndRewards['rules']>[number] | undefined, tenantId: string, lines: RewardBasisLine[]): Promise<RewardBasisLine[]> {
    const products = rule?.productIds ?? [];
    const categories = rule?.categoryIds ?? [];
    const tag = rule?.productTagId;
    if (!products.length && !categories.length && !tag) return lines;
    const rows = await db.product.findMany({
      where: {
        tenantId,
        id: { in: lines.map((l) => l.productId).filter((v): v is string => Boolean(v)) },
        OR: [
          { id: { in: products } },
          { categoryId: { in: categories } },
          ...(tag ? [{ productTagLinks: { some: { tagId: tag } } }, { template: { productTagLinks: { some: { tagId: tag } } } }] : []),
        ],
      },
      select: { id: true },
    });
    const counted = new Set(rows.map((p) => p.id));
    return lines.filter((l) => l.productId && counted.has(l.productId));
  }

  private async loadRewardOptions(db: Db, facts: { tenantId: string; companyId: string }, lines: RewardBasisLine[]) {
    const prodIds = [...new Set(lines.map((l) => l.productId).filter((v): v is string => Boolean(v)))];
    const [products, carriers] = await Promise.all([
      prodIds.length > 0
        ? db.product.findMany({ where: { id: { in: prodIds }, tenantId: facts.tenantId }, select: { id: true, categoryId: true } })
        : Promise.resolve([]),
      db.deliveryCarrier.findMany({
        where: { tenantId: facts.tenantId, OR: [{ companyId: facts.companyId }, { companyId: null }] },
        select: { productId: true },
      }),
    ]);
    return {
      productCategoryById: new Map(products.map((p) => [p.id, p.categoryId])),
      deliveryProductIds: new Set(carriers.map((c) => c.productId)),
    };
  }

  private factsOf(order: { id: string; tenantId: string; companyId: string; customerId: string; priceListId?: string | null; quotationDate: Date; isSubscription: boolean; subscriptionPlanId: string | null }): OrderFacts {
    return {
      tenantId: order.tenantId,
      companyId: order.companyId,
      orderId: order.id,
      customerId: order.customerId,
      priceListId: order.priceListId ?? null,
      day: jakartaDay(order.quotationDate).toISOString().slice(0, 10),
      isSubscription: Boolean(order.isSubscription || order.subscriptionPlanId),
    };
  }

  /**
   * The reward lines the programs give on the product lines, in the order the programs were applied. A program that no longer
   * qualifies (inactive, expired, below its minimum purchase) is left out: that is how an edited order loses its reward. The usage
   * limits are not looked at here, confirming the order does that.
   */
  async rebuild(db: Db, facts: OrderFacts, programIds: string[], lines: RewardBasisLine[]): Promise<ComputedOrderLine[]> {
    if (programIds.length === 0) return [];
    const programs = await db.loyaltyProgram.findMany({
      where: { id: { in: programIds }, tenantId: facts.tenantId, companyId: facts.companyId },
      include: { rules: { orderBy: { sequence: 'asc' } }, rewards: { orderBy: { sequence: 'asc' } } },
    });
    const byId = new Map(programs.map((p) => [p.id, p]));
    const opts = await this.loadRewardOptions(db, facts, lines);
    let sequence = Math.max(0, ...lines.map((l, i) => l.sequence ?? (i + 1) * 10));
    let given = ZERO;
    const out: ComputedOrderLine[] = [];
    for (const id of programIds) {
      const program = byId.get(id);
      if (!program || (await this.problemOf(db, program, facts, lines, false))) continue;
      const built = rewardLinesOf(program, lines, given, sequence, opts);
      if (!built) continue;
      out.push(...built.lines);
      given = given.add(built.untaxed);
      sequence += 10 * built.lines.length;
    }
    return out;
  }

  /** The programs an order carries a reward of, in the order they were applied */
  async appliedProgramIds(db: Db, orderId: string): Promise<string[]> {
    const rows = await db.salesOrderLine.findMany({ where: { salesOrderId: orderId, lineType: 'REWARD', loyaltyProgramId: { not: null } }, orderBy: { sequence: 'asc' }, select: { loyaltyProgramId: true } });
    return [...new Set(rows.map((r) => r.loyaltyProgramId!))];
  }

  /** Confirming re-checks every reward of the order, usage limits included: a reward is never dropped silently, the order is refused */
  async assertConfirmable(tx: Prisma.TransactionClient, order: { id: string; tenantId: string; companyId: string; customerId: string; priceListId?: string | null; quotationDate: Date; isSubscription: boolean; subscriptionPlanId: string | null }): Promise<void> {
    const programIds = await this.appliedProgramIds(tx, order.id);
    if (programIds.length === 0) return;
    const lines = await tx.salesOrderLine.findMany({ where: { salesOrderId: order.id, lineType: 'PRODUCT', isOptional: false } });
    const facts = this.factsOf(order);
    for (const id of programIds) {
      await lockProgramUsage(tx, id);
      const program = await tx.loyaltyProgram.findUniqueOrThrow({
        where: { id },
        include: { rules: { orderBy: { sequence: 'asc' } }, rewards: { orderBy: { sequence: 'asc' } } },
      });
      const problem = await this.problemOf(tx, program, facts, lines, true);
      if (problem) throw new BadRequestException(`The discount "${program.name}" can no longer be applied: ${problem}. Remove it from the order to confirm.`);
    }
  }

  // -------------------------------------------------------------
  // ENDPOINTS
  // -------------------------------------------------------------

  private async assertSales(tenantId: string): Promise<void> {
    if (!(await isModuleInstalled(this.prisma, tenantId, 'sales'))) {
      throw new ForbiddenException('The Sales module is not installed or is disabled for this company');
    }
  }

  /** The active promotions and vouchers the order qualifies for, plus the ones it already carries; vouchers are only shown once applied (their code is a secret) */
  async eligiblePrograms(actor: Actor, orderId: string): Promise<SalesPromotionDto[]> {
    await this.assertSales(actor.tenantId);
    const order = await this.prisma.salesOrder.findFirst({ where: { id: orderId, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!order) throw new NotFoundException('Sales document not found');
    const lines = await this.prisma.salesOrderLine.findMany({ where: { salesOrderId: orderId } });
    const appliedIds = new Set(lines.map((l) => l.loyaltyProgramId).filter((v): v is string => Boolean(v)));
    const editable = order.status === 'DRAFT' || order.status === 'SENT';
    const programs = await this.prisma.loyaltyProgram.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        OR: [{ id: { in: [...appliedIds] } }, ...(editable ? [{ isActive: true, programType: 'PROMOTION' as const, promoCode: null, rewardType: { in: ['PERCENT', 'FIXED'] as Array<'PERCENT' | 'FIXED'> } }] : [])],
      },
      include: { rules: { orderBy: { sequence: 'asc' } }, rewards: { orderBy: { sequence: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    });
    const facts = this.factsOf(order);
    const result: SalesPromotionDto[] = [];
    for (const p of programs) {
      const applied = appliedIds.has(p.id);
      if (!applied && (await this.problemOf(this.prisma, p, facts, lines, true))) continue;
      result.push({
        programId: p.id,
        name: p.name,
        programType: p.programType as 'PROMOTION' | 'COUPON',
        rewardType: p.rewardType as 'PERCENT' | 'FIXED',
        rewardValue: p.rewardValue.toFixed(2),
        rewardText: p.rewardType === 'PERCENT' || p.rewardType === 'FIXED' ? rewardTextOf(p) : '',
        promoCode: applied ? p.promoCode : null,
        minPurchase: p.minPurchase.toFixed(2),
        applied,
      });
    }
    return result;
  }

  async applyCode(actor: Actor, orderId: string, rawCode: string): Promise<SalesOrderDetailDto> {
    await this.assertSales(actor.tenantId);
    const code = normalizePromoCode(rawCode, 'PROMOTION');
    if (!code) throw new BadRequestException('Enter a promo code');
    const program = await this.prisma.loyaltyProgram.findFirst({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        OR: [
          { promoCode: { equals: code, mode: 'insensitive' } },
          { rules: { some: { code: { equals: code, mode: 'insensitive' } } } },
        ],
      },
    });
    if (!program) throw new BadRequestException(`The promo code ${code} is not valid`);
    return this.apply(actor, orderId, program.id, code);
  }

  async applyProgram(actor: Actor, orderId: string, programId: string): Promise<SalesOrderDetailDto> {
    await this.assertSales(actor.tenantId);
    const program = await this.prisma.loyaltyProgram.findFirst({ where: { id: programId, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!program) throw new NotFoundException('Program not found');
    if (program.promoCode) throw new BadRequestException(`"${program.name}" is applied with its promo code`);
    return this.apply(actor, orderId, program.id, null);
  }

  async removeReward(actor: Actor, orderId: string, lineId: string): Promise<SalesOrderDetailDto> {
    await this.assertSales(actor.tenantId);
    let removedName = '';
    await this.prisma.$transaction(async (tx) => {
      const order = await this.claimEditable(tx, actor, orderId);
      const line = await tx.salesOrderLine.findFirst({ where: { id: lineId, salesOrderId: orderId, lineType: 'REWARD' } });
      if (!line) throw new NotFoundException('Reward line not found on this order');
      removedName = line.productNameSnapshot;
      const programIds = (await this.appliedProgramIds(tx, orderId)).filter((id) => id !== line.loyaltyProgramId);
      await this.replaceRewards(tx, order, programIds);
    });
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'sales.order.reward_removed', entity: 'SalesOrder', entityId: orderId, payload: { line: removedName } });
    return this.detail(actor, orderId);
  }

  /**
   * A copy of an order takes over the rewards of the original by working them out again on its own lines and date, never by copying
   * amounts: a program that cannot discount the copy now (inactive, expired, minimum not reached, used up, subscription) is left out
   * and its name returned.
   */
  async carryOver(actor: Actor, orderId: string, programIds: string[]): Promise<string[]> {
    if (programIds.length === 0) return [];
    const skipped: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      const order = await this.claimEditable(tx, actor, orderId);
      const lines = await tx.salesOrderLine.findMany({ where: { salesOrderId: orderId } });
      const programs = new Map(
        (
          await tx.loyaltyProgram.findMany({
            where: { id: { in: programIds }, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { rules: { orderBy: { sequence: 'asc' } }, rewards: { orderBy: { sequence: 'asc' } } },
          })
        ).map((p) => [p.id, p]),
      );
      const facts = this.factsOf(order);
      const usable: string[] = [];
      for (const id of programIds) {
        const program = programs.get(id);
        if (!program) continue;
        await lockProgramUsage(tx, id);
        if (await this.problemOf(tx, program, facts, lines, true)) skipped.push(program.name);
        else usable.push(id);
      }
      await this.replaceRewards(tx, order, usable);
      const given = new Set(await this.appliedProgramIds(tx, orderId));
      for (const id of usable) if (!given.has(id)) skipped.push(programs.get(id)!.name);
    });
    return skipped;
  }

  private async apply(actor: Actor, orderId: string, programId: string, code: string | null): Promise<SalesOrderDetailDto> {
    let programName = '';
    await this.prisma.$transaction(async (tx) => {
      const order = await this.claimEditable(tx, actor, orderId);
      const program = await tx.loyaltyProgram.findUniqueOrThrow({
        where: { id: programId },
        include: { rules: { orderBy: { sequence: 'asc' } }, rewards: { orderBy: { sequence: 'asc' } } },
      });
      programName = program.name;
      const existing = await this.appliedProgramIds(tx, orderId);
      if (existing.includes(programId)) throw new ConflictException(`"${program.name}" is already applied to this order`);
      await lockProgramUsage(tx, programId);
      const lines = await tx.salesOrderLine.findMany({ where: { salesOrderId: orderId } });
      const problem = await this.problemOf(tx, program, this.factsOf(order), lines, true);
      if (problem) throw new BadRequestException(problem);
      await this.replaceRewards(tx, order, [...existing, programId]);
      if (!(await this.appliedProgramIds(tx, orderId)).includes(programId)) {
        throw new BadRequestException(`"${program.name}" gives no discount on this order`);
      }
    });
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'sales.order.reward_applied', entity: 'SalesOrder', entityId: orderId, payload: { program: programName, ...(code ? { code } : {}) } });
    return this.detail(actor, orderId);
  }

  private async detail(actor: Actor, orderId: string): Promise<SalesOrderDetailDto> {
    const dto = await this.repository.findById(actor.tenantId, actor.companyId, orderId);
    if (!dto) throw new NotFoundException('Sales document not found');
    return dto;
  }

  /** Only a quotation takes rewards; the row is held until the transaction ends, so edits and rewards do not interleave */
  private async claimEditable(tx: Prisma.TransactionClient, actor: Actor, orderId: string) {
    const claimed = await tx.salesOrder.updateMany({
      where: { id: orderId, tenantId: actor.tenantId, companyId: actor.companyId, status: { in: ['DRAFT', 'SENT'] } },
      data: { updatedById: actor.userId },
    });
    if (claimed.count === 0) {
      const exists = await tx.salesOrder.count({ where: { id: orderId, tenantId: actor.tenantId, companyId: actor.companyId } });
      if (!exists) throw new NotFoundException('Sales document not found');
      throw new BadRequestException('Discounts can only be changed on a DRAFT or SENT quotation');
    }
    return tx.salesOrder.findUniqueOrThrow({ where: { id: orderId } });
  }

  /** Replaces the reward lines of the order with the ones `programIds` give now, and the order totals with them */
  private async replaceRewards(tx: Prisma.TransactionClient, order: Prisma.SalesOrderGetPayload<object>, programIds: string[]): Promise<void> {
    await tx.salesOrderLine.deleteMany({ where: { salesOrderId: order.id, lineType: 'REWARD' } });
    const productLines = await tx.salesOrderLine.findMany({ where: { salesOrderId: order.id }, orderBy: { sequence: 'asc' } });
    const rewards = await this.rebuild(tx, this.factsOf(order), programIds, productLines);
    if (rewards.length > 0) {
      await tx.salesOrderLine.createMany({
        data: rewards.map((l) => ({
          tenantId: order.tenantId,
          companyId: order.companyId,
          salesOrderId: order.id,
          sequence: l.sequence!,
          lineType: l.lineType,
          isOptional: false,
          productNameSnapshot: l.productNameSnapshot,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          discountPercent: l.discountPercent,
          costPrice: l.costPrice,
          margin: l.margin,
          marginPercent: l.marginPercent,
          subtotal: l.subtotal,
          discountAmount: l.discountAmount,
          totalAmount: l.totalAmount,
          loyaltyProgramId: l.loyaltyProgramId,
          taxCodeId: l.taxCodeId,
          taxNameSnapshot: l.taxNameSnapshot,
          taxRate: l.taxRate,
          taxDppNumerator: l.taxDppNumerator,
          taxDppDenominator: l.taxDppDenominator,
          taxPriceIncluded: l.taxPriceIncluded,
          taxBase: l.taxBase,
          taxAmount: l.taxAmount,
        })),
      });
    }
    const all = await tx.salesOrderLine.findMany({ where: { salesOrderId: order.id } });
    const totals = orderTotalsOf(all);
    await tx.salesOrder.update({
      where: { id: order.id },
      data: {
        subtotal: totals.docSubtotal,
        discountTotal: totals.docDiscountTotal,
        taxTotal: totals.docTaxTotal,
        totalAmount: totals.docTotalAmount,
        margin: totals.docMargin,
        marginPercent: totals.docMarginPercent,
        version: { increment: 1 },
      },
    });
  }
}
