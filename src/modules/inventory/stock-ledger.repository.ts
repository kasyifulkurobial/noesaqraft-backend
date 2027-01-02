import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { lockStockOfProducts } from '../../common/sql/stock-lock';
import { utcTimestamp } from '../../common/sql/utc-timestamp';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { StockReportGroupBy } from '@nusa-erp/core-manifest';
import { ZERO } from './inventory.constants';

type Db = Prisma.TransactionClient | PrismaService;

/** `exact` leaves the sub-locations out. `ownerId`: consigned goods of that contact; without it, the company's own stock. */
export interface BalanceOptions {
  exact?: boolean;
  ownerId?: string | null;
}

/** What a package holds of one product (and lot and owner) at one location */
export interface PackagedRow {
  packageId: string;
  locationId: string;
  productId: string;
  lotId: string | null;
  ownerId: string | null;
  quantity: Prisma.Decimal;
}

/** A quantity of stock in one place: a location, and a package there when it is packed */
export interface StockPiece {
  locationId: string;
  packageId: string | null;
  base: Prisma.Decimal;
}

export const packageKey = (x: Omit<PackagedRow, 'quantity'>) => [x.packageId, x.locationId, x.productId, x.lotId ?? '', x.ownerId ?? ''].join('|');

const ownedBy = (ownerId?: string | null, alias = Prisma.empty) => Prisma.sql`AND ${alias}"ownerId" IS NOT DISTINCT FROM ${ownerId ?? null}::text`;
const R = Prisma.raw('r.');

export interface StockReportFilters {
  warehouseId?: string;
  locationId?: string;
  productId?: string;
  lotId?: string;
  packageIds?: string[];
  search?: string;
  /** The stock as it was at this moment; what is reserved or on its way is only known for now */
  at?: Date;
  page: number;
  limit: number;
}

export interface StockReportRow {
  productId: string | null;
  productName: string | null;
  productSku: string | null;
  baseUomSymbol: string | null;
  warehouseId: string | null;
  warehouseCode: string | null;
  warehouseName: string | null;
  locationId: string | null;
  locationCode: string | null;
  lotId: string | null;
  lotNumber: string | null;
  packageId: string | null;
  packageNumber: string | null;
  ownerId: string | null;
  ownerName: string | null;
  onHand: Prisma.Decimal;
  reserved: Prisma.Decimal;
  incoming: Prisma.Decimal;
  outgoing: Prisma.Decimal;
}

/**
 * Read model over the immutable movement ledger. Every stock figure in the
 * module is computed here with PostgreSQL aggregation; nothing is cached.
 */
@Injectable()
export class StockLedgerRepository {
  constructor(private readonly prisma: PrismaService) { }

  // CONCURRENCY PRIMITIVES (must run inside a transaction)

  /** Serialize stock-changing work per (company, product). Keys are locked in sorted order to avoid deadlocks. */
  async lockProducts(tx: Prisma.TransactionClient, companyId: string, productIds: string[]): Promise<void> {
    await lockStockOfProducts(tx, companyId, productIds);
  }

