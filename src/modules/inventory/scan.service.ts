import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type StockOperationType } from '@prisma/client';
import type { ScanAwaitingLot, ScanHomeDto, ScanMatchDto, ScanMatchKind, ScanResultDto, StockOperationDetailDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { endOfLocalDay } from '../../common/date-range';
import { ZERO, formatQuantity, fromBaseQuantity, roundToPrecision, toBaseQuantity } from './inventory.constants';
import { InventoryReportsService } from './inventory-reports.service';
import { KitLinesService } from './kit-lines.service';
import { StockLedgerRepository } from './stock-ledger.repository';
import { StockOperationsRepository } from './stock-operations.repository';
import { OUTGOING_TYPES, StockOperationsService, type InventoryActor } from './stock-operations.service';
import { splitLine } from './line-split';
import type { ScanDto, SetScannedLineDto, StartScanDto } from './dto/stock-tools.dto';
import { WarehousesService } from './warehouses.service';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;

const OPEN = ['DRAFT', 'READY'] as const;
const STARTABLE = ['RECEIPT', 'DELIVERY', 'INTERNAL_TRANSFER'] as const;
type StartableType = (typeof STARTABLE)[number];
const isStartable = (type: StockOperationType): type is StartableType => (STARTABLE as readonly StockOperationType[]).includes(type);

const productSelect = {
  id: true,
  name: true,
  trackingMethod: true,
  productType: true,
  baseUomId: true,
  baseUom: { select: { symbol: true, conversionFactor: true, roundingPrecision: true } },
} satisfies Prisma.ProductSelect;
const lineInclude = {
  uom: { select: { symbol: true, name: true, conversionFactor: true, roundingPrecision: true } },
  product: { select: productSelect },
  reservation: true,
} satisfies Prisma.StockOperationLineInclude;

type ScanProduct = Prisma.ProductGetPayload<{ select: typeof productSelect }>;
type Line = Prisma.StockOperationLineGetPayload<{ include: typeof lineInclude }>;
type Operation = Prisma.StockOperationGetPayload<{ include: { sourceLocation: { select: { code: true } }; destinationLocation: { select: { code: true } } } }> & { lines: Line[] };
type Found =
  | { kind: 'location'; location: { id: string; code: string; name: string } }
  | { kind: 'package'; package: { id: string; number: string } }
  | { kind: 'product'; product: ScanProduct; base: Prisma.Decimal }
  | { kind: 'lot'; lots: Array<{ id: string; lotNumber: string; product: ScanProduct }> };

/** One document being scanned: the locked operation and what the rules about it are */
interface Session {
  tx: Tx;
  actor: InventoryActor;
  op: Operation;
  outgoing: boolean;
  /** Made by hand: scanning may add products and go over what was planned. What follows an order may not. */
  manual: boolean;
  /** Something was written: the version of the document moves on */
  changed: boolean;
}

/** What is being taken or received */
interface Want {
  lot?: { id: string | null; number: string };
  /** The exact place it is taken from; without it, wherever the document planned it or where it is free */
  locationId?: string | null;
  packageId?: string;
  /** The message when the document does not ask for this much */
  tooMuch?: string;
}

/** The order line a document line serves: quantities never move from one order line to another */
const orderKey = (l: { salesOrderLineId: string | null; purchaseOrderLineId: string | null; returnOfLineId: string | null }) => l.salesOrderLineId ?? l.purchaseOrderLineId ?? l.returnOfLineId;
const baseOf = (l: Line, quantity: Prisma.Decimal) => toBaseQuantity(quantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor);
const roomOf = (l: Line) => Prisma.Decimal.max(ZERO, baseOf(l, l.plannedQuantity).sub(baseOf(l, l.doneQuantity)));
const isClosed = (l: Line) => Boolean(l.resultPackageId || l.destinationLocationId);

/** A UPC-A code is an EAN-13 with a zero in front: scanners and labels do not agree on which one they use */
function spellings(code: string): string[] {
  if (/^\d{12}$/.test(code)) return [code, `0${code}`];
  return /^0\d{12}$/.test(code) ? [code, code.slice(1)] : [code];
}

/** Barcode scanning (Odoo stock_barcode): what a code is, and what it does on an open transfer or count. Every scan is saved at once. */
@Injectable()
export class ScanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: StockLedgerRepository,
    private readonly repo: StockOperationsRepository,
    private readonly operations: StockOperationsService,
    private readonly reports: InventoryReportsService,
    private readonly kits: KitLinesService,
    private readonly warehouses: WarehousesService,
  ) {}

  // ------------------------------------------------------------ Before a document is open

  async home(actor: InventoryActor): Promise<ScanHomeDto> {
    const { tenantId, companyId } = actor;
    await this.warehouses.ensureOperationTypes(this.prisma, tenantId, companyId);
    const [counts, started, types, open] = await Promise.all([
      this.prisma.stockOperation.findMany({
        where: {
          tenantId, companyId, type: 'ADJUSTMENT', status: { in: [...OPEN] }, scheduledDate: { lte: endOfLocalDay(new Date()) },
          OR: [{ responsibleId: null }, { responsibleId: actor.userId ?? '' }],
        },
        orderBy: [{ scheduledDate: 'asc' }, { id: 'asc' }],
        take: 30,
        select: {
          id: true, documentNumber: true, status: true, type: true, scheduledDate: true,
          destinationLocation: { select: { code: true } }, responsible: { select: { fullName: true } }, lines: { select: { countedQuantity: true } },
        },
      }),
      this.prisma.stockOperation.findMany({
        where: { tenantId, companyId, type: { in: [...STARTABLE, 'DROPSHIP'] }, status: { in: [...OPEN] }, returnOfId: null, lines: { some: { doneQuantity: { gt: 0 } } } },
        orderBy: { updatedAt: 'desc' },
        take: 10,
        select: { id: true, documentNumber: true, status: true, type: true, partner: { select: { name: true } }, sourceLocation: { select: { code: true } }, destinationLocation: { select: { code: true } } },
      }),
      this.prisma.operationTypeConfig.findMany({
        where: { tenantId, companyId, isActive: true, type: { in: [...STARTABLE] } },
        orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, type: true, warehouseId: true, warehouse: { select: { name: true } } },
      }),
      this.prisma.stockOperation.groupBy({ by: ['operationTypeId', 'type', 'warehouseId', 'status'], where: { tenantId, companyId, status: { in: [...OPEN] }, type: { in: [...STARTABLE] } }, _count: true }),
    ]);
    // A transfer without its own type follows the first one of its kind and warehouse, as everywhere else
    const typeOf = (o: (typeof open)[number]) => o.operationTypeId ?? types.find((t) => t.type === o.type && t.warehouseId === o.warehouseId)?.id;
    return {
      counts: counts.map(({ destinationLocation, responsible, lines, scheduledDate, ...op }) => ({
        ...op,
        scheduledDate: scheduledDate.toISOString(),
        locationCode: destinationLocation.code,
        responsibleName: responsible?.fullName ?? null,
        lineCount: lines.length,
        countedCount: lines.filter((l) => l.countedQuantity !== null).length,
      })),
      started: started.map(({ partner, sourceLocation, destinationLocation, ...op }) => ({ ...op, partnerName: partner?.name ?? null, sourceLocationCode: sourceLocation.code, destinationLocationCode: destinationLocation.code })),
      operationTypes: types.map((t) => ({
        id: t.id,
        name: t.name,
        type: t.type,
        warehouseName: t.warehouse?.name ?? null,
        // A receipt has nothing to reserve: it can be received as soon as it exists
        ready: open.filter((o) => typeOf(o) === t.id && (o.status === 'READY' || t.type === 'RECEIPT')).reduce((n, o) => n + o._count, 0),
      })),
    };
  }

  /** Odoo's main menu scan: a transfer, an operation type, a location, a product, a lot or a package */
  async find(actor: InventoryActor, raw: string): Promise<ScanMatchDto> {
    const { tenantId, companyId } = actor;
    const code = raw.trim();
    const same = { equals: code, mode: 'insensitive' as const };
    const match = (kind: ScanMatchKind, id: string, title: string, subtitle: string | null, more: Partial<ScanMatchDto> = {}): ScanMatchDto => ({ kind, id, title, subtitle, operationType: null, isWave: false, stock: [], ...more });
    const stock = async (q: { productId?: string; locationId?: string; lotId?: string; packageIds?: string[] }) => (await this.reports.stock(tenantId, companyId, { groupBy: 'detail', limit: 200, ...q })).items;

    const op = await this.prisma.stockOperation.findFirst({ where: { tenantId, companyId, documentNumber: same }, select: { id: true, documentNumber: true, type: true, partner: { select: { name: true } } } });
    if (op) return match('operation', op.id, op.documentNumber, op.partner?.name ?? null, { operationType: op.type });
    const batch = await this.prisma.stockBatch.findFirst({ where: { tenantId, companyId, documentNumber: same }, select: { id: true, documentNumber: true, isWave: true } });
    if (batch) return match('batch', batch.id, batch.documentNumber, null, { isWave: batch.isWave });
    const type = await this.prisma.operationTypeConfig.findFirst({ where: { tenantId, companyId, isActive: true, sequencePrefix: same }, select: { id: true, name: true, type: true, warehouse: { select: { name: true } } } });
    if (type) return match('operation-type', type.id, type.name, type.warehouse?.name ?? null, { operationType: type.type });

    const found = await this.identify(this.prisma, actor, code);
    switch (found?.kind) {
      case 'location':
        return match('location', found.location.id, found.location.code, found.location.name, { stock: await stock({ locationId: found.location.id }) });
      case 'package': {
        const inside = await this.ledger.packageTree(this.prisma, companyId, 'inside', [found.package.id]);
        return match('package', found.package.id, found.package.number, null, { stock: await stock({ packageIds: inside.map((p) => p.id) }) });
      }
      case 'product':
        return match('product', found.product.id, found.product.name, found.base.eq(1) ? null : `Pack of ${formatQuantity(found.base)} ${found.product.baseUom.symbol}`, { stock: await stock({ productId: found.product.id }) });
      case 'lot': {
        const lot = found.lots[0]!;
        if (found.lots.length > 1) throw new BadRequestException(`Several products have the lot ${code}: ${found.lots.map((l) => l.product.name).join(', ')}. Scan the product first.`);
        return match('lot', lot.id, lot.lotNumber, lot.product.name, { stock: await stock({ lotId: lot.id }) });
      }
      default:
        throw new NotFoundException(`Nothing has the barcode "${code}"`);
    }
  }

  async typeToStart(actor: InventoryActor, dto: StartScanDto): Promise<StockOperationType> {
    if (dto.countLocationId) return 'ADJUSTMENT';
    if (dto.sourceLocationId) return 'INTERNAL_TRANSFER';
    return (await this.startableType(actor, dto.operationTypeId)).type;
  }

  private async startableType(actor: InventoryActor, id?: string) {
    const config = id ? await this.prisma.operationTypeConfig.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true } }) : null;
    if (!config) throw new NotFoundException('Operation type not found');
    const { type } = config;
    if (!isStartable(type)) throw new BadRequestException(type === 'ADJUSTMENT' ? 'Scan the location that you want to count' : `"${config.name}" cannot be started by scanning`);
    return { ...config, type };
  }

  /** An empty document to scan into. One that the same person left empty is used again, so looking around leaves no trail of drafts. */
  async start(actor: InventoryActor, dto: StartScanDto): Promise<StockOperationDetailDto> {
    const { tenantId, companyId, userId } = actor;
    const mine = { tenantId, companyId, status: 'DRAFT' as const, salesOrderId: null, purchaseOrderId: null, returnOfId: null, ownerId: null };
    if (dto.countLocationId) {
      const open = await this.prisma.stockOperation.findFirst({
        where: { ...mine, type: 'ADJUSTMENT', adjustmentReason: 'COUNT_CORRECTION', destinationLocationId: dto.countLocationId, OR: [{ responsibleId: null }, { responsibleId: userId ?? '' }] },
        orderBy: { scheduledDate: 'asc' },
        select: { id: true },
      });
      return open ? this.operations.getOperation(actor, open.id) : this.operations.create(actor, { type: 'ADJUSTMENT', adjustmentReason: 'COUNT_CORRECTION', destinationLocationId: dto.countLocationId, responsibleId: userId, lines: [] });
    }

    let type: StartableType = 'INTERNAL_TRANSFER';
    let operationTypeId: string | undefined;
    let warehouseId: string | null = null;
    let sourceLocationId: string | undefined;
    let destinationLocationId: string | undefined;
    if (dto.sourceLocationId) {
      const from = await this.prisma.stockLocation.findFirst({ where: { id: dto.sourceLocationId, tenantId, companyId, isActive: true, type: { in: ['INTERNAL', 'TRANSIT'] } }, select: { id: true, warehouseId: true, warehouse: { select: { stockLocationId: true } } } });
      if (!from) throw new NotFoundException('Location not found');
      warehouseId = from.warehouseId;
      sourceLocationId = from.id;
      // Anywhere in the warehouse: the destination of the goods is scanned after them
      destinationLocationId = from.warehouse?.stockLocationId ?? from.id;
    } else {
      const config = await this.startableType(actor, dto.operationTypeId);
      type = config.type;
      operationTypeId = config.id;
      warehouseId = config.warehouseId;
      sourceLocationId = config.defaultSourceLocationId ?? undefined;
      destinationLocationId = config.defaultDestinationLocationId ?? undefined;
      if (type === 'INTERNAL_TRANSFER') {
        const stock = warehouseId ? (await this.prisma.warehouse.findFirst({ where: { id: warehouseId, companyId }, select: { stockLocationId: true } }))?.stockLocationId : null;
        sourceLocationId ??= stock ?? undefined;
        destinationLocationId ??= stock ?? sourceLocationId;
      }
    }
    const empty = await this.prisma.stockOperation.findFirst({ where: { ...mine, type, ...(operationTypeId ? { operationTypeId } : {}), ...(sourceLocationId ? { sourceLocationId } : {}), createdById: userId, lines: { none: {} } }, select: { id: true } });
    if (empty) return this.operations.getOperation(actor, empty.id);
    return this.operations.create(actor, { type, operationTypeId, warehouseId, sourceLocationId, destinationLocationId, responsibleId: userId, lines: [] }, { samePlace: true });
  }

  // ------------------------------------------------------------ On an open document

  async scan(actor: InventoryActor, id: string, dto: ScanDto): Promise<ScanResultDto> {
    const code = dto.code.trim();
    const outcome = await this.onOpen(actor, id, async (s) => {
      const result = await this.apply(s, code, dto);
      s.changed = result.lineIds.length > 0;
      return result;
    });
    return { ...outcome, operation: await this.operations.getOperation(actor, id) };
  }

  private async apply(s: Session, code: string, dto: ScanDto): Promise<Omit<ScanResultDto, 'operation'>> {
    let found: Found | null = null;
    if (dto.awaiting) {
      const product = await this.product(s, dto.awaiting.productId);
      const known = await this.lotOf(s, product.id, code);
      // Another product or a location scanned instead of the number: the person went on
      if (!known) found = await this.identify(s.tx, s.actor, code, ['location', 'package', 'product']);
      if (!found) return this.takeLot(s, product, { id: known?.id ?? null, number: known?.lotNumber ?? code }, new Prisma.Decimal(dto.awaiting.quantity), dto);
    }
    found ??= await this.identify(s.tx, s.actor, code);
    switch (found?.kind) {
      case 'location':
        return this.scanLocation(s, found.location, dto);
      case 'package':
        return this.scanPackage(s, found.package);
      case 'product':
        return this.scanProduct(s, found.product, found.base, dto);
      case 'lot': {
        const here = found.lots.filter((l) => s.op.lines.some((x) => x.productId === l.product.id));
        const lots = here.length > 0 ? here : found.lots;
        if (lots.length > 1) throw new BadRequestException(`Several products have the lot ${code}: ${lots.map((l) => l.product.name).join(', ')}. Scan the product first.`);
        return this.takeLot(s, lots[0]!.product, { id: lots[0]!.id, number: lots[0]!.lotNumber }, new Prisma.Decimal(1), dto);
      }
      default:
        throw new NotFoundException(`Nothing has the barcode "${code}"`);
    }
  }

  /** A quantity (or lot number) typed on a line in place of scanning every piece */
  async setLine(actor: InventoryActor, id: string, lineId: string, dto: SetScannedLineDto): Promise<StockOperationDetailDto> {
    await this.onOpen(actor, id, async (s) => {
      const line = s.op.lines.find((l) => l.id === lineId);
      if (!line) throw new NotFoundException('This line is not on the document any more');
      const quantity = dto.quantity === null ? null : roundToPrecision(new Prisma.Decimal(dto.quantity), line.uom.roundingPrecision);
      const tracked = line.product.trackingMethod !== 'NONE';
      if (quantity && line.product.trackingMethod === 'SERIAL' && baseOf(line, quantity).gt(1)) throw new BadRequestException('One serial number is one piece: scan every piece');
      const number = dto.lotNumber?.trim();
      const data: Prisma.StockOperationLineUncheckedUpdateInput = {};
      if (tracked && number && number !== line.lotNumberSnapshot) {
        if (s.outgoing) throw new BadRequestException('Scan the lot that you take instead of changing its number');
        if (s.op.lines.some((l) => l.id !== line.id && l.productId === line.productId && l.lotNumberSnapshot === number)) throw new BadRequestException(`${number} is already on this document`);
        data.lotId = (await this.lotOf(s, line.productId, number))?.id ?? null;
        data.lotNumberSnapshot = number;
      }
      if (dto.expirationDate !== undefined) data.expirationDate = dto.expirationDate ? new Date(dto.expirationDate) : null;

      if (s.op.type === 'ADJUSTMENT') {
        await s.tx.stockOperationLine.update({ where: { id: line.id }, data: { ...data, countedQuantity: quantity } });
        return;
      }
      if (quantity === null) throw new BadRequestException('Enter a quantity');
      if (quantity.gt(0) && tracked && !(number || line.lotNumberSnapshot)) throw new BadRequestException(`Scan the ${line.product.trackingMethod === 'SERIAL' ? 'serial' : 'lot'} number of "${line.product.name}"`);
      if (quantity.isZero() && !s.outgoing) return this.putBack(s, line);
      if (s.outgoing && quantity.gt(line.doneQuantity)) await this.assertFree(s, line, baseOf(line, quantity.sub(line.doneQuantity)));
      if (quantity.gt(line.plannedQuantity)) {
        await this.ledger.lockProducts(s.tx, actor.companyId, [line.productId]);
        // What scanning split off the plan, or what is still open on another line, belongs to this line now
        const open = s.op.lines.filter((l) => l.id !== line.id && l.productId === line.productId && orderKey(l) === orderKey(line) && !isClosed(l) && roomOf(l).gt(0)).sort((a, b) => Number(Boolean(a.lotNumberSnapshot)) - Number(Boolean(b.lotNumberSnapshot)));
        const most = open.reduce((sum, l) => sum.add(roomOf(l)), baseOf(line, line.plannedQuantity));
        const wanted = baseOf(line, quantity);
        if (!s.manual && wanted.gt(most)) throw new BadRequestException(`This document asks for ${formatQuantity(this.inUnit(line, most))} ${line.uom.symbol} of "${line.product.name}"`);
        let rest = wanted.sub(baseOf(line, line.plannedQuantity));
        const held = { lotId: line.lotId, locationId: line.sourceLocationId ?? line.reservation?.locationId ?? s.op.sourceLocationId, packageId: line.packageId ?? line.reservation?.packageId ?? null };
        for (const donor of open) {
          const amount = Prisma.Decimal.min(rest, roomOf(donor));
          if (!amount.gt(0)) break;
          await this.movePlan(s, donor, line, amount, held);
          rest = rest.sub(amount);
        }
        data.plannedQuantity = this.inUnit(line, wanted);
        data.doneQuantity = data.plannedQuantity;
      } else data.doneQuantity = quantity;
      await this.save(s.tx, line, data);
    });
    return this.operations.getOperation(actor, id);
  }

  async removeLine(actor: InventoryActor, id: string, lineId: string): Promise<StockOperationDetailDto> {
    await this.onOpen(actor, id, async (s) => {
      const line = s.op.lines.find((l) => l.id === lineId);
      if (!line) throw new NotFoundException('This line is not on the document any more');
      if (!s.manual) throw new BadRequestException('This line comes from an order: set its quantity to 0 instead');
      await s.tx.stockOperationLine.delete({ where: { id: line.id } });
      await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'inventory.operation.line_removed', entity: 'StockOperation', entityId: id, payload: { product: line.product.name } });
    });
    return this.operations.getOperation(actor, id);
  }

  /** What was on the list and nobody counted: gone from the shelf (0), or left for another time */
  async settleUncounted(actor: InventoryActor, id: string, mode: 'zero' | 'skip'): Promise<StockOperationDetailDto> {
    await this.onOpen(actor, id, async (s) => {
      if (s.op.type !== 'ADJUSTMENT') throw new BadRequestException('This document is not a count');
      const open = { operationId: id, countedQuantity: null };
      if (mode === 'zero') return s.tx.stockOperationLine.updateMany({ where: open, data: { countedQuantity: 0 } });
      if (s.op.lines.every((l) => l.countedQuantity === null)) throw new BadRequestException('Nothing is counted yet');
      return s.tx.stockOperationLine.deleteMany({ where: open });
    });
    return this.operations.getOperation(actor, id);
  }

  // ------------------------------------------------------------ What a code is

  private async identify(db: Db, actor: InventoryActor, code: string, kinds: Array<Found['kind']> = ['location', 'package', 'product', 'lot']): Promise<Found | null> {
    const mine = { tenantId: actor.tenantId, companyId: actor.companyId };
    const same = { equals: code, mode: 'insensitive' as const };
    if (kinds.includes('location')) {
      const location = await db.stockLocation.findFirst({ where: { ...mine, isActive: true, type: { in: ['INTERNAL', 'TRANSIT'] }, OR: [{ barcode: same }, { code: same }] }, select: { id: true, code: true, name: true } });
      if (location) return { kind: 'location', location };
    }
    if (kinds.includes('package')) {
      const pkg = await db.stockPackage.findFirst({ where: { ...mine, number: same }, select: { id: true, number: true } });
      if (pkg) return { kind: 'package', package: pkg };
    }
    if (kinds.includes('product')) {
      const goods = { ...mine, isActive: true, productType: 'GOODS' as const };
      const product = await db.product.findFirst({ where: { ...goods, barcode: { in: spellings(code) } }, select: productSelect });
      if (product) return { kind: 'product', product, base: new Prisma.Decimal(1) };
      const pack = await db.productPackaging.findFirst({ where: { ...mine, barcode: { in: spellings(code) }, product: goods }, select: { quantity: true, product: { select: productSelect } } });
      if (pack) return { kind: 'product', product: pack.product, base: pack.quantity };
      const bySku = await db.product.findFirst({ where: { ...goods, internalReference: same }, select: productSelect });
      if (bySku) return { kind: 'product', product: bySku, base: new Prisma.Decimal(1) };
    }
    if (kinds.includes('lot')) {
      const lots = await db.lotSerial.findMany({ where: { ...mine, lotNumber: code }, select: { id: true, lotNumber: true, product: { select: productSelect } }, take: 5 });
      if (lots.length > 0) return { kind: 'lot', lots };
    }
    return null;
  }

  private async product(s: Session, id: string): Promise<ScanProduct> {
    const product = await s.tx.product.findFirst({ where: { id, tenantId: s.actor.tenantId, companyId: s.actor.companyId, isActive: true, productType: 'GOODS' }, select: productSelect });
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  private lotOf(s: Session, productId: string, lotNumber: string) {
    return s.tx.lotSerial.findUnique({ where: { companyId_productId_lotNumber: { companyId: s.actor.companyId, productId, lotNumber } }, select: { id: true, lotNumber: true } });
  }

  // ------------------------------------------------------------ What a scan does

  private async scanLocation(s: Session, location: { id: string; code: string }, dto: ScanDto): Promise<Omit<ScanResultDto, 'operation'>> {
    const { op, tx } = s;
    const at = { id: location.id, code: location.code };
    const result = (outcome: ScanResultDto['outcome'], message: string, lineIds: string[] = []) => ({ outcome, message, lineIds, location: at, awaiting: null });
    if (op.type === 'ADJUSTMENT') {
      return at.id === op.destinationLocationId ? result('source', `Counting ${at.code}`) : result('count-elsewhere', `This count is for ${op.destinationLocation.code}`);
    }
    const under = async (id: string) => (await this.ledger.subtreeIds(tx, s.actor.companyId, id)).includes(at.id);
    const isSource = s.outgoing && (await under(op.sourceLocationId));
    const isDestination = op.type !== 'DELIVERY' && op.type !== 'DROPSHIP' && (await under(op.destinationLocationId));
    const recent = op.lines.filter((l) => (dto.recentLineIds ?? []).includes(l.id) && l.doneQuantity.gt(0) && !l.destinationLocationId);
    if (isDestination && recent.length > 0) {
      let sequence = this.lastSequence(op);
      for (const l of recent) await splitLine(tx, l, l.doneQuantity, { destinationLocationId: at.id }, ++sequence);
      return result('destination', `${recent.length} ${recent.length === 1 ? 'line goes' : 'lines go'} to ${at.code}`, recent.map((l) => l.id));
    }
    if (isSource) return result('source', `Taking from ${at.code}`);
    if (isDestination) throw new BadRequestException(`Scan the products first, then ${at.code} where you put them`);
    throw new BadRequestException(`${at.code} does not belong to this document (${op.sourceLocation.code} → ${op.destinationLocation.code})`);
  }

  private async scanPackage(s: Session, pkg: { id: string; number: string }): Promise<Omit<ScanResultDto, 'operation'>> {
    const { op, tx } = s;
    const { companyId } = s.actor;
    if (op.type === 'ADJUSTMENT') throw new BadRequestException('Count what is inside the package: scan the products');
    const inside = (await this.ledger.packageTree(tx, companyId, 'inside', [pkg.id])).map((p) => p.id);
    const rows = await this.ledger.packaged(tx, companyId, { packageIds: inside });
    const source = s.outgoing ? await this.ledger.subtreeIds(tx, companyId, op.sourceLocationId) : [];
    const here = rows.filter((r) => source.includes(r.locationId));

    if (here.length > 0) {
      if (op.lines.some((l) => l.doneQuantity.gt(0) && l.packageId && inside.includes(l.packageId))) throw new ConflictException(`Package ${pkg.number} is already scanned`);
      if (here.some((r) => r.ownerId !== op.ownerId)) throw new BadRequestException(`What is in package ${pkg.number} has another owner than this transfer`);
      if ((await this.ledger.reservedInPackages(tx, companyId, inside, op.id)).size > 0) throw new BadRequestException(`Package ${pkg.number} is reserved for another transfer`);
      const lots = new Map((await tx.lotSerial.findMany({ where: { id: { in: here.flatMap((r) => r.lotId ?? []) } }, select: { id: true, lotNumber: true } })).map((l) => [l.id, l.lotNumber]));
      const lineIds: string[] = [];
      for (const r of here) {
        const product = await this.product(s, r.productId);
        const lot = r.lotId ? { id: r.lotId, number: lots.get(r.lotId)! } : undefined;
        lineIds.push(...(await this.claim(s, product, r.quantity, { lot, locationId: r.locationId, packageId: r.packageId, tooMuch: `Package ${pkg.number} holds more "${product.name}" than this document asks for: scan the products one by one` })));
      }
      return { outcome: 'done', message: `Package ${pkg.number}: everything in it is taken`, lineIds, location: null, awaiting: null };
    }

    // An empty package, or one that is already at the destination: what was scanned goes into it
    const target = s.outgoing && op.type === 'DELIVERY' ? [] : await this.ledger.subtreeIds(tx, companyId, op.destinationLocationId);
    const elsewhere = rows.find((r) => !target.includes(r.locationId));
    if (elsewhere) {
      const place = await tx.stockLocation.findUniqueOrThrow({ where: { id: elsewhere.locationId }, select: { code: true } });
      throw new BadRequestException(`Package ${pkg.number} is at ${place.code}, not at the source of this document`);
    }
    const loose = op.lines.filter((l) => l.doneQuantity.gt(0) && !l.resultPackageId);
    if (loose.length === 0) throw new BadRequestException(`Scan the products first, then the package ${pkg.number} that they go into`);
    let sequence = this.lastSequence(op);
    for (const l of loose) await splitLine(tx, l, l.doneQuantity, { resultPackageId: pkg.id }, ++sequence);
    return { outcome: 'packed', message: `${loose.length} ${loose.length === 1 ? 'line' : 'lines'} in package ${pkg.number}`, lineIds: loose.map((l) => l.id), location: null, awaiting: null };
  }

  private async scanProduct(s: Session, product: ScanProduct, base: Prisma.Decimal, dto: ScanDto): Promise<Omit<ScanResultDto, 'operation'>> {
    if (s.op.type !== 'ADJUSTMENT' && !s.op.lines.some((l) => l.productId === product.id)) {
      const parts = await this.kits.expand(s.tx, { tenantId: s.actor.tenantId, companyId: s.actor.companyId }, [{ productId: product.id, uomId: product.baseUomId, plannedQuantity: base.toNumber() }]);
      if (parts.length !== 1 || parts[0]!.productId !== product.id) return this.takeKit(s, product, parts, dto);
    }
    if (product.trackingMethod === 'NONE') {
      const lineIds = await this.take(s, product, base, { locationId: dto.sourceLocationId });
      return { outcome: 'done', message: this.progress(s, product), lineIds, location: null, awaiting: null };
    }
    this.assertWanted(s, product);
    const awaiting: ScanAwaitingLot = { productId: product.id, productName: product.name, trackingMethod: product.trackingMethod, quantity: (product.trackingMethod === 'SERIAL' ? new Prisma.Decimal(1) : base).toString() };
    return { outcome: 'need-lot', message: `Scan the ${product.trackingMethod === 'SERIAL' ? 'serial' : 'lot'} number of "${product.name}"`, lineIds: [], location: null, awaiting };
  }

  private async takeKit(s: Session, kit: ScanProduct, parts: Array<{ productId: string; uomId: string; plannedQuantity: number }>, dto: ScanDto): Promise<Omit<ScanResultDto, 'operation'>> {
    const lineIds: string[] = [];
    for (const part of parts) {
      const product = await this.product(s, part.productId);
      if (product.trackingMethod !== 'NONE') throw new BadRequestException(`"${kit.name}" is a kit with parts that have a lot or serial number: scan its parts one by one`);
      const uom = await s.tx.uom.findUniqueOrThrow({ where: { id: part.uomId }, select: { conversionFactor: true } });
      lineIds.push(...(await this.claim(s, product, toBaseQuantity(new Prisma.Decimal(part.plannedQuantity), uom.conversionFactor, product.baseUom.conversionFactor), { locationId: dto.sourceLocationId })));
    }
    return { outcome: 'done', message: `Kit "${kit.name}": ${parts.length} parts`, lineIds, location: null, awaiting: null };
  }

  private async takeLot(s: Session, product: ScanProduct, lot: { id: string | null; number: string }, quantity: Prisma.Decimal, dto: ScanDto): Promise<Omit<ScanResultDto, 'operation'>> {
    if (product.trackingMethod === 'NONE') throw new BadRequestException(`"${product.name}" is not tracked by lot any more: scan the product`);
    const serial = product.trackingMethod === 'SERIAL';
    if (lot.number.length > 100) throw new BadRequestException('A lot or serial number has at most 100 characters');
    this.assertWanted(s, product);
    if (s.op.type !== 'ADJUSTMENT') {
      if (serial && s.op.lines.some((l) => l.productId === product.id && l.lotNumberSnapshot === lot.number && l.doneQuantity.gt(0))) throw new ConflictException(`Serial ${lot.number} is already scanned`);
      if (s.outgoing && !lot.id) throw new NotFoundException(`"${product.name}" has no ${serial ? 'serial' : 'lot'} ${lot.number}`);
      if (!s.outgoing) await this.assertMayReceive(s, product, lot);
    }
    const lineIds = await this.take(s, product, serial ? new Prisma.Decimal(1) : quantity, { lot, locationId: dto.sourceLocationId });
    return { outcome: 'done', message: `${lot.number} · ${this.progress(s, product)}`, lineIds, location: null, awaiting: null };
  }

  /** The rules of the operation type on lot numbers, told at the scan and not after two hundred of them */
  private async assertMayReceive(s: Session, product: ScanProduct, lot: { id: string | null; number: string }): Promise<void> {
    const config = s.op.returnOfId ? null : await this.repo.typeConfigOf(s.tx, s.op);
    if (config && lot.id && !config.useExistingLots) throw new BadRequestException(`"${config.name}" takes new numbers only: ${lot.number} of "${product.name}" already exists`);
    if (config && !lot.id && !config.useCreateLots) throw new BadRequestException(`"${config.name}" takes existing numbers only: "${product.name}" has no ${lot.number}`);
    if (lot.id && product.trackingMethod === 'SERIAL' && (await this.ledger.ownedOfLot(s.tx, s.actor.companyId, lot.id)).gt(0)) throw new BadRequestException(`Serial ${lot.number} of "${product.name}" is already in stock`);
  }

  private assertWanted(s: Session, product: ScanProduct): void {
    if (s.manual || s.op.lines.some((l) => l.productId === product.id)) return;
    throw new BadRequestException(`"${product.name}" is not on this document`);
  }

  private take(s: Session, product: ScanProduct, base: Prisma.Decimal, want: Want): Promise<string[]> {
    return s.op.type === 'ADJUSTMENT' ? this.count(s, product, base, want) : this.claim(s, product, base, want);
  }

  private async count(s: Session, product: ScanProduct, base: Prisma.Decimal, want: Want): Promise<string[]> {
    const { tx, op } = s;
    const lot = want.lot;
    const line = op.lines.find((l) => l.productId === product.id && (!lot || l.lotNumberSnapshot === lot.number)) ?? op.lines.find((l) => lot && l.productId === product.id && !l.lotNumberSnapshot && l.countedQuantity === null);
    if (line && product.trackingMethod === 'SERIAL' && line.countedQuantity?.gt(0)) throw new ConflictException(`Serial ${lot!.number} is already counted`);
    const lotData = lot ? { lotId: lot.id, lotNumberSnapshot: lot.number } : {};
    if (line) {
      await this.countableIn(s, line, base);
      line.countedQuantity = (line.countedQuantity ?? ZERO).add(fromBaseQuantity(base, line.uom.conversionFactor, line.product.baseUom.conversionFactor));
      await tx.stockOperationLine.update({ where: { id: line.id }, data: { ...lotData, countedQuantity: line.countedQuantity } });
      return [line.id];
    }
    return [await this.addLine(s, product, { countedQuantity: base, ...lotData })];
  }

  /**
   * Puts a scanned quantity on the document. What the document planned for the product is used first: the line that holds exactly this
   * lot, place and package, else planned quantity moves from another line of the product to a line for it (a receipt of ten pieces
   * becomes ten lines, one per serial). Only a document made by hand grows beyond its plan.
   */
  private async claim(s: Session, product: ScanProduct, base: Prisma.Decimal, want: Want): Promise<string[]> {
    const { tx, op } = s;
    const { companyId } = s.actor;
    this.assertWanted(s, product);
    await this.ledger.lockProducts(tx, companyId, [product.id]);
    const touched = new Set<string>();
    let left = base;
    const hasLot = (l: Line) => !want.lot || l.lotNumberSnapshot === want.lot.number;
    const open = () => op.lines.filter((l) => l.productId === product.id && !isClosed(l) && roomOf(l).gt(0));
    const add = async (l: Line, amount: Prisma.Decimal, data: Prisma.StockOperationLineUncheckedUpdateInput = {}) => {
      await this.countableIn(s, l, amount);
      await this.save(tx, l, { ...data, doneQuantity: this.inUnit(l, baseOf(l, l.doneQuantity).add(amount)) });
      touched.add(l.id);
      left = left.sub(amount);
    };

    // 1. Lines that already stand for exactly this
    for (const l of open().filter(hasLot)) {
      if (!left.gt(0)) break;
      const r = l.reservation;
      if (s.outgoing && !(r && (!want.locationId || r.locationId === want.locationId) && (!want.packageId || r.packageId === want.packageId))) continue;
      const held = s.outgoing ? Prisma.Decimal.max(ZERO, r!.baseQuantity.sub(baseOf(l, l.doneQuantity))) : roomOf(l);
      const amount = Prisma.Decimal.min(left, held, roomOf(l));
      if (amount.gt(0)) await add(l, amount, r?.packageId && !l.packageId ? { packageId: r.packageId } : {});
    }
    if (!left.gt(0)) return Array.from(touched);

    // 2. Where the rest comes from
    let pieces: Array<{ locationId: string | null; packageId: string | null; base: Prisma.Decimal }> = [{ locationId: null, packageId: null, base: left }];
    if (s.outgoing) {
      const free = await this.ledger.freePieces(tx, companyId, want.locationId ?? op.sourceLocationId, product.id, want.lot?.id ?? null, left, op.id, this.takenSoFar(op), { ownerId: op.ownerId, packageId: want.packageId });
      const total = free.reduce((sum, p) => sum.add(p.base), ZERO);
      if (total.lt(left)) throw new BadRequestException(await this.shortage(s, product, want, total));
      pieces = free.map((p) => ({ ...p, locationId: p.locationId === op.sourceLocationId ? null : p.locationId }));
    }

    for (const piece of pieces) {
      const isIt = (l: Line) => !isClosed(l) && l.productId === product.id && hasLot(l) && (l.sourceLocationId ?? null) === piece.locationId && (l.packageId ?? null) === piece.packageId;
      const identity = { ...(want.lot ? { lotId: want.lot.id, lotNumberSnapshot: want.lot.number } : {}), sourceLocationId: piece.locationId, packageId: piece.packageId };
      const held = { lotId: want.lot?.id ?? null, locationId: piece.locationId ?? op.sourceLocationId, packageId: piece.packageId };
      let rest = piece.base;
      // Its own line first, then lines nobody chose a lot for, then lines that planned another lot
      const donors = open().sort((a, b) => Number(isIt(b)) - Number(isIt(a)) || Number(Boolean(a.lotNumberSnapshot)) - Number(Boolean(b.lotNumberSnapshot)) || a.sequence - b.sequence);
      for (const donor of donors) {
        if (!rest.gt(0)) break;
        const amount = Prisma.Decimal.min(rest, roomOf(donor));
        rest = rest.sub(amount);
        const target = op.lines.find((l) => l.id !== donor.id && isIt(l) && orderKey(l) === orderKey(donor) && l.doneQuantity.gt(0));
        if (isIt(donor) || (!target && donor.doneQuantity.isZero() && amount.eq(roomOf(donor)))) {
          await add(donor, amount, identity);
          if (donor.reservation) await this.hold(tx, donor, donor.reservation.baseQuantity, held);
          continue;
        }
        const line = target ?? (await this.copyLine(s, donor, identity));
        await this.movePlan(s, donor, line, amount, held);
        await add(line, amount);
      }
      if (!rest.gt(0)) continue;
      if (!s.manual) throw new BadRequestException(want.tooMuch ?? `Everything this document asks for of "${product.name}" is already scanned`);
      const line = op.lines.find((l) => isIt(l) && l.doneQuantity.gt(0));
      if (line) {
        await this.countableIn(s, line, rest);
        await this.save(tx, line, { plannedQuantity: this.inUnit(line, baseOf(line, line.plannedQuantity).add(rest)) });
        await add(line, rest);
        if (op.status === 'READY' && s.outgoing) await this.hold(tx, line, (line.reservation?.baseQuantity ?? ZERO).add(rest), held);
      } else {
        const id = await this.addLine(s, product, { plannedQuantity: rest, doneQuantity: rest, ...identity });
        touched.add(id);
        left = left.sub(rest);
        if (op.status === 'READY' && s.outgoing) await this.hold(tx, op.lines.find((l) => l.id === id)!, rest, held);
      }
    }
    return Array.from(touched);
  }

  /** Planned quantity (base units) goes from one line to another, with what is reserved for it; a line with nothing left disappears */
  private async movePlan(s: Session, from: Line, to: Line, amount: Prisma.Decimal, held: { lotId: string | null; locationId: string; packageId: string | null }): Promise<void> {
    await this.countableIn(s, from, amount);
    await this.countableIn(s, to, amount);
    const moved = Prisma.Decimal.min(amount, from.reservation?.baseQuantity ?? ZERO);
    const planned = baseOf(from, from.plannedQuantity).sub(amount);
    if (from.reservation) await this.hold(s.tx, from, from.reservation.baseQuantity.sub(moved));
    await this.save(s.tx, to, { plannedQuantity: this.inUnit(to, baseOf(to, to.plannedQuantity).add(amount)) });
    if (moved.gt(0)) await this.hold(s.tx, to, (to.reservation?.baseQuantity ?? ZERO).add(moved), held);
    if (planned.gt(0)) return this.save(s.tx, from, { plannedQuantity: this.inUnit(from, planned) });
    await s.tx.stockOperationLine.delete({ where: { id: from.id } });
    s.op.lines.splice(s.op.lines.indexOf(from), 1);
  }

  // ------------------------------------------------------------ Lines

  /** Runs one change on a locked, open document and moves its version on, so a page that shows the older state notices */
  private async onOpen<T>(actor: InventoryActor, id: string, change: (s: Session) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        if (!(await this.ledger.lockOperation(tx, actor.tenantId, actor.companyId, id))) throw new NotFoundException('Stock operation not found');
        const op = await tx.stockOperation.findUniqueOrThrow({
          where: { id },
          include: { sourceLocation: { select: { code: true } }, destinationLocation: { select: { code: true } }, lines: { include: lineInclude, orderBy: [{ sequence: 'asc' }, { id: 'asc' }] } },
        });
        if (op.status === 'DONE') throw new ConflictException(`${op.documentNumber} is already done`);
        if (op.status === 'CANCELLED') throw new ConflictException(`${op.documentNumber} is cancelled`);
        if (op.type === 'PRODUCTION') throw new BadRequestException('A manufacturing document is not scanned here');
        const session: Session = { tx, actor, op, outgoing: OUTGOING_TYPES.includes(op.type), manual: !op.salesOrderId && !op.purchaseOrderId && !op.returnOfId && !op.chainedPredecessorId, changed: true };
        const result = await change(session);
        if (session.changed) await tx.stockOperation.update({ where: { id }, data: { version: { increment: 1 } } });
        return result;
      },
      { timeout: 20000, maxWait: 10000 },
    );
  }

  private async save(tx: Tx, line: Line, data: Prisma.StockOperationLineUncheckedUpdateInput): Promise<void> {
    await tx.stockOperationLine.update({ where: { id: line.id }, data });
    Object.assign(line, data);
  }

  private async addLine(s: Session, product: ScanProduct, data: Partial<Prisma.StockOperationLineUncheckedCreateInput>): Promise<string> {
    const line = await s.tx.stockOperationLine.create({
      data: { tenantId: s.actor.tenantId, companyId: s.actor.companyId, operationId: s.op.id, sequence: this.lastSequence(s.op) + 1, productId: product.id, uomId: product.baseUomId, ...data },
      include: lineInclude,
    });
    s.op.lines.push(line);
    return line.id;
  }

  /** An empty line for the same order line, in the same unit */
  private async copyLine(s: Session, of: Line, identity: Partial<Prisma.StockOperationLineUncheckedCreateInput>): Promise<Line> {
    const id = await this.addLine(s, of.product, {
      uomId: of.uomId, plannedQuantity: ZERO, salesOrderLineId: of.salesOrderLineId, purchaseOrderLineId: of.purchaseOrderLineId, returnOfLineId: of.returnOfLineId, ...identity,
    });
    return s.op.lines.find((l) => l.id === id)!;
  }

  /** Sets what a line reserves, and where; nothing left to reserve removes it */
  private async hold(tx: Tx, line: Line, base: Prisma.Decimal, at?: { lotId: string | null; locationId: string; packageId: string | null }): Promise<void> {
    if (!base.gt(0)) {
      if (line.reservation) await tx.stockReservation.delete({ where: { id: line.reservation.id } });
      line.reservation = null;
    } else if (line.reservation) {
      line.reservation = await tx.stockReservation.update({ where: { id: line.reservation.id }, data: { baseQuantity: base, ...at } });
    } else if (at) {
      const op = await tx.stockOperation.findUniqueOrThrow({ where: { id: line.operationId }, select: { ownerId: true } });
      line.reservation = await tx.stockReservation.create({ data: { tenantId: line.tenantId, companyId: line.companyId, operationLineId: line.id, productId: line.productId, ownerId: op.ownerId, baseQuantity: base, ...at } });
    }
  }

  private inUnit(line: Line, base: Prisma.Decimal): Prisma.Decimal {
    return fromBaseQuantity(base, line.uom.conversionFactor, line.product.baseUom.conversionFactor);
  }

  /** One piece of a line in dozens is no number of dozens: the line is counted in the base unit from then on */
  private async countableIn(s: Session, line: Line, base: Prisma.Decimal): Promise<void> {
    if (line.uomId === line.product.baseUomId) return;
    const quantity = roundToPrecision(this.inUnit(line, base), line.uom.roundingPrecision);
    if (baseOf(line, quantity).eq(base)) return;
    const counted = line.countedQuantity && baseOf(line, line.countedQuantity);
    const uom = await s.tx.uom.findUniqueOrThrow({ where: { id: line.product.baseUomId }, select: lineInclude.uom.select });
    await this.save(s.tx, line, { uomId: line.product.baseUomId, plannedQuantity: baseOf(line, line.plannedQuantity), doneQuantity: baseOf(line, line.doneQuantity), ...(counted ? { countedQuantity: counted } : {}) });
    line.uom = uom;
  }

  /** A received piece that was scanned by mistake: its planned quantity goes back to the line it was taken from */
  private async putBack(s: Session, line: Line): Promise<void> {
    const plain = { doneQuantity: ZERO, resultPackageId: null, destinationLocationId: null, expirationDate: null, lotId: null, lotNumberSnapshot: null };
    // (only a line that scanning split off: two lines somebody planned stay two lines)
    const other = (line.lotNumberSnapshot || isClosed(line)) && s.op.lines.find((l) => l.id !== line.id && l.productId === line.productId && orderKey(l) === orderKey(line) && l.uomId === line.uomId && !l.lotNumberSnapshot && !isClosed(l));
    if (!other) return this.save(s.tx, line, plain);
    await this.save(s.tx, other, { plannedQuantity: other.plannedQuantity.add(line.plannedQuantity) });
    await s.tx.stockOperationLine.delete({ where: { id: line.id } });
  }

  /** What the lines of this document already took from each place, as `freePieces` counts it */
  private takenSoFar(op: Operation): Map<string, Prisma.Decimal> {
    const taken = new Map<string, Prisma.Decimal>();
    for (const l of op.lines) {
      if (!l.doneQuantity.gt(0)) continue;
      const at = l.sourceLocationId ?? l.reservation?.locationId ?? op.sourceLocationId;
      const packageId = l.packageId ?? l.reservation?.packageId ?? '';
      const base = baseOf(l, l.doneQuantity);
      // A lot is counted on its own and as part of its product
      for (const key of [`${l.lotId ?? l.productId}|${at}`, `package:${packageId}|${l.lotId ?? l.productId}|${at}`]) taken.set(key, (taken.get(key) ?? ZERO).add(base));
    }
    return taken;
  }

  private async assertFree(s: Session, line: Line, more: Prisma.Decimal): Promise<void> {
    const at = line.sourceLocationId ?? line.reservation?.locationId;
    const free = await this.ledger.freeAt(s.tx, s.actor.companyId, at ?? s.op.sourceLocationId, line.productId, line.lotId, s.op.id, s.op.ownerId, Boolean(at));
    const taken = s.op.lines
      .filter((l) => l.productId === line.productId && (!line.lotId || l.lotId === line.lotId) && (!at || (l.sourceLocationId ?? l.reservation?.locationId ?? s.op.sourceLocationId) === at))
      .reduce((sum, l) => sum.add(baseOf(l, l.doneQuantity)), ZERO);
    if (taken.add(more).gt(free)) throw new BadRequestException(await this.shortage(s, line.product, { lot: line.lotNumberSnapshot ? { id: line.lotId, number: line.lotNumberSnapshot } : undefined, locationId: at }, Prisma.Decimal.max(ZERO, free.sub(taken))));
  }

  private async shortage(s: Session, product: ScanProduct, want: Want, free: Prisma.Decimal): Promise<string> {
    const place = want.locationId ? (await s.tx.stockLocation.findUniqueOrThrow({ where: { id: want.locationId }, select: { code: true } })).code : s.op.sourceLocation.code;
    const what = want.lot ? `${want.lot.number} of "${product.name}"` : `"${product.name}"`;
    return free.gt(0) ? `Only ${formatQuantity(free)} ${product.baseUom.symbol} more of ${what} is free at ${place}` : `No ${what} is free at ${place}`;
  }

  private progress(s: Session, product: ScanProduct): string {
    const lines = s.op.lines.filter((l) => l.productId === product.id);
    const sum = (of: (l: Line) => Prisma.Decimal) => lines.reduce((total, l) => total.add(baseOf(l, of(l))), ZERO);
    if (s.op.type === 'ADJUSTMENT') return `${product.name}: ${formatQuantity(sum((l) => l.countedQuantity ?? ZERO))} ${product.baseUom.symbol}`;
    return `${product.name}: ${formatQuantity(sum((l) => l.doneQuantity))} of ${formatQuantity(sum((l) => l.plannedQuantity))} ${product.baseUom.symbol}`;
  }

  private lastSequence(op: Operation): number {
    return Math.max(0, ...op.lines.map((l) => l.sequence));
  }
}
