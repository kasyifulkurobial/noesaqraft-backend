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
exports.LotFefoService = exports.lotAtKey = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const stock_lock_1 = require("../../common/sql/stock-lock");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const stock_ledger_repository_1 = require("./stock-ledger.repository");
const inventory_constants_1 = require("./inventory.constants");
const ZERO = new client_1.Prisma.Decimal(0);
const OUTGOING_TYPES = ['DELIVERY', 'INTERNAL_TRANSFER'];
const DAY = 86_400_000;
const lotAtKey = (lotId, locationId) => `${lotId}|${locationId}`;
exports.lotAtKey = lotAtKey;
function lotStatus(expirationDate, removalDate, now) {
    if (!expirationDate && !removalDate)
        return 'NO_EXPIRY';
    if ((expirationDate && expirationDate <= now) || (removalDate && removalDate <= now))
        return 'EXPIRED';
    if (expirationDate && expirationDate.getTime() - now.getTime() <= 30 * DAY)
        return 'EXPIRING_SOON';
    return 'GOOD';
}
let LotFefoService = class LotFefoService {
    prisma;
    audit;
    ledger;
    constructor(prisma, audit, ledger) {
        this.prisma = prisma;
        this.audit = audit;
        this.ledger = ledger;
    }
    async lotsAt(db, actor, productId, locationId) {
        const locationIds = await this.ledger.subtreeIds(db, actor.companyId, locationId);
        const locs = client_1.Prisma.join(locationIds);
        const rows = await db.$queryRaw `
      SELECT lot.id, lot."lotNumber", lot."expirationDate", lot."removalDate", lot."createdAt", t.loc AS "locationId", SUM(t.q) AS qty
      FROM mod_inventory_lots_serials lot
      JOIN (
        SELECT "lotId", "destinationLocationId" AS loc, "baseQuantity" AS q FROM mod_inventory_movements
        WHERE "companyId" = ${actor.companyId} AND "productId" = ${productId} AND "lotId" IS NOT NULL AND "destinationLocationId" IN (${locs})
        UNION ALL
        SELECT "lotId", "sourceLocationId" AS loc, -"baseQuantity" AS q FROM mod_inventory_movements
        WHERE "companyId" = ${actor.companyId} AND "productId" = ${productId} AND "lotId" IS NOT NULL AND "sourceLocationId" IN (${locs})
      ) t ON t."lotId" = lot.id
      WHERE lot."tenantId" = ${actor.tenantId} AND lot."companyId" = ${actor.companyId} AND lot."productId" = ${productId}
      GROUP BY lot.id, t.loc
      HAVING SUM(t.q) > 0`;
        const time = (d) => (d ? d.getTime() : Number.POSITIVE_INFINITY);
        return rows
            .map(({ createdAt, ...r }) => ({ row: { ...r, qty: new client_1.Prisma.Decimal(r.qty) }, createdAt }))
            .sort((a, b) => time(a.row.removalDate ?? a.row.expirationDate) - time(b.row.removalDate ?? b.row.expirationDate) ||
            time(a.row.expirationDate) - time(b.row.expirationDate) ||
            a.createdAt.getTime() - b.createdAt.getTime() ||
            a.row.id.localeCompare(b.row.id) ||
            locationIds.indexOf(a.row.locationId) - locationIds.indexOf(b.row.locationId))
            .map((x) => x.row);
    }
    async netOfHoldsAndReservations(db, actor, all, opts) {
        const byLocation = new Map();
        for (const r of all)
            byLocation.set(r.locationId, [...(byLocation.get(r.locationId) ?? []), r.id]);
        const held = new Map();
        const reserved = new Map();
        for (const [loc, lotIds] of byLocation) {
            const [h, r] = await Promise.all([
                this.ledger.heldOnLots(db, actor.companyId, loc, lotIds, opts.excludeHold, { exact: true }),
                this.ledger.reservedOnLots(db, actor.companyId, loc, lotIds, opts.excludeOperationId, { exact: true }),
            ]);
            for (const [lotId, q] of h)
                held.set((0, exports.lotAtKey)(lotId, loc), q);
            for (const [lotId, q] of r)
                reserved.set((0, exports.lotAtKey)(lotId, loc), q);
        }
        return all
            .map((r) => {
            const key = (0, exports.lotAtKey)(r.id, r.locationId);
            return { ...r, qty: r.qty.sub(held.get(key) ?? ZERO).sub(reserved.get(key) ?? ZERO).sub(opts.taken?.get(key) ?? ZERO) };
        })
            .filter((r) => r.qty.gt(0));
    }
    async freeLotsAt(db, actor, productId, locationId, excludeOperationId) {
        return this.netOfHoldsAndReservations(db, actor, await this.lotsAt(db, actor, productId, locationId), { excludeOperationId });
    }
    pick(rows, requested, serial, includeExpired, now) {
        const picks = [];
        let need = requested;
        let skipped = 0;
        for (const row of rows) {
            const status = lotStatus(row.expirationDate, row.removalDate, now);
            if (status === 'EXPIRED' && !includeExpired) {
                skipped++;
                continue;
            }
            if (need.lte(0))
                break;
            const take = serial ? client_1.Prisma.Decimal.min(need, new client_1.Prisma.Decimal(1), row.qty) : client_1.Prisma.Decimal.min(need, row.qty);
            if (take.lte(0))
                continue;
            picks.push({ row, take, status });
            need = need.sub(take);
        }
        return { picks, shortage: client_1.Prisma.Decimal.max(ZERO, need), skipped };
    }
    async availableLots(actor, productId, locationId) {
        const now = new Date();
        const rows = await this.freeLotsAt(this.prisma, actor, productId, locationId);
        const byLot = new Map();
        for (const r of rows) {
            const cur = byLot.get(r.id);
            byLot.set(r.id, { lotNumber: r.lotNumber, expirationDate: r.expirationDate, removalDate: r.removalDate, qty: (cur?.qty ?? new client_1.Prisma.Decimal(0)).add(r.qty) });
        }
        return Array.from(byLot, ([lotId, l]) => ({ lotId, ...l }))
            .filter((l) => !(l.expirationDate && l.expirationDate <= now) && !(l.removalDate && l.removalDate <= now))
            .sort((a, b) => (a.removalDate ?? a.expirationDate ?? new Date(8.64e15)).getTime() - (b.removalDate ?? b.expirationDate ?? new Date(8.64e15)).getTime() || a.lotNumber.localeCompare(b.lotNumber))
            .map((l) => ({ lotId: l.lotId, lotNumber: l.lotNumber, quantity: l.qty.toString(), expirationDate: l.expirationDate?.toISOString() ?? null }));
    }
    async autoPick(db, actor, productId, locationId, baseQuantity, serial, opts = {}) {
        const rows = await this.netOfHoldsAndReservations(db, actor, await this.lotsAt(db, actor, productId, locationId), opts);
        const { picks, shortage, skipped } = this.pick(rows, baseQuantity, serial, false, new Date());
        return { picks: picks.map((p) => ({ lotId: p.row.id, lotNumber: p.row.lotNumber, locationId: p.row.locationId, base: p.take })), shortage, skippedExpired: skipped };
    }
    async operationType(actor, operationId) {
        const op = await this.prisma.stockOperation.findFirst({ where: { id: operationId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { type: true } });
        if (!op)
            throw new common_1.NotFoundException('Operation not found');
        return op.type;
    }
    async suggest(actor, q) {
        const product = await this.prisma.product.findFirst({
            where: { id: q.productId, tenantId: actor.tenantId, companyId: actor.companyId },
            select: { id: true, name: true, trackingMethod: true, baseUom: { select: { symbol: true } } },
        });
        if (!product)
            throw new common_1.NotFoundException('Product not found');
        if (product.trackingMethod === 'NONE')
            throw new common_1.BadRequestException('This product is not tracked by lot or serial number');
        const location = await this.prisma.stockLocation.count({ where: { id: q.locationId, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!location)
            throw new common_1.NotFoundException('Location not found');
        const now = new Date();
        const requested = new client_1.Prisma.Decimal(q.quantity);
        const { picks, shortage, skipped } = this.pick(await this.freeLotsAt(this.prisma, actor, q.productId, q.locationId), requested, product.trackingMethod === 'SERIAL', Boolean(q.includeExpired), now);
        return {
            productId: product.id,
            productName: product.name,
            uomSymbol: product.baseUom.symbol,
            requested: requested.toString(),
            picks: picks.map((p) => ({
                lotId: p.row.id,
                lotNumber: p.row.lotNumber,
                expirationDate: p.row.expirationDate?.toISOString() ?? null,
                removalDate: p.row.removalDate?.toISOString() ?? null,
                available: p.row.qty.toString(),
                take: p.take.toString(),
                status: p.status,
            })),
            shortage: shortage.toString(),
            skippedExpired: skipped,
        };
    }
    async assign(actor, operationId) {
        const result = [];
        await this.prisma.$transaction(async (tx) => {
            if (!(await this.ledger.lockOperation(tx, actor.tenantId, actor.companyId, operationId)))
                throw new common_1.NotFoundException('Operation not found');
            const op = await tx.stockOperation.findFirst({
                where: { id: operationId, tenantId: actor.tenantId, companyId: actor.companyId },
                include: { lines: { orderBy: [{ sequence: 'asc' }, { id: 'asc' }], include: { product: { select: { id: true, name: true, trackingMethod: true, baseUom: { select: { conversionFactor: true } } } }, uom: { select: { conversionFactor: true } } } } },
            });
            if (!op)
                throw new common_1.NotFoundException('Operation not found');
            if (!OUTGOING_TYPES.includes(op.type))
                throw new common_1.BadRequestException('Lots are assigned on deliveries and internal transfers');
            if (op.status === 'READY')
                throw new common_1.BadRequestException('Set the operation back to draft before assigning lots');
            if (op.status !== 'DRAFT')
                throw new common_1.BadRequestException(`The operation is already ${op.status}`);
            if (await tx.stockReservation.count({ where: { operationLine: { operationId }, status: 'ACTIVE' } })) {
                throw new common_1.BadRequestException('This operation already holds stock: unreserve it before assigning lots');
            }
            await (0, stock_lock_1.lockStockOfProducts)(tx, actor.companyId, op.lines.filter((l) => l.product.trackingMethod !== 'NONE').map((l) => l.productId));
            const now = new Date();
            const used = new Map();
            const out = [];
            for (const line of op.lines) {
                const tracked = line.product.trackingMethod !== 'NONE';
                if (!tracked || line.lotId || line.plannedQuantity.lte(0)) {
                    out.push({ base: line, planned: line.plannedQuantity, done: line.doneQuantity, lotId: line.lotId, lotNumber: line.lotNumberSnapshot, id: line.id });
                    continue;
                }
                const baseQty = (0, inventory_constants_1.toBaseQuantity)(line.plannedQuantity, line.uom.conversionFactor, line.product.baseUom.conversionFactor);
                const rows = (await this.freeLotsAt(tx, actor, line.productId, op.sourceLocationId)).map((r) => ({ ...r, qty: r.qty.sub(used.get((0, exports.lotAtKey)(r.id, r.locationId)) ?? ZERO) })).filter((r) => r.qty.gt(0));
                const { picks, shortage } = this.pick(rows, baseQty, line.product.trackingMethod === 'SERIAL', false, now);
                if (picks.length === 0) {
                    out.push({ base: line, planned: line.plannedQuantity, done: line.doneQuantity, lotId: null, lotNumber: null, id: line.id });
                    result.push({ lineId: line.id, productName: line.product.name, picks: [], shortage: line.plannedQuantity.toString() });
                    continue;
                }
                const perLine = line.uom.conversionFactor.div(line.product.baseUom.conversionFactor);
                const toLine = (base) => base.div(perLine).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP);
                const hadDone = line.doneQuantity.gt(0);
                picks.forEach((p, i) => {
                    used.set((0, exports.lotAtKey)(p.row.id, p.row.locationId), (used.get((0, exports.lotAtKey)(p.row.id, p.row.locationId)) ?? ZERO).add(p.take));
                    const qty = toLine(p.take);
                    out.push({ base: line, planned: qty, done: hadDone ? qty : ZERO, lotId: p.row.id, lotNumber: p.row.lotNumber, id: i === 0 ? line.id : undefined, sourceLocationId: p.row.locationId === op.sourceLocationId ? null : p.row.locationId });
                });
                if (shortage.gt(0))
                    out.push({ base: line, planned: toLine(shortage), done: ZERO, lotId: null, lotNumber: null });
                result.push({ lineId: line.id, productName: line.product.name, picks: picks.map((p) => ({ lotNumber: p.row.lotNumber, quantity: toLine(p.take).toString() })), shortage: toLine(shortage).toString() });
            }
            if (result.length === 0)
                return;
            for (let i = 0; i < out.length; i++) {
                const o = out[i];
                const data = { sequence: i + 1, plannedQuantity: o.planned, doneQuantity: o.done, lotId: o.lotId, lotNumberSnapshot: o.lotNumber, ...(o.sourceLocationId !== undefined ? { sourceLocationId: o.sourceLocationId } : {}) };
                if (o.id)
                    await tx.stockOperationLine.update({ where: { id: o.id }, data });
                else {
                    await tx.stockOperationLine.create({
                        data: {
                            tenantId: actor.tenantId,
                            companyId: actor.companyId,
                            operationId,
                            productId: o.base.productId,
                            uomId: o.base.uomId,
                            salesOrderLineId: o.base.salesOrderLineId,
                            purchaseOrderLineId: o.base.purchaseOrderLineId,
                            returnOfLineId: o.base.returnOfLineId,
                            ...data,
                        },
                    });
                }
            }
            await tx.stockOperation.update({ where: { id: operationId }, data: { version: { increment: 1 } } });
        });
        if (result.length) {
            await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'inventory.lots.fefo-assigned', entity: 'StockOperation', entityId: operationId, payload: { lines: result.length } });
        }
        return { operationId, assignedLines: result.filter((r) => r.picks.length > 0).length, lines: result };
    }
};
exports.LotFefoService = LotFefoService;
exports.LotFefoService = LotFefoService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        stock_ledger_repository_1.StockLedgerRepository])
], LotFefoService);
//# sourceMappingURL=lot-fefo.service.js.map