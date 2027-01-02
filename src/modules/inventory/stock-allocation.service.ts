import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StockOperationType } from '@prisma/client';
import type { AllocationDemandDto, AllocationKind, AllocationNeedDto, AllocationReportDto, AllocationSupplyDto } from '@nusa-erp/core-manifest';
import { AuditService } from '../../core/audit/audit.service';
import { ProductionSupplyService } from '../../core/events/production-supply.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { AllocateDto, AllocationSourceDto, DeallocateDto } from './dto/allocation.dto';
import { ZERO, toBaseQuantity } from './inventory.constants';
import type { InventoryActor } from './inventory-access';
import { StockAllocationLedgerService, addTo, type AllocationDocument, type Quantities } from './stock-allocation-ledger.service';
import { StockLedgerRepository } from './stock-ledger.repository';
import { StockOperationsService } from './stock-operations.service';
import { supplyKey } from './stock-supply.service';

type Db = Prisma.TransactionClient | PrismaService;
const TX_OPTIONS = { timeout: 20000, maxWait: 10000 };
const OPEN = ['DRAFT', 'READY'];
const min = (...values: Prisma.Decimal[]) => Prisma.Decimal.min(...values);
const atLeastZero = (v: Prisma.Decimal) => Prisma.Decimal.max(ZERO, v);
const get = (map: Quantities | undefined, key: string) => map?.get(key) ?? ZERO;

const operationSelect = {
  id: true,
  documentNumber: true,
  type: true,
  status: true,
  ownerId: true,
  salesOrderId: true,
  sourceLocationId: true,
  destinationLocationId: true,
  chainedPredecessorId: true,
  partner: { select: { name: true } },
  lines: {
    select: {
      productId: true,
      plannedQuantity: true,
      uom: { select: { conversionFactor: true } },
      product: { select: { baseUom: { select: { conversionFactor: true } } } },
      purchaseOrderLine: { select: { salesOrderLineId: true } },
    },
  },
} satisfies Prisma.StockOperationSelect;
type Operation = Prisma.StockOperationGetPayload<{ select: typeof operationSelect }>;

/** Goods of one document at one place. An open one still brings them, a done one left them at `locationId`. */
interface Source extends AllocationDocument {
  number: string;
  isDone: boolean;
  locationId: string;
  /** Where the goods come from, when that is a place of our own */
  fromId: string | null;
  goods: Quantities;
  ordered: Quantities;
}

interface Demand extends AllocationDocument {
  dto: Omit<AllocationDemandDto, 'products'>;
  locationId: string;
  need: Quantities;
  reserved: Quantities;
}

interface Report {
  number: string;
  partnerName: string | null;
  sources: Source[];
  supplies: Map<string, Omit<AllocationSupplyDto, 'quantity' | 'ordered' | 'allocated' | 'free'> & Record<'quantity' | 'ordered' | 'allocated' | 'free', Prisma.Decimal>>;
  demands: Array<Demand & { products: Array<{ productId: string; allocated: Prisma.Decimal; wanted: Prisma.Decimal; from: Source[] }> }>;
}

/**
 * Sets incoming goods aside for the documents that need them (Odoo stock.report_reception). Works on goods that are still on their way, and on
 * goods that came in and were not taken yet. What happens to an allocation afterwards is the work of StockAllocationLedgerService.
 */
