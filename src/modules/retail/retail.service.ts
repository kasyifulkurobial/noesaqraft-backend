import { BadRequestException, ConflictException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  PriceListDto as PriceListContract,
  PriceListRuleWithParentDto,
  ResolvedPriceDto,
  RetailCatalogItemDto,
} from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { PriceQuery, PriceResolverService, ResolvedPrice } from '../../core/events/price-resolver.service';
import { isModuleInstalled, type ModuleActor } from '../../core/modules/module-active.guard';
import { money } from '../invoicing/invoicing.constants';
import { StockLedgerRepository } from '../inventory/stock-ledger.repository';
import { variantValues } from '../products/product-variants.service';
import { localDay } from '../../common/module-support';
import { sameName } from '../../common/unique-name';
import { PriceListDto, PriceListItemInputDto, RetailCatalogQueryDto } from './dto/retail.dto';

type Db = Prisma.TransactionClient | PrismaService;
export const RETAIL_MODULE_ID = 'retail';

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
    const surcharge = item.priceSurcharge ?? new Prisma.Decimal(0);
    const afterDisc = basePrice.mul(new Prisma.Decimal(100).sub(disc)).div(100);
    return Prisma.Decimal.max(0, money(afterDisc.add(surcharge)));
  }
  const disc = item.discountPercent ?? new Prisma.Decimal(0);
  return money(basePrice.mul(new Prisma.Decimal(100).sub(disc)).div(100));
}

/**
 * Retail price lists and the retail catalog. Precedence (deterministic):
 *  1. lists active and in effect on the business day (WIB);
 *  2. a list scoped to the asking register before company-wide lists, then higher priority;
 *     equal scope + priority + overlapping dates is rejected when saving, so there is never a tie;
 *  3. inside a list, a product item before a template item; among the items of one product (or template) the one with the
 *     highest minimum quantity that the ordered quantity reaches (quantity tiers);
 *  4. fixed price as is, discount off the master sale price (2 dp, half-up); no match = master price.
 */
