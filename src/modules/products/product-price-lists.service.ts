import { BadRequestException, ConflictException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PriceListDto as PriceListContract, PriceListRuleWithParentDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { PriceQuery, PriceResolverService, ResolvedPrice } from '../../core/events/price-resolver.service';
import { isModuleInstalled, type ModuleActor } from '../../core/modules/module-active.guard';
import { localDay } from '../../common/module-support';
import { sameName } from '../../common/unique-name';
import { PriceListDto, PriceListItemInputDto } from './dto/price-list.dto';

const money = (value: Prisma.Decimal.Value): Prisma.Decimal =>
  new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

type Db = Prisma.TransactionClient | PrismaService;
const RETAIL_MODULE_ID = 'retail';

const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);
const isoDay = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

function itemDateActive(item: { startDate?: Date | null; endDate?: Date | null }, todayStr: string): boolean {
  const s = isoDay(item.startDate);
  const e = isoDay(item.endDate);
  if (s && todayStr < s) return false;
  if (e && todayStr > e) return false;
  return true;
}

function itemScopeRank(item: { applyOn?: string | null; productId?: string | null; templateId?: string | null; categoryId?: string | null }): number {
  const scope = item.applyOn || (item.productId ? 'PRODUCT' : item.templateId ? 'TEMPLATE' : item.categoryId ? 'CATEGORY' : 'ALL');
  if (scope === 'PRODUCT') return 4;
  if (scope === 'TEMPLATE') return 3;
  if (scope === 'CATEGORY') return 2;
  return 1;
}

function computeRulePrice(
  item: {
    computePrice?: string | null;
    base?: string | null;
    fixedPrice?: Prisma.Decimal | null;
    discountPercent?: Prisma.Decimal | null;
    priceRound?: Prisma.Decimal | null;
    priceSurcharge?: Prisma.Decimal | null;
  },
  salePrice: Prisma.Decimal,
  purchasePrice: Prisma.Decimal,
): Prisma.Decimal {
  const method = item.computePrice || (item.fixedPrice !== null && item.fixedPrice !== undefined ? 'FIXED' : 'DISCOUNT');
  if (method === 'FIXED' && item.fixedPrice !== null && item.fixedPrice !== undefined) {
    return item.fixedPrice;
  }
  const basePrice = item.base === 'STANDARD_PRICE' ? purchasePrice : salePrice;
  if (method === 'FORMULA') {
    const disc = item.discountPercent ?? new Prisma.Decimal(0);
    const round = item.priceRound ?? new Prisma.Decimal(0);
    const surcharge = item.priceSurcharge ?? new Prisma.Decimal(0);
    let price = basePrice.mul(new Prisma.Decimal(100).sub(disc)).div(100);
    if (round.gt(0)) {
      price = price.div(round).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).mul(round);
    }
    return Prisma.Decimal.max(0, money(price.add(surcharge)));
  }
  const disc = item.discountPercent ?? new Prisma.Decimal(0);
  return money(basePrice.mul(new Prisma.Decimal(100).sub(disc)).div(100));
}

/**
 * Product Pricelists (`product.pricelist` / `product.pricelist.item`).
 * Lives in Products so Sales, POS, Retail, and eCommerce share a single independent pricing model.
 */
