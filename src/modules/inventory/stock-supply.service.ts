import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { OperationSupplyDto } from '@nusa-erp/core-manifest';
import { ProductionSupplyService } from '../../core/events/production-supply.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { ZERO, toBaseQuantity } from './inventory.constants';
import { KitLinesService, type StockDemand } from './kit-lines.service';
import type { SupplyPlan } from './route-engine';
import { StockLedgerRepository } from './stock-ledger.repository';
import { StockRoutesService } from './stock-routes.service';

type Db = Prisma.TransactionClient | PrismaService;
type Scope = { tenantId: string; companyId: string };

const lineSelect = {
  id: true,
  productId: true,
  uomId: true,
  quantity: true,
  routeId: true,
  supplyRoute: true,
  uom: { select: { conversionFactor: true } },
  product: { select: { name: true, baseUom: { select: { conversionFactor: true } } } },
} satisfies Prisma.SalesOrderLineSelect;
type PlannedLine = Prisma.SalesOrderLineGetPayload<{ select: typeof lineSelect }>;

export const supplyKey = (l: { salesOrderLineId: string | null; productId: string }) => `${l.salesOrderLineId}|${l.productId}`;

/**
 * Goods bought or made for one sale (Odoo make to order). Which lines are supplied that way, and how much is ordered for them, is
 * decided when the sale is confirmed and kept, so a route changed later never changes an order that runs.
 */
