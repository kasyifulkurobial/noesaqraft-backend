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
var ScrapService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ScrapService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const date_range_1 = require("../../common/date-range");
const audit_service_1 = require("../../core/audit/audit.service");
const stock_ledger_repository_1 = require("./stock-ledger.repository");
const warehouses_service_1 = require("./warehouses.service");
const inventory_valuation_service_1 = require("./inventory-valuation.service");
const inventory_constants_1 = require("./inventory.constants");
const scrapInclude = {
    product: {
        select: {
            name: true,
            internalReference: true,
            productType: true,
            purchasePrice: true,
            trackingMethod: true,
            useExpirationDate: true,
            baseUomId: true,
            baseUom: { select: { symbol: true, categoryId: true, conversionFactor: true } },
        },
    },
    lot: { select: { id: true, lotNumber: true } },
    sourceLocation: { select: { id: true, code: true, name: true, type: true, warehouseId: true } },
    scrapLocation: { select: { id: true, code: true, name: true, type: true } },
    uom: { select: { id: true, symbol: true, categoryId: true, conversionFactor: true } },
    stockOperation: { select: { id: true, documentNumber: true } },
};
let ScrapService = ScrapService_1 = class ScrapService {
    prisma;
    audit;
    ledger;
    warehouses;
    valuation;
    logger = new common_1.Logger(ScrapService_1.name);
    constructor(prisma, audit, ledger, warehouses, valuation) {
        this.prisma = prisma;
        this.audit = audit;
        this.ledger = ledger;
        this.warehouses = warehouses;
        this.valuation = valuation;
    }
    async findAll(actor, q) {
        const { tenantId, companyId } = actor;
        const page = q.page ?? 1;
        const limit = q.limit ?? 20;
        const where = {
            tenantId,
            companyId,
            ...(q.status ? { status: q.status } : {}),
            ...(q.productId ? { productId: q.productId } : {}),
            ...(q.locationId ? { sourceLocationId: q.locationId } : {}),
            ...(q.search
                ? {
                    OR: [
                        { scrapNumber: { contains: q.search, mode: 'insensitive' } },
                        { product: { name: { contains: q.search, mode: 'insensitive' } } },
                        { product: { internalReference: { contains: q.search, mode: 'insensitive' } } },
                        { lot: { lotNumber: { contains: q.search, mode: 'insensitive' } } },
                        { reason: { contains: q.search, mode: 'insensitive' } },
                        { origin: { contains: q.search, mode: 'insensitive' } },
                    ],
                }
                : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.scrapOrder.count({ where }),
            this.prisma.scrapOrder.findMany({
                where,
                include: scrapInclude,
                orderBy: [{ createdAt: 'desc' }],
                skip: (page - 1) * limit,
                take: limit,
            }),
        ]);
        return {
            items: rows.map((r) => this.toScrapDto(r)),
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
        };
    }
    async findById(actor, id) {
        const { tenantId, companyId } = actor;
        const row = await this.prisma.scrapOrder.findFirst({
            where: { id, tenantId, companyId },
            include: scrapInclude,
        });
        if (!row) {
            throw new common_1.NotFoundException(`Scrap order "${id}" was not found`);
        }
        return this.toScrapDto(row);
    }
    async create(actor, dto) {
        const { tenantId, companyId, userId } = actor;
        const product = await this.prisma.product.findFirst({
            where: { id: dto.productId, tenantId, companyId },
            include: {
                baseUom: { select: { id: true, symbol: true, categoryId: true, conversionFactor: true } },
            },
        });
        if (!product) {
            throw new common_1.NotFoundException('Product not found in this company');
        }
        if (product.productType !== 'GOODS') {
            throw new common_1.BadRequestException('Only goods products can be scrapped');
        }
        const uomId = dto.uomId ?? product.baseUomId;
        const uom = await this.prisma.uom.findFirst({
            where: { id: uomId, tenantId },
            select: { id: true, symbol: true, categoryId: true, conversionFactor: true },
        });
        if (!uom || uom.categoryId !== product.baseUom.categoryId) {
            throw new common_1.BadRequestException(`Unit of measure is incompatible with product "${product.name}"`);
        }
        let sourceLocationId = dto.sourceLocationId;
        if (!sourceLocationId) {
            const defaultLoc = await this.prisma.stockLocation.findFirst({
                where: { tenantId, companyId, type: 'INTERNAL', isActive: true },
                orderBy: { createdAt: 'asc' },
                select: { id: true },
            });
            if (!defaultLoc) {
                throw new common_1.BadRequestException('No internal stock location found in this company');
            }
            sourceLocationId = defaultLoc.id;
        }
        else {
            const loc = await this.prisma.stockLocation.findFirst({
                where: { id: sourceLocationId, tenantId, companyId, isActive: true },
                select: { id: true, type: true },
            });
            if (!loc || !inventory_constants_1.OWNED_LOCATION_TYPES.includes(loc.type)) {
                throw new common_1.BadRequestException('Source location must be an active internal or transit stock location');
            }
        }
        let scrapLocationId = dto.scrapLocationId;
        if (!scrapLocationId) {
            scrapLocationId = await this.warehouses.getOrCreateVirtualScrapLocation(this.prisma, tenantId, companyId);
        }
        else {
            const sloc = await this.prisma.stockLocation.findFirst({
                where: { id: scrapLocationId, tenantId, companyId, isActive: true, type: 'INVENTORY_ADJUSTMENT' },
                select: { id: true },
            });
            if (!sloc)
                throw new common_1.BadRequestException('Scrap location not found, inactive or not a stock loss (inventory adjustment) location');
        }
        if (sourceLocationId === scrapLocationId) {
            throw new common_1.BadRequestException('Source location and scrap location cannot be identical');
        }
        const scrapQty = new client_1.Prisma.Decimal(dto.quantity);
        if (!scrapQty.gt(0)) {
            throw new common_1.BadRequestException('Scrap quantity must be greater than zero');
        }
        let lotId = null;
        if (product.trackingMethod !== 'NONE') {
            if (!dto.lotId) {
                throw new common_1.BadRequestException(`Lot/Serial selection is required for tracked product "${product.name}" (${product.trackingMethod})`);
            }
            const lot = await this.prisma.lotSerial.findFirst({
                where: { id: dto.lotId, tenantId, companyId, productId: product.id },
            });
            if (!lot) {
                throw new common_1.BadRequestException(`Lot/Serial not found for product "${product.name}"`);
            }
            if (product.trackingMethod === 'SERIAL' && !scrapQty.equals(1)) {
                throw new common_1.BadRequestException(`Serial-numbered product "${product.name}" can only be scrapped in quantity of 1 per order`);
            }
            lotId = lot.id;
        }
        else if (dto.lotId) {
            throw new common_1.BadRequestException(`Untracked product "${product.name}" cannot have a lot or serial number`);
        }
        const latestValuation = await this.prisma.stockValuationLayer.findFirst({
            where: { tenantId, companyId, productId: product.id },
            orderBy: { createdAt: 'desc' },
            select: { unitCost: true },
        });
        const unitCost = latestValuation?.unitCost ?? product.purchasePrice ?? inventory_constants_1.ZERO;
        const totalCost = unitCost.mul(scrapQty).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
        const scrapId = await this.prisma.$transaction(async (tx) => {
            const scrapNumber = await this.generateScrapNumber(tx, tenantId, companyId);
            const row = await tx.scrapOrder.create({
                data: {
                    tenantId,
                    companyId,
                    scrapNumber,
                    productId: product.id,
                    lotId,
                    sourceLocationId,
                    scrapLocationId,
                    quantity: scrapQty,
                    uomId: uom.id,
                    unitCost,
                    totalCost,
                    reason: dto.reason?.trim() || null,
                    origin: dto.origin?.trim() || null,
                    status: 'DRAFT',
                    createdById: userId,
                },
            });
            return row.id;
        });
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'inventory.scrap.created',
            entity: 'ScrapOrder',
            entityId: scrapId,
            payload: { productId: product.id, quantity: scrapQty.toString(), lotId },
        });
        if (dto.autoValidate) {
            return this.validate(actor, scrapId, {});
        }
        return this.findById(actor, scrapId);
    }
    async validate(actor, id, dto) {
        const { tenantId, companyId, userId } = actor;
        const existing = await this.prisma.scrapOrder.findFirst({
            where: { id, tenantId, companyId },
            include: scrapInclude,
        });
        if (!existing) {
            throw new common_1.NotFoundException(`Scrap order "${id}" was not found`);
        }
        if (existing.status !== 'DRAFT') {
            throw new common_1.ConflictException(`Scrap order ${existing.scrapNumber} is already ${existing.status} and cannot be validated`);
        }
        const now = new Date();
        const year = (0, date_range_1.jakartaDay)(now).getUTCFullYear();
        await this.prisma.$transaction(async (tx) => {
            await this.ledger.lockProducts(tx, companyId, [existing.productId]);
            const claimed = await tx.scrapOrder.updateMany({
                where: { id: existing.id, tenantId, companyId, status: 'DRAFT' },
                data: { validatedById: userId },
            });
            if (claimed.count === 0) {
                throw new common_1.ConflictException(`Scrap order ${existing.scrapNumber} was already validated or cancelled by someone else`);
            }
            const baseQty = (0, inventory_constants_1.toBaseQuantity)(existing.quantity, existing.uom.conversionFactor, existing.product.baseUom.conversionFactor);
            const onHandMap = await this.ledger.onHandAtLocation(tx, companyId, existing.sourceLocationId, [existing.productId]);
            const reservedMap = await this.ledger.reservedAtLocation(tx, companyId, existing.sourceLocationId, [existing.productId]);
            const onHand = onHandMap.get(existing.productId) ?? inventory_constants_1.ZERO;
            const reserved = reservedMap.get(existing.productId) ?? inventory_constants_1.ZERO;
            const available = onHand.sub(reserved);
            if (available.lt(baseQty)) {
                throw new common_1.BadRequestException(`Insufficient stock at source location. Available: ${(0, inventory_constants_1.formatQuantity)(available)} ${existing.product.baseUom.symbol}, Requested: ${(0, inventory_constants_1.formatQuantity)(baseQty)}`);
            }
            if (existing.lotId) {
                const [onHandLot, heldLot, reservedLot] = await Promise.all([
                    this.ledger.onHandOfLots(tx, companyId, existing.sourceLocationId, [existing.lotId]),
                    this.ledger.heldOnLots(tx, companyId, existing.sourceLocationId, [existing.lotId]),
                    this.ledger.reservedOnLots(tx, companyId, existing.sourceLocationId, [existing.lotId]),
                ]);
                const lotBalance = (onHandLot.get(existing.lotId) ?? inventory_constants_1.ZERO).sub(heldLot.get(existing.lotId) ?? inventory_constants_1.ZERO).sub(reservedLot.get(existing.lotId) ?? inventory_constants_1.ZERO);
                if (lotBalance.lt(baseQty)) {
                    throw new common_1.BadRequestException(`Insufficient stock for Lot/Serial "${existing.lot?.lotNumber}" at source location. Available: ${lotBalance.toString()}, Requested: ${baseQty.toString()}`);
                }
            }
            const opSeq = await tx.companyDocumentSequence.upsert({
                where: { companyId_type_year: { companyId, type: 'STOCK_SCRAP_OP', year } },
                create: { tenantId, companyId, type: 'STOCK_SCRAP_OP', year, lastNumber: 1 },
                update: { lastNumber: { increment: 1 } },
            });
            const opDocNumber = `SCR-OP/${year}/${String(opSeq.lastNumber).padStart(5, '0')}`;
            const op = await tx.stockOperation.create({
                data: {
                    tenantId,
                    companyId,
                    documentNumber: opDocNumber,
                    type: 'ADJUSTMENT',
                    adjustmentReason: 'DAMAGED',
                    status: 'DONE',
                    warehouseId: existing.sourceLocation.warehouseId,
                    sourceLocationId: existing.sourceLocationId,
                    destinationLocationId: existing.scrapLocationId,
                    scheduledDate: now,
                    validatedAt: now,
                    validatedById: userId,
                    notes: `Scrap Order ${existing.scrapNumber}: ${dto.reason || existing.reason || 'Inventory Scrap'}`,
                    createdById: userId,
                },
            });
            const fallbackUnitCost = existing.product.purchasePrice ?? inventory_constants_1.ZERO;
            const fallbackTotalValue = fallbackUnitCost.mul(baseQty).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
            const pieces = await this.ledger.freePieces(tx, companyId, existing.sourceLocationId, existing.productId, existing.lotId, baseQty, undefined, new Map());
            const got = pieces.reduce((sum, x) => sum.add(x.base), inventory_constants_1.ZERO);
            if (baseQty.gt(got)) {
                if (existing.lotId)
                    throw new common_1.BadRequestException(`Insufficient free stock for Lot/Serial "${existing.lot?.lotNumber}" at the source location`);
                pieces.push({ locationId: existing.sourceLocationId, base: baseQty.sub(got) });
            }
            let movement = null;
            let quantityLeft = existing.quantity;
            let valueLeft = fallbackTotalValue;
            for (let k = 0; k < pieces.length; k++) {
                const piece = pieces[k];
                const last = k === pieces.length - 1;
                const quantity = last ? quantityLeft : existing.quantity.mul(piece.base).div(baseQty);
                const value = last ? valueLeft : fallbackUnitCost.mul(piece.base).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
                quantityLeft = quantityLeft.sub(quantity);
                valueLeft = valueLeft.sub(value);
                const line = await tx.stockOperationLine.create({
                    data: {
                        tenantId,
                        companyId,
                        operationId: op.id,
                        sequence: k + 1,
                        productId: existing.productId,
                        uomId: existing.uomId,
                        plannedQuantity: quantity,
                        doneQuantity: quantity,
                        lotId: existing.lotId,
                        lotNumberSnapshot: existing.lot?.lotNumber ?? null,
                        sourceLocationId: piece.locationId === existing.sourceLocationId ? null : piece.locationId,
                    },
                });
                const created = await tx.stockMovement.create({
                    data: {
                        tenantId,
                        companyId,
                        operationId: op.id,
                        operationLineId: line.id,
                        productId: existing.productId,
                        sourceLocationId: piece.locationId,
                        destinationLocationId: existing.scrapLocationId,
                        quantity,
                        uomId: existing.uomId,
                        baseQuantity: piece.base,
                        lotId: existing.lotId,
                        lotNumberSnapshot: existing.lot?.lotNumber ?? null,
                        unitCost: fallbackUnitCost,
                        totalValue: value,
                        effectiveAt: now,
                        createdById: userId,
                    },
                });
                movement ??= created;
            }
            await this.valuation.recordOperationValuation(tx, actor, op.id);
            const valuedMovements = await tx.stockMovement.findMany({
                where: { operationId: op.id },
                select: { totalValue: true },
            });
            const actualTotalCost = valuedMovements
                .reduce((sum, m) => sum.add(new client_1.Prisma.Decimal(m.totalValue).abs()), inventory_constants_1.ZERO)
                .toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
            const actualUnitCost = baseQty.gt(0)
                ? actualTotalCost.div(baseQty).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP)
                : inventory_constants_1.ZERO;
            await tx.scrapOrder.update({
                where: { id: existing.id },
                data: {
                    status: 'VALIDATED',
                    unitCost: actualUnitCost,
                    totalCost: actualTotalCost,
                    stockOperationId: op.id,
                    stockMovementId: movement.id,
                    validatedById: userId,
                    validatedAt: now,
                    reason: dto.reason?.trim() || existing.reason,
                },
            });
        }, { timeout: 20000, maxWait: 10000 });
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'inventory.scrap.validated',
            entity: 'ScrapOrder',
            entityId: id,
            payload: { scrapNumber: existing.scrapNumber },
        });
        return this.findById(actor, id);
    }
    async cancel(actor, id) {
        const { tenantId, companyId, userId } = actor;
        const existing = await this.prisma.scrapOrder.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing) {
            throw new common_1.NotFoundException(`Scrap order "${id}" was not found`);
        }
        if (existing.status !== 'DRAFT') {
            throw new common_1.BadRequestException(`Only DRAFT scrap orders can be cancelled. Current status: ${existing.status}`);
        }
        const cancelled = await this.prisma.scrapOrder.updateMany({
            where: { id, tenantId, companyId, status: 'DRAFT' },
            data: { status: 'CANCELLED' },
        });
        if (cancelled.count === 0) {
            throw new common_1.ConflictException(`Scrap order ${existing.scrapNumber} was changed by someone else and can no longer be cancelled`);
        }
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'inventory.scrap.cancelled',
            entity: 'ScrapOrder',
            entityId: id,
            payload: { scrapNumber: existing.scrapNumber },
        });
        return this.findById(actor, id);
    }
    async remove(actor, id) {
        const { tenantId, companyId, userId } = actor;
        const existing = await this.prisma.scrapOrder.findFirst({
            where: { id, tenantId, companyId },
            select: { id: true, status: true, scrapNumber: true },
        });
        if (!existing) {
            throw new common_1.NotFoundException(`Scrap order "${id}" was not found`);
        }
        if (existing.status === 'VALIDATED') {
            throw new common_1.BadRequestException('Validated scrap orders cannot be deleted.');
        }
        const deleted = await this.prisma.scrapOrder.deleteMany({
            where: { id, tenantId, companyId, status: { in: ['DRAFT', 'CANCELLED'] } },
        });
        if (deleted.count === 0) {
            throw new common_1.ConflictException(`Scrap order ${existing.scrapNumber} was changed by someone else and can no longer be deleted`);
        }
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'inventory.scrap.deleted',
            entity: 'ScrapOrder',
            entityId: id,
            payload: { scrapNumber: existing.scrapNumber },
        });
    }
    async generateScrapNumber(tx, tenantId, companyId) {
        const year = (0, date_range_1.jakartaDay)().getUTCFullYear();
        const seq = await tx.companyDocumentSequence.upsert({
            where: { companyId_type_year: { companyId, type: 'STOCK_SCRAP', year } },
            create: { tenantId, companyId, type: 'STOCK_SCRAP', year, lastNumber: 1 },
            update: { lastNumber: { increment: 1 } },
        });
        return `SCR/${year}/${String(seq.lastNumber).padStart(5, '0')}`;
    }
    toScrapDto(r) {
        return {
            id: r.id,
            companyId: r.companyId,
            scrapNumber: r.scrapNumber,
            productId: r.productId,
            productName: r.product.name,
            productSku: r.product.internalReference,
            lotId: r.lotId,
            lotNumber: r.lot?.lotNumber ?? null,
            sourceLocationId: r.sourceLocationId,
            sourceLocationCode: r.sourceLocation.code,
            sourceLocationName: r.sourceLocation.name,
            scrapLocationId: r.scrapLocationId,
            scrapLocationCode: r.scrapLocation.code,
            scrapLocationName: r.scrapLocation.name,
            quantity: r.quantity.toString(),
            uomId: r.uomId,
            uomSymbol: r.uom.symbol,
            unitCost: r.unitCost.toFixed(2),
            totalCost: r.totalCost.toFixed(2),
            reason: r.reason,
            status: r.status,
            origin: r.origin,
            stockOperationId: r.stockOperationId,
            stockMovementId: r.stockMovementId,
            createdById: r.createdById,
            validatedById: r.validatedById,
            validatedAt: r.validatedAt?.toISOString() ?? null,
            createdAt: r.createdAt.toISOString(),
            updatedAt: r.updatedAt.toISOString(),
        };
    }
};
exports.ScrapService = ScrapService;
exports.ScrapService = ScrapService = ScrapService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        stock_ledger_repository_1.StockLedgerRepository,
        warehouses_service_1.WarehousesService,
        inventory_valuation_service_1.InventoryValuationService])
], ScrapService);
//# sourceMappingURL=scrap.service.js.map