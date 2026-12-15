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
var ProductPackagingsService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProductPackagingsService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const packagingInclude = {
    product: {
        select: {
            name: true,
            internalReference: true,
            salePrice: true,
            purchasePrice: true,
            baseUom: { select: { id: true, symbol: true } },
        },
    },
};
let ProductPackagingsService = ProductPackagingsService_1 = class ProductPackagingsService {
    prisma;
    audit;
    logger = new common_1.Logger(ProductPackagingsService_1.name);
    constructor(prisma, audit) {
        this.prisma = prisma;
        this.audit = audit;
    }
    async findByProductId(tenantId, companyId, productId) {
        const rows = await this.prisma.productPackaging.findMany({
            where: { tenantId, companyId, productId },
            include: packagingInclude,
            orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
        });
        return rows.map((r) => this.toDto(r));
    }
    async findById(tenantId, companyId, id) {
        const row = await this.prisma.productPackaging.findFirst({
            where: { id, tenantId, companyId },
            include: packagingInclude,
        });
        if (!row) {
            throw new common_1.NotFoundException(`Packaging with ID "${id}" was not found.`);
        }
        return this.toDto(row);
    }
    async create(tenantId, companyId, userId, productId, dto) {
        const product = await this.prisma.product.findFirst({
            where: { id: productId, tenantId, companyId },
            select: { id: true, name: true },
        });
        if (!product) {
            throw new common_1.NotFoundException(`Product "${productId}" was not found.`);
        }
        const name = dto.name.trim();
        const barcode = dto.barcode?.trim() || null;
        const quantity = new client_1.Prisma.Decimal(dto.quantity);
        if (quantity.lte(0)) {
            throw new common_1.BadRequestException('Packaging quantity must be greater than zero.');
        }
        const existingName = await this.prisma.productPackaging.findUnique({
            where: { companyId_productId_name: { companyId, productId, name } },
        });
        if (existingName) {
            throw new common_1.ConflictException(`Packaging "${name}" already exists for product "${product.name}".`);
        }
        if (barcode) {
            const existingBarcode = await this.prisma.productPackaging.findUnique({
                where: { companyId_barcode: { companyId, barcode } },
            });
            if (existingBarcode) {
                throw new common_1.ConflictException(`Barcode "${barcode}" is already assigned to another packaging.`);
            }
            const existingProductBarcode = await this.prisma.product.findFirst({
                where: { companyId, barcode },
                select: { id: true, name: true },
            });
            if (existingProductBarcode) {
                throw new common_1.ConflictException(`Barcode "${barcode}" is already assigned to product "${existingProductBarcode.name}".`);
            }
        }
        const created = await this.prisma.$transaction(async (tx) => {
            if (dto.isDefaultSales) {
                await tx.productPackaging.updateMany({
                    where: { companyId, productId, isDefaultSales: true },
                    data: { isDefaultSales: false },
                });
            }
            if (dto.isDefaultPurchase) {
                await tx.productPackaging.updateMany({
                    where: { companyId, productId, isDefaultPurchase: true },
                    data: { isDefaultPurchase: false },
                });
            }
            return tx.productPackaging.create({
                data: {
                    tenantId,
                    companyId,
                    productId,
                    name,
                    quantity,
                    barcode,
                    isDefaultSales: dto.isDefaultSales ?? false,
                    isDefaultPurchase: dto.isDefaultPurchase ?? false,
                    sequence: dto.sequence ?? 0,
                },
                include: packagingInclude,
            });
        });
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'products.packaging.created',
            entity: 'ProductPackaging',
            entityId: created.id,
            payload: { name, productId, quantity: quantity.toString(), barcode },
        });
        return this.toDto(created);
    }
    async update(tenantId, companyId, userId, id, dto) {
        const existing = await this.prisma.productPackaging.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing) {
            throw new common_1.NotFoundException(`Packaging with ID "${id}" was not found.`);
        }
        const name = dto.name !== undefined ? dto.name.trim() : existing.name;
        const barcode = dto.barcode !== undefined ? (dto.barcode?.trim() || null) : existing.barcode;
        const quantity = dto.quantity !== undefined ? new client_1.Prisma.Decimal(dto.quantity) : existing.quantity;
        if (quantity.lte(0)) {
            throw new common_1.BadRequestException('Packaging quantity must be greater than zero.');
        }
        if (dto.name !== undefined && name !== existing.name) {
            const clash = await this.prisma.productPackaging.findUnique({
                where: { companyId_productId_name: { companyId, productId: existing.productId, name } },
            });
            if (clash && clash.id !== id) {
                throw new common_1.ConflictException(`Packaging "${name}" already exists for this product.`);
            }
        }
        if (barcode && barcode !== existing.barcode) {
            const clash = await this.prisma.productPackaging.findUnique({
                where: { companyId_barcode: { companyId, barcode } },
            });
            if (clash && clash.id !== id) {
                throw new common_1.ConflictException(`Barcode "${barcode}" is already assigned to another packaging.`);
            }
            const productClash = await this.prisma.product.findFirst({
                where: { companyId, barcode },
            });
            if (productClash) {
                throw new common_1.ConflictException(`Barcode "${barcode}" is already assigned to product "${productClash.name}".`);
            }
        }
        const updated = await this.prisma.$transaction(async (tx) => {
            if (dto.isDefaultSales) {
                await tx.productPackaging.updateMany({
                    where: { companyId, productId: existing.productId, isDefaultSales: true, id: { not: id } },
                    data: { isDefaultSales: false },
                });
            }
            if (dto.isDefaultPurchase) {
                await tx.productPackaging.updateMany({
                    where: { companyId, productId: existing.productId, isDefaultPurchase: true, id: { not: id } },
                    data: { isDefaultPurchase: false },
                });
            }
            return tx.productPackaging.update({
                where: { id },
                data: {
                    name,
                    quantity,
                    barcode,
                    isDefaultSales: dto.isDefaultSales !== undefined ? dto.isDefaultSales : existing.isDefaultSales,
                    isDefaultPurchase: dto.isDefaultPurchase !== undefined ? dto.isDefaultPurchase : existing.isDefaultPurchase,
                    sequence: dto.sequence !== undefined ? dto.sequence : existing.sequence,
                },
                include: packagingInclude,
            });
        });
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'products.packaging.updated',
            entity: 'ProductPackaging',
            entityId: id,
            payload: { name, quantity: quantity.toString(), barcode },
        });
        return this.toDto(updated);
    }
    async delete(tenantId, companyId, userId, id) {
        const existing = await this.prisma.productPackaging.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing) {
            throw new common_1.NotFoundException(`Packaging with ID "${id}" was not found.`);
        }
        await this.prisma.productPackaging.delete({ where: { id } });
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'products.packaging.deleted',
            entity: 'ProductPackaging',
            entityId: id,
            payload: { name: existing.name, productId: existing.productId },
        });
        return { success: true, message: `Packaging "${existing.name}" was successfully removed.` };
    }
    async lookupBarcode(tenantId, companyId, barcode) {
        const code = barcode.trim();
        if (!code) {
            throw new common_1.BadRequestException('Barcode string cannot be empty.');
        }
        const packaging = await this.prisma.productPackaging.findFirst({
            where: { tenantId, companyId, barcode: code, product: { isActive: true } },
            include: packagingInclude,
        });
        if (packaging) {
            return {
                type: 'PACKAGING',
                productId: packaging.productId,
                productName: packaging.product.name,
                productSku: packaging.product.internalReference,
                baseUomId: packaging.product.baseUom.id,
                baseUomSymbol: packaging.product.baseUom.symbol,
                salePrice: packaging.product.salePrice.toFixed(2),
                purchasePrice: packaging.product.purchasePrice.toFixed(2),
                packagingId: packaging.id,
                packagingName: packaging.name,
                packagingQuantity: packaging.quantity.toString(),
                matchedBarcode: code,
            };
        }
        const product = await this.prisma.product.findFirst({
            where: { tenantId, companyId, barcode: code, isActive: true },
            select: {
                id: true,
                name: true,
                internalReference: true,
                salePrice: true,
                purchasePrice: true,
                baseUom: { select: { id: true, symbol: true } },
            },
        });
        if (product) {
            return {
                type: 'PRODUCT',
                productId: product.id,
                productName: product.name,
                productSku: product.internalReference,
                baseUomId: product.baseUom.id,
                baseUomSymbol: product.baseUom.symbol,
                salePrice: product.salePrice.toFixed(2),
                purchasePrice: product.purchasePrice.toFixed(2),
                packagingId: null,
                packagingName: null,
                packagingQuantity: null,
                matchedBarcode: code,
            };
        }
        throw new common_1.NotFoundException(`No product or packaging matched barcode "${code}".`);
    }
    toDto(r) {
        return {
            id: r.id,
            companyId: r.companyId,
            productId: r.productId,
            productName: r.product.name,
            name: r.name,
            quantity: r.quantity.toString(),
            barcode: r.barcode,
            isDefaultSales: r.isDefaultSales,
            isDefaultPurchase: r.isDefaultPurchase,
            sequence: r.sequence,
            createdAt: r.createdAt.toISOString(),
            updatedAt: r.updatedAt.toISOString(),
        };
    }
};
exports.ProductPackagingsService = ProductPackagingsService;
exports.ProductPackagingsService = ProductPackagingsService = ProductPackagingsService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService])
], ProductPackagingsService);
//# sourceMappingURL=product-packagings.service.js.map