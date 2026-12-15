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
exports.OperationTypesService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const warehouses_service_1 = require("./warehouses.service");
const inventory_constants_1 = require("./inventory.constants");
const configInclude = {
    warehouse: { select: { name: true, code: true } },
    defaultSourceLocation: { select: { code: true, name: true } },
    defaultDestinationLocation: { select: { code: true, name: true } },
};
let OperationTypesService = class OperationTypesService {
    prisma;
    audit;
    warehouses;
    constructor(prisma, audit, warehouses) {
        this.prisma = prisma;
        this.audit = audit;
        this.warehouses = warehouses;
    }
    async ensureDefaults(tenantId, companyId) {
        const virtual = await this.warehouses.ensureVirtualLocations(this.prisma, tenantId, companyId);
        const [whList, existing] = await Promise.all([
            this.prisma.warehouse.findMany({
                where: { tenantId, companyId, isActive: true },
                select: { id: true, name: true, code: true, stockLocationId: true },
                orderBy: { code: 'asc' },
            }),
            this.prisma.operationTypeConfig.findMany({
                where: { tenantId, companyId },
                select: { warehouseId: true, type: true, sequencePrefix: true },
            }),
        ]);
        const hasType = (warehouseId, type) => existing.some((e) => e.warehouseId === warehouseId && e.type === type);
        const usedPrefixes = new Set(existing.map((e) => e.sequencePrefix.toUpperCase()));
        const uniquePrefix = (desired) => {
            const base = desired.toUpperCase().slice(0, 20);
            if (!usedPrefixes.has(base)) {
                usedPrefixes.add(base);
                return base;
            }
            let n = 2;
            while (usedPrefixes.has(`${base}-${n}`))
                n++;
            const candidate = `${base}-${n}`.slice(0, 20);
            usedPrefixes.add(candidate);
            return candidate;
        };
        const toCreate = [];
        whList.forEach((wh, idx) => {
            const baseSeq = (idx + 1) * 10;
            if (!hasType(wh.id, 'RECEIPT')) {
                toCreate.push({
                    tenantId,
                    companyId,
                    warehouseId: wh.id,
                    type: 'RECEIPT',
                    name: 'Receipts',
                    sequencePrefix: uniquePrefix(`${wh.code}/IN`),
                    defaultSourceLocationId: virtual.SUPPLIER,
                    defaultDestinationLocationId: wh.stockLocationId,
                    sequence: baseSeq + 1,
                });
            }
            if (!hasType(wh.id, 'DELIVERY')) {
                toCreate.push({
                    tenantId,
                    companyId,
                    warehouseId: wh.id,
                    type: 'DELIVERY',
                    name: 'Delivery Orders',
                    sequencePrefix: uniquePrefix(`${wh.code}/OUT`),
                    defaultSourceLocationId: wh.stockLocationId,
                    defaultDestinationLocationId: virtual.CUSTOMER,
                    sequence: baseSeq + 2,
                });
            }
            if (!hasType(wh.id, 'INTERNAL_TRANSFER')) {
                toCreate.push({
                    tenantId,
                    companyId,
                    warehouseId: wh.id,
                    type: 'INTERNAL_TRANSFER',
                    name: 'Internal Transfers',
                    sequencePrefix: uniquePrefix(`${wh.code}/INT`),
                    defaultSourceLocationId: wh.stockLocationId,
                    defaultDestinationLocationId: wh.stockLocationId,
                    sequence: baseSeq + 3,
                });
            }
        });
        const firstStockLocationId = whList[0]?.stockLocationId ?? null;
        if (!existing.some((e) => e.type === 'ADJUSTMENT')) {
            toCreate.push({
                tenantId,
                companyId,
                warehouseId: null,
                type: 'ADJUSTMENT',
                name: 'Inventory Adjustments',
                sequencePrefix: uniquePrefix('INV/ADJ'),
                defaultSourceLocationId: virtual.INVENTORY_ADJUSTMENT,
                defaultDestinationLocationId: firstStockLocationId,
                sequence: 90,
            });
        }
        if (toCreate.length > 0) {
            await this.prisma.operationTypeConfig.createMany({
                data: toCreate,
                skipDuplicates: true,
            });
        }
    }
    async list(tenantId, companyId, q = {}) {
        await this.ensureDefaults(tenantId, companyId);
        const searchFilter = q.search?.trim()
            ? {
                OR: [
                    { name: { contains: q.search.trim(), mode: client_1.Prisma.QueryMode.insensitive } },
                    { sequencePrefix: { contains: q.search.trim(), mode: client_1.Prisma.QueryMode.insensitive } },
                ],
            }
            : {};
        const rows = await this.prisma.operationTypeConfig.findMany({
            where: {
                tenantId,
                companyId,
                ...(q.warehouseId
                    ? {
                        OR: [{ warehouseId: q.warehouseId }, { warehouseId: null }],
                    }
                    : {}),
                ...(q.type ? { type: q.type } : {}),
                ...(q.includeInactive ? {} : { isActive: true }),
                ...searchFilter,
            },
            include: configInclude,
            orderBy: [{ sequence: 'asc' }, { sequencePrefix: 'asc' }],
        });
        return rows.map((r) => this.toDto(r));
    }
    async get(tenantId, companyId, id) {
        const row = await this.prisma.operationTypeConfig.findFirst({
            where: { id, tenantId, companyId },
            include: configInclude,
        });
        if (!row)
            throw new common_1.NotFoundException('Operation type not found');
        return this.toDto(row);
    }
    async create(tenantId, companyId, userId, dto) {
        const sequencePrefix = dto.sequencePrefix.trim().toUpperCase();
        await this.validateWarehouse(tenantId, companyId, dto.warehouseId ?? null);
        await this.validateLocationsForType(tenantId, companyId, dto.type, dto.defaultSourceLocationId ?? null, dto.defaultDestinationLocationId ?? null);
        let createdId;
        try {
            const created = await this.prisma.operationTypeConfig.create({
                data: {
                    tenantId,
                    companyId,
                    warehouseId: dto.warehouseId ?? null,
                    type: dto.type,
                    name: dto.name.trim(),
                    sequencePrefix,
                    defaultSourceLocationId: dto.defaultSourceLocationId ?? null,
                    defaultDestinationLocationId: dto.defaultDestinationLocationId ?? null,
                    createBackorder: dto.createBackorder ?? 'ASK',
                    reservationMethod: dto.reservationMethod ?? 'AT_CONFIRM',
                    reservationDaysBefore: dto.reservationDaysBefore ?? 0,
                    useCreateLots: dto.useCreateLots ?? true,
                    useExistingLots: dto.useExistingLots ?? true,
                    showOnDashboard: dto.showOnDashboard ?? true,
                    sequence: dto.sequence ?? 10,
                    isActive: dto.isActive ?? true,
                },
                select: { id: true },
            });
            createdId = created.id;
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
                throw new common_1.ConflictException(`The sequence prefix "${sequencePrefix}" is already used by another operation type`);
            }
            throw err;
        }
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'inventory.operation_type.created',
            entity: 'OperationTypeConfig',
            entityId: createdId,
            payload: { name: dto.name.trim(), sequencePrefix, type: dto.type },
        });
        return this.get(tenantId, companyId, createdId);
    }
    async update(tenantId, companyId, userId, id, dto) {
        const existing = await this.prisma.operationTypeConfig.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing)
            throw new common_1.NotFoundException('Operation type not found');
        const nextSourceId = dto.defaultSourceLocationId !== undefined ? dto.defaultSourceLocationId : existing.defaultSourceLocationId;
        const nextDestId = dto.defaultDestinationLocationId !== undefined
            ? dto.defaultDestinationLocationId
            : existing.defaultDestinationLocationId;
        await this.validateLocationsForType(tenantId, companyId, existing.type, nextSourceId, nextDestId);
        const sequencePrefix = dto.sequencePrefix !== undefined ? dto.sequencePrefix.trim().toUpperCase() : undefined;
        try {
            await this.prisma.operationTypeConfig.update({
                where: { id },
                data: {
                    name: dto.name?.trim(),
                    sequencePrefix,
                    defaultSourceLocationId: dto.defaultSourceLocationId,
                    defaultDestinationLocationId: dto.defaultDestinationLocationId,
                    createBackorder: dto.createBackorder,
                    reservationMethod: dto.reservationMethod,
                    reservationDaysBefore: dto.reservationDaysBefore,
                    useCreateLots: dto.useCreateLots,
                    useExistingLots: dto.useExistingLots,
                    showOnDashboard: dto.showOnDashboard,
                    isActive: dto.isActive,
                    sequence: dto.sequence,
                },
            });
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
                throw new common_1.ConflictException(`The sequence prefix "${sequencePrefix}" is already used by another operation type`);
            }
            throw err;
        }
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'inventory.operation_type.updated',
            entity: 'OperationTypeConfig',
            entityId: id,
            payload: { ...dto },
        });
        return this.get(tenantId, companyId, id);
    }
    async findForOperation(db, companyId, type, warehouseId) {
        if (warehouseId) {
            const scoped = await db.operationTypeConfig.findFirst({
                where: { companyId, type, warehouseId, isActive: true },
                orderBy: { sequence: 'asc' },
            });
            if (scoped)
                return scoped;
        }
        return db.operationTypeConfig.findFirst({
            where: { companyId, type, isActive: true },
            orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
        });
    }
    async validateWarehouse(tenantId, companyId, warehouseId) {
        if (!warehouseId)
            return;
        const wh = await this.prisma.warehouse.findFirst({
            where: { id: warehouseId, tenantId, companyId },
            select: { id: true },
        });
        if (!wh)
            throw new common_1.BadRequestException('Warehouse not found in this company');
    }
    async validateLocationsForType(tenantId, companyId, type, sourceLocationId, destinationLocationId) {
        const owned = (t) => inventory_constants_1.OWNED_LOCATION_TYPES.includes(t);
        if (sourceLocationId) {
            const src = await this.prisma.stockLocation.findFirst({
                where: { id: sourceLocationId, tenantId, companyId, isActive: true },
            });
            if (!src)
                throw new common_1.BadRequestException('Default source location not found or inactive');
            const validSrc = {
                RECEIPT: src.type === 'SUPPLIER' || src.type === 'CUSTOMER',
                DELIVERY: owned(src.type),
                INTERNAL_TRANSFER: owned(src.type),
                ADJUSTMENT: src.type === 'INVENTORY_ADJUSTMENT',
                PRODUCTION: false,
            };
            if (!validSrc[type]) {
                throw new common_1.BadRequestException(`Default source location "${src.code}" is not valid for ${type}`);
            }
        }
        if (destinationLocationId) {
            const dst = await this.prisma.stockLocation.findFirst({
                where: { id: destinationLocationId, tenantId, companyId, isActive: true },
            });
            if (!dst)
                throw new common_1.BadRequestException('Default destination location not found or inactive');
            const validDst = {
                RECEIPT: owned(dst.type),
                DELIVERY: dst.type === 'CUSTOMER' || dst.type === 'SUPPLIER',
                INTERNAL_TRANSFER: owned(dst.type),
                ADJUSTMENT: owned(dst.type),
                PRODUCTION: false,
            };
            if (!validDst[type]) {
                throw new common_1.BadRequestException(`Default destination location "${dst.code}" is not valid for ${type}`);
            }
        }
    }
    toDto(row) {
        return {
            id: row.id,
            warehouseId: row.warehouseId,
            warehouseName: row.warehouse?.name ?? null,
            warehouseCode: row.warehouse?.code ?? null,
            type: row.type,
            name: row.name,
            sequencePrefix: row.sequencePrefix,
            defaultSourceLocationId: row.defaultSourceLocationId,
            defaultSourceLocationCode: row.defaultSourceLocation?.code ?? null,
            defaultSourceLocationName: row.defaultSourceLocation?.name ?? null,
            defaultDestinationLocationId: row.defaultDestinationLocationId,
            defaultDestinationLocationCode: row.defaultDestinationLocation?.code ?? null,
            defaultDestinationLocationName: row.defaultDestinationLocation?.name ?? null,
            createBackorder: row.createBackorder,
            reservationMethod: row.reservationMethod,
            reservationDaysBefore: row.reservationDaysBefore,
            useCreateLots: row.useCreateLots,
            useExistingLots: row.useExistingLots,
            showOnDashboard: row.showOnDashboard,
            isActive: row.isActive,
            sequence: row.sequence,
            createdAt: row.createdAt.toISOString(),
            updatedAt: row.updatedAt.toISOString(),
        };
    }
};
exports.OperationTypesService = OperationTypesService;
exports.OperationTypesService = OperationTypesService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        warehouses_service_1.WarehousesService])
], OperationTypesService);
//# sourceMappingURL=operation-types.service.js.map