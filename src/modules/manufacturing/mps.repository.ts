import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { MpsDocumentDto, MpsDocumentKind, MpsFlow, MpsPeriodDto } from '@nusa-erp/core-manifest';
import { addDays, localDayStart } from '../../common/module-support';
import { isCountedRfq } from '../../common/sql/rfq-alternatives';
import { utcTimestamp } from '../../common/sql/utc-timestamp';
import { PrismaService } from '../../core/prisma/prisma.service';
import { SUBCONTRACT_LOCATION_PREFIX } from '../inventory/warehouses.service';

export interface MpsFlowRow {
  productId: string;
  warehouseId: string;
  flow: MpsFlow;
  done: boolean;
  day: string;
  quantity: number;
}

const scheduleInclude = {
  product: { select: { name: true, internalReference: true, baseUom: { select: { symbol: true, conversionFactor: true, roundingPrecision: true } } } },
  warehouse: { select: { code: true, name: true, stockLocationId: true, resupplyFromIds: true } },
  vendor: { select: { name: true } },
  forecasts: { orderBy: { date: 'asc' } },
} satisfies Prisma.MpsScheduleInclude;
export type MpsScheduleRow = Prisma.MpsScheduleGetPayload<{ include: typeof scheduleInclude }>;

const bomInclude = {
  uom: { select: { conversionFactor: true } },
  product: { select: { baseUom: { select: { conversionFactor: true } } } },
  lines: { include: { uom: { select: { conversionFactor: true } }, component: { select: { productType: true, baseUom: { select: { conversionFactor: true } } } } } },
  subcontractors: { select: { partnerId: true } },
} satisfies Prisma.MrpBomInclude;
export type MpsBomRow = Prisma.MrpBomGetPayload<{ include: typeof bomInclude }>;

/** An instant as its calendar day in the business time zone (columns hold UTC) */
const dayOf = (column: Prisma.Sql) => Prisma.sql`(${column} + interval '7 hours')::date`;

@Injectable()
export class MpsRepository {
  constructor(private readonly prisma: PrismaService) {}

  schedules(tenantId: string, companyId: string): Promise<MpsScheduleRow[]> {
    return this.prisma.mpsSchedule.findMany({ where: { tenantId, companyId }, include: scheduleInclude });
  }

  /** Active recipes of these products and of everything they are made of, the newest first */
  async recipes(tenantId: string, companyId: string, productIds: string[]): Promise<Map<string, MpsBomRow[]>> {
    const found = new Map<string, MpsBomRow[]>();
    const seen = new Set(productIds);
    for (let level = productIds; level.length; ) {
      const boms = await this.prisma.mrpBom.findMany({ where: { tenantId, companyId, isActive: true, productId: { in: level } }, include: bomInclude, orderBy: { createdAt: 'desc' } });
      for (const b of boms) found.set(b.productId, [...(found.get(b.productId) ?? []), b]);
      level = Array.from(new Set(boms.flatMap((b) => b.lines.map((l) => l.componentId)))).filter((id) => !seen.has(id));
      level.forEach((id) => seen.add(id));
    }
    return found;
  }

  async onHand(companyId: string, productIds: string[]): Promise<Map<string, number>> {
    const rows = await this.prisma.$queryRaw<Array<{ productId: string; warehouseId: string; qty: Prisma.Decimal }>>`
      SELECT t."productId", l."warehouseId", SUM(t.q) AS qty FROM (
        SELECT "productId", "destinationLocationId" AS loc, "baseQuantity" AS q FROM mod_inventory_movements WHERE "companyId" = ${companyId} AND "productId" IN (${Prisma.join(productIds)}) AND "ownerId" IS NULL
        UNION ALL
        SELECT "productId", "sourceLocationId", -"baseQuantity" FROM mod_inventory_movements WHERE "companyId" = ${companyId} AND "productId" IN (${Prisma.join(productIds)}) AND "ownerId" IS NULL
      ) t JOIN mod_inventory_locations l ON l.id = t.loc AND l.type = 'INTERNAL' AND l."warehouseId" IS NOT NULL
      GROUP BY t."productId", l."warehouseId"`;
    return new Map(rows.map((r) => [`${r.productId}|${r.warehouseId}`, Number(r.qty)]));
  }

