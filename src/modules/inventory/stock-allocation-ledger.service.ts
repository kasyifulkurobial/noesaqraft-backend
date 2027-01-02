import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AllocationKind, OperationSupplyDto } from '@nusa-erp/core-manifest';
import { ProductionSupplyService } from '../../core/events/production-supply.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { ZERO, toBaseQuantity } from './inventory.constants';
import { StockLedgerRepository } from './stock-ledger.repository';

type Db = Prisma.TransactionClient | PrismaService;
type Scope = { tenantId: string; companyId: string };
type Row = Prisma.StockAllocationGetPayload<object>;
export type Quantities = Map<string, Prisma.Decimal>;
export interface AllocationDocument {
  kind: AllocationKind;
  id: string;
}
/** A document whose goods came (`arrived`) or will not come any more (`lost`) */
export interface AllocationOutcome extends AllocationDocument {
  arrived: Quantities;
  lost: boolean;
}

export const addTo = (map: Quantities, key: string, quantity: Prisma.Decimal): Quantities => map.set(key, (map.get(key) ?? ZERO).add(quantity));

const baseSelect = { productId: true, plannedQuantity: true, uom: { select: { conversionFactor: true } }, product: { select: { baseUom: { select: { conversionFactor: true } } } } } satisfies Prisma.StockOperationLineSelect;

/**
 * The rows that say which incoming goods are for which document, kept right while those documents move: what arrives, what goes on with
 * a next step or a backorder, and what is dropped. Every method that changes rows runs in the transaction of the document; rows of a
 * product are only changed after that product was locked, or by the document that disappears.
 */
