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
exports.RetailService = exports.RETAIL_MODULE_ID = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const price_resolver_service_1 = require("../../core/events/price-resolver.service");
const module_active_guard_1 = require("../../core/modules/module-active.guard");
const invoicing_constants_1 = require("../invoicing/invoicing.constants");
const stock_ledger_repository_1 = require("../inventory/stock-ledger.repository");
const product_variants_service_1 = require("../products/product-variants.service");
const module_support_1 = require("../../common/module-support");
exports.RETAIL_MODULE_ID = 'retail';
const day = (iso) => new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);
const isoDay = (d) => (d ? d.toISOString().slice(0, 10) : null);
let RetailService = class RetailService {
    prisma;
    audit;
    resolver;
    stock;
    constructor(prisma, audit, resolver, stock) {
        this.prisma = prisma;
        this.audit = audit;
        this.resolver = resolver;
        this.stock = stock;
    }
    onModuleInit() {
        this.resolver.register((db, q) => this.resolve(db, q));
    }
    async resolve(db, q) {
        const result = new Map();
        if (q.productIds.length === 0 || !(await (0, module_active_guard_1.isModuleInstalled)(db, q.tenantId, exports.RETAIL_MODULE_ID)))
            return result;
        const today = day((0, module_support_1.localDay)(q.at));
        const lists = await db.priceList.findMany({
            where: {
                tenantId: q.tenantId,
                companyId: q.companyId,
                isActive: true,
                OR: [{ registerId: null }, ...(q.registerId ? [{ registerId: q.registerId }] : [])],
                AND: [{ OR: [{ startDate: null }, { startDate: { lte: today } }] }, { OR: [{ endDate: null }, { endDate: { gte: today } }] }],
            },
            include: { items: true },
        });
        if (lists.length === 0)
            return result;
        lists.sort((a, b) => Number(Boolean(b.registerId)) - Number(Boolean(a.registerId)) || b.priority - a.priority || a.name.localeCompare(b.name));
        const products = await db.product.findMany({ where: { id: { in: q.productIds }, companyId: q.companyId }, select: { id: true, templateId: true, salePrice: true } });
        for (const p of products) {
            for (const list of lists) {
                const item = list.items.find((i) => i.productId === p.id) ?? (p.templateId ? list.items.find((i) => i.templateId === p.templateId) : undefined);
                if (!item)
                    continue;
                if (item.minQuantity.gt(q.quantities?.get(p.id) ?? 1))
                    continue;
                const level = item.productId ? 'PRODUCT' : 'TEMPLATE';
                const price = item.fixedPrice ?? (0, invoicing_constants_1.money)(p.salePrice.mul(new client_1.Prisma.Decimal(100).sub(item.discountPercent)).div(100));
                result.set(p.id, { price, priceListId: list.id, priceListName: list.name, rule: `${level}_${item.fixedPrice ? 'FIXED' : 'DISCOUNT'}` });
                break;
            }
        }
        return result;
    }
    async priceLists(actor) {
        const rows = await this.prisma.priceList.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId },
            include: { register: { select: { name: true } }, _count: { select: { items: true } } },
            orderBy: [{ isActive: 'desc' }, { priority: 'desc' }, { name: 'asc' }],
        });
        return rows.map((l) => this.toListDto(l, l._count.items));
    }
    async priceList(actor, id) {
        const l = await this.prisma.priceList.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { register: { select: { name: true } }, items: { include: { product: { select: { name: true } }, template: { select: { name: true } } } } },
        });
        if (!l)
            throw new common_1.NotFoundException('Price list not found');
        return {
            ...this.toListDto(l, l.items.length),
            items: l.items.map((i) => ({
                id: i.id,
                productId: i.productId,
                productName: i.product?.name ?? null,
                templateId: i.templateId,
                templateName: i.template?.name ?? null,
                minQuantity: Number(i.minQuantity ?? 1),
                fixedPrice: i.fixedPrice?.toFixed(2) ?? null,
                discountPercent: i.discountPercent?.toFixed(2) ?? null,
            })),
        };
    }
    toListDto(l, itemCount) {
        return {
            id: l.id,
            name: l.name,
            currencyCode: l.currencyCode,
            registerId: l.registerId,
            registerName: l.register?.name ?? null,
            priority: l.priority,
            startDate: isoDay(l.startDate),
            endDate: isoDay(l.endDate),
            isActive: l.isActive,
            version: l.version,
            itemCount,
        };
    }
    async savePriceList(actor, id, dto) {
        const startDate = dto.startDate ? day(dto.startDate) : null;
        const endDate = dto.endDate ? day(dto.endDate) : null;
        if (startDate && endDate && endDate < startDate)
            throw new common_1.BadRequestException('The end date cannot be before the start date');
        if (dto.registerId) {
            const reg = await this.prisma.posRegister.findFirst({ where: { id: dto.registerId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
            if (!reg)
                throw new common_1.BadRequestException('The register was not found in this company');
        }
        const items = await this.validateItems(actor, dto);
        const saved = await this.prisma.$transaction(async (tx) => {
            if (id) {
                const current = await tx.priceList.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
                if (!current)
                    throw new common_1.NotFoundException('Price list not found');
                if (dto.version !== undefined && dto.version !== current.version)
                    throw new common_1.ConflictException('The price list was changed by another user. Reload and try again.');
            }
            await tx.$queryRaw `SELECT pg_advisory_xact_lock(hashtextextended(${`pricelists:${actor.companyId}`}, 0))::text AS locked`;
            if (dto.isActive)
                await this.assertUnambiguous(tx, actor, id, dto.registerId ?? null, dto.priority, startDate, endDate);
            const data = { name: dto.name.trim(), registerId: dto.registerId ?? null, priority: dto.priority, startDate, endDate, isActive: dto.isActive };
            try {
                if (id) {
                    await tx.priceListItem.deleteMany({ where: { priceListId: id } });
                    return tx.priceList.update({ where: { id }, data: { ...data, version: { increment: 1 }, items: { create: items } } });
                }
                return tx.priceList.create({ data: { ...data, tenantId: actor.tenantId, companyId: actor.companyId, createdById: actor.userId, items: { create: items } } });
            }
            catch (err) {
                if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                    throw new common_1.ConflictException(`Price list "${dto.name.trim()}" already exists`);
                throw err;
            }
        });
        await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: id ? 'retail.pricelist.updated' : 'retail.pricelist.created', entity: 'PriceList', entityId: saved.id, payload: { name: saved.name, priority: saved.priority, items: items.length, isActive: saved.isActive } });
        return this.priceList(actor, saved.id);
    }
    async validateItems(actor, dto) {
        const productIds = dto.items.map((i) => i.productId).filter((v) => Boolean(v));
        const templateIds = dto.items.map((i) => i.templateId).filter((v) => Boolean(v));
        if (new Set(productIds).size !== productIds.length || new Set(templateIds).size !== templateIds.length) {
            throw new common_1.BadRequestException('The same product or template is listed more than once');
        }
        const [products, templates] = await Promise.all([
            this.prisma.product.count({ where: { id: { in: productIds }, tenantId: actor.tenantId, companyId: actor.companyId } }),
            this.prisma.productTemplate.count({ where: { id: { in: templateIds }, tenantId: actor.tenantId, companyId: actor.companyId } }),
        ]);
        if (products !== productIds.length || templates !== templateIds.length)
            throw new common_1.BadRequestException('The product or template was not found in this company');
        return dto.items.map((i) => {
            if (Boolean(i.productId) === Boolean(i.templateId))
                throw new common_1.BadRequestException('Every line must choose one product or one template');
            const fixed = i.fixedPrice !== undefined && i.fixedPrice !== null;
            const discount = i.discountPercent !== undefined && i.discountPercent !== null;
            if (fixed === discount)
                throw new common_1.BadRequestException('Every line must have a fixed price or a discount, not both');
            return {
                productId: i.productId ?? null,
                templateId: i.templateId ?? null,
                minQuantity: new client_1.Prisma.Decimal(Math.max(0.0001, Number(i.minQuantity) || 1)),
                fixedPrice: fixed ? new client_1.Prisma.Decimal(i.fixedPrice) : null,
                discountPercent: discount ? new client_1.Prisma.Decimal(i.discountPercent) : null,
            };
        });
    }
    async assertUnambiguous(tx, actor, id, registerId, priority, start, end) {
        const clash = await tx.priceList.findFirst({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                isActive: true,
                registerId,
                priority,
                ...(id ? { id: { not: id } } : {}),
                AND: [
                    ...(end ? [{ OR: [{ startDate: null }, { startDate: { lte: end } }] }] : []),
                    ...(start ? [{ OR: [{ endDate: null }, { endDate: { gte: start } }] }] : []),
                ],
            },
            select: { name: true },
        });
        if (clash) {
            throw new common_1.ConflictException(`Conflicts with price list "${clash.name}": same register scope and priority with an overlapping period. Change the priority or the period.`);
        }
    }
    async catalog(actor, q) {
        const term = q.search?.trim();
        const products = await this.prisma.product.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                isActive: true,
                canBeSold: true,
                ...(q.templateId ? { templateId: q.templateId } : {}),
                ...(term ? { OR: [{ name: { contains: term, mode: 'insensitive' } }, { internalReference: { contains: term, mode: 'insensitive' } }, { barcode: term }] } : {}),
            },
            include: {
                category: { select: { name: true } },
                template: { select: { name: true } },
                variantValues: { include: { attributeValue: { include: { attribute: { select: { id: true, name: true, sequence: true } } } } } },
            },
            orderBy: [{ name: 'asc' }],
            take: 100,
        });
        return this.toCatalog(actor, products, q.registerId ?? null);
    }
    async lookup(actor, code, registerId) {
        const value = code.trim();
        const matches = await this.prisma.product.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, OR: [{ barcode: value }, { internalReference: value }] },
            include: {
                category: { select: { name: true } },
                template: { select: { name: true } },
                variantValues: { include: { attributeValue: { include: { attribute: { select: { id: true, name: true, sequence: true } } } } } },
            },
            take: 2,
        });
        if (matches.length === 0)
            throw new common_1.NotFoundException(`No product with barcode/SKU "${value}"`);
        if (matches.length > 1)
            throw new common_1.ConflictException(`Code "${value}" matches more than one product`);
        return (await this.toCatalog(actor, matches, registerId))[0];
    }
    async pricePreview(actor, productId, registerId) {
        const p = await this.prisma.product.findFirst({ where: { id: productId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true, salePrice: true } });
        if (!p)
            throw new common_1.NotFoundException('Product not found');
        const r = (await this.resolve(this.prisma, { tenantId: actor.tenantId, companyId: actor.companyId, registerId, productIds: [p.id], at: new Date() })).get(p.id);
        return { productId: p.id, basePrice: p.salePrice.toFixed(2), price: (r?.price ?? p.salePrice).toFixed(2), priceListId: r?.priceListId ?? null, priceListName: r?.priceListName ?? null, rule: r?.rule ?? 'MASTER' };
    }
    async toCatalog(actor, products, registerId) {
        const ids = products.map((p) => p.id);
        const [prices, onHand] = await Promise.all([
            this.resolve(this.prisma, { tenantId: actor.tenantId, companyId: actor.companyId, registerId, productIds: ids, at: new Date() }),
            this.stock.onHandTotals(this.prisma, actor.companyId, products.filter((p) => p.productType === 'GOODS').map((p) => p.id)),
        ]);
        return products.map((p) => {
            const r = prices.get(p.id);
            const values = (0, product_variants_service_1.variantValues)(p);
            return {
                productId: p.id,
                name: p.name,
                sku: p.internalReference,
                barcode: p.barcode,
                templateId: p.templateId,
                templateName: p.template?.name ?? null,
                variantLabel: values.length ? values.map((v) => v.valueName).join(' / ') : null,
                categoryName: p.category?.name ?? null,
                basePrice: p.salePrice.toFixed(2),
                price: (r?.price ?? p.salePrice).toFixed(2),
                priceListName: r?.priceListName ?? null,
                onHand: p.productType === 'GOODS' ? (onHand.get(p.id) ?? new client_1.Prisma.Decimal(0)).toFixed(4) : null,
            };
        });
    }
};
exports.RetailService = RetailService;
exports.RetailService = RetailService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        price_resolver_service_1.PriceResolverService,
        stock_ledger_repository_1.StockLedgerRepository])
], RetailService);
//# sourceMappingURL=retail.service.js.map