@Injectable()
export class ProductPriceListsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly resolver: PriceResolverService,
  ) {}

  onModuleInit(): void {
    this.resolver.register((db, q) => this.resolve(db, q));
  }

  /**
   * Automatic price-list lookup for POS and Retail catalog via PriceResolverService:
   * active when Retail is installed (Sales resolves explicit quotation/order pricelists directly in SalesService).
   */
  async resolve(db: Db, q: PriceQuery): Promise<Map<string, ResolvedPrice>> {
    const result = new Map<string, ResolvedPrice>();
    if (q.productIds.length === 0 || !(await isModuleInstalled(db, q.tenantId, RETAIL_MODULE_ID))) return result;
    const todayStr = localDay(q.at);
    const today = day(todayStr);
    const lists = await db.priceList.findMany({
      where: {
        tenantId: q.tenantId,
        companyId: q.companyId,
        isActive: true,
        currencyCode: 'IDR', // POS sells in Rupiah and there are no exchange rates
        OR: [{ registerId: null }, ...(q.registerId ? [{ registerId: q.registerId }] : [])],
        AND: [{ OR: [{ startDate: null }, { startDate: { lte: today } }] }, { OR: [{ endDate: null }, { endDate: { gte: today } }] }],
      },
      include: { items: true },
    });
    if (lists.length === 0) return result;
    lists.sort((a, b) => Number(Boolean(b.registerId)) - Number(Boolean(a.registerId)) || b.priority - a.priority || a.name.localeCompare(b.name));
    const products = await db.product.findMany({
      where: { id: { in: q.productIds }, companyId: q.companyId },
      select: { id: true, templateId: true, categoryId: true, salePrice: true, purchasePrice: true },
    });
    for (const p of products) {
      const quantity = q.quantities?.get(p.id) ?? new Prisma.Decimal(1);
      for (const list of lists) {
        const item = list.items
          .filter((i) => {
            if (!itemDateActive(i, todayStr)) return false;
            if (!i.minQuantity.lte(quantity)) return false;
            const scope = i.applyOn || (i.productId ? 'PRODUCT' : i.templateId ? 'TEMPLATE' : i.categoryId ? 'CATEGORY' : 'ALL');
            if (scope === 'PRODUCT') return i.productId === p.id;
            if (scope === 'TEMPLATE') return p.templateId !== null && i.templateId === p.templateId;
            if (scope === 'CATEGORY') return p.categoryId !== null && i.categoryId === p.categoryId;
            return scope === 'ALL';
          })
          .sort((a, b) => itemScopeRank(b) - itemScopeRank(a) || b.minQuantity.comparedTo(a.minQuantity))[0];
        if (!item) continue;
        const level = item.applyOn || (item.productId ? 'PRODUCT' : item.templateId ? 'TEMPLATE' : item.categoryId ? 'CATEGORY' : 'ALL');
        const price = computeRulePrice(item, p.salePrice, p.purchasePrice);
        const ruleKind = item.computePrice === 'FIXED' || (item.fixedPrice !== null && item.computePrice !== 'FORMULA') ? 'FIXED' : 'DISCOUNT';
        result.set(p.id, { price, priceListId: list.id, priceListName: list.name, rule: `${level}_${ruleKind}` as ResolvedPrice['rule'] });
        break;
      }
    }
    return result;
  }

  private mapPriceListItem(i: any) {
    const applyOn = (i.applyOn || (i.productId ? 'PRODUCT' : i.templateId ? 'TEMPLATE' : i.categoryId ? 'CATEGORY' : 'ALL')) as PriceListRuleWithParentDto['applyOn'];
    const computePrice = (i.computePrice || (i.fixedPrice !== null ? 'FIXED' : 'DISCOUNT')) as PriceListRuleWithParentDto['computePrice'];
    return {
      id: i.id,
      applyOn,
      productId: i.productId,
      productName: i.product?.name ?? null,
      templateId: i.templateId,
      templateName: i.template?.name ?? null,
      categoryId: i.categoryId ?? null,
      categoryName: i.category?.name ?? null,
      computePrice,
      base: (i.base || 'LIST_PRICE') as PriceListRuleWithParentDto['base'],
      minQuantity: Number(i.minQuantity ?? 1),
      fixedPrice: i.fixedPrice?.toFixed(2) ?? null,
      discountPercent: i.discountPercent?.toFixed(2) ?? null,
      priceRound: i.priceRound?.toFixed(2) ?? null,
      priceSurcharge: i.priceSurcharge?.toFixed(2) ?? null,
      startDate: isoDay(i.startDate),
      endDate: isoDay(i.endDate),
    };
  }

  async priceLists(actor: ModuleActor): Promise<PriceListContract[]> {
    const rows = await this.prisma.priceList.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId },
      include: { register: { select: { name: true } }, _count: { select: { items: true } } },
      orderBy: [{ isActive: 'desc' }, { priority: 'desc' }, { name: 'asc' }],
    });
    return rows.map((l) => this.toListDto(l, l._count.items));
  }

  async priceList(actor: ModuleActor, id: string): Promise<PriceListContract> {
    const l = await this.prisma.priceList.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: {
        register: { select: { name: true } },
        items: {
          include: {
            product: { select: { name: true } },
            template: { select: { name: true } },
            category: { select: { name: true } },
          },
          orderBy: [{ applyOn: 'asc' }, { minQuantity: 'asc' }],
        },
      },
    });
    if (!l) throw new NotFoundException('Price list not found');
    return {
      ...this.toListDto(l, l.items.length),
      items: l.items.map((i: any) => this.mapPriceListItem(i)),
    };
  }

  async getRulesForTarget(
    actor: ModuleActor,
    query: { productId?: string; templateId?: string; categoryId?: string },
  ): Promise<PriceListRuleWithParentDto[]> {
    const orFilters: Prisma.PriceListItemWhereInput[] = [];
    if (query.productId) orFilters.push({ productId: query.productId });
    if (query.templateId) {
      orFilters.push({ templateId: query.templateId });
      orFilters.push({ product: { templateId: query.templateId } });
    }
    if (query.categoryId) orFilters.push({ categoryId: query.categoryId });
    if (orFilters.length === 0) return [];

    const rows = await this.prisma.priceListItem.findMany({
      where: {
        priceList: { tenantId: actor.tenantId, companyId: actor.companyId },
        OR: orFilters,
      },
      include: {
        priceList: { select: { id: true, name: true, currencyCode: true, priority: true } },
        product: { select: { name: true } },
        template: { select: { name: true } },
        category: { select: { name: true } },
      },
      orderBy: [{ priceList: { priority: 'desc' } }, { minQuantity: 'asc' }],
    });

    return rows.map((r: any) => ({
      ...this.mapPriceListItem(r),
      priceListId: r.priceList.id,
      priceListName: r.priceList.name,
      currencyCode: r.priceList.currencyCode,
    }));
  }

  async addRuleToPriceList(actor: ModuleActor, priceListId: string, dto: PriceListItemInputDto): Promise<PriceListContract> {
    const list = await this.prisma.priceList.findFirst({
      where: { id: priceListId, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!list) throw new NotFoundException('Price list not found');
    const [prepared] = await this.validateItems(actor, {
      name: list.name,
      priority: list.priority,
      isActive: list.isActive,
      items: [dto],
    } as PriceListDto);

    try {
      await this.prisma.priceListItem.create({
        data: {
          priceListId: list.id,
          ...prepared,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('This pricelist already has a rule for that item and minimum quantity.');
      }
      throw err;
    }
    return this.priceList(actor, list.id);
  }

  async deleteRuleFromPriceList(actor: ModuleActor, priceListId: string, ruleId: string): Promise<{ success: boolean }> {
    const item = await this.prisma.priceListItem.findFirst({
      where: { id: ruleId, priceListId, priceList: { tenantId: actor.tenantId, companyId: actor.companyId } },
      select: { id: true },
    });
    if (!item) throw new NotFoundException('Price list rule not found');
    await this.prisma.priceListItem.delete({ where: { id: ruleId } });
    return { success: true };
  }

  private async pickUniqueCopyName(tx: Prisma.TransactionClient, actor: ModuleActor, baseName: string): Promise<string> {
    for (let idx = 1; idx <= 50; idx++) {
      const suffix = idx === 1 ? ' (Copy)' : ` (Copy ${idx})`;
      const candidate = `${baseName.slice(0, 120 - suffix.length)}${suffix}`;
      const clash = await tx.priceList.findFirst({
        where: { tenantId: actor.tenantId, companyId: actor.companyId, name: sameName(candidate) },
        select: { id: true },
      });
      if (!clash) return candidate;
    }
    throw new ConflictException('Could not generate a unique copy name for this price list');
  }

  private async hasPriorityConflict(
    tx: Prisma.TransactionClient,
    actor: ModuleActor,
    registerId: string | null,
    priority: number,
    start: Date | null,
    end: Date | null,
  ): Promise<boolean> {
    const clash = await tx.priceList.findFirst({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        isActive: true,
        registerId,
        priority,
        AND: [
          ...(end ? [{ OR: [{ startDate: null }, { startDate: { lte: end } }] }] : []),
          ...(start ? [{ OR: [{ endDate: null }, { endDate: { gte: start } }] }] : []),
        ],
      },
      select: { id: true },
    });
    return Boolean(clash);
  }

  async duplicatePriceList(actor: ModuleActor, id: string, auditPrefix = 'product.pricelist'): Promise<PriceListContract> {
    const createdId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pricelists:${actor.companyId}`}, 0))::text AS locked`;
      const source = await tx.priceList.findFirst({
        where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
        include: { items: true },
      });
      if (!source) throw new NotFoundException('Price list not found');

      const copyName = await this.pickUniqueCopyName(tx, actor, source.name);
      let nextPriority = source.priority;
      let nextActive = source.isActive;
      if (source.isActive) {
        const candidates: number[] = [];
        for (let p = source.priority - 1; p >= 0; p--) candidates.push(p);
        for (let p = source.priority + 1; p <= 999; p++) candidates.push(p);
        let found: number | null = null;
        for (const candidate of candidates) {
          if (!(await this.hasPriorityConflict(tx, actor, source.registerId ?? null, candidate, source.startDate, source.endDate))) {
            found = candidate;
            break;
          }
        }
        if (found !== null) nextPriority = found;
        else nextActive = false;
      }

      const created = await tx.priceList.create({
        data: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          createdById: actor.userId,
          name: copyName,
          currencyCode: source.currencyCode,
          countryCodes: source.countryCodes,
          registerId: source.registerId,
          priority: nextPriority,
          startDate: source.startDate,
          endDate: source.endDate,
          isActive: nextActive,
          items: {
            create: source.items.map((i) => ({
              applyOn: i.applyOn,
              productId: i.productId,
              templateId: i.templateId,
              categoryId: i.categoryId,
              computePrice: i.computePrice,
              base: i.base,
              minQuantity: i.minQuantity,
              fixedPrice: i.fixedPrice,
              discountPercent: i.discountPercent,
              priceRound: i.priceRound,
              priceSurcharge: i.priceSurcharge,
              startDate: i.startDate,
              endDate: i.endDate,
            })),
          },
        },
      });
      return created.id;
    });

    await this.audit.log({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      userId: actor.userId,
      action: `${auditPrefix}.duplicated`,
      entity: 'PriceList',
      entityId: createdId,
      payload: { sourceId: id },
    });
    return this.priceList(actor, createdId);
  }

  async deletePriceList(actor: ModuleActor, id: string, auditPrefix = 'product.pricelist'): Promise<{ success: boolean }> {
    const existing = await this.prisma.priceList.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      select: { id: true, name: true },
    });
    if (!existing) throw new NotFoundException('Price list not found');

    const usedInOrders = await this.prisma.salesOrder.count({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, priceListId: id },
    });
    if (usedInOrders > 0) {
      throw new ConflictException('This price list is used on sales orders. Archive it instead.');
    }

    await this.prisma.priceList.delete({ where: { id } });
    await this.audit.log({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      userId: actor.userId,
      action: `${auditPrefix}.deleted`,
      entity: 'PriceList',
      entityId: id,
      payload: { name: existing.name },
    });
    return { success: true };
  }

  private toListDto(
    l: Prisma.PriceListGetPayload<{ include: { register: { select: { name: true } } } }> & { countryCodes?: string[] },
    itemCount: number,
  ): PriceListContract {
    return {
      id: l.id,
      name: l.name,
      currencyCode: l.currencyCode,
      countryCodes: l.countryCodes ?? [],
      registerId: l.registerId,
      registerName: l.register?.name ?? null,
      priority: l.priority,
      startDate: isoDay(l.startDate),
      endDate: isoDay(l.endDate),
      isActive: l.isActive,
      version: l.version,
      itemCount,
    };
  }

  async savePriceList(actor: ModuleActor, id: string | null, dto: PriceListDto, auditPrefix = 'product.pricelist'): Promise<PriceListContract> {
    const startDate = dto.startDate ? day(dto.startDate) : null;
    const endDate = dto.endDate ? day(dto.endDate) : null;
    if (startDate && endDate && endDate < startDate) throw new BadRequestException('The end date cannot be before the start date');
    if (dto.registerId) {
      const reg = await this.prisma.posRegister.findFirst({ where: { id: dto.registerId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
      if (!reg) throw new BadRequestException('The register was not found in this company');
    }
    const items = await this.validateItems(actor, dto);

    const saved = await this.prisma.$transaction(async (tx) => {
      // Lock before reading the version: two saves of the same version must not both pass
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pricelists:${actor.companyId}`}, 0))::text AS locked`;
      if (id) {
        const current = await tx.priceList.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!current) throw new NotFoundException('Price list not found');
        if (dto.version !== undefined && dto.version !== current.version) throw new ConflictException('The price list was changed by another user. Reload and try again.');
      }
      const name = dto.name.trim();
      const clash = await tx.priceList.findFirst({ where: { tenantId: actor.tenantId, companyId: actor.companyId, name: sameName(name), ...(id ? { id: { not: id } } : {}) }, select: { id: true } });
      if (clash) throw new ConflictException(`Price list "${name}" already exists`);
      if (dto.isActive) await this.assertUnambiguous(tx, actor, id, dto.registerId ?? null, dto.priority, startDate, endDate);
      const data = {
        name,
        currencyCode: dto.currencyCode?.trim().toUpperCase() || 'IDR',
        countryCodes: (dto.countryCodes ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean),
        registerId: dto.registerId ?? null,
        priority: dto.priority,
        startDate,
        endDate,
        isActive: dto.isActive,
      };
      try {
        if (id) {
          await tx.priceListItem.deleteMany({ where: { priceListId: id } });
          return await tx.priceList.update({ where: { id }, data: { ...data, version: { increment: 1 }, items: { create: items } } });
        }
        return await tx.priceList.create({ data: { ...data, tenantId: actor.tenantId, companyId: actor.companyId, createdById: actor.userId, items: { create: items } } });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(`Price list "${name}" already exists`);
        throw err;
      }
    });
    await this.audit.log({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      userId: actor.userId,
      action: id ? `${auditPrefix}.updated` : `${auditPrefix}.created`,
      entity: 'PriceList',
      entityId: saved.id,
      payload: { name: saved.name, priority: saved.priority, items: items.length, isActive: saved.isActive },
    });
    return this.priceList(actor, saved.id);
  }

  private async validateItems(actor: ModuleActor, dto: PriceListDto) {
    const productIds = Array.from(new Set(dto.items.map((i) => i.productId).filter((v): v is string => Boolean(v))));
    const templateIds = Array.from(new Set(dto.items.map((i) => i.templateId).filter((v): v is string => Boolean(v))));
    const categoryIds = Array.from(new Set(dto.items.map((i) => i.categoryId).filter((v): v is string => Boolean(v))));
    const tiers = new Set<string>();

    for (const i of dto.items) {
      const explicitScope = i.applyOn;
      if (explicitScope === 'ALL') {
        if (i.productId || i.templateId || i.categoryId) {
          throw new BadRequestException('An All Products rule cannot target a specific product, template, or category');
        }
      } else if (explicitScope === 'CATEGORY') {
        if (!i.categoryId || i.productId || i.templateId) throw new BadRequestException('Choose a product category');
      } else if (explicitScope === 'TEMPLATE') {
        if (!i.templateId || i.productId || i.categoryId) throw new BadRequestException('Choose a product template');
      } else if (explicitScope === 'PRODUCT') {
        if (!i.productId || i.templateId || i.categoryId) throw new BadRequestException('Choose a product');
      } else {
        const chosen = [Boolean(i.productId), Boolean(i.templateId), Boolean(i.categoryId)].filter(Boolean).length;
        if (chosen !== 1) throw new BadRequestException('Every line must choose one product or one template');
      }

      if (i.startDate && i.endDate && day(i.endDate) < day(i.startDate)) {
        throw new BadRequestException('Rule end date cannot be before start date');
      }

      const targetKey = i.productId
        ? `p:${i.productId}`
        : i.templateId
          ? `t:${i.templateId}`
          : i.categoryId
            ? `c:${i.categoryId}`
            : 'all';
      const key = `${targetKey}|${new Prisma.Decimal(i.minQuantity ?? 1).toFixed(4)}`;
      if (tiers.has(key)) throw new BadRequestException('The same product or template is listed more than once with the same minimum quantity');
      tiers.add(key);
    }

    const [products, templates, categories] = await Promise.all([
      this.prisma.product.count({ where: { id: { in: productIds }, tenantId: actor.tenantId, companyId: actor.companyId } }),
      this.prisma.productTemplate.count({ where: { id: { in: templateIds }, tenantId: actor.tenantId, companyId: actor.companyId } }),
      this.prisma.productCategory.count({ where: { id: { in: categoryIds }, tenantId: actor.tenantId, companyId: actor.companyId } }),
    ]);
    if (products !== productIds.length || templates !== templateIds.length || categories !== categoryIds.length) {
      throw new BadRequestException('The product, template, or category was not found in this company');
    }

    return dto.items.map((i) => {
      const computePrice = i.computePrice || (i.fixedPrice !== undefined && i.fixedPrice !== null ? 'FIXED' : 'DISCOUNT');
      const fixed = i.fixedPrice !== undefined && i.fixedPrice !== null;
      const discount = i.discountPercent !== undefined && i.discountPercent !== null;
      const round = i.priceRound !== undefined && i.priceRound !== null;

      if (computePrice === 'FORMULA') {
        if (!discount && !round && (i.priceSurcharge === undefined || i.priceSurcharge === null)) {
          throw new BadRequestException('Formula rules require a discount percentage, rounding precision, or extra fee');
        }
      } else if (computePrice === 'FIXED') {
        if (!fixed || discount) throw new BadRequestException('Every line must have a fixed price or a discount, not both');
      } else {
        if (!discount || fixed) throw new BadRequestException('Every line must have a fixed price or a discount, not both');
        if ((i.discountPercent ?? 0) <= 0) throw new BadRequestException('The discount must be greater than 0%');
      }

      const applyOn = i.applyOn || (i.productId ? 'PRODUCT' : i.templateId ? 'TEMPLATE' : i.categoryId ? 'CATEGORY' : 'ALL');
      return {
        applyOn,
        productId: i.productId ?? null,
        templateId: i.templateId ?? null,
        categoryId: i.categoryId ?? null,
        computePrice,
        base: i.base || 'LIST_PRICE',
        minQuantity: new Prisma.Decimal(i.minQuantity ?? 1),
        fixedPrice: computePrice === 'FIXED' ? new Prisma.Decimal(i.fixedPrice!) : null,
        discountPercent: computePrice !== 'FIXED' && discount ? new Prisma.Decimal(i.discountPercent!) : null,
        priceRound: computePrice === 'FORMULA' && round ? new Prisma.Decimal(i.priceRound!) : null,
        priceSurcharge: computePrice === 'FORMULA' && i.priceSurcharge !== undefined && i.priceSurcharge !== null ? new Prisma.Decimal(i.priceSurcharge) : null,
        startDate: i.startDate ? day(i.startDate) : null,
        endDate: i.endDate ? day(i.endDate) : null,
      };
    });
  }

  private async assertUnambiguous(
    tx: Prisma.TransactionClient,
    actor: ModuleActor,
    id: string | null,
    registerId: string | null,
    priority: number,
    start: Date | null,
    end: Date | null,
  ) {
    const clash = await tx.priceList.findFirst({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        isActive: true,
        registerId,
        priority,
        ...(id ? { id: { not: id } } : {}),
        AND: [
          ...(end ? [{ OR: [{ startDate: null }, { startDate: { lte: end } }] }] : []),
          ...(start ? [{ OR: [{ endDate: null }, { endDate: { gte: start } }] }] : []),
        ],
      },
      select: { name: true },
    });
    if (clash) {
      throw new ConflictException(`Conflicts with price list "${clash.name}": same register scope and priority with an overlapping period. Change the priority or the period.`);
    }
  }
}