  async lockOperation(tx: Prisma.TransactionClient, tenantId: string, companyId: string, id: string): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM mod_inventory_operations
      WHERE id = ${id} AND "tenantId" = ${tenantId} AND "companyId" = ${companyId}
      FOR UPDATE`;
    return rows.length > 0;
  }

  async lockSalesOrder(tx: Prisma.TransactionClient, tenantId: string, companyId: string, id: string): Promise<{ status: string } | null> {
    const rows = await tx.$queryRaw<Array<{ status: string }>>`
      SELECT status::text AS status FROM mod_sales_orders
      WHERE id = ${id} AND "tenantId" = ${tenantId} AND "companyId" = ${companyId}
      FOR UPDATE`;
    return rows[0] ?? null;
  }

  async lockPurchaseOrder(tx: Prisma.TransactionClient, tenantId: string, companyId: string, id: string): Promise<{ status: string } | null> {
    const rows = await tx.$queryRaw<Array<{ status: string }>>`
      SELECT status::text AS status FROM mod_purchase_orders
      WHERE id = ${id} AND "tenantId" = ${tenantId} AND "companyId" = ${companyId}
      FOR UPDATE`;
    return rows[0] ?? null;
  }

  /**
   * The location and the internal locations under it, the location first (Odoo: stock at a location includes its children, a
   * reservation takes from the child that holds the stock). `exact` in the balance methods below leaves the children out.
   */
  async subtreeIds(db: Db, companyId: string, locationId: string): Promise<string[]> {
    const rows = await db.$queryRaw<Array<{ id: string }>>`
      WITH RECURSIVE tree AS (
        SELECT id, code, 0 AS depth FROM mod_inventory_locations WHERE id = ${locationId} AND "companyId" = ${companyId}
        UNION ALL
        SELECT c.id, c.code, t.depth + 1 FROM mod_inventory_locations c JOIN tree t ON c."parentId" = t.id
        WHERE c."companyId" = ${companyId} AND c.type = 'INTERNAL' AND t.depth < 8
      )
      SELECT id FROM tree ORDER BY depth, code`;
    return rows.length > 0 ? rows.map((r) => r.id) : [locationId];
  }

  /**
   * Where `base` of a product (or of one lot of it) can be taken from under a source location: the location itself first, then the
   * locations under it (Odoo reserves from the quants of the child locations). What is free at a location is what is on hand there,
   * less what other documents hold or other operations reserved at that very location, less what earlier lines already took
   * (`taken`, keyed by lot or product and location). A flat location is one piece, unless part of the stock sits in packages.
   */
  async freePieces(
    db: Db,
    companyId: string,
    sourceLocationId: string,
    productId: string,
    lotId: string | null,
    base: Prisma.Decimal,
    excludeOperationId: string | undefined,
    taken: Map<string, Prisma.Decimal>,
    from: { ownerId?: string | null; packageId?: string | null } = {},
  ): Promise<StockPiece[]> {
    if (!base.gt(0)) return [];
    const ids = await this.subtreeIds(db, companyId, sourceLocationId);
    const pieces: StockPiece[] = [];
    let left = base;
    for (const id of ids) {
      if (!left.gt(0)) break;
      const key = `${lotId ?? productId}|${id}`;
      const free = Prisma.Decimal.max(ZERO, (await this.freeAt(db, companyId, id, productId, lotId, excludeOperationId, from.ownerId)).sub(taken.get(key) ?? 0));
      const take = Prisma.Decimal.min(left, free);
      if (!take.gt(0)) continue;
      for (const part of await this.splitPackages(db, companyId, id, productId, lotId, take, excludeOperationId, taken, from)) {
        taken.set(key, (taken.get(key) ?? ZERO).add(part.base));
        pieces.push(part);
        left = left.sub(part.base);
      }
    }
    return pieces;
  }

  /** On hand at one location (`exact: false`: and under it), less what documents hold and other operations reserved there */
  async freeAt(db: Db, companyId: string, locationId: string, productId: string, lotId: string | null, excludeOperationId?: string, ownerId?: string | null, exact = true): Promise<Prisma.Decimal> {
    const opts = { exact, ownerId };
    const of = lotId ?? productId;
    const [onHand, held, reserved] = lotId
      ? await Promise.all([
          this.onHandOfLots(db, companyId, locationId, [lotId], opts),
          this.heldOnLots(db, companyId, locationId, [lotId], undefined, opts),
          this.reservedOnLots(db, companyId, locationId, [lotId], excludeOperationId, opts),
        ])
      : await Promise.all([
          this.onHandAtLocation(db, companyId, locationId, [productId], opts),
          new Map<string, Prisma.Decimal>(),
          this.reservedAtLocation(db, companyId, locationId, [productId], excludeOperationId, undefined, opts),
        ]);
    return (onHand.get(of) ?? ZERO).sub(held.get(of) ?? 0).sub(reserved.get(of) ?? 0);
  }

  /**
   * Which packages `base` at one location comes out of: loose stock first, then the oldest package. With `packageId`, only that
   * package. One piece without a package when nothing of it is packed.
   */
  async splitPackages(
    db: Db,
    companyId: string,
    locationId: string,
    productId: string,
    lotId: string | null,
    base: Prisma.Decimal,
    excludeOperationId: string | undefined,
    taken: Map<string, Prisma.Decimal>,
    from: { ownerId?: string | null; packageId?: string | null } = {},
  ): Promise<StockPiece[]> {
    const ownerId = from.ownerId ?? null;
    const packed = (await this.packaged(db, companyId, { locationIds: [locationId], productIds: [productId] })).filter((x) => x.ownerId === ownerId && (!lotId || x.lotId === lotId));
    if (packed.length === 0) return from.packageId ? [] : [{ locationId, packageId: null, base }];
    const reserved = await this.reservedInPackages(db, companyId, packed.map((x) => x.packageId), excludeOperationId);
    const keyOf = (packageId: string | null) => `package:${packageId ?? ''}|${lotId ?? productId}|${locationId}`;
    const inPackages = packed.map((x) => ({ ...x, free: x.quantity.sub(reserved.get(packageKey(x)) ?? 0) }));

    const pieces: StockPiece[] = [];
    let left = base;
    const take = (packageId: string | null, free: Prisma.Decimal) => {
      const key = keyOf(packageId);
      const quantity = Prisma.Decimal.min(left, free.sub(taken.get(key) ?? 0));
      if (!quantity.gt(0)) return;
      taken.set(key, (taken.get(key) ?? ZERO).add(quantity));
      pieces.push({ locationId, packageId, base: quantity });
      left = left.sub(quantity);
    };
    if (!from.packageId) {
      const free = await this.freeAt(db, companyId, locationId, productId, lotId, excludeOperationId, ownerId);
      take(null, inPackages.reduce((rest, x) => rest.sub(x.free), free));
    }
    for (const x of inPackages) if (x.lotId === lotId && (!from.packageId || x.packageId === from.packageId)) take(x.packageId, x.free);
    return pieces;
  }

  /** What is inside packages, from the movements: into a package where it arrives, out of a package where it leaves */
  async packaged(db: Db, companyId: string, of: { packageIds?: string[]; locationIds?: string[]; productIds?: string[] }): Promise<PackagedRow[]> {
    if ([of.packageIds, of.locationIds, of.productIds].some((ids) => ids?.length === 0)) return [];
    const where = (packageColumn: string, locationColumn: string) => Prisma.sql`"companyId" = ${companyId}
      AND ${of.packageIds ? Prisma.sql`${Prisma.raw(packageColumn)} IN (${Prisma.join(of.packageIds)})` : Prisma.sql`${Prisma.raw(packageColumn)} IS NOT NULL`}
      ${of.locationIds ? Prisma.sql`AND ${Prisma.raw(locationColumn)} IN (${Prisma.join(of.locationIds)})` : Prisma.empty}
      ${of.productIds ? Prisma.sql`AND "productId" IN (${Prisma.join(of.productIds)})` : Prisma.empty}`;
    const rows = await db.$queryRaw<PackagedRow[]>`
      SELECT t.pkg AS "packageId", t.loc AS "locationId", t."productId", t."lotId", t."ownerId", SUM(t.q) AS quantity
      FROM (
        SELECT "resultPackageId" AS pkg, "destinationLocationId" AS loc, "productId", "lotId", "ownerId", "baseQuantity" AS q
        FROM mod_inventory_movements WHERE ${where('"resultPackageId"', '"destinationLocationId"')}
        UNION ALL
        SELECT "packageId", "sourceLocationId", "productId", "lotId", "ownerId", -"baseQuantity"
        FROM mod_inventory_movements WHERE ${where('"packageId"', '"sourceLocationId"')}
      ) t
      JOIN mod_inventory_packages p ON p.id = t.pkg
      GROUP BY t.pkg, t.loc, t."productId", t."lotId", t."ownerId", p."createdAt"
      HAVING SUM(t.q) > 0
      ORDER BY p."createdAt", t.pkg`;
    return rows.map((x) => ({ ...x, quantity: new Prisma.Decimal(x.quantity) }));
  }

  /** Each package with everything packed in it (`inside`) or everything it is packed in (`around`), itself included */
  async packageTree(db: Db, companyId: string, direction: 'inside' | 'around', ids: string[]): Promise<Array<{ of: string; id: string; parentId: string | null }>> {
    if (ids.length === 0) return [];
    return db.$queryRaw`
      WITH RECURSIVE tree AS (
        SELECT id AS "of", id, "parentId" FROM mod_inventory_packages WHERE "companyId" = ${companyId} AND id IN (${Prisma.join(ids)})
        UNION
        SELECT t."of", p.id, p."parentId" FROM tree t JOIN mod_inventory_packages p ON ${direction === 'inside' ? Prisma.sql`p."parentId" = t.id` : Prisma.sql`p.id = t."parentId"`}
      )
      SELECT "of", id, "parentId" FROM tree`;
  }

  /** What operations reserved inside packages, by `packageKey` */
  async reservedInPackages(db: Db, companyId: string, packageIds: string[], excludeOperationId?: string): Promise<Map<string, Prisma.Decimal>> {
    const rows = await db.stockReservation.groupBy({
      by: ['packageId', 'locationId', 'productId', 'lotId', 'ownerId'],
      where: { companyId, status: 'ACTIVE', packageId: { in: packageIds }, ...(excludeOperationId ? { operationLine: { operationId: { not: excludeOperationId } } } : {}) },
      _sum: { baseQuantity: true },
    });
    return new Map(rows.map((x) => [packageKey({ ...x, packageId: x.packageId! }), x._sum.baseQuantity ?? ZERO]));
  }

  /** The locations and every location above them: stock that arrives in a sub-location is stock of the locations above it too */
  async withAncestors(db: Db, companyId: string, locationIds: string[]): Promise<string[]> {
    if (locationIds.length === 0) return [];
    const rows = await db.$queryRaw<Array<{ id: string }>>`
      WITH RECURSIVE up AS (
        SELECT id, "parentId", 0 AS depth FROM mod_inventory_locations WHERE "companyId" = ${companyId} AND id IN (${Prisma.join(locationIds)})
        UNION ALL
        SELECT p.id, p."parentId", u.depth + 1 FROM mod_inventory_locations p JOIN up u ON p.id = u."parentId"
        WHERE p."companyId" = ${companyId} AND u.depth < 8
      )
      SELECT DISTINCT id FROM up`;
    return Array.from(new Set([...locationIds, ...rows.map((r) => r.id)]));
  }

  private async scope(db: Db, companyId: string, locationId: string, exact?: boolean): Promise<Prisma.Sql> {
    return Prisma.join(exact ? [locationId] : await this.subtreeIds(db, companyId, locationId));
  }

  /** On-hand base quantity per product at a location, with its sub-locations unless `exact`. */
  async onHandAtLocation(db: Db, companyId: string, locationId: string, productIds: string[], opts: BalanceOptions = {}): Promise<Map<string, Prisma.Decimal>> {
    const result = new Map<string, Prisma.Decimal>();
    if (productIds.length === 0) return result;
    const ids = Prisma.join(Array.from(new Set(productIds)));
    const locs = await this.scope(db, companyId, locationId, opts.exact);
    const rows = await db.$queryRaw<Array<{ productId: string; qty: Prisma.Decimal }>>`
      SELECT t."productId", SUM(t.q) AS qty FROM (
        SELECT "productId", "baseQuantity" AS q FROM mod_inventory_movements
        WHERE "companyId" = ${companyId} AND "destinationLocationId" IN (${locs}) AND "productId" IN (${ids}) ${ownedBy(opts.ownerId)}
        UNION ALL
        SELECT "productId", -"baseQuantity" AS q FROM mod_inventory_movements
        WHERE "companyId" = ${companyId} AND "sourceLocationId" IN (${locs}) AND "productId" IN (${ids}) ${ownedBy(opts.ownerId)}
      ) t GROUP BY t."productId"`;
    for (const r of rows) result.set(r.productId, new Prisma.Decimal(r.qty ?? 0));
    return result;
  }

  /** What is in our own locations of one lot, wherever it is */
  async ownedOfLot(db: Db, companyId: string, lotId: string): Promise<Prisma.Decimal> {
    const [row] = await db.$queryRaw<Array<{ qty: Prisma.Decimal | null }>>`
      SELECT SUM(CASE WHEN dl.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END)
           - SUM(CASE WHEN sl.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END) AS qty
      FROM mod_inventory_movements m
      JOIN mod_inventory_locations dl ON dl.id = m."destinationLocationId"
      JOIN mod_inventory_locations sl ON sl.id = m."sourceLocationId"
      WHERE m."companyId" = ${companyId} AND m."lotId" = ${lotId}`;
    return new Prisma.Decimal(row?.qty ?? 0);
  }

  /** On-hand base quantity of each lot at one location (lots without any movement there are absent from the map). */
  async onHandOfLots(db: Db, companyId: string, locationId: string, lotIds: string[], opts: BalanceOptions = {}): Promise<Map<string, Prisma.Decimal>> {
    const result = new Map<string, Prisma.Decimal>();
    if (lotIds.length === 0) return result;
    const ids = Prisma.join(Array.from(new Set(lotIds)));
    const locs = await this.scope(db, companyId, locationId, opts.exact);
    const rows = await db.$queryRaw<Array<{ lotId: string; qty: Prisma.Decimal }>>`
      SELECT t."lotId", SUM(t.q) AS qty FROM (
        SELECT "lotId", "baseQuantity" AS q FROM mod_inventory_movements
        WHERE "companyId" = ${companyId} AND "destinationLocationId" IN (${locs}) AND "lotId" IN (${ids}) ${ownedBy(opts.ownerId)}
        UNION ALL
        SELECT "lotId", -"baseQuantity" AS q FROM mod_inventory_movements
        WHERE "companyId" = ${companyId} AND "sourceLocationId" IN (${locs}) AND "lotId" IN (${ids}) ${ownedBy(opts.ownerId)}
      ) t GROUP BY t."lotId"`;
    for (const r of rows) result.set(r.lotId, new Prisma.Decimal(r.qty ?? 0));
    return result;
  }

  /** On-hand base quantity per product summed over the company's owned (internal and transit) locations. */
  async onHandTotals(db: Db, companyId: string, productIds: string[]): Promise<Map<string, Prisma.Decimal>> {
    const result = new Map<string, Prisma.Decimal>();
    if (productIds.length === 0) return result;
    const ids = Prisma.join(Array.from(new Set(productIds)));
    const rows = await db.$queryRaw<Array<{ productId: string; qty: Prisma.Decimal }>>`
      SELECT m."productId", SUM(CASE WHEN d.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END) - SUM(CASE WHEN s.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END) AS qty
      FROM mod_inventory_movements m
      JOIN mod_inventory_locations s ON s.id = m."sourceLocationId"
      JOIN mod_inventory_locations d ON d.id = m."destinationLocationId"
      WHERE m."companyId" = ${companyId} AND m."productId" IN (${ids}) AND m."ownerId" IS NULL
      GROUP BY m."productId"`;
    for (const r of rows) result.set(r.productId, new Prisma.Decimal(r.qty ?? 0));
    return result;
  }

  /** Active reserved base quantity per product at a location, optionally excluding one operation. */
  async reservedAtLocation(
    db: Db,
    companyId: string,
    locationId: string,
    productIds: string[],
    excludeOperationId?: string,
    /** A stock hold of this document does not count against itself */
    excludeHold?: { type: string; id: string },
    opts: BalanceOptions = {},
  ): Promise<Map<string, Prisma.Decimal>> {
    const result = new Map<string, Prisma.Decimal>();
    if (productIds.length === 0) return result;
    const ids = Prisma.join(Array.from(new Set(productIds)));
    const locs = await this.scope(db, companyId, locationId, opts.exact);
    const exclude = excludeOperationId ? Prisma.sql`AND l."operationId" <> ${excludeOperationId}` : Prisma.empty;
    const excludeHeld = excludeHold ? Prisma.sql`AND NOT (h."sourceType" = ${excludeHold.type} AND h."sourceId" = ${excludeHold.id})` : Prisma.empty;
    const rows = await db.$queryRaw<Array<{ productId: string; qty: Prisma.Decimal }>>`
      SELECT t."productId", SUM(t.qty) AS qty FROM (
        SELECT r."productId", r."baseQuantity" AS qty
        FROM mod_inventory_reservations r
        JOIN mod_inventory_operation_lines l ON l.id = r."operationLineId"
        WHERE r."companyId" = ${companyId} AND r."locationId" IN (${locs})
          AND r.status = 'ACTIVE' AND r."productId" IN (${ids}) ${exclude} ${ownedBy(opts.ownerId, R)}
        UNION ALL
        SELECT h."productId", h."baseQuantity" AS qty
        FROM mod_inventory_stock_holds h
        WHERE h."companyId" = ${companyId} AND h."locationId" IN (${locs}) AND h."productId" IN (${ids}) ${excludeHeld}
          AND ${opts.ownerId ?? null}::text IS NULL
      ) t
      GROUP BY t."productId"`;
    for (const r of rows) result.set(r.productId, new Prisma.Decimal(r.qty ?? 0));
    return result;
  }

  /** Base quantity held on each lot at a location by documents without a stock operation (a hold of this document is skipped). */
  async heldOnLots(db: Db, companyId: string, locationId: string, lotIds: string[], excludeHold?: { type: string; id: string }, opts: BalanceOptions = {}): Promise<Map<string, Prisma.Decimal>> {
    const result = new Map<string, Prisma.Decimal>();
    // Only the company's own stock is ever held
    if (lotIds.length === 0 || opts.ownerId) return result;
    const locs = await this.scope(db, companyId, locationId, opts.exact);
    const exclude = excludeHold ? Prisma.sql`AND NOT (h."sourceType" = ${excludeHold.type} AND h."sourceId" = ${excludeHold.id})` : Prisma.empty;
    const rows = await db.$queryRaw<Array<{ lotId: string; qty: Prisma.Decimal }>>`
      SELECT h."lotId", SUM(h."baseQuantity") AS qty
      FROM mod_inventory_stock_holds h
      WHERE h."companyId" = ${companyId} AND h."locationId" IN (${locs}) AND h."lotId" IN (${Prisma.join(lotIds)}) ${exclude}
      GROUP BY h."lotId"`;
    for (const r of rows) result.set(r.lotId, new Prisma.Decimal(r.qty ?? 0));
    return result;
  }

  /** Base quantity each lot has reserved at a location by outgoing operations, optionally leaving out one operation (its own). */
  async reservedOnLots(db: Db, companyId: string, locationId: string, lotIds: string[], excludeOperationId?: string, opts: BalanceOptions = {}): Promise<Map<string, Prisma.Decimal>> {
    const result = new Map<string, Prisma.Decimal>();
    if (lotIds.length === 0) return result;
    const locs = await this.scope(db, companyId, locationId, opts.exact);
    const exclude = excludeOperationId ? Prisma.sql`AND l."operationId" <> ${excludeOperationId}` : Prisma.empty;
    const rows = await db.$queryRaw<Array<{ lotId: string; qty: Prisma.Decimal }>>`
      SELECT r."lotId", SUM(r."baseQuantity") AS qty
      FROM mod_inventory_reservations r
      JOIN mod_inventory_operation_lines l ON l.id = r."operationLineId"
      WHERE r."companyId" = ${companyId} AND r."locationId" IN (${locs}) AND r.status = 'ACTIVE'
        AND r."lotId" IN (${Prisma.join(lotIds)}) ${exclude} ${ownedBy(opts.ownerId, R)}
      GROUP BY r."lotId"`;
    for (const r of rows) result.set(r.lotId, new Prisma.Decimal(r.qty ?? 0));
    return result;
  }

  /**
   * Base quantity already posted against order lines by completed operations, by order line id. A kit moves several products for one
   * line, which cannot be added up: each has its own entry, `<line id>|<product id>`.
   */
  async postedForOrderLines(db: Db, column: 'salesOrderLineId' | 'purchaseOrderLineId', orderLineIds: string[]): Promise<Map<string, Prisma.Decimal>> {
    const result = new Map<string, Prisma.Decimal>();
    if (orderLineIds.length === 0) return result;
    const col = Prisma.raw(`l."${column}"`);
    const key = this.orderLineKey(column);
    const rows = await db.$queryRaw<Array<{ orderLineId: string; qty: Prisma.Decimal }>>`
      SELECT ${key} AS "orderLineId", SUM(CASE WHEN o."returnOfId" IS NOT NULL THEN -m."baseQuantity" ELSE m."baseQuantity" END) AS qty
      FROM mod_inventory_movements m
      JOIN mod_inventory_operation_lines l ON l.id = m."operationLineId"
      JOIN mod_inventory_operations o ON o.id = m."operationId"
      WHERE ${col} IN (${Prisma.join(orderLineIds)})
        AND (o.type IN ('DELIVERY', 'RECEIPT', 'DROPSHIP') OR (o."returnOfId" IS NOT NULL AND EXISTS (SELECT 1 FROM mod_inventory_operations src WHERE src.id = o."returnOfId" AND src.type IN ('DELIVERY', 'RECEIPT', 'DROPSHIP'))))
      GROUP BY 1`;
    for (const r of rows) result.set(r.orderLineId, new Prisma.Decimal(r.qty ?? 0));
    return result;
  }

  /** SQL for the key of `postedForOrderLines`, on operation lines aliased `l` */
  orderLineKey(column: 'salesOrderLineId' | 'purchaseOrderLineId'): Prisma.Sql {
    return Prisma.raw(`l."${column}" || CASE WHEN EXISTS (SELECT 1 FROM mod_inventory_kit_components k WHERE k."${column}" = l."${column}") THEN '|' || l."productId" ELSE '' END`);
  }

  /** Owned on-hand and reserved totals for one product across the company. */
  async productTotals(db: Db, companyId: string, productId: string): Promise<{ onHand: Prisma.Decimal; reserved: Prisma.Decimal }> {
    const [row] = await db.$queryRaw<Array<{ onHand: Prisma.Decimal | null; reserved: Prisma.Decimal | null }>>`
      SELECT
        (SELECT SUM(CASE WHEN dl.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END)
               - SUM(CASE WHEN sl.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END)
           FROM mod_inventory_movements m
           JOIN mod_inventory_locations dl ON dl.id = m."destinationLocationId"
           JOIN mod_inventory_locations sl ON sl.id = m."sourceLocationId"
          WHERE m."companyId" = ${companyId} AND m."productId" = ${productId} AND m."ownerId" IS NULL) AS "onHand",
        COALESCE((SELECT SUM(r."baseQuantity") FROM mod_inventory_reservations r
          WHERE r."companyId" = ${companyId} AND r."productId" = ${productId} AND r.status = 'ACTIVE' AND r."ownerId" IS NULL), 0)
        + COALESCE((SELECT SUM(h."baseQuantity") FROM mod_inventory_stock_holds h
          WHERE h."companyId" = ${companyId} AND h."productId" = ${productId}), 0) AS reserved`;
    return {
      onHand: row?.onHand ? new Prisma.Decimal(row.onHand) : ZERO,
      reserved: row?.reserved ? new Prisma.Decimal(row.reserved) : ZERO,
    };
  }

  /** Total owned stock and reservations at a set of locations (used to guard archiving). */
  async hasStockOrReservations(db: Db, companyId: string, locationIds: string[]): Promise<boolean> {
    if (locationIds.length === 0) return false;
    const ids = Prisma.join(locationIds);
    const [row] = await db.$queryRaw<Array<{ hit: boolean }>>`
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

