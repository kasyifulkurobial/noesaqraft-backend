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
exports.PutawayRulesService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const stock_ledger_repository_1 = require("./stock-ledger.repository");
let PutawayRulesService = class PutawayRulesService {
    prisma;
    audit;
    ledger;
    constructor(prisma, audit, ledger) {
        this.prisma = prisma;
        this.audit = audit;
        this.ledger = ledger;
    }
    async list(actor, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 50;
        const search = q.search?.trim();
        const [products, categories, locations] = await Promise.all([
            search ? this.prisma.product.findMany({ where: { companyId: actor.companyId, OR: [{ name: { contains: search, mode: 'insensitive' } }, { internalReference: { contains: search, mode: 'insensitive' } }] }, select: { id: true } }) : [],
            search ? this.prisma.productCategory.findMany({ where: { companyId: actor.companyId, name: { contains: search, mode: 'insensitive' } }, select: { id: true } }) : [],
            search ? this.prisma.stockLocation.findMany({ where: { companyId: actor.companyId, OR: [{ code: { contains: search, mode: 'insensitive' } }, { name: { contains: search, mode: 'insensitive' } }] }, select: { id: true } }) : [],
        ]);
        const where = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            ...(q.includeInactive ? {} : { isActive: true }),
            ...(q.locationInId ? { locationInId: q.locationInId } : {}),
            ...(q.productId ? { productId: q.productId } : {}),
            ...(search
                ? {
                    OR: [
                        { productId: { in: products.map((p) => p.id) } },
                        { categoryId: { in: categories.map((c) => c.id) } },
                        { locationInId: { in: locations.map((l) => l.id) } },
                        { locationOutId: { in: locations.map((l) => l.id) } },
                    ],
                }
                : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.putawayRule.count({ where }),
            this.prisma.putawayRule.findMany({ where, orderBy: [{ locationInId: 'asc' }, { sequence: 'asc' }, { createdAt: 'asc' }], skip: (page - 1) * limit, take: limit }),
        ]);
        return { items: await this.toDtos(actor.companyId, rows), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }
    async get(actor, id) {
        const row = await this.prisma.putawayRule.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!row)
            throw new common_1.NotFoundException('Putaway rule not found');
        return (await this.toDtos(actor.companyId, [row]))[0];
    }
    async create(actor, dto) {
        await this.validate(actor, dto.locationInId, dto.locationOutId, dto.productId ?? null, dto.categoryId ?? null);
        const created = await this.prisma.putawayRule.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                locationInId: dto.locationInId,
                locationOutId: dto.locationOutId,
                productId: dto.productId ?? null,
                categoryId: dto.productId ? null : (dto.categoryId ?? null),
                sequence: dto.sequence ?? 10,
                isActive: dto.isActive ?? true,
            },
        });
        await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'inventory.putaway_rule.created', entity: 'PutawayRule', entityId: created.id, payload: { locationInId: dto.locationInId, locationOutId: dto.locationOutId, productId: dto.productId ?? null, categoryId: dto.categoryId ?? null } });
        return this.get(actor, created.id);
    }
    async update(actor, id, dto) {
        const existing = await this.prisma.putawayRule.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!existing)
            throw new common_1.NotFoundException('Putaway rule not found');
        const locationInId = dto.locationInId ?? existing.locationInId;
        const locationOutId = dto.locationOutId ?? existing.locationOutId;
        const productId = dto.productId !== undefined ? dto.productId : existing.productId;
        const categoryId = dto.categoryId !== undefined ? dto.categoryId : existing.categoryId;
        await this.validate(actor, locationInId, locationOutId, productId, categoryId);
        await this.prisma.putawayRule.update({
            where: { id },
            data: { locationInId, locationOutId, productId, categoryId: productId ? null : categoryId, sequence: dto.sequence, isActive: dto.isActive },
        });
        await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'inventory.putaway_rule.updated', entity: 'PutawayRule', entityId: id, payload: { ...dto } });
        return this.get(actor, id);
    }
    async remove(actor, id) {
        const existing = await this.prisma.putawayRule.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
        if (!existing)
            throw new common_1.NotFoundException('Putaway rule not found');
        await this.prisma.putawayRule.delete({ where: { id } });
        await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'inventory.putaway_rule.deleted', entity: 'PutawayRule', entityId: id, payload: {} });
        return { deleted: true };
    }
    async resolve(db, companyId, locationId, product, quantity = new client_1.Prisma.Decimal(0), pending = new Map()) {
        const rules = await db.putawayRule.findMany({ where: { companyId, isActive: true }, orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }] });
        if (rules.length === 0)
            return null;
        const chain = await this.ancestry(db, companyId, locationId);
        const categoryChain = [];
        if (product.categoryId) {
            const categories = await db.productCategory.findMany({ where: { companyId }, select: { id: true, parentId: true } });
            const byId = new Map(categories.map((c) => [c.id, c.parentId]));
            for (let id = product.categoryId; id && categoryChain.length < 12 && !categoryChain.includes(id); id = byId.get(id))
                categoryChain.push(id);
        }
        const candidates = [];
        for (const loc of chain) {
            const here = rules.filter((r) => r.locationInId === loc);
            candidates.push(...here.filter((r) => r.productId === product.id).map((r) => r.locationOutId));
            for (const cat of categoryChain)
                candidates.push(...here.filter((r) => r.categoryId === cat && !r.productId).map((r) => r.locationOutId));
            candidates.push(...here.filter((r) => !r.productId && !r.categoryId).map((r) => r.locationOutId));
        }
        for (const out of Array.from(new Set(candidates))) {
            if (await this.fits(db, companyId, out, product.id, quantity, pending)) {
                const at = pending.get(out) ?? new Map();
                at.set(product.id, (at.get(product.id) ?? new client_1.Prisma.Decimal(0)).add(quantity));
                pending.set(out, at);
                return out;
            }
        }
        return null;
    }
    async fits(db, companyId, locationId, productId, quantity, pending) {
        const location = await db.stockLocation.findFirst({ where: { id: locationId, companyId }, select: { storageCategoryId: true } });
        if (!location?.storageCategoryId)
            return true;
        const category = await db.storageCategory.findFirst({ where: { id: location.storageCategoryId, companyId, isActive: true } });
        if (!category)
            return true;
        const stock = await this.stockAt(db, companyId, locationId);
        for (const [pid, qty] of pending.get(locationId) ?? [])
            stock.set(pid, (stock.get(pid) ?? new client_1.Prisma.Decimal(0)).add(qty));
        const others = Array.from(stock).some(([pid, qty]) => pid !== productId && qty.gt(0));
        const anything = Array.from(stock.values()).some((qty) => qty.gt(0));
        if (category.allowNewProduct === 'EMPTY' && anything)
            return false;
        if (category.allowNewProduct === 'SAME' && others)
            return false;
        const capacity = await db.storageCapacity.findUnique({ where: { storageCategoryId_productId: { storageCategoryId: category.id, productId } } });
        if (capacity && (stock.get(productId) ?? new client_1.Prisma.Decimal(0)).add(quantity).gt(capacity.quantity))
            return false;
        return true;
    }
    async stockAt(db, companyId, locationId) {
        const ids = await this.ledger.subtreeIds(db, companyId, locationId);
        const rows = await db.$queryRaw `
      SELECT "productId", SUM(q) AS qty FROM (
        SELECT "productId", "baseQuantity" AS q FROM mod_inventory_movements WHERE "companyId" = ${companyId} AND "destinationLocationId" IN (${client_1.Prisma.join(ids)})
        UNION ALL
        SELECT "productId", -"baseQuantity" AS q FROM mod_inventory_movements WHERE "companyId" = ${companyId} AND "sourceLocationId" IN (${client_1.Prisma.join(ids)})
      ) t GROUP BY "productId"`;
        return new Map(rows.map((r) => [r.productId, new client_1.Prisma.Decimal(r.qty ?? 0)]));
    }
    async ancestry(db, companyId, locationId) {
        const rows = await db.$queryRaw `
      WITH RECURSIVE up AS (
        SELECT id, "parentId", 0 AS depth FROM mod_inventory_locations WHERE id = ${locationId} AND "companyId" = ${companyId}
        UNION ALL
        SELECT p.id, p."parentId", u.depth + 1 FROM mod_inventory_locations p JOIN up u ON p.id = u."parentId"
        WHERE p."companyId" = ${companyId} AND u.depth < 8
      )
      SELECT id FROM up ORDER BY depth`;
        return rows.length > 0 ? rows.map((r) => r.id) : [locationId];
    }
    async validate(actor, locationInId, locationOutId, productId, categoryId) {
        if (locationInId === locationOutId)
            throw new common_1.BadRequestException('A putaway rule has to send the goods to another location than the one they arrive at');
        const locations = await this.prisma.stockLocation.findMany({ where: { id: { in: [locationInId, locationOutId] }, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, type: 'INTERNAL' }, select: { id: true } });
        if (locations.length !== 2)
            throw new common_1.BadRequestException('Both locations must be active internal locations of this company');
        const ids = await this.ledger.subtreeIds(this.prisma, actor.companyId, locationInId);
        if (!ids.includes(locationOutId))
            throw new common_1.BadRequestException('The location to store at has to be inside the location the goods arrive at (a sub-location of it)');
        if (productId && !(await this.prisma.product.findFirst({ where: { id: productId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } })))
            throw new common_1.BadRequestException('Product not found');
        if (categoryId && !(await this.prisma.productCategory.findFirst({ where: { id: categoryId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } })))
            throw new common_1.BadRequestException('Product category not found');
    }
    async toDtos(companyId, rows) {
        const [locations, products, categories] = await Promise.all([
            this.prisma.stockLocation.findMany({ where: { id: { in: rows.flatMap((r) => [r.locationInId, r.locationOutId]) }, companyId }, select: { id: true, code: true, name: true } }),
            this.prisma.product.findMany({ where: { id: { in: rows.map((r) => r.productId).filter((x) => Boolean(x)) }, companyId }, select: { id: true, name: true, internalReference: true } }),
            this.prisma.productCategory.findMany({ where: { id: { in: rows.map((r) => r.categoryId).filter((x) => Boolean(x)) }, companyId }, select: { id: true, name: true } }),
        ]);
        return rows.map((r) => ({
            id: r.id,
            locationInId: r.locationInId,
            locationInCode: locations.find((l) => l.id === r.locationInId)?.code ?? '',
            locationOutId: r.locationOutId,
            locationOutCode: locations.find((l) => l.id === r.locationOutId)?.code ?? '',
            productId: r.productId,
            productName: products.find((p) => p.id === r.productId)?.name ?? null,
            productSku: products.find((p) => p.id === r.productId)?.internalReference ?? null,
            categoryId: r.categoryId,
            categoryName: categories.find((c) => c.id === r.categoryId)?.name ?? null,
            sequence: r.sequence,
            isActive: r.isActive,
        }));
    }
};
exports.PutawayRulesService = PutawayRulesService;
exports.PutawayRulesService = PutawayRulesService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        stock_ledger_repository_1.StockLedgerRepository])
], PutawayRulesService);
//# sourceMappingURL=putaway-rules.service.js.map