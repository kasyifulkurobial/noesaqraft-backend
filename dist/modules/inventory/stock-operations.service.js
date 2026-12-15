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
var StockOperationsService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.StockOperationsService = void 0;
exports.reservationDue = reservationDue;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const posting_hooks_service_1 = require("../../core/events/posting-hooks.service");
const domain_events_service_1 = require("../../core/events/domain-events.service");
const audit_service_1 = require("../../core/audit/audit.service");
const stock_ledger_repository_1 = require("./stock-ledger.repository");
const stock_operations_repository_1 = require("./stock-operations.repository");
const warehouses_service_1 = require("./warehouses.service");
const inventory_valuation_service_1 = require("./inventory-valuation.service");
const lot_fefo_service_1 = require("./lot-fefo.service");
const putaway_rules_service_1 = require("./putaway-rules.service");
const inventory_constants_1 = require("./inventory.constants");
const CONCURRENCY_MESSAGE = 'Concurrency conflict: the document was changed by another user. Reload and try again.';
const TX_OPTIONS = { timeout: 20000, maxWait: 10000 };
const OUTGOING_TYPES = ['DELIVERY', 'INTERNAL_TRANSFER'];
function reservationDue(config, scheduledDate, now) {
    const method = config?.reservationMethod ?? 'AT_CONFIRM';
    if (method === 'AT_CONFIRM')
        return true;
    if (method === 'MANUAL')
        return false;
    return scheduledDate.getTime() - (config?.reservationDaysBefore ?? 0) * 86_400_000 <= now.getTime();
}
function routeSteps(kind, wh, locations) {
    const stock = wh.stockLocationId;
    if (!stock)
        return null;
    if (kind === 'sales') {
        const customer = locations.destinationLocationId;
        if (wh.deliverySteps === 'pick_ship' && wh.outputLocationId) {
            return [
                { type: 'INTERNAL_TRANSFER', from: stock, to: wh.outputLocationId, label: 'Pick' },
                { type: 'DELIVERY', from: wh.outputLocationId, to: customer, label: 'Pengiriman pelanggan' },
            ];
        }
        if (wh.deliverySteps === 'pick_pack_ship' && wh.packingLocationId && wh.outputLocationId) {
            return [
                { type: 'INTERNAL_TRANSFER', from: stock, to: wh.packingLocationId, label: 'Pick' },
                { type: 'INTERNAL_TRANSFER', from: wh.packingLocationId, to: wh.outputLocationId, label: 'Pack' },
                { type: 'DELIVERY', from: wh.outputLocationId, to: customer, label: 'Pengiriman pelanggan' },
            ];
        }
        return null;
    }
    const supplier = locations.sourceLocationId;
    if (wh.receptionSteps === 'two_steps' && wh.inputLocationId) {
        return [
            { type: 'RECEIPT', from: supplier, to: wh.inputLocationId, label: 'Penerimaan' },
            { type: 'INTERNAL_TRANSFER', from: wh.inputLocationId, to: stock, label: 'Simpan ke gudang' },
        ];
    }
    if (wh.receptionSteps === 'three_steps' && wh.inputLocationId && wh.qualityLocationId) {
        return [
            { type: 'RECEIPT', from: supplier, to: wh.inputLocationId, label: 'Penerimaan' },
            { type: 'INTERNAL_TRANSFER', from: wh.inputLocationId, to: wh.qualityLocationId, label: 'Kontrol kualitas' },
            { type: 'INTERNAL_TRANSFER', from: wh.qualityLocationId, to: stock, label: 'Simpan ke gudang' },
        ];
    }
    return null;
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
};
let StockOperationsService = StockOperationsService_1 = class StockOperationsService {
    prisma;
    audit;
    repo;
    ledger;
    warehouses;
    valuation;
    hooks;
    fefo;
    events;
    putaway;
    logger = new common_1.Logger(StockOperationsService_1.name);
    constructor(prisma, audit, repo, ledger, warehouses, valuation, hooks, fefo, events, putaway) {
        this.prisma = prisma;
        this.audit = audit;
        this.repo = repo;
        this.ledger = ledger;
        this.warehouses = warehouses;
        this.valuation = valuation;
        this.hooks = hooks;
        this.fefo = fefo;
        this.events = events;
        this.putaway = putaway;
    }
    async getOperation(actor, id) {
        const op = await this.repo.findDetail(this.prisma, actor.tenantId, actor.companyId, id);
        if (!op)
            throw new common_1.NotFoundException('Stock operation not found');
        return op;
    }
    async getOperationType(actor, id) {
        const op = await this.prisma.stockOperation.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            select: { type: true },
        });
        if (!op)
            throw new common_1.NotFoundException('Stock operation not found');
        return op.type;
    }
    listOperations(actor, q) {
        return this.repo.findMany(actor.tenantId, actor.companyId, q);
    }
    async create(actor, dto) {
        const { tenantId, companyId } = actor;
        if (dto.type === 'ADJUSTMENT' && !dto.adjustmentReason) {
            throw new common_1.BadRequestException('An adjustment reason is required');
        }
        const locations = await this.warehouses.resolveOperationLocations(this.prisma, tenantId, companyId, dto.type, dto);
        const partnerId = await this.resolvePartner(tenantId, companyId, dto.partnerId);
        const lines = await this.buildLines(tenantId, companyId, dto.type, dto.lines);
        const id = await this.prisma.$transaction(async (tx) => {
            let opConfig = null;
            if (dto.operationTypeId) {
                opConfig = await tx.operationTypeConfig.findFirst({
                    where: { id: dto.operationTypeId, tenantId, companyId, type: dto.type, isActive: true },
                    select: { id: true, sequencePrefix: true },
                });
                if (!opConfig)
                    throw new common_1.BadRequestException('Selected operation type not found or does not match operation type');
            }
            else {
                opConfig = await tx.operationTypeConfig.findFirst({
                    where: {
                        companyId,
                        type: dto.type,
                        isActive: true,
                        ...(locations.warehouseId ? { warehouseId: locations.warehouseId } : {}),
                    },
                    orderBy: [{ sequence: 'asc' }],
                    select: { id: true, sequencePrefix: true },
                });
            }
            const documentNumber = await this.repo.generateDocumentNumber(tx, tenantId, companyId, dto.type, opConfig?.sequencePrefix);
            const op = await tx.stockOperation.create({
                data: {
                    tenantId,
                    companyId,
                    documentNumber,
                    type: dto.type,
                    operationTypeId: opConfig?.id ?? null,
                    ...locations,
                    partnerId,
                    adjustmentReason: dto.type === 'ADJUSTMENT' ? dto.adjustmentReason : null,
                    scheduledDate: dto.scheduledDate ? new Date(dto.scheduledDate) : new Date(),
                    notes: dto.notes?.trim() || null,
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
    async update(actor, id, dto) {
        const { tenantId, companyId } = actor;
        const existing = await this.prisma.stockOperation.findFirst({ where: { id, tenantId, companyId } });
        if (!existing)
            throw new common_1.NotFoundException('Stock operation not found');
        if (existing.status !== 'DRAFT') {
            throw new common_1.BadRequestException(existing.status === 'READY'
                ? 'The operation is Ready. Unreserve it first to edit it.'
                : `An operation with status ${existing.status} cannot be edited`);
        }
        if (existing.version !== dto.version)
            throw new common_1.ConflictException(CONCURRENCY_MESSAGE);
        if (dto.lines && (existing.salesOrderId || existing.purchaseOrderId)) {
            throw new common_1.BadRequestException('Operation lines that come from an order cannot be changed. Enter the done quantities on validation.');
        }
        let locations;
        if (dto.sourceLocationId || dto.destinationLocationId) {
            locations = await this.warehouses.resolveOperationLocations(this.prisma, tenantId, companyId, existing.type, {
                sourceLocationId: dto.sourceLocationId ?? existing.sourceLocationId,
                destinationLocationId: dto.destinationLocationId ?? existing.destinationLocationId,
            });
        }
        const partnerId = dto.partnerId !== undefined ? await this.resolvePartner(tenantId, companyId, dto.partnerId) : undefined;
        const lines = dto.lines ? await this.buildLines(tenantId, companyId, existing.type, dto.lines) : undefined;
        await this.prisma.$transaction(async (tx) => {
            await tx.stockReservation.deleteMany({ where: { operationLine: { operationId: id } } });
            await tx.stockOperationLine.updateMany({ where: { operationId: id, sourceLocationId: { not: null } }, data: { sourceLocationId: null } });
            const res = await tx.stockOperation.updateMany({
                where: { id, companyId, version: dto.version, status: 'DRAFT' },
                data: {
                    reservationRequestedAt: null,
                    ...(locations ?? {}),
                    partnerId,
                    scheduledDate: dto.scheduledDate ? new Date(dto.scheduledDate) : undefined,
                    adjustmentReason: existing.type === 'ADJUSTMENT' ? dto.adjustmentReason : undefined,
                    notes: dto.notes !== undefined ? dto.notes?.trim() || null : undefined,
                    version: { increment: 1 },
                },
            });
            if (res.count === 0)
                throw new common_1.ConflictException(CONCURRENCY_MESSAGE);
            if (lines) {
                await tx.stockOperationLine.deleteMany({ where: { operationId: id } });
                await tx.stockOperationLine.createMany({ data: lines.map((l) => ({ ...l, operationId: id })) });
            }
        });
        await this.log(actor, 'inventory.operation.updated', id, { documentNumber: existing.documentNumber });
        return this.getOperation(actor, id);
    }
    async markReady(actor, id, version) {
        const { companyId } = actor;
        const outcome = await this.prisma.$transaction(async (tx) => {
            const op = await this.lockAndLoad(tx, actor, id, version);
            if (op.status !== 'DRAFT')
                throw new common_1.BadRequestException('Only DRAFT operations can be marked as ready');
            const { complete } = await this.reserveLines(tx, actor, id);
            await this.bumpStatus(tx, id, companyId, version, ['DRAFT'], complete ? { status: 'READY', reservationRequestedAt: null } : { reservationRequestedAt: new Date() });
            return { documentNumber: op.documentNumber, complete };
        }, TX_OPTIONS);
        await this.log(actor, outcome.complete ? 'inventory.operation.ready' : 'inventory.operation.waiting', id, { documentNumber: outcome.documentNumber });
        return this.getOperation(actor, id);
    }
    async unreserve(actor, id, version) {
        const outcome = await this.prisma.$transaction(async (tx) => {
            const op = await this.lockAndLoad(tx, actor, id, version);
            if (op.status !== 'READY' && op.status !== 'DRAFT')
                throw new common_1.BadRequestException('Only READY or waiting operations can be unreserved');
            const reserved = await tx.stockReservation.count({ where: { operationLine: { operationId: id }, status: 'ACTIVE' } });
            if (op.status === 'DRAFT' && reserved === 0 && !op.reservationRequestedAt)
                throw new common_1.BadRequestException('Nothing is reserved on this operation');
            await this.releaseReservations(tx, id, 'RELEASED');
            await this.bumpStatus(tx, id, actor.companyId, version, ['READY', 'DRAFT'], { status: 'DRAFT', reservationRequestedAt: null });
            return { documentNumber: op.documentNumber, locationId: op.sourceLocationId, productIds: Array.from(new Set(op.lines.map((l) => l.productId))) };
        }, TX_OPTIONS);
        await this.log(actor, 'inventory.operation.unreserved', id, { documentNumber: outcome.documentNumber });
        await this.assignWaiting(actor, [outcome.locationId], outcome.productIds);
        return this.getOperation(actor, id);
    }
    async reserveLines(tx, actor, operationId) {
        const { tenantId, companyId } = actor;
        const op = await tx.stockOperation.findUniqueOrThrow({
            where: { id: operationId },
            include: { lines: { include: postingLineInclude, orderBy: [{ sequence: 'asc' }, { id: 'asc' }] } },
        });
        if (!OUTGOING_TYPES.includes(op.type))
            return { complete: true, partsOf: new Map() };
        const productIds = Array.from(new Set(op.lines.map((l) => l.productId)));
        await this.ledger.lockProducts(tx, companyId, productIds);
        await tx.stockReservation.deleteMany({ where: { operationLine: { operationId } } });
        const [onHand, reservedByOthers] = await Promise.all([
            this.ledger.onHandAtLocation(tx, companyId, op.sourceLocationId, productIds),
            this.ledger.reservedAtLocation(tx, companyId, op.sourceLocationId, productIds, operationId),
        ]);
        const remaining = new Map(productIds.map((p) => [p, client_1.Prisma.Decimal.max(inventory_constants_1.ZERO, (onHand.get(p) ?? inventory_constants_1.ZERO).sub(reservedByOthers.get(p) ?? inventory_constants_1.ZERO))]));
        const taken = new Map();
        const takenAt = new Map();
        const plans = [];
        let complete = true;
        for (const line of op.lines) {
            const need = (0, inventory_constants_1.toBaseQuantity)(line.plannedQuantity, line.uom.conversionFactor, line.product.baseUom.conversionFactor);
            const room = remaining.get(line.productId) ?? inventory_constants_1.ZERO;
            let parts;
            if (line.product.trackingMethod === 'NONE' || line.lotId) {
                const take = client_1.Prisma.Decimal.min(need, room);
                const pieces = await this.piecesFromLocations(tx, companyId, op.sourceLocationId, line.productId, line.lotId ?? null, take, operationId, line.lotId ? taken : takenAt);
                const got = pieces.reduce((sum, x) => sum.add(x.base), inventory_constants_1.ZERO);
                remaining.set(line.productId, room.sub(got));
                const lot = line.lotId ? { lotId: line.lotId, lotNumber: line.lotNumberSnapshot ?? line.lot?.lotNumber ?? null } : { lotId: null, lotNumber: null };
                if (pieces.length <= 1) {
                    parts = [{ ...lot, locationId: pieces[0]?.locationId ?? null, need, reserve: got }];
                }
                else {
                    parts = pieces.map((x) => ({ ...lot, locationId: x.locationId, need: x.base, reserve: x.base }));
                    if (need.gt(got))
                        parts.push({ ...lot, locationId: null, need: need.sub(got), reserve: inventory_constants_1.ZERO });
                }
            }
            else {
                const want = client_1.Prisma.Decimal.min(need, room);
                const { picks } = want.gt(0)
                    ? await this.fefo.autoPick(tx, actor, line.productId, op.sourceLocationId, want, line.product.trackingMethod === 'SERIAL', { excludeOperationId: operationId, taken })
                    : { picks: [] };
                let got = inventory_constants_1.ZERO;
                parts = picks.map((x) => {
                    got = got.add(x.base);
                    taken.set((0, lot_fefo_service_1.lotAtKey)(x.lotId, x.locationId), (taken.get((0, lot_fefo_service_1.lotAtKey)(x.lotId, x.locationId)) ?? inventory_constants_1.ZERO).add(x.base));
                    return { lotId: x.lotId, lotNumber: x.lotNumber, locationId: x.locationId, need: x.base, reserve: x.base };
                });
                remaining.set(line.productId, room.sub(got));
                const rest = need.sub(got);
                if (rest.gt(0) || parts.length === 0)
                    parts.push({ lotId: null, lotNumber: null, locationId: null, need: rest, reserve: inventory_constants_1.ZERO });
            }
            if (parts.some((x) => x.reserve.lt(x.need)))
                complete = false;
            plans.push({ line, parts });
        }
        const pinnedOf = (locationId) => (locationId && locationId !== op.sourceLocationId ? locationId : null);
        const split = plans.some((x) => x.parts.length > 1 || (x.parts[0].lotId && x.parts[0].lotId !== x.line.lotId));
        let sequence = 1;
        const partsOf = new Map();
        for (const { line, parts } of plans) {
            const lineFactor = line.uom.conversionFactor;
            const baseFactor = line.product.baseUom.conversionFactor;
            let allocated = inventory_constants_1.ZERO;
            const ids = [];
            for (let i = 0; i < parts.length; i++) {
                const part = parts[i];
                const isLast = i === parts.length - 1;
                const planned = parts.length === 1 ? line.plannedQuantity : isLast ? line.plannedQuantity.sub(allocated) : (0, inventory_constants_1.fromBaseQuantity)(part.need, lineFactor, baseFactor);
                allocated = allocated.add(planned);
                const lotData = part.lotId ? { lotId: part.lotId, lotNumberSnapshot: part.lotNumber } : { lotId: null, lotNumberSnapshot: null };
                const pinned = pinnedOf(part.locationId);
                let lineId;
                if (i === 0) {
                    lineId = line.id;
                    if (split || parts.length > 1) {
                        await tx.stockOperationLine.update({
                            where: { id: line.id },
                            data: { sequence: sequence++, plannedQuantity: planned, sourceLocationId: pinned, ...(op.returnOfId ? { doneQuantity: planned } : {}), ...(part.lotId || parts.length > 1 ? lotData : {}) },
                        });
                    }
                    else if ((line.sourceLocationId ?? null) !== pinned) {
                        await tx.stockOperationLine.update({ where: { id: line.id }, data: { sourceLocationId: pinned } });
                    }
                }
                else {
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
                            returnOfLineId: line.returnOfLineId,
                            ...(op.returnOfId ? { doneQuantity: planned } : {}),
                            sourceLocationId: pinned,
                            ...lotData,
                        },
                        select: { id: true },
                    });
                    lineId = created.id;
                }
                ids.push(lineId);
                if (part.reserve.gt(0)) {
                    await tx.stockReservation.create({
                        data: { tenantId, companyId, operationLineId: lineId, productId: line.productId, locationId: part.locationId ?? op.sourceLocationId, lotId: part.lotId, baseQuantity: part.reserve },
                    });
                }
            }
            partsOf.set(line.id, ids);
        }
        return { complete, partsOf };
    }
    async assignWaiting(actor, locationIds, productIds) {
        if (locationIds.length === 0 || productIds.length === 0)
            return;
        try {
            locationIds = await this.ledger.withAncestors(this.prisma, actor.companyId, locationIds);
            const waiting = await this.prisma.stockOperation.findMany({
                where: {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    status: 'DRAFT',
                    type: { in: OUTGOING_TYPES },
                    reservationRequestedAt: { not: null },
                    sourceLocationId: { in: locationIds },
                    lines: { some: { productId: { in: productIds } } },
                },
                orderBy: [{ reservationRequestedAt: 'asc' }, { createdAt: 'asc' }],
                select: { id: true },
                take: 50,
            });
            for (const w of waiting) {
                await this.prisma.$transaction(async (tx) => {
                    await this.ledger.lockOperation(tx, actor.tenantId, actor.companyId, w.id);
                    const op = await tx.stockOperation.findFirst({ where: { id: w.id, companyId: actor.companyId, status: 'DRAFT', reservationRequestedAt: { not: null } }, select: { id: true } });
                    if (!op)
                        return;
                    const heldBefore = (await tx.stockReservation.aggregate({ where: { operationLine: { operationId: w.id }, status: 'ACTIVE' }, _sum: { baseQuantity: true } }))._sum.baseQuantity ?? inventory_constants_1.ZERO;
                    const { complete } = await this.reserveLines(tx, actor, w.id);
                    const heldAfter = (await tx.stockReservation.aggregate({ where: { operationLine: { operationId: w.id }, status: 'ACTIVE' }, _sum: { baseQuantity: true } }))._sum.baseQuantity ?? inventory_constants_1.ZERO;
                    if (complete || !heldAfter.equals(heldBefore)) {
                        await tx.stockOperation.update({
                            where: { id: w.id },
                            data: complete ? { status: 'READY', reservationRequestedAt: null, version: { increment: 1 } } : { version: { increment: 1 } },
                        });
                    }
                }, TX_OPTIONS).catch((err) => this.logger.warn(`Could not reserve waiting operation ${w.id}: ${err instanceof Error ? err.message : String(err)}`));
            }
        }
        catch (err) {
            this.logger.warn(`Could not look for waiting operations: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    async validate(actor, id, dto) {
        const { tenantId, companyId } = actor;
        let outcome;
        try {
            outcome = await this.prisma.$transaction(async (tx) => {
                let op = await this.lockAndLoad(tx, actor, id, dto.version);
                if (op.status !== 'DRAFT' && op.status !== 'READY') {
                    throw new common_1.ConflictException(`Operation ${op.documentNumber} is already ${op.status} and cannot be validated again`);
                }
                let splitOf = null;
                const outgoing = OUTGOING_TYPES.includes(op.type);
                const nothingTyped = (dto.lines ?? []).length === 0;
                const reserveCount = outgoing ? await tx.stockReservation.count({ where: { operationLine: { operationId: op.id }, status: 'ACTIVE' } }) : 0;
                if (outgoing && ((nothingTyped && reserveCount === 0) || (op.lines.some((l) => !l.sourceLocationId) && (await this.ledger.subtreeIds(tx, companyId, op.sourceLocationId)).length > 1))) {
                    splitOf = (await this.reserveLines(tx, actor, op.id)).partsOf;
                    op = await this.lockAndLoad(tx, actor, id, dto.version);
                }
                const reservedOf = new Map();
                if (outgoing) {
                    for (const r of await tx.stockReservation.findMany({ where: { operationLine: { operationId: op.id }, status: 'ACTIVE' }, select: { operationLineId: true, baseQuantity: true } })) {
                        reservedOf.set(r.operationLineId, (reservedOf.get(r.operationLineId) ?? inventory_constants_1.ZERO).add(r.baseQuantity));
                    }
                }
                const defaultDone = (line) => op.type === 'ADJUSTMENT'
                    ? line.doneQuantity
                    : (0, inventory_constants_1.roundToPrecision)(outgoing ? (0, inventory_constants_1.fromBaseQuantity)(reservedOf.get(line.id) ?? inventory_constants_1.ZERO, line.uom.conversionFactor, line.product.baseUom.conversionFactor) : line.plannedQuantity, line.uom.roundingPrecision);
                const lineOverrides = new Map();
                for (const l of dto.lines ?? []) {
                    const target = op.lines.find((line) => line.id === l.lineId);
                    if (!target) {
                        throw new common_1.BadRequestException('Operation line not found on this document');
                    }
                    if (op.returnOfId && new client_1.Prisma.Decimal(l.doneQuantity).gt(target.plannedQuantity)) {
                        throw new common_1.BadRequestException(`A return cannot return more than it was created for (${target.plannedQuantity.toString()})`);
                    }
                    const override = { doneQuantity: (0, inventory_constants_1.roundToPrecision)(new client_1.Prisma.Decimal(l.doneQuantity), target.uom.roundingPrecision), lotId: l.lotId, lotNumber: l.lotNumber, expirationDate: l.expirationDate };
                    const parts = splitOf?.get(l.lineId);
                    if (parts && parts.length > 1) {
                        let left = override.doneQuantity;
                        parts.forEach((partId, i) => {
                            const part = op.lines.find((x) => x.id === partId);
                            const room = i === parts.length - 1 ? left : client_1.Prisma.Decimal.min(left, part?.plannedQuantity ?? left);
                            lineOverrides.set(partId, { ...override, doneQuantity: room, ...(i === 0 ? {} : { lotId: undefined, lotNumber: undefined }) });
                            left = left.sub(room);
                        });
                    }
                    else {
                        lineOverrides.set(l.lineId, override);
                    }
                }
                await this.ledger.lockProducts(tx, companyId, op.lines.map((l) => l.productId));
                const movements = [];
                const doneByLine = new Map();
                const lineLotUpdates = new Map();
                const now = new Date();
                const expiredLots = [];
                const lotDemand = new Map();
                const putawayPending = new Map();
                const putawayByLine = new Map();
                const typeConfig = op.type === 'RECEIPT' && !op.returnOfId
                    ? await tx.operationTypeConfig.findFirst({ where: { companyId, type: op.type, isActive: true, ...(op.warehouseId ? { warehouseId: op.warehouseId } : {}) }, orderBy: [{ sequence: 'asc' }] })
                    : null;
                const createdLots = new Set();
                const incomingSerials = new Set();
                const resolveLotForLine = async (line, quantity, isOutgoing, overrideLotId, overrideLotNumber, overrideExpDate, fromLocationId = op.sourceLocationId) => {
                    if (line.product.trackingMethod === 'NONE')
                        return null;
                    const targetLotId = overrideLotId ?? line.lotId ?? null;
                    const targetLotNumber = (overrideLotNumber ?? line.lotNumberSnapshot)?.trim() || null;
                    if (!targetLotId && !targetLotNumber) {
                        throw new common_1.BadRequestException(`Lot / Serial number is required for tracked product "${line.product.name}" (${line.product.trackingMethod})`);
                    }
                    if (line.product.trackingMethod === 'SERIAL' && (0, inventory_constants_1.toBaseQuantity)(quantity, line.uom.conversionFactor, line.product.baseUom.conversionFactor).gt(1)) {
                        throw new common_1.BadRequestException(`Serial-numbered product "${line.product.name}" cannot have done quantity greater than 1 per line`);
                    }
                    let lot = targetLotId
                        ? await tx.lotSerial.findFirst({ where: { id: targetLotId, tenantId, companyId, productId: line.productId } })
                        : await tx.lotSerial.findUnique({
                            where: { companyId_productId_lotNumber: { companyId, productId: line.productId, lotNumber: targetLotNumber } },
                        });
                    if (lot && !isOutgoing && line.product.trackingMethod === 'SERIAL') {
                        const [onHand] = await tx.$queryRaw `
              SELECT SUM(CASE WHEN dl.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END)
                   - SUM(CASE WHEN sl.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END) AS qty
              FROM mod_inventory_movements m
              JOIN mod_inventory_locations dl ON dl.id = m."destinationLocationId"
              JOIN mod_inventory_locations sl ON sl.id = m."sourceLocationId"
              WHERE m."companyId" = ${companyId} AND m."lotId" = ${lot.id}`;
                        if (new client_1.Prisma.Decimal(onHand?.qty ?? 0).gt(0)) {
                            throw new common_1.BadRequestException(`Serial "${lot.lotNumber}" of "${line.product.name}" is already in stock`);
                        }
                    }
                    if (typeConfig && !isOutgoing) {
                        if (lot && !createdLots.has(lot.id) && !typeConfig.useExistingLots) {
                            throw new common_1.BadRequestException(`Operation type "${typeConfig.name}" does not use existing lots: "${lot.lotNumber}" of "${line.product.name}" already exists, enter a new lot number`);
                        }
                        if (!lot && !typeConfig.useCreateLots) {
                            throw new common_1.BadRequestException(`Operation type "${typeConfig.name}" does not create lots: "${targetLotNumber || targetLotId}" of "${line.product.name}" has to be an existing lot`);
                        }
                    }
                    if (!lot) {
                        if (isOutgoing) {
                            throw new common_1.BadRequestException(`Lot/Serial "${targetLotNumber || targetLotId}" not found in inventory for "${line.product.name}"`);
                        }
                        let expirationDate = null;
                        let useDate = null;
                        let removalDate = null;
                        let alertDate = null;
                        if (overrideExpDate) {
                            expirationDate = new Date(overrideExpDate);
                        }
                        else if (line.product.useExpirationDate && line.product.expirationTimeDays) {
                            expirationDate = new Date(now.getTime() + line.product.expirationTimeDays * 86400000);
                        }
                        ({ useDate, removalDate, alertDate } = (0, inventory_constants_1.lotDatesFor)(line.product, expirationDate));
                        lot = await tx.lotSerial.create({
                            data: {
                                tenantId,
                                companyId,
                                productId: line.productId,
                                lotNumber: targetLotNumber,
                                expirationDate,
                                useDate,
                                removalDate,
                                alertDate,
                            },
                        });
                        createdLots.add(lot.id);
                    }
                    if (isOutgoing) {
                        const lotBalanceRows = [{ qty: (await this.ledger.onHandOfLots(tx, companyId, fromLocationId, [lot.id], { exact: true })).get(lot.id) ?? inventory_constants_1.ZERO }];
                        const heldOnLot = (await this.ledger.heldOnLots(tx, companyId, fromLocationId, [lot.id], undefined, { exact: true })).get(lot.id) ?? inventory_constants_1.ZERO;
                        const reservedByOthers = (await this.ledger.reservedOnLots(tx, companyId, fromLocationId, [lot.id], op.id, { exact: true })).get(lot.id) ?? inventory_constants_1.ZERO;
                        const lotBalance = new client_1.Prisma.Decimal(lotBalanceRows[0]?.qty ?? 0).sub(heldOnLot).sub(reservedByOthers);
                        const baseQty = (0, inventory_constants_1.toBaseQuantity)(quantity, line.uom.conversionFactor, line.product.baseUom.conversionFactor);
                        const demandKey = `${lot.id}|${fromLocationId}`;
                        const requested = (lotDemand.get(demandKey) ?? inventory_constants_1.ZERO).add(baseQty);
                        if (lotBalance.lt(requested)) {
                            throw new common_1.BadRequestException(`Insufficient stock for Lot/Serial "${lot.lotNumber}" (${line.product.name}) at source location. Available: ${lotBalance.toString()}, Requested: ${requested.toString()}`);
                        }
                        lotDemand.set(demandKey, requested);
                    }
                    if (!isOutgoing && line.product.trackingMethod === 'SERIAL') {
                        if (incomingSerials.has(lot.id)) {
                            throw new common_1.BadRequestException(`Serial "${lot.lotNumber}" of "${line.product.name}" appears more than once on this document`);
                        }
                        incomingSerials.add(lot.id);
                    }
                    if (isOutgoing && ((lot.expirationDate && lot.expirationDate <= now) || (lot.removalDate && lot.removalDate <= now))) {
                        expiredLots.push(`${line.product.name}, ${lot.lotNumber}`);
                    }
                    return { lotId: lot.id, lotNumber: lot.lotNumber };
                };
                const movement = (line, quantity, uomId, baseQuantity, sourceLocationId, destinationLocationId, lotInfo) => ({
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
                    effectiveAt: now,
                    createdById: actor.userId,
                });
                if (op.type === 'ADJUSTMENT') {
                    const productIds = op.lines.map((l) => l.productId);
                    const onHand = await this.ledger.onHandAtLocation(tx, companyId, op.destinationLocationId, productIds, { exact: true });
                    const reserved = await this.ledger.reservedAtLocation(tx, companyId, op.destinationLocationId, productIds, op.id, undefined, { exact: true });
                    const countedLotId = new Map();
                    for (const line of op.lines) {
                        if (line.product.trackingMethod === 'NONE')
                            continue;
                        const lotNumber = line.lotNumberSnapshot?.trim();
                        const lotId = line.lotId ??
                            (lotNumber
                                ? (await tx.lotSerial.findUnique({ where: { companyId_productId_lotNumber: { companyId, productId: line.productId, lotNumber } }, select: { id: true } }))?.id
                                : undefined);
                        if (lotId)
                            countedLotId.set(line.id, lotId);
                    }
                    const lotOnHand = await this.ledger.onHandOfLots(tx, companyId, op.destinationLocationId, Array.from(countedLotId.values()), { exact: true });
                    const afterCount = new Map();
                    for (const line of op.lines) {
                        if (line.countedQuantity === null) {
                            throw new common_1.BadRequestException(`The counted quantity for "${line.product.name}" is missing`);
                        }
                        const counted = (0, inventory_constants_1.toBaseQuantity)(line.countedQuantity, line.uom.conversionFactor, line.product.baseUom.conversionFactor);
                        const current = line.product.trackingMethod === 'NONE'
                            ? (onHand.get(line.productId) ?? inventory_constants_1.ZERO)
                            : (lotOnHand.get(countedLotId.get(line.id) ?? '') ?? inventory_constants_1.ZERO);
                        const diff = counted.sub(current);
                        const entry = afterCount.get(line.productId) ?? { qty: onHand.get(line.productId) ?? inventory_constants_1.ZERO, name: line.product.name, symbol: line.product.baseUom.symbol };
                        entry.qty = entry.qty.add(diff);
                        afterCount.set(line.productId, entry);
                        if (diff.isZero())
                            continue;
                        const abs = diff.abs();
                        const [from, to] = diff.gt(0)
                            ? [op.sourceLocationId, op.destinationLocationId]
                            : [op.destinationLocationId, op.sourceLocationId];
                        const isOutgoing = diff.lt(0);
                        const lotInfo = await resolveLotForLine(line, abs, isOutgoing, line.lotId, line.lotNumberSnapshot, undefined, from);
                        if (lotInfo)
                            lineLotUpdates.set(line.id, lotInfo);
                        movements.push(movement(line, abs.toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP), line.product.baseUomId, abs, from, to, lotInfo));
                    }
                    for (const [productId, after] of afterCount) {
                        const reservedQty = reserved.get(productId) ?? inventory_constants_1.ZERO;
                        if (after.qty.lt(reservedQty)) {
                            throw new common_1.BadRequestException(`The count for "${after.name}" (${(0, inventory_constants_1.formatQuantity)(after.qty)} ${after.symbol}) is lower than the stock already reserved (${(0, inventory_constants_1.formatQuantity)(reservedQty)}). Unreserve the related operations first.`);
                        }
                    }
                }
                else {
                    const required = new Map();
                    for (const line of op.lines) {
                        const override = lineOverrides.get(line.id);
                        const done = override ? override.doneQuantity : nothingTyped && line.doneQuantity.lte(0) ? defaultDone(line) : line.doneQuantity;
                        doneByLine.set(line.id, done);
                        if (done.lte(0))
                            continue;
                        const isOutgoing = OUTGOING_TYPES.includes(op.type);
                        const lineFrom = isOutgoing ? line.sourceLocationId ?? op.sourceLocationId : op.sourceLocationId;
                        const lotInfo = await resolveLotForLine(line, done, isOutgoing, override?.lotId, override?.lotNumber, override?.expirationDate, lineFrom);
                        if (lotInfo)
                            lineLotUpdates.set(line.id, lotInfo);
                        const base = (0, inventory_constants_1.toBaseQuantity)(done, line.uom.conversionFactor, line.product.baseUom.conversionFactor);
                        required.set(line.productId, (required.get(line.productId) ?? inventory_constants_1.ZERO).add(base));
                        let lineTo = op.destinationLocationId;
                        if (line.destinationLocationId) {
                            lineTo = line.destinationLocationId;
                        }
                        else if (op.type !== 'DELIVERY') {
                            lineTo = (await this.putaway.resolve(tx, companyId, op.destinationLocationId, { id: line.productId, categoryId: line.product.categoryId }, base, putawayPending)) ?? op.destinationLocationId;
                            if (lineTo !== op.destinationLocationId)
                                putawayByLine.set(line.id, lineTo);
                        }
                        movements.push(movement(line, done, line.uomId, base, lineFrom, lineTo, lotInfo));
                    }
                    if (movements.length === 0) {
                        throw new common_1.BadRequestException('Enter a done quantity on at least one line before validating');
                    }
                    if (OUTGOING_TYPES.includes(op.type)) {
                        await this.assertAvailable(tx, companyId, op.sourceLocationId, op.id, required, op.lines);
                    }
                    if ((op.salesOrderId || op.purchaseOrderId) && !op.returnOfId && (op.type === 'DELIVERY' || op.type === 'RECEIPT')) {
                        await this.assertWithinOrder(tx, actor, op, movements);
                    }
                }
                if (expiredLots.length > 0 && !dto.confirmExpired && op.type === 'DELIVERY') {
                    throw new common_1.ConflictException({
                        error: 'EXPIRED_LOTS',
                        message: `You are going to deliver expired products, or products that should have been removed from stock: ${Array.from(new Set(expiredLots)).join('; ')}. Confirm to proceed.`,
                    });
                }
                for (const [lineId, done] of doneByLine) {
                    const lotInfo = lineLotUpdates.get(lineId);
                    await tx.stockOperationLine.update({
                        where: { id: lineId },
                        data: {
                            doneQuantity: done,
                            ...(putawayByLine.has(lineId) ? { destinationLocationId: putawayByLine.get(lineId) } : {}),
                            ...(lotInfo ? { lotId: lotInfo.lotId, lotNumberSnapshot: lotInfo.lotNumber } : {}),
                        },
                    });
                }
                if (movements.length > 0) {
                    await tx.stockMovement.createMany({ data: movements });
                    await this.valuation.recordOperationValuation(tx, actor, op.id);
                    if (op.type === 'RECEIPT' && op.purchaseOrderId)
                        await this.hooks.run('stock-receipt.validated', tx, { tenantId, companyId, documentId: op.id, userId: actor.userId });
                }
                const hadReservation = outgoing && (await tx.stockReservation.count({ where: { operationLine: { operationId: op.id }, status: 'ACTIVE' } })) > 0;
                await this.releaseReservations(tx, op.id, 'CONSUMED');
                let backorderId = null;
                const opConfig = await tx.operationTypeConfig.findFirst({
                    where: {
                        companyId,
                        type: op.type,
                        isActive: true,
                        ...(op.warehouseId ? { warehouseId: op.warehouseId } : {}),
                    },
                    orderBy: [{ sequence: 'asc' }],
                });
                let shouldCreateBackorder = false;
                if (op.type !== 'ADJUSTMENT') {
                    const policy = opConfig?.createBackorder ?? 'ASK';
                    if (policy === 'ALWAYS') {
                        shouldCreateBackorder = true;
                    }
                    else if (policy === 'NEVER') {
                        shouldCreateBackorder = false;
                    }
                    else {
                        shouldCreateBackorder = dto.createBackorder !== false;
                    }
                }
                if (shouldCreateBackorder) {
                    const remaining = [];
                    op.lines.forEach((line) => {
                        const rest = line.plannedQuantity.sub(doneByLine.get(line.id) ?? inventory_constants_1.ZERO);
                        if (rest.gt(0)) {
                            remaining.push({
                                tenantId,
                                companyId,
                                sequence: remaining.length + 1,
                                productId: line.productId,
                                uomId: line.uomId,
                                plannedQuantity: rest,
                                lotId: line.lotId,
                                lotNumberSnapshot: line.lotNumberSnapshot,
                                returnOfLineId: line.returnOfLineId,
                                salesOrderLineId: line.salesOrderLineId,
                                purchaseOrderLineId: line.purchaseOrderLineId,
                            });
                        }
                    });
                    if (remaining.length > 0) {
                        const documentNumber = await this.repo.generateDocumentNumber(tx, tenantId, companyId, op.type, opConfig?.sequencePrefix);
                        const backorder = await tx.stockOperation.create({
                            data: {
                                tenantId,
                                companyId,
                                documentNumber,
                                type: op.type,
                                warehouseId: op.warehouseId,
                                sourceLocationId: op.sourceLocationId,
                                destinationLocationId: op.destinationLocationId,
                                partnerId: op.partnerId,
                                salesOrderId: op.salesOrderId,
                                purchaseOrderId: op.purchaseOrderId,
                                backorderOfId: op.id,
                                returnOfId: op.returnOfId,
                                scheduledDate: op.scheduledDate,
                                stepNumber: op.stepNumber,
                                totalSteps: op.totalSteps,
                                notes: `Sisa (backorder) dari ${op.documentNumber}`,
                                createdById: actor.userId,
                                lines: { create: remaining },
                            },
                        });
                        backorderId = backorder.id;
                        if (hadReservation) {
                            const complete = await this.reserveFor(tx, tenantId, companyId, backorder.id);
                            await tx.stockOperation.update({
                                where: { id: backorder.id },
                                data: complete ? { status: 'READY', version: { increment: 1 } } : { reservationRequestedAt: new Date(), version: { increment: 1 } },
                            });
                        }
                        let previousOld = op.id;
                        let previousNew = backorder.id;
                        for (;;) {
                            const step = await tx.stockOperation.findFirst({ where: { chainedPredecessorId: previousOld, companyId } });
                            if (!step)
                                break;
                            const copyNumber = await this.repo.generateDocumentNumber(tx, tenantId, companyId, step.type);
                            const copy = await tx.stockOperation.create({
                                data: {
                                    tenantId,
                                    companyId,
                                    documentNumber: copyNumber,
                                    type: step.type,
                                    status: 'DRAFT',
                                    warehouseId: step.warehouseId,
                                    sourceLocationId: step.sourceLocationId,
                                    destinationLocationId: step.destinationLocationId,
                                    partnerId: step.partnerId,
                                    salesOrderId: step.salesOrderId,
                                    purchaseOrderId: step.purchaseOrderId,
                                    stepNumber: step.stepNumber,
                                    totalSteps: step.totalSteps,
                                    chainedPredecessorId: previousNew,
                                    scheduledDate: step.scheduledDate,
                                    notes: step.notes,
                                    createdById: actor.userId,
                                    lines: { create: remaining.map(({ lotId: _lot, lotNumberSnapshot: _lotNumber, returnOfLineId: _returnLine, ...line }) => line) },
                                },
                                select: { id: true },
                            });
                            previousOld = step.id;
                            previousNew = copy.id;
                        }
                    }
                }
                await this.bumpStatus(tx, op.id, companyId, dto.version, ['DRAFT', 'READY'], {
                    status: 'DONE',
                    reservationRequestedAt: null,
                    validatedAt: now,
                    validatedById: actor.userId,
                });
                const keyOf = (l) => l.salesOrderLineId ?? l.purchaseOrderLineId ?? `seq:${l.sequence}`;
                const movedBy = new Map();
                for (const l of op.lines) {
                    const done = doneByLine.get(l.id) ?? inventory_constants_1.ZERO;
                    if (!done.gt(0))
                        continue;
                    const lot = lineLotUpdates.get(l.id) ?? (l.lotId ? { lotId: l.lotId, lotNumber: l.lotNumberSnapshot ?? '' } : null);
                    const m = movedBy.get(keyOf(l)) ?? { total: inventory_constants_1.ZERO, lots: [] };
                    m.total = m.total.add(done);
                    if (lot)
                        m.lots.push({ ...lot, qty: done });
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
                        const [first, ...others] = m.lots;
                        await tx.stockOperationLine.update({
                            where: { id: sl.id },
                            data: { plannedQuantity: first ? first.qty : m.total, ...(first ? { lotId: first.lotId, lotNumberSnapshot: first.lotNumber } : {}) },
                        });
                        const extra = others.map((o) => ({ qty: o.qty, lotId: o.lotId, lotNumber: o.lotNumber }));
                        const uncovered = m.lots.length > 0 ? m.total.sub(m.lots.reduce((a, o) => a.add(o.qty), inventory_constants_1.ZERO)) : inventory_constants_1.ZERO;
                        if (uncovered.gt(0))
                            extra.push({ qty: uncovered, lotId: null, lotNumber: null });
                        for (const x of extra) {
                            await tx.stockOperationLine.create({
                                data: {
                                    tenantId,
                                    companyId,
                                    operationId: succ.id,
                                    sequence: nextSequence++,
                                    productId: sl.productId,
                                    uomId: sl.uomId,
                                    plannedQuantity: x.qty,
                                    lotId: x.lotId,
                                    lotNumberSnapshot: x.lotNumber,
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
                    const auto = await this.reservesAutomatically(tx, succ.id);
                    const complete = auto ? await this.reserveFor(tx, tenantId, companyId, succ.id) : false;
                    await tx.stockOperation.update({
                        where: { id: succ.id },
                        data: complete ? { status: 'READY', reservationRequestedAt: null, version: { increment: 1 } } : auto ? { reservationRequestedAt: new Date(), version: { increment: 1 } } : { version: { increment: 1 } },
                    });
                }
                return {
                    documentNumber: op.documentNumber,
                    type: op.type,
                    movements: movements.length,
                    backorderId,
                    locationIds: [op.sourceLocationId, op.destinationLocationId],
                    productIds: Array.from(new Set(op.lines.map((l) => l.productId))),
                    salesOrderId: op.salesOrderId,
                    purchaseOrderId: op.purchaseOrderId,
                };
            }, TX_OPTIONS);
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
                throw new common_1.ConflictException('This operation was already posted by another process');
            }
            throw err;
        }
        await this.log(actor, 'inventory.operation.validated', id, {
            documentNumber: outcome.documentNumber,
            type: outcome.type,
            movements: outcome.movements,
            backorderId: outcome.backorderId,
        });
        await this.assignWaiting(actor, outcome.locationIds, outcome.productIds);
        const orderLink = outcome.salesOrderId ? { kind: 'sales', orderId: outcome.salesOrderId } : outcome.purchaseOrderId ? { kind: 'purchase', orderId: outcome.purchaseOrderId } : null;
        if (orderLink)
            await this.events.emit('inventory.order-operation.validated', { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, ...orderLink });
        const operation = await this.getOperation(actor, id);
        const backorder = operation.backorders.find((b) => b.id === outcome.backorderId) ?? null;
        return { operation, backorder };
    }
    async postImmediate(tx, actor, req) {
        const { tenantId, companyId } = actor;
        if (req.lines.length === 0)
            throw new common_1.BadRequestException('The stock document has no lines');
        const location = await tx.stockLocation.findFirst({
            where: { id: req.locationId, tenantId, companyId, isActive: true, type: 'INTERNAL' },
            select: { id: true, warehouseId: true },
        });
        if (!location)
            throw new common_1.BadRequestException('Stock location not found, inactive, or not an internal location of this company');
        const virtual = await this.warehouses.ensureVirtualLocations(tx, tenantId, companyId);
        const [sourceLocationId, destinationLocationId] = req.type === 'DELIVERY' ? [location.id, virtual.CUSTOMER] : [virtual.CUSTOMER, location.id];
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
            if (!product || product.productType !== 'GOODS')
                throw new common_1.BadRequestException('Only goods products of this company can have their stock moved');
            if (!uom || uom.categoryId !== product.baseUom.categoryId)
                throw new common_1.BadRequestException(`The unit does not match the product "${product.name}"`);
            if (!l.quantity.gt(0))
                throw new common_1.BadRequestException(`The quantity of "${product.name}" must be greater than 0`);
            return { ...l, product, base: (0, inventory_constants_1.toBaseQuantity)(l.quantity, uom.conversionFactor, product.baseUom.conversionFactor) };
        });
        await this.ledger.lockProducts(tx, companyId, prepared.map((l) => l.productId));
        if (req.type === 'DELIVERY') {
            const required = new Map();
            for (const l of prepared)
                required.set(l.productId, (required.get(l.productId) ?? inventory_constants_1.ZERO).add(l.base));
            await this.assertAvailable(tx, companyId, location.id, undefined, required, prepared.map((l) => ({ productId: l.productId, product: l.product })));
        }
        const lotted = [];
        const takenLots = new Map();
        for (const l of prepared)
            if (l.lotId && req.type === 'DELIVERY')
                takenLots.set((0, lot_fefo_service_1.lotAtKey)(l.lotId, location.id), (takenLots.get((0, lot_fefo_service_1.lotAtKey)(l.lotId, location.id)) ?? inventory_constants_1.ZERO).add(l.base));
        for (const [i, l] of prepared.entries()) {
            const tracked = l.product.trackingMethod !== 'NONE';
            if (l.lotId) {
                const lot = await tx.lotSerial.findFirst({ where: { id: l.lotId, tenantId, companyId, productId: l.productId }, select: { id: true, lotNumber: true } });
                if (!lot)
                    throw new common_1.BadRequestException(`The lot does not belong to "${l.product.name}"`);
                if (l.product.trackingMethod === 'SERIAL' && !l.base.eq(1))
                    throw new common_1.BadRequestException(`Serial-numbered "${l.product.name}" moves one unit per serial`);
                lotted.push({ ...l, lotId: lot.id, lotNumber: lot.lotNumber, origIndex: i });
                continue;
            }
            if (!tracked || req.type !== 'DELIVERY') {
                lotted.push({ ...l, lotId: null, lotNumber: null, origIndex: i });
                continue;
            }
            const { picks } = await this.fefo.autoPick(tx, actor, l.productId, location.id, l.base, l.product.trackingMethod === 'SERIAL', { taken: takenLots });
            let left = l.quantity;
            let covered = inventory_constants_1.ZERO;
            for (const pk of picks) {
                takenLots.set((0, lot_fefo_service_1.lotAtKey)(pk.lotId, pk.locationId), (takenLots.get((0, lot_fefo_service_1.lotAtKey)(pk.lotId, pk.locationId)) ?? inventory_constants_1.ZERO).add(pk.base));
                const quantity = pk.base.eq(l.base) ? l.quantity : l.quantity.mul(pk.base).div(l.base);
                left = left.sub(quantity);
                covered = covered.add(pk.base);
                lotted.push({ ...l, quantity, base: pk.base, lotId: pk.lotId, lotNumber: pk.lotNumber, origIndex: i });
            }
            if (left.gt(0) || picks.length === 0)
                lotted.push({ ...l, quantity: picks.length === 0 ? l.quantity : left, base: l.base.sub(covered), lotId: null, lotNumber: null, origIndex: i });
        }
        if (req.type === 'DELIVERY') {
            const named = lotted.filter((l) => l.lotId);
            if (named.length > 0)
                await this.assertLotBalances(tx, actor, location.id, named.map((l) => ({ productId: l.productId, lotId: l.lotId, base: l.base, product: { name: l.product.name } })));
        }
        const now = new Date();
        const rows = req.type === 'DELIVERY' ? await this.spreadSource(tx, companyId, sourceLocationId, lotted) : lotted.map((l, i) => ({ ...l, fromLocationId: null, srcIndex: i }));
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
                operationLineId: op.lines[i].id,
                productId: l.productId,
                sourceLocationId: l.fromLocationId ?? sourceLocationId,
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
        return { operationId: op.id, documentNumber, lineIds: prepared.map((_, k) => op.lines[rows.findIndex((r) => lotted[r.srcIndex].origIndex === k)].id) };
    }
    async postProduction(tx, actor, req) {
        const { tenantId, companyId } = actor;
        if (req.consume.length === 0)
            throw new common_1.BadRequestException('The order consumes no components');
        if (!req.produce.quantity.gt(0))
            throw new common_1.BadRequestException('The produced quantity must be greater than 0');
        const [from, to] = await Promise.all([
            tx.stockLocation.findFirst({ where: { id: req.componentLocationId, tenantId, companyId, isActive: true, type: 'INTERNAL' }, select: { id: true, warehouseId: true } }),
            tx.stockLocation.findFirst({ where: { id: req.finishedLocationId, tenantId, companyId, isActive: true, type: 'INTERNAL' }, select: { id: true, warehouseId: true } }),
        ]);
        if (!from)
            throw new common_1.BadRequestException('The component location was not found, is inactive, or is not an internal location of this company');
        if (!to)
            throw new common_1.BadRequestException('The finished goods location was not found, is inactive, or is not an internal location of this company');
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
        const prepare = (l) => {
            const product = products.find((p) => p.id === l.productId);
            const uom = uoms.find((u) => u.id === l.uomId);
            if (!product || product.productType !== 'GOODS')
                throw new common_1.BadRequestException('Only goods products of this company can be consumed or produced');
            if (!uom || uom.categoryId !== product.baseUom.categoryId)
                throw new common_1.BadRequestException(`The unit does not match the product "${product.name}"`);
            if (!l.quantity.gt(0))
                throw new common_1.BadRequestException(`The quantity of "${product.name}" must be greater than 0`);
            return { ...l, product, uom, base: (0, inventory_constants_1.toBaseQuantity)(l.quantity, uom.conversionFactor, product.baseUom.conversionFactor) };
        };
        const consume = req.consume.map(prepare);
        for (const l of consume) {
            const tracked = l.product.trackingMethod !== 'NONE';
            if (tracked && !l.lotId)
                throw new common_1.BadRequestException(`Choose the lot or serial of "${l.product.name}" that is consumed`);
            if (!tracked && l.lotId)
                throw new common_1.BadRequestException(`"${l.product.name}" is not tracked by lot or serial`);
            if (l.product.trackingMethod === 'SERIAL' && !l.quantity.eq(1))
                throw new common_1.BadRequestException(`Serial-numbered "${l.product.name}" is consumed one unit per serial`);
        }
        const produce = prepare(req.produce);
        const byProductLines = extra.map((x) => ({ ...prepare(x), costShare: x.costShare, lots: x.lots }));
        await this.ledger.lockProducts(tx, companyId, productIds);
        const required = new Map();
        for (const l of consume)
            required.set(l.productId, (required.get(l.productId) ?? inventory_constants_1.ZERO).add(l.base));
        await this.assertAvailable(tx, companyId, from.id, undefined, required, consume.map((l) => ({ productId: l.productId, product: l.product })), req.holdSource);
        const perLot = new Map();
        for (const l of consume)
            if (l.lotId)
                perLot.set(l.lotId, { base: (perLot.get(l.lotId)?.base ?? inventory_constants_1.ZERO).add(l.base), name: l.product.name });
        const lotRows = perLot.size ? await tx.lotSerial.findMany({ where: { id: { in: Array.from(perLot.keys()) }, tenantId, companyId }, select: { id: true, lotNumber: true, productId: true } }) : [];
        for (const l of consume) {
            if (l.lotId && lotRows.find((r) => r.id === l.lotId)?.productId !== l.productId)
                throw new common_1.BadRequestException(`The lot does not belong to "${l.product.name}"`);
        }
        for (const [lotId, need] of perLot) {
            const onHandOfLot = (await this.ledger.onHandOfLots(tx, companyId, from.id, [lotId])).get(lotId) ?? inventory_constants_1.ZERO;
            const heldOnLot = (await this.ledger.heldOnLots(tx, companyId, from.id, [lotId], req.holdSource)).get(lotId) ?? inventory_constants_1.ZERO;
            const reservedOnLot = (await this.ledger.reservedOnLots(tx, companyId, from.id, [lotId])).get(lotId) ?? inventory_constants_1.ZERO;
            const balance = onHandOfLot.sub(heldOnLot).sub(reservedOnLot);
            if (balance.lt(need.base))
                throw new common_1.BadRequestException(`Insufficient stock for lot "${lotRows.find((r) => r.id === lotId)?.lotNumber}" of "${need.name}" at ${req.reference}'s component location. Available: ${balance.toString()}, needed: ${need.base.toString()}`);
        }
        const now = new Date();
        const lotNumberOf = new Map(lotRows.map((r) => [r.id, r.lotNumber]));
        const post = async (source, destination, warehouseId, notes, lines) => {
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
                    lines: { create: spread.map((l, i) => ({ tenantId, companyId, sequence: i + 1, productId: l.productId, uomId: l.uomId, plannedQuantity: l.quantity, doneQuantity: l.quantity, lotId: l.lotId ?? null, lotNumberSnapshot: l.lotNumber ?? null, sourceLocationId: l.fromLocationId })) },
                },
                include: { lines: { orderBy: { sequence: 'asc' }, select: { id: true } } },
            });
            await tx.stockMovement.createMany({
                data: spread.map((l, i) => ({
                    tenantId,
                    companyId,
                    operationId: op.id,
                    operationLineId: op.lines[i].id,
                    productId: l.productId,
                    sourceLocationId: l.fromLocationId ?? source,
                    destinationLocationId: destination,
                    quantity: l.quantity,
                    uomId: l.uomId,
                    baseQuantity: l.base,
                    lotId: l.lotId ?? null,
                    lotNumberSnapshot: l.lotNumber ?? null,
                    effectiveAt: now,
                    createdById: actor.userId,
                    ...(l.unitCost ? { unitCost: l.unitCost, totalValue: l.totalValue ?? inventory_constants_1.ZERO } : {}),
                })),
            });
            return op;
        };
        const consumeOp = await post(from.id, virtual.PRODUCTION, from.warehouseId, `Konsumsi bahan ${req.reference}`, consume.map((l) => ({ ...l, lotNumber: l.lotId ? (lotNumberOf.get(l.lotId) ?? null) : null })));
        await this.valuation.recordOperationValuation(tx, actor, consumeOp.id);
        const movements = await tx.stockMovement.findMany({ where: { operationId: consumeOp.id }, orderBy: { operationLine: { sequence: 'asc' } }, select: { productId: true, unitCost: true, totalValue: true } });
        const components = movements.map((m) => ({ productId: m.productId, totalValue: new client_1.Prisma.Decimal(m.totalValue), unitCost: new client_1.Prisma.Decimal(m.unitCost) }));
        const materialCost = components.reduce((a, c) => a.add(c.totalValue), inventory_constants_1.ZERO);
        const laborCost = req.laborCost.toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
        const laborEntryId = laborCost.gt(0) ? await this.valuation.postProductionLabor(tx, actor, consumeOp.id, req.reference, laborCost) : null;
        const totalCost = materialCost.add(laborCost);
        const shares = byProductLines.map((x) => ({ x, total: totalCost.mul(x.costShare).div(100).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP) }));
        const mainTotal = totalCost.sub(shares.reduce((a, sh) => a.add(sh.total), inventory_constants_1.ZERO));
        const per = (total, base) => total.div(base).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP);
        const producedLots = [];
        const expand = async (item, total) => {
            const p = item.product;
            if (p.trackingMethod === 'NONE')
                return [{ ...item, unitCost: per(total, item.base), totalValue: total }];
            const parts = item.lots ?? [];
            if (parts.length === 0)
                throw new common_1.BadRequestException(`Give a lot or serial number to the produced "${p.name}"`);
            const sum = parts.reduce((a, l) => a.add(l.quantity), inventory_constants_1.ZERO);
            if (!sum.eq(item.quantity))
                throw new common_1.BadRequestException(`The lots of "${p.name}" add up to ${sum.toString()}, not ${item.quantity.toString()}`);
            if (p.trackingMethod === 'SERIAL' && parts.some((l) => !l.quantity.eq(1)))
                throw new common_1.BadRequestException(`Serial-numbered "${p.name}" is produced one unit per serial`);
            const out = [];
            let left = total;
            for (const [i, part] of parts.entries()) {
                const lotNumber = part.lotNumber.trim();
                if (!lotNumber)
                    throw new common_1.BadRequestException(`The lot number of "${p.name}" is empty`);
                const existing = await tx.lotSerial.findUnique({ where: { companyId_productId_lotNumber: { companyId, productId: p.id, lotNumber } } });
                let lot = existing;
                if (p.trackingMethod === 'SERIAL' && existing)
                    throw new common_1.BadRequestException(`Serial "${lotNumber}" of "${p.name}" already exists`);
                if (!lot) {
                    const expiration = p.useExpirationDate && p.expirationTimeDays ? new Date(now.getTime() + p.expirationTimeDays * 86400000) : null;
                    lot = await tx.lotSerial.create({
                        data: { tenantId, companyId, productId: p.id, lotNumber, expirationDate: expiration, ...(0, inventory_constants_1.lotDatesFor)(p, expiration) },
                    });
                }
                const base = (0, inventory_constants_1.toBaseQuantity)(part.quantity, item.uom.conversionFactor, p.baseUom.conversionFactor);
                const lineTotal = i === parts.length - 1 ? left : total.mul(base).div(item.base).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
                left = left.sub(lineTotal);
                out.push({ ...item, quantity: part.quantity, base, lotId: lot.id, lotNumber, unitCost: per(lineTotal, base), totalValue: lineTotal });
                producedLots.push({ productId: p.id, lotId: lot.id, lotNumber, quantity: part.quantity });
            }
            return out;
        };
        const mainLines = await expand({ ...produce, lots: req.produce.lots }, mainTotal);
        const byLines = [];
        for (const { x, total } of shares)
            byLines.push(await expand(x, total));
        const produceOp = await post(virtual.PRODUCTION, to.id, to.warehouseId, `Hasil produksi ${req.reference}`, [...mainLines, ...byLines.flat()]);
        await this.valuation.recordOperationValuation(tx, actor, produceOp.id);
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
    async prepareLines(tx, actor, raw) {
        const { tenantId, companyId } = actor;
        const [products, uoms] = await Promise.all([
            tx.product.findMany({ where: { id: { in: raw.map((l) => l.productId) }, tenantId, companyId }, select: { id: true, name: true, productType: true, trackingMethod: true, baseUom: { select: { symbol: true, categoryId: true, conversionFactor: true } } } }),
            tx.uom.findMany({ where: { id: { in: raw.map((l) => l.uomId) }, tenantId }, select: { id: true, categoryId: true, conversionFactor: true } }),
        ]);
        return raw.map((l) => {
            const product = products.find((p) => p.id === l.productId);
            const uom = uoms.find((u) => u.id === l.uomId);
            if (!product || product.productType !== 'GOODS')
                throw new common_1.BadRequestException('Only goods products of this company can have their stock moved');
            if (!uom || uom.categoryId !== product.baseUom.categoryId)
                throw new common_1.BadRequestException(`The unit does not match the product "${product.name}"`);
            if (!l.quantity.gt(0))
                throw new common_1.BadRequestException(`The quantity of "${product.name}" must be greater than 0`);
            const tracked = product.trackingMethod !== 'NONE';
            if (tracked && !l.lotId)
                throw new common_1.BadRequestException(`Choose the lot or serial of "${product.name}"`);
            if (!tracked && l.lotId)
                throw new common_1.BadRequestException(`"${product.name}" is not tracked by lot or serial`);
            if (product.trackingMethod === 'SERIAL' && !l.quantity.eq(1))
                throw new common_1.BadRequestException(`Serial-numbered "${product.name}" moves one unit per serial`);
            return { ...l, product, base: (0, inventory_constants_1.toBaseQuantity)(l.quantity, uom.conversionFactor, product.baseUom.conversionFactor) };
        });
    }
    async assertLotBalances(tx, actor, locationId, lines, ownHold) {
        const { tenantId, companyId } = actor;
        const need = new Map();
        for (const l of lines)
            if (l.lotId)
                need.set(l.lotId, { base: (need.get(l.lotId)?.base ?? inventory_constants_1.ZERO).add(l.base), name: l.product.name, productId: l.productId });
        if (need.size === 0)
            return new Map();
        const lots = await tx.lotSerial.findMany({ where: { id: { in: Array.from(need.keys()) }, tenantId, companyId }, select: { id: true, lotNumber: true, productId: true } });
        for (const [lotId, n] of need) {
            const lot = lots.find((x) => x.id === lotId);
            if (!lot || lot.productId !== n.productId)
                throw new common_1.BadRequestException(`The lot does not belong to "${n.name}"`);
            const onHandOfLot = (await this.ledger.onHandOfLots(tx, companyId, locationId, [lotId])).get(lotId) ?? inventory_constants_1.ZERO;
            const heldOnLot = (await this.ledger.heldOnLots(tx, companyId, locationId, [lotId], ownHold)).get(lotId) ?? inventory_constants_1.ZERO;
            const reservedOnLot = (await this.ledger.reservedOnLots(tx, companyId, locationId, [lotId])).get(lotId) ?? inventory_constants_1.ZERO;
            const balance = onHandOfLot.sub(heldOnLot).sub(reservedOnLot);
            if (balance.lt(n.base))
                throw new common_1.BadRequestException(`Insufficient stock for lot "${lot.lotNumber}" of "${n.name}": available ${balance.toString()}, needed ${n.base.toString()}`);
        }
        return new Map(lots.map((l) => [l.id, l.lotNumber]));
    }
    async postPlain(tx, actor, d) {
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
                lines: { create: spread.map((l, i) => ({ tenantId, companyId, sequence: i + 1, productId: l.productId, uomId: l.uomId, plannedQuantity: l.quantity, doneQuantity: l.quantity, lotId: l.lotId ?? null, lotNumberSnapshot: l.lotNumber ?? null, sourceLocationId: l.fromLocationId })) },
            },
            include: { lines: { orderBy: { sequence: 'asc' }, select: { id: true } } },
        });
        await tx.stockMovement.createMany({
            data: spread.map((l, i) => ({ tenantId, companyId, operationId: op.id, operationLineId: op.lines[i].id, productId: l.productId, sourceLocationId: l.fromLocationId ?? d.source, destinationLocationId: d.destination, quantity: l.quantity, uomId: l.uomId, baseQuantity: l.base, lotId: l.lotId ?? null, lotNumberSnapshot: l.lotNumber ?? null, effectiveAt: now, createdById: actor.userId })),
        });
        return { id: op.id, documentNumber, lineIds: op.lines.map((l) => l.id) };
    }
    async postTransfer(tx, actor, req) {
        const { tenantId, companyId } = actor;
        if (req.lines.length === 0)
            throw new common_1.BadRequestException('The transfer has no lines');
        if (req.fromLocationId === req.toLocationId)
            throw new common_1.BadRequestException('The source and destination are the same location');
        const [from, to] = await Promise.all([
            tx.stockLocation.findFirst({ where: { id: req.fromLocationId, tenantId, companyId, isActive: true, type: 'INTERNAL' }, select: { id: true, warehouseId: true } }),
            tx.stockLocation.findFirst({ where: { id: req.toLocationId, tenantId, companyId, isActive: true, type: 'INTERNAL' }, select: { id: true, warehouseId: true } }),
        ]);
        if (!from || !to)
            throw new common_1.BadRequestException('Both locations must be active internal locations of this company');
        const lines = await this.prepareLines(tx, actor, req.lines);
        await this.ledger.lockProducts(tx, companyId, lines.map((l) => l.productId));
        const required = new Map();
        for (const l of lines)
            required.set(l.productId, (required.get(l.productId) ?? inventory_constants_1.ZERO).add(l.base));
        await this.assertAvailable(tx, companyId, from.id, undefined, required, lines.map((l) => ({ productId: l.productId, product: l.product })));
        const lotNumbers = await this.assertLotBalances(tx, actor, from.id, lines);
        const op = await this.postPlain(tx, actor, { type: 'INTERNAL_TRANSFER', source: from.id, destination: to.id, warehouseId: from.warehouseId ?? to.warehouseId, notes: req.notes, lines: lines.map((l) => ({ ...l, lotNumber: l.lotId ? (lotNumbers.get(l.lotId) ?? null) : null })) });
        return { operationId: op.id, documentNumber: op.documentNumber };
    }
    async postSubcontractConsumption(tx, actor, req) {
        const { tenantId, companyId } = actor;
        const from = await tx.stockLocation.findFirst({ where: { id: req.locationId, tenantId, companyId, isActive: true, type: 'INTERNAL' }, select: { id: true, warehouseId: true, code: true } });
        if (!from)
            throw new common_1.BadRequestException('The subcontracting location was not found');
        const virtual = await this.warehouses.ensureVirtualLocations(tx, tenantId, companyId);
        const lines = await this.prepareLines(tx, actor, req.lines);
        await this.ledger.lockProducts(tx, companyId, lines.map((l) => l.productId));
        const required = new Map();
        for (const l of lines)
            required.set(l.productId, (required.get(l.productId) ?? inventory_constants_1.ZERO).add(l.base));
        await this.assertAvailable(tx, companyId, from.id, undefined, required, lines.map((l) => ({ productId: l.productId, product: l.product })));
        const lotNumbers = await this.assertLotBalances(tx, actor, from.id, lines);
        const op = await this.postPlain(tx, actor, { type: 'PRODUCTION', source: from.id, destination: virtual.PRODUCTION, warehouseId: from.warehouseId, notes: `Konsumsi bahan subkontrak ${req.reference}`, lines: lines.map((l) => ({ ...l, lotNumber: l.lotId ? (lotNumbers.get(l.lotId) ?? null) : null })) });
        await this.valuation.recordOperationValuation(tx, actor, op.id);
        const movements = await tx.stockMovement.findMany({ where: { operationId: op.id }, orderBy: { operationLine: { sequence: 'asc' } }, select: { productId: true, totalValue: true } });
        const components = movements.map((m) => ({ productId: m.productId, totalValue: new client_1.Prisma.Decimal(m.totalValue) }));
        return { operationId: op.id, documentNumber: op.documentNumber, materialCost: components.reduce((a, c) => a.add(c.totalValue), inventory_constants_1.ZERO), components };
    }
    async cancel(actor, id, dto) {
        const documentNumber = await this.prisma.$transaction(async (tx) => {
            const op = await this.lockAndLoad(tx, actor, id, dto.version);
            if (op.status !== 'DRAFT' && op.status !== 'READY') {
                throw new common_1.BadRequestException(`An operation with status ${op.status} cannot be cancelled`);
            }
            await this.cancelLocked(tx, op.id, actor.companyId, dto.version, dto.reason.trim());
            return { documentNumber: op.documentNumber, locationId: op.sourceLocationId, productIds: Array.from(new Set(op.lines.map((l) => l.productId))) };
        }, TX_OPTIONS);
        await this.log(actor, 'inventory.operation.cancelled', id, { documentNumber: documentNumber.documentNumber, reason: dto.reason.trim() });
        await this.assignWaiting(actor, [documentNumber.locationId], documentNumber.productIds);
        return this.getOperation(actor, id);
    }
    async remove(actor, id) {
        const freed = await this.prisma.$transaction(async (tx) => {
            const found = await this.ledger.lockOperation(tx, actor.tenantId, actor.companyId, id);
            if (!found)
                throw new common_1.NotFoundException('Stock operation not found');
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
                throw new common_1.BadRequestException(`Only DRAFT or CANCELLED stock operations can be deleted (current status: ${op.status})`);
            }
            if (op._count.movements > 0) {
                throw new common_1.BadRequestException('An operation with posted stock movements cannot be deleted');
            }
            if (op._count.backorders > 0 || op._count.returns > 0 || op._count.chainedSuccessors > 0) {
                throw new common_1.BadRequestException('Cannot delete an operation referenced by linked backorders, returns, or chained steps');
            }
            await this.releaseReservations(tx, op.id, 'RELEASED');
            await tx.stockReservation.deleteMany({ where: { operationLine: { operationId: op.id } } });
            await tx.stockOperationLine.deleteMany({ where: { operationId: op.id } });
            await tx.stockOperation.delete({ where: { id: op.id } });
            return { documentNumber: op.documentNumber, locationId: op.sourceLocationId, productIds: Array.from(new Set(op.lines.map((l) => l.productId))) };
        }, TX_OPTIONS);
        await this.log(actor, 'inventory.operation.deleted', id, { documentNumber: freed.documentNumber });
        if (freed.productIds.length > 0) {
            await this.assignWaiting(actor, [freed.locationId], freed.productIds);
        }
    }
    async ensureOperationForOrder(actor, kind, orderId, only) {
        const { tenantId, companyId } = actor;
        const type = kind === 'sales' ? 'DELIVERY' : 'RECEIPT';
        const orderWarehouseId = kind === 'sales'
            ? ((await this.prisma.salesOrder.findFirst({ where: { id: orderId, tenantId, companyId }, select: { warehouseId: true } }))?.warehouseId ?? null)
            : ((await this.prisma.purchaseOrder.findFirst({ where: { id: orderId, tenantId, companyId }, select: { warehouseId: true } }))?.warehouseId ?? null);
        const locations = await this.warehouses.resolveOperationLocations(this.prisma, tenantId, companyId, type, { warehouseId: orderWarehouseId });
        const result = await this.prisma.$transaction(async (tx) => {
            const locked = kind === 'sales'
                ? await this.ledger.lockSalesOrder(tx, tenantId, companyId, orderId)
                : await this.ledger.lockPurchaseOrder(tx, tenantId, companyId, orderId);
            if (!locked)
                throw new common_1.NotFoundException(kind === 'sales' ? 'Sales order not found' : 'Purchase order not found');
            if (locked.status !== 'CONFIRMED') {
                throw new common_1.BadRequestException('Stock documents can only be created for CONFIRMED orders');
            }
            const link = kind === 'sales' ? { salesOrderId: orderId } : { purchaseOrderId: orderId };
            const open = await tx.stockOperation.findFirst({
                where: { companyId, ...link, status: { in: ['DRAFT', 'READY'] } },
                select: { id: true, documentNumber: true, status: true, type: true },
                orderBy: { createdAt: 'asc' },
            });
            if (open && !only)
                return { operation: open, created: false };
            const lineInclude = {
                product: { select: { productType: true, baseUom: { select: { conversionFactor: true } } } },
                uom: { select: { conversionFactor: true } },
            };
            let partnerId;
            let documentRef;
            let scheduledDate;
            let orderLines;
            let salesWarehouse = null;
            if (kind === 'sales') {
                const order = await tx.salesOrder.findUniqueOrThrow({
                    where: { id: orderId },
                    select: { customerId: true, documentNumber: true, warehouseId: true },
                });
                partnerId = order.customerId;
                documentRef = order.documentNumber;
                scheduledDate = new Date();
                orderLines = await tx.salesOrderLine.findMany({ where: { salesOrderId: orderId, lineType: 'PRODUCT', isOptional: false }, include: lineInclude, orderBy: { sequence: 'asc' } });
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
            }
            else {
                const order = await tx.purchaseOrder.findUniqueOrThrow({
                    where: { id: orderId },
                    select: { vendorId: true, documentNumber: true, expectedArrivalDate: true },
                });
                partnerId = order.vendorId;
                documentRef = order.documentNumber;
                scheduledDate = order.expectedArrivalDate ?? new Date();
                orderLines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: orderId }, include: lineInclude, orderBy: { sequence: 'asc' } });
            }
            const goods = orderLines.filter((l) => Boolean(l.productId && l.uom && l.product?.productType === 'GOODS'));
            const posted = await this.ledger.postedForOrderLines(tx, kind === 'sales' ? 'salesOrderLineId' : 'purchaseOrderLineId', goods.map((l) => l.id));
            const lines = [];
            for (const l of goods) {
                const baseFactor = l.product.baseUom.conversionFactor;
                const ordered = (0, inventory_constants_1.toBaseQuantity)(l.quantity, l.uom.conversionFactor, baseFactor);
                const done = only ? inventory_constants_1.ZERO : posted.get(l.id) ?? inventory_constants_1.ZERO;
                const outstanding = only ? only.get(l.id) ?? inventory_constants_1.ZERO : ordered.sub(done);
                if (outstanding.lte(0))
                    continue;
                lines.push({
                    tenantId,
                    companyId,
                    sequence: lines.length + 1,
                    productId: l.productId,
                    uomId: l.uomId,
                    plannedQuantity: done.isZero() && !only ? l.quantity : (0, inventory_constants_1.fromBaseQuantity)(outstanding, l.uom.conversionFactor, baseFactor),
                    ...(kind === 'sales' ? { salesOrderLineId: l.id } : { purchaseOrderLineId: l.id }),
                });
            }
            if (lines.length === 0)
                return { operation: null, created: false };
            const routeWarehouse = kind === 'sales'
                ? salesWarehouse
                : await tx.warehouse.findFirst({ where: { companyId, isActive: true, stockLocationId: locations.destinationLocationId } });
            const route = routeWarehouse ? routeSteps(kind, routeWarehouse, locations) : null;
            if (route && route.length > 1) {
                const created = [];
                for (const [i, step] of route.entries()) {
                    const stepNumber = await this.repo.generateDocumentNumber(tx, tenantId, companyId, step.type);
                    const op = await tx.stockOperation.create({
                        data: {
                            tenantId,
                            companyId,
                            documentNumber: stepNumber,
                            type: step.type,
                            status: 'DRAFT',
                            warehouseId: routeWarehouse.id,
                            sourceLocationId: step.from,
                            destinationLocationId: step.to,
                            partnerId,
                            ...link,
                            stepNumber: i + 1,
                            totalSteps: route.length,
                            ...(i > 0 ? { chainedPredecessorId: created[i - 1].id } : {}),
                            scheduledDate,
                            notes: `${step.label} untuk ${documentRef}`,
                            createdById: actor.userId,
                            lines: { create: lines.map((l) => ({ ...l })) },
                        },
                        select: { id: true, documentNumber: true, status: true, type: true },
                    });
                    created.push(op);
                }
                const first = created[0];
                if (OUTGOING_TYPES.includes(first.type) && (await this.reservesAutomatically(tx, first.id))) {
                    if (await this.reserveFor(tx, tenantId, companyId, first.id)) {
                        await tx.stockOperation.update({ where: { id: first.id }, data: { status: 'READY', version: { increment: 1 } } });
                        first.status = 'READY';
                    }
                    else {
                        await tx.stockOperation.update({ where: { id: first.id }, data: { reservationRequestedAt: new Date(), version: { increment: 1 } } });
                    }
                }
                return { operation: first, created: true };
            }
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
                    scheduledDate,
                    notes: `Dibuat otomatis dari ${documentRef}`,
                    createdById: actor.userId,
                    lines: { create: lines },
                },
                select: { id: true, documentNumber: true, status: true, type: true },
            });
            if (OUTGOING_TYPES.includes(type) && (await this.reservesAutomatically(tx, op.id))) {
                if (await this.reserveFor(tx, tenantId, companyId, op.id)) {
                    await tx.stockOperation.update({ where: { id: op.id }, data: { status: 'READY', version: { increment: 1 } } });
                    op.status = 'READY';
                }
                else {
                    await tx.stockOperation.update({ where: { id: op.id }, data: { reservationRequestedAt: new Date(), version: { increment: 1 } } });
                }
            }
            return { operation: op, created: true };
        }, TX_OPTIONS);
        if (result.created && result.operation) {
            await this.log(actor, 'inventory.operation.generated', result.operation.id, {
                documentNumber: result.operation.documentNumber,
                source: kind === 'sales' ? 'SalesOrder' : 'PurchaseOrder',
                orderId,
            });
        }
        return result;
    }
    async syncOpenOperationsWithOrder(actor, kind, orderId, lineIds, allowNew = true) {
        const { tenantId, companyId } = actor;
        const link = kind === 'sales' ? { salesOrderId: orderId } : { purchaseOrderId: orderId };
        const col = kind === 'sales' ? 'salesOrderLineId' : 'purchaseOrderLineId';
        const only = lineIds ? new Set(lineIds) : null;
        if (allowNew) {
            await this.prisma.$transaction(async (tx) => {
                const empty = await tx.stockOperation.findMany({ where: { companyId, ...link, status: { in: ['DRAFT', 'READY'] }, returnOfId: null, lines: { none: {} } }, select: { id: true, version: true } });
                for (const op of empty)
                    await this.cancelLocked(tx, op.id, companyId, op.version, 'The order no longer needs it');
            }, TX_OPTIONS);
        }
        if (only && only.size === 0)
            return;
        const freed = [];
        const newChain = new Map();
        await this.prisma.$transaction(async (tx) => {
            const openIds = await tx.stockOperation.findMany({ where: { companyId, ...link, status: { in: ['DRAFT', 'READY'] }, returnOfId: null }, select: { id: true }, orderBy: { id: 'asc' } });
            for (const o of openIds)
                await this.ledger.lockOperation(tx, tenantId, companyId, o.id);
            const locked = kind === 'sales'
                ? await this.ledger.lockSalesOrder(tx, tenantId, companyId, orderId)
                : await this.ledger.lockPurchaseOrder(tx, tenantId, companyId, orderId);
            if (!locked || locked.status !== 'CONFIRMED')
                return;
            const lineInclude = {
                product: { select: { productType: true, baseUom: { select: { conversionFactor: true } } } },
                uom: { select: { conversionFactor: true } },
            };
            const orderLines = kind === 'sales'
                ? await tx.salesOrderLine.findMany({ where: { salesOrderId: orderId, lineType: 'PRODUCT', isOptional: false }, include: lineInclude, orderBy: { sequence: 'asc' } })
                : await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: orderId }, include: lineInclude, orderBy: { sequence: 'asc' } });
            const goods = orderLines.filter((l) => Boolean(l.productId && l.uom && l.product?.productType === 'GOODS') && (!only || only.has(l.id)));
            if (goods.length === 0)
                return;
            const posted = await this.ledger.postedForOrderLines(tx, col, goods.map((l) => l.id));
            const rawCol = client_1.Prisma.raw(`l."${col}"`);
            const moved = await tx.$queryRaw `
        SELECT ${rawCol} AS "lineId", COALESCE(o."stepNumber", 1) AS step, o.type::text AS type, SUM(m."baseQuantity") AS qty
        FROM mod_inventory_movements m
        JOIN mod_inventory_operation_lines l ON l.id = m."operationLineId"
        JOIN mod_inventory_operations o ON o.id = m."operationId"
        WHERE ${rawCol} IN (${client_1.Prisma.join(goods.map((g) => g.id))}) AND o."returnOfId" IS NULL
        GROUP BY ${rawCol}, COALESCE(o."stepNumber", 1), o.type`;
            const flowStep = new Set();
            const movedAt = new Map();
            for (const r of moved) {
                if (r.type === 'DELIVERY' || r.type === 'RECEIPT')
                    flowStep.add(Number(r.step));
                movedAt.set(`${r.lineId}|${Number(r.step)}`, new client_1.Prisma.Decimal(r.qty ?? 0));
            }
            const ops = await tx.stockOperation.findMany({
                where: { companyId, ...link, status: { in: ['DRAFT', 'READY'] }, returnOfId: null },
                include: { lines: { orderBy: { sequence: 'asc' }, include: { uom: { select: { conversionFactor: true } }, product: { select: { baseUom: { select: { conversionFactor: true } } } } } } },
                orderBy: { createdAt: 'asc' },
            });
            for (const op of ops)
                if (op.type === 'DELIVERY' || op.type === 'RECEIPT')
                    flowStep.add(op.stepNumber ?? 1);
            const stepOf = (op) => op.stepNumber ?? 1;
            const steps = Array.from(new Set([1, ...ops.map(stepOf), ...Array.from(movedAt.keys()).map((k) => Number(k.split('|')[1]))])).sort((x, y) => x - y);
            const ordered = new Map();
            for (const g of goods)
                ordered.set(g.id, (0, inventory_constants_1.toBaseQuantity)(g.quantity, g.uom.conversionFactor, g.product.baseUom.conversionFactor));
            const doneAt = (lineId, step) => flowStep.has(step) ? posted.get(lineId) ?? inventory_constants_1.ZERO : movedAt.get(`${lineId}|${step}`) ?? inventory_constants_1.ZERO;
            const targetAt = (lineId, step) => {
                const left = ordered.get(lineId).sub(doneAt(lineId, step));
                return left.gt(0) ? left : inventory_constants_1.ZERO;
            };
            const firstOps = ops.filter((o) => stepOf(o) === 1);
            if (allowNew && firstOps.length === 0) {
                for (const g of goods) {
                    const t = targetAt(g.id, 1);
                    if (t.gt(0))
                        newChain.set(g.id, t);
                }
            }
            for (const step of steps) {
                const stepOps = ops.filter((o) => stepOf(o) === step);
                if (stepOps.length === 0)
                    continue;
                const touched = new Set();
                const nextSequence = new Map(stepOps.map((o) => [o.id, o.lines.reduce((m, l) => Math.max(m, l.sequence), 0)]));
                for (const g of goods) {
                    if (newChain.has(g.id))
                        continue;
                    const baseFactor = g.product.baseUom.conversionFactor;
                    for (const op of stepOps) {
                        const stale = op.lines.filter((l) => l[col] === g.id && (l.productId !== g.productId || l.uomId !== g.uomId));
                        for (const l of stale) {
                            await tx.stockOperationLine.delete({ where: { id: l.id } });
                            op.lines.splice(op.lines.indexOf(l), 1);
                            touched.add(op.id);
                        }
                    }
                    const baseOf = (l) => (0, inventory_constants_1.toBaseQuantity)(l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor);
                    const open = stepOps.reduce((sum, op) => op.lines.filter((l) => l[col] === g.id).reduce((s2, l) => s2.add(baseOf(l)), sum), inventory_constants_1.ZERO);
                    const delta = targetAt(g.id, step).sub(open);
                    if (delta.isZero())
                        continue;
                    if (delta.gt(0)) {
                        const op = stepOps[stepOps.length - 1];
                        const lines = op.lines.filter((l) => l[col] === g.id);
                        const unpinned = [...lines].reverse().find((l) => !l.lotId);
                        if (unpinned) {
                            const plus = (0, inventory_constants_1.fromBaseQuantity)(delta, unpinned.uom.conversionFactor, unpinned.product.baseUom.conversionFactor);
                            await tx.stockOperationLine.update({ where: { id: unpinned.id }, data: { plannedQuantity: unpinned.plannedQuantity.add(plus) } });
                        }
                        else {
                            const seq = (nextSequence.get(op.id) ?? 0) + 1;
                            nextSequence.set(op.id, seq);
                            await tx.stockOperationLine.create({
                                data: { tenantId, companyId, operationId: op.id, sequence: seq, productId: g.productId, uomId: g.uomId, plannedQuantity: (0, inventory_constants_1.fromBaseQuantity)(delta, g.uom.conversionFactor, baseFactor), [col]: g.id },
                            });
                        }
                        touched.add(op.id);
                    }
                    else {
                        let cut = delta.neg();
                        for (const op of [...stepOps].reverse()) {
                            for (const l of [...op.lines.filter((x) => x[col] === g.id)].reverse()) {
                                if (cut.lte(0))
                                    break;
                                const have = baseOf(l);
                                if (have.lte(cut)) {
                                    await tx.stockOperationLine.delete({ where: { id: l.id } });
                                    cut = cut.sub(have);
                                }
                                else {
                                    await tx.stockOperationLine.update({ where: { id: l.id }, data: { plannedQuantity: (0, inventory_constants_1.fromBaseQuantity)(have.sub(cut), l.uom.conversionFactor, l.product.baseUom.conversionFactor) } });
                                    cut = inventory_constants_1.ZERO;
                                }
                                touched.add(op.id);
                            }
                        }
                    }
                }
                for (const op of stepOps) {
                    if (!touched.has(op.id))
                        continue;
                    if ((await tx.stockOperationLine.count({ where: { operationId: op.id } })) === 0) {
                        await this.cancelLocked(tx, op.id, companyId, op.version, 'The order no longer needs it');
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
                    }
                    else {
                        await tx.stockOperation.update({ where: { id: op.id }, data: { version: { increment: 1 } } });
                    }
                }
            }
        }, TX_OPTIONS);
        if (newChain.size > 0) {
            try {
                await this.ensureOperationForOrder(actor, kind, orderId, newChain);
            }
            catch (err) {
                if (!(err instanceof common_1.HttpException))
                    throw err;
            }
            await this.syncOpenOperationsWithOrder(actor, kind, orderId, lineIds, false);
            return;
        }
        for (const f of freed)
            await this.assignWaiting(actor, [f.locationId], f.productIds);
    }
    async cancelOpenOperationsForOrder(actor, kind, orderId) {
        const link = kind === 'sales' ? { salesOrderId: orderId } : { purchaseOrderId: orderId };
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
                if (op.status !== 'DRAFT' && op.status !== 'READY')
                    return null;
                await this.cancelLocked(tx, id, actor.companyId, op.version, 'Source order cancelled');
                return { documentNumber: op.documentNumber, locationId: op.sourceLocationId, productIds: op.lines.map((l) => l.productId) };
            }, TX_OPTIONS);
            if (done) {
                cancelled++;
                await this.log(actor, 'inventory.operation.cancelled', id, { documentNumber: done.documentNumber, reason: 'source order cancelled' });
                await this.assignWaiting(actor, [done.locationId], done.productIds);
            }
        }
        return cancelled;
    }
    async lockAndLoad(tx, actor, id, version) {
        const found = await this.ledger.lockOperation(tx, actor.tenantId, actor.companyId, id);
        if (!found)
            throw new common_1.NotFoundException('Stock operation not found');
        const op = await tx.stockOperation.findUniqueOrThrow({
            where: { id },
            include: { lines: { include: postingLineInclude, orderBy: { sequence: 'asc' } } },
        });
        if (op.version !== version)
            throw new common_1.ConflictException(CONCURRENCY_MESSAGE);
        return op;
    }
    async bumpStatus(tx, id, companyId, version, from, data) {
        const res = await tx.stockOperation.updateMany({
            where: { id, companyId, version, status: { in: from } },
            data: { ...data, version: { increment: 1 } },
        });
        if (res.count === 0)
            throw new common_1.ConflictException(CONCURRENCY_MESSAGE);
    }
    async cancelLocked(tx, id, companyId, version, reason) {
        await this.releaseReservations(tx, id, 'RELEASED');
        await this.bumpStatus(tx, id, companyId, version, ['DRAFT', 'READY'], {
            status: 'CANCELLED',
            reservationRequestedAt: null,
            cancelledAt: new Date(),
            cancelReason: reason,
        });
        const next = await tx.stockOperation.findMany({
            where: { chainedPredecessorId: id, companyId, status: { in: ['DRAFT', 'READY'] } },
            select: { id: true, version: true },
        });
        for (const s of next)
            await this.cancelLocked(tx, s.id, companyId, s.version, 'The previous step was cancelled');
    }
    piecesFromLocations(tx, companyId, sourceLocationId, productId, lotId, base, operationId, takenSoFar) {
        return this.ledger.freePieces(tx, companyId, sourceLocationId, productId, lotId, base, operationId, takenSoFar);
    }
    async spreadSource(tx, companyId, source, lines) {
        if ((await this.ledger.subtreeIds(tx, companyId, source)).length <= 1)
            return lines.map((l, i) => ({ ...l, fromLocationId: null, srcIndex: i }));
        const taken = new Map();
        const rows = [];
        for (let i = 0; i < lines.length; i++) {
            const l = lines[i];
            const pieces = await this.ledger.freePieces(tx, companyId, source, l.productId, l.lotId ?? null, l.base, undefined, taken);
            const got = pieces.reduce((sum, x) => sum.add(x.base), inventory_constants_1.ZERO);
            if (l.base.gt(got))
                pieces.push({ locationId: source, base: l.base.sub(got) });
            if (pieces.length === 1 && pieces[0].locationId === source) {
                rows.push({ ...l, fromLocationId: null, srcIndex: i });
                continue;
            }
            let allocated = inventory_constants_1.ZERO;
            pieces.forEach((p, k) => {
                const quantity = k === pieces.length - 1 ? l.quantity.sub(allocated) : l.quantity.mul(p.base).div(l.base);
                allocated = allocated.add(quantity);
                rows.push({ ...l, quantity, base: p.base, fromLocationId: p.locationId === source ? null : p.locationId, srcIndex: i });
            });
        }
        return rows;
    }
    async reservesAutomatically(tx, operationId) {
        const op = await tx.stockOperation.findUnique({ where: { id: operationId }, select: { companyId: true, type: true, warehouseId: true, scheduledDate: true } });
        if (!op || !OUTGOING_TYPES.includes(op.type))
            return true;
        const config = await tx.operationTypeConfig.findFirst({
            where: { companyId: op.companyId, type: op.type, isActive: true, ...(op.warehouseId ? { warehouseId: op.warehouseId } : {}) },
            orderBy: [{ sequence: 'asc' }],
        });
        return reservationDue(config, op.scheduledDate, new Date());
    }
    async reserveDueOperations(scope) {
        const configs = await this.prisma.operationTypeConfig.findMany({
            where: { isActive: true, reservationMethod: 'BY_DATE', type: { in: OUTGOING_TYPES }, ...(scope ? { companyId: scope.companyId } : {}) },
        });
        let reserved = 0;
        const seen = new Set();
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
                orderBy: { scheduledDate: 'asc' },
                take: 200,
            });
            for (const o of due) {
                if (seen.has(o.id))
                    continue;
                seen.add(o.id);
                const actor = { tenantId: o.tenantId, companyId: o.companyId, userId: null };
                try {
                    const done = await this.prisma.$transaction(async (tx) => {
                        await this.ledger.lockOperation(tx, o.tenantId, o.companyId, o.id);
                        const fresh = await tx.stockOperation.findFirst({ where: { id: o.id, status: 'DRAFT', reservationRequestedAt: null }, select: { id: true } });
                        if (!fresh || !(await this.reservesAutomatically(tx, o.id)))
                            return false;
                        if ((await tx.stockOperationLine.count({ where: { operationId: o.id } })) === 0)
                            return false;
                        const { complete } = await this.reserveLines(tx, actor, o.id);
                        await tx.stockOperation.update({
                            where: { id: o.id },
                            data: complete ? { status: 'READY', version: { increment: 1 } } : { reservationRequestedAt: new Date(), version: { increment: 1 } },
                        });
                        return true;
                    }, TX_OPTIONS);
                    if (done)
                        reserved++;
                }
                catch (err) {
                    this.logger.warn(`Could not reserve operation ${o.id} by date: ${err instanceof Error ? err.message : String(err)}`);
                }
            }
        }
        return reserved;
    }
    async reserveFor(tx, tenantId, companyId, operationId) {
        return (await this.reserveLines(tx, { tenantId, companyId, userId: null }, operationId)).complete;
    }
    async releaseReservations(tx, operationId, status) {
        await tx.stockReservation.updateMany({
            where: { operationLine: { operationId }, status: 'ACTIVE' },
            data: { status },
        });
        if (status === 'RELEASED')
            await tx.stockOperationLine.updateMany({ where: { operationId, sourceLocationId: { not: null } }, data: { sourceLocationId: null } });
    }
    async assertAvailable(tx, companyId, locationId, operationId, required, lines, ownHold) {
        const productIds = Array.from(required.keys());
        const [onHand, reserved, location] = await Promise.all([
            this.ledger.onHandAtLocation(tx, companyId, locationId, productIds),
            this.ledger.reservedAtLocation(tx, companyId, locationId, productIds, operationId, ownHold),
            tx.stockLocation.findUniqueOrThrow({ where: { id: locationId }, select: { code: true } }),
        ]);
        const shortages = [];
        for (const [productId, need] of required) {
            const available = (onHand.get(productId) ?? inventory_constants_1.ZERO).sub(reserved.get(productId) ?? inventory_constants_1.ZERO);
            if (available.lt(need)) {
                const line = lines.find((l) => l.productId === productId);
                shortages.push(`"${line.product.name}": available ${(0, inventory_constants_1.formatQuantity)(client_1.Prisma.Decimal.max(available, inventory_constants_1.ZERO))} ${line.product.baseUom.symbol}, required ${(0, inventory_constants_1.formatQuantity)(need)} ${line.product.baseUom.symbol}`);
            }
        }
        if (shortages.length > 0) {
            throw new common_1.BadRequestException(`Insufficient stock at location ${location.code}: ${shortages.join('; ')}`);
        }
    }
    async assertWithinOrder(tx, actor, op, movements) {
        const isSales = Boolean(op.salesOrderId);
        const locked = isSales
            ? await this.ledger.lockSalesOrder(tx, actor.tenantId, actor.companyId, op.salesOrderId)
            : await this.ledger.lockPurchaseOrder(tx, actor.tenantId, actor.companyId, op.purchaseOrderId);
        if (!locked || locked.status !== 'CONFIRMED') {
            throw new common_1.BadRequestException('The source order is no longer CONFIRMED');
        }
        const thisOperation = new Map();
        for (const m of movements) {
            const line = op.lines.find((l) => l.id === m.operationLineId);
            const orderLineId = isSales ? line.salesOrderLineId : line.purchaseOrderLineId;
            if (!orderLineId)
                continue;
            thisOperation.set(orderLineId, (thisOperation.get(orderLineId) ?? inventory_constants_1.ZERO).add(m.baseQuantity));
        }
        if (thisOperation.size === 0)
            return;
        const ids = Array.from(thisOperation.keys());
        const orderLines = isSales
            ? await tx.salesOrderLine.findMany({ where: { id: { in: ids }, salesOrderId: op.salesOrderId }, select: { id: true, quantity: true, uom: { select: { conversionFactor: true } } } })
            : await tx.purchaseOrderLine.findMany({ where: { id: { in: ids }, purchaseOrderId: op.purchaseOrderId }, select: { id: true, quantity: true, uom: { select: { conversionFactor: true } } } });
        const posted = await this.ledger.postedForOrderLines(tx, isSales ? 'salesOrderLineId' : 'purchaseOrderLineId', ids);
        for (const [orderLineId, qty] of thisOperation) {
            const orderLine = orderLines.find((l) => l.id === orderLineId);
            const line = op.lines.find((l) => (isSales ? l.salesOrderLineId : l.purchaseOrderLineId) === orderLineId);
            if (!orderLine || !orderLine.uom)
                throw new common_1.BadRequestException('Source order line not found');
            const ordered = (0, inventory_constants_1.toBaseQuantity)(orderLine.quantity, orderLine.uom.conversionFactor, line.product.baseUom.conversionFactor);
            const remaining = ordered.sub(posted.get(orderLineId) ?? inventory_constants_1.ZERO);
            if (qty.gt(remaining)) {
                throw new common_1.BadRequestException(`The quantity of "${line.product.name}" exceeds the remaining order quantity: remaining ${(0, inventory_constants_1.formatQuantity)(client_1.Prisma.Decimal.max(remaining, inventory_constants_1.ZERO))} ${line.product.baseUom.symbol}, done ${(0, inventory_constants_1.formatQuantity)(qty)} ${line.product.baseUom.symbol}. Over-${isSales ? 'delivery' : 'receipt'} is not allowed.`);
            }
        }
    }
    async resolvePartner(tenantId, companyId, partnerId) {
        if (!partnerId)
            return null;
        const partner = await this.prisma.contact.findFirst({ where: { id: partnerId, tenantId, companyId, isActive: true }, select: { id: true } });
        if (!partner)
            throw new common_1.BadRequestException('Partner (contact) not found or inactive in this company');
        return partner.id;
    }
    async buildLines(tenantId, companyId, type, input) {
        const [products, uoms] = await Promise.all([
            this.prisma.product.findMany({
                where: { id: { in: input.map((l) => l.productId) }, tenantId, companyId, isActive: true },
                select: { id: true, name: true, productType: true, trackingMethod: true, baseUom: { select: { categoryId: true } } },
            }),
            this.prisma.uom.findMany({ where: { id: { in: input.map((l) => l.uomId) }, tenantId, isActive: true }, select: { id: true, name: true, categoryId: true, roundingPrecision: true } }),
        ]);
        const seen = new Set();
        return input.map((l, idx) => {
            const product = products.find((p) => p.id === l.productId);
            if (!product)
                throw new common_1.BadRequestException('Product not found, inactive, or owned by another company');
            if (product.productType !== 'GOODS') {
                throw new common_1.BadRequestException(`The service product "${product.name}" has no stock and cannot be moved`);
            }
            const uom = uoms.find((u) => u.id === l.uomId);
            if (!uom)
                throw new common_1.BadRequestException('Unit of measure not found or inactive');
            if (uom.categoryId !== product.baseUom.categoryId) {
                throw new common_1.BadRequestException(`The unit "${uom.name}" does not match the unit category of the product "${product.name}"`);
            }
            if (type === 'ADJUSTMENT') {
                const countKey = product.trackingMethod === 'NONE' ? product.id : `${product.id}|${l.lotId || l.lotNumber?.trim() || ''}`;
                if (seen.has(countKey)) {
                    throw new common_1.BadRequestException(product.trackingMethod === 'NONE'
                        ? `The product "${product.name}" appears more than once in the adjustment`
                        : `The lot of "${product.name}" appears more than once in the adjustment`);
                }
                seen.add(countKey);
                if (l.countedQuantity === undefined || l.countedQuantity === null) {
                    throw new common_1.BadRequestException(`The counted quantity for "${product.name}" is required`);
                }
                return {
                    tenantId,
                    companyId,
                    sequence: idx + 1,
                    productId: product.id,
                    uomId: uom.id,
                    plannedQuantity: inventory_constants_1.ZERO,
                    doneQuantity: inventory_constants_1.ZERO,
                    countedQuantity: (0, inventory_constants_1.roundToPrecision)(new client_1.Prisma.Decimal(l.countedQuantity), uom.roundingPrecision),
                    lotId: l.lotId || null,
                    lotNumberSnapshot: l.lotNumber?.trim() || null,
                };
            }
            if (!(l.plannedQuantity > 0))
                throw new common_1.BadRequestException(`The planned quantity of "${product.name}" must be greater than 0`);
            const plannedRounded = (0, inventory_constants_1.roundToPrecision)(new client_1.Prisma.Decimal(l.plannedQuantity), uom.roundingPrecision);
            if (!plannedRounded.gt(0))
                throw new common_1.BadRequestException(`The planned quantity of "${product.name}" is smaller than what the unit "${uom.name}" can count (${uom.roundingPrecision.toString()})`);
            return {
                tenantId,
                companyId,
                sequence: idx + 1,
                productId: product.id,
                uomId: uom.id,
                plannedQuantity: plannedRounded,
                doneQuantity: (0, inventory_constants_1.roundToPrecision)(new client_1.Prisma.Decimal(l.doneQuantity ?? 0), uom.roundingPrecision),
                lotId: l.lotId || null,
                lotNumberSnapshot: l.lotNumber?.trim() || null,
            };
        });
    }
    async createReturn(actor, id, dto) {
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
            },
        });
        if (!sourceOp)
            throw new common_1.NotFoundException('Stock operation not found');
        if (sourceOp.status !== 'DONE') {
            throw new common_1.BadRequestException('Only completed (DONE) operations can be returned');
        }
        if (sourceOp.type === 'ADJUSTMENT') {
            throw new common_1.BadRequestException('Inventory adjustments cannot be returned. Create a new adjustment instead.');
        }
        if (sourceOp.returnOfId) {
            throw new common_1.BadRequestException('A return cannot be returned again. Create a new delivery or receipt instead.');
        }
        if (sourceOp.type === 'INTERNAL_TRANSFER' && (sourceOp.salesOrderId || sourceOp.purchaseOrderId)) {
            throw new common_1.BadRequestException('A pick, pack or storage step of an order cannot be returned. Return the delivery or receipt of the order instead.');
        }
        let returnType;
        let sourceLocationId;
        let destinationLocationId;
        if (sourceOp.type === 'DELIVERY') {
            returnType = 'RECEIPT';
            sourceLocationId = sourceOp.destinationLocationId;
            destinationLocationId = sourceOp.sourceLocationId;
        }
        else if (sourceOp.type === 'RECEIPT') {
            const returned = Array.from(new Set(dto.lines.map((l) => sourceOp.lines.find((x) => x.id === l.lineId)?.productId).filter((v) => Boolean(v))));
            const route = await this.hooks.returnRoute(this.prisma, { tenantId, companyId, operationId: id, productIds: returned, userId });
            returnType = route ? 'INTERNAL_TRANSFER' : 'DELIVERY';
            sourceLocationId = sourceOp.destinationLocationId;
            destinationLocationId = route ? route.destinationLocationId : sourceOp.sourceLocationId;
        }
        else if (sourceOp.type === 'INTERNAL_TRANSFER') {
            returnType = 'INTERNAL_TRANSFER';
            sourceLocationId = sourceOp.destinationLocationId;
            destinationLocationId = sourceOp.sourceLocationId;
        }
        else {
            throw new common_1.BadRequestException(`Operation type ${sourceOp.type} cannot be returned`);
        }
        const alreadyReturnedMap = new Map();
        for (const ret of sourceOp.returns) {
            for (const line of ret.lines) {
                if (line.returnOfLineId) {
                    const prev = alreadyReturnedMap.get(line.returnOfLineId) ?? new client_1.Prisma.Decimal(0);
                    alreadyReturnedMap.set(line.returnOfLineId, prev.add(ret.status === 'DONE' ? line.doneQuantity : line.plannedQuantity));
                }
            }
        }
        const returnLinesData = [];
        const sourceLinesMap = new Map(sourceOp.lines.map((l) => [l.id, l]));
        const requestedLines = dto.lines.map((l) => l.lineId);
        if (new Set(requestedLines).size !== requestedLines.length) {
            throw new common_1.BadRequestException('A line of the original operation can only be returned once per return: enter the whole quantity on one row');
        }
        for (let seq = 0; seq < dto.lines.length; seq++) {
            const req = dto.lines[seq];
            const sourceLine = sourceLinesMap.get(req.lineId);
            if (!sourceLine) {
                throw new common_1.BadRequestException(`Line ID "${req.lineId}" does not belong to the original operation`);
            }
            const returnQty = new client_1.Prisma.Decimal(req.quantity);
            if (returnQty.lte(0)) {
                throw new common_1.BadRequestException(`Return quantity for "${sourceLine.product.name}" must be greater than zero`);
            }
            const originalDone = sourceLine.doneQuantity;
            const alreadyReturned = alreadyReturnedMap.get(sourceLine.id) ?? new client_1.Prisma.Decimal(0);
            const remainingReturnable = originalDone.sub(alreadyReturned);
            if (returnQty.gt(remainingReturnable)) {
                throw new common_1.BadRequestException(`Cannot return ${returnQty.toString()} of "${sourceLine.product.name}". Max returnable is ${remainingReturnable.toString()} (${originalDone.toString()} done - ${alreadyReturned.toString()} already returned).`);
            }
            returnLinesData.push({
                tenantId,
                companyId,
                sequence: seq + 1,
                productId: sourceLine.productId,
                uomId: sourceLine.uomId,
                plannedQuantity: returnQty,
                doneQuantity: returnQty,
                lotId: req.lotNumber ? undefined : sourceLine.lotId,
                lotNumberSnapshot: req.lotNumber ? req.lotNumber.trim() : sourceLine.lotNumberSnapshot,
                returnOfLineId: sourceLine.id,
                salesOrderLineId: sourceLine.salesOrderLineId,
                purchaseOrderLineId: sourceLine.purchaseOrderLineId,
            });
        }
        const returnOpId = await this.prisma.$transaction(async (tx) => {
            await tx.$queryRaw `SELECT id FROM mod_inventory_operations WHERE id = ${id} AND "companyId" = ${companyId} FOR UPDATE`;
            const freshReturns = await tx.stockOperation.findMany({
                where: { returnOfId: id, companyId, status: { not: 'CANCELLED' } },
                select: { status: true, lines: { select: { returnOfLineId: true, plannedQuantity: true, doneQuantity: true } } },
            });
            const returnedNow = new Map();
            for (const ret of freshReturns) {
                for (const l of ret.lines) {
                    if (l.returnOfLineId)
                        returnedNow.set(l.returnOfLineId, (returnedNow.get(l.returnOfLineId) ?? inventory_constants_1.ZERO).add(ret.status === 'DONE' ? l.doneQuantity : l.plannedQuantity));
                }
            }
            for (const l of returnLinesData) {
                const source = sourceLinesMap.get(l.returnOfLineId);
                const left = source.doneQuantity.sub(returnedNow.get(source.id) ?? inventory_constants_1.ZERO);
                if (new client_1.Prisma.Decimal(l.plannedQuantity).gt(left)) {
                    throw new common_1.ConflictException(`"${source.product.name}" was returned by someone else in the meantime: only ${left.toString()} can still be returned`);
                }
            }
            const documentNumber = await this.repo.generateDocumentNumber(tx, tenantId, companyId, returnType);
            const created = await tx.stockOperation.create({
                data: {
                    tenantId,
                    companyId,
                    documentNumber,
                    type: returnType,
                    status: 'DRAFT',
                    warehouseId: sourceOp.warehouseId,
                    sourceLocationId,
                    destinationLocationId,
                    partnerId: sourceOp.partnerId,
                    salesOrderId: sourceOp.salesOrderId,
                    purchaseOrderId: sourceOp.purchaseOrderId,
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
    async log(actor, action, entityId, payload) {
        await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'StockOperation', entityId, payload });
    }
};
exports.StockOperationsService = StockOperationsService;
exports.StockOperationsService = StockOperationsService = StockOperationsService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        stock_operations_repository_1.StockOperationsRepository,
        stock_ledger_repository_1.StockLedgerRepository,
        warehouses_service_1.WarehousesService,
        inventory_valuation_service_1.InventoryValuationService,
        posting_hooks_service_1.PostingHooksService,
        lot_fefo_service_1.LotFefoService,
        domain_events_service_1.DomainEventsService,
        putaway_rules_service_1.PutawayRulesService])
], StockOperationsService);
//# sourceMappingURL=stock-operations.service.js.map