  async countStockedProducts(db: Db, companyId: string): Promise<number> {
    const [row] = await db.$queryRaw<Array<{ n: bigint }>>`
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

  /** Owned stock of each product, and what open receipts and deliveries will still change (base unit) */
  async quantitiesOf(companyId: string, ids: string[], grouped: boolean): Promise<Array<{ id: string; onHand: Prisma.Decimal; open: Prisma.Decimal }>> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.$queryRaw<Array<{ id: string; onHand: Prisma.Decimal | null; open: Prisma.Decimal | null }>>`
      WITH asked AS (
        SELECT id, "templateId" FROM mod_products WHERE "companyId" = ${companyId} AND id IN (${Prisma.join(ids)})
      ), members AS (
        SELECT a.id, p.id AS pid, u."conversionFactor" AS factor
        FROM asked a
        JOIN mod_products p ON p.id = a.id OR (${grouped} AND p."templateId" = a."templateId" AND p."companyId" = ${companyId})
        JOIN mod_uoms u ON u.id = p."baseUomId"
      )
      SELECT m.id,
        SUM((SELECT SUM((CASE WHEN d.type IN ('INTERNAL','TRANSIT') THEN 1 ELSE 0 END - CASE WHEN s.type IN ('INTERNAL','TRANSIT') THEN 1 ELSE 0 END) * mv."baseQuantity")
          FROM mod_inventory_movements mv
          JOIN mod_inventory_locations s ON s.id = mv."sourceLocationId"
          JOIN mod_inventory_locations d ON d.id = mv."destinationLocationId"
          WHERE mv."companyId" = ${companyId} AND mv."productId" = m.pid AND mv."ownerId" IS NULL)) AS "onHand",
        SUM((SELECT SUM(CASE WHEN op.type = 'RECEIPT' THEN 1 ELSE -1 END * ol."plannedQuantity" * ul."conversionFactor" / m.factor)
          FROM mod_inventory_operation_lines ol
          JOIN mod_inventory_operations op ON op.id = ol."operationId"
          JOIN mod_uoms ul ON ul.id = ol."uomId"
          WHERE op."companyId" = ${companyId} AND ol."productId" = m.pid AND op.status IN ('DRAFT','READY') AND op.type IN ('RECEIPT','DELIVERY') AND op."ownerId" IS NULL)) AS open
      FROM members m GROUP BY m.id`;
    return rows.map((r) => ({ id: r.id, onHand: new Prisma.Decimal(r.onHand ?? 0), open: new Prisma.Decimal(r.open ?? 0) }));
  }

  async stockReport(companyId: string, groupBy: StockReportGroupBy, f: StockReportFilters): Promise<{ rows: StockReportRow[]; total: number }> {
    const locationFilter = Prisma.sql`
      ${f.warehouseId ? Prisma.sql`AND l."warehouseId" = ${f.warehouseId}` : Prisma.empty}
      ${f.locationId ? Prisma.sql`AND l.id = ${f.locationId}` : Prisma.empty}
      ${f.lotId ? Prisma.sql`AND o.lot = ${f.lotId}` : Prisma.empty}
      ${f.packageIds?.length ? Prisma.sql`AND o.pkg IN (${Prisma.join(f.packageIds)})` : Prisma.empty}`;
    const productFilter = Prisma.sql`
      ${f.productId ? Prisma.sql`AND p.id = ${f.productId}` : Prisma.empty}
      ${f.search ? Prisma.sql`AND (p.name ILIKE ${`%${f.search}%`} OR p."internalReference" ILIKE ${`%${f.search}%`}${groupBy === 'detail' ? Prisma.sql` OR t."lotNumber" ILIKE ${`%${f.search}%`} OR k.number ILIKE ${`%${f.search}%`} OR l.code ILIKE ${`%${f.search}%`}` : Prisma.empty})` : Prisma.empty}`;

    const product = Prisma.sql`p.id AS "productId", p.name AS "productName", p."internalReference" AS "productSku", u.symbol AS "baseUomSymbol"`;
    const warehouse = Prisma.sql`w.id AS "warehouseId", w.code AS "warehouseCode", w.name AS "warehouseName"`;
    const location = Prisma.sql`l.id AS "locationId", l.code AS "locationCode"`;
    const noWarehouse = Prisma.sql`NULL::text AS "warehouseId", NULL::text AS "warehouseCode", NULL::text AS "warehouseName"`;
    const noLocation = Prisma.sql`NULL::text AS "locationId", NULL::text AS "locationCode"`;
    const noLot = Prisma.sql`NULL::text AS "lotId", NULL::text AS "lotNumber"`;
    const notConsigned = Prisma.sql`${noLot}, NULL::text AS "packageId", NULL::text AS "packageNumber", NULL::text AS "ownerId", NULL::text AS "ownerName"`;
    const whereItIs = Prisma.sql`k.id AS "packageId", k.number AS "packageNumber", c.id AS "ownerId", c.name AS "ownerName"`;
    const byProduct = Prisma.sql`p.id, p.name, p."internalReference", u.symbol`;
    const byPlace = Prisma.sql`w.id, w.code, w.name, l.id, l.code`;
    const view = {
      product: { select: Prisma.sql`${product}, ${noWarehouse}, ${noLocation}, ${notConsigned}`, group: byProduct, order: Prisma.sql`p.name ASC` },
      // Per warehouse and product: summing different products' base units would be meaningless
      warehouse: {
        select: Prisma.sql`${product}, ${warehouse}, ${noLocation}, ${notConsigned}`,
        group: Prisma.sql`w.id, w.code, w.name, ${byProduct}`,
        order: Prisma.sql`w.code ASC NULLS LAST, p.name ASC`,
      },
      location: { select: Prisma.sql`${product}, ${warehouse}, ${location}, ${notConsigned}`, group: Prisma.sql`${byProduct}, ${byPlace}`, order: Prisma.sql`l.code ASC, p.name ASC` },
      package: {
        select: Prisma.sql`${product}, ${warehouse}, ${location}, ${noLot}, ${whereItIs}`,
        group: Prisma.sql`${byProduct}, ${byPlace}, k.id, k.number, c.id, c.name`,
        order: Prisma.sql`k.number ASC NULLS LAST, p.name ASC, l.code ASC`,
      },
      // One row per thing that can be picked up: a product, of one lot and owner, in one package, at one location (Odoo's quant)
      detail: {
        select: Prisma.sql`${product}, ${warehouse}, ${location}, t.id AS "lotId", t."lotNumber" AS "lotNumber", ${whereItIs}`,
        group: Prisma.sql`${byProduct}, ${byPlace}, t.id, t."lotNumber", k.id, k.number, c.id, c.name`,
        order: Prisma.sql`l.code ASC, p.name ASC, t."lotNumber" ASC NULLS FIRST, k.number ASC NULLS FIRST, c.name ASC NULLS FIRST`,
      },
      owner: {
        select: Prisma.sql`${product}, ${warehouse}, ${location}, ${noLot}, NULL::text AS "packageId", NULL::text AS "packageNumber", c.id AS "ownerId", c.name AS "ownerName"`,
        group: Prisma.sql`${byProduct}, ${byPlace}, c.id, c.name`,
        order: Prisma.sql`c.name ASC NULLS LAST, p.name ASC, l.code ASC`,
      },
    }[groupBy];
    // Goods of others are only listed where the row can say whose they are; everywhere else the figures are the company's own stock.
    // What is still to come or to go is planned per product and location, so it cannot be told per package or owner.
    const byLot = groupBy === 'detail';
    const detailed = groupBy === 'package' || groupBy === 'owner' || byLot;
    const own = detailed ? Prisma.empty : Prisma.sql`AND "ownerId" IS NULL`;
    const packed = groupBy === 'package' ? Prisma.sql`AND o.pkg IS NOT NULL` : Prisma.empty;
    const offset = (f.page - 1) * f.limit;
    const until = f.at ? Prisma.sql`AND "effectiveAt" <= ${utcTimestamp(f.at)}` : Prisma.empty;
    const now = f.at ? Prisma.sql`AND FALSE` : Prisma.empty;
    const keys = (alias: Prisma.Sql) =>
      Prisma.sql`${byLot ? Prisma.sql`${alias}lot` : Prisma.sql`NULL::text AS lot`}, ${detailed ? Prisma.sql`${alias}pkg, ${alias}own` : Prisma.sql`NULL::text AS pkg, NULL::text AS own`}`;
    const grouped = (alias: Prisma.Sql) => Prisma.sql`${byLot ? Prisma.sql`, ${alias}lot` : Prisma.empty} ${detailed ? Prisma.sql`, ${alias}pkg, ${alias}own` : Prisma.empty}`;
    const X = Prisma.raw('x.');

    const rows = await this.prisma.$queryRaw<Array<StockReportRow & { total: bigint }>>`
      WITH bal AS (
        SELECT "productId" AS pid, "destinationLocationId" AS lid, "lotId" AS lot, "resultPackageId" AS pkg, "ownerId" AS own, "baseQuantity" AS q
        FROM mod_inventory_movements WHERE "companyId" = ${companyId} ${own} ${until}
        UNION ALL
        SELECT "productId", "sourceLocationId", "lotId", "packageId", "ownerId", -"baseQuantity"
        FROM mod_inventory_movements WHERE "companyId" = ${companyId} ${own} ${until}
      ), onhand AS (
        SELECT pid, lid, ${keys(Prisma.empty)}, SUM(q) AS q
        FROM bal GROUP BY pid, lid ${grouped(Prisma.empty)}
      ), res AS (
        SELECT x.pid, x.lid, ${keys(X)}, SUM(x.q) AS q FROM (
          SELECT "productId" AS pid, "locationId" AS lid, "lotId" AS lot, "packageId" AS pkg, "ownerId" AS own, "baseQuantity" AS q
          FROM mod_inventory_reservations WHERE "companyId" = ${companyId} AND status = 'ACTIVE' ${own} ${now}
          UNION ALL
          SELECT "productId", "locationId", "lotId", NULL, NULL, "baseQuantity" FROM mod_inventory_stock_holds WHERE "companyId" = ${companyId} ${now}
        ) x GROUP BY x.pid, x.lid ${grouped(X)}
      ), inc AS (
        SELECT ol."productId" AS pid, op."destinationLocationId" AS lid,
          SUM(ol."plannedQuantity" * ul."conversionFactor" / ub."conversionFactor") AS q
        FROM mod_inventory_operation_lines ol
        JOIN mod_inventory_operations op ON op.id = ol."operationId"
        JOIN mod_products p2 ON p2.id = ol."productId"
        JOIN mod_uoms ul ON ul.id = ol."uomId"
        JOIN mod_uoms ub ON ub.id = p2."baseUomId"
        WHERE op."companyId" = ${companyId} AND op.status IN ('DRAFT','READY') AND op.type IN ('RECEIPT','INTERNAL_TRANSFER') AND op."ownerId" IS NULL AND NOT ${detailed} ${now}
        GROUP BY ol."productId", op."destinationLocationId"
      ), outg AS (
        SELECT ol."productId" AS pid, op."sourceLocationId" AS lid,
          SUM(ol."plannedQuantity" * ul."conversionFactor" / ub."conversionFactor") AS q
        FROM mod_inventory_operation_lines ol
        JOIN mod_inventory_operations op ON op.id = ol."operationId"
        JOIN mod_products p2 ON p2.id = ol."productId"
        JOIN mod_uoms ul ON ul.id = ol."uomId"
        JOIN mod_uoms ub ON ub.id = p2."baseUomId"
        WHERE op."companyId" = ${companyId} AND op.status IN ('DRAFT','READY') AND op.type IN ('DELIVERY','INTERNAL_TRANSFER') AND op."ownerId" IS NULL AND NOT ${detailed} ${now}
        GROUP BY ol."productId", op."sourceLocationId"
      )
      SELECT ${view.select},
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
      LEFT JOIN mod_inventory_lots_serials t ON t.id = o.lot
      LEFT JOIN mod_inventory_packages k ON k.id = o.pkg
      LEFT JOIN mod_contacts c ON c.id = o.own
      LEFT JOIN res r ON r.pid = o.pid AND r.lid = o.lid AND r.lot IS NOT DISTINCT FROM o.lot AND r.pkg IS NOT DISTINCT FROM o.pkg AND r.own IS NOT DISTINCT FROM o.own
      LEFT JOIN inc i ON i.pid = o.pid AND i.lid = o.lid
      LEFT JOIN outg og ON og.pid = o.pid AND og.lid = o.lid
      WHERE l."companyId" = ${companyId} ${locationFilter} ${productFilter} ${packed}
      GROUP BY ${view.group}
      HAVING COALESCE(SUM(o.q), 0) <> 0 OR COALESCE(SUM(r.q), 0) <> 0
      ORDER BY ${view.order}
      LIMIT ${f.limit} OFFSET ${offset}`;

    return {
      rows: rows.map((r) => ({
        ...r,
        onHand: new Prisma.Decimal(r.onHand ?? 0),
        reserved: new Prisma.Decimal(r.reserved ?? 0),
        incoming: new Prisma.Decimal(r.incoming ?? 0).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP),
        outgoing: new Prisma.Decimal(r.outgoing ?? 0).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP),
      })),
      total: rows.length > 0 ? Number(rows[0]!.total) : 0,
    };
  }
}
