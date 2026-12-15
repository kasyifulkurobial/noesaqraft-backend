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
var ProductCategoriesService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProductCategoriesService = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const posting_hooks_service_1 = require("../../core/events/posting-hooks.service");
let ProductCategoriesService = ProductCategoriesService_1 = class ProductCategoriesService {
    prisma;
    audit;
    hooks;
    logger = new common_1.Logger(ProductCategoriesService_1.name);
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
    computeHierarchyMeta(categories) {
        const byId = new Map(categories.map((c) => [c.id, c]));
        const childrenByParent = new Map();
        for (const c of categories) {
            if (c.parentId) {
                const list = childrenByParent.get(c.parentId) ?? [];
                list.push(c.id);
                childrenByParent.set(c.parentId, list);
            }
        }
        const completeNameById = new Map();
        for (const c of categories) {
            const parts = [c.name];
            let cur = c.parentId;
            const visited = new Set([c.id]);
            while (cur && !visited.has(cur)) {
                visited.add(cur);
                const parent = byId.get(cur);
                if (!parent)
                    break;
                parts.unshift(parent.name);
                cur = parent.parentId;
            }
            completeNameById.set(c.id, parts.join(' / '));
        }
        const totalCountById = new Map();
        const sumSubtree = (id, seen) => {
            if (totalCountById.has(id))
                return totalCountById.get(id);
            if (seen.has(id))
                return 0;
            seen.add(id);
            const node = byId.get(id);
            let total = node?._count.products ?? 0;
            for (const childId of childrenByParent.get(id) ?? []) {
                total += sumSubtree(childId, seen);
            }
            totalCountById.set(id, total);
            return total;
        };
        for (const c of categories)
            sumSubtree(c.id, new Set());
        return { completeNameById, totalCountById };
    }
    async findAll(tenantId, companyId) {
        await this.assertModuleActive(tenantId);
        const categories = await this.prisma.productCategory.findMany({
            where: { tenantId, companyId },
            include: {
                parent: { select: { id: true, name: true } },
                _count: { select: { products: true } },
            },
            orderBy: [{ name: 'asc' }],
        });
        const { completeNameById, totalCountById } = this.computeHierarchyMeta(categories);
        return categories
            .map((c) => ({
            id: c.id,
            companyId: c.companyId,
            name: c.name,
            completeName: completeNameById.get(c.id) ?? c.name,
            code: c.code,
            parentId: c.parentId,
            parentName: c.parent?.name || null,
            costingMethod: c.costingMethod,
            valuationMode: c.valuationMode,
            isActive: c.isActive,
            productCount: totalCountById.get(c.id) ?? c._count.products,
            createdAt: c.createdAt.toISOString(),
            updatedAt: c.updatedAt.toISOString(),
        }))
            .sort((a, b) => (a.completeName ?? a.name).localeCompare(b.completeName ?? b.name));
    }
    async findById(tenantId, companyId, id) {
        await this.assertModuleActive(tenantId);
        const all = await this.findAll(tenantId, companyId);
        const category = all.find((c) => c.id === id);
        if (!category) {
            throw new common_1.NotFoundException('Product category not found.');
        }
        return category;
    }
    async validateParentCategory(tenantId, companyId, parentCategoryId, currentCategoryId) {
        if (currentCategoryId && parentCategoryId === currentCategoryId) {
            throw new common_1.BadRequestException('A category cannot be its own parent.');
        }
        const parent = await this.prisma.productCategory.findFirst({
            where: { id: parentCategoryId, tenantId, companyId },
        });
        if (!parent) {
            throw new common_1.BadRequestException('The parent category was not found in this company.');
        }
        if (currentCategoryId) {
            let currentParentId = parent.parentId;
            const visited = new Set([currentCategoryId, parentCategoryId]);
            while (currentParentId) {
                if (currentParentId === currentCategoryId) {
                    throw new common_1.BadRequestException('Circular reference in the category hierarchy.');
                }
                if (visited.has(currentParentId)) {
                    break;
                }
                visited.add(currentParentId);
                const ancestor = await this.prisma.productCategory.findFirst({
                    where: { id: currentParentId, tenantId, companyId },
                    select: { parentId: true },
                });
                currentParentId = ancestor?.parentId || null;
            }
        }
    }
    async create(tenantId, companyId, userId, dto) {
        await this.assertModuleActive(tenantId);
        const dup = await this.prisma.productCategory.findFirst({
            where: { companyId, name: dto.name },
        });
        if (dup) {
            throw new common_1.BadRequestException(`A category named "${dto.name}" already exists in this company.`);
        }
        if (dto.parentId) {
            await this.validateParentCategory(tenantId, companyId, dto.parentId);
        }
        const created = await this.prisma.productCategory.create({
            data: {
                tenantId,
                companyId,
                name: dto.name,
                code: dto.code || null,
                parentId: dto.parentId || null,
                costingMethod: dto.costingMethod || 'AVCO',
                valuationMode: dto.valuationMode || 'AUTOMATED',
                isActive: true,
            },
            include: {
                parent: { select: { id: true, name: true } },
            },
        });
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'PRODUCT_CATEGORY_CREATED',
            entity: 'ProductCategory',
            entityId: created.id,
            payload: { name: created.name, code: created.code, parentId: created.parentId },
        });
        return {
            id: created.id,
            companyId: created.companyId,
            name: created.name,
            code: created.code,
            parentId: created.parentId,
            parentName: created.parent?.name || null,
            costingMethod: created.costingMethod,
            valuationMode: created.valuationMode,
            isActive: created.isActive,
            productCount: 0,
            createdAt: created.createdAt.toISOString(),
            updatedAt: created.updatedAt.toISOString(),
        };
    }
    async update(tenantId, companyId, userId, id, dto) {
        await this.assertModuleActive(tenantId);
        const existing = await this.prisma.productCategory.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing) {
            throw new common_1.NotFoundException('Product category not found.');
        }
        if (dto.name && dto.name !== existing.name) {
            const dup = await this.prisma.productCategory.findFirst({
                where: { companyId, name: dto.name, id: { not: id } },
            });
            if (dup) {
                throw new common_1.BadRequestException(`A category named "${dto.name}" already exists.`);
            }
        }
        if (dto.parentId) {
            await this.validateParentCategory(tenantId, companyId, dto.parentId, id);
        }
        const updateData = {};
        if (dto.name !== undefined)
            updateData.name = dto.name;
        if (dto.code !== undefined)
            updateData.code = dto.code;
        if (dto.parentId !== undefined)
            updateData.parent = dto.parentId ? { connect: { id: dto.parentId } } : { disconnect: true };
        if (dto.isActive !== undefined)
            updateData.isActive = dto.isActive;
        if (dto.costingMethod !== undefined)
            updateData.costingMethod = dto.costingMethod;
        if (dto.valuationMode !== undefined)
            updateData.valuationMode = dto.valuationMode;
        const methodChanged = dto.costingMethod !== undefined && dto.costingMethod !== existing.costingMethod;
        const modeChanged = dto.valuationMode !== undefined && dto.valuationMode !== existing.valuationMode;
        const updated = await this.prisma.$transaction(async (tx) => {
            const row = await tx.productCategory.update({
                where: { id },
                data: updateData,
                include: {
                    parent: { select: { id: true, name: true } },
                    _count: { select: { products: true } },
                },
            });
            if (modeChanged) {
                await this.hooks.run('product-category.valuation-mode-changed', tx, { tenantId, companyId, categoryId: id, userId, previousValuationMode: existing.valuationMode });
            }
            if (methodChanged) {
                await this.hooks.run('product-category.cost-method-changed', tx, { tenantId, companyId, categoryId: id, userId, previousCostingMethod: existing.costingMethod });
            }
            return row;
        }, { timeout: 60000, maxWait: 10000 });
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'PRODUCT_CATEGORY_UPDATED',
            entity: 'ProductCategory',
            entityId: id,
            payload: { ...dto },
        });
        return {
            id: updated.id,
            companyId: updated.companyId,
            name: updated.name,
            code: updated.code,
            parentId: updated.parentId,
            parentName: updated.parent?.name || null,
            costingMethod: updated.costingMethod,
            valuationMode: updated.valuationMode,
            isActive: updated.isActive,
            productCount: updated._count.products,
            createdAt: updated.createdAt.toISOString(),
            updatedAt: updated.updatedAt.toISOString(),
        };
    }
    async delete(tenantId, companyId, userId, id) {
        await this.assertModuleActive(tenantId);
        const category = await this.prisma.productCategory.findFirst({
            where: { id, tenantId, companyId },
            include: {
                _count: { select: { products: true, children: true } },
            },
        });
        if (!category) {
            throw new common_1.NotFoundException('Product category not found.');
        }
        if (category._count.products > 0) {
            throw new common_1.BadRequestException(`Category "${category.name}" cannot be deleted because ${category._count.products} product(s) still use it. Change their category first.`);
        }
        if (category._count.children > 0) {
            throw new common_1.BadRequestException(`Category "${category.name}" has ${category._count.children} subcategories. Delete or move them first.`);
        }
        await this.prisma.productCategory.delete({ where: { id } });
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'PRODUCT_CATEGORY_DELETED',
            entity: 'ProductCategory',
            entityId: id,
            payload: { name: category.name, code: category.code },
        });
        return {
            success: true,
            message: `Category "${category.name}" deleted.`,
        };
    }
};
exports.ProductCategoriesService = ProductCategoriesService;
exports.ProductCategoriesService = ProductCategoriesService = ProductCategoriesService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        posting_hooks_service_1.PostingHooksService])
], ProductCategoriesService);
//# sourceMappingURL=product-categories.service.js.map