@Injectable()
export class RetailService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly resolver: PriceResolverService,
    private readonly stock: StockLedgerRepository,
  ) {}

  onModuleInit(): void {
    this.resolver.register((db, q) => this.resolve(db, q));
  }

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

  // -------------------------------------------------------------
  // PRICE LISTS
  // -------------------------------------------------------------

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
    if (query.templateId) orFilters.push({ templateId: query.templateId });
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

  private toListDto(l: Prisma.PriceListGetPayload<{ include: { register: { select: { name: true } } } }> & { countryCodes?: string[] }, itemCount: number): PriceListContract {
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

  async savePriceList(actor: ModuleActor, id: string | null, dto: PriceListDto): Promise<PriceListContract> {
    const startDate = dto.startDate ? day(dto.startDate) : null;
    const endDate = dto.endDate ? day(dto.endDate) : null;
    if (startDate && endDate && endDate < startDate) throw new BadRequestException('The end date cannot be before the start date');
    if (dto.registerId) {
      const reg = await this.prisma.posRegister.findFirst({ where: { id: dto.registerId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
      if (!reg) throw new BadRequestException('The register was not found in this company');
    }
    const items = await this.validateItems(actor, dto);

    const saved = await this.prisma.$transaction(async (tx) => {
      if (id) {
        const current = await tx.priceList.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!current) throw new NotFoundException('Price list not found');
        if (dto.version !== undefined && dto.version !== current.version) throw new ConflictException('The price list was changed by another user. Reload and try again.');
      }
      // Lock the company's price lists so two saves cannot create an ambiguous pair at the same time
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pricelists:${actor.companyId}`}, 0))::text AS locked`;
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
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: id ? 'retail.pricelist.updated' : 'retail.pricelist.created', entity: 'PriceList', entityId: saved.id, payload: { name: saved.name, priority: saved.priority, items: items.length, isActive: saved.isActive } });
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

      if (computePrice === 'FORMULA') {
        if (!discount && (i.priceSurcharge === undefined || i.priceSurcharge === null)) {
          throw new BadRequestException('Formula rules require a discount percentage or extra fee');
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
        priceSurcharge: computePrice === 'FORMULA' && i.priceSurcharge !== undefined && i.priceSurcharge !== null ? new Prisma.Decimal(i.priceSurcharge) : null,
        startDate: i.startDate ? day(i.startDate) : null,
        endDate: i.endDate ? day(i.endDate) : null,
      };
    });
  }

  /** Two active lists with the same scope and priority whose dates overlap would make the winner arbitrary. */
  private async assertUnambiguous(tx: Prisma.TransactionClient, actor: ModuleActor, id: string | null, registerId: string | null, priority: number, start: Date | null, end: Date | null) {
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

  // -------------------------------------------------------------
  // CATALOG
  // -------------------------------------------------------------

  async catalog(actor: ModuleActor, q: RetailCatalogQueryDto): Promise<RetailCatalogItemDto[]> {
    const term = q.search?.trim();
    const products = await this.prisma.product.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        isActive: true,
        canBeSold: true,
        ...(q.templateId ? { templateId: q.templateId } : {}),
        ...(term ? { OR: [{ name: { contains: term, mode: 'insensitive' } }, { internalReference: { contains: term, mode: 'insensitive' } }, { barcode: term }] } : {}),
      },
      include: {
        category: { select: { name: true } },
        template: { select: { name: true } },
        variantValues: { include: { attributeValue: { include: { attribute: { select: { id: true, name: true, sequence: true } } } } } },
      },
      orderBy: [{ name: 'asc' }],
      take: 100,
    });
    return this.toCatalog(actor, products, q.registerId ?? null);
  }

  async lookup(actor: ModuleActor, code: string, registerId: string | null): Promise<RetailCatalogItemDto> {
    const value = code.trim();
    const matches = await this.prisma.product.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, OR: [{ barcode: value }, { internalReference: value }] },
      include: {
        category: { select: { name: true } },
        template: { select: { name: true } },
        variantValues: { include: { attributeValue: { include: { attribute: { select: { id: true, name: true, sequence: true } } } } } },
      },
      take: 2,
    });
    if (matches.length === 0) throw new NotFoundException(`No product with barcode/SKU "${value}"`);
    if (matches.length > 1) throw new ConflictException(`Code "${value}" matches more than one product`);
    return (await this.toCatalog(actor, matches, registerId))[0]!;
  }

  async pricePreview(actor: ModuleActor, productId: string, registerId: string | null): Promise<ResolvedPriceDto> {
    const p = await this.prisma.product.findFirst({ where: { id: productId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true, salePrice: true } });
    if (!p) throw new NotFoundException('Product not found');
    const r = (await this.resolve(this.prisma, { tenantId: actor.tenantId, companyId: actor.companyId, registerId, productIds: [p.id], at: new Date() })).get(p.id);
    return { productId: p.id, basePrice: p.salePrice.toFixed(2), price: (r?.price ?? p.salePrice).toFixed(2), priceListId: r?.priceListId ?? null, priceListName: r?.priceListName ?? null, rule: r?.rule ?? 'MASTER' };
  }

  private async toCatalog(
    actor: ModuleActor,
    products: Array<Prisma.ProductGetPayload<{ include: { category: { select: { name: true } }; template: { select: { name: true } }; variantValues: { include: { attributeValue: { include: { attribute: { select: { id: true; name: true; sequence: true } } } } } } } }>>,
    registerId: string | null,
  ): Promise<RetailCatalogItemDto[]> {
    const ids = products.map((p) => p.id);
    const [prices, onHand] = await Promise.all([
      this.resolve(this.prisma, { tenantId: actor.tenantId, companyId: actor.companyId, registerId, productIds: ids, at: new Date() }),
      this.stock.onHandTotals(this.prisma, actor.companyId, products.filter((p) => p.productType === 'GOODS').map((p) => p.id)),
    ]);
    return products.map((p) => {
      const r = prices.get(p.id);
      const values = variantValues(p);
      return {
        productId: p.id,
        name: p.name,
        sku: p.internalReference,
        barcode: p.barcode,
        templateId: p.templateId,
        templateName: p.template?.name ?? null,
        variantLabel: values.length ? values.map((v) => v.valueName).join(' / ') : null,
        categoryName: p.category?.name ?? null,
        basePrice: p.salePrice.toFixed(2),
        price: (r?.price ?? p.salePrice).toFixed(2),
        priceListName: r?.priceListName ?? null,
        onHand: p.productType === 'GOODS' ? (onHand.get(p.id) ?? new Prisma.Decimal(0)).toFixed(4) : null,
      };
    });
  }
}
