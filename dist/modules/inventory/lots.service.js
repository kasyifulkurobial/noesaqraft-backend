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
exports.LotsService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
function computeExpirationStatus(expirationDate, alertDate, now = new Date(), removalDate = null) {
    if (!expirationDate)
        return 'NO_EXPIRY';
    if (expirationDate.getTime() < now.getTime() || (removalDate && removalDate.getTime() <= now.getTime()))
        return 'EXPIRED';
    if (alertDate && alertDate.getTime() <= now.getTime())
        return 'EXPIRING_SOON';
    const thirtyDays = 30 * 24 * 60 * 60 * 1000;
    if (expirationDate.getTime() - now.getTime() <= thirtyDays)
        return 'EXPIRING_SOON';
    return 'GOOD';
}
let LotsService = class LotsService {
    prisma;
    audit;
    constructor(prisma, audit) {
        this.prisma = prisma;
        this.audit = audit;
    }
    async findAll(actor, q) {
        const { tenantId, companyId } = actor;
        const page = q.page ?? 1;
        const limit = q.limit ?? 20;
        const where = {
            tenantId,
            companyId,
            ...(q.productId ? { productId: q.productId } : {}),
            ...(q.search
                ? {
                    OR: [
                        { lotNumber: { contains: q.search, mode: 'insensitive' } },
                        { product: { name: { contains: q.search, mode: 'insensitive' } } },
                        { product: { internalReference: { contains: q.search, mode: 'insensitive' } } },
                    ],
                }
                : {}),
        };
        const now = new Date();
        const inThirtyDays = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        const notRemoved = { OR: [{ removalDate: null }, { removalDate: { gt: now } }] };
        if (q.expirationStatus === 'EXPIRED') {
            where.AND = [{ expirationDate: { not: null } }, { OR: [{ expirationDate: { lt: now } }, { removalDate: { lte: now } }] }];
        }
        else if (q.expirationStatus === 'NO_EXPIRY') {
            where.expirationDate = null;
        }
        else if (q.expirationStatus === 'EXPIRING_SOON') {
            where.AND = [{ expirationDate: { gte: now } }, notRemoved, { OR: [{ expirationDate: { lte: inThirtyDays } }, { alertDate: { lte: now } }] }];
        }
        else if (q.expirationStatus === 'GOOD') {
            where.AND = [{ expirationDate: { gt: inThirtyDays } }, notRemoved, { OR: [{ alertDate: null }, { alertDate: { gt: now } }] }];
        }
        const [total, rows] = await Promise.all([
            this.prisma.lotSerial.count({ where }),
            this.prisma.lotSerial.findMany({
                where,
                include: {
                    product: {
                        select: {
                            name: true,
                            internalReference: true,
                            baseUom: { select: { symbol: true } },
                        },
                    },
                },
                orderBy: [{ expirationDate: 'asc' }, { createdAt: 'desc' }],
                skip: (page - 1) * limit,
                take: limit,
            }),
        ]);
        if (rows.length === 0) {
            return { items: [], total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
        }
        const lotIds = rows.map((r) => r.id);
        const balanceRows = await this.prisma.$queryRaw `
      SELECT m."lotId",
        SUM(CASE WHEN d.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END) -
        SUM(CASE WHEN s.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END) AS qty
      FROM mod_inventory_movements m
      JOIN mod_inventory_locations s ON s.id = m."sourceLocationId"
      JOIN mod_inventory_locations d ON d.id = m."destinationLocationId"
      WHERE m."companyId" = ${companyId} AND m."lotId" IN (${client_1.Prisma.join(lotIds)})
      GROUP BY m."lotId"
    `;
        const balances = new Map();
        for (const b of balanceRows) {
            balances.set(b.lotId, new client_1.Prisma.Decimal(b.qty ?? 0));
        }
        const items = rows.map((r) => {
            const expStatus = computeExpirationStatus(r.expirationDate, r.alertDate, now, r.removalDate);
            return {
                id: r.id,
                companyId: r.companyId,
                productId: r.productId,
                productName: r.product.name,
                productSku: r.product.internalReference,
                baseUomSymbol: r.product.baseUom.symbol,
                lotNumber: r.lotNumber,
                expirationDate: r.expirationDate?.toISOString() ?? null,
                useDate: r.useDate?.toISOString() ?? null,
                removalDate: r.removalDate?.toISOString() ?? null,
                alertDate: r.alertDate?.toISOString() ?? null,
                notes: r.notes,
                onHandQuantity: (balances.get(r.id) ?? new client_1.Prisma.Decimal(0)).toString(),
                expirationStatus: expStatus,
                createdAt: r.createdAt.toISOString(),
                updatedAt: r.updatedAt.toISOString(),
            };
        });
        return {
            items,
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
        };
    }
    async findById(actor, id) {
        const { tenantId, companyId } = actor;
        const lot = await this.prisma.lotSerial.findFirst({
            where: { id, tenantId, companyId },
            include: {
                product: {
                    select: {
                        name: true,
                        internalReference: true,
                        baseUom: { select: { symbol: true } },
                    },
                },
            },
        });
        if (!lot) {
            throw new common_1.NotFoundException(`Lot or serial number "${id}" was not found.`);
        }
        const locationRows = await this.prisma.$queryRaw `
      SELECT l.id AS "locationId", l.code AS "locationCode", l.name AS "locationName",
        SUM(CASE WHEN m."destinationLocationId" = l.id THEN m."baseQuantity" ELSE -m."baseQuantity" END) AS qty
      FROM mod_inventory_movements m
      JOIN mod_inventory_locations l ON (l.id = m."destinationLocationId" OR l.id = m."sourceLocationId")
      WHERE m."companyId" = ${companyId} AND m."lotId" = ${id} AND l.type IN ('INTERNAL','TRANSIT')
      GROUP BY l.id, l.code, l.name
      HAVING SUM(CASE WHEN m."destinationLocationId" = l.id THEN m."baseQuantity" ELSE -m."baseQuantity" END) > 0
      ORDER BY l.code ASC
    `;
        const locations = locationRows.map((loc) => ({
            locationId: loc.locationId,
            locationCode: loc.locationCode,
            locationName: loc.locationName,
            quantity: new client_1.Prisma.Decimal(loc.qty ?? 0).toString(),
            uomSymbol: lot.product.baseUom.symbol,
        }));
        const totalOnHand = locations.reduce((acc, loc) => acc.add(new client_1.Prisma.Decimal(loc.quantity)), new client_1.Prisma.Decimal(0));
        return {
            id: lot.id,
            companyId: lot.companyId,
            productId: lot.productId,
            productName: lot.product.name,
            productSku: lot.product.internalReference,
            baseUomSymbol: lot.product.baseUom.symbol,
            lotNumber: lot.lotNumber,
            expirationDate: lot.expirationDate?.toISOString() ?? null,
            useDate: lot.useDate?.toISOString() ?? null,
            removalDate: lot.removalDate?.toISOString() ?? null,
            alertDate: lot.alertDate?.toISOString() ?? null,
            notes: lot.notes,
            onHandQuantity: totalOnHand.toString(),
            expirationStatus: computeExpirationStatus(lot.expirationDate, lot.alertDate, new Date(), lot.removalDate),
            locations,
            createdAt: lot.createdAt.toISOString(),
            updatedAt: lot.updatedAt.toISOString(),
        };
    }
    async getTraceability(actor, id) {
        const lot = await this.findById(actor, id);
        const movements = await this.prisma.stockMovement.findMany({
            where: { companyId: actor.companyId, lotId: id },
            include: {
                sourceLocation: { select: { code: true, type: true } },
                destinationLocation: { select: { code: true, type: true } },
                uom: { select: { symbol: true } },
                operation: {
                    select: {
                        documentNumber: true,
                        type: true,
                        partner: { select: { name: true } },
                        salesOrder: { select: { documentNumber: true } },
                        purchaseOrder: { select: { documentNumber: true } },
                    },
                },
            },
            orderBy: { effectiveAt: 'asc' },
        });
        const rows = movements.map((m) => {
            const originDoc = m.operation.salesOrder?.documentNumber ??
                m.operation.purchaseOrder?.documentNumber ??
                null;
            return {
                movementId: m.id,
                effectiveAt: m.effectiveAt.toISOString(),
                operationId: m.operationId,
                operationNumber: m.operation.documentNumber,
                operationType: m.operation.type,
                sourceLocationCode: m.sourceLocation.code,
                destinationLocationCode: m.destinationLocation.code,
                quantity: m.quantity.toString(),
                uomSymbol: m.uom.symbol,
                originDocumentNumber: originDoc,
                partnerName: m.operation.partner?.name ?? null,
                direction: (m.sourceLocation.type === 'SUPPLIER' ? 'IN' : m.destinationLocation.type === 'CUSTOMER' ? 'OUT' : 'INTERNAL'),
            };
        });
        const eventOf = (m, locationCode) => ({
            operationId: m.operationId,
            operationNumber: m.operation.documentNumber,
            effectiveAt: m.effectiveAt.toISOString(),
            partnerName: m.operation.partner?.name ?? null,
            originDocumentNumber: null,
            quantity: m.quantity.toString(),
            uomSymbol: m.uom.symbol,
            locationCode,
        });
        const upstream = movements
            .filter((m) => m.sourceLocation.type === 'SUPPLIER')
            .map((m) => ({ ...eventOf(m, m.destinationLocation.code), originDocumentNumber: m.operation.purchaseOrder?.documentNumber ?? null }));
        const downstream = movements
            .filter((m) => m.destinationLocation.type === 'CUSTOMER')
            .map((m) => ({ ...eventOf(m, m.sourceLocation.code), originDocumentNumber: m.operation.salesOrder?.documentNumber ?? null }));
        return {
            lot,
            movements: rows,
            upstream,
            downstream,
        };
    }
    async create(actor, dto) {
        const { tenantId, companyId, userId } = actor;
        const product = await this.prisma.product.findFirst({
            where: { id: dto.productId, tenantId, companyId, isActive: true },
            select: { id: true, name: true, trackingMethod: true },
        });
        if (!product) {
            throw new common_1.NotFoundException(`Product not found or inactive in this company.`);
        }
        if (product.trackingMethod === 'NONE') {
            throw new common_1.BadRequestException(`Product "${product.name}" does not have tracking enabled.`);
        }
        const cleanLotNumber = dto.lotNumber.trim();
        const existing = await this.prisma.lotSerial.findUnique({
            where: {
                companyId_productId_lotNumber: {
                    companyId,
                    productId: product.id,
                    lotNumber: cleanLotNumber,
                },
            },
        });
        if (existing) {
            throw new common_1.ConflictException(`Lot/Serial number "${cleanLotNumber}" already exists for product "${product.name}".`);
        }
        const created = await this.prisma.lotSerial.create({
            data: {
                tenantId,
                companyId,
                productId: product.id,
                lotNumber: cleanLotNumber,
                expirationDate: dto.expirationDate ? new Date(dto.expirationDate) : null,
                useDate: dto.useDate ? new Date(dto.useDate) : null,
                removalDate: dto.removalDate ? new Date(dto.removalDate) : null,
                alertDate: dto.alertDate ? new Date(dto.alertDate) : null,
                notes: dto.notes?.trim() || null,
            },
        });
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'inventory.lot.created',
            entity: 'LotSerial',
            entityId: created.id,
            payload: { lotNumber: created.lotNumber, productId: created.productId },
        });
        return this.findById(actor, created.id);
    }
    async update(actor, id, dto) {
        const { tenantId, companyId, userId } = actor;
        const existing = await this.prisma.lotSerial.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing) {
            throw new common_1.NotFoundException(`Lot or serial number "${id}" was not found.`);
        }
        const updated = await this.prisma.lotSerial.update({
            where: { id },
            data: {
                expirationDate: dto.expirationDate !== undefined ? (dto.expirationDate ? new Date(dto.expirationDate) : null) : undefined,
                useDate: dto.useDate !== undefined ? (dto.useDate ? new Date(dto.useDate) : null) : undefined,
                removalDate: dto.removalDate !== undefined ? (dto.removalDate ? new Date(dto.removalDate) : null) : undefined,
                alertDate: dto.alertDate !== undefined ? (dto.alertDate ? new Date(dto.alertDate) : null) : undefined,
                notes: dto.notes !== undefined ? (dto.notes?.trim() || null) : undefined,
            },
        });
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'inventory.lot.updated',
            entity: 'LotSerial',
            entityId: updated.id,
            payload: { lotNumber: updated.lotNumber },
        });
        return this.findById(actor, updated.id);
    }
};
exports.LotsService = LotsService;
exports.LotsService = LotsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService])
], LotsService);
//# sourceMappingURL=lots.service.js.map