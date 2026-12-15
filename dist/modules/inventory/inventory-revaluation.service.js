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
exports.InventoryRevaluationService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const posting_hooks_service_1 = require("../../core/events/posting-hooks.service");
const invoicing_constants_1 = require("../invoicing/invoicing.constants");
const stock_lock_1 = require("../../common/sql/stock-lock");
const ledger_service_1 = require("../invoicing/ledger.service");
let InventoryRevaluationService = class InventoryRevaluationService {
    prisma;
    ledgerService;
    hooks;
    constructor(prisma, ledgerService, hooks) {
        this.prisma = prisma;
        this.ledgerService = ledgerService;
        this.hooks = hooks;
    }
    onModuleInit() {
        this.hooks.register('product.cost-changed', async (tx, ctx) => {
            const actor = { tenantId: ctx.tenantId, companyId: ctx.companyId, userId: ctx.userId ?? null };
            const product = await tx.product.findFirst({
                where: { id: ctx.productId, companyId: ctx.companyId },
                select: { id: true, name: true, productType: true, purchasePrice: true, averageCost: true, category: { select: { costingMethod: true, valuationMode: true } } },
            });
            if (!product || product.productType !== 'GOODS')
                return;
            const previous = ctx.previousCategoryId ? await tx.productCategory.findFirst({ where: { id: ctx.previousCategoryId, companyId: ctx.companyId }, select: { costingMethod: true, valuationMode: true } }) : null;
            const modeBefore = previous?.valuationMode ?? 'AUTOMATED';
            const modeAfter = product.category?.valuationMode ?? 'AUTOMATED';
            if (modeBefore !== modeAfter && ctx.userId) {
                await this.assertMayChangeValuation(tx, actor);
            }
            const before = previous?.costingMethod ?? 'AVCO';
            const after = product.category?.costingMethod ?? 'AVCO';
            if (before !== after) {
                await this.rebase(tx, actor, product, after, 'COSTING_METHOD', `Category changed: ${before} to ${after}`);
            }
            else if (after === 'STANDARD' && !product.purchasePrice.eq(ctx.previousPurchasePrice)) {
                await this.rebase(tx, actor, product, after, 'STANDARD_PRICE', `Standard price ${ctx.previousPurchasePrice} to ${product.purchasePrice.toString()}`);
            }
        });
        this.hooks.register('product-category.valuation-mode-changed', async (tx, ctx) => {
            if (ctx.userId)
                await this.assertMayChangeValuation(tx, { tenantId: ctx.tenantId, companyId: ctx.companyId, userId: ctx.userId });
        });
        this.hooks.register('product-category.cost-method-changed', async (tx, ctx) => {
            const actor = { tenantId: ctx.tenantId, companyId: ctx.companyId, userId: ctx.userId ?? null };
            const category = await tx.productCategory.findFirst({ where: { id: ctx.categoryId, companyId: ctx.companyId }, select: { costingMethod: true } });
            if (!category || category.costingMethod === ctx.previousCostingMethod)
                return;
            const products = await tx.product.findMany({
                where: { companyId: ctx.companyId, categoryId: ctx.categoryId, productType: 'GOODS' },
                orderBy: { id: 'asc' },
                select: { id: true, name: true, purchasePrice: true, averageCost: true, category: { select: { costingMethod: true, valuationMode: true } } },
            });
            for (const product of products) {
                await this.rebase(tx, actor, product, category.costingMethod, 'COSTING_METHOD', `Costing method of the category changed: ${ctx.previousCostingMethod} to ${category.costingMethod}`);
            }
        });
    }
    async bookValue(db, companyId, productId) {
        const [layers, revaluations] = await Promise.all([
            db.stockValuationLayer.aggregate({ where: { companyId, productId }, _sum: { totalValue: true } }),
            db.stockRevaluation.aggregate({ where: { companyId, productId }, _sum: { difference: true } }),
        ]);
        return new client_1.Prisma.Decimal(layers._sum.totalValue ?? 0).add(revaluations._sum.difference ?? 0);
    }
    async ownedOnHand(tx, companyId, productId) {
        const [row] = await tx.$queryRaw `
      SELECT SUM(CASE WHEN d.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END)
           - SUM(CASE WHEN s.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END) AS qty
      FROM mod_inventory_movements m
      JOIN mod_inventory_locations s ON s.id = m."sourceLocationId"
      JOIN mod_inventory_locations d ON d.id = m."destinationLocationId"
      WHERE m."companyId" = ${companyId} AND m."productId" = ${productId}`;
        return new client_1.Prisma.Decimal(row?.qty ?? 0);
    }
    async rebase(tx, actor, product, method, trigger, reason) {
        const { companyId } = actor;
        await (0, stock_lock_1.lockStockOfProducts)(tx, companyId, [product.id]);
        const fresh = await tx.product.findUniqueOrThrow({ where: { id: product.id }, select: { purchasePrice: true, averageCost: true } });
        product = { ...product, purchasePrice: fresh.purchasePrice, averageCost: fresh.averageCost };
        const qty = await this.ownedOnHand(tx, companyId, product.id);
        if (!qty.gt(0))
            return;
        const book = await this.bookValue(tx, companyId, product.id);
        if (method === 'AVCO') {
            if (trigger === 'COSTING_METHOD' && book.gt(0)) {
                await tx.product.update({ where: { id: product.id }, data: { averageCost: book.div(qty).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP) } });
            }
            return;
        }
        let target;
        if (method === 'STANDARD') {
            target = (0, invoicing_constants_1.money)(qty.mul(product.purchasePrice));
            if (trigger === 'COSTING_METHOD' && book.gt(0))
                await tx.product.update({ where: { id: product.id }, data: { averageCost: book.div(qty).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP) } });
        }
        else {
            const layers = await tx.stockValuationLayer.findMany({ where: { companyId, productId: product.id, quantity: { gt: 0 } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
            let left = qty;
            let value = invoicing_constants_1.ZERO;
            for (const layer of layers) {
                const remaining = client_1.Prisma.Decimal.min(layer.quantity, left);
                left = left.sub(remaining);
                value = value.add(remaining.mul(layer.unitCost));
                if (!layer.remainingQty.eq(remaining))
                    await tx.stockValuationLayer.update({ where: { id: layer.id }, data: { remainingQty: remaining } });
            }
            if (left.gt(0))
                value = value.add(left.mul(product.averageCost.gt(0) ? product.averageCost : product.purchasePrice));
            target = (0, invoicing_constants_1.money)(value);
            if (trigger === 'COSTING_METHOD' && book.gt(0))
                await tx.product.update({ where: { id: product.id }, data: { averageCost: book.div(qty).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP) } });
        }
        await this.record(tx, actor, product, qty, book, target, trigger, reason);
    }
    async assertMayChangeValuation(tx, actor) {
        if (!(await this.userMayRevalue(tx, actor))) {
            throw new common_1.ForbiddenException('Changing the valuation mode of a category, or moving a product between categories of another valuation mode, changes how stock reaches the books and needs the permission inventory.manage');
        }
    }
    async userMayRevalue(tx, actor) {
        const found = await tx.membership.findFirst({
            where: {
                userId: actor.userId,
                companyId: actor.companyId,
                isActive: true,
                roles: { some: { role: { OR: [{ code: 'system-admin' }, { permissions: { some: { permission: { code: 'inventory.manage' } } } }] } } },
            },
            select: { id: true },
        });
        return Boolean(found);
    }
    async record(tx, actor, product, qty, book, target, trigger, reason) {
        const { companyId } = actor;
        const difference = (0, invoicing_constants_1.money)(target.sub(book));
        if (difference.abs().lt(0.01))
            return;
        if (trigger !== 'MANUAL' && actor.userId && !(await this.userMayRevalue(tx, actor))) {
            throw new common_1.ForbiddenException('Changing the standard price or the costing method of a product with stock on hand revalues that stock in the books and needs the permission inventory.manage');
        }
        const row = await tx.stockRevaluation.create({
            data: { tenantId: actor.tenantId, companyId, productId: product.id, trigger, quantity: qty, bookValue: book, newValue: target, difference, reason: reason.slice(0, 255), createdById: actor.userId },
        });
        const journalEntryId = await this.post(tx, actor, product, row.id, difference, reason);
        if (journalEntryId)
            await tx.stockRevaluation.update({ where: { id: row.id }, data: { journalEntryId } });
    }
    async post(tx, actor, product, revaluationId, difference, reason) {
        if ((product.category?.valuationMode ?? 'AUTOMATED') !== 'AUTOMATED')
            return null;
        const installed = await tx.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId: actor.tenantId, moduleId: 'invoicing' } }, select: { status: true } });
        if (installed?.status !== 'INSTALLED')
            return null;
        await this.ledgerService.ensureDefaults(actor.tenantId, actor.companyId, tx);
        const [journal, inventory, revaluation] = await Promise.all([
            this.ledgerService.journalByCode(tx, actor.companyId, 'STK'),
            this.ledgerService.accountByRole(tx, actor.companyId, 'INVENTORY_ASSET'),
            this.ledgerService.accountByRole(tx, actor.companyId, 'INVENTORY_REVALUATION'),
        ]);
        const label = `Revaluasi ${product.name}: ${reason}`.slice(0, 250);
        const amount = difference.abs();
        return this.ledgerService.post(tx, {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            journalId: journal.id,
            sourceKey: `stock-revaluation:${revaluationId}`,
            date: new Date(),
            reference: `Revaluasi ${product.name}`.slice(0, 120),
            createdById: actor.userId,
            lines: difference.gt(0)
                ? [{ accountId: inventory.id, label, debit: amount }, { accountId: revaluation.id, label, credit: amount }]
                : [{ accountId: revaluation.id, label, debit: amount }, { accountId: inventory.id, label, credit: amount }],
        });
    }
    async revalueManually(actor, dto) {
        const id = await this.prisma.$transaction(async (tx) => {
            await (0, stock_lock_1.lockStockOfProducts)(tx, actor.companyId, [dto.productId]);
            const product = await tx.product.findFirst({
                where: { id: dto.productId, tenantId: actor.tenantId, companyId: actor.companyId },
                select: { id: true, name: true, productType: true, purchasePrice: true, averageCost: true, category: { select: { costingMethod: true, valuationMode: true } } },
            });
            if (!product || product.productType !== 'GOODS')
                throw new common_1.BadRequestException('Product not found, or it has no stock');
            if ((product.category?.costingMethod ?? 'AVCO') !== 'AVCO')
                throw new common_1.BadRequestException('Only a product at average cost is revalued by hand: change the standard price of a standard-cost product, a FIFO product is valued at its layers');
            const qty = await this.ownedOnHand(tx, actor.companyId, product.id);
            if (!qty.gt(0))
                throw new common_1.BadRequestException('There is no stock on hand to revalue');
            const target = (0, invoicing_constants_1.money)(new client_1.Prisma.Decimal(dto.newValue));
            const book = await this.bookValue(tx, actor.companyId, product.id);
            if ((0, invoicing_constants_1.money)(target.sub(book)).abs().lt(0.01))
                throw new common_1.BadRequestException('The stock is already worth that value');
            await tx.product.update({ where: { id: product.id }, data: { averageCost: target.div(qty).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP) } });
            await this.record(tx, actor, product, qty, book, target, 'MANUAL', dto.reason.trim());
            const row = await tx.stockRevaluation.findFirstOrThrow({ where: { productId: product.id, companyId: actor.companyId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } });
            return row.id;
        }, { timeout: 30000, maxWait: 10000 });
        const page = await this.list(actor, { productId: dto.productId, page: 1, limit: 50 });
        return page.items.find((r) => r.id === id);
    }
    async list(actor, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 50;
        const search = q.search?.trim();
        const products = search
            ? await this.prisma.product.findMany({ where: { companyId: actor.companyId, OR: [{ name: { contains: search, mode: 'insensitive' } }, { internalReference: { contains: search, mode: 'insensitive' } }] }, select: { id: true } })
            : null;
        const where = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            ...(q.productId ? { productId: q.productId } : {}),
            ...(products ? { productId: { in: products.map((p) => p.id) } } : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.stockRevaluation.count({ where }),
            this.prisma.stockRevaluation.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit }),
        ]);
        const [productRows, entries] = await Promise.all([
            this.prisma.product.findMany({ where: { id: { in: rows.map((r) => r.productId) } }, select: { id: true, name: true, internalReference: true } }),
            this.prisma.journalEntry.findMany({ where: { id: { in: rows.map((r) => r.journalEntryId).filter((x) => Boolean(x)) } }, select: { id: true, entryNumber: true } }),
        ]);
        return {
            items: rows.map((r) => ({
                id: r.id,
                createdAt: r.createdAt.toISOString(),
                productId: r.productId,
                productName: productRows.find((p) => p.id === r.productId)?.name ?? '',
                productSku: productRows.find((p) => p.id === r.productId)?.internalReference ?? null,
                trigger: r.trigger,
                quantity: r.quantity.toString(),
                bookValue: r.bookValue.toFixed(2),
                newValue: r.newValue.toFixed(2),
                difference: r.difference.toFixed(2),
                reason: r.reason,
                journalEntryId: r.journalEntryId,
                journalEntryNumber: entries.find((e) => e.id === r.journalEntryId)?.entryNumber ?? null,
            })),
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
        };
    }
};
exports.InventoryRevaluationService = InventoryRevaluationService;
exports.InventoryRevaluationService = InventoryRevaluationService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        ledger_service_1.LedgerService,
        posting_hooks_service_1.PostingHooksService])
], InventoryRevaluationService);
//# sourceMappingURL=inventory-revaluation.service.js.map