@Injectable()
export class StockAllocationLedgerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: StockLedgerRepository,
    private readonly production: ProductionSupplyService,
  ) {}

  /** What an operation moves of each product, in base units */
  async plannedOf(db: Db, operationId: string): Promise<Quantities> {
    const lines = await db.stockOperationLine.findMany({ where: { operationId }, select: baseSelect });
    return lines.reduce((sum, l) => addTo(sum, l.productId, toBaseQuantity(l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor)), new Map() as Quantities);
  }

  /**
   * What a document may reserve of the `free` stock: what is on its way for it is not taken from the stock as well. `limits` (see
   * limitsOf) keeps it at what it holds.
   */
  async cap(tx: Prisma.TransactionClient, companyId: string, demandId: string, free: Quantities, need: Quantities, limits?: Quantities): Promise<Quantities> {
    const pending = await this.expected(tx, companyId, demandId, need);
    return new Map(
      Array.from(free, ([productId, quantity]) => {
        const room = (need.get(productId) ?? ZERO).sub(pending.get(productId) ?? ZERO);
        return [productId, Prisma.Decimal.max(ZERO, Prisma.Decimal.min(quantity, pending.size ? room : quantity, limits ? limits.get(productId) ?? ZERO : quantity))] as const;
      }),
    );
  }

  /** What a document holds now, more or less `change` */
  async limitsOf(tx: Prisma.TransactionClient, companyId: string, demandId: string, change: Quantities): Promise<Quantities> {
    const [reserved, held] = await Promise.all([
      tx.stockReservation.groupBy({ by: ['productId'], where: { companyId, status: 'ACTIVE', operationLine: { operationId: demandId } }, _sum: { baseQuantity: true } }),
      tx.stockHold.groupBy({ by: ['productId'], where: { companyId, sourceId: demandId }, _sum: { baseQuantity: true } }),
    ]);
    const limits = new Map(change);
    for (const r of [...reserved, ...held]) addTo(limits, r.productId, r._sum.baseQuantity ?? ZERO);
    return limits;
  }

  /** What is still on its way for a document. First cuts what was set aside beyond what it needs: its quantities may have changed. */
  private async expected(tx: Prisma.TransactionClient, companyId: string, demandId: string, need: Quantities): Promise<Quantities> {
    const rows = await this.rowsOf(tx, companyId, { demandId });
    const left = new Map(need);
    const pending: Quantities = new Map();
    for (const row of rows) {
      const keep = Prisma.Decimal.min(row.baseQuantity, left.get(row.productId) ?? ZERO);
      left.set(row.productId, (left.get(row.productId) ?? ZERO).sub(keep));
      await this.resize(tx, row, keep);
      if (!row.arrivedAt && keep.gt(0)) addTo(pending, row.productId, keep);
    }
    return pending;
  }

  /**
   * `operationId` was posted and brought in the goods of `supplyId` (the same for a transfer). Goods that are where a document takes its
   * stock from have arrived for it; goods that stopped earlier stay set aside on the step that brings them on; what did not come
   * follows the backorder. Anything else is no longer set aside.
   */
  async arrive(tx: Prisma.TransactionClient, scope: Scope, supplyId: string, operationId: string, backorder: AllocationDocument | null): Promise<AllocationOutcome[]> {
    const rows = (await this.rowsOf(tx, scope.companyId, { supplyId })).filter((r) => !r.arrivedAt);
    if (rows.length === 0) return [];
    const [moved, steps] = await Promise.all([
      tx.stockMovement.groupBy({ by: ['productId', 'destinationLocationId'], where: { operationId }, _sum: { baseQuantity: true } }),
      tx.stockOperation.findMany({ where: { chainedPredecessorId: operationId, companyId: scope.companyId, status: { in: ['DRAFT', 'READY'] } }, select: { id: true } }),
    ]);
    const goods = moved.map((m) => ({ productId: m.productId, at: m.destinationLocationId, left: m._sum.baseQuantity ?? ZERO }));
    const next: Array<AllocationDocument & { left: Quantities }> = [];
    for (const s of steps) next.push({ kind: 'TRANSFER', id: s.id, left: await this.plannedOf(tx, s.id) });
    if (backorder) next.push({ ...backorder, left: await this.broughtBy(tx, scope, backorder) });
    const takesFrom = await this.takesFrom(tx, scope, rows);
    const touched = new Map<string, AllocationOutcome>();
    for (const row of rows) {
      const within = takesFrom.get(row.demandId);
      let left = row.baseQuantity;
      let here = ZERO;
      for (const g of goods) {
        if (g.productId !== row.productId || !within?.has(g.at)) continue;
        const take = Prisma.Decimal.min(left, g.left);
        g.left = g.left.sub(take);
        left = left.sub(take);
        here = here.add(take);
      }
      for (const step of next) {
        const take = Prisma.Decimal.min(left, step.left.get(row.productId) ?? ZERO);
        if (take.lte(0)) continue;
        step.left.set(row.productId, step.left.get(row.productId)!.sub(take));
        left = left.sub(take);
        await this.add(tx, row, { supplyKind: step.kind, supplyId: step.id }, take);
      }
      await this.resize(tx, row, here, new Date());
      const outcome = touched.get(row.demandId) ?? { kind: row.demandKind as AllocationKind, id: row.demandId, arrived: new Map(), lost: false };
      if (here.gt(0)) addTo(outcome.arrived, row.productId, here);
      if (left.gt(0)) outcome.lost = true;
      touched.set(row.demandId, outcome);
    }
    return Array.from(touched.values());
  }

  /** The document was finished by `operationId`: what that one did not take goes with the backorder, up to what the backorder needs */
  async consumed(tx: Prisma.TransactionClient, scope: Scope, demandId: string, operationId: string, backorder: AllocationDocument | null): Promise<void> {
    const rows = await this.rowsOf(tx, scope.companyId, { demandId });
    if (rows.length === 0) return;
    const moved = await tx.stockMovement.groupBy({ by: ['productId'], where: { operationId }, _sum: { baseQuantity: true } });
    const taken = new Map(moved.map((m) => [m.productId, m._sum.baseQuantity ?? ZERO]));
    const open = !backorder ? new Map() : backorder.kind === 'TRANSFER' ? await this.plannedOf(tx, backorder.id) : new Map((await this.production.needs(tx, scope, { ids: [backorder.id] }))[0]?.components.map((c) => [c.productId, c.need]));
    for (const row of rows) {
      const used = row.arrivedAt ? Prisma.Decimal.min(row.baseQuantity, taken.get(row.productId) ?? ZERO) : ZERO;
      taken.set(row.productId, (taken.get(row.productId) ?? ZERO).sub(used));
      const rest = Prisma.Decimal.min(row.baseQuantity.sub(used), open.get(row.productId) ?? ZERO);
      open.set(row.productId, (open.get(row.productId) ?? ZERO).sub(rest));
      if (backorder && rest.gt(0)) await this.add(tx, row, { demandKind: backorder.kind, demandId: backorder.id }, rest);
      await this.resize(tx, row, used);
    }
  }

  /** Lines were moved from one operation to another: each keeps what fits its own lines */
  async split(tx: Prisma.TransactionClient, companyId: string, fromId: string, toId: string): Promise<void> {
    for (const side of ['demandId', 'supplyId'] as const) {
      const rows = await this.rowsOf(tx, companyId, { [side]: fromId });
      if (rows.length === 0) continue;
      const stays = await this.plannedOf(tx, fromId);
      for (const row of rows) {
        const keep = Prisma.Decimal.min(row.baseQuantity, stays.get(row.productId) ?? ZERO);
        stays.set(row.productId, (stays.get(row.productId) ?? ZERO).sub(keep));
        if (row.baseQuantity.gt(keep)) await this.add(tx, row, { [side]: toId }, row.baseQuantity.sub(keep));
        await this.resize(tx, row, keep);
      }
    }
  }

  /** The document is cancelled or deleted. Returns the documents that waited for its goods. */
  async drop(tx: Prisma.TransactionClient, companyId: string, documentId: string): Promise<AllocationOutcome[]> {
    const waiting = (await this.rowsOf(tx, companyId, { supplyId: documentId })).filter((r) => !r.arrivedAt);
    await tx.stockAllocation.deleteMany({ where: { companyId, OR: [{ demandId: documentId }, { id: { in: waiting.map((r) => r.id) } }] } });
    return waiting.map((r) => ({ kind: r.demandKind as AllocationKind, id: r.demandId, arrived: new Map(), lost: true }));
  }

  /** The document takes any stock: nothing is on its way for it any more (`arrived`: it also gives up what came) */
  async forget(tx: Prisma.TransactionClient, companyId: string, demandId: string, what: 'expected' | 'arrived'): Promise<number> {
    return (await tx.stockAllocation.deleteMany({ where: { companyId, demandId, arrivedAt: what === 'expected' ? null : { not: null } } })).count;
  }

  async set(tx: Prisma.TransactionClient, actor: Scope & { userId: string | null }, row: { supplyKind: AllocationKind; supplyId: string; demandKind: AllocationKind; demandId: string; productId: string; arrivedAt: Date | null }, quantity: Prisma.Decimal): Promise<void> {
    await this.add(tx, { tenantId: actor.tenantId, companyId: actor.companyId, createdById: actor.userId, ...row }, {}, quantity);
  }

  /** Arrived goods first, then the oldest decision */
  rowsOf(db: Db, companyId: string, where: Prisma.StockAllocationWhereInput): Promise<Row[]> {
    return db.stockAllocation.findMany({ where: { companyId, ...where }, orderBy: [{ arrivedAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }] });
  }

  /** What was set aside for an open document, as its page shows it */
  async suppliesOf(scope: Scope, demandId: string): Promise<OperationSupplyDto[]> {
    const rows = await this.prisma.stockAllocation.findMany({ where: { companyId: scope.companyId, demandId }, orderBy: { createdAt: 'asc' }, include: { product: { select: { name: true, baseUom: { select: { symbol: true } } } } } });
    if (rows.length === 0) return [];
    const idsOf = (kind: AllocationKind) => rows.filter((r) => r.supplyKind === kind).map((r) => r.supplyId);
    const [transfers, productions] = await Promise.all([
      this.prisma.stockOperation.findMany({ where: { id: { in: idsOf('TRANSFER') } }, select: { id: true, documentNumber: true, status: true, scheduledDate: true, partner: { select: { name: true } } } }),
      this.production.outputs(this.prisma, scope, idsOf('PRODUCTION')),
    ]);
    const documents = new Map<string, OperationSupplyDto['documents'][number]>([
      ...transfers.map((o) => [o.id, { kind: 'TRANSFER', id: o.id, number: o.documentNumber, status: o.status, partnerName: o.partner?.name ?? null, expectedAt: o.scheduledDate.toISOString() }] as const),
      ...productions.map((p) => [p.id, { kind: 'PRODUCTION', id: p.id, number: p.number, status: p.status, partnerName: null, expectedAt: p.expectedAt.toISOString() }] as const),
    ]);
    return Array.from(new Set(rows.map((r) => r.productId)), (productId) => {
      const mine = rows.filter((r) => r.productId === productId);
      const sum = (list: typeof mine) => list.reduce((total, r) => total.add(r.baseQuantity), ZERO).toString();
      return {
        productId,
        productName: mine[0]!.product.name,
        action: 'ALLOCATE' as const,
        ordered: sum(mine),
        arrived: sum(mine.filter((r) => r.arrivedAt)),
        uomSymbol: mine[0]!.product.baseUom.symbol,
        waits: mine.some((r) => !r.arrivedAt),
        documents: mine.flatMap((r) => documents.get(r.supplyId) ?? []),
      };
    });
  }

  /** What an open document still brings */
  private async broughtBy(db: Db, scope: Scope, document: AllocationDocument): Promise<Quantities> {
    if (document.kind === 'TRANSFER') return this.plannedOf(db, document.id);
    return new Map((await this.production.outputs(db, scope, [document.id]))[0]?.goods.map((g) => [g.productId, g.quantity]));
  }

  /** The locations each demand can take its stock from */
  private async takesFrom(db: Db, scope: Scope, rows: Row[]): Promise<Map<string, Set<string>>> {
    const idsOf = (kind: AllocationKind) => rows.filter((r) => r.demandKind === kind).map((r) => r.demandId);
    const [operations, productions] = await Promise.all([
      db.stockOperation.findMany({ where: { id: { in: idsOf('TRANSFER') }, companyId: scope.companyId }, select: { id: true, sourceLocationId: true } }),
      this.production.needs(db, scope, { ids: idsOf('PRODUCTION') }),
    ]);
    const places = new Map<string, Set<string>>();
    const result = new Map<string, Set<string>>();
    for (const [id, at] of [...operations.map((o) => [o.id, o.sourceLocationId] as const), ...productions.map((p) => [p.id, p.locationId] as const)]) {
      if (!places.has(at)) places.set(at, new Set(await this.ledger.subtreeIds(db, scope.companyId, at)));
      result.set(id, places.get(at)!);
    }
    return result;
  }

  private async resize(tx: Prisma.TransactionClient, row: Row, quantity: Prisma.Decimal, arrivedAt = row.arrivedAt): Promise<void> {
    // (by many: the other document may have dropped the row at the same moment)
    if (quantity.lte(0)) await tx.stockAllocation.deleteMany({ where: { id: row.id } });
    else if (!quantity.eq(row.baseQuantity) || arrivedAt !== row.arrivedAt) await tx.stockAllocation.updateMany({ where: { id: row.id }, data: { baseQuantity: quantity, arrivedAt } });
  }

  /** A row like `row` between other documents, on top of what is between them already */
  private async add(tx: Prisma.TransactionClient, row: Omit<Row, 'id' | 'createdAt' | 'baseQuantity'>, changes: Partial<Row>, baseQuantity: Prisma.Decimal): Promise<void> {
    const { tenantId, companyId, supplyKind, supplyId, demandKind, demandId, productId, arrivedAt, createdById } = { ...row, ...changes };
    await tx.stockAllocation.upsert({
      where: { supplyId_demandId_productId: { supplyId, demandId, productId } },
      create: { tenantId, companyId, supplyKind, supplyId, demandKind, demandId, productId, arrivedAt, createdById, baseQuantity },
      update: { baseQuantity: { increment: baseQuantity } },
    });
  }
}
