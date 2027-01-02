import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type StockLocationType } from '@prisma/client';
import type { PaginatedResult, ProductFlowDto, ProductRoutesDto, StockRouteDetailDto, StockRouteListItemDto, StockRouteOptionDto, StockRuleDto } from '@nusa-erp/core-manifest';
import { AuditService } from '../../core/audit/audit.service';
import { assertOwned } from '../../core/commercial/ownership';
import { ProductionSupplyService } from '../../core/events/production-supply.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { QueryStockRoutesDto, SaveStockRouteDto, StockRulePayloadDto } from './dto/stock-routes.dto';
import type { InventoryActor } from './inventory-access';
import { OWNED_LOCATION_TYPES } from './inventory.constants';
import { planSupply, pushRuleFrom, routeSteps, stepRules, systemRules, type RouteRule, type RouteStep, type RouteWarehouse, type SupplyPlan } from './route-engine';
import { WarehousesService } from './warehouses.service';

type Db = Prisma.TransactionClient | PrismaService;
type Scope = { tenantId: string; companyId: string };

const SYSTEM_ROUTES = [
  { systemKey: 'MTO', name: 'Replenish on Order (MTO)', sequence: 1, forProduct: true, forCategory: true, forWarehouse: true, forSale: true },
  { systemKey: 'CROSS_DOCK', name: 'Cross-Dock', sequence: 2, forProduct: true, forCategory: true, forWarehouse: false, forSale: true },
  { systemKey: 'BUY', name: 'Buy', sequence: 5, forProduct: true, forCategory: true, forWarehouse: false, forSale: false },
  { systemKey: 'MANUFACTURE', name: 'Manufacture', sequence: 6, forProduct: true, forCategory: true, forWarehouse: false, forSale: false },
];
const kindOf = (systemKey: string | null) => (systemKey?.split(':')[0] ?? null) as StockRouteListItemDto['kind'];

const routeInclude = {
  rules: { orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }], include: { sourceLocation: { select: { code: true } }, destinationLocation: { select: { code: true } }, operationType: { select: { name: true } }, warehouse: { select: { code: true } } } },
  uses: { select: { productId: true, categoryId: true, warehouseId: true } },
} satisfies Prisma.StockRouteInclude;
type RouteRow = Prisma.StockRouteGetPayload<{ include: typeof routeInclude }>;

const warehouseSelect = { id: true, code: true, name: true, stockLocationId: true, inputLocationId: true, qualityLocationId: true, packingLocationId: true, outputLocationId: true, receptionSteps: true, deliverySteps: true, resupplyFromIds: true } satisfies Prisma.WarehouseSelect;
const ruleSelect = { action: true, sourceLocationId: true, destinationLocationId: true, supply: true, operationTypeId: true, leadDays: true, isAutomatic: true, warehouseId: true, routeId: true } satisfies Prisma.StockRuleSelect;

export interface RoutedLine {
  productId: string;
  /** The route chosen on the sales line, and whether the line has to come from stock whatever its product says */
  routeId?: string | null;
  fromStock?: boolean;
}
export interface Planner {
  warehouse: RouteWarehouse & { name: string };
  plan(line: RoutedLine): SupplyPlan | { error: string };
}

/**
 * Routes and rules (Odoo stock.route / stock.rule): which transfers, purchases or productions bring goods where they are needed.
 * The built-in routes follow the steps of each warehouse; a user adds routes with rules between their own locations.
 */