@Injectable()
export class StockSupplyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly routes: StockRoutesService,
    private readonly kits: KitLinesService,
    private readonly ledger: StockLedgerRepository,
    private readonly production: ProductionSupplyService,
  ) {}

  /**
   * Decides what is ordered for the lines of a sale. `lineIds` null: the order is being confirmed, and a line that cannot be
   * supplied refuses it. Otherwise only those lines of a running order: a changed one follows its quantity, a new one is planned.
   */
  async planOrder(tx: Prisma.TransactionClient, scope: Scope, orderId: string, lineIds: string[] | null): Promise<void> {
    if ((await tx.moduleInstallation.count({ where: { tenantId: scope.tenantId, moduleId: 'inventory', status: 'INSTALLED' } })) === 0) return;
    const order = await tx.salesOrder.findFirstOrThrow({ where: { id: orderId, companyId: scope.companyId }, select: { warehouseId: true, deliveryDate: true } });
    const all = await tx.salesOrderLine.findMany({
      where: { salesOrderId: orderId, lineType: 'PRODUCT', isOptional: false, isDropship: false, product: { productType: 'GOODS' }, uomId: { not: null }, ...(lineIds ? { id: { in: lineIds } } : {}) },
      select: lineSelect,
      orderBy: { sequence: 'asc' },
    });
    if (!lineIds) await tx.stockSupply.deleteMany({ where: { salesOrderLine: { salesOrderId: orderId } } });
    if (all.length === 0) return;
    await this.kits.freeze(tx, scope, 'sales', all, !lineIds);
    const demands = await this.kits.demands(tx, 'sales', all);
    const rows = lineIds ? await tx.stockSupply.findMany({ where: { salesOrderLineId: { in: lineIds } } }) : [];
    const followed = lineIds ? await this.followQuantity(tx, scope, rows, demands) : new Set<string>();
    // A line that already goes through the warehouse keeps the way it was planned
    const moving = lineIds ? new Set((await tx.stockOperationLine.findMany({ where: { salesOrderLineId: { in: lineIds }, operation: { status: { not: 'CANCELLED' } } }, select: { salesOrderLineId: true, productId: true } })).map(supplyKey)) : new Set<string>();
    const open = demands.filter((d) => !followed.has(`${d.lineId}|${d.productId}`) && !moving.has(`${d.lineId}|${d.productId}`));
    if (open.length === 0) return;

    const planner = await this.routes.planner(tx, scope, order.warehouseId, this.routed(all, open));
    if (!planner) return;
    const free = new Map<string, Prisma.Decimal>();
    for (const d of open) {
      const line = all.find((l) => l.id === d.lineId)!;
      const plan = planner.plan(this.routedLine(line, d));
      if ('error' in plan) {
        if (lineIds) continue;
        const name = d.productId === line.productId ? line.product!.name : (await tx.product.findUniqueOrThrow({ where: { id: d.productId }, select: { name: true } })).name;
        throw new BadRequestException(`"${name}" cannot be supplied for this order: ${plan.error}.`);
      }
      if (!plan.action) continue;
      const leadDays = plan.steps.reduce((sum, s) => sum + (s.leadDays ?? 0), 0);
      await tx.stockSupply.create({
        data: {
          tenantId: scope.tenantId,
          companyId: scope.companyId,
          salesOrderLineId: d.lineId,
          productId: d.productId,
          action: plan.action,
          warehouseId: planner.warehouse.id,
          locationId: plan.locationId,
          demandQuantity: d.baseQuantity,
          orderQuantity: plan.waits ? d.baseQuantity : await this.shortage(tx, scope, free, plan.locationId, d.productId, d.baseQuantity),
          waits: plan.waits,
          neededAt: order.deliveryDate ? new Date(order.deliveryDate.getTime() - leadDays * 86_400_000) : null,
        },
      });
    }
  }

  /** The chain of documents of each demand of a sale, by `StockDemand.key`; only those that differ from the standard steps */
  async chainsOf(tx: Prisma.TransactionClient, scope: Scope, orderId: string, demands: StockDemand[]): Promise<Map<string, SupplyPlan>> {
    const lines = await tx.salesOrderLine.findMany({ where: { id: { in: demands.map((d) => d.lineId) } }, select: lineSelect });
    const order = await tx.salesOrder.findFirstOrThrow({ where: { id: orderId, companyId: scope.companyId }, select: { warehouseId: true } });
    const planner = await this.routes.planner(tx, scope, order.warehouseId, this.routed(lines, demands));
    const chains = new Map<string, SupplyPlan>();
    for (const d of demands) {
      const plan = planner?.plan(this.routedLine(lines.find((l) => l.id === d.lineId)!, d));
      if (plan && !('error' in plan) && plan.key) chains.set(d.key, plan);
    }
    return chains;
  }

  /** Purchase lines whose goods do not go to the stock but to where a sale needs them: purchase line → location */
  async receivedAt(db: Db, purchaseLineIds: string[], usualLocationId: string, companyId: string): Promise<Map<string, string>> {
    const lines = await db.purchaseOrderLine.findMany({ where: { id: { in: purchaseLineIds }, salesOrderLineId: { not: null } }, select: { id: true, productId: true, salesOrderLineId: true } });
    const supplies = await db.stockSupply.findMany({ where: { salesOrderLineId: { in: lines.map((l) => l.salesOrderLineId!) }, action: 'BUY' }, select: { salesOrderLineId: true, productId: true, locationId: true } });
    const result = new Map<string, string>();
    for (const l of lines) {
      const at = supplies.find((s) => s.salesOrderLineId === l.salesOrderLineId && s.productId === l.productId)?.locationId;
      if (at && !(await this.ledger.subtreeIds(db, companyId, at)).includes(usualLocationId)) result.set(l.id, at);
    }
    return result;
  }

  /**
   * How much an operation may take for each of its lines that waits for its own goods: what arrived for it, less what it already
   * took and what its other documents hold. Lines that are not in the result may take any stock.
   */
  async arrivedFor(tx: Db, companyId: string, op: { id: string; sourceLocationId: string; lines: Array<{ salesOrderLineId: string | null; productId: string }> }): Promise<Map<string, Prisma.Decimal>> {
    const lineIds = Array.from(new Set(op.lines.flatMap((l) => l.salesOrderLineId ?? [])));
    const result = new Map<string, Prisma.Decimal>();
    if (lineIds.length === 0) return result;
    const rows = await tx.stockSupply.findMany({ where: { salesOrderLineId: { in: lineIds }, waits: true }, include: { salesOrderLine: { select: { salesOrderId: true } } } });
    for (const locationId of new Set(rows.map((r) => r.locationId))) {
      const within = await this.ledger.subtreeIds(tx, companyId, locationId);
      // A later step of the chain takes what the step before it brought
      if (!within.includes(op.sourceLocationId)) continue;
      const here = rows.filter((r) => r.locationId === locationId);
      const arrived = await this.arrived(tx, companyId, here, within);
      const [taken, held] = await Promise.all([
        tx.$queryRaw<Array<{ lineId: string; productId: string; qty: Prisma.Decimal }>>`
          SELECT l."salesOrderLineId" AS "lineId", m."productId",
            SUM(CASE WHEN m."sourceLocationId" IN (${Prisma.join(within)}) THEN m."baseQuantity" ELSE 0 END - CASE WHEN m."destinationLocationId" IN (${Prisma.join(within)}) THEN m."baseQuantity" ELSE 0 END) AS qty
          FROM mod_inventory_movements m JOIN mod_inventory_operation_lines l ON l.id = m."operationLineId"
          WHERE m."companyId" = ${companyId} AND l."salesOrderLineId" IN (${Prisma.join(here.map((r) => r.salesOrderLineId))})
          GROUP BY 1, 2`,
        tx.stockReservation.findMany({ where: { companyId, status: 'ACTIVE', locationId: { in: within }, operationLine: { salesOrderLineId: { in: here.map((r) => r.salesOrderLineId) }, operationId: { not: op.id } } }, select: { baseQuantity: true, productId: true, operationLine: { select: { salesOrderLineId: true } } } }),
      ]);
      for (const r of here) {
        const key = supplyKey(r);
        const gone = new Prisma.Decimal(taken.find((t) => t.lineId === r.salesOrderLineId && t.productId === r.productId)?.qty ?? 0);
        const elsewhere = held.filter((h) => h.operationLine.salesOrderLineId === r.salesOrderLineId && h.productId === r.productId).reduce((sum, h) => sum.add(h.baseQuantity), ZERO);
        result.set(key, Prisma.Decimal.max(ZERO, (arrived.get(key) ?? ZERO).sub(gone).sub(elsewhere)));
      }
    }
    return result;
  }

  /** Base quantity bought or made for each supply that reached its location */
  private async arrived(db: Db, companyId: string, rows: Array<{ tenantId: string; salesOrderLineId: string; productId: string; action: string; salesOrderLine: { salesOrderId: string } }>, within: string[]): Promise<Map<string, Prisma.Decimal>> {
    const result = new Map<string, Prisma.Decimal>();
    const bought = rows.filter((r) => r.action === 'BUY').map((r) => r.salesOrderLineId);
    if (bought.length) {
      const received = await db.$queryRaw<Array<{ lineId: string; productId: string; qty: Prisma.Decimal }>>`
        SELECT p."salesOrderLineId" AS "lineId", m."productId",
          SUM(CASE WHEN m."destinationLocationId" IN (${Prisma.join(within)}) THEN m."baseQuantity" ELSE 0 END - CASE WHEN m."sourceLocationId" IN (${Prisma.join(within)}) THEN m."baseQuantity" ELSE 0 END) AS qty
        FROM mod_inventory_movements m
        JOIN mod_inventory_operation_lines l ON l.id = m."operationLineId"
        JOIN mod_purchase_order_lines p ON p.id = l."purchaseOrderLineId"
        WHERE m."companyId" = ${companyId} AND p."salesOrderLineId" IN (${Prisma.join(bought)})
        GROUP BY 1, 2`;
      for (const r of received) result.set(`${r.lineId}|${r.productId}`, new Prisma.Decimal(r.qty));
    }
    for (const orderId of new Set(rows.filter((r) => r.action === 'MANUFACTURE').map((r) => r.salesOrderLine.salesOrderId))) {
      for (const [key, qty] of await this.production.made(db, { tenantId: rows[0]!.tenantId, companyId }, orderId)) if (rows.some((r) => supplyKey(r) === key && r.action === 'MANUFACTURE')) result.set(key, qty);
    }
    return result;
  }

  /** The goods an open operation waits for, with the purchase or manufacturing orders that bring them */
  async waitingFor(actor: Scope, operationId: string): Promise<OperationSupplyDto[]> {
    const op = await this.prisma.stockOperation.findFirst({ where: { id: operationId, companyId: actor.companyId, status: { in: ['DRAFT', 'READY'] }, salesOrderId: { not: null }, returnOfId: null }, select: { id: true, sourceLocationId: true, salesOrderId: true, lines: { select: { salesOrderLineId: true, productId: true } } } });
    if (!op) return [];
    const keys = new Set(op.lines.map(supplyKey));
    const rows = (
      await this.prisma.stockSupply.findMany({
        where: { salesOrderLineId: { in: op.lines.flatMap((l) => l.salesOrderLineId ?? []) }, orderQuantity: { gt: 0 } },
        include: { salesOrderLine: { select: { salesOrderId: true } }, product: { select: { name: true, baseUom: { select: { symbol: true } } } } },
        orderBy: { createdAt: 'asc' },
      })
    ).filter((r) => keys.has(supplyKey(r)));
    if (rows.length === 0) return [];
    const [purchases, productions] = await Promise.all([
      this.prisma.purchaseOrderLine.findMany({
        where: { salesOrderLineId: { in: rows.map((r) => r.salesOrderLineId) }, purchaseOrder: { status: { not: 'CANCELLED' }, dropshipContactId: null } },
        select: { productId: true, salesOrderLineId: true, purchaseOrder: { select: { id: true, documentNumber: true, status: true, expectedArrivalDate: true, vendor: { select: { name: true } } } } },
      }),
      rows.some((r) => r.action === 'MANUFACTURE') ? this.production.orders(this.prisma, actor, op.salesOrderId!) : [],
    ]);
    const result: OperationSupplyDto[] = [];
    for (const locationId of new Set(rows.map((r) => r.locationId))) {
      const within = await this.ledger.subtreeIds(this.prisma, actor.companyId, locationId);
      if (!within.includes(op.sourceLocationId)) continue;
      const here = rows.filter((r) => r.locationId === locationId);
      const arrived = await this.arrived(this.prisma, actor.companyId, here, within);
      for (const r of here) {
        const mine = (l: { salesOrderLineId: string | null; productId: string | null }) => l.salesOrderLineId === r.salesOrderLineId && l.productId === r.productId;
        const orders = new Map(purchases.filter(mine).map((l) => [l.purchaseOrder.id, l.purchaseOrder]));
        result.push({
          productId: r.productId,
          productName: r.product.name,
          action: r.action as 'BUY' | 'MANUFACTURE',
          ordered: r.orderQuantity.toString(),
          arrived: (arrived.get(supplyKey(r)) ?? ZERO).toString(),
          uomSymbol: r.product.baseUom.symbol,
          waits: r.waits,
          documents: [
            ...Array.from(orders.values()).map((p) => ({ kind: 'PURCHASE' as const, id: p.id, number: p.documentNumber, status: p.status, partnerName: p.vendor.name, expectedAt: p.expectedArrivalDate?.toISOString() ?? null })),
            ...productions.filter(mine).map((p) => ({ kind: 'PRODUCTION' as const, id: p.id, number: p.number, status: p.status, partnerName: null, expectedAt: p.expectedAt?.toISOString() ?? null })),
          ],
        });
      }
    }
    return result;
  }

  /** The lines of an operation no longer wait for their own goods: any stock will do. What was ordered still comes, as free stock. */
  async takeFromStock(tx: Prisma.TransactionClient, operationId: string): Promise<number> {
    const lines = await tx.stockOperationLine.findMany({ where: { operationId, salesOrderLineId: { not: null } }, select: { salesOrderLineId: true, productId: true } });
    const changed = await tx.stockSupply.updateMany({ where: { waits: true, OR: lines.map((l) => ({ salesOrderLineId: l.salesOrderLineId!, productId: l.productId })) }, data: { waits: false } });
    return changed.count;
  }

  /**
   * A purchase order made for sales was cancelled or is being deleted (Odoo: the next moves become "take from stock"): what it does not bring any more is
   * not ordered again, and the deliveries take any stock. Returns where the goods were expected.
   */
  async purchaseCancelled(db: Db, companyId: string, purchaseOrderId: string): Promise<Array<{ locationId: string; productId: string }>> {
    const lines = await db.purchaseOrderLine.findMany({ where: { purchaseOrderId, companyId, salesOrderLineId: { not: null }, purchaseOrder: { dropshipContactId: null } }, select: { salesOrderLineId: true, productId: true } });
    const freed: Array<{ locationId: string; productId: string }> = [];
    for (const l of lines) {
      const row = await db.stockSupply.findFirst({ where: { salesOrderLineId: l.salesOrderLineId!, productId: l.productId!, action: 'BUY', salesOrderLine: { salesOrder: { status: 'CONFIRMED' } } } });
      if (!row) continue;
      const others = await db.purchaseOrderLine.findMany({
        where: { salesOrderLineId: l.salesOrderLineId, productId: l.productId, purchaseOrderId: { not: purchaseOrderId }, purchaseOrder: { status: { not: 'CANCELLED' } } },
        select: { quantity: true, uom: { select: { conversionFactor: true } }, product: { select: { baseUom: { select: { conversionFactor: true } } } } },
      });
      const still = others.reduce((sum, o) => sum.add(toBaseQuantity(o.quantity, o.uom!.conversionFactor, o.product!.baseUom.conversionFactor)), ZERO);
      if (still.gte(row.orderQuantity)) continue;
      await db.stockSupply.update({ where: { id: row.id }, data: { orderQuantity: still, waits: false } });
      freed.push({ locationId: row.locationId, productId: row.productId });
    }
    return freed;
  }

  /** What stock at the location cannot cover. `free` is shared by the lines of one order, so two lines never count the same piece. */
  private async shortage(tx: Prisma.TransactionClient, scope: Scope, free: Map<string, Prisma.Decimal>, locationId: string, productId: string, wanted: Prisma.Decimal): Promise<Prisma.Decimal> {
    const key = `${locationId}|${productId}`;
    if (!free.has(key)) {
      const [onHand, reserved] = await Promise.all([this.ledger.onHandAtLocation(tx, scope.companyId, locationId, [productId]), this.ledger.reservedAtLocation(tx, scope.companyId, locationId, [productId])]);
      free.set(key, Prisma.Decimal.max(ZERO, (onHand.get(productId) ?? ZERO).sub(reserved.get(productId) ?? ZERO)));
    }
    const covered = Prisma.Decimal.min(free.get(key)!, wanted);
    free.set(key, free.get(key)!.sub(covered));
    return wanted.sub(covered);
  }

  /** The supplies of edited lines follow the new quantity. Returns the demands that are settled that way. */
  private async followQuantity(tx: Prisma.TransactionClient, scope: Scope, rows: Prisma.StockSupplyGetPayload<object>[], demands: StockDemand[]): Promise<Set<string>> {
    const settled = new Set<string>();
    const free = new Map<string, Prisma.Decimal>();
    for (const r of rows) {
      const d = demands.find((x) => x.lineId === r.salesOrderLineId && x.productId === r.productId);
      if (!d) {
        await tx.stockSupply.delete({ where: { id: r.id } });
        continue;
      }
      settled.add(supplyKey(r));
      const more = d.baseQuantity.sub(r.demandQuantity);
      if (more.isZero()) continue;
      const order = r.waits ? d.baseQuantity : more.gt(0) ? r.orderQuantity.add(await this.shortage(tx, scope, free, r.locationId, r.productId, more)) : Prisma.Decimal.max(ZERO, r.orderQuantity.add(more));
      await tx.stockSupply.update({ where: { id: r.id }, data: { demandQuantity: d.baseQuantity, orderQuantity: order } });
    }
    return settled;
  }

  private routedLine(line: PlannedLine, d: StockDemand) {
    return { productId: d.productId, routeId: line.routeId, fromStock: line.supplyRoute === 'STOCK' };
  }

  private routed(lines: PlannedLine[], demands: StockDemand[]) {
    return demands.map((d) => this.routedLine(lines.find((l) => l.id === d.lineId)!, d));
  }
}