@Injectable()
export class StockAllocationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: StockLedgerRepository,
    private readonly allocations: StockAllocationLedgerService,
    private readonly operations: StockOperationsService,
    private readonly production: ProductionSupplyService,
  ) {}

  async report(actor: InventoryActor, of: AllocationSourceDto): Promise<AllocationReportDto> {
    const report = await this.load(this.prisma, actor, of);
    const supplies = Array.from(report.supplies.values());
    const nameOf = new Map(supplies.map((s) => [s.productId, s]));
    return {
      number: report.number,
      partnerName: report.partnerName,
      documents: report.sources.map(({ kind, id, number, isDone }) => ({ kind, id, number, isDone })),
      supplies: supplies.map((s) => ({ ...s, quantity: s.quantity.toString(), ordered: s.ordered.toString(), allocated: s.allocated.toString(), free: s.free.toString() })),
      demands: report.demands.map((d) => ({
        ...d.dto,
        products: d.products.map(
          (p): AllocationNeedDto => ({
            productId: p.productId,
            productName: nameOf.get(p.productId)!.productName,
            uomSymbol: nameOf.get(p.productId)!.uomSymbol,
            needed: get(d.need, p.productId).toString(),
            reserved: get(d.reserved, p.productId).toString(),
            allocated: p.allocated.toString(),
            wanted: p.wanted.toString(),
          }),
        ),
      })),
    };
  }

  /** The operation types of the documents that get or lose goods: the caller checks the permission for each */
  async typesOf(actor: InventoryActor, demandIds: string[]): Promise<Set<StockOperationType>> {
    const found = await this.prisma.stockOperation.findMany({ where: { id: { in: demandIds }, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true, type: true } });
    // (what is not a stock operation is a manufacturing order)
    return new Set([...found.map((o) => o.type), ...(demandIds.some((id) => !found.some((o) => o.id === id)) ? (['PRODUCTION'] as const) : [])]);
  }

  async assign(actor: InventoryActor, dto: AllocateDto): Promise<AllocationReportDto> {
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, actor, dto, dto.lines.map((l) => l.demandId));
      // Read under the locks: the documents may have moved on since the page was opened
      const report = await this.load(tx, actor, dto);
      const rows = await this.allocations.rowsOf(tx, actor.companyId, { supplyId: { in: report.sources.map((s) => s.id) } });
      const left = new Map(report.sources.map((s) => [s, rows.filter((r) => r.supplyId === s.id).reduce((sum, r) => addTo(sum, r.productId, r.baseQuantity.neg()), new Map(Array.from(s.goods, ([p, q]) => [p, q.sub(get(s.ordered, p))])))]));
      const arrived = new Map<string, { demand: Demand; quantities: Quantities }>();
      for (const line of dto.lines) {
        const demand = report.demands.find((d) => d.id === line.demandId);
        const product = demand?.products.find((p) => p.productId === line.productId);
        const supply = report.supplies.get(line.productId);
        if (!demand || !product || !supply) throw new BadRequestException('One of the documents does not need these goods any more. Reload and try again.');
        let quantity = new Prisma.Decimal(line.quantity);
        if (quantity.gt(product.wanted)) throw new BadRequestException(`${demand.dto.number} needs only ${product.wanted.toString()} ${supply.uomSymbol} of "${supply.productName}" from these goods`);
        product.wanted = product.wanted.sub(quantity);
        for (const source of product.from) {
          const take = min(quantity, get(left.get(source), line.productId));
          if (take.lte(0)) continue;
          addTo(left.get(source)!, line.productId, take.neg());
          quantity = quantity.sub(take);
          await this.allocations.set(tx, actor, { supplyKind: source.kind, supplyId: source.id, demandKind: demand.kind, demandId: demand.id, productId: line.productId, arrivedAt: source.isDone ? new Date() : null }, take);
          if (!source.isDone) continue;
          const entry = arrived.get(demand.id) ?? { demand, quantities: new Map() };
          addTo(entry.quantities, line.productId, take);
          arrived.set(demand.id, entry);
        }
        if (quantity.gt(0)) throw new BadRequestException(`There is not enough "${supply.productName}" left: ${quantity.toString()} ${supply.uomSymbol} too much was assigned`);
      }
      for (const { demand } of arrived.values()) await this.takeArrived(tx, actor, demand, report);
    }, TX_OPTIONS);
    await this.log(actor, 'inventory.allocation.assigned', dto, { lines: dto.lines });
    return this.report(actor, dto);
  }

  async unassign(actor: InventoryActor, dto: DeallocateDto): Promise<AllocationReportDto> {
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, actor, dto, [dto.demandId]);
      const report = await this.load(tx, actor, dto);
      const demand = report.demands.find((d) => d.id === dto.demandId);
      if (demand?.dto.isDone) throw new BadRequestException(`${demand.dto.number} is finished: its goods cannot be given to another document`);
      const rows = await this.allocations.rowsOf(tx, actor.companyId, { demandId: dto.demandId, supplyId: { in: report.sources.map((s) => s.id) }, ...(dto.productId ? { productId: dto.productId } : {}) });
      if (!demand || rows.length === 0) throw new BadRequestException('Nothing is assigned here any more. Reload and try again.');
      await tx.stockAllocation.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
      // What came for the document is given back; what was on its way leaves room for other stock
      const back = rows.filter((r) => r.arrivedAt).reduce((sum, r) => addTo(sum, r.productId, r.baseQuantity.neg()), new Map() as Quantities);
      const waiting = demand.kind === 'PRODUCTION' || (await tx.stockOperation.count({ where: { id: demand.id, OR: [{ status: 'READY' }, { reservationRequestedAt: { not: null } }] } })) > 0;
      if (waiting) await this.operations.reserveDocument(tx, actor, demand, back.size > 0 ? back : undefined);
    }, TX_OPTIONS);
    await this.log(actor, 'inventory.allocation.unassigned', dto, { demandId: dto.demandId, productId: dto.productId ?? null });
    return this.report(actor, dto);
  }

  /** Goods that are here already are reserved for the document at once */
  private async takeArrived(tx: Prisma.TransactionClient, actor: InventoryActor, demand: Demand, report: Report): Promise<void> {
    const rows = await this.allocations.rowsOf(tx, actor.companyId, { demandId: demand.id, arrivedAt: { not: null } });
    const mine = rows.reduce((sum, r) => addTo(sum, r.productId, r.baseQuantity), new Map() as Quantities);
    const more: Quantities = new Map(Array.from(mine, ([productId, quantity]) => [productId, atLeastZero(quantity.sub(get(demand.reserved, productId)))]));
    if (Array.from(more.values()).every((q) => q.isZero())) return;
    await this.operations.reserveDocument(tx, actor, demand, more);
    const held = await this.allocations.limitsOf(tx, actor.companyId, demand.id, new Map());
    for (const [productId, quantity] of mine) {
      if (get(held, productId).lt(quantity)) throw new BadRequestException(`"${report.supplies.get(productId)?.productName ?? 'This product'}" is not free any more: another document took it. Reload and try again.`);
    }
  }

  /** Documents first, the goods last: the order in which a validation takes them */
  private async lock(tx: Prisma.TransactionClient, actor: InventoryActor, of: AllocationSourceDto, demandIds: string[]): Promise<void> {
    const { sources } = await this.sourcesOf(tx, actor, of);
    const ids = Array.from(new Set([...sources.map((s) => s.id), ...demandIds])).sort();
    for (const id of ids) await this.ledger.lockOperation(tx, actor.tenantId, actor.companyId, id);
    await this.production.lock(tx, actor, ids);
    await this.ledger.lockProducts(tx, actor.companyId, Array.from(new Set(sources.flatMap((s) => Array.from(s.goods.keys())))));
  }

  private async load(db: Db, actor: InventoryActor, of: AllocationSourceDto): Promise<Report> {
    const { number, partnerName, sources } = await this.sourcesOf(db, actor, of);
    const rows = await this.allocations.rowsOf(db, actor.companyId, { supplyId: { in: sources.map((s) => s.id) } });
    const productIds = Array.from(new Set(sources.flatMap((s) => Array.from(s.goods.keys()))));
    // What is on its way decides: goods that came earlier are only looked at when nothing more comes
    const used = new Map(productIds.map((id) => {
      const having = sources.filter((s) => s.goods.has(id));
      return [id, having.some((s) => !s.isDone) ? having.filter((s) => !s.isDone) : having] as const;
    }));
    const products = await db.product.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true, internalReference: true, baseUom: { select: { symbol: true } } }, orderBy: { name: 'asc' } });
    const supplies: Report['supplies'] = new Map(
      products.map((p) => {
        const from = used.get(p.id)!;
        const sum = (part: (s: Source) => Prisma.Decimal) => from.reduce((total, s) => total.add(part(s)), ZERO);
        const [quantity, ordered] = [sum((s) => get(s.goods, p.id)), sum((s) => get(s.ordered, p.id))];
        const allocated = rows.filter((r) => r.productId === p.id && from.some((s) => s.id === r.supplyId)).reduce((total, r) => total.add(r.baseQuantity), ZERO);
        return [p.id, { productId: p.id, productName: p.name, productSku: p.internalReference, uomSymbol: p.baseUom.symbol, arrived: from.every((s) => s.isDone), quantity, ordered, allocated, free: atLeastZero(quantity.sub(ordered).sub(allocated)) }] as const;
      }),
    );

    const demands = await this.demandsFor(db, actor, sources, productIds, rows.map((r) => ({ kind: r.demandKind as AllocationKind, id: r.demandId })));
    const all = await this.allocations.rowsOf(db, actor.companyId, { demandId: { in: demands.map((d) => d.id) } });
    const within = await this.subtrees(db, actor, demands.map((d) => d.locationId));
    const stockOf = await this.ownStock(db, actor, sources);
    const free = new Map<string, Quantities>();
    for (const at of within.keys()) {
      if (!sources.some((s) => s.isDone)) break;
      const [onHand, reserved] = await Promise.all([this.ledger.onHandAtLocation(db, actor.companyId, at, productIds), this.ledger.reservedAtLocation(db, actor.companyId, at, productIds)]);
      free.set(at, new Map(productIds.map((id) => [id, atLeastZero(get(onHand, id).sub(get(reserved, id)))])));
    }
    const result: Report['demands'] = [];
    for (const d of demands) {
      const reach = within.get(d.locationId)!;
      const list: Report['demands'][number]['products'] = [];
      for (const productId of supplies.keys()) {
        const mine = all.filter((r) => r.demandId === d.id && r.productId === productId);
        const sumOf = (some: typeof mine) => some.reduce((total, r) => total.add(r.baseQuantity), ZERO);
        const allocated = sumOf(mine.filter((r) => used.get(productId)!.some((s) => s.id === r.supplyId)));
        const from = d.dto.isDone ? [] : used.get(productId)!.filter((s) => s.id !== d.id && (s.isDone ? reach.has(s.locationId) : this.brings(s, d, reach, stockOf)));
        const need = get(d.need, productId);
        const [pending, arrived, reserved] = [sumOf(mine.filter((r) => !r.arrivedAt)), sumOf(mine.filter((r) => r.arrivedAt)), get(d.reserved, productId)];
        const wanted = from.length === 0 ? ZERO : atLeastZero(from[0]!.isDone ? min(need.sub(pending).sub(arrived), reserved.sub(arrived).add(get(free.get(d.locationId), productId))) : need.sub(reserved).sub(pending));
        if (wanted.gt(0) || allocated.gt(0)) list.push({ productId, allocated, wanted, from });
      }
      if (list.length > 0) result.push({ ...d, products: list });
    }
    result.sort((a, b) => Number(b.dto.isUrgent) - Number(a.dto.isUrgent) || a.dto.scheduledDate.localeCompare(b.dto.scheduledDate));
    return { number, partnerName, sources, supplies, demands: result };
  }

  /** Whether goods that are on their way end up where the document takes its stock from */
  private brings(source: Source, demand: Demand, reach: Set<string>, stockOf: Map<string, Set<string>>): boolean {
    // (moved around inside that place: they are its stock already)
    if (source.fromId && reach.has(source.fromId)) return false;
    if (reach.has(source.locationId)) return true;
    // Left at the dock or at quality control: the next step, which may not be there yet, brings them into the stock
    const stock = stockOf.get(source.locationId)!;
    return !stock.has(source.locationId) && stock.has(demand.locationId);
  }

  /** The stock of the warehouse each open document brings its goods to */
  private async ownStock(db: Db, actor: InventoryActor, sources: Source[]): Promise<Map<string, Set<string>>> {
    const places = await db.stockLocation.findMany({ where: { id: { in: sources.filter((s) => !s.isDone).map((s) => s.locationId) } }, select: { id: true, warehouse: { select: { stockLocationId: true } } } });
    const stock = await this.subtrees(db, actor, places.flatMap((p) => p.warehouse?.stockLocationId ?? []));
    return new Map(places.map((p) => [p.id, stock.get(p.warehouse?.stockLocationId ?? '') ?? new Set()]));
  }

  private async subtrees(db: Db, actor: InventoryActor, locationIds: string[]): Promise<Map<string, Set<string>>> {
    const result = new Map<string, Set<string>>();
    for (const id of locationIds) if (!result.has(id)) result.set(id, new Set(await this.ledger.subtreeIds(db, actor.companyId, id)));
    return result;
  }

  /** The goods a page is about, at the step of their route where they are now */
  private async sourcesOf(db: Db, actor: InventoryActor, of: AllocationSourceDto): Promise<{ number: string; partnerName: string | null; sources: Source[] }> {
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
    if (of.productionId) {
      const [made] = await this.production.outputs(db, scope, [of.productionId]);
      if (!made) throw new NotFoundException('Manufacturing order not found');
      const own = { kind: 'PRODUCTION' as const, id: made.id, number: made.number, locationId: made.locationId, fromId: null, ordered: made.forSale ? new Map(made.goods.slice(0, 1).map((g) => [g.productId, g.quantity])) : new Map() };
      const goods: Quantities = new Map(made.goods.map((g) => [g.productId, g.quantity]));
      if (made.status !== 'DONE') return { number: made.number, partnerName: null, sources: made.status === 'CANCELLED' || made.status === 'DRAFT' ? [] : [{ ...own, isDone: false, goods }] };
      const posted = await db.stockOperation.findUnique({ where: { id: made.operationId! }, select: operationSelect });
      return { number: made.number, partnerName: null, sources: posted ? (await this.follow(db, actor, posted, new Set())).map((s) => (s.id === posted.id ? { ...s, ...own, locationId: s.locationId } : s)) : [] };
    }
    const batch = of.batchId ? await db.stockBatch.findFirst({ where: { id: of.batchId, ...scope }, select: { id: true, documentNumber: true } }) : null;
    if (of.batchId && !batch) throw new NotFoundException('Batch not found');
    const operations = await db.stockOperation.findMany({ where: { ...scope, ...(batch ? { batchId: batch.id } : { id: of.operationId! }) }, select: operationSelect, orderBy: { createdAt: 'asc' } });
    if (!batch && operations.length === 0) throw new NotFoundException('Stock operation not found');
    const sources: Source[] = [];
    const seen = new Set<string>();
    for (const op of operations) {
      // Goods of another owner, and goods picked for a sale, are for nobody else
      if (op.status === 'CANCELLED' || op.ownerId || op.salesOrderId || (op.type !== 'RECEIPT' && op.type !== 'INTERNAL_TRANSFER')) continue;
      sources.push(...(await this.follow(db, actor, op, seen)));
    }
    return { number: batch?.documentNumber ?? operations[0]!.documentNumber, partnerName: batch ? null : operations[0]!.partner?.name ?? null, sources };
  }

  private async follow(db: Db, actor: InventoryActor, op: Operation, seen: Set<string>): Promise<Source[]> {
    if (seen.has(op.id)) return [];
    seen.add(op.id);
    const byProduct = (lines: Operation['lines']) => lines.reduce((sum, l) => addTo(sum, l.productId, toBaseQuantity(l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor)), new Map() as Quantities);
    const next = await db.stockOperation.findMany({ where: { chainedPredecessorId: op.id, companyId: actor.companyId, status: { not: 'CANCELLED' } }, select: operationSelect });
    const source = { kind: 'TRANSFER' as const, id: op.id, number: op.documentNumber };
    if (OPEN.includes(op.status)) {
      // What was set aside is kept with the first step that is still open, and travels on from there
      let first = op;
      for (;;) {
        const before = first.chainedPredecessorId ? await db.stockOperation.findUnique({ where: { id: first.chainedPredecessorId }, select: operationSelect }) : null;
        if (!before || !OPEN.includes(before.status)) break;
        first = before;
      }
      let last = op;
      for (let step: Operation | null = next[0] ?? null; step; step = await db.stockOperation.findFirst({ where: { chainedPredecessorId: step.id, companyId: actor.companyId, status: { not: 'CANCELLED' } }, select: operationSelect })) last = step;
      return [{ ...source, id: first.id, number: first.documentNumber, isDone: false, locationId: last.destinationLocationId, fromId: op.type === 'INTERNAL_TRANSFER' ? op.sourceLocationId : null, goods: byProduct(op.lines), ordered: await this.orderedOf(db, op) }];
    }
    if (op.status !== 'DONE') return [];
    const moved = await db.stockMovement.groupBy({ by: ['productId', 'destinationLocationId'], where: { operationId: op.id }, _sum: { baseQuantity: true } });
    const goods: Quantities = new Map();
    for (const m of moved) addTo(goods, m.productId, m._sum.baseQuantity ?? ZERO);
    for (const n of next) for (const [productId, quantity] of byProduct(n.lines)) addTo(goods, productId, quantity.neg());
    for (const [productId, quantity] of goods) if (quantity.lte(0)) goods.delete(productId);
    const further: Source[] = [];
    for (const n of next) further.push(...(await this.follow(db, actor, n, seen)));
    if (goods.size === 0) return further;
    // shortcut: goods put away in several places count as being in the first one, split them per place when documents take from single shelves
    const at = moved.find((m) => goods.has(m.productId))!.destinationLocationId;
    return [{ ...source, isDone: true, locationId: at, fromId: null, goods, ordered: await this.orderedOf(db, op) }, ...further];
  }

  /** Bought for a sale that waits for it */
  private async orderedOf(db: Db, op: Operation): Promise<Quantities> {
    const lines = op.lines.flatMap((l) => (l.purchaseOrderLine?.salesOrderLineId ? [{ ...l, salesOrderLineId: l.purchaseOrderLine.salesOrderLineId }] : []));
    if (lines.length === 0) return new Map();
    const waiting = new Set((await db.stockSupply.findMany({ where: { waits: true, salesOrderLineId: { in: lines.map((l) => l.salesOrderLineId) } }, select: { salesOrderLineId: true, productId: true } })).map(supplyKey));
    return lines.filter((l) => waiting.has(supplyKey(l))).reduce((sum, l) => addTo(sum, l.productId, toBaseQuantity(l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor)), new Map() as Quantities);
  }

  /** Documents that take the products out of the warehouses the goods come to, and the ones that have some of them already */
  private async demandsFor(db: Db, actor: InventoryActor, sources: Source[], productIds: string[], having: AllocationDocument[]): Promise<Demand[]> {
    if (productIds.length === 0) return [];
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
    const warehouses = (await db.stockLocation.findMany({ where: { id: { in: sources.map((s) => s.locationId) }, warehouseId: { not: null } }, select: { warehouseId: true } })).map((l) => l.warehouseId!);
    const idsOf = (kind: AllocationKind) => having.filter((h) => h.kind === kind).map((h) => h.id);
    const wantsStock: Prisma.StockOperationWhereInput = { OR: [{ reservationRequestedAt: { not: null } }, { salesOrderId: { not: null } }, { lines: { some: { reservation: { status: 'ACTIVE' } } } }] };
    const [operations, needs, made] = await Promise.all([
      db.stockOperation.findMany({
        where: {
          ...scope,
          OR: [
            { id: { in: idsOf('TRANSFER') } },
            {
              type: { in: ['DELIVERY', 'INTERNAL_TRANSFER'] },
              status: { in: ['DRAFT', 'READY'] },
              ownerId: null,
              returnOfId: null,
              chainedPredecessorId: null,
              id: { notIn: sources.map((s) => s.id) },
              sourceLocation: { warehouseId: { in: warehouses } },
              lines: { some: { productId: { in: productIds } } },
              AND: [wantsStock],
            },
          ],
        },
        select: {
          id: true,
          documentNumber: true,
          type: true,
          status: true,
          isUrgent: true,
          scheduledDate: true,
          sourceLocationId: true,
          sourceLocation: { select: { code: true } },
          partner: { select: { name: true } },
          salesOrder: { select: { documentNumber: true } },
          origin: true,
          lines: { where: { productId: { in: productIds } }, select: { productId: true, salesOrderLineId: true, plannedQuantity: true, uom: { select: { conversionFactor: true } }, product: { select: { baseUom: { select: { conversionFactor: true } } } }, reservation: { select: { status: true, baseQuantity: true } } } },
        },
        orderBy: [{ isUrgent: 'desc' }, { scheduledDate: 'asc' }],
        take: 300,
      }),
      Promise.all([this.production.needs(db, scope, { productIds }), this.production.needs(db, scope, { ids: idsOf('PRODUCTION') })]).then(([some, mine]) => [...mine, ...some.filter((n) => !mine.some((m) => m.id === n.id))]),
      this.production.outputs(db, scope, idsOf('PRODUCTION')),
    ]);
    // Goods that were bought or made for the line itself come by themselves
    const own = new Set((await db.stockSupply.findMany({ where: { waits: true, salesOrderLineId: { in: operations.flatMap((o) => o.lines.flatMap((l) => l.salesOrderLineId ?? [])) } }, select: { salesOrderLineId: true, productId: true } })).map(supplyKey));
    const result: Demand[] = operations.map((o) => {
      const need: Quantities = new Map();
      const reserved: Quantities = new Map();
      for (const l of o.lines) {
        if (own.has(supplyKey(l))) continue;
        addTo(need, l.productId, toBaseQuantity(l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor));
        if (l.reservation?.status === 'ACTIVE') addTo(reserved, l.productId, l.reservation.baseQuantity);
      }
      return {
        kind: 'TRANSFER',
        id: o.id,
        locationId: o.sourceLocationId,
        need,
        reserved,
        dto: { kind: 'TRANSFER', id: o.id, number: o.documentNumber, type: o.type, isDone: !OPEN.includes(o.status), isUrgent: o.isUrgent, partnerName: o.partner?.name ?? null, reference: o.salesOrder?.documentNumber ?? o.origin, scheduledDate: o.scheduledDate.toISOString(), locationCode: o.sourceLocation.code },
      };
    });
    const finished = made.filter((m) => m.status === 'DONE');
    const orders = [...needs.map((n) => ({ ...n, isDone: false })), ...finished.map((m) => ({ ...m, scheduledAt: m.expectedAt, components: [], isDone: true }))].filter((o) => !sources.some((s) => s.id === o.id));
    const places = await db.stockLocation.findMany({ where: { id: { in: orders.map((o) => o.locationId) } }, select: { id: true, code: true, warehouseId: true } });
    const making = await this.production.documents(db, scope, orders.map((o) => o.id));
    const names = await db.product.findMany({ where: { id: { in: making.map((m) => m.productId) } }, select: { id: true, name: true } });
    for (const o of orders) {
      const place = places.find((p) => p.id === o.locationId)!;
      if (!having.some((h) => h.id === o.id) && !warehouses.includes(place.warehouseId ?? '')) continue;
      result.push({
        kind: 'PRODUCTION',
        id: o.id,
        locationId: o.locationId,
        need: new Map(o.components.map((c) => [c.productId, c.need])),
        reserved: new Map(o.components.map((c) => [c.productId, c.held])),
        dto: { kind: 'PRODUCTION', id: o.id, number: o.number, type: 'PRODUCTION', isDone: o.isDone, isUrgent: false, partnerName: null, reference: names.find((n) => n.id === making.find((m) => m.id === o.id)?.productId)?.name ?? null, scheduledDate: o.scheduledAt.toISOString(), locationCode: place.code },
      });
    }
    return result;
  }

  private async log(actor: InventoryActor, action: string, of: AllocationSourceDto, payload: Record<string, unknown>): Promise<void> {
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: of.productionId ? 'MrpProduction' : of.batchId ? 'StockBatch' : 'StockOperation', entityId: (of.operationId ?? of.batchId ?? of.productionId)!, payload });
  }
}
