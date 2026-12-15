"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.StockOperationsRepository = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const date_range_1 = require("../../common/date-range");
const inventory_constants_1 = require("./inventory.constants");
const operation_dashboard_1 = require("./operation-dashboard");
const listInclude = {
    sourceLocation: { select: { code: true } },
    destinationLocation: { select: { code: true } },
    partner: { select: { name: true } },
    salesOrder: { select: { documentNumber: true } },
    purchaseOrder: { select: { documentNumber: true } },
    _count: { select: { lines: true } },
};
const refSelect = { id: true, documentNumber: true, status: true, type: true };
const detailInclude = {
    ...listInclude,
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
    operationType: { select: { id: true, createBackorder: true } },
    createdBy: { select: { fullName: true } },
    validatedBy: { select: { fullName: true } },
    journalEntry: { select: { entryNumber: true } },
    lines: {
        orderBy: { sequence: 'asc' },
        include: {
            product: { select: { name: true, internalReference: true, trackingMethod: true, useExpirationDate: true, baseUom: { select: { symbol: true, conversionFactor: true } } } },
            uom: { select: { symbol: true, conversionFactor: true } },
            reservation: { select: { status: true, baseQuantity: true } },
            movement: { select: { baseQuantity: true, sourceLocationId: true, unitCost: true, totalValue: true } },
            lot: { select: { id: true, lotNumber: true } },
        },
    },
};
const movementInclude = {
    product: { select: { name: true, internalReference: true, baseUom: { select: { symbol: true } } } },
    uom: { select: { symbol: true } },
    sourceLocation: { select: { code: true } },
    destinationLocation: { select: { code: true } },
    operation: { select: { documentNumber: true, type: true } },
    lot: { select: { id: true, lotNumber: true } },
};
let StockOperationsRepository = class StockOperationsRepository {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async generateDocumentNumber(tx, tenantId, companyId, type, customPrefix) {
        const { sequenceType, prefix: defaultPrefix } = inventory_constants_1.OPERATION_SEQUENCE[type];
        const prefix = customPrefix?.trim() || defaultPrefix;
        const effectiveSeqType = customPrefix
            ? `OP_${customPrefix.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 45).toUpperCase()}`
            : sequenceType;
        const year = (0, date_range_1.jakartaDay)().getUTCFullYear();
        const seq = await tx.companyDocumentSequence.upsert({
            where: { companyId_type_year: { companyId, type: effectiveSeqType, year } },
            create: { tenantId, companyId, type: effectiveSeqType, year, lastNumber: 1 },
            update: { lastNumber: { increment: 1 } },
        });
        return `${prefix}/${year}/${String(seq.lastNumber).padStart(6, '0')}`;
    }
    async findDetail(db, tenantId, companyId, id) {
        const op = await db.stockOperation.findFirst({ where: { id, tenantId, companyId }, include: detailInclude });
        if (!op)
            return null;
        let backorderPolicy = op.operationType?.createBackorder ?? null;
        if (!backorderPolicy) {
            const cfg = await db.operationTypeConfig.findFirst({
                where: { companyId, type: op.type, isActive: true, ...(op.warehouseId ? { warehouseId: op.warehouseId } : {}) },
                orderBy: [{ sequence: 'asc' }],
                select: { createBackorder: true },
            });
            backorderPolicy = cfg?.createBackorder ?? 'ASK';
        }
        return this.toDetailDto(op, backorderPolicy);
    }
    async findMany(tenantId, companyId, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 20;
        const startOfToday = (0, operation_dashboard_1.startOfDay)();
        const bucketRange = q.scheduleBucket ? (0, operation_dashboard_1.scheduleBucketRange)(q.scheduleBucket, startOfToday) : null;
        const where = {
            tenantId,
            companyId,
            ...(q.type ? { type: q.type } : {}),
            ...(q.operationTypeId ? { operationTypeId: q.operationTypeId } : {}),
            ...(q.status ? { status: q.status } : {}),
            ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
            ...(q.late ? { scheduledDate: { lt: startOfToday }, status: { in: ['DRAFT', 'READY'] } } : {}),
            ...(q.backorders ? { backorderOfId: { not: null }, status: { in: ['DRAFT', 'READY'] } } : {}),
            ...(bucketRange ? { scheduledDate: bucketRange, status: { in: ['DRAFT', 'READY'] } } : {}),
            ...(q.returnOfId ? { returnOfId: q.returnOfId } : {}),
            ...(q.salesOrderId ? { salesOrderId: q.salesOrderId } : {}),
            ...(q.purchaseOrderId ? { purchaseOrderId: q.purchaseOrderId } : {}),
            ...(q.productId ? { lines: { some: { productId: q.productId } } } : {}),
            ...(q.search
                ? {
                    OR: [
                        { documentNumber: { contains: q.search, mode: 'insensitive' } },
                        { partner: { name: { contains: q.search, mode: 'insensitive' } } },
                        { salesOrder: { documentNumber: { contains: q.search, mode: 'insensitive' } } },
                        { purchaseOrder: { documentNumber: { contains: q.search, mode: 'insensitive' } } },
                    ],
                }
                : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.stockOperation.count({ where }),
            this.prisma.stockOperation.findMany({
                where,
                include: listInclude,
                orderBy: [{ scheduledDate: 'desc' }, { createdAt: 'desc' }],
                skip: (page - 1) * limit,
                take: limit,
            }),
        ]);
        return { items: rows.map((r) => this.toListDto(r)), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }
    async linkedSummary(tenantId, companyId, link) {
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
    async findMovements(tenantId, companyId, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 50;
        const and = [];
        if (q.locationId)
            and.push({ OR: [{ sourceLocationId: q.locationId }, { destinationLocationId: q.locationId }] });
        if (q.warehouseId) {
            and.push({ OR: [{ sourceLocation: { warehouseId: q.warehouseId } }, { destinationLocation: { warehouseId: q.warehouseId } }] });
        }
        const where = {
            tenantId,
            companyId,
            ...(q.productId ? { productId: q.productId } : {}),
            ...(q.operationId ? { operationId: q.operationId } : {}),
            ...(q.dateFrom || q.dateTo
                ? { effectiveAt: { ...(q.dateFrom ? { gte: (0, date_range_1.startOfLocalDay)(q.dateFrom) } : {}), ...(q.dateTo ? { lte: (0, date_range_1.endOfLocalDay)(q.dateTo) } : {}) } }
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
        return { items: rows.map((m) => toMovementDto(m)), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }
    async recentMovements(tenantId, companyId, take) {
        const rows = await this.prisma.stockMovement.findMany({
            where: { tenantId, companyId },
            include: movementInclude,
            orderBy: { effectiveAt: 'desc' },
            take,
        });
        return rows.map((m) => toMovementDto(m));
    }
    toListDto(op) {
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
            originDocumentNumber: op.salesOrder?.documentNumber ?? op.purchaseOrder?.documentNumber ?? op.origin ?? null,
            origin: op.origin ?? null,
            returnOfId: op.returnOfId ?? null,
            scheduledDate: op.scheduledDate.toISOString(),
            validatedAt: op.validatedAt?.toISOString() ?? null,
            lineCount: op._count.lines,
            isWaiting: op.status === 'DRAFT' && op.reservationRequestedAt !== null,
            createdAt: op.createdAt.toISOString(),
        };
    }
    toDetailDto(op, backorderPolicy = 'ASK') {
        const returnedByLine = new Map();
        for (const ret of op.returns) {
            if (ret.status === 'CANCELLED')
                continue;
            for (const rl of ret.lines) {
                if (!rl.returnOfLineId)
                    continue;
                const qty = ret.status === 'DONE' ? rl.doneQuantity : rl.plannedQuantity;
                returnedByLine.set(rl.returnOfLineId, (returnedByLine.get(rl.returnOfLineId) ?? new client_1.Prisma.Decimal(0)).add(qty));
            }
        }
        return {
            ...this.toListDto(op),
            warehouseId: op.warehouseId,
            operationTypeId: op.operationTypeId ?? null,
            backorderPolicy,
            partnerId: op.partnerId,
            purchaseOrderId: op.purchaseOrderId,
            salesOrderId: op.salesOrderId,
            origin: op.origin ?? null,
            returnOfId: op.returnOfId ?? null,
            returnOf: op.returnOf ?? null,
            returns: op.returns.map((r) => ({ id: r.id, documentNumber: r.documentNumber, status: r.status, type: r.type })),
            chainedPredecessorId: op.chainedPredecessorId ?? null,
            chainedPredecessor: op.chainedPredecessor ?? null,
            chainedSuccessors: op.chainedSuccessors ?? [],
            stepNumber: op.stepNumber ?? 1,
            totalSteps: op.totalSteps ?? 1,
            backorderOf: op.backorderOf ?? null,
            backorders: op.backorders,
            adjustmentReason: op.adjustmentReason,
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
                .reduce((acc, l) => acc.add(l.movement?.totalValue ?? 0), new client_1.Prisma.Decimal(0))
                .toFixed(2),
            lines: op.lines.map((l) => {
                const reserved = l.reservation?.status === 'ACTIVE'
                    ? (0, inventory_constants_1.fromBaseQuantity)(l.reservation.baseQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor)
                    : new client_1.Prisma.Decimal(0);
                let posted = null;
                if (l.movement) {
                    const outgoing = op.type === 'ADJUSTMENT' && l.movement.sourceLocationId === op.destinationLocationId;
                    posted = (outgoing ? l.movement.baseQuantity.neg() : l.movement.baseQuantity).toString();
                }
                return {
                    id: l.id,
                    sequence: l.sequence,
                    productId: l.productId,
                    productName: l.product.name,
                    productSku: l.product.internalReference,
                    uomId: l.uomId,
                    uomSymbol: l.uom.symbol,
                    plannedQuantity: l.plannedQuantity.toString(),
                    doneQuantity: l.doneQuantity.toString(),
                    countedQuantity: l.countedQuantity?.toString() ?? null,
                    reservedQuantity: reserved.toString(),
                    postedBaseQuantity: posted,
                    baseUomSymbol: l.product.baseUom.symbol,
                    purchaseOrderLineId: l.purchaseOrderLineId,
                    salesOrderLineId: l.salesOrderLineId,
                    returnOfLineId: l.returnOfLineId,
                    returnedQuantity: (returnedByLine.get(l.id) ?? new client_1.Prisma.Decimal(0)).toString(),
                    trackingMethod: l.product.trackingMethod,
                    useExpirationDate: l.product.useExpirationDate,
                    lotId: l.lotId,
                    lotNumberSnapshot: l.lotNumberSnapshot,
                    destinationLocationId: l.destinationLocationId ?? null,
                    unitCost: l.movement ? l.movement.unitCost.toFixed(2) : null,
                    totalValue: l.movement ? l.movement.totalValue.toFixed(2) : null,
                };
            }),
        };
    }
};
exports.StockOperationsRepository = StockOperationsRepository;
exports.StockOperationsRepository = StockOperationsRepository = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], StockOperationsRepository);
function toMovementDto(m) {
    return {
        id: m.id,
        effectiveAt: m.effectiveAt.toISOString(),
        productId: m.productId,
        productName: m.product.name,
        productSku: m.product.internalReference,
        sourceLocationCode: m.sourceLocation.code,
        destinationLocationCode: m.destinationLocation.code,
        quantity: m.quantity.toString(),
        uomSymbol: m.uom.symbol,
        baseQuantity: m.baseQuantity.toString(),
        baseUomSymbol: m.product.baseUom.symbol,
        operationId: m.operationId,
        operationNumber: m.operation.documentNumber,
        operationType: m.operation.type,
        lotId: m.lotId,
        lotNumberSnapshot: m.lotNumberSnapshot,
        unitCost: m.unitCost.toFixed(2),
        totalValue: m.totalValue.toFixed(2),
    };
}
//# sourceMappingURL=stock-operations.repository.js.map