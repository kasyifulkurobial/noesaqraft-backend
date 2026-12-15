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
exports.StockLedgerRepository = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const stock_lock_1 = require("../../common/sql/stock-lock");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const inventory_constants_1 = require("./inventory.constants");
let StockLedgerRepository = class StockLedgerRepository {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async lockProducts(tx, companyId, productIds) {
        await (0, stock_lock_1.lockStockOfProducts)(tx, companyId, productIds);
    }
    async lockOperation(tx, tenantId, companyId, id) {
        const rows = await tx.$queryRaw `
      SELECT id FROM mod_inventory_operations
      WHERE id = ${id} AND "tenantId" = ${tenantId} AND "companyId" = ${companyId}
      FOR UPDATE`;
        return rows.length > 0;
    }
    async lockSalesOrder(tx, tenantId, companyId, id) {
        const rows = await tx.$queryRaw `
      SELECT status::text AS status FROM mod_sales_orders
      WHERE id = ${id} AND "tenantId" = ${tenantId} AND "companyId" = ${companyId}
      FOR UPDATE`;
        return rows[0] ?? null;
    }
    async lockPurchaseOrder(tx, tenantId, companyId, id) {
        const rows = await tx.$queryRaw `
      SELECT status::text AS status FROM mod_purchase_orders
      WHERE id = ${id} AND "tenantId" = ${tenantId} AND "companyId" = ${companyId}
      FOR UPDATE`;
        return rows[0] ?? null;
    }
    async subtreeIds(db, companyId, locationId) {
        const rows = await db.$queryRaw `
      WITH RECURSIVE tree AS (
        SELECT id, code, 0 AS depth FROM mod_inventory_locations WHERE id = ${locationId} AND "companyId" = ${companyId}
        UNION ALL
        SELECT c.id, c.code, t.depth + 1 FROM mod_inventory_locations c JOIN tree t ON c."parentId" = t.id
        WHERE c."companyId" = ${companyId} AND c.type = 'INTERNAL' AND t.depth < 8
      )
      SELECT id FROM tree ORDER BY depth, code`;
        return rows.length > 0 ? rows.map((r) => r.id) : [locationId];
    }
    async freePieces(db, companyId, sourceLocationId, productId, lotId, base, excludeOperationId, taken) {
        if (!base.gt(0))
            return [];
        const ids = await this.subtreeIds(db, companyId, sourceLocationId);
        const pieces = [];
        let left = base;
        for (const id of ids) {
            if (!left.gt(0))
                break;
            const key = `${lotId ?? productId}|${id}`;
            let free;
            if (lotId) {
                const [onHand, held, reserved] = await Promise.all([
                    this.onHandOfLots(db, companyId, id, [lotId], { exact: true }),
                    this.heldOnLots(db, companyId, id, [lotId], undefined, { exact: true }),
                    this.reservedOnLots(db, companyId, id, [lotId], excludeOperationId, { exact: true }),
                ]);
                free = (onHand.get(lotId) ?? new client_1.Prisma.Decimal(0)).sub(held.get(lotId) ?? 0).sub(reserved.get(lotId) ?? 0);
            }
            else {
                const [onHand, reserved] = await Promise.all([
                    this.onHandAtLocation(db, companyId, id, [productId], { exact: true }),
                    this.reservedAtLocation(db, companyId, id, [productId], excludeOperationId, undefined, { exact: true }),
                ]);
                free = (onHand.get(productId) ?? new client_1.Prisma.Decimal(0)).sub(reserved.get(productId) ?? 0);
            }
            free = client_1.Prisma.Decimal.max(new client_1.Prisma.Decimal(0), free.sub(taken.get(key) ?? 0));
            const take = client_1.Prisma.Decimal.min(left, free);
            if (!take.gt(0))
                continue;
            taken.set(key, (taken.get(key) ?? new client_1.Prisma.Decimal(0)).add(take));
            pieces.push({ locationId: id, base: take });
            left = left.sub(take);
        }
        return pieces;
    }
    async withAncestors(db, companyId, locationIds) {
        if (locationIds.length === 0)
            return [];
        const rows = await db.$queryRaw `
      WITH RECURSIVE up AS (
        SELECT id, "parentId", 0 AS depth FROM mod_inventory_locations WHERE "companyId" = ${companyId} AND id IN (${client_1.Prisma.join(locationIds)})
        UNION ALL
        SELECT p.id, p."parentId", u.depth + 1 FROM mod_inventory_locations p JOIN up u ON p.id = u."parentId"
        WHERE p."companyId" = ${companyId} AND u.depth < 8
      )
      SELECT DISTINCT id FROM up`;
        return Array.from(new Set([...locationIds, ...rows.map((r) => r.id)]));
    }
    async scope(db, companyId, locationId, exact) {
        return client_1.Prisma.join(exact ? [locationId] : await this.subtreeIds(db, companyId, locationId));
    }
    async onHandAtLocation(db, companyId, locationId, productIds, opts = {}) {
        const result = new Map();
        if (productIds.length === 0)
            return result;
        const ids = client_1.Prisma.join(Array.from(new Set(productIds)));
        const locs = await this.scope(db, companyId, locationId, opts.exact);
        const rows = await db.$queryRaw `
      SELECT t."productId", SUM(t.q) AS qty FROM (
        SELECT "productId", "baseQuantity" AS q FROM mod_inventory_movements
        WHERE "companyId" = ${companyId} AND "destinationLocationId" IN (${locs}) AND "productId" IN (${ids})
        UNION ALL
        SELECT "productId", -"baseQuantity" AS q FROM mod_inventory_movements
        WHERE "companyId" = ${companyId} AND "sourceLocationId" IN (${locs}) AND "productId" IN (${ids})
      ) t GROUP BY t."productId"`;
        for (const r of rows)
            result.set(r.productId, new client_1.Prisma.Decimal(r.qty ?? 0));
        return result;
    }
    async onHandOfLots(db, companyId, locationId, lotIds, opts = {}) {
        const result = new Map();
        if (lotIds.length === 0)
            return result;
        const ids = client_1.Prisma.join(Array.from(new Set(lotIds)));
        const locs = await this.scope(db, companyId, locationId, opts.exact);
        const rows = await db.$queryRaw `
      SELECT t."lotId", SUM(t.q) AS qty FROM (
        SELECT "lotId", "baseQuantity" AS q FROM mod_inventory_movements
        WHERE "companyId" = ${companyId} AND "destinationLocationId" IN (${locs}) AND "lotId" IN (${ids})
        UNION ALL
        SELECT "lotId", -"baseQuantity" AS q FROM mod_inventory_movements
        WHERE "companyId" = ${companyId} AND "sourceLocationId" IN (${locs}) AND "lotId" IN (${ids})
      ) t GROUP BY t."lotId"`;
        for (const r of rows)
            result.set(r.lotId, new client_1.Prisma.Decimal(r.qty ?? 0));
        return result;
    }
    async onHandTotals(db, companyId, productIds) {
        const result = new Map();
        if (productIds.length === 0)
            return result;
        const ids = client_1.Prisma.join(Array.from(new Set(productIds)));
        const rows = await db.$queryRaw `
      SELECT m."productId", SUM(CASE WHEN d.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END) - SUM(CASE WHEN s.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END) AS qty
      FROM mod_inventory_movements m
      JOIN mod_inventory_locations s ON s.id = m."sourceLocationId"
      JOIN mod_inventory_locations d ON d.id = m."destinationLocationId"
      WHERE m."companyId" = ${companyId} AND m."productId" IN (${ids})
      GROUP BY m."productId"`;
        for (const r of rows)
            result.set(r.productId, new client_1.Prisma.Decimal(r.qty ?? 0));
        return result;
    }
    async reservedAtLocation(db, companyId, locationId, productIds, excludeOperationId, excludeHold, opts = {}) {
        const result = new Map();
        if (productIds.length === 0)
            return result;
        const ids = client_1.Prisma.join(Array.from(new Set(productIds)));
        const locs = await this.scope(db, companyId, locationId, opts.exact);
        const exclude = excludeOperationId ? client_1.Prisma.sql `AND l."operationId" <> ${excludeOperationId}` : client_1.Prisma.empty;
        const excludeHeld = excludeHold ? client_1.Prisma.sql `AND NOT (h."sourceType" = ${excludeHold.type} AND h."sourceId" = ${excludeHold.id})` : client_1.Prisma.empty;
        const rows = await db.$queryRaw `
      SELECT t."productId", SUM(t.qty) AS qty FROM (
        SELECT r."productId", r."baseQuantity" AS qty
        FROM mod_inventory_reservations r
        JOIN mod_inventory_operation_lines l ON l.id = r."operationLineId"
        WHERE r."companyId" = ${companyId} AND r."locationId" IN (${locs})
          AND r.status = 'ACTIVE' AND r."productId" IN (${ids}) ${exclude}
        UNION ALL
        SELECT h."productId", h."baseQuantity" AS qty
        FROM mod_inventory_stock_holds h
        WHERE h."companyId" = ${companyId} AND h."locationId" IN (${locs}) AND h."productId" IN (${ids}) ${excludeHeld}
      ) t
      GROUP BY t."productId"`;
        for (const r of rows)
            result.set(r.productId, new client_1.Prisma.Decimal(r.qty ?? 0));
        return result;
    }
    async heldOnLots(db, companyId, locationId, lotIds, excludeHold, opts = {}) {
        const result = new Map();
        if (lotIds.length === 0)
            return result;
        const locs = await this.scope(db, companyId, locationId, opts.exact);
        const exclude = excludeHold ? client_1.Prisma.sql `AND NOT (h."sourceType" = ${excludeHold.type} AND h."sourceId" = ${excludeHold.id})` : client_1.Prisma.empty;
        const rows = await db.$queryRaw `
      SELECT h."lotId", SUM(h."baseQuantity") AS qty
      FROM mod_inventory_stock_holds h
      WHERE h."companyId" = ${companyId} AND h."locationId" IN (${locs}) AND h."lotId" IN (${client_1.Prisma.join(lotIds)}) ${exclude}
      GROUP BY h."lotId"`;
        for (const r of rows)
            result.set(r.lotId, new client_1.Prisma.Decimal(r.qty ?? 0));
        return result;
    }
    async reservedOnLots(db, companyId, locationId, lotIds, excludeOperationId, opts = {}) {
        const result = new Map();
        if (lotIds.length === 0)
            return result;
        const locs = await this.scope(db, companyId, locationId, opts.exact);
        const exclude = excludeOperationId ? client_1.Prisma.sql `AND l."operationId" <> ${excludeOperationId}` : client_1.Prisma.empty;
        const rows = await db.$queryRaw `
      SELECT r."lotId", SUM(r."baseQuantity") AS qty
      FROM mod_inventory_reservations r
      JOIN mod_inventory_operation_lines l ON l.id = r."operationLineId"
      WHERE r."companyId" = ${companyId} AND r."locationId" IN (${locs}) AND r.status = 'ACTIVE'
        AND r."lotId" IN (${client_1.Prisma.join(lotIds)}) ${exclude}
      GROUP BY r."lotId"`;
        for (const r of rows)
            result.set(r.lotId, new client_1.Prisma.Decimal(r.qty ?? 0));
        return result;
    }
    async postedForOrderLines(db, column, orderLineIds) {
        const result = new Map();
        if (orderLineIds.length === 0)
            return result;
        const col = client_1.Prisma.raw(`l."${column}"`);
        const rows = await db.$queryRaw `
      SELECT ${col} AS "orderLineId", SUM(CASE WHEN o."returnOfId" IS NOT NULL THEN -m."baseQuantity" ELSE m."baseQuantity" END) AS qty
      FROM mod_inventory_movements m
      JOIN mod_inventory_operation_lines l ON l.id = m."operationLineId"
      JOIN mod_inventory_operations o ON o.id = m."operationId"
      WHERE ${col} IN (${client_1.Prisma.join(orderLineIds)})
        AND (o.type IN ('DELIVERY', 'RECEIPT') OR (o."returnOfId" IS NOT NULL AND EXISTS (SELECT 1 FROM mod_inventory_operations src WHERE src.id = o."returnOfId" AND src.type IN ('DELIVERY', 'RECEIPT'))))
      GROUP BY ${col}`;
        for (const r of rows)
            result.set(r.orderLineId, new client_1.Prisma.Decimal(r.qty ?? 0));
        return result;
    }
    async productTotals(db, companyId, productId) {
        const [row] = await db.$queryRaw `
      SELECT
        (SELECT SUM(CASE WHEN dl.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END)
               - SUM(CASE WHEN sl.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END)
           FROM mod_inventory_movements m
           JOIN mod_inventory_locations dl ON dl.id = m."destinationLocationId"
           JOIN mod_inventory_locations sl ON sl.id = m."sourceLocationId"
          WHERE m."companyId" = ${companyId} AND m."productId" = ${productId}) AS "onHand",
        COALESCE((SELECT SUM(r."baseQuantity") FROM mod_inventory_reservations r
          WHERE r."companyId" = ${companyId} AND r."productId" = ${productId} AND r.status = 'ACTIVE'), 0)
        + COALESCE((SELECT SUM(h."baseQuantity") FROM mod_inventory_stock_holds h
          WHERE h."companyId" = ${companyId} AND h."productId" = ${productId}), 0) AS reserved`;
        return {
            onHand: row?.onHand ? new client_1.Prisma.Decimal(row.onHand) : inventory_constants_1.ZERO,
            reserved: row?.reserved ? new client_1.Prisma.Decimal(row.reserved) : inventory_constants_1.ZERO,
        };
    }
    async hasStockOrReservations(db, companyId, locationIds) {
        if (locationIds.length === 0)
            return false;
        const ids = client_1.Prisma.join(locationIds);
        const [row] = await db.$queryRaw `
      SELECT (
        EXISTS (
          SELECT 1 FROM (
            SELECT "productId", "destinationLocationId" AS lid, "baseQuantity" AS q FROM mod_inventory_movements
            WHERE "companyId" = ${companyId} AND "destinationLocationId" IN (${ids})
            UNION ALL
            SELECT "productId", "sourceLocationId" AS lid, -"baseQuantity" AS q FROM mod_inventory_movements
            WHERE "companyId" = ${companyId} AND "sourceLocationId" IN (${ids})
          ) t GROUP BY t."productId", t.lid HAVING SUM(t.q) <> 0
        )
        OR EXISTS (
          SELECT 1 FROM mod_inventory_reservations
          WHERE "companyId" = ${companyId} AND "locationId" IN (${ids}) AND status = 'ACTIVE'
        )
        OR EXISTS (
          SELECT 1 FROM mod_inventory_stock_holds
          WHERE "companyId" = ${companyId} AND "locationId" IN (${ids})
        )
      ) AS hit`;
        return Boolean(row?.hit);
    }
    async countStockedProducts(db, companyId) {
        const [row] = await db.$queryRaw `
      SELECT COUNT(*)::bigint AS n FROM (
        SELECT t."productId" FROM (
          SELECT m."productId", m."baseQuantity" AS q FROM mod_inventory_movements m
          JOIN mod_inventory_locations l ON l.id = m."destinationLocationId"
          WHERE m."companyId" = ${companyId} AND l.type IN ('INTERNAL','TRANSIT')
          UNION ALL
          SELECT m."productId", -m."baseQuantity" AS q FROM mod_inventory_movements m
          JOIN mod_inventory_locations l ON l.id = m."sourceLocationId"
          WHERE m."companyId" = ${companyId} AND l.type IN ('INTERNAL','TRANSIT')
        ) t GROUP BY t."productId" HAVING SUM(t.q) <> 0
      ) s`;
        return Number(row?.n ?? 0);
    }
    async stockReport(companyId, groupBy, f) {
        const locationFilter = client_1.Prisma.sql `
      ${f.warehouseId ? client_1.Prisma.sql `AND l."warehouseId" = ${f.warehouseId}` : client_1.Prisma.empty}
      ${f.locationId ? client_1.Prisma.sql `AND l.id = ${f.locationId}` : client_1.Prisma.empty}`;
        const productFilter = client_1.Prisma.sql `
      ${f.productId ? client_1.Prisma.sql `AND p.id = ${f.productId}` : client_1.Prisma.empty}
      ${f.search ? client_1.Prisma.sql `AND (p.name ILIKE ${`%${f.search}%`} OR p."internalReference" ILIKE ${`%${f.search}%`})` : client_1.Prisma.empty}`;
        const select = {
            product: client_1.Prisma.sql `
        p.id AS "productId", p.name AS "productName", p."internalReference" AS "productSku", u.symbol AS "baseUomSymbol",
        NULL::text AS "warehouseId", NULL::text AS "warehouseCode", NULL::text AS "warehouseName",
        NULL::text AS "locationId", NULL::text AS "locationCode"`,
            warehouse: client_1.Prisma.sql `
        p.id AS "productId", p.name AS "productName", p."internalReference" AS "productSku", u.symbol AS "baseUomSymbol",
        w.id AS "warehouseId", w.code AS "warehouseCode", w.name AS "warehouseName",
        NULL::text AS "locationId", NULL::text AS "locationCode"`,
            location: client_1.Prisma.sql `
        p.id AS "productId", p.name AS "productName", p."internalReference" AS "productSku", u.symbol AS "baseUomSymbol",
        w.id AS "warehouseId", w.code AS "warehouseCode", w.name AS "warehouseName",
        l.id AS "locationId", l.code AS "locationCode"`,
        }[groupBy];
        const group = {
            product: client_1.Prisma.sql `p.id, p.name, p."internalReference", u.symbol`,
            warehouse: client_1.Prisma.sql `w.id, w.code, w.name, p.id, p.name, p."internalReference", u.symbol`,
            location: client_1.Prisma.sql `p.id, p.name, p."internalReference", u.symbol, w.id, w.code, w.name, l.id, l.code`,
        }[groupBy];
        const order = {
            product: client_1.Prisma.sql `p.name ASC`,
            warehouse: client_1.Prisma.sql `w.code ASC NULLS LAST, p.name ASC`,
            location: client_1.Prisma.sql `l.code ASC, p.name ASC`,
        }[groupBy];
        const offset = (f.page - 1) * f.limit;
        const rows = await this.prisma.$queryRaw `
      WITH bal AS (
        SELECT "productId" AS pid, "destinationLocationId" AS lid, "baseQuantity" AS q
        FROM mod_inventory_movements WHERE "companyId" = ${companyId}
        UNION ALL
        SELECT "productId", "sourceLocationId", -"baseQuantity"
        FROM mod_inventory_movements WHERE "companyId" = ${companyId}
      ), onhand AS (
        SELECT pid, lid, SUM(q) AS q FROM bal GROUP BY pid, lid
      ), res AS (
        SELECT x.pid, x.lid, SUM(x.q) AS q FROM (
          SELECT "productId" AS pid, "locationId" AS lid, "baseQuantity" AS q
          FROM mod_inventory_reservations WHERE "companyId" = ${companyId} AND status = 'ACTIVE'
          UNION ALL
          SELECT "productId", "locationId", "baseQuantity" FROM mod_inventory_stock_holds WHERE "companyId" = ${companyId}
        ) x GROUP BY x.pid, x.lid
      ), inc AS (
        SELECT ol."productId" AS pid, op."destinationLocationId" AS lid,
          SUM(ol."plannedQuantity" * ul."conversionFactor" / ub."conversionFactor") AS q
        FROM mod_inventory_operation_lines ol
        JOIN mod_inventory_operations op ON op.id = ol."operationId"
        JOIN mod_products p2 ON p2.id = ol."productId"
        JOIN mod_uoms ul ON ul.id = ol."uomId"
        JOIN mod_uoms ub ON ub.id = p2."baseUomId"
        WHERE op."companyId" = ${companyId} AND op.status IN ('DRAFT','READY') AND op.type IN ('RECEIPT','INTERNAL_TRANSFER')
        GROUP BY ol."productId", op."destinationLocationId"
      ), outg AS (
        SELECT ol."productId" AS pid, op."sourceLocationId" AS lid,
          SUM(ol."plannedQuantity" * ul."conversionFactor" / ub."conversionFactor") AS q
        FROM mod_inventory_operation_lines ol
        JOIN mod_inventory_operations op ON op.id = ol."operationId"
        JOIN mod_products p2 ON p2.id = ol."productId"
        JOIN mod_uoms ul ON ul.id = ol."uomId"
        JOIN mod_uoms ub ON ub.id = p2."baseUomId"
        WHERE op."companyId" = ${companyId} AND op.status IN ('DRAFT','READY') AND op.type IN ('DELIVERY','INTERNAL_TRANSFER')
        GROUP BY ol."productId", op."sourceLocationId"
      )
      SELECT ${select},
        COALESCE(SUM(o.q), 0) AS "onHand",
        COALESCE(SUM(r.q), 0) AS reserved,
        COALESCE(SUM(i.q), 0) AS incoming,
        COALESCE(SUM(og.q), 0) AS outgoing,
        COUNT(*) OVER () AS total
      FROM onhand o
      JOIN mod_inventory_locations l ON l.id = o.lid AND l.type IN ('INTERNAL','TRANSIT')
      JOIN mod_products p ON p.id = o.pid
      JOIN mod_uoms u ON u.id = p."baseUomId"
      LEFT JOIN mod_inventory_warehouses w ON w.id = l."warehouseId"
      LEFT JOIN res r ON r.pid = o.pid AND r.lid = o.lid
      LEFT JOIN inc i ON i.pid = o.pid AND i.lid = o.lid
      LEFT JOIN outg og ON og.pid = o.pid AND og.lid = o.lid
      WHERE l."companyId" = ${companyId} ${locationFilter} ${productFilter}
      GROUP BY ${group}
      HAVING COALESCE(SUM(o.q), 0) <> 0 OR COALESCE(SUM(r.q), 0) <> 0
      ORDER BY ${order}
      LIMIT ${f.limit} OFFSET ${offset}`;
        return {
            rows: rows.map((r) => ({
                ...r,
                onHand: new client_1.Prisma.Decimal(r.onHand ?? 0),
                reserved: new client_1.Prisma.Decimal(r.reserved ?? 0),
                incoming: new client_1.Prisma.Decimal(r.incoming ?? 0).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP),
                outgoing: new client_1.Prisma.Decimal(r.outgoing ?? 0).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP),
            })),
            total: rows.length > 0 ? Number(rows[0].total) : 0,
        };
    }
};
exports.StockLedgerRepository = StockLedgerRepository;
exports.StockLedgerRepository = StockLedgerRepository = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], StockLedgerRepository);
//# sourceMappingURL=stock-ledger.repository.js.map