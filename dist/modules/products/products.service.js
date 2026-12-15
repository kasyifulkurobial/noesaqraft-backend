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
var ProductsService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProductsService = void 0;
const sorting_1 = require("../../common/sorting");
const taxes_service_1 = require("../../core/taxes/taxes.service");
const posting_hooks_service_1 = require("../../core/events/posting-hooks.service");
const common_1 = require("@nestjs/common");
const stock_lock_1 = require("../../common/sql/stock-lock");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const products_repository_1 = require("./products.repository");
const client_1 = require("@prisma/client");
const PRODUCT_SORT = { name: 'name', createdAt: 'createdAt', salePrice: 'salePrice', internalReference: 'internalReference' };
let ProductsService = ProductsService_1 = class ProductsService {
    prisma;
    productsRepo;
    audit;
    taxes;
    hooks;
    logger = new common_1.Logger(ProductsService_1.name);
    constructor(prisma, productsRepo, audit, taxes, hooks) {
        this.prisma = prisma;
        this.productsRepo = productsRepo;
        this.audit = audit;
        this.taxes = taxes;
        this.hooks = hooks;
    }
    async assertBarcodeNotOnPackaging(companyId, barcode) {
        const packaging = await this.prisma.productPackaging.findFirst({ where: { companyId, barcode }, select: { name: true } });
        if (packaging) {
            throw new common_1.BadRequestException(`Barcode "${barcode}" is already assigned to the packaging "${packaging.name}".`);
        }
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
    async findAll(tenantId, companyId, query) {
        await this.assertModuleActive(tenantId);
        const { search, categoryId, productType, isActive, canBeSold, canBePurchased, landedCostOk, sortBy = 'name', sortOrder = 'asc', page = 1, limit = 20, } = query;
        const skip = (Math.max(1, page) - 1) * Math.min(100, Math.max(1, limit));
        const take = Math.min(100, Math.max(1, limit));
        const where = {
            tenantId,
            companyId,
        };
        if (isActive !== undefined) {
            where.isActive = isActive;
        }
        if (categoryId) {
            const descendantIds = await this.resolveCategorySubtreeIds(tenantId, companyId, categoryId);
            where.categoryId = { in: descendantIds };
        }
        if (productType) {
            where.productType = productType;
        }
        if (canBeSold !== undefined) {
            where.canBeSold = canBeSold;
        }
        if (canBePurchased !== undefined) {
            where.canBePurchased = canBePurchased;
        }
        if (landedCostOk !== undefined) {
            where.landedCostOk = landedCostOk;
        }
        if (search) {
            where.OR = [
                { name: { contains: search, mode: 'insensitive' } },
                { internalReference: { contains: search, mode: 'insensitive' } },
                { barcode: { contains: search, mode: 'insensitive' } },
                { description: { contains: search, mode: 'insensitive' } },
            ];
        }
        const orderBy = (0, sorting_1.resolveOrderBy)(sortBy, sortOrder, PRODUCT_SORT, 'name');
        const [total, products] = await Promise.all([
            this.productsRepo.count(where),
            this.productsRepo.findMany({
                where,
                skip,
                take,
                orderBy,
            }),
        ]);
        const data = products.map((p) => ({
            id: p.id,
            companyId: p.companyId,
            name: p.name,
            internalReference: p.internalReference,
            barcode: p.barcode,
            description: p.description,
            productType: p.productType,
            categoryId: p.categoryId,
            categoryName: p.category?.name || null,
            baseUomId: p.baseUomId,
            baseUomName: p.baseUom.name,
            baseUomSymbol: p.baseUom.symbol,
            purchaseUomId: p.purchaseUomId,
            purchaseUomSymbol: p.purchaseUom?.symbol || null,
            salePrice: p.salePrice.toFixed(2),
            purchasePrice: p.purchasePrice.toFixed(2),
            averageCost: p.averageCost.toFixed(2),
            purchasePolicy: p.purchasePolicy,
            salesInvoicePolicy: p.salesInvoicePolicy,
            landedCostOk: p.landedCostOk,
            trackingMethod: p.trackingMethod,
            useExpirationDate: p.useExpirationDate,
            expirationTimeDays: p.expirationTimeDays,
            useTimeDays: p.useTimeDays,
            removalTimeDays: p.removalTimeDays,
            alertTimeDays: p.alertTimeDays,
            saleTaxCodeId: p.saleTaxCodeId,
            purchaseTaxCodeId: p.purchaseTaxCodeId,
            currencyCode: p.currencyCode,
            canBeSold: p.canBeSold,
            canBePurchased: p.canBePurchased,
            isActive: p.isActive,
            createdAt: p.createdAt.toISOString(),
            updatedAt: p.updatedAt.toISOString(),
        }));
        return {
            data,
            meta: {
                total,
                page: Math.max(1, page),
                limit: take,
                totalPages: Math.max(1, Math.ceil(total / take)),
            },
        };
    }
    async resolveCategorySubtreeIds(tenantId, companyId, rootId) {
        const all = await this.prisma.productCategory.findMany({
            where: { tenantId, companyId },
            select: { id: true, parentId: true },
        });
        const childrenByParent = new Map();
        for (const c of all) {
            if (c.parentId) {
                const list = childrenByParent.get(c.parentId) ?? [];
                list.push(c.id);
                childrenByParent.set(c.parentId, list);
            }
        }
        const result = new Set([rootId]);
        const queue = [rootId];
        while (queue.length > 0) {
            const current = queue.shift();
            for (const childId of childrenByParent.get(current) ?? []) {
                if (!result.has(childId)) {
                    result.add(childId);
                    queue.push(childId);
                }
            }
        }
        return Array.from(result);
    }
    async buildCategoryBreadcrumb(tenantId, companyId, category) {
        const parts = [category.name];
        let parentName = null;
        let currentParentId = category.parentId;
        const visited = new Set([category.id]);
        let hops = 0;
        while (currentParentId && hops < 15 && !visited.has(currentParentId)) {
            visited.add(currentParentId);
            hops += 1;
            const ancestor = await this.prisma.productCategory.findFirst({
                where: { id: currentParentId, tenantId, companyId },
                select: { id: true, name: true, parentId: true },
            });
            if (!ancestor)
                break;
            if (parentName === null)
                parentName = ancestor.name;
            parts.unshift(ancestor.name);
            currentParentId = ancestor.parentId;
        }
        return { breadcrumb: parts.join(' / '), parentName };
    }
    async findById(tenantId, companyId, id) {
        await this.assertModuleActive(tenantId);
        const product = await this.productsRepo.findById(tenantId, companyId, id);
        if (!product) {
            throw new common_1.NotFoundException(`Product "${id}" was not found in the active company.`);
        }
        let categoryBreadcrumb = null;
        let categoryDto = null;
        if (product.category) {
            const { breadcrumb, parentName } = await this.buildCategoryBreadcrumb(tenantId, companyId, product.category);
            categoryBreadcrumb = breadcrumb;
            categoryDto = {
                id: product.category.id,
                companyId: product.category.companyId,
                name: product.category.name,
                completeName: breadcrumb,
                code: product.category.code,
                parentId: product.category.parentId,
                parentName,
                costingMethod: product.category.costingMethod,
                valuationMode: product.category.valuationMode,
                isActive: product.category.isActive,
                createdAt: product.category.createdAt.toISOString(),
                updatedAt: product.category.updatedAt.toISOString(),
            };
        }
        return {
            id: product.id,
            companyId: product.companyId,
            name: product.name,
            internalReference: product.internalReference,
            barcode: product.barcode,
            description: product.description,
            productType: product.productType,
            categoryId: product.categoryId,
            categoryName: product.category?.name || null,
            category: categoryDto,
            categoryBreadcrumb,
            baseUomId: product.baseUomId,
            baseUomName: product.baseUom.name,
            baseUomSymbol: product.baseUom.symbol,
            purchaseUomId: product.purchaseUomId,
            purchaseUomSymbol: product.purchaseUom?.symbol || null,
            salePrice: product.salePrice.toFixed(2),
            purchasePrice: product.purchasePrice.toFixed(2),
            averageCost: product.averageCost.toFixed(2),
            purchasePolicy: product.purchasePolicy,
            salesInvoicePolicy: product.salesInvoicePolicy,
            landedCostOk: product.landedCostOk,
            landedCostSplitMethod: product.landedCostSplitMethod,
            weight: product.weight.toFixed(4),
            volume: product.volume.toFixed(4),
            trackingMethod: product.trackingMethod,
            useExpirationDate: product.useExpirationDate,
            expirationTimeDays: product.expirationTimeDays,
            useTimeDays: product.useTimeDays,
            removalTimeDays: product.removalTimeDays,
            alertTimeDays: product.alertTimeDays,
            saleTaxCodeId: product.saleTaxCodeId,
            saleTaxCodeName: product.saleTaxCode?.name ?? null,
            purchaseTaxCodeId: product.purchaseTaxCodeId,
            purchaseTaxCodeName: product.purchaseTaxCode?.name ?? null,
            currencyCode: product.currencyCode,
            canBeSold: product.canBeSold,
            canBePurchased: product.canBePurchased,
            isActive: product.isActive,
            baseUom: {
                id: product.baseUom.id,
                tenantId: product.baseUom.tenantId,
                categoryId: product.baseUom.categoryId,
                categoryName: product.baseUom.category.name,
                name: product.baseUom.name,
                symbol: product.baseUom.symbol,
                conversionFactor: product.baseUom.conversionFactor.toString(),
                roundingPrecision: product.baseUom.roundingPrecision.toString(),
                isBaseUnit: product.baseUom.isBaseUnit,
                isActive: product.baseUom.isActive,
                coretaxUnitCode: product.baseUom.coretaxUnitCode,
                createdAt: product.baseUom.createdAt.toISOString(),
                updatedAt: product.baseUom.updatedAt.toISOString(),
            },
            purchaseUom: product.purchaseUom
                ? {
                    id: product.purchaseUom.id,
                    tenantId: product.purchaseUom.tenantId,
                    categoryId: product.purchaseUom.categoryId,
                    categoryName: product.purchaseUom.category.name,
                    name: product.purchaseUom.name,
                    symbol: product.purchaseUom.symbol,
                    conversionFactor: product.purchaseUom.conversionFactor.toString(),
                    roundingPrecision: product.purchaseUom.roundingPrecision.toString(),
                    isBaseUnit: product.purchaseUom.isBaseUnit,
                    isActive: product.purchaseUom.isActive,
                    coretaxUnitCode: product.purchaseUom.coretaxUnitCode,
                    createdAt: product.purchaseUom.createdAt.toISOString(),
                    updatedAt: product.purchaseUom.updatedAt.toISOString(),
                }
                : null,
            createdById: product.createdById,
            updatedById: product.updatedById,
            createdAt: product.createdAt.toISOString(),
            updatedAt: product.updatedAt.toISOString(),
        };
    }
    async create(tenantId, companyId, userId, dto) {
        await this.assertModuleActive(tenantId);
        if (dto.internalReference) {
            const existingSku = await this.productsRepo.findBySku(companyId, dto.internalReference);
            if (existingSku) {
                throw new common_1.BadRequestException(`SKU/internal reference "${dto.internalReference}" is already used by another product in this company.`);
            }
        }
        if (dto.barcode) {
            const existingBarcode = await this.productsRepo.findByBarcode(companyId, dto.barcode);
            if (existingBarcode) {
                throw new common_1.BadRequestException(`Barcode "${dto.barcode}" is already used by another product in this company.`);
            }
            await this.assertBarcodeNotOnPackaging(companyId, dto.barcode);
        }
        if (dto.categoryId) {
            const category = await this.prisma.productCategory.findFirst({
                where: { id: dto.categoryId, tenantId, companyId },
            });
            if (!category) {
                throw new common_1.BadRequestException('Product category not found in the active company.');
            }
        }
        const baseUom = await this.prisma.uom.findFirst({
            where: { id: dto.baseUomId, tenantId },
            include: { category: true },
        });
        if (!baseUom) {
            throw new common_1.BadRequestException('Invalid base unit of measure.');
        }
        if (dto.purchaseUomId) {
            const purchaseUom = await this.prisma.uom.findFirst({
                where: { id: dto.purchaseUomId, tenantId },
                include: { category: true },
            });
            if (!purchaseUom) {
                throw new common_1.BadRequestException('Invalid purchase unit of measure.');
            }
            if (purchaseUom.categoryId !== baseUom.categoryId) {
                throw new common_1.BadRequestException(`The purchase unit (${purchaseUom.name}) must be in the same UoM category as the base unit (${baseUom.name} - ${baseUom.category.name}).`);
            }
        }
        await this.taxes.assertDefaultCode(tenantId, companyId, dto.saleTaxCodeId, 'SALE');
        await this.taxes.assertDefaultCode(tenantId, companyId, dto.purchaseTaxCodeId, 'PURCHASE');
        const salePriceDecimal = new client_1.Prisma.Decimal(dto.salePrice !== undefined ? dto.salePrice : 0);
        const purchasePriceDecimal = new client_1.Prisma.Decimal(dto.purchasePrice !== undefined ? dto.purchasePrice : 0);
        const created = await this.productsRepo.create({
            tenant: { connect: { id: tenantId } },
            company: { connect: { id: companyId } },
            name: dto.name,
            internalReference: dto.internalReference || null,
            barcode: dto.barcode || null,
            description: dto.description || null,
            productType: dto.productType || 'GOODS',
            purchasePolicy: dto.purchasePolicy || 'ORDERED',
            salesInvoicePolicy: dto.salesInvoicePolicy || 'ORDERED',
            landedCostOk: dto.landedCostOk ?? false,
            landedCostSplitMethod: dto.landedCostOk ? dto.landedCostSplitMethod ?? 'EQUAL' : null,
            weight: dto.weight ?? 0,
            volume: dto.volume ?? 0,
            trackingMethod: dto.trackingMethod || 'NONE',
            useExpirationDate: dto.useExpirationDate ?? false,
            expirationTimeDays: dto.expirationTimeDays ?? null,
            useTimeDays: dto.useTimeDays ?? null,
            removalTimeDays: dto.removalTimeDays ?? null,
            alertTimeDays: dto.alertTimeDays ?? null,
            category: dto.categoryId ? { connect: { id: dto.categoryId } } : undefined,
            baseUom: { connect: { id: dto.baseUomId } },
            purchaseUom: dto.purchaseUomId ? { connect: { id: dto.purchaseUomId } } : undefined,
            saleTaxCode: dto.saleTaxCodeId ? { connect: { id: dto.saleTaxCodeId } } : undefined,
            purchaseTaxCode: dto.purchaseTaxCodeId ? { connect: { id: dto.purchaseTaxCodeId } } : undefined,
            salePrice: salePriceDecimal,
            purchasePrice: purchasePriceDecimal,
            currencyCode: dto.currencyCode || 'IDR',
            canBeSold: dto.canBeSold !== undefined ? dto.canBeSold : true,
            canBePurchased: dto.canBePurchased !== undefined ? dto.canBePurchased : true,
            isActive: true,
            createdById: userId,
        });
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'PRODUCT_CREATED',
            entity: 'Product',
            entityId: created.id,
            payload: {
                name: created.name,
                sku: created.internalReference,
                productType: created.productType,
                salePrice: salePriceDecimal.toFixed(2),
                baseUomId: created.baseUomId,
            },
        });
        return this.findById(tenantId, companyId, created.id);
    }
    async update(tenantId, companyId, userId, id, dto) {
        await this.assertModuleActive(tenantId);
        const existing = await this.productsRepo.findById(tenantId, companyId, id);
        if (!existing) {
            throw new common_1.NotFoundException('Product not found.');
        }
        if (dto.internalReference !== undefined && dto.internalReference !== existing.internalReference) {
            if (dto.internalReference !== null) {
                const dupSku = await this.productsRepo.findBySku(companyId, dto.internalReference, id);
                if (dupSku) {
                    throw new common_1.BadRequestException(`SKU/reference "${dto.internalReference}" is already used by another product.`);
                }
            }
        }
        if (dto.barcode !== undefined && dto.barcode !== existing.barcode) {
            if (dto.barcode !== null) {
                const dupBarcode = await this.productsRepo.findByBarcode(companyId, dto.barcode, id);
                if (dupBarcode) {
                    throw new common_1.BadRequestException(`Barcode "${dto.barcode}" is already used by another product.`);
                }
                await this.assertBarcodeNotOnPackaging(companyId, dto.barcode);
            }
        }
        const structureChanges = [];
        if (dto.baseUomId !== undefined && dto.baseUomId !== existing.baseUomId)
            structureChanges.push('unit of measure');
        if (dto.trackingMethod !== undefined && dto.trackingMethod !== existing.trackingMethod)
            structureChanges.push('tracking');
        if (dto.productType !== undefined && dto.productType !== existing.productType)
            structureChanges.push('product type');
        if (dto.categoryId !== undefined && dto.categoryId !== null) {
            const category = await this.prisma.productCategory.findFirst({
                where: { id: dto.categoryId, tenantId, companyId },
            });
            if (!category) {
                throw new common_1.BadRequestException('Product category not found in the active company.');
            }
        }
        const targetBaseUomId = dto.baseUomId || existing.baseUomId;
        const targetPurchaseUomId = dto.purchaseUomId !== undefined ? dto.purchaseUomId : existing.purchaseUomId;
        const baseUom = await this.prisma.uom.findFirst({
            where: { id: targetBaseUomId, tenantId },
        });
        if (!baseUom) {
            throw new common_1.BadRequestException('Invalid base unit of measure.');
        }
        if (targetPurchaseUomId) {
            const purchaseUom = await this.prisma.uom.findFirst({
                where: { id: targetPurchaseUomId, tenantId },
            });
            if (!purchaseUom) {
                throw new common_1.BadRequestException('Invalid purchase unit of measure.');
            }
            if (purchaseUom.categoryId !== baseUom.categoryId) {
                throw new common_1.BadRequestException('The purchase unit must be in the same UoM category as the base unit.');
            }
        }
        const updateData = {
            updatedById: userId,
        };
        if (dto.name !== undefined)
            updateData.name = dto.name;
        if (dto.internalReference !== undefined)
            updateData.internalReference = dto.internalReference;
        if (dto.barcode !== undefined)
            updateData.barcode = dto.barcode;
        if (dto.description !== undefined)
            updateData.description = dto.description;
        if (dto.productType !== undefined)
            updateData.productType = dto.productType;
        if (dto.purchasePolicy !== undefined)
            updateData.purchasePolicy = dto.purchasePolicy;
        if (dto.salesInvoicePolicy !== undefined)
            updateData.salesInvoicePolicy = dto.salesInvoicePolicy;
        if (dto.landedCostOk !== undefined) {
            updateData.landedCostOk = dto.landedCostOk;
            if (!dto.landedCostOk)
                updateData.landedCostSplitMethod = null;
        }
        if (dto.landedCostSplitMethod !== undefined && dto.landedCostOk !== false)
            updateData.landedCostSplitMethod = dto.landedCostSplitMethod;
        if (dto.weight !== undefined)
            updateData.weight = dto.weight;
        if (dto.volume !== undefined)
            updateData.volume = dto.volume;
        if (dto.trackingMethod !== undefined)
            updateData.trackingMethod = dto.trackingMethod;
        if (dto.useExpirationDate !== undefined)
            updateData.useExpirationDate = dto.useExpirationDate;
        if (dto.expirationTimeDays !== undefined)
            updateData.expirationTimeDays = dto.expirationTimeDays;
        if (dto.useTimeDays !== undefined)
            updateData.useTimeDays = dto.useTimeDays;
        if (dto.removalTimeDays !== undefined)
            updateData.removalTimeDays = dto.removalTimeDays;
        if (dto.alertTimeDays !== undefined)
            updateData.alertTimeDays = dto.alertTimeDays;
        if (dto.categoryId !== undefined) {
            updateData.category = dto.categoryId ? { connect: { id: dto.categoryId } } : { disconnect: true };
        }
        if (dto.baseUomId !== undefined) {
            updateData.baseUom = { connect: { id: dto.baseUomId } };
        }
        if (dto.purchaseUomId !== undefined) {
            updateData.purchaseUom = dto.purchaseUomId
                ? { connect: { id: dto.purchaseUomId } }
                : { disconnect: true };
        }
        if (dto.salePrice !== undefined) {
            updateData.salePrice = new client_1.Prisma.Decimal(dto.salePrice);
        }
        if (dto.saleTaxCodeId !== undefined) {
            await this.taxes.assertDefaultCode(tenantId, companyId, dto.saleTaxCodeId, 'SALE');
            updateData.saleTaxCode = dto.saleTaxCodeId ? { connect: { id: dto.saleTaxCodeId } } : { disconnect: true };
        }
        if (dto.purchaseTaxCodeId !== undefined) {
            await this.taxes.assertDefaultCode(tenantId, companyId, dto.purchaseTaxCodeId, 'PURCHASE');
            updateData.purchaseTaxCode = dto.purchaseTaxCodeId ? { connect: { id: dto.purchaseTaxCodeId } } : { disconnect: true };
        }
        if (dto.purchasePrice !== undefined) {
            updateData.purchasePrice = new client_1.Prisma.Decimal(dto.purchasePrice);
        }
        if (dto.currencyCode !== undefined)
            updateData.currencyCode = dto.currencyCode;
        if (dto.canBeSold !== undefined)
            updateData.canBeSold = dto.canBeSold;
        if (dto.canBePurchased !== undefined)
            updateData.canBePurchased = dto.canBePurchased;
        const costChanged = (dto.purchasePrice !== undefined && !new client_1.Prisma.Decimal(dto.purchasePrice).eq(existing.purchasePrice)) ||
            (dto.categoryId !== undefined && (dto.categoryId ?? null) !== (existing.categoryId ?? null));
        if (costChanged || structureChanges.length > 0) {
            await this.prisma.$transaction(async (tx) => {
                await (0, stock_lock_1.lockStockOfProducts)(tx, companyId, [id]);
                if (structureChanges.length > 0) {
                    await this.hooks.run('product.before-structure-change', tx, { tenantId, companyId, productId: id, changes: structureChanges });
                }
                await tx.product.update({ where: { id }, data: updateData });
                if (costChanged) {
                    await this.hooks.run('product.cost-changed', tx, {
                        tenantId,
                        companyId,
                        productId: id,
                        userId,
                        previousPurchasePrice: existing.purchasePrice.toString(),
                        previousCategoryId: existing.categoryId ?? null,
                    });
                }
            }, { timeout: 30000, maxWait: 10000 });
        }
        else {
            await this.productsRepo.update(id, updateData);
        }
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'PRODUCT_UPDATED',
            entity: 'Product',
            entityId: id,
            payload: { ...dto, changes: (0, audit_service_1.changesOf)(existing, dto, ['name', 'salePrice', 'purchasePrice', 'categoryId', 'baseUomId', 'trackingMethod', 'productType', 'canBeSold', 'canBePurchased', 'purchasePolicy', 'salesInvoicePolicy']) },
        });
        return this.findById(tenantId, companyId, id);
    }
    async archive(tenantId, companyId, userId, id) {
        await this.assertModuleActive(tenantId);
        const product = await this.productsRepo.findById(tenantId, companyId, id);
        if (!product) {
            throw new common_1.NotFoundException('Product not found.');
        }
        await this.prisma.$transaction(async (tx) => {
            await this.hooks.run('product.before-archive', tx, { tenantId, companyId, productId: id });
            await tx.product.update({
                where: { id },
                data: { isActive: false, updatedById: userId },
            });
        });
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'PRODUCT_ARCHIVED',
            entity: 'Product',
            entityId: id,
            payload: { name: product.name, sku: product.internalReference },
        });
        return {
            success: true,
            message: `Product "${product.name}" archived.`,
        };
    }
    async restore(tenantId, companyId, userId, id) {
        await this.assertModuleActive(tenantId);
        const product = await this.productsRepo.findById(tenantId, companyId, id);
        if (!product) {
            throw new common_1.NotFoundException('Product not found.');
        }
        await this.productsRepo.setActiveState(id, true, userId);
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'PRODUCT_RESTORED',
            entity: 'Product',
            entityId: id,
            payload: { name: product.name, sku: product.internalReference },
        });
        return {
            success: true,
            message: `Product "${product.name}" restored.`,
        };
    }
    async duplicate(tenantId, companyId, userId, id) {
        await this.assertModuleActive(tenantId);
        const source = await this.productsRepo.findById(tenantId, companyId, id);
        if (!source) {
            throw new common_1.NotFoundException('Product not found.');
        }
        const created = await this.productsRepo.create({
            tenant: { connect: { id: tenantId } },
            company: { connect: { id: companyId } },
            name: `${source.name} (Copy)`,
            internalReference: null,
            barcode: null,
            description: source.description,
            productType: source.productType,
            purchasePolicy: source.purchasePolicy,
            salesInvoicePolicy: source.salesInvoicePolicy,
            landedCostOk: source.landedCostOk,
            landedCostSplitMethod: source.landedCostSplitMethod,
            weight: source.weight,
            volume: source.volume,
            trackingMethod: source.trackingMethod,
            useExpirationDate: source.useExpirationDate,
            expirationTimeDays: source.expirationTimeDays,
            useTimeDays: source.useTimeDays,
            removalTimeDays: source.removalTimeDays,
            alertTimeDays: source.alertTimeDays,
            category: source.categoryId ? { connect: { id: source.categoryId } } : undefined,
            baseUom: { connect: { id: source.baseUomId } },
            purchaseUom: source.purchaseUomId ? { connect: { id: source.purchaseUomId } } : undefined,
            saleTaxCode: source.saleTaxCodeId ? { connect: { id: source.saleTaxCodeId } } : undefined,
            purchaseTaxCode: source.purchaseTaxCodeId ? { connect: { id: source.purchaseTaxCodeId } } : undefined,
            salePrice: source.salePrice,
            purchasePrice: source.purchasePrice,
            currencyCode: source.currencyCode,
            canBeSold: source.canBeSold,
            canBePurchased: source.canBePurchased,
            isActive: true,
            createdById: userId,
        });
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'PRODUCT_DUPLICATED',
            entity: 'Product',
            entityId: created.id,
            payload: { sourceId: source.id, name: created.name },
        });
        return this.findById(tenantId, companyId, created.id);
    }
    async remove(tenantId, companyId, userId, id) {
        await this.assertModuleActive(tenantId);
        const product = await this.productsRepo.findById(tenantId, companyId, id);
        if (!product) {
            throw new common_1.NotFoundException('Product not found.');
        }
        try {
            await this.prisma.$transaction(async (tx) => {
                await this.hooks.run('product.before-delete', tx, { tenantId, companyId, productId: id });
                await tx.product.delete({ where: { id } });
            });
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
                throw new common_1.BadRequestException(`Product "${product.name}" is referenced by existing records and cannot be deleted. Archive it instead.`);
            }
            throw err;
        }
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'PRODUCT_DELETED',
            entity: 'Product',
            entityId: id,
            payload: { name: product.name, sku: product.internalReference },
        });
        return {
            success: true,
            message: `Product "${product.name}" deleted.`,
        };
    }
};
exports.ProductsService = ProductsService;
exports.ProductsService = ProductsService = ProductsService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        products_repository_1.ProductsRepository,
        audit_service_1.AuditService,
        taxes_service_1.TaxesService,
        posting_hooks_service_1.PostingHooksService])
], ProductsService);
//# sourceMappingURL=products.service.js.map