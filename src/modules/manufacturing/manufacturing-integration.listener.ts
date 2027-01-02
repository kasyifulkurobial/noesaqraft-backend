import { HttpException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { addDays, localDay } from '../../common/module-support';
import { PrismaService } from '../../core/prisma/prisma.service';
import { DomainEventsService, OrderLifecycleEvent, OrderOperationEvent } from '../../core/events/domain-events.service';
import type { ModuleActor } from '../../core/modules/module-active.guard';
import { KitRecipeService } from '../../core/events/kit-recipe.service';
import { ProductionSupplyService, type ProductionNeed, type ProductionOutput } from '../../core/events/production-supply.service';
import { ZERO, fromBaseQuantity, toBaseQuantity } from '../inventory/inventory.constants';
import { explodeKits, kitRecipes } from './bom-explosion';
import { ProductionsService } from './productions.service';

const MODULE_ID = 'manufacturing';
type Db = Prisma.TransactionClient | PrismaService;
type Scope = { tenantId: string; companyId: string };

/**
 * Make to order: a confirmed sales order for a product whose bill of materials is flagged "make to order", or whose route makes it
 * on order, opens a draft manufacturing order for the quantity sold. Sales never imports Manufacturing: this listens to the sales events, and
 * does nothing while the module is not installed for the tenant. One order per sales line (the origin key), so a repeated
 * event never doubles it; cancelling the sales order cancels the orders that have not started.
 */
@Injectable()
export class ManufacturingIntegrationListener implements OnModuleInit {
  private readonly logger = new Logger(ManufacturingIntegrationListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventsService,
    private readonly productions: ProductionsService,
    private readonly kits: KitRecipeService,
    private readonly supply: ProductionSupplyService,
  ) {}

  onModuleInit(): void {
    this.events.on('sales.order.confirmed', (e) => this.onConfirmed(e));
    this.events.on('sales.order.cancelled', (e) => this.onCancelled(e));
    this.events.on('order.lines-updated', (e) => this.onLinesUpdated(e));
    this.kits.register(async (db, scope, productIds) => ((await this.installed(scope.tenantId)) ? kitRecipes(db, scope, productIds) : new Map()));
    this.supply.register({
      makes: async (db, scope, productIds) => {
        if (!(await this.installed(scope.tenantId))) return new Set();
        const boms = await db.mrpBom.findMany({ where: { tenantId: scope.tenantId, companyId: scope.companyId, isActive: true, type: 'NORMAL', productId: { in: productIds } }, select: { productId: true }, distinct: ['productId'] });
        return new Set(boms.map((b) => b.productId));
      },
      made: async (db, scope, orderId) => {
        const made = new Map<string, Prisma.Decimal>();
        for (const p of await this.madeFor(db, scope, orderId)) {
          const key = `${p.salesOrderLineId}|${p.productId}`;
          made.set(key, (made.get(key) ?? new Prisma.Decimal(0)).add(toBaseQuantity(p.producedQuantity, p.uom.conversionFactor, p.product.baseUom.conversionFactor)));
        }
        return made;
      },
      orders: async (db, scope, orderId) =>
        (await this.madeFor(db, scope, orderId))
          .filter((p) => p.status !== 'CANCELLED')
          .map((p) => ({ id: p.id, number: p.number, status: p.status, productId: p.productId, salesOrderLineId: p.salesOrderLineId, expectedAt: p.finishedAt ?? p.scheduledDate })),
      documents: async (db, scope, ids) =>
        (await db.mrpProduction.findMany({ where: { tenantId: scope.tenantId, companyId: scope.companyId, id: { in: ids } }, select: { id: true, number: true, productId: true, uomId: true, quantity: true, status: true } }))
          .map(({ status, ...p }) => ({ ...p, isOpen: status === 'CONFIRMED' || status === 'IN_PROGRESS' })),
      needs: (db, scope, of) => this.needs(db, scope, 'ids' in of ? { id: { in: of.ids } } : { components: { some: { productId: { in: of.productIds } } } }),
      outputs: (db, scope, ids) => this.outputs(db, scope, ids),
      lock: async (tx, scope, ids) => {
        await tx.$queryRaw`SELECT id FROM mod_mrp_productions WHERE id IN (${Prisma.join(ids)}) AND "companyId" = ${scope.companyId} ORDER BY id FOR UPDATE`;
      },
      hold: (tx, actor, id, change) => this.productions.hold(tx, actor, id, change),
    });
  }

  private async needs(db: Db, { tenantId, companyId }: Scope, which: Prisma.MrpProductionWhereInput): Promise<ProductionNeed[]> {
    if (!(await this.installed(tenantId))) return [];
    const rows = await db.mrpProduction.findMany({
      where: { tenantId, companyId, status: { in: ['CONFIRMED', 'IN_PROGRESS'] }, ...which },
      select: { id: true, number: true, status: true, scheduledDate: true, componentLocationId: true, components: { select: { productId: true, plannedQuantity: true, uom: { select: { conversionFactor: true } }, product: { select: { baseUom: { select: { conversionFactor: true } } } } } } },
      orderBy: { scheduledDate: 'asc' },
      take: 200,
    });
    const held = await db.stockHold.groupBy({ by: ['sourceId', 'productId'], where: { companyId, sourceId: { in: rows.map((r) => r.id) } }, _sum: { baseQuantity: true } });
    return rows.map((r) => {
      const need = new Map<string, Prisma.Decimal>();
      for (const c of r.components) need.set(c.productId, (need.get(c.productId) ?? ZERO).add(toBaseQuantity(c.plannedQuantity, c.uom.conversionFactor, c.product.baseUom.conversionFactor)));
      return {
        id: r.id,
        number: r.number,
        status: r.status,
        scheduledAt: r.scheduledDate,
        locationId: r.componentLocationId,
        components: Array.from(need, ([productId, quantity]) => ({ productId, need: quantity, held: held.find((h) => h.sourceId === r.id && h.productId === productId)?._sum.baseQuantity ?? ZERO })),
      };
    });
  }

  private async outputs(db: Db, { tenantId, companyId }: Scope, ids: string[]): Promise<ProductionOutput[]> {
    const factors = { uom: { select: { conversionFactor: true } }, product: { select: { baseUom: { select: { conversionFactor: true } } } } } as const;
    const rows = await db.mrpProduction.findMany({
      where: { tenantId, companyId, id: { in: ids } },
      select: { id: true, number: true, status: true, productId: true, quantity: true, producedQuantity: true, scheduledDate: true, finishedAt: true, finishedLocationId: true, produceOperationId: true, originKey: true, backorderOfId: true, ...factors, byProducts: { select: { productId: true, plannedQuantity: true, producedQuantity: true, ...factors } } },
    });
    const result: ProductionOutput[] = [];
    for (const r of rows) {
      const done = r.status === 'DONE';
      const saleLineId = await this.productions.saleLineOf(db, r);
      const goods = new Map<string, Prisma.Decimal>();
      for (const g of [{ ...r, plannedQuantity: r.quantity }, ...r.byProducts]) goods.set(g.productId, (goods.get(g.productId) ?? ZERO).add(toBaseQuantity(done ? g.producedQuantity : g.plannedQuantity, g.uom.conversionFactor, g.product.baseUom.conversionFactor)));
      result.push({
        id: r.id,
        number: r.number,
        status: r.status,
        expectedAt: r.finishedAt ?? r.scheduledDate,
        locationId: r.finishedLocationId,
        operationId: r.produceOperationId,
        forSale: saleLineId !== null && (await db.stockSupply.count({ where: { salesOrderLineId: saleLineId, productId: r.productId, waits: true } })) > 0,
        goods: Array.from(goods, ([productId, quantity]) => ({ productId, quantity })),
      });
    }
    return result;
  }

  /** The manufacturing orders of a sale, the ones that continue a partly finished order included */
  private async madeFor(db: Db, { tenantId, companyId }: Scope, orderId: string) {
    const select = { id: true, number: true, status: true, version: true, productId: true, bomId: true, quantity: true, producedQuantity: true, componentLocationId: true, finishedLocationId: true, scheduledDate: true, finishedAt: true, notes: true, originKey: true, uom: { select: { conversionFactor: true } }, product: { select: { baseUom: { select: { conversionFactor: true } } } } } satisfies Prisma.MrpProductionSelect;
    const first = await db.mrpProduction.findMany({ where: { tenantId, companyId, originKey: { startsWith: `so:${orderId}:` } }, select, orderBy: { createdAt: 'asc' } });
    const result = first.map((p) => ({ ...p, salesOrderLineId: p.originKey!.split(':')[2]! }));
    for (let from = result; from.length > 0;) {
      const next = await db.mrpProduction.findMany({ where: { tenantId, companyId, backorderOfId: { in: from.map((p) => p.id) } }, select: { ...select, backorderOfId: true }, orderBy: { createdAt: 'asc' } });
      from = next.map((p) => ({ ...p, salesOrderLineId: from.find((x) => x.id === p.backorderOfId)!.salesOrderLineId }));
      result.push(...from);
    }
    return result;
  }

  private actor(e: OrderLifecycleEvent): ModuleActor {
    return { tenantId: e.tenantId, companyId: e.companyId, userId: e.userId, can: () => true };
  }

  private async installed(tenantId: string): Promise<boolean> {
    const row = await this.prisma.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId, moduleId: MODULE_ID } }, select: { status: true } });
    return row?.status === 'INSTALLED';
  }

  private async onConfirmed(e: OrderLifecycleEvent): Promise<void> {
    if (!(await this.installed(e.tenantId))) return;
    const order = await this.prisma.salesOrder.findFirst({
      where: { id: e.orderId, tenantId: e.tenantId, companyId: e.companyId },
      select: { documentNumber: true, warehouseId: true, deliveryDate: true, lines: { where: { lineType: 'PRODUCT', isOptional: false, isDropship: false, productId: { not: null } }, orderBy: { sequence: 'asc' }, select: { id: true, productId: true, quantity: true, uomId: true } } },
    });
    if (!order || order.lines.length === 0) return;
    const supplied = await this.makeSupplies(e, order);

    const warehouse = order.warehouseId
      ? await this.prisma.warehouse.findFirst({ where: { id: order.warehouseId, tenantId: e.tenantId, companyId: e.companyId, isActive: true }, select: { stockLocationId: true } })
      : await this.prisma.warehouse.findFirst({ where: { tenantId: e.tenantId, companyId: e.companyId, isActive: true, stockLocationId: { not: null } }, orderBy: { createdAt: 'asc' }, select: { stockLocationId: true } });
    const location = warehouse?.stockLocationId;
    if (!location) {
      this.logger.warn(`Sales order ${order.documentNumber}: no active warehouse, so no manufacturing order was opened`);
      return;
    }

    // What is made for a kit is its components
    const wanted: Array<{ key: string; productId: string; quantity: Prisma.Decimal; uomId: string | null }> = [];
    for (const line of order.lines) {
      const plain = { key: `so:${e.orderId}:${line.id}`, productId: line.productId!, quantity: line.quantity, uomId: line.uomId };
      const parts = line.uomId ? await explodeKits(this.prisma, e.tenantId, e.companyId, [{ componentId: line.productId!, quantity: line.quantity, uomId: line.uomId }]) : [];
      if (parts.length === 0 || parts.some((p) => p.componentId === line.productId)) wanted.push(plain);
      // (the start of the product id keeps the key within its column; it only has to differ within one line)
      else wanted.push(...parts.map((p) => ({ key: `${plain.key}:${p.componentId.slice(0, 8)}:${p.uomId.slice(0, 8)}`, productId: p.componentId, quantity: p.quantity, uomId: p.uomId })));
    }

    for (const line of wanted) {
      if (supplied.has(`${line.key.split(':')[2]}|${line.productId}`)) continue;
      const bom = await this.prisma.mrpBom.findFirst({
        where: { tenantId: e.tenantId, companyId: e.companyId, isActive: true, type: 'NORMAL', makeToOrder: true, productId: line.productId },
        orderBy: { createdAt: 'desc' },
        include: { uom: { select: { categoryId: true, conversionFactor: true } } },
      });
      if (!bom) continue;
      const key = line.key;
      if (await this.prisma.mrpProduction.count({ where: { companyId: e.companyId, originKey: key } })) continue;

      // The line may be sold in another unit than the recipe makes
      const lineUom = line.uomId ? await this.prisma.uom.findFirst({ where: { id: line.uomId }, select: { categoryId: true, conversionFactor: true } }) : null;
      if (lineUom && lineUom.categoryId !== bom.uom.categoryId) {
        this.logger.warn(`Sales order ${order.documentNumber}: the unit of a line does not match the recipe; skipped`);
        continue;
      }
      const quantity = lineUom ? line.quantity.mul(lineUom.conversionFactor).div(bom.uom.conversionFactor).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP) : line.quantity;
      await this.open(e, order, bom, quantity, location, location, key);
    }
  }

  private async open(e: OrderLifecycleEvent, order: { documentNumber: string; deliveryDate: Date | null }, bom: { id: string; productId: string; produceDays: number }, quantity: Prisma.Decimal, componentLocationId: string, finishedLocationId: string, key: string): Promise<void> {
    // Started in time for the promised date (Odoo: delivery date less the manufacturing lead time)
    const start = order.deliveryDate ? addDays(localDay(order.deliveryDate), -bom.produceDays) : localDay();
    const scheduledDate = [start, localDay()].sort()[1]!;
    try {
      await this.productions.create(this.actor(e), { productId: bom.productId, bomId: bom.id, quantity: Number(quantity), componentLocationId, finishedLocationId, scheduledDate, notes: `For sales order ${order.documentNumber}` }, { label: order.documentNumber, key });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return; // created by a concurrent event
      if (!(err instanceof HttpException)) throw err;
      this.logger.warn(`Sales order ${order.documentNumber}: manufacturing order not created: ${err.message}`);
    }
  }

  private async onLinesUpdated(e: OrderOperationEvent): Promise<void> {
    if (e.kind !== 'sales' || !(await this.installed(e.tenantId))) return;
    const order = await this.prisma.salesOrder.findFirst({ where: { id: e.orderId, tenantId: e.tenantId, companyId: e.companyId }, select: { documentNumber: true, deliveryDate: true } });
    if (order) await this.makeSupplies(e, order);
  }

  /**
   * What the routes of a sale make on order: the open orders are brought to the quantity that has to be made. More is an order of its
   * own, less shrinks or cancels the drafts (work that started goes on). Returns what is decided by a route, as `<line>|<product>`.
   */
  private async makeSupplies(e: OrderLifecycleEvent, order: { documentNumber: string; deliveryDate: Date | null }): Promise<Set<string>> {
    const scope = { tenantId: e.tenantId, companyId: e.companyId };
    const supplies = await this.prisma.stockSupply.findMany({
      where: { ...scope, salesOrderLine: { salesOrderId: e.orderId } },
      include: { warehouse: { select: { stockLocationId: true } }, product: { select: { baseUom: { select: { conversionFactor: true } } } } },
    });
    const made = supplies.some((s) => s.action === 'MANUFACTURE') ? await this.madeFor(this.prisma, scope, e.orderId) : [];
    for (const s of supplies) {
      if (s.action !== 'MANUFACTURE' || !s.warehouse.stockLocationId) continue;
      const baseFactor = s.product.baseUom.conversionFactor;
      const mine = made.filter((p) => p.salesOrderLineId === s.salesOrderLineId && p.productId === s.productId);
      const planned = (p: (typeof mine)[number]) => (p.status === 'CANCELLED' ? new Prisma.Decimal(0) : toBaseQuantity(p.status === 'DONE' ? p.producedQuantity : p.quantity, p.uom.conversionFactor, baseFactor));
      let missing = mine.reduce((rest, p) => rest.sub(planned(p)), s.orderQuantity);
      if (missing.gt(0)) {
        const bom = await this.prisma.mrpBom.findFirst({ where: { ...scope, isActive: true, type: 'NORMAL', productId: s.productId }, orderBy: { createdAt: 'desc' }, include: { uom: { select: { conversionFactor: true } } } });
        if (!bom) this.logger.warn(`Sales order ${order.documentNumber}: a product has no active bill of materials any more; no manufacturing order was opened`);
        else await this.open(e, order, bom, fromBaseQuantity(missing, bom.uom.conversionFactor, baseFactor), s.warehouse.stockLocationId, s.locationId, `so:${e.orderId}:${s.salesOrderLineId}:${s.productId.slice(0, 8)}:${mine.length + 1}`);
        continue;
      }
      for (const p of [...mine].reverse()) {
        if (missing.gte(0)) break;
        if (p.status !== 'DRAFT') continue;
        const left = planned(p).add(missing);
        try {
          if (left.lte(0)) await this.productions.cancel(this.actor(e), p.id, { version: p.version, reason: 'The sales order needs less' });
          else await this.productions.update(this.actor(e), p.id, { version: p.version, productId: p.productId, bomId: p.bomId, quantity: Number(fromBaseQuantity(left, p.uom.conversionFactor, baseFactor)), componentLocationId: p.componentLocationId, finishedLocationId: p.finishedLocationId, notes: p.notes ?? undefined });
          missing = Prisma.Decimal.min(left, 0);
        } catch (err) {
          if (!(err instanceof HttpException)) throw err;
          this.logger.warn(`Manufacturing order ${p.number} was not changed with its sales order: ${err.message}`);
        }
      }
    }
    return new Set(supplies.map((s) => `${s.salesOrderLineId}|${s.productId}`));
  }

  private async onCancelled(e: OrderLifecycleEvent): Promise<void> {
    if (!(await this.installed(e.tenantId))) return;
    const open = await this.prisma.mrpProduction.findMany({
      where: { tenantId: e.tenantId, companyId: e.companyId, originKey: { startsWith: `so:${e.orderId}:` }, status: { in: ['DRAFT', 'CONFIRMED'] } },
      select: { id: true, version: true },
    });
    for (const p of open) {
      try {
        await this.productions.cancel(this.actor(e), p.id, { version: p.version, reason: 'The sales order was cancelled' });
      } catch (err) {
        if (!(err instanceof HttpException)) throw err;
        this.logger.warn(`Manufacturing order ${p.id} was not cancelled with its sales order: ${err.message}`);
      }
    }
  }
}
