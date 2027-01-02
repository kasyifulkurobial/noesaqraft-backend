import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  HttpException,
  Logger,
} from '@nestjs/common';
import { Prisma, StockOperationStatus, StockOperationType } from '@prisma/client';
import type {
  LinkedOperationRef,
  PaginatedResult,
  StockOperationDetailDto,
  StockOperationListItemDto,
  ValidateStockOperationResult,
} from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { documentDateOf } from '../../common/document-date';
import { assertOwned } from '../../core/commercial/ownership';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import { DomainEventsService } from '../../core/events/domain-events.service';
import { AuditService } from '../../core/audit/audit.service';
import { StockLedgerRepository } from './stock-ledger.repository';
import { isBooked } from './shipment-view';
import { StockOperationsRepository } from './stock-operations.repository';
import { WarehousesService } from './warehouses.service';
import { InventoryValuationService } from './inventory-valuation.service';
import { jakartaDay } from '../../common/date-range';
import { addDays } from './count-schedule';
import { AutoBatchService } from './auto-batch.service';
import { PackageLedgerService } from './package-ledger.service';
import { KitLinesService, StockDemand } from './kit-lines.service';
import { routeSteps, stepsKey, type RouteRule, type RouteStep } from './route-engine';
import { StockRoutesService } from './stock-routes.service';
import { StockSupplyService, supplyKey } from './stock-supply.service';
import { StockAllocationLedgerService, addTo, type AllocationDocument, type AllocationOutcome, type Quantities } from './stock-allocation-ledger.service';
import { ProductionSupplyService } from '../../core/events/production-supply.service';
import { QualityGateService } from './quality-gate.service';
import { splitLine } from './line-split';
import { LotFefoService, lotAtKey } from './lot-fefo.service';
import { PutawayRulesService, type PutawayGoods, type PutawayPending } from './putaway-rules.service';
import {
  ZERO,
  formatQuantity,
  fromBaseQuantity,
  lotDatesFor,
  toBaseQuantity,
  roundToPrecision,
} from './inventory.constants';
import {
  CancelStockOperationDto,
  CreateReturnOperationDto,
  CreateStockOperationDto,
  QueryOperationsDto,
  StockOperationInfoDto,
  StockOperationLineDto,
  UpdateOperationInfoDto,
  UpdateStockOperationDto,
  ValidateStockOperationDto,
} from './dto/inventory.dto';

export interface InventoryActor {
  tenantId: string;
  companyId: string;
  userId: string | null;
}

export type OrderKind = 'sales' | 'purchase';

type PushRules = ((line: { productId: string; salesOrderLineId?: string | null; purchaseOrderLineId?: string | null }, at: string) => RouteRule | null) | null;

/** The delivery method chosen on the sales order */
type OrderShipping = { carrierId: string | null; courierService: string | null; courierServiceName: string | null };

type LineCreate = Omit<Prisma.StockOperationLineUncheckedCreateInput, 'operationId'>;

/** A stock document posted at once by another module (e.g. POS) inside that module's transaction. */
export interface ImmediateStockRequest {
  /** DELIVERY: goods leave `locationId` for the Customer location. RECEIPT: goods come back from the Customer location. */
  type: 'DELIVERY' | 'RECEIPT';
  locationId: string;
  partnerId?: string | null;
  notes: string;
  /**
   * `lotId`: the lot or serial sold or returned. A sale of a tracked product without one takes the earliest-expiring free lots (what
   * lots cannot cover leaves without a lot rather than stopping the sale: a register has no way to fix it); a return without one
   * comes back without a lot.
   */
  lines: Array<{ productId: string; uomId: string; quantity: Prisma.Decimal; lotId?: string | null }>;
}

export interface ImmediateStockResult {
  operationId: string;
  documentNumber: string;
  /** Operation line ids in the order of the request lines. */
  lineIds: string[];
}

/** A manufacturing order finishing: components leave stock, finished goods enter it at the accumulated cost. */
export interface ProductionStockRequest {
  componentLocationId: string;
  finishedLocationId: string;
  /** Order number, used in the notes of both stock documents */
  reference: string;
  /** `lotId` is required for tracked components (one line per lot) and refused for untracked ones */
  consume: Array<{ productId: string; uomId: string; quantity: Prisma.Decimal; lotId?: string | null }>;
  /** `lots` splits tracked finished goods into one line per lot (or serial); the quantities must add up to `quantity` */
  produce: { productId: string; uomId: string; quantity: Prisma.Decimal; lots?: Array<{ lotNumber: string; quantity: Prisma.Decimal }> };
  /** Other products that come out of the same run; each carries `costShare` percent of the total cost */
  byProducts?: Array<{ productId: string; uomId: string; quantity: Prisma.Decimal; costShare: Prisma.Decimal; lots?: Array<{ lotNumber: string; quantity: Prisma.Decimal }> }>;
  /** The order's own stock hold: it does not count against its own consumption */
  holdSource?: { type: string; id: string };
  /** Work-order cost added to the finished goods on top of the components */
  laborCost: Prisma.Decimal;
  /** Made for one sale: the goods wait for its delivery instead of being sent on by a push rule */
  forSale?: boolean;
}

export interface ProductionStockResult {
  consumeOperationId: string;
  produceOperationId: string;
  laborEntryId: string | null;
  materialCost: Prisma.Decimal;
  totalCost: Prisma.Decimal;
  unitCost: Prisma.Decimal;
  /** Per request line, in order: what the stock valuation charged for the consumed quantity */
  components: Array<{ productId: string; totalValue: Prisma.Decimal; unitCost: Prisma.Decimal }>;
  /** Cost given to each by-product, in request order */
  byProducts: Array<{ productId: string; totalValue: Prisma.Decimal; unitCost: Prisma.Decimal }>;
  /** Lots or serials that were put away, with their expiry dates */
  producedLots: Array<{ productId: string; lotId: string; lotNumber: string; quantity: Prisma.Decimal }>;
}

export const CONCURRENCY_MESSAGE = 'Concurrency conflict: the document was changed by another user. Reload and try again.';
const TX_OPTIONS = { timeout: 20000, maxWait: 10000 };

/** Operations that take stock out of an owned source location. */
export const OUTGOING_TYPES: StockOperationType[] = ['DELIVERY', 'INTERNAL_TRANSFER'];

/** The stock documents that follow an order. A dropship carries both orders and follows the purchase order. */
function orderDocuments(kind: OrderKind, orderId: string): Prisma.StockOperationWhereInput {
  return kind === 'sales' ? { salesOrderId: orderId, type: { not: 'DROPSHIP' } } : { purchaseOrderId: orderId };
}

/**
 * Odoo `reservation_method` of an operation type: AT_CONFIRM reserves the moment the operation is created, MANUAL only when the user
 * checks availability, BY_DATE once the scheduled date is within `reservationDaysBefore` days.
 */
export function reservationDue(config: { reservationMethod: string; reservationDaysBefore: number } | null, scheduledDate: Date, now: Date): boolean {
  const method = config?.reservationMethod ?? 'AT_CONFIRM';
  if (method === 'AT_CONFIRM') return true;
  if (method === 'MANUAL') return false;
  return scheduledDate.getTime() - (config?.reservationDaysBefore ?? 0) * 86_400_000 <= now.getTime();
}

/** What a backorder, a split or the copy of a following step takes over from its document (not the tracking number: it names one shipment) */
function carriedOver(op: Prisma.StockOperationGetPayload<object>) {
  const { warehouseId, operationTypeId, sourceLocationId, destinationLocationId, partnerId, ownerId, salesOrderId, purchaseOrderId, scheduledDate, deadline, isUrgent, responsibleId, shippingPolicy, carrierId, courierService, courierServiceName, stepNumber, totalSteps, routeId, routeKey } = op;
  return { warehouseId, operationTypeId, sourceLocationId, destinationLocationId, partnerId, ownerId, salesOrderId, purchaseOrderId, scheduledDate, deadline, isUrgent, responsibleId, shippingPolicy, carrierId, courierService, courierServiceName, stepNumber, totalSteps, routeId, routeKey };
}

/** Whether goods that fail a quality check can go somewhere else: not what goes back to the vendor, and not what never comes here */
export function canReject(op: { type: StockOperationType; returnOfId: string | null }): boolean {
  return op.type === 'RECEIPT' || op.type === 'INTERNAL_TRANSFER' || (op.type === 'DELIVERY' && !op.returnOfId);
}

const postingLineInclude = {
  product: {
    select: {
      name: true,
      trackingMethod: true,
      useExpirationDate: true,
      expirationTimeDays: true,
      useTimeDays: true,
      removalTimeDays: true,
      alertTimeDays: true,
      baseUomId: true,
      categoryId: true,
      baseUom: { select: { symbol: true, conversionFactor: true, roundingPrecision: true } },
    },
  },
  uom: { select: { conversionFactor: true, roundingPrecision: true } },
  lot: { select: { id: true, lotNumber: true } },
} satisfies Prisma.StockOperationLineInclude;

@Injectable()
export class StockOperationsService {
  private readonly logger = new Logger(StockOperationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly repo: StockOperationsRepository,
    private readonly ledger: StockLedgerRepository,
    private readonly warehouses: WarehousesService,
    private readonly valuation: InventoryValuationService,
    private readonly hooks: PostingHooksService,
    private readonly fefo: LotFefoService,
    private readonly events: DomainEventsService,
    private readonly putaway: PutawayRulesService,
    private readonly autoBatch: AutoBatchService,
    private readonly packages: PackageLedgerService,
    private readonly kits: KitLinesService,
    private readonly routes: StockRoutesService,
    private readonly supplies: StockSupplyService,
    private readonly quality: QualityGateService,
    private readonly allocations: StockAllocationLedgerService,
    private readonly production: ProductionSupplyService,
  ) { }

  async getOperation(actor: InventoryActor, id: string): Promise<StockOperationDetailDto> {
    const op = await this.repo.findDetail(this.prisma, actor.tenantId, actor.companyId, id);
    if (!op) throw new NotFoundException('Stock operation not found');
    const open = op.status === 'DRAFT' || op.status === 'READY';
    return { ...op, supplies: open ? [...(await this.supplies.waitingFor(actor, id)), ...(await this.allocations.suppliesOf(actor, id))] : [] };
  }