  /** Where a request for quotation without a warehouse is received: the main warehouse, as Inventory does */
  private async defaultReceivingWarehouse(companyId: string): Promise<string | null> {
    const main = await this.prisma.warehouse.findFirst({
      where: { companyId, isActive: true, stockLocationId: { not: null }, stockLocation: { isActive: true } },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    return main?.id ?? null;
  }

  /**
   * What leaves and enters a warehouse. Moves inside one warehouse (put-away, pick, pack) are neither, and neither are counts and
   * scrap: they correct the stock, they are not demand. What goes into production or to a subcontractor is indirect demand.
   */
  private flow(src: Prisma.Sql, dst: Prisma.Sql): { out: Prisma.Sql; in: Prisma.Sql; outFlow: Prisma.Sql } {
    const crosses = Prisma.sql`(${src}.type <> 'INTERNAL' OR ${dst}.type <> 'INTERNAL' OR ${src}."warehouseId" IS DISTINCT FROM ${dst}."warehouseId")`;
    return {
      out: Prisma.sql`${src}.type = 'INTERNAL' AND ${src}."warehouseId" IS NOT NULL AND ${dst}.type <> 'INVENTORY_ADJUSTMENT' AND ${crosses}`,
      in: Prisma.sql`${dst}.type = 'INTERNAL' AND ${dst}."warehouseId" IS NOT NULL AND ${src}.type <> 'INVENTORY_ADJUSTMENT' AND ${crosses}`,
      outFlow: Prisma.sql`CASE WHEN ${dst}.type = 'PRODUCTION' OR ${dst}.code LIKE ${`${SUBCONTRACT_LOCATION_PREFIX}%`} THEN 'INDIRECT' ELSE 'DEMAND' END`,
    };
  }

  private doneFlows(companyId: string, products: string[], from: string, to: string): Prisma.Sql {
    const s = Prisma.raw('s');
    const d = Prisma.raw('d');
    const f = this.flow(s, d);
    const base = Prisma.sql`FROM mod_inventory_movements m
      JOIN mod_inventory_locations s ON s.id = m."sourceLocationId" JOIN mod_inventory_locations d ON d.id = m."destinationLocationId"
      WHERE m."companyId" = ${companyId} AND m."productId" IN (${Prisma.join(products)}) AND m."ownerId" IS NULL
        AND m."effectiveAt" >= ${utcTimestamp(localDayStart(from))} AND m."effectiveAt" < ${utcTimestamp(localDayStart(addDays(to, 1)))}`;
    const cols = Prisma.sql`true AS done, ${dayOf(Prisma.sql`m."effectiveAt"`)} AS day, m."baseQuantity" AS qty, 'TRANSFER' AS kind, m."operationId" AS doc`;
    return Prisma.sql`
      SELECT m."productId", s."warehouseId", ${f.outFlow} AS flow, ${cols} ${base} AND ${f.out}
      UNION ALL
      SELECT m."productId", d."warehouseId", 'REPLENISHMENT', ${cols} ${base} AND ${f.in}`;
  }

  private openFlows(companyId: string, products: string[], to: string, receivingWarehouseId: string | null): Prisma.Sql {
    const before = utcTimestamp(localDayStart(addDays(to, 1)));
    const ids = Prisma.join(products);
    const f = this.flow(Prisma.raw('s'), Prisma.raw('d'));
    const inBase = (qty: Prisma.Sql) => Prisma.sql`${qty} * u."conversionFactor" / bu."conversionFactor"`;
    const units = (line: Prisma.Sql) => Prisma.sql`JOIN mod_uoms u ON u.id = ${line}."uomId" JOIN mod_products p ON p.id = ${line}."productId" JOIN mod_uoms bu ON bu.id = p."baseUomId"`;
    const l = Prisma.raw('l');
    const o = Prisma.raw('o');
    const transfers = Prisma.sql`FROM mod_inventory_operation_lines l JOIN mod_inventory_operations o ON o.id = l."operationId" ${units(l)}
      JOIN mod_inventory_locations s ON s.id = o."sourceLocationId" JOIN mod_inventory_locations d ON d.id = o."destinationLocationId"
      WHERE o."companyId" = ${companyId} AND o."ownerId" IS NULL AND o.status IN ('DRAFT', 'READY') AND o.type IN ('RECEIPT', 'DELIVERY', 'INTERNAL_TRANSFER')
        AND l."productId" IN (${ids}) AND o."scheduledDate" < ${before}`;
    const transferCols = Prisma.sql`false AS done, ${dayOf(Prisma.sql`o."scheduledDate"`)} AS day, ${inBase(Prisma.sql`l."plannedQuantity"`)} AS qty, 'TRANSFER' AS kind, o.id AS doc`;
    const arrival = Prisma.sql`COALESCE(o."expectedArrivalDate", o."orderDate")`;
    const open = Prisma.sql`o."companyId" = ${companyId} AND o.status IN ('DRAFT', 'CONFIRMED', 'IN_PROGRESS') AND o."scheduledDate" < ${before}`;
    return Prisma.sql`
      SELECT l."productId", s."warehouseId", ${f.outFlow} AS flow, ${transferCols} ${transfers} AND ${f.out}
      UNION ALL
      SELECT l."productId", d."warehouseId", 'REPLENISHMENT', ${transferCols} ${transfers} AND ${f.in}
      UNION ALL
      -- Not confirmed yet: a confirmed order has its receipt among the transfers above
      SELECT l."productId", COALESCE(o."warehouseId", ${receivingWarehouseId}), 'REPLENISHMENT', false, ${dayOf(arrival)}, ${inBase(Prisma.sql`l.quantity`)}, 'PURCHASE_ORDER', o.id
      FROM mod_purchase_order_lines l JOIN mod_purchase_orders o ON o.id = l."purchaseOrderId" ${units(l)}
      WHERE o."companyId" = ${companyId} AND o.status IN ('DRAFT', 'RFQ_SENT', 'TO_APPROVE') AND o."dropshipContactId" IS NULL AND l."productId" IN (${ids}) AND ${arrival} < ${before} AND ${isCountedRfq}
      UNION ALL
      SELECT o."productId", d."warehouseId", 'REPLENISHMENT', false, ${dayOf(Prisma.sql`o."scheduledDate"`)}, ${inBase(Prisma.sql`GREATEST(o.quantity - o."producedQuantity", 0)`)}, 'MANUFACTURING_ORDER', o.id
      FROM mod_mrp_productions o ${units(o)} JOIN mod_inventory_locations d ON d.id = o."finishedLocationId"
      WHERE ${open} AND o."productId" IN (${ids})
      UNION ALL
      SELECT l."productId", s."warehouseId", 'INDIRECT', false, ${dayOf(Prisma.sql`o."scheduledDate"`)}, ${inBase(Prisma.sql`GREATEST(l."plannedQuantity" - l."consumedQuantity", 0)`)}, 'MANUFACTURING_ORDER', o.id
      FROM mod_mrp_production_components l JOIN mod_mrp_productions o ON o.id = l."productionId" ${units(l)} JOIN mod_inventory_locations s ON s.id = o."componentLocationId"
      WHERE ${open} AND l."productId" IN (${ids})`;
  }

  /** Posted quantities of a window per product, warehouse and day; `open` adds the documents still to be done up to its last day */
  async flows(companyId: string, products: string[], window: MpsPeriodDto, open: boolean): Promise<MpsFlowRow[]> {
    const source = open
      ? Prisma.sql`${this.doneFlows(companyId, products, window.start, window.end)} UNION ALL ${this.openFlows(companyId, products, window.end, await this.defaultReceivingWarehouse(companyId))}`
      : this.doneFlows(companyId, products, window.start, window.end);
    const rows = await this.prisma.$queryRaw<Array<Omit<MpsFlowRow, 'quantity'> & { quantity: Prisma.Decimal }>>`
      SELECT "productId", "warehouseId", flow, done, to_char(day, 'YYYY-MM-DD') AS day, SUM(qty) AS quantity
      FROM (${source}) t WHERE "warehouseId" IS NOT NULL GROUP BY 1, 2, 3, 4, 5`;
    return rows.map((r) => ({ ...r, quantity: Number(r.quantity) }));
  }

  /** The documents behind one number of the plan. What is late is part of the current period, like in the plan. */
  async documents(companyId: string, productId: string, warehouseId: string, flow: MpsFlow, period: MpsPeriodDto, isCurrent: boolean): Promise<MpsDocumentDto[]> {
    const source = Prisma.sql`${this.doneFlows(companyId, [productId], period.start, period.end)} UNION ALL ${this.openFlows(companyId, [productId], period.end, await this.defaultReceivingWarehouse(companyId))}`;
    const rows = await this.prisma.$queryRaw<Array<{ kind: MpsDocumentKind; id: string; number: string; status: string; date: string; quantity: Prisma.Decimal; isDone: boolean }>>`
      SELECT t.kind, t.doc AS id, COALESCE(o."documentNumber", p."documentNumber", m.number) AS number, COALESCE(o.status::text, p.status::text, m.status::text) AS status,
        to_char(MIN(t.day), 'YYYY-MM-DD') AS date, SUM(t.qty) AS quantity, t.done AS "isDone"
      FROM (${source}) t
      LEFT JOIN mod_inventory_operations o ON t.kind = 'TRANSFER' AND o.id = t.doc
      LEFT JOIN mod_purchase_orders p ON t.kind = 'PURCHASE_ORDER' AND p.id = t.doc
      LEFT JOIN mod_mrp_productions m ON t.kind = 'MANUFACTURING_ORDER' AND m.id = t.doc
      WHERE t."warehouseId" = ${warehouseId} AND t.flow = ${flow} AND t.qty > 0 AND (${isCurrent} OR t.day >= ${period.start}::date)
      GROUP BY 1, 2, 3, 4, 7 ORDER BY 5, 3 LIMIT 200`;
    return rows.map((r) => ({ ...r, quantity: Number(r.quantity) }));
  }
}
