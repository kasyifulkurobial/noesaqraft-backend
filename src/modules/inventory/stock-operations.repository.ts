import { Injectable } from '@nestjs/common';
import { Prisma, StockOperationType, StockLocationType } from '@prisma/client';
import { COURIER_PROVIDERS } from '@nusa-erp/core-manifest';
import type {
  LinkedOperationRef,
  LinkedOperationsSummaryDto,
  PaginatedResult,
  PartnerWarningDto,
  StockMovementDto,
  StockOperationDetailDto,
  StockOperationListItemDto,
} from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { endOfLocalDay, jakartaDay, startOfLocalDay } from '../../common/date-range';
import { partnerWarnings } from '../../common/partner-warnings';
import { nextCompanySequence } from '../../common/sql/company-sequence';
import { OPERATION_SEQUENCE, fromBaseQuantity, toBaseQuantity } from './inventory.constants';
import { QueryMovementsDto, QueryOperationsDto } from './dto/inventory.dto';
import { scheduleBucketRange, startOfDay } from './operation-dashboard';
import { courierDirection, isBooked, toShipmentDto } from './shipment-view';

type Db = Prisma.TransactionClient | PrismaService;

const listInclude = {
  sourceLocation: { select: { code: true } },
  destinationLocation: { select: { code: true } },
  partner: { select: { name: true } },
  owner: { select: { name: true } },
  salesOrder: { select: { documentNumber: true } },
  purchaseOrder: { select: { documentNumber: true } },
  responsible: { select: { fullName: true } },
  batch: { select: { documentNumber: true } },
  _count: { select: { lines: true } },
} satisfies Prisma.StockOperationInclude;

const packageSelect = { id: true, number: true, parent: { select: { id: true, number: true } } } satisfies Prisma.StockPackageSelect;
const refSelect = { id: true, documentNumber: true, status: true, type: true } satisfies Prisma.StockOperationSelect;