  /** Ships goods that are still to be bought or made from any stock there is (Odoo: the move becomes "take from stock") */
  async takeFromStock(actor: InventoryActor, id: string, version: number): Promise<StockOperationDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      const op = await this.lockAndLoad(tx, actor, id, version);
      if (op.status !== 'DRAFT' && op.status !== 'READY') throw new BadRequestException('This operation is finished');
      const freed = (await this.supplies.takeFromStock(tx, id)) + (await this.allocations.forget(tx, actor.companyId, id, 'expected'));
      if (freed === 0) throw new BadRequestException('Nothing here waits for goods that are on their way');
    }, TX_OPTIONS);
    await this.log(actor, 'inventory.operation.supply-released', id, {});
    return this.markReady(actor, id, version);
  }

  async getOperationType(actor: InventoryActor, id: string): Promise<StockOperationType> {
    const op = await this.prisma.stockOperation.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      select: { type: true },
    });
    if (!op) throw new NotFoundException('Stock operation not found');
    return op.type;
  }

  listOperations(actor: InventoryActor, q: QueryOperationsDto): Promise<PaginatedResult<StockOperationListItemDto>> {
    return this.repo.findMany(actor.tenantId, actor.companyId, q, actor.userId);
  }

  // DRAFT LIFECYCLE (no stock effect)

  /** `samePlace`: a transfer inside one location, whose lines each say where they go (started by scanning) */
  async create(actor: InventoryActor, dto: CreateStockOperationDto, opts: { samePlace?: boolean; showExpected?: boolean } = {}): Promise<StockOperationDetailDto> {
    const { tenantId, companyId } = actor;
    if (dto.type === 'ADJUSTMENT' && !dto.adjustmentReason) {
      throw new BadRequestException('An adjustment reason is required');
    }
    const locations = await this.warehouses.resolveOperationLocations(this.prisma, tenantId, companyId, dto.type, dto, opts.samePlace);
    const [partnerId, ownerId] = await Promise.all([this.resolvePartner(tenantId, companyId, dto.partnerId), this.resolvePartner(tenantId, companyId, dto.ownerId)]);
    const info = await this.infoData(actor, dto);
    const lines = await this.buildLines(tenantId, companyId, dto.type, dto.lines);

    const id = await this.prisma.$transaction(async (tx) => {
      let opConfig: { id: string; sequencePrefix: string } | null = null;
      if (dto.operationTypeId) {
        opConfig = await tx.operationTypeConfig.findFirst({
          where: { id: dto.operationTypeId, tenantId, companyId, type: dto.type, isActive: true },
          select: { id: true, sequencePrefix: true },
        });
        if (!opConfig) throw new BadRequestException('Selected operation type not found or does not match operation type');
      } else {
        opConfig = await tx.operationTypeConfig.findFirst({
          where: {
            companyId,
            type: dto.type,
            isActive: true,
            ...(locations.warehouseId ? { warehouseId: locations.warehouseId } : {}),
          },
          orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true, sequencePrefix: true },
        });
      }
      const documentNumber = await this.repo.generateDocumentNumber(
        tx,
        tenantId,
        companyId,
        dto.type,
        opConfig?.sequencePrefix,
      );
      const op = await tx.stockOperation.create({
        data: {
          tenantId,
          companyId,
          documentNumber,
          type: dto.type,
          operationTypeId: opConfig?.id ?? null,
          ...locations,
          partnerId,
          ownerId,
          adjustmentReason: dto.type === 'ADJUSTMENT' ? dto.adjustmentReason : null,
          showExpected: opts.showExpected ?? true,
          scheduledDate: dto.scheduledDate ? documentDateOf(dto.scheduledDate, 'scheduled date') : new Date(),
          ...info,
          createdById: actor.userId,
          lines: { create: lines },
        },
      });
      return op.id;
    });

    const created = await this.getOperation(actor, id);
    await this.log(actor, 'inventory.operation.created', id, { documentNumber: created.documentNumber, type: dto.type });
    return created;
  }

  async update(actor: InventoryActor, id: string, dto: UpdateStockOperationDto): Promise<StockOperationDetailDto> {
    const { tenantId, companyId } = actor;
    const existing = await this.prisma.stockOperation.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Stock operation not found');
    if (existing.status !== 'DRAFT') {
      throw new BadRequestException(
        existing.status === 'READY'
          ? 'The operation is Ready. Unreserve it first to edit it.'
          : `An operation with status ${existing.status} cannot be edited`,
      );
    }
    if (existing.version !== dto.version) throw new ConflictException(CONCURRENCY_MESSAGE);
    if (dto.lines && (existing.salesOrderId || existing.purchaseOrderId)) {
      throw new BadRequestException('Operation lines that come from an order cannot be changed. Enter the done quantities on validation.');
    }

    let locations: Awaited<ReturnType<WarehousesService['resolveOperationLocations']>> | undefined;
    if (dto.sourceLocationId || dto.destinationLocationId) {
      locations = await this.warehouses.resolveOperationLocations(this.prisma, tenantId, companyId, existing.type, {
        sourceLocationId: dto.sourceLocationId ?? existing.sourceLocationId,
        destinationLocationId: dto.destinationLocationId ?? existing.destinationLocationId,
      });
    }
    const partnerId = dto.partnerId !== undefined ? await this.resolvePartner(tenantId, companyId, dto.partnerId) : undefined;
    const ownerId = dto.ownerId !== undefined ? await this.resolvePartner(tenantId, companyId, dto.ownerId) : undefined;
    if (ownerId && existing.type === 'DROPSHIP') throw new BadRequestException('Dropshipped goods belong to the vendor until the customer has them: they have no other owner');
    const info = await this.infoData(actor, dto);
    const lines = dto.lines ? await this.buildLines(tenantId, companyId, existing.type, dto.lines) : undefined;

    await this.prisma.$transaction(async (tx) => {
      // A partial reservation of a waiting draft no longer matches what was edited: it is made again on request
      await tx.stockReservation.deleteMany({ where: { operationLine: { operationId: id } } });
      // A line that was scanned keeps the shelf it was taken from, unless the whole transfer starts somewhere else
      const moved = locations !== undefined && locations.sourceLocationId !== existing.sourceLocationId;
      await tx.stockOperationLine.updateMany({ where: { operationId: id, sourceLocationId: { not: null }, ...(moved ? {} : { doneQuantity: 0 }) }, data: { sourceLocationId: null } });
      const res = await tx.stockOperation.updateMany({
        where: { id, companyId, version: dto.version, status: 'DRAFT' },
        data: {
          reservationRequestedAt: null,
          ...(locations ?? {}),
          partnerId,
          ownerId,
          scheduledDate: dto.scheduledDate ? documentDateOf(dto.scheduledDate, 'scheduled date') : undefined,
          adjustmentReason: existing.type === 'ADJUSTMENT' ? dto.adjustmentReason : undefined,
          ...info,
          ...(info.carrierId !== undefined && info.carrierId !== existing.carrierId ? { courierService: null, courierServiceName: null } : {}),
          version: { increment: 1 },
        },
      });
      if (res.count === 0) throw new ConflictException(CONCURRENCY_MESSAGE);
      if (lines) {
        await tx.stockOperationLine.deleteMany({ where: { operationId: id } });
        await tx.stockOperationLine.createMany({ data: lines.map((l) => ({ ...l, operationId: id })) });
      }
    });

    await this.log(actor, 'inventory.operation.updated', id, { documentNumber: existing.documentNumber });
    return this.getOperation(actor, id);
  }

  /** Priority, responsible, deadline, carrier and notes can change until the document is cancelled: they move no stock (a tracking number often comes after the delivery) */
  async updateInfo(actor: InventoryActor, id: string, dto: UpdateOperationInfoDto): Promise<StockOperationDetailDto> {
    const existing = await this.prisma.stockOperation.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { status: true, documentNumber: true, carrierId: true, trackingReference: true } });
    if (!existing) throw new NotFoundException('Stock operation not found');
    if (existing.status === 'CANCELLED') throw new BadRequestException('A cancelled operation cannot be edited');
    const info = await this.infoData(actor, dto);
    const moved = info.carrierId !== undefined && info.carrierId !== existing.carrierId;
    if (moved || (info.trackingReference !== undefined && info.trackingReference !== existing.trackingReference)) {
      await this.assertNoCourier(this.prisma, id);
    }
    const res = await this.prisma.stockOperation.updateMany({
      where: { id, companyId: actor.companyId, version: dto.version, status: { not: 'CANCELLED' } },
      data: { ...info, ...(moved ? { courierService: null, courierServiceName: null } : {}), version: { increment: 1 } },
    });
    if (res.count === 0) throw new ConflictException(CONCURRENCY_MESSAGE);
    await this.log(actor, 'inventory.operation.updated', id, { ...dto, documentNumber: existing.documentNumber });
    return this.getOperation(actor, id);
  }

  /** What the courier was told would not be true any more, and it would come for nothing */
  private async assertNoCourier(db: Prisma.TransactionClient | PrismaService, operationId: string): Promise<void> {
    const shipment = await db.stockShipment.findFirst({ where: { operationId }, orderBy: { createdAt: 'desc' }, select: { status: true } });
    if (isBooked(shipment)) throw new BadRequestException('A courier is booked for this. Cancel the booking first');
  }

  private async infoData(actor: InventoryActor, dto: StockOperationInfoDto) {
    await assertOwned(this.prisma, actor, { user: [dto.responsibleId] });
    if (dto.carrierId) {
      const carrier = await this.prisma.deliveryCarrier.findFirst({ where: { id: dto.carrierId, tenantId: actor.tenantId, OR: [{ companyId: actor.companyId }, { companyId: null }] }, select: { id: true } });
      if (!carrier) throw new BadRequestException('Delivery method not found in this company');
    }
    const text = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);
    return {
      isUrgent: dto.isUrgent,
      deadline: dto.deadline === undefined ? undefined : dto.deadline ? documentDateOf(dto.deadline, 'deadline') : null,
      responsibleId: dto.responsibleId === undefined ? undefined : dto.responsibleId || null,
      shippingPolicy: dto.shippingPolicy,
      carrierId: dto.carrierId === undefined ? undefined : dto.carrierId || null,
      trackingReference: text(dto.trackingReference),
      shippingWeight: dto.shippingWeight,
      origin: text(dto.origin),
      notes: text(dto.notes),
    };
  }

  /**
   * Picks lines out of their open transfers for a wave (Odoo _add_to_wave): a transfer whose lines are all taken goes as a whole,
   * otherwise the chosen lines move, with what they reserved, to a new transfer that is the same in everything else.
   */
  async takeLines(tx: Prisma.TransactionClient, actor: InventoryActor, lineIds: string[]): Promise<string[]> {
    const wanted = new Set(lineIds);
    const owners = await tx.stockOperationLine.findMany({ where: { id: { in: [...wanted] }, tenantId: actor.tenantId, companyId: actor.companyId }, select: { operationId: true } });
    if (owners.length !== wanted.size) throw new BadRequestException('A selected line was not found. Reload and try again.');
    const taken: string[] = [];
    for (const id of Array.from(new Set(owners.map((o) => o.operationId))).sort()) {
      await this.ledger.lockOperation(tx, actor.tenantId, actor.companyId, id);
      const op = await tx.stockOperation.findUniqueOrThrow({ where: { id }, include: { lines: { include: { reservation: true, uom: true, product: { select: { baseUom: true } } } }, chainedSuccessors: { select: { id: true } } } });
      if (op.status !== 'DRAFT' && op.status !== 'READY') throw new BadRequestException(`${op.documentNumber} is already ${op.status.toLowerCase()}`);
      if (op.batchId) throw new BadRequestException(`${op.documentNumber} is already in a batch or wave`);
      const moving = op.lines.filter((l) => wanted.has(l.id));
      if (moving.length === op.lines.length) {
        taken.push(id);
        continue;
      }
      // shortcut: the next steps of a multi-step route follow the whole document, split them too when waves are needed on a pick step
      if (op.chainedSuccessors.length) throw new BadRequestException(`${op.documentNumber} is followed by another step: add all of its lines`);
      const config = await this.repo.typeConfigOf(tx, op);
      const copy = await tx.stockOperation.create({
        data: {
          tenantId: op.tenantId,
          companyId: op.companyId,
          documentNumber: await this.repo.generateDocumentNumber(tx, op.tenantId, op.companyId, op.type, op.operationTypeId ? config?.sequencePrefix : null),
          type: op.type,
          ...carriedOver(op),
          backorderOfId: op.id,
          returnOfId: op.returnOfId,
          chainedPredecessorId: op.chainedPredecessorId,
          origin: op.origin,
          notes: op.notes,
          createdById: actor.userId,
        },
      });
      await tx.stockOperationLine.updateMany({ where: { id: { in: moving.map((l) => l.id) } }, data: { operationId: copy.id } });
      // Each half is ready or waiting on its own now
      const outgoing = OUTGOING_TYPES.includes(op.type);
      const reserved = (lines: typeof op.lines) =>
        lines.every((l) => (l.reservation?.status === 'ACTIVE' ? l.reservation.baseQuantity : ZERO).gte(toBaseQuantity(l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor)));
      for (const [half, lines] of [[op.id, op.lines.filter((l) => !wanted.has(l.id))], [copy.id, moving]] as const) {
        const ready = outgoing ? reserved(lines) : op.status === 'READY';
        await tx.stockOperation.update({
          where: { id: half },
          data: { status: ready ? 'READY' : 'DRAFT', reservationRequestedAt: ready ? null : op.reservationRequestedAt, version: { increment: 1 } },
        });
      }
      await this.allocations.split(tx, op.companyId, op.id, copy.id);
      taken.push(copy.id);
    }
    return taken;
  }

  /**
   * Restocks a location from another warehouse (Odoo resupply route): one transfer takes the goods out to the inter-warehouse
   * transit location, the next one, which waits for it, brings them in.
   */
  async createResupply(
    actor: InventoryActor,
    req: { fromWarehouseId: string; toLocationId: string; origin: string; scheduledDate?: Date; lines: Array<{ productId: string; uomId: string; quantity: Prisma.Decimal }> },
  ): Promise<LinkedOperationRef> {
    const { tenantId, companyId } = actor;
    const from = await this.prisma.warehouse.findFirst({ where: { id: req.fromWarehouseId, tenantId, companyId, isActive: true }, select: { id: true, code: true, stockLocationId: true } });
    if (!from?.stockLocationId) throw new BadRequestException('The warehouse to restock from was not found or is archived');
    const to = await this.prisma.stockLocation.findFirstOrThrow({ where: { id: req.toLocationId, tenantId, companyId }, select: { id: true, code: true, warehouseId: true } });
    const transit = await this.warehouses.interWarehouseTransit(this.prisma, tenantId, companyId);
    const first = await this.prisma.$transaction(async (tx) => {
      const steps = [
        { warehouseId: from.id, sourceLocationId: from.stockLocationId!, destinationLocationId: transit },
        { warehouseId: to.warehouseId, sourceLocationId: transit, destinationLocationId: to.id },
      ];
      let previous: string | null = null;
      let head: LinkedOperationRef | null = null;
      for (const [i, step] of steps.entries()) {
        const config = await this.repo.typeConfigOf(tx, { companyId, type: 'INTERNAL_TRANSFER', warehouseId: step.warehouseId, operationTypeId: null });
        const created: LinkedOperationRef = await tx.stockOperation.create({
          data: {
            tenantId,
            companyId,
            documentNumber: await this.repo.generateDocumentNumber(tx, tenantId, companyId, 'INTERNAL_TRANSFER', config?.sequencePrefix),
            type: 'INTERNAL_TRANSFER',
            operationTypeId: config?.id ?? null,
            ...step,
            stepNumber: i + 1,
            totalSteps: steps.length,
            chainedPredecessorId: previous,
            origin: req.origin,
            scheduledDate: req.scheduledDate,
            notes: `Resupply of ${to.code} from ${from.code}`,
            createdById: actor.userId,
            lines: { create: req.lines.map((l, k) => ({ tenantId, companyId, sequence: k + 1, productId: l.productId, uomId: l.uomId, plannedQuantity: l.quantity })) },
          },
          select: { id: true, documentNumber: true, status: true, type: true },
        });
        previous = created.id;
        head ??= created;
      }
      if (await this.reservesAutomatically(tx, head!.id)) {
        const complete = await this.reserveFor(tx, tenantId, companyId, head!.id);
        await tx.stockOperation.update({ where: { id: head!.id }, data: complete ? { status: 'READY', version: { increment: 1 } } : { reservationRequestedAt: new Date(), version: { increment: 1 } } });
        if (complete) head!.status = 'READY';
      }
      return head!;
    }, TX_OPTIONS);
    await this.log(actor, 'inventory.operation.generated', first.id, { documentNumber: first.documentNumber, source: 'Resupply', from: from.code, to: to.code });
    await this.autoBatch.run(tenantId, companyId);
    return first;
  }

  /**
   * Reserve stock (Odoo "Check availability"). A delivery or transfer reserves what its source location can cover, lot by lot
   * (earliest expiry first) for tracked products, and is Ready once everything is reserved. Short of stock it keeps what it
   * could reserve, stays a draft that is marked as waiting, and reserves the rest by itself when stock arrives or is freed.
   * An incoming operation needs no reservation and is simply Ready.
   */
  async markReady(actor: InventoryActor, id: string, version: number): Promise<StockOperationDetailDto> {
    const { companyId } = actor;
    const outcome = await this.prisma.$transaction(async (tx) => {
      const op = await this.lockAndLoad(tx, actor, id, version);
      if (op.status !== 'DRAFT') throw new BadRequestException('Only DRAFT operations can be marked as ready');
      const { complete } = await this.reserveLines(tx, actor, id);
      await this.bumpStatus(
        tx,
        id,
        companyId,
        version,
        ['DRAFT'],
        complete ? { status: 'READY', reservationRequestedAt: null } : { reservationRequestedAt: new Date() },
      );
      return { documentNumber: op.documentNumber, complete };
    }, TX_OPTIONS);

    await this.log(actor, outcome.complete ? 'inventory.operation.ready' : 'inventory.operation.waiting', id, { documentNumber: outcome.documentNumber });
    await this.autoBatch.run(actor.tenantId, companyId);
    return this.getOperation(actor, id);
  }

  /**
   * Goods that failed a quality check go to `locationId` (Odoo quality.check _move_to_failure_location). On a receipt or a transfer they
   * travel there instead of to the destination. Goods that leave for a customer are taken off the shelf at once by a transfer of their
   * own, so the delivery can take good ones: from the same place, or through the whole route again when they came from an earlier step
   * (`reorder`: what the caller has to ask `ensureOperationForOrder` for once this transaction is through).
   * `quantity` null = the whole line. `rest`: the lines that were cut off with the goods that did pass, by the line they came from.
   */
  async rejectGoods(
    tx: Prisma.TransactionClient,
    actor: InventoryActor,
    id: string,
    rejected: Array<{ lineId: string; quantity: Prisma.Decimal | null }>,
    locationId: string,
    reference: string,
  ): Promise<{ transfer: LinkedOperationRef | null; rest: Map<string, string>; reorder: { salesOrderId: string; quantities: Map<string, Prisma.Decimal> } | null }> {
    const { tenantId, companyId } = actor;
    await this.ledger.lockOperation(tx, tenantId, companyId, id);
    const op = await tx.stockOperation.findUniqueOrThrow({ where: { id }, include: { lines: { include: { ...postingLineInclude, reservation: true }, orderBy: { sequence: 'asc' } } } });
    if (op.status !== 'DRAFT' && op.status !== 'READY') throw new BadRequestException(`${op.documentNumber} is already ${op.status.toLowerCase()}`);
    if (!canReject(op)) throw new BadRequestException('These goods leave anyway: they cannot be sent to a failure location');
    if (locationId === op.sourceLocationId) throw new BadRequestException('The goods are at this location already: choose another failure location');
    const rest = new Map<string, string>();
    let sequence = Math.max(0, ...op.lines.map((l) => l.sequence)) + 1;
    const lines = rejected.map(({ lineId, quantity }) => {
      const line = op.lines.find((l) => l.id === lineId);
      if (!line) throw new ConflictException(CONCURRENCY_MESSAGE);
      return { line, quantity: Prisma.Decimal.min(quantity ?? line.plannedQuantity, line.plannedQuantity) };
    });
    const cut = async (line: (typeof op.lines)[number], quantity: Prisma.Decimal, data: Prisma.StockOperationLineUncheckedUpdateInput, reservation = line.reservation) => {
      const { lot: _lot, ...own } = line;
      const other = await splitLine(tx, { ...own, reservation }, quantity, data, sequence++);
      if (other) rest.set(line.id, other);
    };

    const leaves = op.type === 'DELIVERY' || (op.type === 'INTERNAL_TRANSFER' && op.salesOrderId !== null);
    if (!leaves) {
      for (const { line, quantity } of lines) await cut(line, quantity, { destinationLocationId: locationId });
      await tx.stockOperation.update({ where: { id }, data: { version: { increment: 1 } } });
      return { transfer: null, rest, reorder: null };
    }

    // shortcut: goods of another owner have no transfer of their own here, give postTransfer an owner when consignment goods are checked on delivery
    if (op.ownerId) throw new BadRequestException('These goods belong to another owner: keep them in the delivery, or take them out with a transfer of that owner');
    const taken = new Map<string, Array<{ productId: string; uomId: string; quantity: Prisma.Decimal; lotId: string | null }>>();
    const again = new Map<string, Prisma.Decimal>();
    // A later step has nothing else at its source: the goods have to be picked again
    const viaRoute = op.chainedPredecessorId !== null && op.salesOrderId !== null;
    for (const { line, quantity } of lines) {
      const held = line.reservation?.status === 'ACTIVE' ? line.reservation : null;
      if (!held) continue;
      const factors = [line.uom.conversionFactor, line.product.baseUom.conversionFactor] as const;
      const failed = Prisma.Decimal.min(quantity, fromBaseQuantity(held.baseQuantity, ...factors));
      taken.set(held.locationId, [...(taken.get(held.locationId) ?? []), { productId: line.productId, uomId: line.uomId, quantity: failed, lotId: line.lotId }]);
      if (viaRoute && line.salesOrderLineId) {
        const base = toBaseQuantity(failed, ...factors);
        for (const key of [line.salesOrderLineId, `${line.salesOrderLineId}|${line.productId}`]) again.set(key, (again.get(key) ?? ZERO).add(base));
        if (failed.gte(line.plannedQuantity)) await tx.stockOperationLine.delete({ where: { id: line.id } });
        else {
          await tx.stockOperationLine.update({ where: { id: line.id }, data: { plannedQuantity: line.plannedQuantity.sub(failed), doneQuantity: Prisma.Decimal.min(line.doneQuantity, line.plannedQuantity.sub(failed)) } });
          rest.set(line.id, line.id);
        }
        continue;
      }
      // The line asks for other goods now: any lot, from anywhere, not picked yet
      await cut(line, failed, { lotId: null, lotNumberSnapshot: null, sourceLocationId: null, packageId: null }, null);
      await tx.stockOperationLine.update({ where: { id: line.id }, data: { doneQuantity: ZERO } });
    }
    if (taken.size === 0) throw new BadRequestException(`Nothing is reserved on ${op.documentNumber} that could be taken to the failure location. Check its availability first.`);
    await tx.stockReservation.deleteMany({ where: { operationLine: { operationId: id } } });
    let transfer: LinkedOperationRef | null = null;
    for (const [from, goods] of taken) {
      const moved = await this.postTransfer(tx, actor, { fromLocationId: from, toLocationId: locationId, notes: `Gagal pemeriksaan kualitas ${reference} dari ${op.documentNumber}`, lines: goods });
      transfer ??= { id: moved.operationId, documentNumber: moved.documentNumber, status: 'DONE', type: 'INTERNAL_TRANSFER' };
    }
    if ((await tx.stockOperationLine.count({ where: { operationId: id } })) === 0) {
      await this.cancelLocked(tx, id, companyId, op.version, `Every item failed the quality check ${reference}`);
    } else {
      const { complete } = await this.reserveLines(tx, actor, id);
      await tx.stockOperation.update({ where: { id }, data: { status: complete ? 'READY' : 'DRAFT', reservationRequestedAt: complete ? null : new Date(), version: { increment: 1 } } });
    }
    return { transfer, rest, reorder: again.size > 0 ? { salesOrderId: op.salesOrderId!, quantities: again } : null };
  }

  /** READY (or a draft waiting for stock) → plain DRAFT, releasing what was reserved so other operations can take it. */
  async unreserve(actor: InventoryActor, id: string, version: number): Promise<StockOperationDetailDto> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      const op = await this.lockAndLoad(tx, actor, id, version);
      if (op.status !== 'READY' && op.status !== 'DRAFT') throw new BadRequestException('Only READY or waiting operations can be unreserved');
      const reserved = await tx.stockReservation.count({ where: { operationLine: { operationId: id }, status: 'ACTIVE' } });
      if (op.status === 'DRAFT' && reserved === 0 && !op.reservationRequestedAt) throw new BadRequestException('Nothing is reserved on this operation');
      await this.releaseReservations(tx, id, 'RELEASED');
      await this.allocations.forget(tx, actor.companyId, id, 'arrived');
      await this.bumpStatus(tx, id, actor.companyId, version, ['READY', 'DRAFT'], { status: 'DRAFT', reservationRequestedAt: null });
      return { documentNumber: op.documentNumber, locationId: op.sourceLocationId, productIds: Array.from(new Set(op.lines.map((l) => l.productId))) };
    }, TX_OPTIONS);

    await this.log(actor, 'inventory.operation.unreserved', id, { documentNumber: outcome.documentNumber });
    await this.assignWaiting(actor, [outcome.locationId], outcome.productIds);
    return this.getOperation(actor, id);
  }

  /**
   * Reserves, for an outgoing operation, what its source location can still cover (on hand minus the other operations'
   * reservations and holds). Tracked products reserve per lot: a line without a lot takes lots by earliest expiry and is split
   * into one line per lot (what no lot can cover stays on a lot-less line without reservation); a line with a lot reserves
   * that lot. Earlier reservations of the operation are replaced. `complete` is true when every line is fully reserved.
   * `change`: no more than what it held before plus that.
   */
  private async reserveLines(tx: Prisma.TransactionClient, actor: InventoryActor, operationId: string, change?: Quantities): Promise<{ complete: boolean; partsOf: Map<string, string[]> }> {
    const { tenantId, companyId } = actor;
    const op = await tx.stockOperation.findUniqueOrThrow({
      where: { id: operationId },
      include: { lines: { include: postingLineInclude, orderBy: [{ sequence: 'asc' }, { id: 'asc' }] } },
    });
    if (!OUTGOING_TYPES.includes(op.type)) return { complete: true, partsOf: new Map() };

    const productIds = Array.from(new Set(op.lines.map((l) => l.productId)));
    await this.ledger.lockProducts(tx, companyId, productIds);
    const limits = change && (await this.allocations.limitsOf(tx, companyId, operationId, change));
    await tx.stockReservation.deleteMany({ where: { operationLine: { operationId } } });

    const [onHand, reservedByOthers] = await Promise.all([
      this.ledger.onHandAtLocation(tx, companyId, op.sourceLocationId, productIds, { ownerId: op.ownerId }),
      this.ledger.reservedAtLocation(tx, companyId, op.sourceLocationId, productIds, operationId, undefined, { ownerId: op.ownerId }),
    ]);
    const needs = op.lines.reduce((sum, l) => addTo(sum, l.productId, toBaseQuantity(l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor)), new Map() as Quantities);
    const remaining = await this.allocations.cap(tx, companyId, operationId, new Map(productIds.map((p) => [p, (onHand.get(p) ?? ZERO).sub(reservedByOthers.get(p) ?? ZERO)])), needs, limits);
    // A line that waits for its own goods (make to order) takes no more than what arrived for it
    const arrived = op.returnOfId ? new Map<string, Prisma.Decimal>() : await this.supplies.arrivedFor(tx, companyId, op);
    const taken = new Map<string, Prisma.Decimal>(); // base quantity of each lot (at each location) used by earlier lines of this operation
    const takenAt = new Map<string, Prisma.Decimal>(); // base quantity of each untracked product at each location used by earlier lines

    // Where the stock is: the source location and the locations under it. One piece per location the stock sits in; a flat
    // location has one piece and the line stays as it is.
    type Part = { lotId: string | null; lotNumber: string | null; locationId: string | null; packageId?: string | null; need: Prisma.Decimal; reserve: Prisma.Decimal };
    const plans: Array<{ line: (typeof op.lines)[number]; parts: Part[] }> = [];
    let complete = true;

    // A lot that is only known by the number somebody typed is the lot to take, not the one that expires first
    const typed = op.lines.filter((l) => l.product.trackingMethod !== 'NONE' && !l.lotId && l.lotNumberSnapshot);
    const typedLots = typed.length ? await tx.lotSerial.findMany({ where: { tenantId, companyId, OR: typed.map((l) => ({ productId: l.productId, lotNumber: l.lotNumberSnapshot! })) }, select: { id: true, productId: true, lotNumber: true } }) : [];

    // What is already picked (scanned) comes first and from the place it was picked at: the rest of the lines takes what is left
    const pickedFirst = [...op.lines].sort((a, b) => Number(b.doneQuantity.gt(0)) - Number(a.doneQuantity.gt(0)));
    for (const line of pickedFirst) {
      const from = (line.doneQuantity.gt(0) && line.sourceLocationId) || op.sourceLocationId;
      const need = toBaseQuantity(line.plannedQuantity, line.uom.conversionFactor, line.product.baseUom.conversionFactor);
      const free = remaining.get(line.productId) ?? ZERO;
      const own = arrived.get(supplyKey(line));
      const room = own ? Prisma.Decimal.min(free, own) : free;
      const use = (base: Prisma.Decimal) => {
        remaining.set(line.productId, free.sub(base));
        if (own) arrived.set(supplyKey(line), own.sub(base));
      };
      let parts: Part[];
      const lotId = line.lotId ?? typedLots.find((x) => x.productId === line.productId && x.lotNumber === line.lotNumberSnapshot)?.id ?? null;

      if (line.product.trackingMethod === 'NONE' || lotId) {
        // The product (or the lot the line names) in the locations that hold it, the source location first
        const take = Prisma.Decimal.min(need, room);
        const pieces = await this.ledger.freePieces(tx, companyId, from, line.productId, lotId, take, operationId, lotId ? taken : takenAt, { ownerId: op.ownerId, packageId: line.packageId });
        const got = pieces.reduce((sum, x) => sum.add(x.base), ZERO);
        use(got);
        const lot = lotId ? { lotId, lotNumber: line.lotNumberSnapshot ?? line.lot?.lotNumber ?? null } : { lotId: null, lotNumber: null };
        if (pieces.length <= 1) {
          parts = [{ ...lot, locationId: pieces[0]?.locationId ?? null, packageId: pieces[0]?.packageId, need, reserve: got }];
          // Half of it packed, half of it missing: what is missing may come from anywhere, so it stays a line of its own
          if (pieces[0]?.packageId && !line.packageId && need.gt(got)) parts = [{ ...parts[0]!, need: got }, { ...lot, locationId: null, need: need.sub(got), reserve: ZERO }];
        } else {
          parts = pieces.map((x) => ({ ...lot, locationId: x.locationId, packageId: x.packageId, need: x.base, reserve: x.base }));
          if (need.gt(got)) parts.push({ ...lot, locationId: null, need: need.sub(got), reserve: ZERO });
        }
      } else if (line.lotNumberSnapshot) {
        // No such lot yet: nothing to hold, and validating says which one is missing
        parts = [{ lotId: null, lotNumber: line.lotNumberSnapshot, locationId: null, need, reserve: ZERO }];
      } else {
        const want = Prisma.Decimal.min(need, room);
        const { picks } = want.gt(0)
          ? await this.fefo.autoPick(tx, actor, line.productId, op.sourceLocationId, want, line.product.trackingMethod === 'SERIAL', { excludeOperationId: operationId, taken, ownerId: op.ownerId })
          : { picks: [] as Array<{ lotId: string; lotNumber: string; locationId: string; base: Prisma.Decimal }> };
        let got = ZERO;
        parts = [];
        for (const x of picks) {
          for (const piece of await this.ledger.splitPackages(tx, companyId, x.locationId, line.productId, x.lotId, x.base, operationId, taken, { ownerId: op.ownerId })) {
            got = got.add(piece.base);
            taken.set(lotAtKey(x.lotId, x.locationId), (taken.get(lotAtKey(x.lotId, x.locationId)) ?? ZERO).add(piece.base));
            parts.push({ lotId: x.lotId, lotNumber: x.lotNumber, locationId: x.locationId, packageId: piece.packageId, need: piece.base, reserve: piece.base });
          }
        }
        use(got);
        const rest = need.sub(got);
        if (rest.gt(0) || parts.length === 0) parts.push({ lotId: null, lotNumber: null, locationId: null, need: rest, reserve: ZERO });
      }

      if (parts.some((x) => x.reserve.lt(x.need))) complete = false;
      plans.push({ line, parts });
    }

    plans.sort((a, b) => op.lines.indexOf(a.line) - op.lines.indexOf(b.line));
    // Write the lines (split per lot and per location where needed) and their reservations
    const pinnedOf = (locationId: string | null) => (locationId && locationId !== op.sourceLocationId ? locationId : null);
    const split = plans.some((x) => x.parts.length > 1 || (x.parts[0]!.lotId && x.parts[0]!.lotId !== x.line.lotId));
    let sequence = 1;
    // Which lines each original line became (a validation with done quantities typed on a line needs to know)
    const partsOf = new Map<string, string[]>();
    for (const { line, parts } of plans) {
      const lineFactor = line.uom.conversionFactor;
      const baseFactor = line.product.baseUom.conversionFactor;
      let allocated = ZERO;
      const ids: string[] = [];
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i]!;
        const isLast = i === parts.length - 1;
        const planned = parts.length === 1 ? line.plannedQuantity : isLast ? line.plannedQuantity.sub(allocated) : fromBaseQuantity(part.need, lineFactor, baseFactor);
        allocated = allocated.add(planned);
        const lotData = part.lotId ? { lotId: part.lotId, lotNumberSnapshot: part.lotNumber } : { lotId: null, lotNumberSnapshot: null };
        const pinned = pinnedOf(part.locationId);
        let lineId: string;
        if (i === 0) {
          lineId = line.id;
          if (split || parts.length > 1) {
            await tx.stockOperationLine.update({
              where: { id: line.id },
              // A return line is created with its done quantity preset to what it returns: after the split each part carries its own share
              data: { sequence: sequence++, plannedQuantity: planned, sourceLocationId: pinned, ...(op.returnOfId ? { doneQuantity: planned } : {}), ...(part.lotId || parts.length > 1 ? lotData : {}) },
            });
          } else if ((line.sourceLocationId ?? null) !== pinned) {
            await tx.stockOperationLine.update({ where: { id: line.id }, data: { sourceLocationId: pinned } });
          }
        } else {
          const created = await tx.stockOperationLine.create({
            data: {
              tenantId,
              companyId,
              operationId,
              sequence: sequence++,
              productId: line.productId,
              uomId: line.uomId,
              plannedQuantity: planned,
              salesOrderLineId: line.salesOrderLineId,
              purchaseOrderLineId: line.purchaseOrderLineId,
              // the extra part of a return line is still part of that return: the returned-so-far cap counts it
              returnOfLineId: line.returnOfLineId,
              ...(op.returnOfId ? { doneQuantity: planned } : {}),
              sourceLocationId: pinned,
              destinationLocationId: line.destinationLocationId,
              packageId: line.packageId,
              resultPackageId: line.resultPackageId,
              ...lotData,
            },
            select: { id: true },
          });
          lineId = created.id;
        }
        ids.push(lineId);
        if (part.reserve.gt(0)) {
          await tx.stockReservation.create({
            data: { tenantId, companyId, operationLineId: lineId, productId: line.productId, locationId: part.locationId ?? op.sourceLocationId, lotId: part.lotId, ownerId: op.ownerId, packageId: part.packageId ?? null, baseQuantity: part.reserve },
          });
        }
      }
      partsOf.set(line.id, ids);
    }
    return { complete, partsOf };
  }

  /**
   * Goods that were set aside came in, or will not come any more. Each document first reserves just what came for it, so the
   * goods of one are never taken by another; the ones that lost something then try the free stock.
   */
  async reserveAllocated(actor: InventoryActor, outcomes: AllocationOutcome[]): Promise<void> {
    const arrived = outcomes.filter((o) => o.arrived.size > 0).map((o) => ({ ...o, change: o.arrived as Quantities | undefined }));
    for (const { change, ...document } of [...arrived, ...outcomes.filter((o) => o.lost).map((o) => ({ ...o, change: undefined }))]) {
      await this.prisma
        .$transaction((tx) => this.reserveDocument(tx, actor, document, change), TX_OPTIONS)
        .catch((err) => this.logger.warn(`Could not reserve ${document.kind} ${document.id} for its goods: ${err instanceof Error ? err.message : String(err)}`));
    }
  }

  /** Reserves again for a document that is still open (see reserveLines for `change`) */
  async reserveDocument(tx: Prisma.TransactionClient, actor: InventoryActor, document: AllocationDocument, change?: Quantities): Promise<void> {
    if (document.kind === 'PRODUCTION') return this.production.hold(tx, actor, document.id, change);
    await this.ledger.lockOperation(tx, actor.tenantId, actor.companyId, document.id);
    const op = await tx.stockOperation.findFirst({ where: { id: document.id, companyId: actor.companyId, status: { in: ['DRAFT', 'READY'] } }, select: { id: true, reservationRequestedAt: true } });
    if (!op) return;
    const { complete } = await this.reserveLines(tx, actor, op.id, change);
    await tx.stockOperation.update({ where: { id: op.id }, data: { status: complete ? 'READY' : 'DRAFT', reservationRequestedAt: complete ? null : op.reservationRequestedAt ?? new Date(), version: { increment: 1 } } });
  }

  /**
   * Operations that wait for stock reserve again, urgent ones first, then the oldest request, after stock arrived or was freed at one of the
   * locations. Runs after the triggering transaction (other modules call it once their own stock posting has committed);
   * a failure here never fails the caller.
   */
  async assignWaiting(actor: InventoryActor, locationIds: string[], productIds: string[]): Promise<void> {
    if (locationIds.length === 0 || productIds.length === 0) return;
    try {
      // An operation that takes from a location also waits for stock that arrives in a sub-location of it
      locationIds = await this.ledger.withAncestors(this.prisma, actor.companyId, locationIds);
      const waitingWith = (line: Prisma.StockOperationLineWhereInput) =>
        this.prisma.stockOperation.findMany({
          where: {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            status: 'DRAFT',
            type: { in: OUTGOING_TYPES },
            reservationRequestedAt: { not: null },
            sourceLocationId: { in: locationIds },
            lines: { some: { productId: { in: productIds }, ...line } },
          },
          orderBy: [{ isUrgent: 'desc' }, { reservationRequestedAt: 'asc' }, { createdAt: 'asc' }],
          select: { id: true, sourceLocationId: true, ownerId: true, lines: { select: { productId: true } } },
          take: 50,
        });
      // Goods that were bought or made for a sale go to that sale before anyone else can reserve them
      const ordered = await waitingWith({ salesOrderLine: { stockSupplies: { some: { waits: true, productId: { in: productIds } } } } });
      const waiting = [...ordered, ...(await waitingWith({})).filter((w) => !ordered.some((o) => o.id === w.id))];
      const productsAt = new Map<string, Set<string>>();
      for (const w of waiting) {
        const set = productsAt.get(w.sourceLocationId) ?? new Set<string>();
        w.lines.forEach((l) => set.add(l.productId));
        productsAt.set(w.sourceLocationId, set);
      }
      // Free stock per location and product: an operation can only gain a reservation where some is left
      const freeAt = new Map<string, Map<string, Prisma.Decimal>>();
      const refreshFree = async (locationId: string, products: string[]) => {
        const [onHand, reserved] = await Promise.all([
          this.ledger.onHandAtLocation(this.prisma, actor.companyId, locationId, products),
          this.ledger.reservedAtLocation(this.prisma, actor.companyId, locationId, products),
        ]);
        const free = freeAt.get(locationId) ?? new Map<string, Prisma.Decimal>();
        for (const p of products) free.set(p, (onHand.get(p) ?? ZERO).sub(reserved.get(p) ?? ZERO));
        freeAt.set(locationId, free);
      };
      for (const [locationId, products] of productsAt) await refreshFree(locationId, Array.from(products));
      for (const w of waiting) {
        const wanted = Array.from(new Set(w.lines.map((l) => l.productId)));
        if (!w.ownerId && wanted.every((p) => (freeAt.get(w.sourceLocationId)?.get(p) ?? ZERO).lte(0))) continue;
        await this.prisma.$transaction(async (tx) => {
          await this.ledger.lockOperation(tx, actor.tenantId, actor.companyId, w.id);
          const op = await tx.stockOperation.findFirst({ where: { id: w.id, companyId: actor.companyId, status: 'DRAFT', reservationRequestedAt: { not: null } }, select: { id: true } });
          if (!op) return;
          const heldBefore = (await tx.stockReservation.aggregate({ where: { operationLine: { operationId: w.id }, status: 'ACTIVE' }, _sum: { baseQuantity: true } }))._sum.baseQuantity ?? ZERO;
          const { complete } = await this.reserveLines(tx, actor, w.id);
          const heldAfter = (await tx.stockReservation.aggregate({ where: { operationLine: { operationId: w.id }, status: 'ACTIVE' }, _sum: { baseQuantity: true } }))._sum.baseQuantity ?? ZERO;
          // Nothing new reserved: leave the document alone, or everyone who has it open meets a version conflict for nothing
          if (complete || !heldAfter.equals(heldBefore)) {
            await tx.stockOperation.update({
              where: { id: w.id },
              data: complete ? { status: 'READY', reservationRequestedAt: null, version: { increment: 1 } } : { version: { increment: 1 } },
            });
          }
        }, TX_OPTIONS).catch((err) => this.logger.warn(`Could not reserve waiting operation ${w.id}: ${err instanceof Error ? err.message : String(err)}`));
        await refreshFree(w.sourceLocationId, wanted);
      }
    } catch (err) {
      this.logger.warn(`Could not look for waiting operations: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async validate(actor: InventoryActor, id: string, dto: ValidateStockOperationDto): Promise<ValidateStockOperationResult> {
    const { tenantId, companyId } = actor;
    // Outside the transaction: a validation that is refused rolls back, and the checks it waits for have to stay
    await this.quality.sync(actor, [id]);

    let outcome: {
      allocated: AllocationOutcome[];
      documentNumber: string;
      type: StockOperationType;
      movements: number;
      backorderId: string | null;
      locationIds: string[];
      productIds: string[];
      salesOrderId: string | null;
      purchaseOrderId: string | null;
    };
    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        let op = await this.lockAndLoad(tx, actor, id, dto.version);
        if (op.status !== 'DRAFT' && op.status !== 'READY') {
          throw new ConflictException(`Operation ${op.documentNumber} is already ${op.status} and cannot be validated again`);
        }

        // A delivery or transfer whose source location has sub-locations takes its stock from the sub-location that holds it
        // (Odoo reserves on validation when nothing was reserved): reserving splits the lines per location, and what the user typed on
        // a line is spread over the lines it became, in order
        let splitOf: Map<string, string[]> | null = null;
        const outgoing = OUTGOING_TYPES.includes(op.type);
        const nothingTyped = (dto.lines ?? []).length === 0;
        // Once something is picked, what is not picked stays behind (Odoo `picked`)
        const takeAll = nothingTyped && !op.lines.some((l) => l.doneQuantity.gt(0));
        const reserveCount = outgoing ? await tx.stockReservation.count({ where: { operationLine: { operationId: op.id }, status: 'ACTIVE' } }) : 0;
        // Odoo: validating a document that holds nothing yet reserves what it can first, and a document with sub-locations is split
        const packed = outgoing && reserveCount < op.lines.length && (await this.ledger.packaged(tx, companyId, { locationIds: await this.ledger.subtreeIds(tx, companyId, op.sourceLocationId), productIds: op.lines.map((l) => l.productId) })).length > 0;
        if (outgoing && ((nothingTyped && reserveCount === 0) || packed || (op.lines.some((l) => !l.sourceLocationId) && (await this.ledger.subtreeIds(tx, companyId, op.sourceLocationId)).length > 1))) {
          // The lots that were typed on the lines are the ones to take
          for (const l of dto.lines ?? []) {
            const line = op.lines.find((x) => x.id === l.lineId);
            const number = l.lotNumber?.trim();
            if (!line || (l.lotId ? l.lotId === line.lotId : !number || number === line.lotNumberSnapshot)) continue;
            if (l.lotId && !(await tx.lotSerial.count({ where: { id: l.lotId, companyId, productId: line.productId } }))) throw new BadRequestException(`Lot/Serial "${number || l.lotId}" not found in inventory for "${line.product.name}"`);
            await tx.stockOperationLine.update({ where: { id: line.id }, data: { lotId: l.lotId ?? null, lotNumberSnapshot: number ?? null } });
          }
          splitOf = (await this.reserveLines(tx, actor, op.id)).partsOf;
          op = await this.lockAndLoad(tx, actor, id, dto.version);
        }
        // What the user did not type is what is reserved (a delivery or transfer) or what was planned (a receipt): Odoo fills the
        // done quantity from the reservation, so Validate on its own processes what is ready
        const reservedOf = new Map<string, Prisma.Decimal>();
        const packageOf = new Map(op.lines.map((l) => [l.id, l.packageId]));
        if (outgoing) {
          for (const r of await tx.stockReservation.findMany({ where: { operationLine: { operationId: op.id }, status: 'ACTIVE' }, select: { operationLineId: true, baseQuantity: true, packageId: true } })) {
            if (r.packageId) packageOf.set(r.operationLineId, r.packageId);
            reservedOf.set(r.operationLineId, (reservedOf.get(r.operationLineId) ?? ZERO).add(r.baseQuantity));
          }
        }
        const defaultDone = (line: (typeof op.lines)[number]): Prisma.Decimal =>
          op.type === 'ADJUSTMENT'
            ? line.doneQuantity
            : roundToPrecision(
              outgoing ? fromBaseQuantity(reservedOf.get(line.id) ?? ZERO, line.uom.conversionFactor, line.product.baseUom.conversionFactor) : line.plannedQuantity,
              line.uom.roundingPrecision,
            );

        const lineOverrides = new Map<string, { doneQuantity: Prisma.Decimal; lotId?: string | null; lotNumber?: string | null; expirationDate?: string | null }>();
        for (const l of dto.lines ?? []) {
          const target = op.lines.find((line) => line.id === l.lineId);
          if (!target) {
            throw new BadRequestException('Operation line not found on this document');
          }
          // A return was checked against what is still returnable when it was created: validating it cannot return more
          if (op.returnOfId && new Prisma.Decimal(l.doneQuantity).gt(target.plannedQuantity)) {
            throw new BadRequestException(`A return cannot return more than it was created for (${target.plannedQuantity.toString()})`);
          }
          const override = { doneQuantity: roundToPrecision(new Prisma.Decimal(l.doneQuantity), target.uom.roundingPrecision), lotId: l.lotId, lotNumber: l.lotNumber, expirationDate: l.expirationDate };
          const parts = splitOf?.get(l.lineId);
          if (parts && parts.length > 1) {
            // The done quantity typed on the line is spread over the lines it was split into, up to what each one was planned for
            let left = override.doneQuantity;
            parts.forEach((partId, i) => {
              const part = op.lines.find((x) => x.id === partId);
              const room = i === parts.length - 1 ? left : Prisma.Decimal.min(left, part?.plannedQuantity ?? left);
              lineOverrides.set(partId, { ...override, doneQuantity: room, ...(i === 0 ? {} : { lotId: undefined, lotNumber: undefined }) });
              left = left.sub(room);
            });
          } else {
            lineOverrides.set(l.lineId, override);
          }
        }

        await this.ledger.lockProducts(tx, companyId, op.lines.map((l) => l.productId));

        let push: PushRules = null;
        const movements: Prisma.StockMovementCreateManyInput[] = [];
        const doneByLine = new Map<string, Prisma.Decimal>();
        const lineLotUpdates = new Map<string, { lotId: string; lotNumber: string }>();
        const now = new Date();
        // Expired lots or lots past their removal date taken by this operation (Odoo expiry confirmation)
        const expiredLots: string[] = [];
        // What the lines of this validation already take from each lot (a lot on two lines is checked for the sum)
        const lotDemand = new Map<string, Prisma.Decimal>();
        const putawayPending: PutawayPending = new Map();
        const putawayByLine = new Map<string, string>();
        const packageStoredAt = new Map<string, string>();
        const outermost = await this.packages.outermost(tx, companyId, [...packageOf.values(), ...op.lines.map((l) => l.resultPackageId)].filter((v): v is string => Boolean(v)));

        const boxOf = (line: (typeof op.lines)[number]) => {
          const box = line.resultPackageId ?? packageOf.get(line.id);
          return box && (outermost.get(box) ?? box);
        };
        const typeOfBox = new Map((await tx.stockPackage.findMany({ where: { id: { in: Array.from(new Set(outermost.values())) } }, select: { id: true, packageTypeId: true } })).map((p) => [p.id, p.packageTypeId]));

        // Odoo use_create_lots / use_existing_lots of the operation type: whether a receipt may make new lot numbers and pick existing ones
        const typeConfig = (op.type === 'RECEIPT' || op.type === 'DROPSHIP') && !op.returnOfId
          ? await this.repo.typeConfigOf(tx, op)
          : null;
        const createdLots = new Set<string>();
        // Serial numbers that come into stock on this document: one serial is one unit, so it can appear on one line only
        const incomingSerials = new Set<string>();
        const resolveLotForLine = async (
          line: (typeof op.lines)[number],
          quantity: Prisma.Decimal,
          isOutgoing: boolean,
          overrideLotId?: string | null,
          overrideLotNumber?: string | null,
          overrideExpDate?: string | null,
          // Where the lot leaves from: the operation's source, except for a count that removes stock from the counted location
          fromLocationId: string = op.sourceLocationId,
        ): Promise<{ lotId: string; lotNumber: string } | null> => {
          if (line.product.trackingMethod === 'NONE') return null;

          const targetLotId = overrideLotId ?? line.lotId ?? null;
          const targetLotNumber = (overrideLotNumber ?? line.lotNumberSnapshot)?.trim() || null;

          if (!targetLotId && !targetLotNumber) {
            throw new BadRequestException(
              `Lot / Serial number is required for tracked product "${line.product.name}" (${line.product.trackingMethod})`,
            );
          }

          // One serial is one base unit: a line in a larger unit (a dozen) is twelve units on one serial
          if (line.product.trackingMethod === 'SERIAL' && toBaseQuantity(quantity, line.uom.conversionFactor, line.product.baseUom.conversionFactor).gt(1)) {
            throw new BadRequestException(
              `Serial-numbered product "${line.product.name}" cannot have done quantity greater than 1 per line`,
            );
          }

          let lot = targetLotId
            ? await tx.lotSerial.findFirst({ where: { id: targetLotId, tenantId, companyId, productId: line.productId } })
            : await tx.lotSerial.findUnique({
              where: { companyId_productId_lotNumber: { companyId, productId: line.productId, lotNumber: targetLotNumber! } },
            });

          if (lot && !isOutgoing && line.product.trackingMethod === 'SERIAL') {
            // Odoo stock.quant check_quantity: "The serial number has already been assigned"
            if ((await this.ledger.ownedOfLot(tx, companyId, lot.id)).gt(0)) {
              throw new BadRequestException(`Serial "${lot.lotNumber}" of "${line.product.name}" is already in stock`);
            }
          }
          if (typeConfig && !isOutgoing) {
            if (lot && !createdLots.has(lot.id) && !typeConfig.useExistingLots) {
              throw new BadRequestException(`Operation type "${typeConfig.name}" does not use existing lots: "${lot.lotNumber}" of "${line.product.name}" already exists, enter a new lot number`);
            }
            if (!lot && !typeConfig.useCreateLots) {
              throw new BadRequestException(`Operation type "${typeConfig.name}" does not create lots: "${targetLotNumber || targetLotId}" of "${line.product.name}" has to be an existing lot`);
            }
          }
          if (!lot) {
            if (isOutgoing) {
              throw new BadRequestException(
                `Lot/Serial "${targetLotNumber || targetLotId}" not found in inventory for "${line.product.name}"`,
              );
            }
            let expirationDate: Date | null = null;
            let useDate: Date | null = null;
            let removalDate: Date | null = null;
            let alertDate: Date | null = null;

            if (overrideExpDate || line.expirationDate) {
              expirationDate = new Date(overrideExpDate || line.expirationDate!);
            } else if (line.product.useExpirationDate && line.product.expirationTimeDays) {
              expirationDate = new Date(now.getTime() + line.product.expirationTimeDays * 86400000);
            }

            ({ useDate, removalDate, alertDate } = lotDatesFor(line.product, expirationDate));

            lot = await tx.lotSerial.create({
              data: {
                tenantId,
                companyId,
                productId: line.productId,
                lotNumber: targetLotNumber!,
                expirationDate,
                useDate,
                removalDate,
                alertDate,
              },
            });
            createdLots.add(lot.id);
          }

          if (isOutgoing) {
            const lotBalanceRows = [{ qty: (await this.ledger.onHandOfLots(tx, companyId, fromLocationId, [lot.id], { exact: true, ownerId: op.ownerId })).get(lot.id) ?? ZERO }];
            // Quantity on the lot that a confirmed manufacturing order holds is not available to a delivery or transfer
            const heldOnLot = (await this.ledger.heldOnLots(tx, companyId, fromLocationId, [lot.id], undefined, { exact: true, ownerId: op.ownerId })).get(lot.id) ?? ZERO;
            // ... and neither is what other operations reserved on the lot (this operation's own reservation is)
            const reservedByOthers = (await this.ledger.reservedOnLots(tx, companyId, fromLocationId, [lot.id], op.id, { exact: true, ownerId: op.ownerId })).get(lot.id) ?? ZERO;
            const lotBalance = new Prisma.Decimal(lotBalanceRows[0]?.qty ?? 0).sub(heldOnLot).sub(reservedByOthers);
            const baseQty = toBaseQuantity(quantity, line.uom.conversionFactor, line.product.baseUom.conversionFactor);
            const demandKey = `${lot.id}|${fromLocationId}`;
            const requested = (lotDemand.get(demandKey) ?? ZERO).add(baseQty);
            if (lotBalance.lt(requested)) {
              throw new BadRequestException(
                `Insufficient stock for Lot/Serial "${lot.lotNumber}" (${line.product.name}) at source location. Available: ${lotBalance.toString()}, Requested: ${requested.toString()}`,
              );
            }
            lotDemand.set(demandKey, requested);
          }

          if (!isOutgoing && line.product.trackingMethod === 'SERIAL') {
            if (incomingSerials.has(lot.id)) {
              throw new BadRequestException(`Serial "${lot.lotNumber}" of "${line.product.name}" appears more than once on this document`);
            }
            incomingSerials.add(lot.id);
          }

          if (isOutgoing && ((lot.expirationDate && lot.expirationDate <= now) || (lot.removalDate && lot.removalDate <= now))) {
            expiredLots.push(`${line.product.name}, ${lot.lotNumber}`);
          }

          return { lotId: lot.id, lotNumber: lot.lotNumber };
        };

        const movement = (
          line: (typeof op.lines)[number],
          quantity: Prisma.Decimal,
          uomId: string,
          baseQuantity: Prisma.Decimal,
          sourceLocationId: string,
          destinationLocationId: string,
          lotInfo?: { lotId: string; lotNumber: string } | null,
        ): Prisma.StockMovementCreateManyInput => ({
          tenantId,
          companyId,
          operationId: op.id,
          operationLineId: line.id,
          productId: line.productId,
          sourceLocationId,
          destinationLocationId,
          quantity,
          uomId,
          baseQuantity,
          lotId: lotInfo?.lotId ?? null,
          lotNumberSnapshot: lotInfo?.lotNumber ?? null,
          ownerId: op.ownerId,
          packageId: packageOf.get(line.id) ?? null,
          effectiveAt: now,
          createdById: actor.userId,
        });

        if (op.type === 'ADJUSTMENT') {
          // Difference is always computed here, under the product locks, against current stock
          const productIds = op.lines.map((l) => l.productId);
          // A count is made at one location: its sub-locations are counted on their own
          const onHand = await this.ledger.onHandAtLocation(tx, companyId, op.destinationLocationId, productIds, { exact: true, ownerId: op.ownerId });
          const reserved = await this.ledger.reservedAtLocation(tx, companyId, op.destinationLocationId, productIds, op.id, undefined, { exact: true, ownerId: op.ownerId });

          // A tracked product is counted lot by lot: the difference is against the stock of THAT lot, not of the whole product
          // (counting lot A at its real 5 while lot B holds another 5 used to remove 5 from A)
          const countedLotId = new Map<string, string>();
          for (const line of op.lines) {
            if (line.product.trackingMethod === 'NONE') continue;
            const lotNumber = line.lotNumberSnapshot?.trim();
            const lotId =
              line.lotId ??
              (lotNumber
                ? (await tx.lotSerial.findUnique({ where: { companyId_productId_lotNumber: { companyId, productId: line.productId, lotNumber } }, select: { id: true } }))?.id
                : undefined);
            if (lotId) countedLotId.set(line.id, lotId);
          }
          const lotOnHand = await this.ledger.onHandOfLots(tx, companyId, op.destinationLocationId, Array.from(countedLotId.values()), { exact: true, ownerId: op.ownerId });
          let extraLines = 1;
          // Stock of each product once all its counted lines are applied: it cannot fall below what is already reserved
          const afterCount = new Map<string, { qty: Prisma.Decimal; name: string; symbol: string }>();

          for (const line of op.lines) {
            if (line.countedQuantity === null) {
              throw new BadRequestException(`The counted quantity for "${line.product.name}" is missing`);
            }
            const counted = toBaseQuantity(line.countedQuantity, line.uom.conversionFactor, line.product.baseUom.conversionFactor);
            const current =
              line.product.trackingMethod === 'NONE'
                ? (onHand.get(line.productId) ?? ZERO)
                : (lotOnHand.get(countedLotId.get(line.id) ?? '') ?? ZERO);
            const diff = counted.sub(current);
            const entry = afterCount.get(line.productId) ?? { qty: onHand.get(line.productId) ?? ZERO, name: line.product.name, symbol: line.product.baseUom.symbol };
            entry.qty = entry.qty.add(diff);
            afterCount.set(line.productId, entry);
            if (diff.isZero()) continue;
            const abs = diff.abs();
            const [from, to] = diff.gt(0)
              ? [op.sourceLocationId, op.destinationLocationId]
              : [op.destinationLocationId, op.sourceLocationId];
            const isOutgoing = diff.lt(0);
            const lotInfo = await resolveLotForLine(line, abs, isOutgoing, line.lotId, line.lotNumberSnapshot, undefined, from);
            if (lotInfo) lineLotUpdates.set(line.id, lotInfo);
            // What is missing is missing from the loose stock first, then from the oldest package
            const pieces = isOutgoing ? await this.ledger.splitPackages(tx, companyId, from, line.productId, lotInfo?.lotId ?? null, abs, op.id, new Map(), { ownerId: op.ownerId }) : [];
            const split = pieces.reduce((sum, x) => sum.add(x.base), ZERO);
            if (split.lt(abs)) pieces.push({ locationId: from, packageId: null, base: abs.sub(split) });
            for (const [i, x] of pieces.entries()) {
              const moved = { ...movement(line, x.base.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP), line.product.baseUomId, x.base, from, to, lotInfo), packageId: x.packageId };
              // A line has one movement: what came out of another package is a line of its own, without a count
              if (i > 0) {
                const own = await tx.stockOperationLine.create({
                  data: { tenantId, companyId, operationId: op.id, sequence: op.lines.length + extraLines++, productId: line.productId, uomId: line.uomId, plannedQuantity: ZERO, packageId: x.packageId, lotId: lotInfo?.lotId, lotNumberSnapshot: lotInfo?.lotNumber },
                  select: { id: true },
                });
                moved.operationLineId = own.id;
              } else if (x.packageId) {
                await tx.stockOperationLine.update({ where: { id: line.id }, data: { packageId: x.packageId } });
              }
              movements.push(moved);
            }
          }
          for (const [productId, after] of afterCount) {
            const reservedQty = reserved.get(productId) ?? ZERO;
            if (after.qty.lt(reservedQty)) {
              throw new BadRequestException(
                `The count for "${after.name}" (${formatQuantity(after.qty)} ${after.symbol}) is lower than the stock already reserved (${formatQuantity(reservedQty)}). Unreserve the related operations first.`,
              );
            }
          }
          // A count restarts the count schedule of the location; writing off a damaged or lost item is not a count
          if (op.adjustmentReason === 'COUNT_CORRECTION' || op.adjustmentReason === 'INITIAL_STOCK') {
            const today = jakartaDay();
            const counted = await tx.stockLocation.findUniqueOrThrow({ where: { id: op.destinationLocationId }, select: { countEveryDays: true } });
            await tx.stockLocation.update({
              where: { id: op.destinationLocationId },
              data: { lastCountDate: today, nextCountDate: counted.countEveryDays ? addDays(today, counted.countEveryDays) : null },
            });
          }
        } else {
          push = await this.pushesOf(tx, actor, op);
          const required = new Map<string, Prisma.Decimal>();
          const packed = new Map<string, Quantities>();
          for (const line of op.lines) {
            const override = lineOverrides.get(line.id);
            const done = override ? override.doneQuantity : takeAll ? defaultDone(line) : line.doneQuantity;
            doneByLine.set(line.id, done);
            const box = boxOf(line);
            if (box && done.gt(0)) packed.set(box, addTo(packed.get(box) ?? new Map(), line.productId, toBaseQuantity(done, line.uom.conversionFactor, line.product.baseUom.conversionFactor)));
          }
          for (const line of op.lines) {
            const override = lineOverrides.get(line.id);
            const done = doneByLine.get(line.id)!;
            if (done.lte(0)) continue;
            const isOutgoing = OUTGOING_TYPES.includes(op.type);
            // The (sub-)location the line takes its stock from: the one its reservation named, else the source of the operation
            const lineFrom = isOutgoing ? line.sourceLocationId ?? op.sourceLocationId : op.sourceLocationId;
            const lotInfo = await resolveLotForLine(
              line,
              done,
              isOutgoing,
              override?.lotId,
              override?.lotNumber,
              override?.expirationDate,
              lineFrom,
            );
            if (lotInfo) lineLotUpdates.set(line.id, lotInfo);
            const base = toBaseQuantity(done, line.uom.conversionFactor, line.product.baseUom.conversionFactor);
            required.set(line.productId, (required.get(line.productId) ?? ZERO).add(base));
            // Putaway rules (Odoo): the goods are stored where the rule of the destination says
            let lineTo = op.destinationLocationId;
            const arrives = this.pushedOn(push, line, op.destinationLocationId);
            if (line.destinationLocationId) {
              lineTo = line.destinationLocationId;
            } else if (op.type !== 'DELIVERY' && op.type !== 'DROPSHIP') {
              // A package, and the pallet it is on, is stored in one place, whatever its products would get on their own
              const into = boxOf(line);
              const goods: PutawayGoods = into ? { packageTypeId: typeOfBox.get(into) ?? null, contents: packed.get(into)! } : { packageTypeId: null, contents: new Map([[line.productId, base]]) };
              lineTo = (into && packageStoredAt.get(into)) || ((await this.putaway.resolve(tx, companyId, arrives, { id: line.productId, categoryId: line.product.categoryId }, goods, putawayPending)) ?? arrives);
              if (into) packageStoredAt.set(into, lineTo);
              if (lineTo !== op.destinationLocationId) putawayByLine.set(line.id, lineTo);
            }
            if (lineFrom === lineTo && !line.resultPackageId) throw new BadRequestException(`"${line.product.name}" would stay where it is: choose (or scan) where it goes`);
            movements.push(movement(line, done, line.uomId, base, lineFrom, lineTo, lotInfo));
          }
          if (movements.length === 0) {
            throw new BadRequestException('Enter a done quantity on at least one line before validating');
          }
          await this.quality.assertChecked(tx, op.id, { lineIds: new Set(movements.map((m) => m.operationLineId)), productIds: new Set(movements.map((m) => m.productId)) });
          if (OUTGOING_TYPES.includes(op.type)) {
            await this.assertAvailable(tx, companyId, op.sourceLocationId, op.id, required, op.lines, undefined, op.ownerId);
            await this.assertInPlace(tx, op, movements);
          }
          if (!op.returnOfId && (op.type === 'DELIVERY' || op.type === 'RECEIPT' || op.type === 'DROPSHIP')) {
            // A dropship delivers the sales order and receives the purchase order at the same time
            if (op.salesOrderId) await this.assertWithinOrder(tx, actor, 'sales', op.salesOrderId, op.lines, movements);
            if (op.purchaseOrderId) await this.assertWithinOrder(tx, actor, 'purchase', op.purchaseOrderId, op.lines, movements);
          }
        }

        if (expiredLots.length > 0 && !dto.confirmExpired && op.type === 'DELIVERY') {
          throw new ConflictException({
            error: 'EXPIRED_LOTS',
            message: `You are going to deliver expired products, or products that should have been removed from stock: ${Array.from(new Set(expiredLots)).join('; ')}. Confirm to proceed.`,
          });
        }

        await this.packages.settle(tx, companyId, op, movements);
        const movedOn = new Map(movements.map((m) => [m.operationLineId, m]));

        for (const [lineId, done] of doneByLine) {
          const lotInfo = lineLotUpdates.get(lineId);
          const moved = movedOn.get(lineId);
          await tx.stockOperationLine.update({
            where: { id: lineId },
            data: {
              doneQuantity: done,
              ...(putawayByLine.has(lineId) ? { destinationLocationId: putawayByLine.get(lineId) } : {}),
              ...(lotInfo ? { lotId: lotInfo.lotId, lotNumberSnapshot: lotInfo.lotNumber } : {}),
              packageId: moved?.packageId ?? null,
              resultPackageId: moved?.resultPackageId ?? null,
            },
          });
        }
        if (movements.length > 0) {
          await tx.stockMovement.createMany({ data: movements });
          await this.quality.settle(tx, op.id, movements);
          await this.packages.assertOnePlace(tx, companyId, movements);
          await this.valuation.recordOperationValuation(tx, actor, op.id);
          // A purchase receipt may complete subcontract orders (Manufacturing); a thrown error aborts the validation
          if (op.type === 'RECEIPT' && op.purchaseOrderId) await this.hooks.run('stock-receipt.validated', tx, { tenantId, companyId, documentId: op.id, userId: actor.userId });
        }
        const hadReservation = outgoing && (await tx.stockReservation.count({ where: { operationLine: { operationId: op.id }, status: 'ACTIVE' } })) > 0;
        await this.releaseReservations(tx, op.id, 'CONSUMED');

        let backorderId: string | null = null;
        const opConfig = await this.repo.typeConfigOf(tx, op);
        if (op.type === 'DELIVERY' && !op.returnOfId && (op.shippingPolicy ?? opConfig?.shippingPolicy) === 'ONE') {
          const short = op.lines.find((l) => (doneByLine.get(l.id) ?? ZERO).lt(l.plannedQuantity));
          if (short) throw new BadRequestException(`${op.documentNumber} ships everything at once and "${short.product.name}" is not complete yet. Change its shipping policy to deliver a part now.`);
        }

        // Determine backorder creation policy (Odoo 19 create_backorder: 'ask' | 'always' | 'never')
        let shouldCreateBackorder = false;
        if (op.type !== 'ADJUSTMENT') {
          const policy = opConfig?.createBackorder ?? 'ASK';
          if (policy === 'ALWAYS') {
            shouldCreateBackorder = true;
          } else if (policy === 'NEVER') {
            shouldCreateBackorder = false;
          } else {
            shouldCreateBackorder = dto.createBackorder !== false;
          }
        }

        if (shouldCreateBackorder) {
          const remaining: LineCreate[] = [];
          op.lines.forEach((line) => {
            const rest = line.plannedQuantity.sub(doneByLine.get(line.id) ?? ZERO);
            if (rest.gt(0)) {
              remaining.push({
                tenantId,
                companyId,
                sequence: remaining.length + 1,
                productId: line.productId,
                uomId: line.uomId,
                plannedQuantity: rest,
                // The rest of a return stays a return of the same line, with the same lot
                lotId: line.lotId,
                lotNumberSnapshot: line.lotNumberSnapshot,
                returnOfLineId: line.returnOfLineId,
                packageId: line.packageId,
                salesOrderLineId: line.salesOrderLineId,
                purchaseOrderLineId: line.purchaseOrderLineId,
              });
            }
          });
          if (remaining.length > 0) {
            const documentNumber = await this.repo.generateDocumentNumber(
              tx,
              tenantId,
              companyId,
              op.type,
              opConfig?.sequencePrefix,
            );
            const backorder = await tx.stockOperation.create({
              data: {
                tenantId,
                companyId,
                documentNumber,
                type: op.type,
                ...carriedOver(op),
                backorderOfId: op.id,
                // The backorder of a return is still a return: it is not checked against the order, and it counts negative there
                returnOfId: op.returnOfId,
                notes: `Sisa (backorder) dari ${op.documentNumber}`,
                createdById: actor.userId,
                lines: { create: remaining },
              },
            });
            backorderId = backorder.id;
            await this.allocations.consumed(tx, actor, op.id, op.id, { kind: 'TRANSFER', id: backorder.id });
            // Odoo: what was reserved and not delivered stays reserved for the backorder
            if (hadReservation) {
              const complete = await this.reserveFor(tx, tenantId, companyId, backorder.id);
              await tx.stockOperation.update({
                where: { id: backorder.id },
                data: complete ? { status: 'READY', version: { increment: 1 } } : { reservationRequestedAt: new Date(), version: { increment: 1 } },
              });
            }

            // What is left travels the same route: it gets its own copy of every step that follows this one,
            // otherwise the goods of a backorder would stop at the first step (e.g. stay in the input location)
            let previousOld = op.id;
            let previousNew = backorder.id;
            for (; ;) {
              const step = await tx.stockOperation.findFirst({ where: { chainedPredecessorId: previousOld, companyId } });
              if (!step) break;
              const copyNumber = await this.repo.generateDocumentNumber(tx, tenantId, companyId, step.type);
              const copy = await tx.stockOperation.create({
                data: {
                  tenantId,
                  companyId,
                  documentNumber: copyNumber,
                  type: step.type,
                  status: 'DRAFT',
                  ...carriedOver(step),
                  chainedPredecessorId: previousNew,
                  notes: step.notes,
                  createdById: actor.userId,
                  lines: { create: remaining.map(({ lotId: _lot, lotNumberSnapshot: _lotNumber, returnOfLineId: _returnLine, packageId: _package, ...line }) => line) },
                },
                select: { id: true },
              });
              previousOld = step.id;
              previousNew = copy.id;
            }
          }
        }

        if (!backorderId) await this.allocations.consumed(tx, actor, op.id, op.id, null);

        await this.bumpStatus(tx, op.id, companyId, dto.version, ['DRAFT', 'READY'], {
          status: 'DONE',
          reservationRequestedAt: null,
          validatedAt: now,
          validatedById: actor.userId,
        });

        // Chained multi-step routing (pick -> pack -> ship, receive -> check -> store): the next step takes exactly what this
        // step moved, lot by lot, and is ready when its stock is reserved. Lines are matched by the order line they serve (by product
        // when there is no order): one line may have been split over several lots by the reservation.
        // (a kit has one line per component for the same order line)
        const keyOf = (l: { salesOrderLineId: string | null; purchaseOrderLineId: string | null; productId: string; uomId: string }) => `${l.salesOrderLineId ?? l.purchaseOrderLineId ?? l.uomId}|${l.productId}`;
        const movedBy = new Map<string, { total: Prisma.Decimal; pieces: Array<{ lotId: string | null; lotNumberSnapshot: string | null; packageId: string | null; qty: Prisma.Decimal }> }>();
        // Goods that were sent somewhere else (they failed a quality check) are not there for the next step
        const arrivedAt = op.lines.some((l) => l.destinationLocationId) ? new Set(await this.ledger.subtreeIds(tx, companyId, op.destinationLocationId)) : null;
        for (const l of op.lines) {
          const done = doneByLine.get(l.id) ?? ZERO;
          if (!done.gt(0) || (arrivedAt && !arrivedAt.has(movedOn.get(l.id)!.destinationLocationId))) continue;
          const lot = lineLotUpdates.get(l.id) ?? (l.lotId ? { lotId: l.lotId, lotNumber: l.lotNumberSnapshot ?? '' } : null);
          const packageId = movedOn.get(l.id)?.resultPackageId ?? null;
          const m = movedBy.get(keyOf(l)) ?? { total: ZERO, pieces: [] };
          m.total = m.total.add(done);
          if (lot || packageId) m.pieces.push({ lotId: lot?.lotId ?? null, lotNumberSnapshot: lot?.lotNumber ?? null, packageId, qty: done });
          movedBy.set(keyOf(l), m);
        }
        const successors = await tx.stockOperation.findMany({
          where: { chainedPredecessorId: op.id, companyId, status: 'DRAFT' },
          include: { lines: { orderBy: { sequence: 'asc' } } },
        });
        for (const succ of successors) {
          let nextSequence = Math.max(0, ...succ.lines.map((l) => l.sequence)) + 1;
          for (const sl of succ.lines) {
            const m = movedBy.get(keyOf(sl));
            if (!m) {
              await tx.stockOperationLine.delete({ where: { id: sl.id } });
              continue;
            }
            const [first, ...extra] = m.pieces;
            const { qty: firstQty, ...firstIs } = first ?? { qty: m.total };
            await tx.stockOperationLine.update({ where: { id: sl.id }, data: { plannedQuantity: firstQty, ...firstIs } });
            const uncovered = m.pieces.length > 0 ? m.total.sub(m.pieces.reduce((a, o) => a.add(o.qty), ZERO)) : ZERO;
            if (uncovered.gt(0)) extra.push({ qty: uncovered, lotId: null, lotNumberSnapshot: null, packageId: null });
            for (const { qty, ...piece } of extra) {
              await tx.stockOperationLine.create({
                data: {
                  tenantId,
                  companyId,
                  operationId: succ.id,
                  sequence: nextSequence++,
                  productId: sl.productId,
                  uomId: sl.uomId,
                  plannedQuantity: qty,
                  ...piece,
                  salesOrderLineId: sl.salesOrderLineId,
                  purchaseOrderLineId: sl.purchaseOrderLineId,
                },
              });
            }
          }
          if ((await tx.stockOperationLine.count({ where: { operationId: succ.id } })) === 0) {
            await this.cancelLocked(tx, succ.id, companyId, succ.version, `Nothing was moved by ${op.documentNumber}`);
            continue;
          }
          // Ready when everything is reserved; otherwise it waits (and reserves again when stock arrives)
          // (a type that reserves manually or by date leaves it to the user or the scheduler)
          const auto = await this.reservesAutomatically(tx, succ.id);
          const complete = auto ? await this.reserveFor(tx, tenantId, companyId, succ.id) : false;
          await tx.stockOperation.update({
            where: { id: succ.id },
            data: complete ? { status: 'READY', reservationRequestedAt: null, version: { increment: 1 } } : auto ? { reservationRequestedAt: new Date(), version: { increment: 1 } } : { version: { increment: 1 } },
          });
        }

        if (push) await this.pushOnwards(tx, actor, push, op);
        const allocated = await this.allocations.arrive(tx, actor, op.id, op.id, backorderId ? { kind: 'TRANSFER', id: backorderId } : null);

        // Stock arrived or was freed here: operations waiting for it get their turn after this transaction
        return {
          documentNumber: op.documentNumber,
          type: op.type,
          movements: movements.length,
          backorderId,
          allocated,
          locationIds: Array.from(new Set([op.sourceLocationId, op.destinationLocationId, ...(push ? movements.map((m) => m.destinationLocationId) : [])])),
          productIds: Array.from(new Set(op.lines.map((l) => l.productId))),
          salesOrderId: op.salesOrderId,
          purchaseOrderId: op.purchaseOrderId,
        };
      }, TX_OPTIONS);
    } catch (err) {
      // The unique movement-per-line key is the last line of defence against double posting
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('This operation was already posted by another process');
      }
      throw err;
    }

    await this.log(actor, 'inventory.operation.validated', id, {
      documentNumber: outcome.documentNumber,
      type: outcome.type,
      movements: outcome.movements,
      backorderId: outcome.backorderId,
    });

    await this.reserveAllocated(actor, outcome.allocated);
    await this.assignWaiting(actor, outcome.locationIds, outcome.productIds);
    await this.autoBatch.settle(id);
    await this.autoBatch.run(tenantId, companyId);
    // What was delivered or received changes the receipt and billing status of the order behind it (Invoicing listens)
    for (const [kind, orderId] of [['sales', outcome.salesOrderId], ['purchase', outcome.purchaseOrderId]] as const) {
      if (orderId) await this.events.emit('inventory.order-operation.validated', { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, kind, orderId });
    }
    await this.events.emit('inventory.operation.validated', { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, orderId: id });
    const operation = await this.getOperation(actor, id);
    const backorder = operation.backorders.find((b) => b.id === outcome.backorderId) ?? null;
    return { operation, backorder };
  }

  /**
   * Create and post a DONE operation inside the caller's transaction, with the same guarantees as `validate`:
   * per-product locks, availability against on-hand minus reservations, one movement per line.
   * The caller owns the transaction, so a failure anywhere rolls the stock effect back with it.
   */
  async postImmediate(tx: Prisma.TransactionClient, actor: InventoryActor, req: ImmediateStockRequest): Promise<ImmediateStockResult> {
    const { tenantId, companyId } = actor;
    if (req.lines.length === 0) throw new BadRequestException('The stock document has no lines');
    const location = await tx.stockLocation.findFirst({
      where: { id: req.locationId, tenantId, companyId, isActive: true, type: 'INTERNAL' },
      select: { id: true, warehouseId: true },
    });
    if (!location) throw new BadRequestException('Stock location not found, inactive, or not an internal location of this company');
    const virtual = await this.warehouses.ensureVirtualLocations(tx, tenantId, companyId);
    const [sourceLocationId, destinationLocationId] =
      req.type === 'DELIVERY' ? [location.id, virtual.CUSTOMER] : [virtual.CUSTOMER, location.id];

    const [products, uoms] = await Promise.all([
      tx.product.findMany({
        where: { id: { in: req.lines.map((l) => l.productId) }, tenantId, companyId },
        select: { id: true, name: true, productType: true, trackingMethod: true, baseUom: { select: { symbol: true, categoryId: true, conversionFactor: true, roundingPrecision: true } } },
      }),
      tx.uom.findMany({ where: { id: { in: req.lines.map((l) => l.uomId) }, tenantId }, select: { id: true, categoryId: true, conversionFactor: true, roundingPrecision: true } }),
    ]);
    const prepared = req.lines.map((l) => {
      const product = products.find((p) => p.id === l.productId);
      const uom = uoms.find((u) => u.id === l.uomId);
      if (!product || product.productType !== 'GOODS') throw new BadRequestException('Only goods products of this company can have their stock moved');
      if (!uom || uom.categoryId !== product.baseUom.categoryId) throw new BadRequestException(`The unit does not match the product "${product.name}"`);
      if (!l.quantity.gt(0)) throw new BadRequestException(`The quantity of "${product.name}" must be greater than 0`);
      // (not rounded: the quantity also prices the sale of the module that posts it)
      return { ...l, product, base: toBaseQuantity(l.quantity, uom.conversionFactor, product.baseUom.conversionFactor) };
    });

    await this.ledger.lockProducts(tx, companyId, prepared.map((l) => l.productId));
    if (req.type === 'DELIVERY') {
      const required = new Map<string, Prisma.Decimal>();
      for (const l of prepared) required.set(l.productId, (required.get(l.productId) ?? ZERO).add(l.base));
      await this.assertAvailable(tx, companyId, location.id, undefined, required, prepared.map((l) => ({ productId: l.productId, product: l.product })));
    }

    // Lots: the lot a line names, else (a sale of a tracked product) the earliest-expiring free lots
    type LottedLine = (typeof prepared)[number] & { lotId: string | null; lotNumber: string | null; origIndex: number };
    const lotted: LottedLine[] = [];
    const takenLots = new Map<string, Prisma.Decimal>();
    // A lot the cashier named is taken before any lot is auto-picked, whatever the order of the lines, so a line without a lot never draws it again
    for (const l of prepared) if (l.lotId && req.type === 'DELIVERY') takenLots.set(lotAtKey(l.lotId, location.id), (takenLots.get(lotAtKey(l.lotId, location.id)) ?? ZERO).add(l.base));
    for (const [i, l] of prepared.entries()) {
      const tracked = l.product.trackingMethod !== 'NONE';
      if (l.lotId) {
        const lot = await tx.lotSerial.findFirst({ where: { id: l.lotId, tenantId, companyId, productId: l.productId }, select: { id: true, lotNumber: true } });
        if (!lot) throw new BadRequestException(`The lot does not belong to "${l.product.name}"`);
        if (l.product.trackingMethod === 'SERIAL' && !l.base.eq(1)) throw new BadRequestException(`Serial-numbered "${l.product.name}" moves one unit per serial`);
        lotted.push({ ...l, lotId: lot.id, lotNumber: lot.lotNumber, origIndex: i });
        continue;
      }
      if (!tracked || req.type !== 'DELIVERY') {
        lotted.push({ ...l, lotId: null, lotNumber: null, origIndex: i });
        continue;
      }
      const { picks } = await this.fefo.autoPick(tx, actor, l.productId, location.id, l.base, l.product.trackingMethod === 'SERIAL', { taken: takenLots });
      let left = l.quantity;
      let covered = ZERO;
      for (const pk of picks) {
        takenLots.set(lotAtKey(pk.lotId, pk.locationId), (takenLots.get(lotAtKey(pk.lotId, pk.locationId)) ?? ZERO).add(pk.base));
        const quantity = pk.base.eq(l.base) ? l.quantity : l.quantity.mul(pk.base).div(l.base);
        left = left.sub(quantity);
        covered = covered.add(pk.base);
        lotted.push({ ...l, quantity, base: pk.base, lotId: pk.lotId, lotNumber: pk.lotNumber, origIndex: i });
      }
      if (left.gt(0) || picks.length === 0) lotted.push({ ...l, quantity: picks.length === 0 ? l.quantity : left, base: l.base.sub(covered), lotId: null, lotNumber: null, origIndex: i });
    }
    // Every lot that leaves (named or picked) is checked for the sum of what this sale takes from it: one lot or serial cannot go out twice
    if (req.type === 'DELIVERY') {
      const named = lotted.filter((l) => l.lotId);
      if (named.length > 0) await this.assertLotBalances(tx, actor, location.id, named.map((l) => ({ productId: l.productId, lotId: l.lotId, base: l.base, product: { name: l.product.name } })));
    }

    const now = new Date();
    const rows = req.type === 'DELIVERY' ? await this.spreadSource(tx, companyId, sourceLocationId, lotted) : lotted.map((l, i) => ({ ...l, fromLocationId: null as string | null, packageId: null as string | null, srcIndex: i }));
    const documentNumber = await this.repo.generateDocumentNumber(tx, tenantId, companyId, req.type);
    const op = await tx.stockOperation.create({
      data: {
        tenantId,
        companyId,
        documentNumber,
        type: req.type,
        status: 'DONE',
        warehouseId: location.warehouseId,
        sourceLocationId,
        destinationLocationId,
        partnerId: req.partnerId ?? null,
        notes: req.notes,
        scheduledDate: now,
        validatedAt: now,
        validatedById: actor.userId,
        createdById: actor.userId,
        lines: {
          create: rows.map((l, i) => ({
            tenantId,
            companyId,
            sequence: i + 1,
            productId: l.productId,
            uomId: l.uomId,
            plannedQuantity: l.quantity,
            doneQuantity: l.quantity,
            sourceLocationId: l.fromLocationId,
            packageId: l.packageId,
            lotId: l.lotId,
            lotNumberSnapshot: l.lotNumber,
          })),
        },
      },
      include: { lines: { orderBy: { sequence: 'asc' }, select: { id: true } } },
    });
    await tx.stockMovement.createMany({
      data: rows.map((l, i) => ({
        tenantId,
        companyId,
        operationId: op.id,
        operationLineId: op.lines[i]!.id,
        productId: l.productId,
        sourceLocationId: l.fromLocationId ?? sourceLocationId,
        packageId: l.packageId,
        destinationLocationId,
        quantity: l.quantity,
        uomId: l.uomId,
        baseQuantity: l.base,
        lotId: l.lotId,
        lotNumberSnapshot: l.lotNumber,
        effectiveAt: now,
        createdById: actor.userId,
      })),
    });
    await this.valuation.recordOperationValuation(tx, actor, op.id);
    return { operationId: op.id, documentNumber, lineIds: prepared.map((_, k) => op.lines[rows.findIndex((r) => lotted[r.srcIndex]!.origIndex === k)]!.id) };
  }

  /**
   * Post the stock side of a finished manufacturing order inside the caller's transaction:
   *   1. consume: components INTERNAL -> PRODUCTION (valued at their cost, Dr WIP / Cr Inventory),
   *   2. work-order cost: Dr WIP / Cr Production Absorbed,
   *   3. produce: PRODUCTION -> finished location at components + work-order cost (Dr Inventory / Cr WIP).
   * WIP therefore nets to zero for the order. Only goods products of the company can be consumed or produced.
   */
  async postProduction(tx: Prisma.TransactionClient, actor: InventoryActor, req: ProductionStockRequest): Promise<ProductionStockResult> {
    const { tenantId, companyId } = actor;
    if (req.consume.length === 0) throw new BadRequestException('The order consumes no components');
    if (!req.produce.quantity.gt(0)) throw new BadRequestException('The produced quantity must be greater than 0');
    const push = req.forSale ? null : await this.routes.pushes(tx, actor, (await tx.stockLocation.findUnique({ where: { id: req.finishedLocationId }, select: { warehouseId: true } }))?.warehouseId ?? null, [req.produce.productId, ...(req.byProducts ?? []).map((x) => x.productId)]);
    const pushRules: PushRules = push && ((line, at) => push(line.productId, at));
    // shortcut: by-products follow the automatic rule of the main product, until they need a destination of their own
    const finishedLocationId = this.pushedOn(pushRules, req.produce, req.finishedLocationId);
    const [from, to] = await Promise.all([
      tx.stockLocation.findFirst({ where: { id: req.componentLocationId, tenantId, companyId, isActive: true, type: 'INTERNAL' }, select: { id: true, warehouseId: true } }),
      tx.stockLocation.findFirst({ where: { id: finishedLocationId, tenantId, companyId, isActive: true, type: 'INTERNAL' }, select: { id: true, warehouseId: true } }),
    ]);
    if (!from) throw new BadRequestException('The component location was not found, is inactive, or is not an internal location of this company');
    if (!to) throw new BadRequestException('The finished goods location was not found, is inactive, or is not an internal location of this company');
    const virtual = await this.warehouses.ensureVirtualLocations(tx, tenantId, companyId);

    const extra = req.byProducts ?? [];
    const productIds = Array.from(new Set([...req.consume.map((l) => l.productId), req.produce.productId, ...extra.map((x) => x.productId)]));
    const [products, uoms] = await Promise.all([
      tx.product.findMany({
        where: { id: { in: productIds }, tenantId, companyId },
        select: {
          id: true,
          name: true,
          productType: true,
          trackingMethod: true,
          useExpirationDate: true,
          expirationTimeDays: true,
          useTimeDays: true,
          removalTimeDays: true,
          alertTimeDays: true,
          baseUom: { select: { symbol: true, categoryId: true, conversionFactor: true } },
        },
      }),
      tx.uom.findMany({ where: { id: { in: [...req.consume.map((l) => l.uomId), req.produce.uomId, ...extra.map((x) => x.uomId)] }, tenantId }, select: { id: true, categoryId: true, conversionFactor: true } }),
    ]);
    const prepare = <T extends { productId: string; uomId: string; quantity: Prisma.Decimal }>(l: T) => {
      const product = products.find((p) => p.id === l.productId);
      const uom = uoms.find((u) => u.id === l.uomId);
      if (!product || product.productType !== 'GOODS') throw new BadRequestException('Only goods products of this company can be consumed or produced');
      if (!uom || uom.categoryId !== product.baseUom.categoryId) throw new BadRequestException(`The unit does not match the product "${product.name}"`);
      if (!l.quantity.gt(0)) throw new BadRequestException(`The quantity of "${product.name}" must be greater than 0`);
      return { ...l, product, uom, base: toBaseQuantity(l.quantity, uom.conversionFactor, product.baseUom.conversionFactor) };
    };
    const consume = req.consume.map(prepare);
    for (const l of consume) {
      const tracked = l.product.trackingMethod !== 'NONE';
      if (tracked && !l.lotId) throw new BadRequestException(`Choose the lot or serial of "${l.product.name}" that is consumed`);
      if (!tracked && l.lotId) throw new BadRequestException(`"${l.product.name}" is not tracked by lot or serial`);
      if (l.product.trackingMethod === 'SERIAL' && !l.quantity.eq(1)) throw new BadRequestException(`Serial-numbered "${l.product.name}" is consumed one unit per serial`);
    }
    const produce = prepare(req.produce);
    const byProductLines = extra.map((x) => ({ ...prepare(x), costShare: x.costShare, lots: x.lots }));

    await this.ledger.lockProducts(tx, companyId, productIds);
    const required = new Map<string, Prisma.Decimal>();
    for (const l of consume) required.set(l.productId, (required.get(l.productId) ?? ZERO).add(l.base));
    await this.assertAvailable(tx, companyId, from.id, undefined, required, consume.map((l) => ({ productId: l.productId, product: l.product })), req.holdSource);

    // Each consumed lot must exist for the product and hold enough at the component location (several lines can draw on one lot)
    const perLot = new Map<string, { base: Prisma.Decimal; name: string }>();
    for (const l of consume) if (l.lotId) perLot.set(l.lotId, { base: (perLot.get(l.lotId)?.base ?? ZERO).add(l.base), name: l.product.name });
    const lotRows = perLot.size ? await tx.lotSerial.findMany({ where: { id: { in: Array.from(perLot.keys()) }, tenantId, companyId }, select: { id: true, lotNumber: true, productId: true } }) : [];
    for (const l of consume) {
      if (l.lotId && lotRows.find((r) => r.id === l.lotId)?.productId !== l.productId) throw new BadRequestException(`The lot does not belong to "${l.product.name}"`);
    }
    for (const [lotId, need] of perLot) {
      const onHandOfLot = (await this.ledger.onHandOfLots(tx, companyId, from.id, [lotId])).get(lotId) ?? ZERO;
      // What other documents hold on the lot is not available; this order's own hold is
      const heldOnLot = (await this.ledger.heldOnLots(tx, companyId, from.id, [lotId], req.holdSource)).get(lotId) ?? ZERO;
      const reservedOnLot = (await this.ledger.reservedOnLots(tx, companyId, from.id, [lotId])).get(lotId) ?? ZERO;
      const balance = onHandOfLot.sub(heldOnLot).sub(reservedOnLot);
      if (balance.lt(need.base)) throw new BadRequestException(`Insufficient stock for lot "${lotRows.find((r) => r.id === lotId)?.lotNumber}" of "${need.name}" at ${req.reference}'s component location. Available: ${balance.toString()}, needed: ${need.base.toString()}`);
    }

    const now = new Date();
    const lotNumberOf = new Map(lotRows.map((r) => [r.id, r.lotNumber]));
    type Line = ReturnType<typeof prepare> & { unitCost?: Prisma.Decimal; totalValue?: Prisma.Decimal; lotId?: string | null; lotNumber?: string | null };
    const post = async (source: string, destination: string, warehouseId: string | null, notes: string, lines: Line[]) => {
      const documentNumber = await this.repo.generateDocumentNumber(tx, tenantId, companyId, 'PRODUCTION');
      const spread = await this.spreadSource(tx, companyId, source, lines);
      const op = await tx.stockOperation.create({
        data: {
          tenantId,
          companyId,
          documentNumber,
          type: 'PRODUCTION',
          status: 'DONE',
          warehouseId,
          sourceLocationId: source,
          destinationLocationId: destination,
          notes,
          scheduledDate: now,
          validatedAt: now,
          validatedById: actor.userId,
          createdById: actor.userId,
          lines: { create: spread.map((l, i) => ({ tenantId, companyId, sequence: i + 1, productId: l.productId, uomId: l.uomId, plannedQuantity: l.quantity, doneQuantity: l.quantity, lotId: l.lotId ?? null, lotNumberSnapshot: l.lotNumber ?? null, sourceLocationId: l.fromLocationId, packageId: l.packageId })) },
        },
        include: { lines: { orderBy: { sequence: 'asc' }, select: { id: true } } },
      });
      await tx.stockMovement.createMany({
        data: spread.map((l, i) => ({
          tenantId,
          companyId,
          operationId: op.id,
          operationLineId: op.lines[i]!.id,
          productId: l.productId,
          sourceLocationId: l.fromLocationId ?? source,
          packageId: l.packageId,
          destinationLocationId: destination,
          quantity: l.quantity,
          uomId: l.uomId,
          baseQuantity: l.base,
          lotId: l.lotId ?? null,
          lotNumberSnapshot: l.lotNumber ?? null,
          effectiveAt: now,
          createdById: actor.userId,
          ...(l.unitCost ? { unitCost: l.unitCost, totalValue: l.totalValue ?? ZERO } : {}),
        })),
      });
      return op;
    };

    // Components leave stock for the Production location; the valuation prices them
    const consumeOp = await post(from.id, virtual.PRODUCTION, from.warehouseId, `Konsumsi bahan ${req.reference}`, consume.map((l) => ({ ...l, lotNumber: l.lotId ? (lotNumberOf.get(l.lotId) ?? null) : null })));
    await this.valuation.recordOperationValuation(tx, actor, consumeOp.id);
    const movements = await tx.stockMovement.findMany({ where: { operationId: consumeOp.id }, orderBy: { operationLine: { sequence: 'asc' } }, select: { productId: true, unitCost: true, totalValue: true } });
    const components = movements.map((m) => ({ productId: m.productId, totalValue: new Prisma.Decimal(m.totalValue), unitCost: new Prisma.Decimal(m.unitCost) }));
    const materialCost = components.reduce((a, c) => a.add(c.totalValue), ZERO);

    const laborCost = req.laborCost.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const laborEntryId = laborCost.gt(0) ? await this.valuation.postProductionLabor(tx, actor, consumeOp.id, req.reference, laborCost) : null;

    const totalCost = materialCost.add(laborCost);
    const shares = byProductLines.map((x) => ({ x, total: totalCost.mul(x.costShare).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) }));
    const mainTotal = totalCost.sub(shares.reduce((a, sh) => a.add(sh.total), ZERO));
    const per = (total: Prisma.Decimal, base: Prisma.Decimal) => total.div(base).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
    const producedLots: ProductionStockResult['producedLots'] = [];

    const expand = async (item: ReturnType<typeof prepare> & { lots?: Array<{ lotNumber: string; quantity: Prisma.Decimal }> }, total: Prisma.Decimal): Promise<Line[]> => {
      const p = item.product;
      if (p.trackingMethod === 'NONE') return [{ ...item, unitCost: per(total, item.base), totalValue: total }];
      const parts = item.lots ?? [];
      if (parts.length === 0) throw new BadRequestException(`Give a lot or serial number to the produced "${p.name}"`);
      const sum = parts.reduce((a, l) => a.add(l.quantity), ZERO);
      if (!sum.eq(item.quantity)) throw new BadRequestException(`The lots of "${p.name}" add up to ${sum.toString()}, not ${item.quantity.toString()}`);
      if (p.trackingMethod === 'SERIAL' && parts.some((l) => !l.quantity.eq(1))) throw new BadRequestException(`Serial-numbered "${p.name}" is produced one unit per serial`);
      const out: Line[] = [];
      let left = total;
      for (const [i, part] of parts.entries()) {
        const lotNumber = part.lotNumber.trim();
        if (!lotNumber) throw new BadRequestException(`The lot number of "${p.name}" is empty`);
        const existing = await tx.lotSerial.findUnique({ where: { companyId_productId_lotNumber: { companyId, productId: p.id, lotNumber } } });
        let lot = existing;
        if (p.trackingMethod === 'SERIAL' && existing) throw new BadRequestException(`Serial "${lotNumber}" of "${p.name}" already exists`);
        if (!lot) {
          const expiration = p.useExpirationDate && p.expirationTimeDays ? new Date(now.getTime() + p.expirationTimeDays * 86400000) : null;
          lot = await tx.lotSerial.create({
            data: { tenantId, companyId, productId: p.id, lotNumber, expirationDate: expiration, ...lotDatesFor(p, expiration) },
          });
        }
        const base = toBaseQuantity(part.quantity, item.uom.conversionFactor, p.baseUom.conversionFactor);
        const lineTotal = i === parts.length - 1 ? left : total.mul(base).div(item.base).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        left = left.sub(lineTotal);
        out.push({ ...item, quantity: part.quantity, base, lotId: lot.id, lotNumber, unitCost: per(lineTotal, base), totalValue: lineTotal });
        producedLots.push({ productId: p.id, lotId: lot.id, lotNumber, quantity: part.quantity });
      }
      return out;
    };

    const mainLines = await expand({ ...produce, lots: req.produce.lots }, mainTotal);
    const byLines: Line[][] = [];
    for (const { x, total } of shares) byLines.push(await expand(x, total));
    const produceOp = await post(virtual.PRODUCTION, to.id, to.warehouseId, `Hasil produksi ${req.reference}`, [...mainLines, ...byLines.flat()]);
    await this.valuation.recordOperationValuation(tx, actor, produceOp.id);
    if (pushRules) await this.pushOnwards(tx, actor, pushRules, produceOp);
    return {
      consumeOperationId: consumeOp.id,
      produceOperationId: produceOp.id,
      laborEntryId,
      materialCost,
      totalCost: mainTotal,
      unitCost: per(mainTotal, produce.base),
      components,
      byProducts: shares.map(({ x, total }) => ({ productId: x.productId, totalValue: total, unitCost: per(total, x.base) })),
      producedLots,
    };
  }

  /** The rules that send goods on from where this document leaves them. None for a return, and for a document that has a next step */
  private async pushesOf(tx: Prisma.TransactionClient, actor: InventoryActor, op: { id: string; type: StockOperationType; returnOfId: string | null; warehouseId: string | null; lines: Array<{ productId: string; purchaseOrderLineId: string | null }> }): Promise<PushRules> {
    if ((op.type !== 'RECEIPT' && op.type !== 'INTERNAL_TRANSFER') || op.returnOfId) return null;
    const rule = await this.routes.pushes(tx, actor, op.warehouseId, op.lines.map((l) => l.productId));
    if (!rule || (await tx.stockOperation.count({ where: { chainedPredecessorId: op.id, companyId: actor.companyId, status: { not: 'CANCELLED' } } })) > 0) return null;
    // What was bought for a sale stays where that sale expects it
    const forSale = new Set((await tx.purchaseOrderLine.findMany({ where: { id: { in: op.lines.flatMap((l) => l.purchaseOrderLineId ?? []) }, salesOrderLineId: { not: null } }, select: { id: true } })).map((l) => l.id));
    return (line, at) => (line.salesOrderLineId || forSale.has(line.purchaseOrderLineId ?? '') ? null : rule(line.productId, at));
  }

  /** Where goods end up that arrive at `at`, after the rules that change the destination without a document (Odoo "Automatic No Step Added") */
  private pushedOn(push: PushRules, line: Parameters<NonNullable<PushRules>>[0], at: string): string {
    const seen = new Set([at]);
    for (let rule = push?.(line, at); rule?.isAutomatic && !seen.has(rule.to); rule = push?.(line, at)) {
      at = rule.to;
      seen.add(at);
    }
    return at;
  }

  /** Push rules (Odoo): what a document brought somewhere is sent on by a transfer of its own, one per rule */
  private async pushOnwards(tx: Prisma.TransactionClient, actor: InventoryActor, push: NonNullable<PushRules>, op: { id: string; documentNumber: string; ownerId: string | null }): Promise<void> {
    const { tenantId, companyId } = actor;
    const moved = await tx.stockMovement.findMany({
      where: { operationId: op.id },
      orderBy: { operationLine: { sequence: 'asc' } },
      select: { productId: true, uomId: true, quantity: true, lotId: true, lotNumberSnapshot: true, resultPackageId: true, destinationLocationId: true, operationLine: { select: { salesOrderLineId: true, purchaseOrderLineId: true } } },
    });
    const groups = new Map<string, { rule: RouteRule; lines: LineCreate[] }>();
    for (const m of moved) {
      const rule = push({ productId: m.productId, ...m.operationLine }, m.destinationLocationId);
      if (!rule || rule.isAutomatic) continue;
      const key = [rule.routeId, rule.from, rule.to, rule.operationTypeId, rule.leadDays].join('|');
      const group = groups.get(key) ?? { rule, lines: [] };
      group.lines.push({ tenantId, companyId, sequence: group.lines.length + 1, productId: m.productId, uomId: m.uomId, plannedQuantity: m.quantity, lotId: m.lotId, lotNumberSnapshot: m.lotNumberSnapshot, packageId: m.resultPackageId });
      groups.set(key, group);
    }
    for (const { rule, lines } of groups.values()) {
      const [from, type] = await Promise.all([
        tx.stockLocation.findUniqueOrThrow({ where: { id: rule.from! }, select: { warehouseId: true } }),
        rule.operationTypeId ? tx.operationTypeConfig.findFirst({ where: { id: rule.operationTypeId, companyId }, select: { id: true, sequencePrefix: true } }) : null,
      ]);
      const next = await tx.stockOperation.create({
        data: {
          tenantId,
          companyId,
          documentNumber: await this.repo.generateDocumentNumber(tx, tenantId, companyId, 'INTERNAL_TRANSFER', type?.sequencePrefix),
          type: 'INTERNAL_TRANSFER',
          status: 'DRAFT',
          warehouseId: from.warehouseId,
          operationTypeId: type?.id ?? null,
          sourceLocationId: rule.from!,
          destinationLocationId: rule.to,
          ownerId: op.ownerId,
          origin: op.documentNumber,
          chainedPredecessorId: op.id,
          routeId: rule.routeId,
          scheduledDate: new Date(Date.now() + (rule.leadDays ?? 0) * 86_400_000),
          notes: `Lanjutan dari ${op.documentNumber}`,
          createdById: actor.userId,
          lines: { create: lines },
        },
        select: { id: true, documentNumber: true, status: true, type: true },
      });
      await this.reserveNew(tx, actor, next);
    }
  }

  /** Lines of an immediate document: goods only, a unit of the product's own kind, and a lot for tracked products. */
  private async prepareLines(tx: Prisma.TransactionClient, actor: InventoryActor, raw: Array<{ productId: string; uomId: string; quantity: Prisma.Decimal; lotId?: string | null }>) {
    const { tenantId, companyId } = actor;
    const [products, uoms] = await Promise.all([
      tx.product.findMany({ where: { id: { in: raw.map((l) => l.productId) }, tenantId, companyId }, select: { id: true, name: true, productType: true, trackingMethod: true, baseUom: { select: { symbol: true, categoryId: true, conversionFactor: true } } } }),
      tx.uom.findMany({ where: { id: { in: raw.map((l) => l.uomId) }, tenantId }, select: { id: true, categoryId: true, conversionFactor: true } }),
    ]);
    return raw.map((l) => {
      const product = products.find((p) => p.id === l.productId);
      const uom = uoms.find((u) => u.id === l.uomId);
      if (!product || product.productType !== 'GOODS') throw new BadRequestException('Only goods products of this company can have their stock moved');
      if (!uom || uom.categoryId !== product.baseUom.categoryId) throw new BadRequestException(`The unit does not match the product "${product.name}"`);
      if (!l.quantity.gt(0)) throw new BadRequestException(`The quantity of "${product.name}" must be greater than 0`);
      const tracked = product.trackingMethod !== 'NONE';
      if (tracked && !l.lotId) throw new BadRequestException(`Choose the lot or serial of "${product.name}"`);
      if (!tracked && l.lotId) throw new BadRequestException(`"${product.name}" is not tracked by lot or serial`);
      if (product.trackingMethod === 'SERIAL' && !l.quantity.eq(1)) throw new BadRequestException(`Serial-numbered "${product.name}" moves one unit per serial`);
      return { ...l, product, base: toBaseQuantity(l.quantity, uom.conversionFactor, product.baseUom.conversionFactor) };
    });
  }

  /** Each lot must belong to the product and hold enough at the location (several lines can draw on one lot). */
  private async assertLotBalances(tx: Prisma.TransactionClient, actor: InventoryActor, locationId: string, lines: Array<{ productId: string; lotId?: string | null; base: Prisma.Decimal; product: { name: string } }>, ownHold?: { type: string; id: string }) {
    const { tenantId, companyId } = actor;
    const need = new Map<string, { base: Prisma.Decimal; name: string; productId: string }>();
    for (const l of lines) if (l.lotId) need.set(l.lotId, { base: (need.get(l.lotId)?.base ?? ZERO).add(l.base), name: l.product.name, productId: l.productId });
    if (need.size === 0) return new Map<string, string>();
    const lots = await tx.lotSerial.findMany({ where: { id: { in: Array.from(need.keys()) }, tenantId, companyId }, select: { id: true, lotNumber: true, productId: true } });
    for (const [lotId, n] of need) {
      const lot = lots.find((x) => x.id === lotId);
      if (!lot || lot.productId !== n.productId) throw new BadRequestException(`The lot does not belong to "${n.name}"`);
      const onHandOfLot = (await this.ledger.onHandOfLots(tx, companyId, locationId, [lotId])).get(lotId) ?? ZERO;
      const heldOnLot = (await this.ledger.heldOnLots(tx, companyId, locationId, [lotId], ownHold)).get(lotId) ?? ZERO;
      const reservedOnLot = (await this.ledger.reservedOnLots(tx, companyId, locationId, [lotId])).get(lotId) ?? ZERO;
      const balance = onHandOfLot.sub(heldOnLot).sub(reservedOnLot);
      if (balance.lt(n.base)) throw new BadRequestException(`Insufficient stock for lot "${lot.lotNumber}" of "${n.name}": available ${balance.toString()}, needed ${n.base.toString()}`);
    }
    return new Map(lots.map((l) => [l.id, l.lotNumber]));
  }

  private async postPlain(
    tx: Prisma.TransactionClient,
    actor: InventoryActor,
    d: { type: StockOperationType; source: string; destination: string; warehouseId: string | null; notes: string; lines: Array<{ productId: string; uomId: string; quantity: Prisma.Decimal; base: Prisma.Decimal; lotId?: string | null; lotNumber?: string | null }> },
  ) {
    const { tenantId, companyId } = actor;
    const now = new Date();
    const documentNumber = await this.repo.generateDocumentNumber(tx, tenantId, companyId, d.type);
    const spread = await this.spreadSource(tx, companyId, d.source, d.lines);
    const op = await tx.stockOperation.create({
      data: {
        tenantId,
        companyId,
        documentNumber,
        type: d.type,
        status: 'DONE',
        warehouseId: d.warehouseId,
        sourceLocationId: d.source,
        destinationLocationId: d.destination,
        notes: d.notes,
        scheduledDate: now,
        validatedAt: now,
        validatedById: actor.userId,
        createdById: actor.userId,
        lines: { create: spread.map((l, i) => ({ tenantId, companyId, sequence: i + 1, productId: l.productId, uomId: l.uomId, plannedQuantity: l.quantity, doneQuantity: l.quantity, lotId: l.lotId ?? null, lotNumberSnapshot: l.lotNumber ?? null, sourceLocationId: l.fromLocationId, packageId: l.packageId })) },
      },
      include: { lines: { orderBy: { sequence: 'asc' }, select: { id: true } } },
    });
    await tx.stockMovement.createMany({
      data: spread.map((l, i) => ({ tenantId, companyId, operationId: op.id, operationLineId: op.lines[i]!.id, productId: l.productId, sourceLocationId: l.fromLocationId ?? d.source, packageId: l.packageId, destinationLocationId: d.destination, quantity: l.quantity, uomId: l.uomId, baseQuantity: l.base, lotId: l.lotId ?? null, lotNumberSnapshot: l.lotNumber ?? null, effectiveAt: now, createdById: actor.userId })),
    });
    return { id: op.id, documentNumber, lineIds: op.lines.map((l) => l.id) };
  }

  /**
   * An internal transfer posted at once (sending components to a subcontractor). Both locations are owned, so the stock
   * only changes place and nothing is valued. The goods must be available: held or reserved stock does not count.
   */
  async postTransfer(
    tx: Prisma.TransactionClient,
    actor: InventoryActor,
    req: { fromLocationId: string; toLocationId: string; notes: string; lines: Array<{ productId: string; uomId: string; quantity: Prisma.Decimal; lotId?: string | null }> },
  ): Promise<{ operationId: string; documentNumber: string }> {
    const { tenantId, companyId } = actor;
    if (req.lines.length === 0) throw new BadRequestException('The transfer has no lines');
    if (req.fromLocationId === req.toLocationId) throw new BadRequestException('The source and destination are the same location');
    const [from, to] = await Promise.all([
      tx.stockLocation.findFirst({ where: { id: req.fromLocationId, tenantId, companyId, isActive: true, type: 'INTERNAL' }, select: { id: true, warehouseId: true } }),
      tx.stockLocation.findFirst({ where: { id: req.toLocationId, tenantId, companyId, isActive: true, type: 'INTERNAL' }, select: { id: true, warehouseId: true } }),
    ]);
    if (!from || !to) throw new BadRequestException('Both locations must be active internal locations of this company');
    const lines = await this.prepareLines(tx, actor, req.lines);
    await this.ledger.lockProducts(tx, companyId, lines.map((l) => l.productId));
    const required = new Map<string, Prisma.Decimal>();
    for (const l of lines) required.set(l.productId, (required.get(l.productId) ?? ZERO).add(l.base));
    await this.assertAvailable(tx, companyId, from.id, undefined, required, lines.map((l) => ({ productId: l.productId, product: l.product })));
    const lotNumbers = await this.assertLotBalances(tx, actor, from.id, lines);
    const op = await this.postPlain(tx, actor, { type: 'INTERNAL_TRANSFER', source: from.id, destination: to.id, warehouseId: from.warehouseId ?? to.warehouseId, notes: req.notes, lines: lines.map((l) => ({ ...l, lotNumber: l.lotId ? (lotNumbers.get(l.lotId) ?? null) : null })) });
    return { operationId: op.id, documentNumber: op.documentNumber };
  }

  /**
   * The components of a subcontracted receipt leave the Subcontracting location for Production (valued at cost,
   * Dr WIP / Cr Inventory). The finished goods are not moved: they arrive with the vendor's receipt.
   */
  async postSubcontractConsumption(
    tx: Prisma.TransactionClient,
    actor: InventoryActor,
    req: { locationId: string; reference: string; lines: Array<{ productId: string; uomId: string; quantity: Prisma.Decimal; lotId?: string | null }> },
  ): Promise<{ operationId: string; documentNumber: string; materialCost: Prisma.Decimal; components: Array<{ productId: string; totalValue: Prisma.Decimal }> }> {
    const { tenantId, companyId } = actor;
    const from = await tx.stockLocation.findFirst({ where: { id: req.locationId, tenantId, companyId, isActive: true, type: 'INTERNAL' }, select: { id: true, warehouseId: true, code: true } });
    if (!from) throw new BadRequestException('The subcontracting location was not found');
    const virtual = await this.warehouses.ensureVirtualLocations(tx, tenantId, companyId);
    const lines = await this.prepareLines(tx, actor, req.lines);
    await this.ledger.lockProducts(tx, companyId, lines.map((l) => l.productId));
    const required = new Map<string, Prisma.Decimal>();
    for (const l of lines) required.set(l.productId, (required.get(l.productId) ?? ZERO).add(l.base));
    await this.assertAvailable(tx, companyId, from.id, undefined, required, lines.map((l) => ({ productId: l.productId, product: l.product })));
    const lotNumbers = await this.assertLotBalances(tx, actor, from.id, lines);
    const op = await this.postPlain(tx, actor, { type: 'PRODUCTION', source: from.id, destination: virtual.PRODUCTION, warehouseId: from.warehouseId, notes: `Konsumsi bahan subkontrak ${req.reference}`, lines: lines.map((l) => ({ ...l, lotNumber: l.lotId ? (lotNumbers.get(l.lotId) ?? null) : null })) });
    await this.valuation.recordOperationValuation(tx, actor, op.id);
    const movements = await tx.stockMovement.findMany({ where: { operationId: op.id }, orderBy: { operationLine: { sequence: 'asc' } }, select: { productId: true, totalValue: true } });
    const components = movements.map((m) => ({ productId: m.productId, totalValue: new Prisma.Decimal(m.totalValue) }));
    return { operationId: op.id, documentNumber: op.documentNumber, materialCost: components.reduce((a, c) => a.add(c.totalValue), ZERO), components };
  }

  async cancel(actor: InventoryActor, id: string, dto: CancelStockOperationDto): Promise<StockOperationDetailDto> {
    const documentNumber = await this.prisma.$transaction(async (tx) => {
      const op = await this.lockAndLoad(tx, actor, id, dto.version);
      if (op.status !== 'DRAFT' && op.status !== 'READY') {
        throw new BadRequestException(`An operation with status ${op.status} cannot be cancelled`);
      }
      await this.assertNoCourier(tx, op.id);
      const allocated = await this.cancelLocked(tx, op.id, actor.companyId, dto.version, dto.reason.trim());
      return { allocated, documentNumber: op.documentNumber, locationId: op.sourceLocationId, productIds: Array.from(new Set(op.lines.map((l) => l.productId))) };
    }, TX_OPTIONS);

    await this.log(actor, 'inventory.operation.cancelled', id, { documentNumber: documentNumber.documentNumber, reason: dto.reason.trim() });
    await this.autoBatch.settle(id);
    await this.reserveAllocated(actor, documentNumber.allocated);
    await this.assignWaiting(actor, [documentNumber.locationId], documentNumber.productIds);
    return this.getOperation(actor, id);
  }

  async remove(actor: InventoryActor, id: string): Promise<void> {
    const freed = await this.prisma.$transaction(async (tx) => {
      const found = await this.ledger.lockOperation(tx, actor.tenantId, actor.companyId, id);
      if (!found) throw new NotFoundException('Stock operation not found');
      const op = await tx.stockOperation.findUniqueOrThrow({
        where: { id },
        select: {
          id: true,
          documentNumber: true,
          status: true,
          sourceLocationId: true,
          lines: { select: { productId: true } },
          _count: { select: { movements: true, backorders: true, returns: true, chainedSuccessors: true } },
        },
      });
      if (op.status !== 'DRAFT' && op.status !== 'CANCELLED') {
        throw new BadRequestException(`Only DRAFT or CANCELLED stock operations can be deleted (current status: ${op.status})`);
      }
      if (op._count.movements > 0) {
        throw new BadRequestException('An operation with posted stock movements cannot be deleted');
      }
      await this.assertNoCourier(tx, id);
      if (op._count.backorders > 0 || op._count.returns > 0 || op._count.chainedSuccessors > 0) {
        throw new BadRequestException('Cannot delete an operation referenced by linked backorders, returns, or chained steps');
      }
      await this.releaseReservations(tx, op.id, 'RELEASED');
      await tx.stockReservation.deleteMany({ where: { operationLine: { operationId: op.id } } });
      await tx.stockOperationLine.deleteMany({ where: { operationId: op.id } });
      await tx.stockOperation.delete({ where: { id: op.id } });
      const allocated = await this.allocations.drop(tx, actor.companyId, op.id);
      return { allocated, documentNumber: op.documentNumber, locationId: op.sourceLocationId, productIds: Array.from(new Set(op.lines.map((l) => l.productId))) };
    }, TX_OPTIONS);

    await this.log(actor, 'inventory.operation.deleted', id, { documentNumber: freed.documentNumber });
    await this.reserveAllocated(actor, freed.allocated);
    if (freed.productIds.length > 0) {
      await this.assignWaiting(actor, [freed.locationId], freed.productIds);
    }
  }

  /**
   * Idempotently ensure an open receipt/delivery exists for the outstanding quantities of a confirmed order.
   * Serialized per order with a row lock, so retries and concurrent calls never create duplicates.
   * `only` (an order edit): base quantities per demand (order line, or component of a kit) for which a new chain of documents is created, whatever is open
   * already, instead of everything that is outstanding.
   */
  async ensureOperationForOrder(actor: InventoryActor, kind: OrderKind, orderId: string, only?: Map<string, Prisma.Decimal>): Promise<{ operation: LinkedOperationRef | null; created: boolean }> {
    const { tenantId, companyId } = actor;
    const purchase = kind === 'purchase'
      ? await this.prisma.purchaseOrder.findFirst({ where: { id: orderId, tenantId, companyId }, select: { warehouseId: true, salesOrderId: true, dropshipContactId: true } })
      : null;
    // The vendor ships to the customer himself: one document receives the purchase and delivers the sale it was bought for, if any
    const dropship = Boolean(purchase?.dropshipContactId);
    const type: StockOperationType = kind === 'sales' ? 'DELIVERY' : dropship ? 'DROPSHIP' : 'RECEIPT';
    // A sales order delivers from the warehouse chosen on the order (an order for JKT01 used to ship from the oldest warehouse)
    // A purchase order receives into the warehouse chosen on it (Odoo "Deliver To"); without one, the default receiving warehouse
    const orderWarehouseId = kind === 'sales'
      ? ((await this.prisma.salesOrder.findFirst({ where: { id: orderId, tenantId, companyId }, select: { warehouseId: true } }))?.warehouseId ?? null)
      : (purchase?.warehouseId ?? null);
    const locations = await this.warehouses.resolveOperationLocations(this.prisma, tenantId, companyId, type, { warehouseId: orderWarehouseId });

    const result = await this.prisma.$transaction(async (tx) => {
      const locked = kind === 'sales'
        ? await this.ledger.lockSalesOrder(tx, tenantId, companyId, orderId)
        : await this.ledger.lockPurchaseOrder(tx, tenantId, companyId, orderId);
      if (!locked) throw new NotFoundException(kind === 'sales' ? 'Sales order not found' : 'Purchase order not found');
      if (locked.status !== 'CONFIRMED') {
        throw new BadRequestException('Stock documents can only be created for CONFIRMED orders');
      }

      const link = kind === 'sales' ? { salesOrderId: orderId } : { purchaseOrderId: orderId, ...(dropship ? { salesOrderId: purchase!.salesOrderId } : {}) };
      const open = await tx.stockOperation.findFirst({
        where: { companyId, ...orderDocuments(kind, orderId), status: { in: ['DRAFT', 'READY'] } },
        select: { id: true, documentNumber: true, status: true, type: true },
        orderBy: { createdAt: 'asc' },
      });
      if (open && !only) return { operation: open, created: false };

      const lineInclude = {
        product: { select: { productType: true, customerLeadDays: true, baseUom: { select: { conversionFactor: true } } } },
        uom: { select: { conversionFactor: true } },
      } as const;
      let partnerId: string;
      let documentRef: string;
      let scheduledDate: Date;
      let orderLines: Array<{ id: string; productId: string | null; uomId: string | null; quantity: Prisma.Decimal; product: { productType: string; customerLeadDays: number; baseUom: { conversionFactor: Prisma.Decimal } } | null; uom: { conversionFactor: Prisma.Decimal } | null; salesOrderLineId?: string | null }>;
      let salesWarehouse: any = null;
      let shipping: OrderShipping | undefined;
      if (kind === 'sales') {
        const order = await tx.salesOrder.findUniqueOrThrow({
          where: { id: orderId },
          select: { customerId: true, documentNumber: true, warehouseId: true, deliveryDate: true, carrierId: true, courierService: true, courierServiceName: true },
        });
        const { carrierId, courierService, courierServiceName } = order;
        shipping = { carrierId, courierService, courierServiceName };
        partnerId = order.customerId;
        documentRef = order.documentNumber;
        orderLines = await tx.salesOrderLine.findMany({ where: { salesOrderId: orderId, lineType: 'PRODUCT', isOptional: false, isDropship: false }, include: lineInclude, orderBy: { sequence: 'asc' } });
        // Odoo: the date promised on the order, otherwise today plus the longest customer lead time of its goods
        const leadDays = Math.max(0, ...orderLines.map((l) => (l.product?.productType === 'GOODS' ? l.product.customerLeadDays : 0)));
        scheduledDate = order.deliveryDate ?? new Date(Date.now() + leadDays * 86_400_000);

        if (order.warehouseId) {
          salesWarehouse = await tx.warehouse.findUnique({
            where: { id: order.warehouseId },
            include: {
              stockLocation: true,
              outputLocation: true,
              packingLocation: true,
            },
          });
        }
      } else {
        const order = await tx.purchaseOrder.findUniqueOrThrow({
          where: { id: orderId },
          select: { vendorId: true, documentNumber: true, expectedArrivalDate: true },
        });
        partnerId = order.vendorId;
        documentRef = order.documentNumber;
        scheduledDate = order.expectedArrivalDate ?? new Date();
        orderLines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: orderId }, include: lineInclude, orderBy: { sequence: 'asc' } });
      }

      // Services and free-text lines never move stock
      const goods = orderLines.filter((l): l is typeof l & { productId: string; uom: { conversionFactor: Prisma.Decimal } } => Boolean(l.productId && l.uom && l.product?.productType === 'GOODS'));
      await this.kits.freeze(tx, { tenantId, companyId }, kind, goods, !only);
      // The document of a dropship moves the sold line too, which counts its kits by the same components
      const sold = dropship ? goods.flatMap((l) => (l.salesOrderLineId ? [{ id: l.salesOrderLineId, productId: l.productId }] : [])) : [];
      if (sold.length > 0) await this.kits.freeze(tx, { tenantId, companyId }, 'sales', sold, !only);
      const demands = await this.kits.demands(tx, kind, goods);
      const posted = await this.ledger.postedForOrderLines(tx, kind === 'sales' ? 'salesOrderLineId' : 'purchaseOrderLineId', goods.map((l) => l.id));

      const lineOf = new Map<string, LineCreate>();
      for (const d of demands) {
        const done = only ? ZERO : posted.get(d.key) ?? ZERO;
        const outstanding = only ? only.get(d.key) ?? ZERO : d.baseQuantity.sub(done);
        if (outstanding.lte(0)) continue;
        lineOf.set(d.key, {
          tenantId,
          companyId,
          productId: d.productId,
          uomId: d.uomId,
          plannedQuantity: done.isZero() && !only ? d.quantity : fromBaseQuantity(outstanding, d.uomFactor, d.baseFactor),
          ...(kind === 'sales' ? { salesOrderLineId: d.lineId } : { purchaseOrderLineId: d.lineId, ...(dropship ? { salesOrderLineId: goods.find((l) => l.id === d.lineId)!.salesOrderLineId } : {}) }),
        });
      }
      if (lineOf.size === 0) return { operation: null, created: false };

      // Goods that follow a route of their own get their own chain of documents; the rest takes the standard steps of the warehouse
      const moving = demands.filter((d) => lineOf.has(d.key));
      const chains = await this.chainsFor(tx, actor, kind, orderId, moving, Boolean(only));
      const order = { partnerId, link, scheduledDate, documentRef, shipping };
      let routed: LinkedOperationRef | null = null;
      for (const chain of new Map(Array.from(chains.values()).map((c) => [c.key, c])).values()) {
        const own = moving.filter((d) => chains.get(d.key)?.key === chain.key);
        const head = await this.createChain(tx, actor, order, locations.warehouseId, chain, own.map((d) => lineOf.get(d.key)!));
        own.forEach((d) => lineOf.delete(d.key));
        routed ??= head;
      }
      const lines = Array.from(lineOf.values()).map((l, i) => ({ ...l, sequence: i + 1 }));
      if (lines.length === 0) return { operation: routed, created: true };

      // Multi-step routes (Odoo warehouse routes): the warehouse decides how many documents the order creates and in which order.
      //   delivery  ship_only | pick_ship | pick_pack_ship     stock -> (packing) -> output -> customer
      //   reception one_step | two_steps | three_steps         supplier -> input -> (quality) -> stock
      // Each step waits (DRAFT) for the one before it; the first is ready when its stock can be reserved.
      // (a purchase order has no warehouse of its own: its receipt goes to the stock location of a warehouse, which tells the route)
      const routeWarehouse = kind === 'sales'
        ? salesWarehouse
        : await tx.warehouse.findFirst({ where: { companyId, isActive: true, stockLocationId: locations.destinationLocationId } });
      const route = routeWarehouse ? routeSteps(kind, routeWarehouse, locations) : null;
      if (route && route.length > 1) return { operation: await this.createChain(tx, actor, order, routeWarehouse!.id, { key: null, steps: route }, lines), created: true };
      // Default 1-step operation creation
      const documentNumber = await this.repo.generateDocumentNumber(tx, tenantId, companyId, type);
      const op = await tx.stockOperation.create({
        data: {
          tenantId,
          companyId,
          documentNumber,
          type,
          ...locations,
          partnerId,
          ...link,
          ...shipping,
          scheduledDate,
          notes: `Dibuat otomatis dari ${documentRef}`,
          createdById: actor.userId,
          lines: { create: lines },
        },
        select: { id: true, documentNumber: true, status: true, type: true },
      });
      await this.reserveNew(tx, actor, op);
      return { operation: op, created: true };
    }, TX_OPTIONS);

    if (result.created && result.operation) {
      await this.log(actor, 'inventory.operation.generated', result.operation.id, {
        documentNumber: result.operation.documentNumber,
        source: kind === 'sales' ? 'SalesOrder' : 'PurchaseOrder',
        orderId,
      });
      await this.autoBatch.run(tenantId, companyId);
    }
    return result;
  }

  /** Another delivery method on the order is one for the deliveries that did not leave yet */
  async followShipping(actor: InventoryActor, salesOrderId: string): Promise<void> {
    const order = await this.prisma.salesOrder.findFirst({ where: { id: salesOrderId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { carrierId: true, courierService: true, courierServiceName: true } });
    if (!order) return;
    await this.prisma.stockOperation.updateMany({ where: { salesOrderId, companyId: actor.companyId, type: 'DELIVERY', returnOfId: null, status: { in: ['DRAFT', 'READY'] } }, data: { ...order, version: { increment: 1 } } });
  }

  /**
   * Odoo reservation method of the type: "at confirmation" reserves now, "manually" waits for Check availability, "by date" for the
   * scheduler. Short of stock the document waits (as a draft) and reserves again when stock arrives.
   */
  private async reserveNew(tx: Prisma.TransactionClient, { tenantId, companyId }: InventoryActor, op: LinkedOperationRef): Promise<void> {
    if (!OUTGOING_TYPES.includes(op.type) || !(await this.reservesAutomatically(tx, op.id))) return;
    const ready = await this.reserveFor(tx, tenantId, companyId, op.id);
    await tx.stockOperation.update({ where: { id: op.id }, data: { ...(ready ? { status: 'READY' } : { reservationRequestedAt: new Date() }), version: { increment: 1 } } });
    if (ready) op.status = 'READY';
  }

  /** One document per step, each waiting (as a draft) for the one before it; the first reserves its stock now. Returns the first. */
  private async createChain(
    tx: Prisma.TransactionClient,
    actor: InventoryActor,
    order: { partnerId: string; link: { salesOrderId?: string | null; purchaseOrderId?: string }; scheduledDate: Date; documentRef: string; shipping?: OrderShipping },
    warehouseId: string | null,
    chain: { key: string | null; steps: RouteStep[] },
    lines: LineCreate[],
  ): Promise<LinkedOperationRef> {
    const { tenantId, companyId } = actor;
    const { steps } = chain;
    // A route can pass through another warehouse: its documents belong to the people there
    const places = chain.key ? await tx.stockLocation.findMany({ where: { id: { in: steps.flatMap((s) => [s.from, s.to]) } }, select: { id: true, warehouseId: true } }) : [];
    const ownerOf = (s: RouteStep) => places.find((p) => p.id === s.from)?.warehouseId ?? places.find((p) => p.id === s.to)?.warehouseId ?? warehouseId;
    let first: LinkedOperationRef | null = null;
    let previous: string | null = null;
    for (const [i, step] of steps.entries()) {
      const type = step.operationTypeId ? await tx.operationTypeConfig.findFirst({ where: { id: step.operationTypeId, companyId }, select: { id: true, sequencePrefix: true } }) : null;
      const daysBefore = steps.slice(i).reduce((sum, s) => sum + (s.leadDays ?? 0), 0);
      const op: LinkedOperationRef = await tx.stockOperation.create({
        data: {
          tenantId,
          companyId,
          documentNumber: await this.repo.generateDocumentNumber(tx, tenantId, companyId, step.type, type?.sequencePrefix),
          type: step.type,
          status: 'DRAFT',
          warehouseId: ownerOf(step),
          operationTypeId: type?.id ?? null,
          sourceLocationId: step.from,
          destinationLocationId: step.to,
          partnerId: order.partnerId,
          ...order.link,
          // The steps inside the warehouse need no courier
          ...(step.type === 'DELIVERY' ? order.shipping : {}),
          stepNumber: i + 1,
          totalSteps: steps.length,
          routeId: step.routeId ?? null,
          routeKey: chain.key,
          chainedPredecessorId: previous,
          scheduledDate: new Date(order.scheduledDate.getTime() - daysBefore * 86_400_000),
          notes: `${step.label} untuk ${order.documentRef}`,
          createdById: actor.userId,
          lines: { create: lines.map((l, n) => ({ ...l, sequence: n + 1 })) },
        },
        select: { id: true, documentNumber: true, status: true, type: true },
      });
      previous = op.id;
      first ??= op;
    }
    await this.reserveNew(tx, actor, first!);
    return first!;
  }

  /**
   * The demands of an order that do not take the standard steps of the warehouse, by demand key. An order that is edited (`running`)
   * keeps the steps its goods already have, whatever the routes say today.
   */
  private async chainsFor(
    tx: Prisma.TransactionClient,
    actor: InventoryActor,
    kind: OrderKind,
    orderId: string,
    demands: StockDemand[],
    running: boolean,
  ): Promise<Map<string, { key: string; steps: RouteStep[] }>> {
    const chains = new Map<string, { key: string; steps: RouteStep[] }>();
    const settled = new Set<string>();
    if (running) {
      const col = kind === 'sales' ? ('salesOrderLineId' as const) : ('purchaseOrderLineId' as const);
      const ops = await tx.stockOperation.findMany({
        where: { companyId: actor.companyId, ...orderDocuments(kind, orderId), returnOfId: null, status: { not: 'CANCELLED' } },
        orderBy: { createdAt: 'asc' },
        select: { type: true, sourceLocationId: true, destinationLocationId: true, operationTypeId: true, routeId: true, routeKey: true, stepNumber: true, lines: { select: { salesOrderLineId: true, purchaseOrderLineId: true, productId: true } } },
      });
      for (const d of demands) {
        const own = ops.filter((o) => o.lines.some((l) => l[col] === d.lineId && l.productId === d.productId));
        if (own.length === 0) continue;
        settled.add(d.key);
        const key = own[own.length - 1]!.routeKey;
        if (!key) continue;
        const steps = new Map(own.filter((o) => o.routeKey === key).map((o) => [o.stepNumber, { type: o.type, from: o.sourceLocationId, to: o.destinationLocationId, label: 'Rute', operationTypeId: o.operationTypeId, routeId: o.routeId }]));
        chains.set(d.key, { key, steps: Array.from(steps.entries()).sort(([x], [y]) => x - y).map(([, step]) => step) });
      }
    }
    const fresh = demands.filter((d) => !settled.has(d.key));
    if (fresh.length === 0) return chains;
    if (kind === 'sales') {
      for (const [demand, plan] of await this.supplies.chainsOf(tx, actor, orderId, fresh)) chains.set(demand, { key: plan.key!, steps: plan.steps });
      return chains;
    }
    if ((await tx.purchaseOrderLine.count({ where: { id: { in: fresh.map((d) => d.lineId) }, salesOrderLineId: { not: null } } })) === 0) return chains;
    const { warehouseId } = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: orderId }, select: { warehouseId: true } });
    const locations = await this.warehouses.resolveOperationLocations(tx, actor.tenantId, actor.companyId, 'RECEIPT', { warehouseId });
    for (const [lineId, to] of await this.supplies.receivedAt(tx, fresh.map((d) => d.lineId), locations.destinationLocationId, actor.companyId)) {
      const steps: RouteStep[] = [{ type: 'RECEIPT', from: locations.sourceLocationId, to, label: 'Penerimaan' }];
      for (const d of fresh.filter((x) => x.lineId === lineId)) chains.set(d.key, { key: stepsKey(steps), steps });
    }
    return chains;
  }

  /**
   * The lines of a confirmed order were edited: its open stock documents follow (Odoo: the stock moves of a confirmed order are
   * changed with it). Every step of the route has to move the whole ordered quantity, so what a step still asks for is the ordered
   * quantity minus what that step already moved (for the delivery or receipt step, net of returns, as the order sees it). The open
   * documents of a step are brought to that quantity: a smaller one shrinks their lines (a line that reaches zero goes, a document
   * without lines is cancelled), a larger one grows the last of them, a new line of the order is added. A step that already moved
   * what was ordered is left alone, so an edit never strands goods in an intermediate location. Goods with a route of their own have a
   * chain of documents of their own, and the steps are counted per chain. When the first step has nothing open
   * but still has something to move (the order was delivered in full, then increased), a new chain of documents is created for it.
   * `lineIds` limits the work to the lines whose quantity or product changed: a price edit never creates or changes a document.
   */
  async syncOpenOperationsWithOrder(actor: InventoryActor, kind: OrderKind, orderId: string, lineIds?: string[], allowNew = true): Promise<void> {
    const { tenantId, companyId } = actor;
    const link = orderDocuments(kind, orderId);
    const col = kind === 'sales' ? ('salesOrderLineId' as const) : ('purchaseOrderLineId' as const);
    const only = lineIds ? new Set(lineIds) : null;
    const allocated: AllocationOutcome[] = [];
    // A line removed from the order left the open documents (Inventory's hook): a document without lines has nothing to move
    if (allowNew) {
      await this.prisma.$transaction(async (tx) => {
        const empty = await tx.stockOperation.findMany({ where: { companyId, ...link, status: { in: ['DRAFT', 'READY'] }, returnOfId: null, lines: { none: {} } }, select: { id: true, version: true } });
        for (const op of empty) allocated.push(...(await this.cancelLocked(tx, op.id, companyId, op.version, 'The order no longer needs it')));
      }, TX_OPTIONS);
      await this.reserveAllocated(actor, allocated.splice(0));
    }
    if (only && only.size === 0) return;
    const freed: Array<{ locationId: string; productIds: string[] }> = [];
    const newChain = new Map<string, Prisma.Decimal>();

    await this.prisma.$transaction(async (tx) => {
      // The open documents of the order first (in id order), then the order: the same order as validating a delivery or receipt (the
      // document, then the order), so the two cannot wait for each other. The documents are read again below once locked: one that was
      // validated or cancelled meanwhile is no longer open and is left alone instead of being rewritten from an older read.
      const openIds = await tx.stockOperation.findMany({ where: { companyId, ...link, status: { in: ['DRAFT', 'READY'] }, returnOfId: null }, select: { id: true }, orderBy: { id: 'asc' } });
      for (const o of openIds) await this.ledger.lockOperation(tx, tenantId, companyId, o.id);
      const locked = kind === 'sales'
        ? await this.ledger.lockSalesOrder(tx, tenantId, companyId, orderId)
        : await this.ledger.lockPurchaseOrder(tx, tenantId, companyId, orderId);
      if (!locked || locked.status !== 'CONFIRMED') return;

      const lineInclude = {
        product: { select: { productType: true, baseUom: { select: { conversionFactor: true } } } },
        uom: { select: { conversionFactor: true } },
      } as const;
      const orderLines = kind === 'sales'
        ? await tx.salesOrderLine.findMany({ where: { salesOrderId: orderId, lineType: 'PRODUCT', isOptional: false, isDropship: false }, include: lineInclude, orderBy: { sequence: 'asc' } })
        : await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: orderId }, include: lineInclude, orderBy: { sequence: 'asc' } });
      const goods = orderLines.filter((l) => Boolean(l.productId && l.uom && l.product?.productType === 'GOODS') && (!only || only.has(l.id)));
      if (goods.length === 0) return;
      await this.kits.freeze(tx, { tenantId, companyId }, kind, goods, false);
      const demands = await this.kits.demands(tx, kind, goods);
      const byLine = new Set(goods.map((g) => g.id));
      // (a line that was scanned piece by piece is counted in the base unit, whatever the order is in)
      const demandOf = (l: { productId: string; uomId: string; product: { baseUomId: string }; salesOrderLineId: string | null; purchaseOrderLineId: string | null }) =>
        demands.find((d) => d.lineId === l[col] && d.productId === l.productId && (d.uomId === l.uomId || l.uomId === l.product.baseUomId));

      // What each step already moved, per order line: raw movements of the step; the delivery or receipt step is read net of returns
      const posted = await this.ledger.postedForOrderLines(tx, col, goods.map((l) => l.id));
      const rawCol = Prisma.raw(`l."${col}"`);
      const key = this.ledger.orderLineKey(col);
      const moved = await tx.$queryRaw<Array<{ lineId: string; chain: string; step: number; type: string; qty: Prisma.Decimal }>>`
        SELECT ${key} AS "lineId", COALESCE(o."routeKey", '') AS chain, COALESCE(o."stepNumber", 1) AS step, o.type::text AS type, SUM(m."baseQuantity") AS qty
        FROM mod_inventory_movements m
        JOIN mod_inventory_operation_lines l ON l.id = m."operationLineId"
        JOIN mod_inventory_operations o ON o.id = m."operationId"
        WHERE ${rawCol} IN (${Prisma.join(goods.map((g) => g.id))}) AND o."returnOfId" IS NULL
        GROUP BY 1, 2, 3, 4`;
      const flows = (type: string) => type === 'DROPSHIP' || type === (kind === 'sales' ? 'DELIVERY' : 'RECEIPT');
      const flowStep = new Set<string>();
      const movedAt = new Map<string, Prisma.Decimal>();
      for (const r of moved) {
        if (flows(r.type)) flowStep.add(`${r.chain}|${Number(r.step)}`);
        movedAt.set(`${r.lineId}|${r.chain}|${Number(r.step)}`, new Prisma.Decimal(r.qty ?? 0));
      }

      const ops = await tx.stockOperation.findMany({
        where: { companyId, ...link, status: { in: ['DRAFT', 'READY'] }, returnOfId: null },
        include: { lines: { orderBy: { sequence: 'asc' }, include: { uom: { select: { conversionFactor: true } }, product: { select: { baseUomId: true, baseUom: { select: { conversionFactor: true } } } } } } },
        orderBy: { createdAt: 'asc' },
      });
      const routed = await this.chainsFor(tx, actor, kind, orderId, demands, true);
      const chainOf = (d: StockDemand) => routed.get(d.key)?.key ?? '';
      const stepOf = (op: { routeKey: string | null; stepNumber: number | null }) => `${op.routeKey ?? ''}|${op.stepNumber ?? 1}`;
      for (const op of ops) if (flows(op.type)) flowStep.add(stepOf(op));
      const steps = new Map(ops.map((o) => [stepOf(o), { at: stepOf(o), chain: o.routeKey ?? '', number: o.stepNumber ?? 1 }]));

      const doneAt = (demand: string, step: string): Prisma.Decimal =>
        flowStep.has(step) ? posted.get(demand) ?? ZERO : movedAt.get(`${demand}|${step}`) ?? ZERO;
      const targetAt = (d: StockDemand, step: string): Prisma.Decimal => {
        const left = d.baseQuantity.sub(doneAt(d.key, step));
        return left.gt(0) ? left : ZERO;
      };

      // The first step has to move what is left but nothing is open there: a new chain of documents is needed for it
      if (allowNew) {
        for (const d of demands) {
          const first = `${chainOf(d)}|1`;
          if (ops.some((o) => stepOf(o) === first)) continue;
          const t = targetAt(d, first);
          if (t.gt(0)) newChain.set(d.key, t);
        }
      }

      for (const step of Array.from(steps.values()).sort((x, y) => x.number - y.number)) {
        const stepOps = ops.filter((o) => stepOf(o) === step.at);
        const touched = new Set<string>();
        const nextSequence = new Map(stepOps.map((o) => [o.id, o.lines.reduce((m, l) => Math.max(m, l.sequence), 0)]));
        // A line whose product, unit or kit recipe was changed: its document line is replaced by one of the new product
        for (const op of stepOps) {
          for (const l of op.lines.filter((x) => byLine.has(x[col] ?? '') && !demandOf(x))) {
            await tx.stockOperationLine.delete({ where: { id: l.id } });
            op.lines.splice(op.lines.indexOf(l), 1);
            touched.add(op.id);
          }
        }
        for (const d of demands) {
          if (chainOf(d) !== step.chain || newChain.has(d.key)) continue; // the new chain takes it; the rest is settled by the second pass
          const baseOf = (l: (typeof stepOps)[number]['lines'][number]) => toBaseQuantity(l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor);
          const open = stepOps.reduce((sum, op) => op.lines.filter((l) => demandOf(l) === d).reduce((s2, l) => s2.add(baseOf(l)), sum), ZERO);
          const delta = targetAt(d, step.at).sub(open);
          if (delta.isZero()) continue;
          if (delta.gt(0)) {
            const op = stepOps[stepOps.length - 1]!;
            const lines = op.lines.filter((l) => demandOf(l) === d);
            const unpinned = [...lines].reverse().find((l) => !l.lotId);
            if (unpinned) {
              const plus = fromBaseQuantity(delta, unpinned.uom.conversionFactor, unpinned.product.baseUom.conversionFactor);
              await tx.stockOperationLine.update({ where: { id: unpinned.id }, data: { plannedQuantity: unpinned.plannedQuantity.add(plus) } });
            } else {
              const seq = (nextSequence.get(op.id) ?? 0) + 1;
              nextSequence.set(op.id, seq);
              await tx.stockOperationLine.create({
                data: { tenantId, companyId, operationId: op.id, sequence: seq, productId: d.productId, uomId: d.uomId, plannedQuantity: fromBaseQuantity(delta, d.uomFactor, d.baseFactor), ...(op.type === 'DROPSHIP' ? { salesOrderLineId: (goods.find((g) => g.id === d.lineId) as { salesOrderLineId?: string | null }).salesOrderLineId ?? null } : {}), [col]: d.lineId },
              });
            }
            touched.add(op.id);
          } else {
            let cut = delta.neg();
            for (const op of [...stepOps].reverse()) {
              for (const l of [...op.lines.filter((x) => demandOf(x) === d)].reverse()) {
                if (cut.lte(0)) break;
                const have = baseOf(l);
                if (have.lte(cut)) {
                  await tx.stockOperationLine.delete({ where: { id: l.id } });
                  cut = cut.sub(have);
                } else {
                  await tx.stockOperationLine.update({ where: { id: l.id }, data: { plannedQuantity: fromBaseQuantity(have.sub(cut), l.uom.conversionFactor, l.product.baseUom.conversionFactor) } });
                  cut = ZERO;
                }
                touched.add(op.id);
              }
            }
          }
        }

        for (const op of stepOps) {
          if (!touched.has(op.id)) continue;
          if ((await tx.stockOperationLine.count({ where: { operationId: op.id } })) === 0) {
            allocated.push(...(await this.cancelLocked(tx, op.id, companyId, op.version, 'The order no longer needs it')));
            continue;
          }
          const heldStock = OUTGOING_TYPES.includes(op.type) && (op.status === 'READY' || Boolean(op.reservationRequestedAt) || (await tx.stockReservation.count({ where: { operationLine: { operationId: op.id }, status: 'ACTIVE' } })) > 0);
          if (heldStock) {
            await this.releaseReservations(tx, op.id, 'RELEASED');
            const complete = await this.reserveFor(tx, tenantId, companyId, op.id);
            await tx.stockOperation.update({
              where: { id: op.id },
              data: complete ? { status: 'READY', reservationRequestedAt: null, version: { increment: 1 } } : { status: 'DRAFT', reservationRequestedAt: new Date(), version: { increment: 1 } },
            });
            freed.push({ locationId: op.sourceLocationId, productIds: Array.from(new Set(op.lines.map((l) => l.productId))) });
          } else {
            await tx.stockOperation.update({ where: { id: op.id }, data: { version: { increment: 1 } } });
          }
        }
      }
    }, TX_OPTIONS);

    await this.reserveAllocated(actor, allocated);
    if (newChain.size > 0) {
      try {
        await this.ensureOperationForOrder(actor, kind, orderId, newChain);
      } catch (err) {
        if (!(err instanceof HttpException)) throw err;
      }
      // The chain exists now: what the later steps still ask for is settled in a second pass
      await this.syncOpenOperationsWithOrder(actor, kind, orderId, lineIds, false);
      return;
    }
    for (const f of freed) await this.assignWaiting(actor, [f.locationId], f.productIds);
  }

  /** Cancel every open operation of an order whose source document was cancelled. Completed operations are kept. */
  async cancelOpenOperationsForOrder(actor: InventoryActor, kind: OrderKind, orderId: string): Promise<number> {
    const link = orderDocuments(kind, orderId);
    const open = await this.prisma.stockOperation.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, ...link, status: { in: ['DRAFT', 'READY'] } },
      select: { id: true },
    });
    let cancelled = 0;
    for (const { id } of open) {
      const done = await this.prisma.$transaction(async (tx) => {
        await this.ledger.lockOperation(tx, actor.tenantId, actor.companyId, id);
        const op = await tx.stockOperation.findUniqueOrThrow({
          where: { id },
          select: { status: true, version: true, documentNumber: true, sourceLocationId: true, lines: { select: { productId: true } } },
        });
        if (op.status !== 'DRAFT' && op.status !== 'READY') return null;
        const allocated = await this.cancelLocked(tx, id, actor.companyId, op.version, 'Source order cancelled');
        return { allocated, documentNumber: op.documentNumber, locationId: op.sourceLocationId, productIds: op.lines.map((l) => l.productId) };
      }, TX_OPTIONS);
      if (done) {
        cancelled++;
        await this.log(actor, 'inventory.operation.cancelled', id, { documentNumber: done.documentNumber, reason: 'source order cancelled' });
        await this.autoBatch.settle(id);
        await this.reserveAllocated(actor, done.allocated);
        await this.assignWaiting(actor, [done.locationId], done.productIds);
      }
    }
    return cancelled;
  }

  private async lockAndLoad(tx: Prisma.TransactionClient, actor: InventoryActor, id: string, version: number) {
    const found = await this.ledger.lockOperation(tx, actor.tenantId, actor.companyId, id);
    if (!found) throw new NotFoundException('Stock operation not found');
    const op = await tx.stockOperation.findUniqueOrThrow({
      where: { id },
      include: { lines: { include: postingLineInclude, orderBy: { sequence: 'asc' } } },
    });
    if (op.version !== version) throw new ConflictException(CONCURRENCY_MESSAGE);
    return op;
  }

  private async bumpStatus(
    tx: Prisma.TransactionClient,
    id: string,
    companyId: string,
    version: number,
    from: Array<'DRAFT' | 'READY'>,
    data: Prisma.StockOperationUncheckedUpdateManyInput,
  ): Promise<void> {
    const res = await tx.stockOperation.updateMany({
      where: { id, companyId, version, status: { in: from } },
      data: { ...data, version: { increment: 1 } },
    });
    if (res.count === 0) throw new ConflictException(CONCURRENCY_MESSAGE);
  }

  /** Returns the documents that waited for the goods of the cancelled ones: see reserveAllocated */
  private async cancelLocked(tx: Prisma.TransactionClient, id: string, companyId: string, version: number, reason: string): Promise<AllocationOutcome[]> {
    await this.releaseReservations(tx, id, 'RELEASED');
    await this.bumpStatus(tx, id, companyId, version, ['DRAFT', 'READY'], {
      status: 'CANCELLED',
      reservationRequestedAt: null,
      cancelledAt: new Date(),
      cancelReason: reason,
    });
    // The steps that wait for this one can never run: cancel them too (a cancelled pick used to leave its delivery as a draft for good)
    const next = await tx.stockOperation.findMany({
      where: { chainedPredecessorId: id, companyId, status: { in: ['DRAFT', 'READY'] } },
      select: { id: true, version: true },
    });
    const allocated = await this.allocations.drop(tx, companyId, id);
    for (const s of next) allocated.push(...(await this.cancelLocked(tx, s.id, companyId, s.version, 'The previous step was cancelled')));
    return allocated;
  }

  /**
   * A document that takes stock out of a location at once (a POS sale, a transfer, a component consumption) leaves from the
   * sub-locations that hold it, as Odoo's quants do: one row per location, the lines split to match, nothing for a flat location.
   */
  private async spreadSource<L extends { productId: string; lotId?: string | null; quantity: Prisma.Decimal; base: Prisma.Decimal }>(
    tx: Prisma.TransactionClient,
    companyId: string,
    source: string,
    lines: L[],
  ): Promise<Array<L & { fromLocationId: string | null; packageId: string | null; srcIndex: number }>> {
    const places = await this.ledger.subtreeIds(tx, companyId, source);
    if (places.length <= 1 && (await this.ledger.packaged(tx, companyId, { locationIds: places, productIds: lines.map((l) => l.productId) })).length === 0) {
      return lines.map((l, i) => ({ ...l, fromLocationId: null, packageId: null, srcIndex: i }));
    }
    const taken = new Map<string, Prisma.Decimal>();
    const rows: Array<L & { fromLocationId: string | null; packageId: string | null; srcIndex: number }> = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!;
      const pieces = await this.ledger.freePieces(tx, companyId, source, l.productId, l.lotId ?? null, l.base, undefined, taken);
      const got = pieces.reduce((sum, x) => sum.add(x.base), ZERO);
      if (l.base.gt(got)) pieces.push({ locationId: source, packageId: null, base: l.base.sub(got) });
      if (pieces.length === 1 && pieces[0]!.locationId === source) {
        rows.push({ ...l, fromLocationId: null, packageId: pieces[0]!.packageId, srcIndex: i });
        continue;
      }
      let allocated = ZERO;
      pieces.forEach((p, k) => {
        const quantity = k === pieces.length - 1 ? l.quantity.sub(allocated) : l.quantity.mul(p.base).div(l.base);
        allocated = allocated.add(quantity);
        rows.push({ ...l, quantity, base: p.base, fromLocationId: p.locationId === source ? null : p.locationId, packageId: p.packageId, srcIndex: i });
      });
    }
    return rows;
  }

  /** Whether the operation type reserves stock for this operation by itself right now (an incoming operation has nothing to reserve) */
  private async reservesAutomatically(tx: Prisma.TransactionClient, operationId: string): Promise<boolean> {
    const op = await tx.stockOperation.findUnique({ where: { id: operationId }, select: { companyId: true, type: true, warehouseId: true, operationTypeId: true, scheduledDate: true } });
    if (!op || !OUTGOING_TYPES.includes(op.type)) return true;
    const config = await this.repo.typeConfigOf(tx, op);
    return reservationDue(config, op.scheduledDate, new Date());
  }

  /**
   * The scheduler of Odoo ("Run scheduler"): operations of a type that reserves by date are reserved once their scheduled date is
   * within the days set on the type. Without a scope it covers every company (the timer); with one, only that company.
   */
  async reserveDueOperations(scope?: { tenantId: string; companyId: string }): Promise<number> {
    const configs = await this.prisma.operationTypeConfig.findMany({
      where: { isActive: true, reservationMethod: 'BY_DATE', type: { in: OUTGOING_TYPES }, ...(scope ? { companyId: scope.companyId } : {}) },
    });
    let reserved = 0;
    const seen = new Set<string>();
    for (const cfg of configs) {
      const due = await this.prisma.stockOperation.findMany({
        where: {
          companyId: cfg.companyId,
          type: cfg.type,
          status: 'DRAFT',
          reservationRequestedAt: null,
          ...(cfg.warehouseId ? { warehouseId: cfg.warehouseId } : {}),
          scheduledDate: { lte: new Date(Date.now() + cfg.reservationDaysBefore * 86_400_000) },
        },
        select: { id: true, tenantId: true, companyId: true },
        orderBy: [{ isUrgent: 'desc' }, { scheduledDate: 'asc' }],
        take: 200,
      });
      for (const o of due) {
        if (seen.has(o.id)) continue;
        seen.add(o.id);
        const actor = { tenantId: o.tenantId, companyId: o.companyId, userId: null } as InventoryActor;
        try {
          const done = await this.prisma.$transaction(async (tx) => {
            await this.ledger.lockOperation(tx, o.tenantId, o.companyId, o.id);
            const fresh = await tx.stockOperation.findFirst({ where: { id: o.id, status: 'DRAFT', reservationRequestedAt: null }, select: { id: true } });
            if (!fresh || !(await this.reservesAutomatically(tx, o.id))) return false;
            if ((await tx.stockOperationLine.count({ where: { operationId: o.id } })) === 0) return false;
            const { complete } = await this.reserveLines(tx, actor, o.id);
            await tx.stockOperation.update({
              where: { id: o.id },
              data: complete ? { status: 'READY', version: { increment: 1 } } : { reservationRequestedAt: new Date(), version: { increment: 1 } },
            });
            return true;
          }, TX_OPTIONS);
          if (done) reserved++;
        } catch (err) {
          this.logger.warn(`Could not reserve operation ${o.id} by date: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (due.length) await this.autoBatch.run(cfg.tenantId, cfg.companyId);
    }
    return reserved;
  }

  /**
   * Reserves what an outgoing operation can get at its source location (see reserveLines). True when everything is reserved;
   * otherwise the partial reservation is kept and the caller marks the operation as waiting.
   */
  private async reserveFor(tx: Prisma.TransactionClient, tenantId: string, companyId: string, operationId: string): Promise<boolean> {
    return (await this.reserveLines(tx, { tenantId, companyId, userId: null }, operationId)).complete;
  }

  private async releaseReservations(tx: Prisma.TransactionClient, operationId: string, status: 'RELEASED' | 'CONSUMED'): Promise<void> {
    await tx.stockReservation.updateMany({
      where: { operationLine: { operationId }, status: 'ACTIVE' },
      data: { status },
    });
    // A line pinned to a sub-location by its reservation is free again when the reservation is released
    if (status === 'RELEASED') await tx.stockOperationLine.updateMany({ where: { operationId, sourceLocationId: { not: null } }, data: { sourceLocationId: null } });
  }

  /** Reject when on-hand minus other operations' reservations cannot cover the required base quantities. */
  private async assertAvailable(
    tx: Prisma.TransactionClient,
    companyId: string,
    locationId: string,
    operationId: string | undefined,
    required: Map<string, Prisma.Decimal>,
    lines: Array<{ productId: string; product: { name: string; baseUom: { symbol: string } } }>,
    ownHold?: { type: string; id: string },
    ownerId?: string | null,
  ): Promise<void> {
    const productIds = Array.from(required.keys());
    const [onHand, reserved, location] = await Promise.all([
      this.ledger.onHandAtLocation(tx, companyId, locationId, productIds, { ownerId }),
      this.ledger.reservedAtLocation(tx, companyId, locationId, productIds, operationId, ownHold, { ownerId }),
      tx.stockLocation.findUniqueOrThrow({ where: { id: locationId }, select: { code: true } }),
    ]);
    const shortages: string[] = [];
    for (const [productId, need] of required) {
      const available = (onHand.get(productId) ?? ZERO).sub(reserved.get(productId) ?? ZERO);
      if (available.lt(need)) {
        const line = lines.find((l) => l.productId === productId)!;
        shortages.push(
          `"${line.product.name}": available ${formatQuantity(Prisma.Decimal.max(available, ZERO))} ${line.product.baseUom.symbol}, required ${formatQuantity(need)} ${line.product.baseUom.symbol}`,
        );
      }
    }
    if (shortages.length > 0) {
      throw new BadRequestException(`Insufficient stock${ownerId ? ' of this owner' : ''} at location ${location.code}: ${shortages.join('; ')}`);
    }
  }

  /** An untracked product has to be in the (sub-)location a line takes it from, not only somewhere under the source (a lot is checked per line) */
  private async assertInPlace(
    tx: Prisma.TransactionClient,
    op: { id: string; companyId: string; ownerId: string | null; sourceLocationId: string; lines: Array<{ id: string; productId: string; sourceLocationId: string | null; product: { name: string } }> },
    movements: Prisma.StockMovementCreateManyInput[],
  ): Promise<void> {
    if (!op.lines.some((l) => l.sourceLocationId)) return;
    const taken = new Map<string, { m: Prisma.StockMovementCreateManyInput; base: Prisma.Decimal }>();
    for (const m of movements) {
      if (m.lotId) continue;
      const key = `${m.productId}|${m.sourceLocationId}`;
      taken.set(key, { m, base: (taken.get(key)?.base ?? ZERO).add(m.baseQuantity as Prisma.Decimal) });
    }
    for (const { m, base } of taken.values()) {
      const free = await this.ledger.freeAt(tx, op.companyId, m.sourceLocationId, m.productId, null, op.id, op.ownerId);
      if (base.lte(free)) continue;
      const place = await tx.stockLocation.findUniqueOrThrow({ where: { id: m.sourceLocationId }, select: { code: true } });
      throw new BadRequestException(`Only ${formatQuantity(Prisma.Decimal.max(free, ZERO))} of "${op.lines.find((l) => l.productId === m.productId)?.product.name}" is at ${place.code}`);
    }
  }

  /** Reject over-receipt / over-delivery against the source order lines (no over-receipt policy). */
  private async assertWithinOrder(
    tx: Prisma.TransactionClient,
    actor: InventoryActor,
    kind: OrderKind,
    orderId: string,
    lines: Array<{ id: string; productId: string; salesOrderLineId: string | null; purchaseOrderLineId: string | null; product: { name: string; baseUom: { symbol: string; conversionFactor: Prisma.Decimal } } }>,
    movements: Prisma.StockMovementCreateManyInput[],
  ): Promise<void> {
    const isSales = kind === 'sales';
    const locked = isSales
      ? await this.ledger.lockSalesOrder(tx, actor.tenantId, actor.companyId, orderId)
      : await this.ledger.lockPurchaseOrder(tx, actor.tenantId, actor.companyId, orderId);
    if (!locked || locked.status !== 'CONFIRMED') {
      throw new BadRequestException('The source order is no longer CONFIRMED');
    }

    const col = isSales ? 'salesOrderLineId' : 'purchaseOrderLineId';
    const ids = Array.from(new Set(lines.map((l) => l[col]).filter((v): v is string => Boolean(v))));
    if (ids.length === 0) return;
    const include = { uom: { select: { conversionFactor: true } }, product: { select: { baseUom: { select: { conversionFactor: true } } } } } as const;
    const orderLines = isSales
      ? await tx.salesOrderLine.findMany({ where: { id: { in: ids }, salesOrderId: orderId }, include })
      : await tx.purchaseOrderLine.findMany({ where: { id: { in: ids }, purchaseOrderId: orderId }, include });
    const demands = await this.kits.demands(tx, kind, orderLines.filter((l) => l.uom && l.product));
    const posted = await this.ledger.postedForOrderLines(tx, col, ids);

    const thisOperation = new Map<StockDemand, { quantity: Prisma.Decimal; product: (typeof lines)[number]['product'] }>();
    for (const m of movements) {
      const line = lines.find((l) => l.id === m.operationLineId)!;
      if (!line[col]) continue;
      const demand = demands.find((d) => d.key === line[col] || d.key === `${line[col]}|${line.productId}`);
      if (!demand) throw new BadRequestException('Source order line not found');
      thisOperation.set(demand, { product: line.product, quantity: (thisOperation.get(demand)?.quantity ?? ZERO).add(m.baseQuantity as Prisma.Decimal) });
    }
    for (const [demand, { quantity, product }] of thisOperation) {
      const remaining = demand.baseQuantity.sub(posted.get(demand.key) ?? ZERO);
      if (quantity.gt(remaining)) {
        throw new BadRequestException(
          `The quantity of "${product.name}" exceeds the remaining order quantity: remaining ${formatQuantity(Prisma.Decimal.max(remaining, ZERO))} ${product.baseUom.symbol}, done ${formatQuantity(quantity)} ${product.baseUom.symbol}. Over-${isSales ? 'delivery' : 'receipt'} is not allowed.`,
        );
      }
    }
  }

  private async resolvePartner(tenantId: string, companyId: string, partnerId?: string | null): Promise<string | null> {
    if (!partnerId) return null;
    const partner = await this.prisma.contact.findFirst({ where: { id: partnerId, tenantId, companyId, isActive: true }, select: { id: true } });
    if (!partner) throw new BadRequestException('Partner (contact) not found or inactive in this company');
    return partner.id;
  }

  private async buildLines(tenantId: string, companyId: string, type: StockOperationType, entered: StockOperationLineDto[]): Promise<LineCreate[]> {
    // (a count is of what is on the shelf: a kit entered there stays what it is)
    const input = type === 'ADJUSTMENT' ? entered : await this.kits.expand(this.prisma, { tenantId, companyId }, entered);
    const [products, uoms] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: input.map((l) => l.productId) }, tenantId, companyId, isActive: true },
        select: { id: true, name: true, productType: true, trackingMethod: true, baseUom: { select: { categoryId: true } } },
      }),
      this.prisma.uom.findMany({ where: { id: { in: input.map((l) => l.uomId) }, tenantId, isActive: true }, select: { id: true, name: true, categoryId: true, roundingPrecision: true } }),
    ]);

    const packageIds = Array.from(new Set(input.flatMap((l) => [l.packageId, l.resultPackageId]).filter((v): v is string => Boolean(v))));
    if (packageIds.length > 0 && (await this.prisma.stockPackage.count({ where: { id: { in: packageIds }, tenantId, companyId } })) !== packageIds.length) {
      throw new BadRequestException('Package not found in this company');
    }

    const seen = new Set<string>();
    return input.map((l, idx) => {
      const product = products.find((p) => p.id === l.productId);
      if (!product) throw new BadRequestException('Product not found, inactive, or owned by another company');
      if (product.productType !== 'GOODS') {
        throw new BadRequestException(`The service product "${product.name}" has no stock and cannot be moved`);
      }
      const uom = uoms.find((u) => u.id === l.uomId);
      if (!uom) throw new BadRequestException('Unit of measure not found or inactive');
      if (uom.categoryId !== product.baseUom.categoryId) {
        throw new BadRequestException(`The unit "${uom.name}" does not match the unit category of the product "${product.name}"`);
      }

      if (type === 'ADJUSTMENT') {
        // A lot- or serial-tracked product is counted lot by lot (Odoo: one count per quant), so it may repeat with other lots
        const countKey = product.trackingMethod === 'NONE' ? product.id : `${product.id}|${l.lotId || l.lotNumber?.trim() || ''}`;
        if (seen.has(countKey)) {
          throw new BadRequestException(
            product.trackingMethod === 'NONE'
              ? `The product "${product.name}" appears more than once in the adjustment`
              : `The lot of "${product.name}" appears more than once in the adjustment`,
          );
        }
        seen.add(countKey);
        if (l.countedQuantity === undefined) {
          throw new BadRequestException(`The counted quantity for "${product.name}" is required`);
        }
        return {
          tenantId,
          companyId,
          sequence: idx + 1,
          productId: product.id,
          uomId: uom.id,
          plannedQuantity: ZERO,
          doneQuantity: ZERO,
          // null: on the list, not counted yet
          countedQuantity: l.countedQuantity === null ? null : roundToPrecision(new Prisma.Decimal(l.countedQuantity), uom.roundingPrecision),
          lotId: l.lotId || null,
          lotNumberSnapshot: l.lotNumber?.trim() || null,
        };
      }

      if (!(l.plannedQuantity > 0)) throw new BadRequestException(`The planned quantity of "${product.name}" must be greater than 0`);
      if (l.packageId && !OUTGOING_TYPES.includes(type)) throw new BadRequestException('Goods that come in cannot be taken out of a package: choose the package they go into');
      if (l.packageId && product.trackingMethod !== 'NONE' && !l.lotId) throw new BadRequestException(`Choose the lot or serial of "${product.name}" that is taken out of the package`);
      // Quantities are kept to the precision of the unit (Odoo rounds to the unit's rounding)
      const plannedRounded = roundToPrecision(new Prisma.Decimal(l.plannedQuantity), uom.roundingPrecision);
      if (!plannedRounded.gt(0)) throw new BadRequestException(`The planned quantity of "${product.name}" is smaller than what the unit "${uom.name}" can count (${uom.roundingPrecision.toString()})`);
      return {
        tenantId,
        companyId,
        sequence: idx + 1,
        productId: product.id,
        uomId: uom.id,
        plannedQuantity: plannedRounded,
        doneQuantity: roundToPrecision(new Prisma.Decimal(l.doneQuantity ?? 0), uom.roundingPrecision),
        lotId: l.lotId || null,
        lotNumberSnapshot: l.lotNumber?.trim() || null,
        packageId: l.packageId || null,
        resultPackageId: l.resultPackageId || null,
      };
    });
  }

  /**
   * Return Picking (Odoo 19 parity: stock.return.picking)
   * Creates a draft return transfer reversing source and destination locations.
   */
  async createReturn(actor: InventoryActor, id: string, dto: CreateReturnOperationDto): Promise<StockOperationDetailDto> {
    const { tenantId, companyId, userId } = actor;

    const sourceOp = await this.prisma.stockOperation.findFirst({
      where: { id, tenantId, companyId },
      include: {
        lines: {
          include: {
            product: { select: { id: true, name: true, baseUomId: true } },
            uom: true,
          },
        },
        returns: {
          where: { status: { not: 'CANCELLED' } },
          include: { lines: true },
        },
        purchaseOrder: { select: { dropshipContactId: true } },
      },
    });

    if (!sourceOp) throw new NotFoundException('Stock operation not found');
    if (sourceOp.status !== 'DONE') {
      throw new BadRequestException('Only completed (DONE) operations can be returned');
    }
    if (sourceOp.sourceLocationId === sourceOp.destinationLocationId) {
      throw new BadRequestException('Unpacking moved nothing, so there is nothing to return. Put the goods in a package again instead.');
    }
    if (sourceOp.type === 'ADJUSTMENT') {
      throw new BadRequestException('Inventory adjustments cannot be returned. Create a new adjustment instead.');
    }
    // The order quantities count a return as the opposite of its source (by returnOfId, not by direction): a return of a return would be
    // counted backwards and make more of the order deliverable than was ordered. Move the goods again with a normal document instead.
    if (sourceOp.returnOfId) {
      throw new BadRequestException('A return cannot be returned again. Create a new delivery or receipt instead.');
    }

    // A step of an order's route (pick, pack, store) is not a delivery or a receipt: returning it would carry the order link and count
    // as goods coming back from the customer or going back to the supplier. Return the delivery or receipt document instead.
    if (sourceOp.type === 'INTERNAL_TRANSFER' && (sourceOp.salesOrderId || sourceOp.purchaseOrderId)) {
      throw new BadRequestException('A pick, pack or storage step of an order cannot be returned. Return the delivery or receipt of the order instead.');
    }

    if (dto.toWarehouseId && sourceOp.type !== 'DROPSHIP') throw new BadRequestException('Only dropshipped goods can come back to another place than they left');
    const ownWarehouse = dto.toWarehouseId
      ? await this.prisma.warehouse.findFirst({ where: { id: dto.toWarehouseId, tenantId, companyId, isActive: true }, select: { id: true, stockLocationId: true } })
      : null;
    if (dto.toWarehouseId && !ownWarehouse?.stockLocationId) throw new BadRequestException('The warehouse was not found');

    let returnType: StockOperationType;
    let sourceLocationId: string;
    let destinationLocationId: string;

    if (sourceOp.type === 'DELIVERY') {
      // Customer Delivery -> Customer Return (RECEIPT: Customer -> Internal)
      returnType = 'RECEIPT';
      sourceLocationId = sourceOp.destinationLocationId; // Customer location
      destinationLocationId = sourceOp.sourceLocationId; // Internal warehouse location
    } else if (sourceOp.type === 'RECEIPT') {
      // An optional module may send the goods somewhere else that is still ours (Manufacturing: goods a subcontractor built
      // go back to the subcontractor's location, as in Odoo); otherwise a vendor return (DELIVERY: Internal -> Supplier)
      const returned = Array.from(new Set(dto.lines.map((l) => sourceOp.lines.find((x) => x.id === l.lineId)?.productId).filter((v): v is string => Boolean(v))));
      const route = await this.hooks.returnRoute(this.prisma as unknown as Prisma.TransactionClient, { tenantId, companyId, operationId: id, productIds: returned, userId });
      returnType = route ? 'INTERNAL_TRANSFER' : 'DELIVERY';
      sourceLocationId = sourceOp.destinationLocationId; // Internal warehouse location
      destinationLocationId = route ? route.destinationLocationId : sourceOp.sourceLocationId; // Subcontractor / Supplier location
    } else if (ownWarehouse) {
      // The customer sends the goods to us: the sale is undone, the purchase stays and the goods become our stock
      returnType = 'RECEIPT';
      sourceLocationId = sourceOp.destinationLocationId;
      destinationLocationId = ownWarehouse.stockLocationId!;
    } else if (sourceOp.type === 'DROPSHIP') {
      // The customer sends the goods straight back to the vendor
      returnType = 'DROPSHIP';
      sourceLocationId = sourceOp.destinationLocationId;
      destinationLocationId = sourceOp.sourceLocationId;
    } else if (sourceOp.type === 'INTERNAL_TRANSFER') {
      // Internal Transfer -> Reversed Internal Transfer
      returnType = 'INTERNAL_TRANSFER';
      sourceLocationId = sourceOp.destinationLocationId;
      destinationLocationId = sourceOp.sourceLocationId;
    } else {
      throw new BadRequestException(`Operation type ${sourceOp.type} cannot be returned`);
    }

    // Odoo return_picking_type_id: the return takes the numbering and, when goods come in, the location of the return type
    const sourceType = sourceOp.operationTypeId
      ? await this.prisma.operationTypeConfig.findFirst({ where: { id: sourceOp.operationTypeId, companyId }, select: { returnOperationTypeId: true } })
      : await this.prisma.operationTypeConfig.findFirst({
          where: { companyId, type: sourceOp.type, isActive: true, ...(sourceOp.warehouseId ? { warehouseId: sourceOp.warehouseId } : {}) },
          orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          select: { returnOperationTypeId: true },
        });
    const returnConfig = sourceType?.returnOperationTypeId
      ? await this.prisma.operationTypeConfig.findFirst({
          where: { id: sourceType.returnOperationTypeId, companyId, type: returnType, isActive: true },
          select: { id: true, sequencePrefix: true, defaultDestinationLocation: { select: { id: true, isActive: true } } },
        })
      : null;
    if (returnType === 'RECEIPT' && returnConfig?.defaultDestinationLocation?.isActive) destinationLocationId = returnConfig.defaultDestinationLocation.id;

    const alreadyReturnedMap = new Map<string, Prisma.Decimal>();
    for (const ret of sourceOp.returns) {
      for (const line of ret.lines) {
        if (line.returnOfLineId) {
          const prev = alreadyReturnedMap.get(line.returnOfLineId) ?? new Prisma.Decimal(0);
          // A validated return counts what was actually returned (the rest, if any, is its backorder); an open one what it plans
          alreadyReturnedMap.set(line.returnOfLineId, prev.add(ret.status === 'DONE' ? line.doneQuantity : line.plannedQuantity));
        }
      }
    }

    const returnLinesData: Prisma.StockOperationLineCreateManyOperationInput[] = [];
    const sourceLinesMap = new Map(sourceOp.lines.map((l) => [l.id, l]));

    // Goods that come back from outside come out of the package they left in, as long as it still holds them
    const stillPacked = new Set<string>();
    if (!OUTGOING_TYPES.includes(returnType)) {
      const sentIn = Array.from(new Set(sourceOp.lines.flatMap((l) => l.resultPackageId ?? [])));
      const contents = await this.ledger.packaged(this.prisma, companyId, { packageIds: sentIn, locationIds: [sourceLocationId] });
      for (const l of sourceOp.lines) {
        if (contents.some((c) => c.packageId === l.resultPackageId && c.productId === l.productId && c.lotId === l.lotId && c.ownerId === sourceOp.ownerId)) stillPacked.add(l.id);
      }
    }

    const requestedLines = dto.lines.map((l) => l.lineId);
    if (new Set(requestedLines).size !== requestedLines.length) {
      throw new BadRequestException('A line of the original operation can only be returned once per return: enter the whole quantity on one row');
    }
    for (let seq = 0; seq < dto.lines.length; seq++) {
      const req = dto.lines[seq];
      const sourceLine = sourceLinesMap.get(req.lineId);
      if (!sourceLine) {
        throw new BadRequestException(`Line ID "${req.lineId}" does not belong to the original operation`);
      }

      const returnQty = new Prisma.Decimal(req.quantity);
      if (returnQty.lte(0)) {
        throw new BadRequestException(`Return quantity for "${sourceLine.product.name}" must be greater than zero`);
      }

      const originalDone = sourceLine.doneQuantity;
      const alreadyReturned = alreadyReturnedMap.get(sourceLine.id) ?? new Prisma.Decimal(0);
      const remainingReturnable = originalDone.sub(alreadyReturned);

      if (returnQty.gt(remainingReturnable)) {
        throw new BadRequestException(
          `Cannot return ${returnQty.toString()} of "${sourceLine.product.name}". Max returnable is ${remainingReturnable.toString()} (${originalDone.toString()} done - ${alreadyReturned.toString()} already returned).`,
        );
      }

      // Goods come back in the lot they left in: a free lot number would put stock into a lot that was never delivered or received
      const wantedLot = req.lotNumber?.trim();
      const ownLot = sourceLine.lotNumberSnapshot?.trim() || null;
      if (wantedLot && wantedLot !== ownLot) {
        throw new BadRequestException(
          ownLot
            ? `"${sourceLine.product.name}" must be returned in its original lot "${ownLot}"`
            : `"${sourceLine.product.name}" was not moved in a lot, so it cannot be returned in lot "${wantedLot}"`,
        );
      }

      returnLinesData.push({
        tenantId,
        companyId,
        sequence: seq + 1,
        productId: sourceLine.productId,
        uomId: sourceLine.uomId,
        plannedQuantity: returnQty,
        doneQuantity: returnQty,
        lotId: sourceLine.lotId,
        lotNumberSnapshot: sourceLine.lotNumberSnapshot,
        returnOfLineId: sourceLine.id,
        packageId: stillPacked.has(sourceLine.id) ? sourceLine.resultPackageId : null,
        salesOrderLineId: sourceLine.salesOrderLineId,
        purchaseOrderLineId: ownWarehouse ? null : sourceLine.purchaseOrderLineId,
      });
    }

    const returnOpId = await this.prisma.$transaction(async (tx) => {
      // What was returned so far was read before this transaction: two returns at once would both pass. Take the row of the
      // returned operation and check the quantities again on fresh data.
      await tx.$queryRaw`SELECT id FROM mod_inventory_operations WHERE id = ${id} AND "companyId" = ${companyId} FOR UPDATE`;
      const freshReturns = await tx.stockOperation.findMany({
        where: { returnOfId: id, companyId, status: { not: 'CANCELLED' } },
        select: { status: true, lines: { select: { returnOfLineId: true, plannedQuantity: true, doneQuantity: true } } },
      });
      const returnedNow = new Map<string, Prisma.Decimal>();
      for (const ret of freshReturns) {
        for (const l of ret.lines) {
          if (l.returnOfLineId) returnedNow.set(l.returnOfLineId, (returnedNow.get(l.returnOfLineId) ?? ZERO).add(ret.status === 'DONE' ? l.doneQuantity : l.plannedQuantity));
        }
      }
      for (const l of returnLinesData) {
        const source = sourceLinesMap.get(l.returnOfLineId as string)!;
        const left = source.doneQuantity.sub(returnedNow.get(source.id) ?? ZERO);
        if (new Prisma.Decimal(l.plannedQuantity as Prisma.Decimal.Value).gt(left)) {
          throw new ConflictException(`"${source.product.name}" was returned by someone else in the meantime: only ${left.toString()} can still be returned`);
        }
      }

      const documentNumber = await this.repo.generateDocumentNumber(tx, tenantId, companyId, returnType, returnConfig?.sequencePrefix);
      const created = await tx.stockOperation.create({
        data: {
          tenantId,
          companyId,
          documentNumber,
          type: returnType,
          operationTypeId: returnConfig?.id ?? null,
          status: 'DRAFT',
          warehouseId: ownWarehouse?.id ?? sourceOp.warehouseId,
          sourceLocationId,
          destinationLocationId,
          partnerId: ownWarehouse ? (sourceOp.purchaseOrder?.dropshipContactId ?? null) : sourceOp.partnerId,
          ownerId: sourceOp.ownerId,
          salesOrderId: sourceOp.salesOrderId,
          purchaseOrderId: ownWarehouse ? null : sourceOp.purchaseOrderId,
          returnOfId: sourceOp.id,
          origin: `Return of ${sourceOp.documentNumber}`,
          notes: dto.notes?.trim() || `Return of ${sourceOp.documentNumber}`,
          createdById: userId,
          lines: {
            create: returnLinesData,
          },
        },
      });
      return created.id;
    });

    await this.log(actor, 'inventory.operation.return_created', returnOpId, {
      returnOfId: sourceOp.id,
      returnOfDocumentNumber: sourceOp.documentNumber,
      returnType,
    });

    const result = await this.getOperation(actor, returnOpId);
    return result;
  }

  private async log(actor: InventoryActor, action: string, entityId: string, payload: Record<string, unknown>): Promise<void> {
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'StockOperation', entityId, payload });
  }
}