@Injectable()
export class StockRoutesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly warehouses: WarehousesService,
    private readonly production: ProductionSupplyService,
  ) {}

  /** The built-in routes, and one per warehouse that restocks another */
  async ensureDefaults({ tenantId, companyId }: Scope): Promise<void> {
    const [existing, all] = await Promise.all([
      this.prisma.stockRoute.findMany({ where: { companyId, systemKey: { not: null } }, select: { id: true, systemKey: true, isActive: true } }),
      this.prisma.warehouse.findMany({ where: { tenantId, companyId, isActive: true }, select: { id: true, code: true, resupplyFromIds: true }, orderBy: { code: 'asc' } }),
    ]);
    const resupply = all.flatMap((to) =>
      to.resupplyFromIds.flatMap((id) => {
        const from = all.find((w) => w.id === id);
        return from ? [{ systemKey: `RESUPPLY:${to.id}:${from.id}`, name: `${to.code}: Supply from ${from.code}`, sequence: 8, forProduct: true, forCategory: true, forWarehouse: false, forSale: true }] : [];
      }),
    );
    const wanted = [...SYSTEM_ROUTES, ...resupply];
    const missing = wanted.filter((w) => !existing.some((e) => e.systemKey === w.systemKey));
    if (missing.length) await this.prisma.stockRoute.createMany({ data: missing.map((m) => ({ ...m, tenantId, companyId })), skipDuplicates: true });
    const changed = (active: boolean) => existing.filter((e) => e.systemKey!.startsWith('RESUPPLY') && e.isActive !== active && resupply.some((r) => r.systemKey === e.systemKey) === active).map((e) => e.id);
    for (const active of [true, false]) {
      const ids = changed(active);
      if (ids.length) await this.prisma.stockRoute.updateMany({ where: { id: { in: ids } }, data: { isActive: active } });
    }
  }

  async list(actor: InventoryActor, q: QueryStockRoutesDto): Promise<PaginatedResult<StockRouteListItemDto>> {
    await this.ensureDefaults(actor);
    const page = q.page ?? 1;
    const limit = q.limit ?? 50;
    const where: Prisma.StockRouteWhereInput = { tenantId: actor.tenantId, companyId: actor.companyId, ...(q.includeInactive ? {} : { isActive: true }), ...(q.search?.trim() ? { name: { contains: q.search.trim(), mode: 'insensitive' } } : {}) };
    const [total, rows] = await Promise.all([
      this.prisma.stockRoute.count({ where }),
      this.prisma.stockRoute.findMany({ where, include: routeInclude, orderBy: [{ sequence: 'asc' }, { name: 'asc' }], skip: (page - 1) * limit, take: limit }),
    ]);
    const builtIn = await this.builtInRules(actor, rows);
    return { items: rows.map((r) => this.toListDto(r, builtIn)), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async get(actor: InventoryActor, id: string): Promise<StockRouteDetailDto> {
    const row = await this.prisma.stockRoute.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: routeInclude });
    if (!row) throw new NotFoundException('Route not found');
    const [products, categories, warehouses, builtIn] = await Promise.all([
      this.prisma.product.findMany({ where: { companyId: actor.companyId, stockRoutes: { some: { routeId: id } } }, select: { id: true, name: true, internalReference: true }, orderBy: { name: 'asc' }, take: 200 }),
      this.prisma.productCategory.findMany({ where: { companyId: actor.companyId, stockRoutes: { some: { routeId: id } } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.warehouse.findMany({ where: { companyId: actor.companyId, stockRoutes: { some: { routeId: id } } }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } }),
      this.builtInRules(actor, [row]),
    ]);
    return { ...this.toListDto(row, builtIn), products: products.map((p) => ({ id: p.id, name: p.name, sku: p.internalReference })), categories, warehouses };
  }

  async options(actor: InventoryActor, place: 'product' | 'category' | 'warehouse' | 'sale'): Promise<StockRouteOptionDto[]> {
    await this.ensureDefaults(actor);
    const flag = { product: { forProduct: true }, category: { forCategory: true }, warehouse: { forWarehouse: true }, sale: { forSale: true } }[place];
    const rows = await this.prisma.stockRoute.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, ...flag }, orderBy: [{ sequence: 'asc' }, { name: 'asc' }], select: { id: true, name: true, systemKey: true } });
    return rows.map((r) => ({ id: r.id, name: r.name, kind: kindOf(r.systemKey) }));
  }

  async create(actor: InventoryActor, dto: SaveStockRouteDto): Promise<StockRouteDetailDto> {
    const { rules, uses, ...data } = await this.validated(actor, dto);
    if (rules.length === 0) throw new BadRequestException('Add at least one rule: without rules a route does nothing');
    const created = await this.prisma.stockRoute.create({
      data: { ...data, tenantId: actor.tenantId, companyId: actor.companyId, rules: { create: rules.map((r) => ({ ...r, tenantId: actor.tenantId, companyId: actor.companyId })) }, uses: { create: uses.map((u) => ({ ...u, companyId: actor.companyId })) } },
      select: { id: true },
    });
    await this.log(actor, 'inventory.route.created', created.id, { name: data.name, rules: rules.length });
    return this.get(actor, created.id);
  }

  async update(actor: InventoryActor, id: string, dto: SaveStockRouteDto): Promise<StockRouteDetailDto> {
    const existing = await this.owned(actor, id);
    const { rules, uses, ...data } = await this.validated(actor, dto);
    if (!existing.systemKey && rules.length === 0) throw new BadRequestException('Add at least one rule: without rules a route does nothing');
    await this.prisma.$transaction(async (tx) => {
      // A built-in route keeps its rules and, when it comes from a warehouse setting, follows that setting
      await tx.stockRoute.update({ where: { id }, data: kindOf(existing.systemKey) === 'RESUPPLY' ? { ...data, isActive: undefined } : data });
      if (!existing.systemKey) {
        await tx.stockRule.deleteMany({ where: { routeId: id } });
        await tx.stockRule.createMany({ data: rules.map((r) => ({ ...r, routeId: id, tenantId: actor.tenantId, companyId: actor.companyId })) });
      }
      // Products that were left out keep the route: a page that shows only the first of them cannot drop the others
      await tx.stockRouteUse.deleteMany({ where: { routeId: id, ...(dto.productIds || !dto.forProduct ? {} : { productId: null }) } });
      await tx.stockRouteUse.createMany({ data: uses.map((u) => ({ ...u, routeId: id, companyId: actor.companyId })) });
    });
    await this.log(actor, 'inventory.route.updated', id, { name: data.name, rules: rules.length });
    return this.get(actor, id);
  }

  async remove(actor: InventoryActor, id: string): Promise<{ deleted: true }> {
    const existing = await this.owned(actor, id);
    if (existing.systemKey) throw new BadRequestException('A built-in route cannot be deleted. Archive it instead');
    await this.prisma.stockRoute.delete({ where: { id } });
    await this.log(actor, 'inventory.route.deleted', id, { name: existing.name });
    return { deleted: true };
  }

  async productRoutes(actor: InventoryActor, productId: string, preview?: string[]): Promise<ProductRoutesDto> {
    const product = await this.prisma.product.findFirst({ where: { id: productId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true, categoryId: true, isDropship: true, productType: true } });
    if (!product) throw new NotFoundException('Product not found');
    const [options, uses, categories] = await Promise.all([
      this.options(actor, 'product'),
      this.prisma.stockRouteUse.findMany({ where: { companyId: actor.companyId, productId }, select: { routeId: true } }),
      this.categoriesAbove(this.prisma, actor.companyId, [product.categoryId]),
    ]);
    const viaCategory = await this.prisma.stockRouteUse.findMany({ where: { companyId: actor.companyId, categoryId: { in: categories.get(product.categoryId ?? '') ?? [] }, route: { isActive: true } }, select: { route: { select: { id: true, name: true, systemKey: true } }, category: { select: { name: true } } } });
    const chosen = preview ?? uses.map((u) => u.routeId);
    return {
      routes: options.filter((o) => uses.some((u) => u.routeId === o.id)),
      inherited: viaCategory.map((u) => ({ id: u.route.id, name: u.route.name, kind: kindOf(u.route.systemKey), categoryName: u.category!.name })),
      options,
      flows: product.productType === 'GOODS' ? await this.flows(actor, product, chosen) : [],
    };
  }

  async setProductRoutes(actor: InventoryActor, productId: string, routeIds: string[]): Promise<ProductRoutesDto> {
    await this.productRoutes(actor, productId, []);
    const ids = Array.from(new Set(routeIds));
    if ((await this.prisma.stockRoute.count({ where: { id: { in: ids }, tenantId: actor.tenantId, companyId: actor.companyId, forProduct: true } })) !== ids.length) throw new BadRequestException('A route was not found, or it cannot be chosen on products');
    await this.prisma.$transaction([
      this.prisma.stockRouteUse.deleteMany({ where: { productId, companyId: actor.companyId } }),
      this.prisma.stockRouteUse.createMany({ data: ids.map((routeId) => ({ routeId, productId, companyId: actor.companyId })) }),
    ]);
    await this.log(actor, 'inventory.product_routes.updated', productId, { routeIds: ids });
    return this.productRoutes(actor, productId);
  }

  /** How one product would reach the customer from each warehouse, with the given routes on it */
  private async flows(actor: InventoryActor, product: { id: string; isDropship: boolean }, routeIds: string[]): Promise<ProductFlowDto[]> {
    // shortcut: 50 warehouses in the preview, page it when a company has more
    const all = await this.prisma.warehouse.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, stockLocationId: { not: null } }, select: { id: true, code: true }, orderBy: { code: 'asc' }, take: 50 });
    const flows: ProductFlowDto[] = [];
    for (const { id, code } of all) {
      const base = { warehouseId: id, warehouseCode: code, action: null, waits: false, problem: null };
      if (product.isDropship) {
        flows.push({ ...base, action: 'DROPSHIP', waits: true, stops: [{ kind: 'vendor', label: 'Vendor' }, { kind: 'customer', label: 'Customer' }] });
        continue;
      }
      const planner = await this.planner(this.prisma, actor, id, [{ productId: product.id }], new Map([[product.id, routeIds]]));
      const plan = planner?.plan({ productId: product.id });
      if (!planner || !plan || 'error' in plan) {
        flows.push({ ...base, stops: [], problem: plan && 'error' in plan ? plan.error : 'the warehouse has no stock location' });
        continue;
      }
      const wh = planner.warehouse;
      // What is bought into the stock passes the reception steps of the warehouse first
      const before = plan.action === 'BUY' && plan.locationId === wh.stockLocationId ? (routeSteps('purchase', wh, { sourceLocationId: '', destinationLocationId: '' }) ?? []).slice(0, -1).map((s) => s.to) : [];
      const places = [...before, plan.locationId, ...plan.steps.slice(0, -1).map((s) => s.to)];
      const names = new Map((await this.prisma.stockLocation.findMany({ where: { id: { in: places } }, select: { id: true, code: true } })).map((l) => [l.id, l.code]));
      flows.push({
        ...base,
        action: plan.action,
        waits: plan.waits,
        stops: [
          ...(plan.action === 'BUY' ? [{ kind: 'vendor' as const, label: 'Vendor' }] : plan.action === 'MANUFACTURE' ? [{ kind: 'production' as const, label: 'Production' }] : []),
          ...places.map((p) => ({ kind: 'location' as const, label: names.get(p) ?? p })),
          { kind: 'customer', label: 'Customer' },
        ],
      });
    }
    return flows;
  }

  /**
   * Works out how sold goods reach the customer. Order of importance (Odoo): the route of the line, those of the product, of its
   * category and of the warehouse, then the standard steps. Null when the company has no warehouse to ship from.
   * `orderWarehouseId` null: the order names no warehouse, it then ships in one step from the default one.
   */
  async planner(db: Db, scope: Scope, orderWarehouseId: string | null, lines: RoutedLine[], preview?: Map<string, string[]>): Promise<Planner | null> {
    const { tenantId, companyId } = scope;
    const places = await this.warehouses.resolveOperationLocations(db, tenantId, companyId, 'DELIVERY', { warehouseId: orderWarehouseId }).catch((err) => {
      if (err instanceof BadRequestException) return null;
      throw err;
    });
    if (!places?.warehouseId) return null;
    const row = await db.warehouse.findFirst({ where: { id: orderWarehouseId ?? places.warehouseId, companyId }, select: warehouseSelect });
    if (!row) return null;
    const single = !orderWarehouseId || !routeSteps('sales', row, places);
    const wh = single ? { ...row, stockLocationId: places.sourceLocationId, deliverySteps: 'ship_only', ...(orderWarehouseId ? {} : { receptionSteps: 'one_step' }) } : row;
    const customer = places.destinationLocationId;
    const standard: RouteStep[] = (single ? null : routeSteps('sales', wh, places)) ?? [{ type: 'DELIVERY', from: places.sourceLocationId, to: customer, label: 'Pengiriman pelanggan' }];
    const routes = await this.load(db, scope, wh, customer, lines, preview);
    const standardRules = stepRules(standard);
    return {
      warehouse: wh,
      plan: (line) => {
        const own = line.fromStock ? [] : routes.ofLine(line);
        // Nothing but the standard steps: the usual case
        if (own.length === 0 && routes.ofWarehouse.length === 0) return { key: null, steps: standard, action: null, waits: false, locationId: standard[0]!.from };
        const make = { routeId: null, from: null, to: wh.stockLocationId!, supply: 'STOCK' as const };
        const usual: RouteRule[] = routes.made.has(line.productId) ? [{ ...make, action: 'MANUFACTURE' }] : routes.bought.has(line.productId) ? [{ ...make, action: 'BUY' }] : [];
        const plan = planSupply({ customer, warehouseId: wh.id, sources: [...own, routes.ofWarehouse, standardRules, usual], standard, parents: routes.parents, labelOf: (id) => routes.codes.get(id) ?? 'the customer' });
        if ('error' in plan && plan.at === wh.stockLocationId && !routes.bought.has(line.productId)) return { error: 'it has no vendor and no bill of materials. Add a vendor price, or ship it from stock' };
        if (!('error' in plan) && plan.action === 'BUY' && !routes.bought.has(line.productId)) return { error: routes.canBuy ? 'it has no vendor. Add a vendor price on the product, or ship it from stock' : 'the Purchase module is not installed' };
        if (!('error' in plan) && plan.action === 'MANUFACTURE' && !routes.made.has(line.productId)) return { error: 'it has no bill of materials' };
        return plan;
      },
    };
  }

  /** The rule that sends each product on from where it arrived, if its routes have one. `null`: no route has push rules at all */
  async pushes(db: Db, scope: Scope, warehouseId: string | null, productIds: string[]): Promise<((productId: string, locationId: string) => RouteRule | null) | null> {
    const has = await db.stockRule.count({ where: { companyId: scope.companyId, action: { in: ['PUSH', 'PULL_PUSH'] }, route: { isActive: true, uses: { some: {} } } } });
    if (has === 0) return null;
    const routes = await this.load(db, scope, warehouseId ? { id: warehouseId } : null, '', productIds.map((productId) => ({ productId })));
    return (productId, locationId) => pushRuleFrom(locationId, [...routes.ofLine({ productId }), routes.ofWarehouse], routes.parents, warehouseId);
  }

  /** The rules the lines and their warehouse follow. `preview` replaces the routes set on a product. */
  private async load(db: Db, scope: Scope, warehouse: (Partial<RouteWarehouse> & { id: string }) | null, customer: string, lines: RoutedLine[], preview?: Map<string, string[]>) {
    const { companyId } = scope;
    const productIds = Array.from(new Set(lines.map((l) => l.productId)));
    const products = await db.product.findMany({ where: { id: { in: productIds }, companyId }, select: { id: true, categoryId: true } });
    const above = await this.categoriesAbove(db, companyId, products.map((p) => p.categoryId));
    const lineRoutes = lines.flatMap((l) => (l.routeId ? [l.routeId] : []));
    const uses = await db.stockRouteUse.findMany({
      where: { companyId, OR: [{ productId: { in: productIds } }, { categoryId: { in: Array.from(new Set(Array.from(above.values()).flat())) } }, ...(warehouse ? [{ warehouseId: warehouse.id }] : [])] },
      select: { routeId: true, productId: true, categoryId: true, warehouseId: true },
    });
    const previewed = preview ? Array.from(preview.values()).flat() : [];
    const empty = { ofLine: () => [] as RouteRule[][], ofWarehouse: [] as RouteRule[], parents: new Map<string, string | null>(), codes: new Map<string, string>(), made: new Set<string>(), bought: new Set<string>(), canBuy: true };
    if (uses.length === 0 && lineRoutes.length === 0 && previewed.length === 0) return empty;

    const [routes, locations, warehouses, transit, made, purchase, prices] = await Promise.all([
      db.stockRoute.findMany({ where: { companyId, isActive: true, id: { in: [...uses.map((u) => u.routeId), ...lineRoutes, ...previewed] } }, orderBy: [{ sequence: 'asc' }, { name: 'asc' }], select: { id: true, systemKey: true, rules: { select: ruleSelect, orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }] } } }),
      db.stockLocation.findMany({ where: { companyId }, select: { id: true, parentId: true, code: true } }),
      db.warehouse.findMany({ where: { companyId, isActive: true }, select: { id: true, stockLocationId: true } }),
      this.warehouses.interWarehouseTransit(db, scope.tenantId, companyId),
      this.production.makes(db, scope, productIds),
      db.moduleInstallation.count({ where: { tenantId: scope.tenantId, moduleId: 'purchase', status: 'INSTALLED' } }),
      db.vendorProductPrice.findMany({ where: { companyId, isActive: true, productId: { in: productIds }, vendor: { isActive: true } }, select: { productId: true }, distinct: ['productId'] }),
    ]);
    const places = { customer, transit, stockOf: new Map(warehouses.map((w) => [w.id, w.stockLocationId])) };
    const rulesOf = new Map(
      routes.map((r) => [
        r.id,
        r.systemKey
          ? warehouse?.deliverySteps ? systemRules({ id: r.id, systemKey: r.systemKey }, warehouse as RouteWarehouse, places) : []
          : r.rules.map((x): RouteRule => ({ routeId: x.routeId, action: x.action, from: x.sourceLocationId, to: x.destinationLocationId, supply: x.supply, operationTypeId: x.operationTypeId, leadDays: x.leadDays, isAutomatic: x.isAutomatic, warehouseId: x.warehouseId })),
      ]),
    );
    // `routes` is sorted by sequence, so the rules of the first route come first
    const rules = (ids: Set<string>) => routes.filter((r) => ids.has(r.id)).flatMap((r) => rulesOf.get(r.id)!);
    return {
      ofLine: (line: RoutedLine): RouteRule[][] => {
        const category = products.find((p) => p.id === line.productId)?.categoryId;
        const own = preview?.get(line.productId) ?? uses.filter((u) => u.productId === line.productId).map((u) => u.routeId);
        const inherited = uses.filter((u) => u.categoryId && category && above.get(category)?.includes(u.categoryId)).map((u) => u.routeId);
        return [rules(new Set(line.routeId ? [line.routeId] : [])), rules(new Set(own)), rules(new Set(inherited))].filter((r) => r.length > 0);
      },
      ofWarehouse: warehouse ? rules(new Set(uses.filter((u) => u.warehouseId === warehouse.id).map((u) => u.routeId))) : [],
      parents: new Map(locations.map((l) => [l.id, l.parentId])),
      codes: new Map(locations.map((l) => [l.id, l.code])),
      made,
      bought: purchase ? new Set(prices.map((p) => p.productId)) : new Set<string>(),
      canBuy: purchase > 0,
    };
  }

  /** A category follows the routes of the categories above it: each given one with its ancestors */
  private async categoriesAbove(db: Db, companyId: string, ids: Array<string | null>): Promise<Map<string, string[]>> {
    const wanted = Array.from(new Set(ids.filter((v): v is string => Boolean(v))));
    if (wanted.length === 0) return new Map();
    const all = new Map((await db.productCategory.findMany({ where: { companyId }, select: { id: true, parentId: true } })).map((c) => [c.id, c.parentId]));
    return new Map(
      wanted.map((id) => {
        const chain: string[] = [];
        for (let at: string | null | undefined = id; at && !chain.includes(at); at = all.get(at)) chain.push(at);
        return [id, chain];
      }),
    );
  }

  private async owned(actor: InventoryActor, id: string) {
    const row = await this.prisma.stockRoute.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true, name: true, systemKey: true } });
    if (!row) throw new NotFoundException('Route not found');
    return row;
  }

  private async validated(actor: InventoryActor, dto: SaveStockRouteDto) {
    const [productIds, categoryIds, warehouseIds] = [dto.forProduct ? dto.productIds : [], dto.forCategory ? dto.categoryIds : [], dto.forWarehouse ? dto.warehouseIds : []].map((ids) => Array.from(new Set(ids ?? []))) as [string[], string[], string[]];
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
    const [products, categories] = await Promise.all([this.prisma.product.count({ where: { ...scope, id: { in: productIds } } }), this.prisma.productCategory.count({ where: { ...scope, id: { in: categoryIds } } })]);
    if (products !== productIds.length || categories !== categoryIds.length) throw new BadRequestException('A product or category was not found in the active company');
    await assertOwned(this.prisma, scope, { warehouse: [...warehouseIds, ...(dto.rules ?? []).map((r) => r.warehouseId)] });
    return {
      name: dto.name.trim(),
      sequence: dto.sequence ?? 10,
      isActive: dto.isActive ?? true,
      forProduct: dto.forProduct ?? false,
      forCategory: dto.forCategory ?? false,
      forWarehouse: dto.forWarehouse ?? false,
      forSale: dto.forSale ?? false,
      rules: await this.validatedRules(actor, dto.rules ?? []),
      uses: [...productIds.map((productId) => ({ productId })), ...categoryIds.map((categoryId) => ({ categoryId })), ...warehouseIds.map((warehouseId) => ({ warehouseId }))],
    };
  }

  private async validatedRules(actor: InventoryActor, rules: StockRulePayloadDto[]) {
    const ids = Array.from(new Set(rules.flatMap((r) => [r.sourceLocationId, r.destinationLocationId]).filter((v): v is string => Boolean(v))));
    const [locations, types] = await Promise.all([
      this.prisma.stockLocation.findMany({ where: { id: { in: ids }, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true }, select: { id: true, type: true } }),
      this.prisma.operationTypeConfig.findMany({ where: { id: { in: rules.flatMap((r) => r.operationTypeId ?? []) }, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true }, select: { id: true, type: true } }),
    ]);
    const typeOf = new Map(locations.map((l) => [l.id, l.type]));
    const ours = (t?: StockLocationType) => Boolean(t && OWNED_LOCATION_TYPES.includes(t));
    return rules.map((r, i) => {
      const no = `Rule ${i + 1}`;
      const ordered = r.action === 'BUY' || r.action === 'MANUFACTURE';
      const [from, to] = [ordered ? undefined : typeOf.get(r.sourceLocationId ?? ''), typeOf.get(r.destinationLocationId)];
      if (!to || (!ordered && !from)) throw new BadRequestException(`${no}: choose where the goods come from and where they go`);
      if (!ordered && r.sourceLocationId === r.destinationLocationId) throw new BadRequestException(`${no}: the goods have to go to another location`);
      if ((!ordered && !ours(from)) || !(ours(to) || (to === 'CUSTOMER' && r.action === 'PULL'))) throw new BadRequestException(`${no}: a rule moves goods between your own locations; only a pull rule can end at the customer`);
      const type = ordered ? null : types.find((t) => t.id === r.operationTypeId);
      if (r.operationTypeId && !ordered && type?.type !== (to === 'CUSTOMER' ? 'DELIVERY' : 'INTERNAL_TRANSFER')) throw new BadRequestException(`${no}: the operation type has to be ${to === 'CUSTOMER' ? 'a delivery' : 'an internal transfer'} type`);
      return {
        sequence: (i + 1) * 10,
        action: r.action,
        sourceLocationId: ordered ? null : r.sourceLocationId!,
        destinationLocationId: r.destinationLocationId,
        operationTypeId: type?.id ?? null,
        supply: r.action === 'PULL' || r.action === 'PULL_PUSH' ? (r.supply ?? 'STOCK') : ('STOCK' as const),
        leadDays: ordered ? 0 : (r.leadDays ?? 0),
        isAutomatic: r.action === 'PUSH' && Boolean(r.isAutomatic),
        warehouseId: r.warehouseId ?? null,
      };
    });
  }

  /** What the built-in routes of the list do today in every warehouse */
  private async builtInRules(actor: InventoryActor, rows: RouteRow[]): Promise<Map<string, StockRuleDto[]>> {
    const builtIn = rows.filter((r) => r.systemKey);
    if (builtIn.length === 0) return new Map();
    const { tenantId, companyId } = actor;
    const [virtual, transit, warehouses, locations] = await Promise.all([
      this.warehouses.ensureVirtualLocations(this.prisma, tenantId, companyId),
      this.warehouses.interWarehouseTransit(this.prisma, tenantId, companyId),
      this.prisma.warehouse.findMany({ where: { tenantId, companyId, isActive: true }, select: warehouseSelect, orderBy: { code: 'asc' } }),
      this.prisma.stockLocation.findMany({ where: { companyId }, select: { id: true, code: true } }),
    ]);
    const code = new Map(locations.map((l) => [l.id, l.code]));
    const places = { customer: virtual.CUSTOMER, transit, stockOf: new Map(warehouses.map((w) => [w.id, w.stockLocationId])) };
    return new Map(
      builtIn.map((r) => [
        r.id,
        warehouses.flatMap((wh) =>
          systemRules({ id: r.id, systemKey: r.systemKey! }, wh, places).map((x, i): StockRuleDto => ({
            id: null, sequence: i, action: x.action, supply: x.supply, leadDays: 0, isAutomatic: false, operationTypeId: null, operationTypeName: null,
            sourceLocationId: x.from, sourceLocationCode: x.from ? (code.get(x.from) ?? null) : null, destinationLocationId: x.to, destinationLocationCode: code.get(x.to) ?? '', warehouseId: wh.id, warehouseCode: wh.code,
          })),
        ),
      ]),
    );
  }

  private toListDto(r: RouteRow, builtIn: Map<string, StockRuleDto[]>): StockRouteListItemDto {
    return {
      id: r.id,
      name: r.name,
      sequence: r.sequence,
      isActive: r.isActive,
      kind: kindOf(r.systemKey),
      forProduct: r.forProduct,
      forCategory: r.forCategory,
      forWarehouse: r.forWarehouse,
      forSale: r.forSale,
      productCount: r.uses.filter((u) => u.productId).length,
      categoryCount: r.uses.filter((u) => u.categoryId).length,
      warehouseCount: r.uses.filter((u) => u.warehouseId).length,
      rules:
        builtIn.get(r.id) ??
        r.rules.map((x) => ({
          id: x.id, sequence: x.sequence, action: x.action, supply: x.supply, leadDays: x.leadDays, isAutomatic: x.isAutomatic, operationTypeId: x.operationTypeId, operationTypeName: x.operationType?.name ?? null,
          sourceLocationId: x.sourceLocationId, sourceLocationCode: x.sourceLocation?.code ?? null, destinationLocationId: x.destinationLocationId, destinationLocationCode: x.destinationLocation.code, warehouseId: x.warehouseId, warehouseCode: x.warehouse?.code ?? null,
        })),
    };
  }

  private log(actor: InventoryActor, action: string, entityId: string, payload: Prisma.InputJsonObject): Promise<void> {
    return this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'StockRoute', entityId, payload });
  }
}
