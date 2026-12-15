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
var UomService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.UomService = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const posting_hooks_service_1 = require("../../core/events/posting-hooks.service");
const client_1 = require("@prisma/client");
let UomService = UomService_1 = class UomService {
    prisma;
    audit;
    hooks;
    logger = new common_1.Logger(UomService_1.name);
    constructor(prisma, audit, hooks) {
        this.prisma = prisma;
        this.audit = audit;
        this.hooks = hooks;
    }
    async assertModuleActive(tenantId) {
        const installation = await this.prisma.moduleInstallation.findUnique({
            where: {
                tenantId_moduleId: {
                    tenantId,
                    moduleId: 'products',
                },
            },
        });
        if (!installation || installation.status !== 'INSTALLED') {
            throw new common_1.ForbiddenException('The Products module is not installed or is disabled for this company.');
        }
    }
    async getCategories(tenantId) {
        await this.assertModuleActive(tenantId);
        const categories = await this.prisma.uomCategory.findMany({
            where: { tenantId },
            include: {
                uoms: {
                    orderBy: [{ isBaseUnit: 'desc' }, { name: 'asc' }],
                },
            },
            orderBy: { name: 'asc' },
        });
        return categories.map((c) => ({
            id: c.id,
            tenantId: c.tenantId,
            name: c.name,
            isActive: c.isActive,
            uoms: c.uoms.map((u) => ({
                id: u.id,
                tenantId: u.tenantId,
                categoryId: u.categoryId,
                categoryName: c.name,
                name: u.name,
                symbol: u.symbol,
                conversionFactor: u.conversionFactor.toString(),
                roundingPrecision: u.roundingPrecision.toString(),
                isBaseUnit: u.isBaseUnit,
                isActive: u.isActive,
                coretaxUnitCode: u.coretaxUnitCode,
                createdAt: u.createdAt.toISOString(),
                updatedAt: u.updatedAt.toISOString(),
            })),
            createdAt: c.createdAt.toISOString(),
            updatedAt: c.updatedAt.toISOString(),
        }));
    }
    async createCategory(tenantId, userId, dto) {
        await this.assertModuleActive(tenantId);
        const dup = await this.prisma.uomCategory.findFirst({
            where: { tenantId, name: { equals: dto.name, mode: 'insensitive' } },
        });
        if (dup) {
            throw new common_1.BadRequestException(`UoM category "${dto.name}" already exists.`);
        }
        const created = await this.prisma.uomCategory.create({
            data: { tenantId, name: dto.name, isActive: true },
        });
        await this.audit.log({
            tenantId,
            userId,
            action: 'UOM_CATEGORY_CREATED',
            entity: 'UomCategory',
            entityId: created.id,
            payload: { name: created.name },
        });
        return {
            id: created.id,
            tenantId: created.tenantId,
            name: created.name,
            isActive: created.isActive,
            uoms: [],
            createdAt: created.createdAt.toISOString(),
            updatedAt: created.updatedAt.toISOString(),
        };
    }
    async getUoms(tenantId, categoryId, activeOnly = false) {
        await this.assertModuleActive(tenantId);
        const where = { tenantId };
        if (categoryId) {
            where.categoryId = categoryId;
        }
        if (activeOnly) {
            where.isActive = true;
        }
        const uoms = await this.prisma.uom.findMany({
            where,
            include: {
                category: {
                    select: { name: true },
                },
            },
            orderBy: [{ isBaseUnit: 'desc' }, { name: 'asc' }],
        });
        return uoms.map((u) => ({
            id: u.id,
            tenantId: u.tenantId,
            categoryId: u.categoryId,
            categoryName: u.category.name,
            name: u.name,
            symbol: u.symbol,
            conversionFactor: u.conversionFactor.toString(),
            roundingPrecision: u.roundingPrecision.toString(),
            isBaseUnit: u.isBaseUnit,
            isActive: u.isActive,
            coretaxUnitCode: u.coretaxUnitCode,
            createdAt: u.createdAt.toISOString(),
            updatedAt: u.updatedAt.toISOString(),
        }));
    }
    async findUomById(tenantId, id) {
        await this.assertModuleActive(tenantId);
        const uom = await this.prisma.uom.findFirst({
            where: { id, tenantId },
            include: { category: { select: { name: true } } },
        });
        if (!uom) {
            throw new common_1.NotFoundException('Unit of measure not found.');
        }
        return {
            id: uom.id,
            tenantId: uom.tenantId,
            categoryId: uom.categoryId,
            categoryName: uom.category.name,
            name: uom.name,
            symbol: uom.symbol,
            conversionFactor: uom.conversionFactor.toString(),
            roundingPrecision: uom.roundingPrecision.toString(),
            isBaseUnit: uom.isBaseUnit,
            isActive: uom.isActive,
            coretaxUnitCode: uom.coretaxUnitCode,
            createdAt: uom.createdAt.toISOString(),
            updatedAt: uom.updatedAt.toISOString(),
        };
    }
    async createUom(tenantId, userId, dto) {
        await this.assertModuleActive(tenantId);
        const category = await this.prisma.uomCategory.findFirst({
            where: { id: dto.categoryId, tenantId },
        });
        if (!category) {
            throw new common_1.BadRequestException('UoM category not found.');
        }
        let factor;
        try {
            factor = new client_1.Prisma.Decimal(dto.conversionFactor);
        }
        catch {
            throw new common_1.BadRequestException('Invalid conversion factor.');
        }
        if (factor.lte(0)) {
            throw new common_1.BadRequestException('The conversion factor must be a positive number greater than zero.');
        }
        if (dto.isBaseUnit) {
            const existingBase = await this.prisma.uom.findFirst({
                where: { tenantId, categoryId: dto.categoryId, isBaseUnit: true },
            });
            if (existingBase) {
                throw new common_1.BadRequestException(`Category "${category.name}" already has a base unit (${existingBase.name} - ${existingBase.symbol}). Change the existing base unit first.`);
            }
            if (!factor.equals(1)) {
                throw new common_1.BadRequestException('A base unit must have a conversion factor of exactly 1.0.');
            }
        }
        const existingSymbol = await this.prisma.uom.findFirst({
            where: { tenantId, categoryId: dto.categoryId, symbol: dto.symbol },
        });
        if (existingSymbol) {
            throw new common_1.BadRequestException(`Unit symbol "${dto.symbol}" is already used in this category.`);
        }
        let precision = new client_1.Prisma.Decimal('0.001');
        if (dto.roundingPrecision !== undefined) {
            try {
                precision = new client_1.Prisma.Decimal(dto.roundingPrecision);
            }
            catch {
            }
        }
        const uom = await this.prisma.uom.create({
            data: {
                tenantId,
                categoryId: dto.categoryId,
                name: dto.name,
                symbol: dto.symbol,
                conversionFactor: factor,
                roundingPrecision: precision,
                isBaseUnit: Boolean(dto.isBaseUnit),
                isActive: true,
                coretaxUnitCode: dto.coretaxUnitCode ?? null,
            },
            include: {
                category: { select: { name: true } },
            },
        });
        await this.audit.log({
            tenantId,
            userId,
            action: 'UOM_CREATED',
            entity: 'Uom',
            entityId: uom.id,
            payload: {
                categoryId: uom.categoryId,
                name: uom.name,
                symbol: uom.symbol,
                conversionFactor: factor.toString(),
                isBaseUnit: uom.isBaseUnit,
            },
        });
        return {
            id: uom.id,
            tenantId: uom.tenantId,
            categoryId: uom.categoryId,
            categoryName: uom.category.name,
            name: uom.name,
            symbol: uom.symbol,
            conversionFactor: uom.conversionFactor.toString(),
            roundingPrecision: uom.roundingPrecision.toString(),
            isBaseUnit: uom.isBaseUnit,
            isActive: uom.isActive,
            coretaxUnitCode: uom.coretaxUnitCode,
            createdAt: uom.createdAt.toISOString(),
            updatedAt: uom.updatedAt.toISOString(),
        };
    }
    async updateUom(tenantId, userId, id, dto) {
        await this.assertModuleActive(tenantId);
        const uom = await this.prisma.uom.findFirst({
            where: { id, tenantId },
            include: { category: true },
        });
        if (!uom) {
            throw new common_1.NotFoundException('Unit of measure not found.');
        }
        const referencedProductCount = await this.prisma.product.count({
            where: {
                tenantId,
                OR: [{ baseUomId: id }, { purchaseUomId: id }],
            },
        });
        const updateData = {};
        if (dto.name !== undefined)
            updateData.name = dto.name;
        if (dto.symbol !== undefined) {
            if (dto.symbol !== uom.symbol) {
                const dup = await this.prisma.uom.findFirst({
                    where: { tenantId, categoryId: uom.categoryId, symbol: dto.symbol, id: { not: id } },
                });
                if (dup) {
                    throw new common_1.BadRequestException(`Unit symbol "${dto.symbol}" is already used.`);
                }
            }
            updateData.symbol = dto.symbol;
        }
        if (dto.conversionFactor !== undefined) {
            let newFactor;
            try {
                newFactor = new client_1.Prisma.Decimal(dto.conversionFactor);
            }
            catch {
                throw new common_1.BadRequestException('Invalid conversion factor.');
            }
            if (newFactor.lte(0)) {
                throw new common_1.BadRequestException('The conversion factor must be a positive number greater than zero.');
            }
            if (uom.isBaseUnit && !newFactor.equals(1)) {
                throw new common_1.BadRequestException('The conversion factor of a base unit cannot be changed from 1.0.');
            }
            if (referencedProductCount > 0 && !newFactor.equals(uom.conversionFactor)) {
                throw new common_1.BadRequestException('This unit is used by products. Its conversion factor cannot be changed, to keep transactions consistent.');
            }
            updateData.conversionFactor = newFactor;
        }
        const factorChanged = updateData.conversionFactor !== undefined &&
            !updateData.conversionFactor.equals(uom.conversionFactor);
        if (dto.roundingPrecision !== undefined) {
            let precision;
            try {
                precision = new client_1.Prisma.Decimal(dto.roundingPrecision);
            }
            catch {
                throw new common_1.BadRequestException('Invalid rounding precision.');
            }
            if (precision.lte(0))
                throw new common_1.BadRequestException('The rounding precision must be greater than zero.');
            updateData.roundingPrecision = precision;
        }
        if (dto.coretaxUnitCode !== undefined)
            updateData.coretaxUnitCode = dto.coretaxUnitCode;
        if (dto.isActive !== undefined) {
            if (!dto.isActive && uom.isBaseUnit) {
                throw new common_1.BadRequestException('A base unit of measure cannot be deactivated.');
            }
            if (!dto.isActive && referencedProductCount > 0) {
                throw new common_1.BadRequestException('A unit of measure used by products cannot be deactivated.');
            }
            updateData.isActive = dto.isActive;
        }
        const updated = await this.prisma.$transaction(async (tx) => {
            if (factorChanged) {
                await this.hooks.run('uom.before-factor-change', tx, { tenantId, uomId: id });
            }
            return tx.uom.update({
                where: { id },
                data: updateData,
                include: { category: { select: { name: true } } },
            });
        });
        await this.audit.log({
            tenantId,
            userId,
            action: 'UOM_UPDATED',
            entity: 'Uom',
            entityId: id,
            payload: { ...dto },
        });
        return {
            id: updated.id,
            tenantId: updated.tenantId,
            categoryId: updated.categoryId,
            categoryName: updated.category.name,
            name: updated.name,
            symbol: updated.symbol,
            conversionFactor: updated.conversionFactor.toString(),
            roundingPrecision: updated.roundingPrecision.toString(),
            isBaseUnit: updated.isBaseUnit,
            isActive: updated.isActive,
            coretaxUnitCode: updated.coretaxUnitCode,
            createdAt: updated.createdAt.toISOString(),
            updatedAt: updated.updatedAt.toISOString(),
        };
    }
    async deleteUom(tenantId, userId, id) {
        await this.assertModuleActive(tenantId);
        const uom = await this.prisma.uom.findFirst({ where: { id, tenantId } });
        if (!uom)
            throw new common_1.NotFoundException('Unit of measure not found.');
        if (uom.isBaseUnit) {
            throw new common_1.BadRequestException('A base unit of measure cannot be deleted.');
        }
        const [prodCount, tmplCount] = await Promise.all([
            this.prisma.product.count({ where: { tenantId, OR: [{ baseUomId: id }, { purchaseUomId: id }] } }),
            this.prisma.productTemplate.count({ where: { tenantId, baseUomId: id } }),
        ]);
        if (prodCount + tmplCount > 0) {
            throw new common_1.BadRequestException('This unit is used by products or templates and cannot be deleted.');
        }
        try {
            await this.prisma.$transaction(async (tx) => {
                await this.hooks.run('uom.before-factor-change', tx, { tenantId, uomId: id });
                await tx.uom.delete({ where: { id } });
            });
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
                throw new common_1.BadRequestException('This unit is referenced by existing documents and cannot be deleted. Deactivate it instead.');
            }
            throw err;
        }
        await this.audit.log({
            tenantId,
            userId,
            action: 'UOM_DELETED',
            entity: 'Uom',
            entityId: id,
            payload: { name: uom.name, symbol: uom.symbol },
        });
        return { success: true, message: `Unit "${uom.name}" deleted.` };
    }
    async convert(tenantId, dto) {
        await this.assertModuleActive(tenantId);
        const [fromUom, toUom] = await Promise.all([
            this.prisma.uom.findFirst({
                where: { id: dto.fromUomId, tenantId },
                include: { category: true },
            }),
            this.prisma.uom.findFirst({
                where: { id: dto.toUomId, tenantId },
                include: { category: true },
            }),
        ]);
        if (!fromUom) {
            throw new common_1.NotFoundException('Source unit of measure (fromUom) not found.');
        }
        if (!toUom) {
            throw new common_1.NotFoundException('Target unit of measure (toUom) not found.');
        }
        if (fromUom.categoryId !== toUom.categoryId) {
            throw new common_1.BadRequestException(`Cannot convert between different UoM categories (${fromUom.category.name} to ${toUom.category.name}).`);
        }
        let inputQty;
        try {
            inputQty = new client_1.Prisma.Decimal(dto.quantity);
        }
        catch {
            throw new common_1.BadRequestException('Invalid quantity.');
        }
        const fromFactor = new client_1.Prisma.Decimal(fromUom.conversionFactor);
        const toFactor = new client_1.Prisma.Decimal(toUom.conversionFactor);
        if (fromFactor.lte(0) || toFactor.lte(0)) {
            throw new common_1.BadRequestException('Invalid unit conversion factor.');
        }
        const qtyInBase = inputQty.mul(fromFactor);
        const convertedQty = qtyInBase.div(toFactor);
        const relativeFactor = fromFactor.div(toFactor);
        return {
            fromUomId: fromUom.id,
            fromName: fromUom.name,
            fromSymbol: fromUom.symbol,
            toUomId: toUom.id,
            toName: toUom.name,
            toSymbol: toUom.symbol,
            originalQuantity: inputQty.toString(),
            convertedQuantity: convertedQty.toString(),
            conversionFactor: relativeFactor.toString(),
            categoryName: fromUom.category.name,
        };
    }
};
exports.UomService = UomService;
exports.UomService = UomService = UomService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        posting_hooks_service_1.PostingHooksService])
], UomService);
//# sourceMappingURL=uom.service.js.map