const detailInclude = {
  ...listInclude,
  purchaseOrder: { select: { documentNumber: true, dropshipContact: { select: { id: true, name: true } } } },
  backorderOf: { select: refSelect },
  backorders: { select: refSelect, orderBy: { createdAt: 'asc' } },
  returnOf: { select: refSelect },
  returns: {
    select: {
      ...refSelect,
      lines: { select: { returnOfLineId: true, plannedQuantity: true, doneQuantity: true } },
    },
    orderBy: { createdAt: 'asc' },
  },
  route: { select: { name: true } },
  operationType: { select: { id: true, name: true, createBackorder: true, shippingPolicy: true, autoPrintSlip: true, autoPrints: true, autoAllocation: true } },
  carrier: { select: { name: true, trackingUrl: true } },
  signature: { select: { signerName: true, signedAt: true } },
  shipments: { include: { carrier: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 1 },
  createdBy: { select: { fullName: true } },
  validatedBy: { select: { fullName: true } },
  journalEntry: { select: { entryNumber: true } },
  lines: {
    orderBy: { sequence: 'asc' },
    include: {
      product: { select: { name: true, internalReference: true, weight: true, trackingMethod: true, useExpirationDate: true, receiptNote: true, deliveryNote: true, transferNote: true, baseUom: { select: { symbol: true, conversionFactor: true } } } },
      uom: { select: { symbol: true, conversionFactor: true } },
      reservation: { select: { status: true, baseQuantity: true, package: { select: packageSelect } } },
      package: { select: packageSelect },
      resultPackage: { select: packageSelect },
      movement: { select: { baseQuantity: true, sourceLocationId: true, unitCost: true, totalValue: true } },
      lot: { select: { id: true, lotNumber: true } },
      salesOrderLine: { select: { productNameSnapshot: true, kitComponents: { select: { id: true }, take: 1 } } },
      purchaseOrderLine: { select: { productNameSnapshot: true, kitComponents: { select: { id: true }, take: 1 } } },
    },
  },
} satisfies Prisma.StockOperationInclude;

type OperationWithList = Prisma.StockOperationGetPayload<{ include: typeof listInclude }>;
type OperationWithDetail = Prisma.StockOperationGetPayload<{ include: typeof detailInclude }>;

const movementInclude = {
  product: { select: { name: true, internalReference: true, baseUom: { select: { symbol: true } } } },
  uom: { select: { symbol: true } },
  sourceLocation: { select: { code: true, type: true } },
  destinationLocation: { select: { code: true, type: true } },
  operation: { select: { documentNumber: true, type: true } },
  lot: { select: { id: true, lotNumber: true } },
  owner: { select: { name: true } },
  package: { select: { number: true } },
  resultPackage: { select: { number: true } },
} satisfies Prisma.StockMovementInclude;

@Injectable()
export class StockOperationsRepository {
  constructor(private readonly prisma: PrismaService) { }

  async generateDocumentNumber(
    tx: Prisma.TransactionClient,
    tenantId: string,
    companyId: string,
    type: StockOperationType,
    customPrefix?: string | null,
  ): Promise<string> {
    const prefix = customPrefix?.trim() || OPERATION_SEQUENCE[type].prefix;
    // One prefix, one counter: an operation type can have the default prefix of a kind of transfer
    const counter =
      Object.values(OPERATION_SEQUENCE).find((s) => s.prefix === prefix)?.sequenceType ??
      `OP_${prefix.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 45).toUpperCase()}`;
    const year = jakartaDay().getUTCFullYear();
    const lastNumber = await nextCompanySequence(tx, tenantId, companyId, counter, year);
    return `${prefix}/${year}/${String(lastNumber).padStart(6, '0')}`;
  }

  async findDetail(db: Db, tenantId: string, companyId: string, id: string): Promise<StockOperationDetailDto | null> {
    const op = await db.stockOperation.findFirst({ where: { id, tenantId, companyId }, include: detailInclude });
    if (!op) return null;
    const placeIds = Array.from(new Set(op.lines.flatMap((l) => [l.sourceLocationId, l.destinationLocationId].filter((v): v is string => Boolean(v)))));
    const isOpen = op.status === 'DRAFT' || op.status === 'READY';
    const mayBook = courierDirection(op) !== null && (!isBooked(op.shipments[0]) || op.shipments[0]!.status === 'BOOKING');
    const [config, places, expected, warnings, couriers] = await Promise.all([
      op.operationType ?? this.typeConfigOf(db, op),
      placeIds.length > 0 ? db.stockLocation.findMany({ where: { id: { in: placeIds } }, select: { id: true, code: true } }) : [],
      this.expectedOf(db, op),
      isOpen && op.partnerId ? partnerWarnings(db, companyId, op.partnerId, 'transfer') : [],
      mayBook ? db.deliveryCarrier.count({ where: { tenantId, OR: [{ companyId }, { companyId: null }], isActive: true, deliveryType: { in: [...COURIER_PROVIDERS] } } }) : 0,
    ]);
    return this.toDetailDto(op, config, new Map(places.map((p) => [p.id, p.code])), expected, warnings, couriers > 0);
  }

  /** An open count: what the books say is at the location now, in base units, by product and lot; null on a blind count */
  private async expectedOf(db: Db, op: OperationWithDetail): Promise<Map<string, Prisma.Decimal> | null> {
    if (op.type !== 'ADJUSTMENT' || (op.status !== 'DRAFT' && op.status !== 'READY') || !op.showExpected) return null;
    if (op.lines.length === 0) return new Map();
    const at = op.destinationLocationId;
    const rows = await db.$queryRaw<Array<{ productId: string; lotId: string | null; qty: Prisma.Decimal }>>`
      SELECT "productId", "lotId", SUM(CASE WHEN "destinationLocationId" = ${at} THEN "baseQuantity" ELSE 0 END - CASE WHEN "sourceLocationId" = ${at} THEN "baseQuantity" ELSE 0 END) AS qty
      FROM mod_inventory_movements
      WHERE "companyId" = ${op.companyId} AND ("destinationLocationId" = ${at} OR "sourceLocationId" = ${at}) AND "ownerId" IS NOT DISTINCT FROM ${op.ownerId}::text
        AND "productId" IN (${Prisma.join(Array.from(new Set(op.lines.map((l) => l.productId))))})
      GROUP BY "productId", "lotId"`;
    const result = new Map<string, Prisma.Decimal>();
    for (const r of rows) {
      if (r.lotId) result.set(`${r.productId}|${r.lotId}`, new Prisma.Decimal(r.qty));
      result.set(r.productId, (result.get(r.productId) ?? new Prisma.Decimal(0)).add(r.qty));
    }
    return result;
  }

  /** The operation type an operation follows: its own, else the first active one of its kind and warehouse */
  async typeConfigOf(db: Db, op: { companyId: string; type: StockOperationType; warehouseId: string | null; operationTypeId: string | null }) {
    const own = op.operationTypeId ? await db.operationTypeConfig.findUnique({ where: { id: op.operationTypeId } }) : null;
    return (
      own ??
      db.operationTypeConfig.findFirst({
        where: { companyId: op.companyId, type: op.type, isActive: true, ...(op.warehouseId ? { warehouseId: op.warehouseId } : {}) },
        orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      })
    );
  }

  /** The operations of a type, with those that have no type of their own and follow it */
  private async ofType(companyId: string, operationTypeId: string): Promise<Prisma.StockOperationWhereInput> {
    const config = await this.prisma.operationTypeConfig.findFirst({ where: { id: operationTypeId, companyId }, select: { type: true, warehouseId: true } });
    const first = config && (await this.typeConfigOf(this.prisma, { companyId, ...config, operationTypeId: null }));
    return first?.id === operationTypeId ? { OR: [{ operationTypeId }, { operationTypeId: null, ...config }] } : { operationTypeId };
  }

  async findOfBatch(tenantId: string, companyId: string, batchId: string): Promise<StockOperationListItemDto[]> {
    const rows = await this.prisma.stockOperation.findMany({ where: { tenantId, companyId, batchId }, include: listInclude, orderBy: [{ isUrgent: 'desc' }, { scheduledDate: 'asc' }, { id: 'asc' }] });
    return rows.map((r) => this.toListDto(r));
  }

  async findMany(tenantId: string, companyId: string, q: QueryOperationsDto, userId: string | null = null): Promise<PaginatedResult<StockOperationListItemDto>> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;

    const startOfToday = startOfDay();
    const bucketRange = q.scheduleBucket ? scheduleBucketRange(q.scheduleBucket, startOfToday) : null;

    const where: Prisma.StockOperationWhereInput = {
      tenantId,
      companyId,
      ...(q.type ? { type: q.type } : {}),
      ...(q.operationTypeId ? { AND: [await this.ofType(companyId, q.operationTypeId)] } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
      ...(q.late ? { scheduledDate: { lt: startOfToday }, status: { in: ['DRAFT', 'READY'] } } : {}),
      ...(q.backorders ? { backorderOfId: { not: null }, status: { in: ['DRAFT', 'READY'] } } : {}),
      ...(bucketRange ? { scheduledDate: bucketRange, status: { in: ['DRAFT', 'READY'] } } : {}),
      ...(q.unbatched ? { batchId: null, status: { in: ['DRAFT', 'READY'] } } : {}),
      ...(q.urgent ? { isUrgent: true } : {}),
      ...(q.mine ? { responsibleId: userId ?? '' } : {}),
      ...(q.returnOfId ? { returnOfId: q.returnOfId } : {}),
      ...(q.salesOrderId ? { salesOrderId: q.salesOrderId } : {}),
      ...(q.purchaseOrderId ? { purchaseOrderId: q.purchaseOrderId } : {}),
      ...(q.productId ? { lines: { some: { productId: q.productId } } } : {}),
      ...(q.ownerId ? { ownerId: q.ownerId } : {}),
      ...(q.packageId ? { movements: { some: { OR: [{ packageId: q.packageId }, { resultPackageId: q.packageId }] } } } : {}),
      ...(q.search
        ? {
          OR: [
            { documentNumber: { contains: q.search, mode: 'insensitive' } },
            { partner: { name: { contains: q.search, mode: 'insensitive' } } },
            { owner: { name: { contains: q.search, mode: 'insensitive' } } },
            { salesOrder: { documentNumber: { contains: q.search, mode: 'insensitive' } } },
            { purchaseOrder: { documentNumber: { contains: q.search, mode: 'insensitive' } } },
            { origin: { contains: q.search, mode: 'insensitive' } },
            { trackingReference: { contains: q.search, mode: 'insensitive' } },
          ],
        }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.stockOperation.count({ where }),
      this.prisma.stockOperation.findMany({
        where,
        include: listInclude,
        // Urgent work comes first among what is still open; a finished urgent transfer no longer stands out
        orderBy: [...(q.status === 'DRAFT' || q.status === 'READY' ? [{ isUrgent: 'desc' as const }] : []), { scheduledDate: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return { items: rows.map((r) => this.toListDto(r)), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async linkedSummary(tenantId: string, companyId: string, link: { salesOrderId?: string; purchaseOrderId?: string }): Promise<LinkedOperationsSummaryDto> {
    const rows = await this.prisma.stockOperation.findMany({
      where: { tenantId, companyId, ...link },
      select: refSelect,
      orderBy: { createdAt: 'asc' },
    });
    return {
      count: rows.length,
      open: rows.filter((r) => r.status === 'DRAFT' || r.status === 'READY').length,
      done: rows.filter((r) => r.status === 'DONE').length,
      cancelled: rows.filter((r) => r.status === 'CANCELLED').length,
      operations: rows,
    };
  }

  async findMovements(tenantId: string, companyId: string, q: QueryMovementsDto): Promise<PaginatedResult<StockMovementDto>> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 50;
    const and: Prisma.StockMovementWhereInput[] = [];
    if (q.locationId) and.push({ OR: [{ sourceLocationId: q.locationId }, { destinationLocationId: q.locationId }] });
    if (q.warehouseId) {
      and.push({ OR: [{ sourceLocation: { warehouseId: q.warehouseId } }, { destinationLocation: { warehouseId: q.warehouseId } }] });
    }
    if (q.direction) {
      const owned = { type: { in: ['INTERNAL', 'TRANSIT'] as StockLocationType[] } };
      and.push({
        sourceLocation: q.direction === 'IN' ? { NOT: owned } : owned,
        destinationLocation: q.direction === 'OUT' ? { NOT: owned } : owned,
      });
    }
    const search = q.search?.trim();
    if (search) {
      const contains = { contains: search, mode: 'insensitive' as const };
      and.push({
        OR: [
          { product: { name: contains } },
          { product: { internalReference: contains } },
          { lotNumberSnapshot: contains },
          { owner: { name: contains } },
          { package: { number: contains } },
          { resultPackage: { number: contains } },
          { operation: { documentNumber: contains } },
        ],
      });
    }
    const where: Prisma.StockMovementWhereInput = {
      tenantId,
      companyId,
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.operationId ? { operationId: q.operationId } : {}),
      ...(q.dateFrom || q.dateTo
        ? { effectiveAt: { ...(q.dateFrom ? { gte: startOfLocalDay(q.dateFrom) } : {}), ...(q.dateTo ? { lte: endOfLocalDay(q.dateTo) } : {}) } }
        : {}),
      ...(and.length ? { AND: and } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.stockMovement.count({ where }),
      this.prisma.stockMovement.findMany({
        where,
        include: movementInclude,
        orderBy: [{ effectiveAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    const userIds = [...new Set(rows.flatMap((m) => (m.createdById ? [m.createdById] : [])))];
    const users = await this.prisma.user.findMany({ where: { tenantId, id: { in: userIds } }, select: { id: true, fullName: true } });
    const nameOf = new Map(users.map((u) => [u.id, u.fullName]));
    const items = rows.map((m) => ({ ...toMovementDto(m), doneByName: nameOf.get(m.createdById ?? '') ?? null }));
    return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async recentMovements(tenantId: string, companyId: string, take: number): Promise<StockMovementDto[]> {
    const rows = await this.prisma.stockMovement.findMany({
      where: { tenantId, companyId },
      include: movementInclude,
      orderBy: { effectiveAt: 'desc' },
      take,
    });
    return rows.map((m) => toMovementDto(m));
  }

  private toListDto(op: OperationWithList): StockOperationListItemDto {
    return {
      id: op.id,
      documentNumber: op.documentNumber,
      type: op.type,
      status: op.status,
      sourceLocationId: op.sourceLocationId,
      sourceLocationCode: op.sourceLocation.code,
      destinationLocationId: op.destinationLocationId,
      destinationLocationCode: op.destinationLocation.code,
      partnerId: op.partnerId ?? null,
      partnerName: op.partner?.name ?? null,
      ownerId: op.ownerId,
      ownerName: op.owner?.name ?? null,
      originDocumentNumber: [op.salesOrder?.documentNumber, op.purchaseOrder?.documentNumber].filter(Boolean).join(' · ') || op.origin || null,
      origin: op.origin ?? null,
      returnOfId: op.returnOfId ?? null,
      scheduledDate: op.scheduledDate.toISOString(),
      validatedAt: op.validatedAt?.toISOString() ?? null,
      lineCount: op._count.lines,
      isWaiting: op.status === 'DRAFT' && op.reservationRequestedAt !== null,
      isUrgent: op.isUrgent,
      deadline: op.deadline?.toISOString() ?? null,
      responsibleName: op.responsible?.fullName ?? null,
      batchId: op.batchId,
      batchNumber: op.batch?.documentNumber ?? null,
      createdAt: op.createdAt.toISOString(),
    };
  }

  private toDetailDto(
    op: OperationWithDetail,
    config: { name: string; createBackorder: 'ASK' | 'ALWAYS' | 'NEVER'; shippingPolicy: string; autoPrintSlip: boolean; autoPrints: string[]; autoAllocation: boolean } | null,
    placeCodes: Map<string, string>,
    expected: Map<string, Prisma.Decimal> | null,
    warnings: PartnerWarningDto[],
    canBookCourier: boolean,
  ): StockOperationDetailDto {
    const returnedByLine = new Map<string, Prisma.Decimal>();
    for (const ret of op.returns) {
      if (ret.status === 'CANCELLED') continue;
      for (const rl of ret.lines) {
        if (!rl.returnOfLineId) continue;
        const qty = ret.status === 'DONE' ? rl.doneQuantity : rl.plannedQuantity;
        returnedByLine.set(rl.returnOfLineId, (returnedByLine.get(rl.returnOfLineId) ?? new Prisma.Decimal(0)).add(qty));
      }
    }
    return {
      ...this.toListDto(op),
      warehouseId: op.warehouseId,
      operationTypeId: op.operationTypeId ?? null,
      operationTypeName: config?.name ?? null,
      routeName: op.route?.name ?? null,
      backorderPolicy: config?.createBackorder ?? 'ASK',
      responsibleId: op.responsibleId,
      shippingPolicy: op.shippingPolicy as StockOperationDetailDto['shippingPolicy'],
      effectiveShippingPolicy: (op.shippingPolicy ?? config?.shippingPolicy ?? 'DIRECT') as StockOperationDetailDto['effectiveShippingPolicy'],
      carrierId: op.carrierId,
      carrierName: op.carrier?.name ?? null,
      trackingReference: op.trackingReference,
      courierServiceName: op.courierServiceName,
      trackingUrl: (op.trackingReference && op.shipments[0]?.waybill === op.trackingReference ? op.shipments[0].trackingLink : null) ?? trackingLink(op.carrier?.trackingUrl, op.trackingReference),
      shipment: op.shipments[0] ? toShipmentDto(op.shipments[0]) : null,
      canBookCourier,
      weight: op.lines
        .reduce((sum, l) => sum.add(toBaseQuantity(op.status === 'DONE' ? l.doneQuantity : l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor).mul(l.product.weight)), new Prisma.Decimal(0))
        .toDecimalPlaces(4)
        .toString(),
      shippingWeight: op.shippingWeight?.toString() ?? null,
      autoPrintSlip: config?.autoPrintSlip ?? false,
      autoPrints: (config?.autoPrints ?? []) as StockOperationDetailDto['autoPrints'],
      autoAllocation: config?.autoAllocation ?? false,
      warnings,
      signature: op.signature ? { signerName: op.signature.signerName, signedAt: op.signature.signedAt.toISOString() } : null,
      partnerId: op.partnerId,
      purchaseOrderId: op.purchaseOrderId,
      purchaseOrderNumber: op.purchaseOrder?.documentNumber ?? null,
      salesOrderId: op.salesOrderId,
      salesOrderNumber: op.salesOrder?.documentNumber ?? null,
      dropshipContactId: op.purchaseOrder?.dropshipContact?.id ?? null,
      dropshipContactName: op.purchaseOrder?.dropshipContact?.name ?? null,
      origin: op.origin ?? null,
      returnOfId: op.returnOfId ?? null,
      returnOf: (op.returnOf as LinkedOperationRef | null) ?? null,
      returns: op.returns.map((r) => ({ id: r.id, documentNumber: r.documentNumber, status: r.status, type: r.type })),
      chainedPredecessorId: (op as any).chainedPredecessorId ?? null,
      chainedPredecessor: ((op as any).chainedPredecessor as LinkedOperationRef | null) ?? null,
      chainedSuccessors: ((op as any).chainedSuccessors as LinkedOperationRef[]) ?? [],
      stepNumber: (op as any).stepNumber ?? 1,
      totalSteps: (op as any).totalSteps ?? 1,
      backorderOf: (op.backorderOf as LinkedOperationRef | null) ?? null,
      backorders: op.backorders as LinkedOperationRef[],
      adjustmentReason: op.adjustmentReason,
      showExpected: op.showExpected,
      notes: op.notes,
      cancelReason: op.cancelReason,
      cancelledAt: op.cancelledAt?.toISOString() ?? null,
      version: op.version,
      createdByName: op.createdBy?.fullName ?? null,
      validatedByName: op.validatedBy?.fullName ?? null,
      isReserved: op.lines.some((l) => l.reservation?.status === 'ACTIVE'),
      journalEntryId: op.journalEntryId ?? null,
      journalEntryNumber: op.journalEntry?.entryNumber ?? null,
      totalValuation: op.lines
        .reduce((acc, l) => acc.add(l.movement?.totalValue ?? 0), new Prisma.Decimal(0))
        .toFixed(2),
      lines: op.lines.map((l) => {
        const reserved =
          l.reservation?.status === 'ACTIVE'
            ? fromBaseQuantity(l.reservation.baseQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor)
            : new Prisma.Decimal(0);
        const from = l.package ?? (l.reservation?.status === 'ACTIVE' ? l.reservation.package : null);
        let posted: string | null = null;
        if (l.movement) {
          // For adjustments the sign is relative to the counted (destination) location
          const outgoing = op.type === 'ADJUSTMENT' && l.movement.sourceLocationId === op.destinationLocationId;
          posted = (outgoing ? l.movement.baseQuantity.neg() : l.movement.baseQuantity).toString();
        }
        return {
          id: l.id,
          sequence: l.sequence,
          productId: l.productId,
          productName: l.product.name,
          productSku: l.product.internalReference,
          kitName: [l.salesOrderLine, l.purchaseOrderLine].find((o) => o?.kitComponents.length)?.productNameSnapshot ?? null,
          uomId: l.uomId,
          uomSymbol: l.uom.symbol,
          plannedQuantity: l.plannedQuantity.toString(),
          doneQuantity: l.doneQuantity.toString(),
          countedQuantity: l.countedQuantity?.toString() ?? null,
          expectedQuantity: expected
            ? fromBaseQuantity(
                expected.get(l.product.trackingMethod === 'NONE' ? l.productId : `${l.productId}|${l.lotId ?? ''}`) ?? new Prisma.Decimal(0),
                l.uom.conversionFactor,
                l.product.baseUom.conversionFactor,
              ).toString()
            : null,
          reservedQuantity: reserved.toString(),
          postedBaseQuantity: posted,
          baseUomSymbol: l.product.baseUom.symbol,
          purchaseOrderLineId: l.purchaseOrderLineId,
          salesOrderLineId: l.salesOrderLineId,
          returnOfLineId: l.returnOfLineId,
          returnedQuantity: (returnedByLine.get(l.id) ?? new Prisma.Decimal(0)).toString(),
          trackingMethod: l.product.trackingMethod,
          useExpirationDate: l.product.useExpirationDate,
          productNote: op.type === 'RECEIPT' ? l.product.receiptNote : op.type === 'DELIVERY' || op.type === 'DROPSHIP' ? l.product.deliveryNote : op.type === 'INTERNAL_TRANSFER' ? l.product.transferNote : null,
          lotId: l.lotId,
          lotNumberSnapshot: l.lotNumberSnapshot,
          packageId: from?.id ?? null,
          packageNumber: from?.number ?? null,
          resultPackageId: l.resultPackageId,
          resultPackageNumber: l.resultPackage?.number ?? null,
          containerId: (l.resultPackage ?? from)?.parent?.id ?? null,
          containerNumber: (l.resultPackage ?? from)?.parent?.number ?? null,
          destinationLocationId: l.destinationLocationId ?? null,
          destinationLocationCode: placeCodes.get(l.destinationLocationId ?? '') ?? null,
          sourceLocationId: l.sourceLocationId ?? null,
          sourceLocationCode: placeCodes.get(l.sourceLocationId ?? '') ?? null,
          expirationDate: l.expirationDate?.toISOString() ?? null,
          unitCost: l.movement ? l.movement.unitCost.toFixed(2) : null,
          totalValue: l.movement ? l.movement.totalValue.toFixed(2) : null,
        };
      }),
    };
  }
}

/** Odoo tracking_url: `<shipmenttrackingnumber>` is replaced by the reference. Only web links: the URL is opened by the browser. */
function trackingLink(template: string | null | undefined, reference: string | null): string | null {
  if (!template || !reference || !/^https?:\/\//i.test(template)) return null;
  const value = encodeURIComponent(reference);
  return /<shipmenttrackingnumber>/i.test(template) ? template.replace(/<shipmenttrackingnumber>/gi, value) : template;
}

const isOwned = (type: StockLocationType) => type === 'INTERNAL' || type === 'TRANSIT';

function toMovementDto(m: Prisma.StockMovementGetPayload<{ include: typeof movementInclude }>): StockMovementDto {
  return {
    id: m.id,
    effectiveAt: m.effectiveAt.toISOString(),
    productId: m.productId,
    productName: m.product.name,
    productSku: m.product.internalReference,
    sourceLocationCode: m.sourceLocation.code,
    destinationLocationCode: m.destinationLocation.code,
    direction: m.operation.type === 'DROPSHIP' ? 'INTERNAL' : !isOwned(m.sourceLocation.type) ? 'IN' : !isOwned(m.destinationLocation.type) ? 'OUT' : 'INTERNAL',
    quantity: m.quantity.toString(),
    uomSymbol: m.uom.symbol,
    baseQuantity: m.baseQuantity.toString(),
    baseUomSymbol: m.product.baseUom.symbol,
    operationId: m.operationId,
    operationNumber: m.operation.documentNumber,
    operationType: m.operation.type,
    lotId: m.lotId,
    lotNumberSnapshot: m.lotNumberSnapshot,
    ownerName: m.owner?.name ?? null,
    packageNumber: m.package?.number ?? null,
    resultPackageNumber: m.resultPackage?.number ?? null,
    unitCost: m.unitCost.toFixed(2),
    totalValue: m.totalValue.toFixed(2),
  };
}
