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
exports.StorageCategoriesService = exports.SaveStorageCategoryDto = exports.StorageCapacityDto = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
class StorageCapacityDto {
    productId;
    quantity;
}
exports.StorageCapacityDto = StorageCapacityDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Invalid product ID' }),
    __metadata("design:type", String)
], StorageCapacityDto.prototype, "productId", void 0);
__decorate([
    (0, class_validator_1.IsNumber)({ maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false }),
    (0, class_validator_1.Min)(0.0001, { message: 'The capacity must be greater than 0' }),
    __metadata("design:type", Number)
], StorageCapacityDto.prototype, "quantity", void 0);
class SaveStorageCategoryDto {
    name;
    allowNewProduct;
    isActive;
    capacities;
}
exports.SaveStorageCategoryDto = SaveStorageCategoryDto;
__decorate([
    (0, class_validator_1.IsNotEmpty)({ message: 'The name is required' }),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], SaveStorageCategoryDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['EMPTY', 'SAME', 'MIXED']),
    __metadata("design:type", String)
], SaveStorageCategoryDto.prototype, "allowNewProduct", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], SaveStorageCategoryDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => StorageCapacityDto),
    __metadata("design:type", Array)
], SaveStorageCategoryDto.prototype, "capacities", void 0);
let StorageCategoriesService = class StorageCategoriesService {
    prisma;
    audit;
    constructor(prisma, audit) {
        this.prisma = prisma;
        this.audit = audit;
    }
    async list(actor, includeInactive = false) {
        const rows = await this.prisma.storageCategory.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId, ...(includeInactive ? {} : { isActive: true }) },
            orderBy: { name: 'asc' },
        });
        return this.toDtos(actor, rows);
    }
    async get(actor, id) {
        const row = await this.prisma.storageCategory.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!row)
            throw new common_1.NotFoundException('Storage category not found');
        return (await this.toDtos(actor, [row]))[0];
    }
    async create(actor, dto) {
        const capacities = await this.checkedCapacities(actor, dto.capacities ?? []);
        const id = await this.prisma.$transaction(async (tx) => {
            try {
                const row = await tx.storageCategory.create({
                    data: { tenantId: actor.tenantId, companyId: actor.companyId, name: dto.name.trim(), allowNewProduct: dto.allowNewProduct ?? 'MIXED', isActive: dto.isActive ?? true },
                });
                if (capacities.length > 0)
                    await tx.storageCapacity.createMany({ data: capacities.map((c) => ({ tenantId: actor.tenantId, companyId: actor.companyId, storageCategoryId: row.id, productId: c.productId, quantity: c.quantity })) });
                return row.id;
            }
            catch (err) {
                if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                    throw new common_1.ConflictException(`A storage category named "${dto.name.trim()}" already exists`);
                throw err;
            }
        });
        await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'inventory.storage_category.created', entity: 'StorageCategory', entityId: id, payload: { name: dto.name.trim() } });
        return this.get(actor, id);
    }
    async update(actor, id, dto) {
        const existing = await this.prisma.storageCategory.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
        if (!existing)
            throw new common_1.NotFoundException('Storage category not found');
        const capacities = dto.capacities ? await this.checkedCapacities(actor, dto.capacities) : null;
        await this.prisma.$transaction(async (tx) => {
            try {
                await tx.storageCategory.update({ where: { id }, data: { name: dto.name.trim(), allowNewProduct: dto.allowNewProduct, isActive: dto.isActive } });
            }
            catch (err) {
                if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                    throw new common_1.ConflictException(`A storage category named "${dto.name.trim()}" already exists`);
                throw err;
            }
            if (capacities) {
                await tx.storageCapacity.deleteMany({ where: { storageCategoryId: id } });
                if (capacities.length > 0)
                    await tx.storageCapacity.createMany({ data: capacities.map((c) => ({ tenantId: actor.tenantId, companyId: actor.companyId, storageCategoryId: id, productId: c.productId, quantity: c.quantity })) });
            }
        });
        await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'inventory.storage_category.updated', entity: 'StorageCategory', entityId: id, payload: { name: dto.name } });
        return this.get(actor, id);
    }
    async remove(actor, id) {
        const existing = await this.prisma.storageCategory.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
        if (!existing)
            throw new common_1.NotFoundException('Storage category not found');
        if ((await this.prisma.stockLocation.count({ where: { companyId: actor.companyId, storageCategoryId: id } })) > 0) {
            throw new common_1.BadRequestException('Locations still use this storage category: archive it instead');
        }
        await this.prisma.$transaction([this.prisma.storageCapacity.deleteMany({ where: { storageCategoryId: id } }), this.prisma.storageCategory.delete({ where: { id } })]);
        await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'inventory.storage_category.deleted', entity: 'StorageCategory', entityId: id, payload: {} });
        return { deleted: true };
    }
    async checkedCapacities(actor, capacities) {
        const ids = capacities.map((c) => c.productId);
        if (new Set(ids).size !== ids.length)
            throw new common_1.BadRequestException('A product appears twice in the capacities');
        if (ids.length > 0) {
            const found = await this.prisma.product.count({ where: { id: { in: ids }, tenantId: actor.tenantId, companyId: actor.companyId, productType: 'GOODS' } });
            if (found !== ids.length)
                throw new common_1.BadRequestException('A capacity names a product that was not found or has no stock');
        }
        return capacities.map((c) => ({ productId: c.productId, quantity: new client_1.Prisma.Decimal(c.quantity) }));
    }
    async toDtos(actor, rows) {
        const ids = rows.map((r) => r.id);
        const [capacities, locations] = await Promise.all([
            this.prisma.storageCapacity.findMany({ where: { storageCategoryId: { in: ids } } }),
            this.prisma.stockLocation.groupBy({ by: ['storageCategoryId'], where: { companyId: actor.companyId, storageCategoryId: { in: ids } }, _count: { _all: true } }),
        ]);
        const products = await this.prisma.product.findMany({
            where: { id: { in: capacities.map((c) => c.productId) } },
            select: { id: true, name: true, internalReference: true, baseUom: { select: { symbol: true } } },
        });
        return rows.map((r) => ({
            id: r.id,
            name: r.name,
            allowNewProduct: r.allowNewProduct,
            isActive: r.isActive,
            capacities: capacities
                .filter((c) => c.storageCategoryId === r.id)
                .map((c) => {
                const p = products.find((x) => x.id === c.productId);
                return { productId: c.productId, productName: p?.name ?? '', productSku: p?.internalReference ?? null, baseUomSymbol: p?.baseUom.symbol ?? '', quantity: c.quantity.toString() };
            }),
            locationCount: locations.find((l) => l.storageCategoryId === r.id)?._count._all ?? 0,
        }));
    }
};
exports.StorageCategoriesService = StorageCategoriesService;
exports.StorageCategoriesService = StorageCategoriesService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService])
], StorageCategoriesService);
//# sourceMappingURL=storage-categories.service.js.map