import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { isModuleInstalled } from '../modules/module-active.guard';
import { assertPromoCodeFree, normalizePromoCode } from '../../common/loyalty-promo-code';
import { programDateIso, programDateOf } from '../../common/loyalty-program-days';
import {
  CreateLoyaltyProgramDto,
  CreateLoyaltyRewardDto,
  CreateLoyaltyRuleDto,
  LoyaltyRewardTypeDto,
  QueryLoyaltyProgramDto,
} from './dto/loyalty-program.dto';

const POS_ONLY_MESSAGE = 'Loyalty cards, eWallets and point rewards are managed in the Point of Sale';
const isPosOnly = (programType: string, rewardType: string) =>
  programType === 'LOYALTY_CARD' || programType === 'EWALLET' || programType === 'GIFT_CARD' || rewardType === 'POINTS';

const PROGRAM_INCLUDE = {
  rules: { orderBy: { sequence: 'asc' as const } },
  rewards: { orderBy: { sequence: 'asc' as const } },
  company: { select: { id: true, name: true, currency: true } },
  _count: { select: { posOrders: true, salesOrderLines: true, cards: true } },
};

type ProgramWithRelations = Prisma.LoyaltyProgramGetPayload<{ include: typeof PROGRAM_INCLUDE }>;

function present(p: ProgramWithRelations) {
  const rules =
    p.rules.length > 0
      ? p.rules.map((r) => ({
          id: r.id,
          sequence: r.sequence,
          code: r.code,
          minimumQty: r.minimumQty,
          minimumAmount: Number(r.minimumAmount),
          minimumAmountTaxMode: r.minimumAmountTaxMode as 'tax_included' | 'tax_excluded',
          productIds: r.productIds,
          categoryIds: r.categoryIds,
          productTagId: r.productTagId,
        }))
      : [
          {
            id: `legacy-rule-${p.id}`,
            sequence: 10,
            code: p.promoCode,
            minimumQty: 1,
            minimumAmount: Number(p.minPurchase),
            minimumAmountTaxMode: 'tax_excluded' as const,
            productIds: [] as string[],
            categoryIds: [] as string[],
            productTagId: null,
          },
        ];

  const defaultMode = p.rewardType === 'FIXED' ? 'per_order' : 'percent';
  const defaultType = p.rewardType === 'POINTS' ? 'points' : 'discount';
  const rewards =
    p.rewards.length > 0
      ? p.rewards.map((rw) => ({
          id: rw.id,
          sequence: rw.sequence,
          rewardType: rw.rewardType as 'discount' | 'product' | 'free_shipping' | 'points',
          discount: Number(rw.discount),
          discountMode: rw.discountMode as 'percent' | 'per_order',
          discountApplicability: rw.discountApplicability as 'order' | 'cheapest' | 'specific',
          discountMaxAmount: Number(rw.discountMaxAmount),
          discountProductIds: rw.discountProductIds,
          discountProductCategoryIds: rw.discountProductCategoryIds,
          discountProductTagId: rw.discountProductTagId,
          rewardProductId: rw.rewardProductId,
          rewardProductQty: rw.rewardProductQty,
          rewardProductTagId: rw.rewardProductTagId,
          description: rw.description,
        }))
      : [
          {
            id: `legacy-reward-${p.id}`,
            sequence: 10,
            rewardType: defaultType as 'discount' | 'product' | 'free_shipping' | 'points',
            discount: Number(p.rewardValue),
            discountMode: defaultMode as 'percent' | 'per_order',
            discountApplicability: 'order' as const,
            discountMaxAmount: 0,
            discountProductIds: [] as string[],
            discountProductCategoryIds: [] as string[],
            discountProductTagId: null,
            rewardProductId: null,
            rewardProductQty: 1,
            rewardProductTagId: null,
            description:
              defaultType === 'points'
                ? `${Number(p.rewardValue)} points`
                : defaultMode === 'percent'
                  ? `${Number(p.rewardValue).toFixed(2)}% discount on your order`
                  : `${Number(p.rewardValue)} discount on your order`,
          },
        ];

  const discountCount =
    p.programType === 'LOYALTY_CARD' || p.programType === 'EWALLET'
      ? p._count.cards
      : p._count.posOrders + p._count.salesOrderLines;

  return {
    id: p.id,
    tenantId: p.tenantId,
    companyId: p.companyId,
    companyName: p.company?.name ?? null,
    name: p.name,
    programType: p.programType,
    rewardType: p.rewardType,
    rewardValue: Number(p.rewardValue),
    minPurchase: Number(p.minPurchase),
    promoCode: p.promoCode,
    usageLimit: p.usageLimit,
    perCustomerLimit: p.perCustomerLimit,
    limitUsage: p.limitUsage || p.usageLimit !== null || p.perCustomerLimit !== null,
    currencyCode: p.currencyCode || p.company?.currency || 'IDR',
    pricelistIds: p.pricelistIds ?? [],
    availableOnSales: p.availableOnSales ?? true,
    availableOnPos: p.availableOnPos ?? true,
    spendPerPoint: Number(p.spendPerPoint),
    pointValue: Number(p.pointValue),
    isActive: p.isActive,
    startDate: programDateIso(p.startDate),
    endDate: programDateIso(p.endDate),
    discountCount,
    rules,
    rewards,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export interface LoyaltyProgramScopeOptions {
  requireSalesModule?: boolean;
  permissions?: string[];
  isSystemAdmin?: boolean;
}

/** Shared Discount & Loyalty programs (`mod_loyalty_programs`), usable independently or via Sales/POS. */
@Injectable()
export class LoyaltyProgramsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async findAll(
    tenantId: string,
    companyId: string,
    query?: QueryLoyaltyProgramDto,
    options?: LoyaltyProgramScopeOptions,
  ) {
    if (options?.requireSalesModule) await this.assertSales(tenantId);
    const where: Prisma.LoyaltyProgramWhereInput = { tenantId, companyId };
    if (query?.isActive !== undefined) {
      where.isActive = query.isActive;
    }
    if (query?.programType) {
      where.programType = query.programType;
    }
    if (query?.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { promoCode: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    const programs = await this.prisma.loyaltyProgram.findMany({
      where,
      include: PROGRAM_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    return programs.map(present);
  }

  async create(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: CreateLoyaltyProgramDto,
    options?: LoyaltyProgramScopeOptions,
  ) {
    if (options?.requireSalesModule) await this.assertSales(tenantId);
    const resolved = this.validated(dto);
    this.assertChannelPermissions(options, dto.availableOnSales ?? true, dto.availableOnPos ?? true);
    await this.assertReferencedEntitiesOwned(tenantId, companyId, dto, resolved);
    if (isPosOnly(dto.programType, resolved.rewardType)) throw new BadRequestException(POS_ONLY_MESSAGE);

    const created = await this.prisma.$transaction(async (tx) => {
      if (resolved.code) {
        // Two creates of the same code at once both pass the check: the lock lets the second one see the first
        await this.lockCodes(tx, companyId);
        await assertPromoCodeFree(tx, tenantId, companyId, resolved.code);
      }
      const prog = await tx.loyaltyProgram.create({
        data: {
          tenantId,
          companyId,
          ...this.fields(dto, resolved),
          isActive: dto.isActive ?? true,
        },
      });
      await this.syncChildren(tx, tenantId, companyId, prog.id, resolved);
      return tx.loyaltyProgram.findUniqueOrThrow({ where: { id: prog.id }, include: PROGRAM_INCLUDE });
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'sales.loyalty_program.created',
      entity: 'LoyaltyProgram',
      entityId: created.id,
      payload: {
        name: resolved.name,
        programType: dto.programType,
        rewardType: resolved.rewardType,
        rewardValue: String(resolved.rewardValue),
        promoCode: resolved.code,
      },
    });
    return present(created);
  }

  async get(
    tenantId: string,
    companyId: string,
    id: string,
    options?: LoyaltyProgramScopeOptions,
  ) {
    if (options?.requireSalesModule) await this.assertSales(tenantId);
    const program = await this.prisma.loyaltyProgram.findFirst({
      where: { id, tenantId, companyId },
      include: PROGRAM_INCLUDE,
    });
    if (!program) throw new NotFoundException('Loyalty program not found');
    return present(program);
  }

  /**
   * Replaces every field of a promotion or voucher. Sales orders keep working: a reward already on a confirmed order is a frozen line,
   * and a draft order re-evaluates the program the next time it changes.
   */
  async update(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: CreateLoyaltyProgramDto,
    options?: LoyaltyProgramScopeOptions,
  ) {
    if (options?.requireSalesModule) await this.assertSales(tenantId);
    const resolved = this.validated(dto);
    await this.assertReferencedEntitiesOwned(tenantId, companyId, dto, resolved);

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockCodes(tx, companyId);
      const current = await tx.loyaltyProgram.findFirst({ where: { id, tenantId, companyId } });
      if (!current) throw new NotFoundException('Loyalty program not found');
      this.assertChannelPermissions(
        options,
        current.availableOnSales || (dto.availableOnSales ?? true),
        current.availableOnPos || (dto.availableOnPos ?? true),
      );
      if (isPosOnly(current.programType, current.rewardType) || isPosOnly(dto.programType, resolved.rewardType)) {
        throw new BadRequestException(POS_ONLY_MESSAGE);
      }
      if (resolved.code) await assertPromoCodeFree(tx, tenantId, companyId, resolved.code, id);
      await tx.loyaltyProgram.update({
        where: { id },
        data: {
          ...this.fields(dto, resolved),
          ...(dto.isActive === undefined ? {} : { isActive: dto.isActive }),
        },
      });
      await this.syncChildren(tx, tenantId, companyId, id, resolved);
      return tx.loyaltyProgram.findUniqueOrThrow({ where: { id }, include: PROGRAM_INCLUDE });
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'sales.loyalty_program.updated',
      entity: 'LoyaltyProgram',
      entityId: id,
      payload: {
        name: resolved.name,
        programType: dto.programType,
        rewardType: resolved.rewardType,
        rewardValue: String(resolved.rewardValue),
        promoCode: resolved.code,
        isActive: updated.isActive,
      },
    });
    return present(updated);
  }

  async delete(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    options?: LoyaltyProgramScopeOptions,
  ) {
    if (options?.requireSalesModule) await this.assertSales(tenantId);
    const program = await this.prisma.loyaltyProgram.findFirst({ where: { id, tenantId, companyId } });
    if (!program) throw new NotFoundException('Loyalty program not found');
    this.assertChannelPermissions(options, program.availableOnSales, program.availableOnPos);
    const [used, onOrders] = await Promise.all([
      this.prisma.posOrder.count({ where: { tenantId, companyId, loyaltyProgramId: id } }),
      this.prisma.salesOrder.count({ where: { tenantId, companyId, lines: { some: { loyaltyProgramId: id } } } }),
    ]);
    if (used + onOrders > 0) {
      const where = [
        used > 0 ? `${used} POS order${used === 1 ? '' : 's'}` : '',
        onOrders > 0 ? `${onOrders} sales document${onOrders === 1 ? '' : 's'}` : '',
      ]
        .filter(Boolean)
        .join(' and ');
      throw new BadRequestException(`This program was used on ${where}. Deactivate it instead of deleting it, to keep their history`);
    }
    await this.prisma.$transaction(async (tx) => {
      // Deleting a program cascades to its cards: customer balances and their history
      const { count } = await tx.loyaltyProgram.deleteMany({ where: { id, tenantId, companyId, cards: { none: {} } } });
      if (!count) throw new BadRequestException('This program has cards. Deactivate it instead of deleting it, to keep balances and history');
      await this.audit.logIn(tx, {
        tenantId,
        companyId,
        userId,
        action: 'sales.loyalty_program.deleted',
        entity: 'LoyaltyProgram',
        entityId: id,
        payload: { name: program.name, programType: program.programType, promoCode: program.promoCode ?? null },
      });
    });
    return { deleted: true };
  }

  private assertChannelPermissions(
    options: LoyaltyProgramScopeOptions | undefined,
    touchesSales: boolean,
    touchesPos: boolean,
  ) {
    if (!options?.permissions || options.isSystemAdmin) return;
    const perms = new Set(options.permissions);
    if (touchesPos && !perms.has('pos.config.manage')) {
      throw new ForbiddenException('Managing Point of Sale promotions requires the pos.config.manage permission');
    }
    if (touchesSales && !perms.has('sales.manage')) {
      throw new ForbiddenException('Managing Sales promotions requires the sales.manage permission');
    }
  }

  private async assertReferencedEntitiesOwned(
    tenantId: string,
    companyId: string,
    dto: CreateLoyaltyProgramDto,
    resolved: ReturnType<LoyaltyProgramsService['validated']>,
  ) {
    const pricelistIds = Array.from(new Set((dto.pricelistIds ?? []).filter(Boolean)));
    const productIds = new Set<string>();
    const categoryIds = new Set<string>();
    const tagIds = new Set<string>();

    for (const r of resolved.rules) {
      r.productIds.forEach((id) => id && productIds.add(id));
      r.categoryIds.forEach((id) => id && categoryIds.add(id));
      if (r.productTagId) tagIds.add(r.productTagId);
    }
    for (const rw of resolved.rewards) {
      rw.discountProductIds.forEach((id) => id && productIds.add(id));
      rw.discountProductCategoryIds.forEach((id) => id && categoryIds.add(id));
      if (rw.discountProductTagId) tagIds.add(rw.discountProductTagId);
      if (rw.rewardProductId) productIds.add(rw.rewardProductId);
      if (rw.rewardProductTagId) tagIds.add(rw.rewardProductTagId);
    }

    if (pricelistIds.length) {
      const found = await this.prisma.priceList.findMany({
        where: { id: { in: pricelistIds }, tenantId, companyId },
        select: { id: true },
      });
      if (found.length !== pricelistIds.length) {
        throw new BadRequestException('One or more selected pricelists do not belong to your company');
      }
    }
    if (productIds.size) {
      const ids = Array.from(productIds);
      const found = await this.prisma.product.findMany({
        where: { id: { in: ids }, tenantId, companyId },
        select: { id: true },
      });
      if (found.length !== ids.length) {
        throw new BadRequestException('One or more selected products do not belong to your company');
      }
    }
    if (categoryIds.size) {
      const ids = Array.from(categoryIds);
      const found = await this.prisma.productCategory.findMany({
        where: { id: { in: ids }, tenantId },
        select: { id: true },
      });
      if (found.length !== ids.length) {
        throw new BadRequestException('One or more selected categories do not belong to your tenant');
      }
    }
    if (tagIds.size) {
      const ids = Array.from(tagIds);
      const found = await this.prisma.productTag.findMany({
        where: { id: { in: ids }, tenantId },
        select: { id: true },
      });
      if (found.length !== ids.length) {
        throw new BadRequestException('One or more selected product tags do not belong to your tenant');
      }
    }
  }

  private async assertSales(tenantId: string) {
    if (!(await isModuleInstalled(this.prisma, tenantId, 'sales'))) {
      throw new ForbiddenException('The Sales module is not installed or is disabled for this company');
    }
  }

  private lockCodes(tx: Prisma.TransactionClient, companyId: string) {
    return tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`loyalty-code:${companyId}`}, 0))::text AS locked`;
  }

  private validated(dto: CreateLoyaltyProgramDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Program name is required');

    const primaryRule: CreateLoyaltyRuleDto | undefined = dto.rules?.[0];
    const primaryReward: CreateLoyaltyRewardDto | undefined = dto.rewards?.[0];

    const rawCode =
      dto.promoCode !== undefined
        ? dto.promoCode
        : dto.rules?.find((r) => Boolean(r.code?.trim()))?.code;
    const code = normalizePromoCode(rawCode ?? undefined, dto.programType);

    const rewardType: LoyaltyRewardTypeDto =
      dto.rewardType ??
      (primaryReward?.rewardType === 'points'
        ? LoyaltyRewardTypeDto.POINTS
        : primaryReward?.discountMode === 'per_order'
          ? LoyaltyRewardTypeDto.FIXED
          : LoyaltyRewardTypeDto.PERCENT);

    const rewardValue =
      dto.rewardValue !== undefined ? Number(dto.rewardValue) : Number(primaryReward?.discount ?? 0);
    const minPurchase =
      dto.minPurchase !== undefined ? Number(dto.minPurchase) : Number(primaryRule?.minimumAmount ?? 0);

    if (rewardType === LoyaltyRewardTypeDto.PERCENT && rewardValue > 100) {
      throw new BadRequestException('A percentage reward cannot be more than 100');
    }
    if ([dto.startDate, dto.endDate].some((v) => v && Number.isNaN(new Date(v).getTime()))) {
      throw new BadRequestException('The start and end dates must be valid dates');
    }
    const start = programDateOf(dto.startDate);
    const end = programDateOf(dto.endDate);
    if (start && end && end < start) throw new BadRequestException('The end date cannot be before the start date');

    const rules =
      dto.rules && dto.rules.length > 0
        ? dto.rules.map((r, idx) => ({
            sequence: r.sequence ?? (idx + 1) * 10,
            code: r.code?.trim() ? r.code.trim().toUpperCase() : null,
            minimumQty: r.minimumQty ?? 1,
            minimumAmount: Number(r.minimumAmount ?? 0),
            minimumAmountTaxMode: r.minimumAmountTaxMode ?? 'tax_excluded',
            productIds: r.productIds ?? [],
            categoryIds: r.categoryIds ?? [],
            productTagId: r.productTagId ?? null,
          }))
        : [
            {
              sequence: 10,
              code,
              minimumQty: 1,
              minimumAmount: minPurchase,
              minimumAmountTaxMode: 'tax_excluded' as const,
              productIds: [],
              categoryIds: [],
              productTagId: null,
            },
          ];

    const rewards =
      dto.rewards && dto.rewards.length > 0
        ? dto.rewards.map((rw, idx) => {
            if ((rw.discountMode ?? 'percent') === 'percent' && (rw.rewardType ?? 'discount') === 'discount' && Number(rw.discount ?? 0) > 100) {
              throw new BadRequestException('A percentage reward cannot be more than 100');
            }
            return {
              sequence: rw.sequence ?? (idx + 1) * 10,
              rewardType: rw.rewardType ?? 'discount',
              discount: Number(rw.discount ?? 0),
              discountMode: rw.discountMode ?? 'percent',
              discountApplicability: rw.discountApplicability ?? 'order',
              discountMaxAmount: Number(rw.discountMaxAmount ?? 0),
              discountProductIds: rw.discountProductIds ?? [],
              discountProductCategoryIds: rw.discountProductCategoryIds ?? [],
              discountProductTagId: rw.discountProductTagId ?? null,
              rewardProductId: rw.rewardProductId ?? null,
              rewardProductQty: rw.rewardProductQty ?? 1,
              rewardProductTagId: rw.rewardProductTagId ?? null,
              description: rw.description?.trim() || null,
            };
          })
        : [
            {
              sequence: 10,
              rewardType: rewardType === LoyaltyRewardTypeDto.POINTS ? 'points' : 'discount',
              discount: rewardValue,
              discountMode: rewardType === LoyaltyRewardTypeDto.FIXED ? 'per_order' : 'percent',
              discountApplicability: 'order' as const,
              discountMaxAmount: 0,
              discountProductIds: [],
              discountProductCategoryIds: [],
              discountProductTagId: null,
              rewardProductId: null,
              rewardProductQty: 1,
              rewardProductTagId: null,
              description: null,
            },
          ];

    return { name, code, start, end, rewardType, rewardValue, minPurchase, rules, rewards };
  }

  private fields(
    dto: CreateLoyaltyProgramDto,
    resolved: ReturnType<LoyaltyProgramsService['validated']>,
  ) {
    const limitUsage =
      dto.limitUsage !== undefined
        ? dto.limitUsage
        : dto.usageLimit != null || dto.perCustomerLimit != null;
    return {
      name: resolved.name,
      programType: dto.programType,
      rewardType: resolved.rewardType,
      rewardValue: new Prisma.Decimal(resolved.rewardValue),
      minPurchase: new Prisma.Decimal(resolved.minPurchase),
      promoCode: resolved.code,
      limitUsage,
      usageLimit: limitUsage ? (dto.usageLimit ?? null) : null,
      perCustomerLimit: limitUsage ? (dto.perCustomerLimit ?? null) : null,
      currencyCode: (dto.currencyCode?.trim() || 'IDR').toUpperCase(),
      pricelistIds: dto.pricelistIds ?? [],
      availableOnSales: dto.availableOnSales ?? true,
      availableOnPos: dto.availableOnPos ?? true,
      startDate: resolved.start,
      endDate: resolved.end,
    };
  }

  private async syncChildren(
    tx: Prisma.TransactionClient,
    tenantId: string,
    companyId: string,
    programId: string,
    resolved: ReturnType<LoyaltyProgramsService['validated']>,
  ) {
    await tx.loyaltyRule.deleteMany({ where: { programId } });
    await tx.loyaltyReward.deleteMany({ where: { programId } });
    if (resolved.rules.length > 0) {
      await tx.loyaltyRule.createMany({
        data: resolved.rules.map((r) => ({
          tenantId,
          companyId,
          programId,
          sequence: r.sequence,
          code: r.code,
          minimumQty: r.minimumQty,
          minimumAmount: new Prisma.Decimal(r.minimumAmount),
          minimumAmountTaxMode: r.minimumAmountTaxMode,
          productIds: r.productIds,
          categoryIds: r.categoryIds,
          productTagId: r.productTagId,
        })),
      });
    }
    if (resolved.rewards.length > 0) {
      await tx.loyaltyReward.createMany({
        data: resolved.rewards.map((rw) => ({
          tenantId,
          companyId,
          programId,
          sequence: rw.sequence,
          rewardType: rw.rewardType,
          discount: new Prisma.Decimal(rw.discount),
          discountMode: rw.discountMode,
          discountApplicability: rw.discountApplicability,
          discountMaxAmount: new Prisma.Decimal(rw.discountMaxAmount),
          discountProductIds: rw.discountProductIds,
          discountProductCategoryIds: rw.discountProductCategoryIds,
          discountProductTagId: rw.discountProductTagId,
          rewardProductId: rw.rewardProductId,
          rewardProductQty: rw.rewardProductQty,
          rewardProductTagId: rw.rewardProductTagId,
          description: rw.description,
        })),
      });
    }
  }
}
