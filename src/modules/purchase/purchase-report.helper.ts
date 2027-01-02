import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import type {
  PurchasePivotDimension,
  PurchasePivotGroupDto,
  PurchasePivotReportDto,
  PurchaseReportDateField,
  PurchaseReportLineDto,
  PurchaseReportLinesResponseDto,
  PurchaseReportScope,
} from '@nusa-erp/core-manifest';
import { endOfLocalDay, startOfLocalDay } from '../../common/date-range';
import { lineUntaxed } from '../../core/taxes/tax-amounts';

export interface PurchaseReportFilterInput {
  scope?: PurchaseReportScope;
  dateField?: PurchaseReportDateField;
  dateFrom?: string;
  dateTo?: string;
  vendorId?: string;
  buyerId?: string;
  productId?: string;
  categoryId?: string;
  search?: string;
}

interface Bucket {
  key: string;
  label: string;
  order?: string;
}

const NONE = 'none';
const SEP = '|~|';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const STATUS_LABEL: Record<PurchaseOrderStatus, string> = {
  DRAFT: 'Draft RFQ',
  RFQ_SENT: 'RFQ Sent',
  TO_APPROVE: 'To Approve',
  CONFIRMED: 'Purchase Order',
  CANCELLED: 'Cancelled',
};
const STATUS_ORDER: Record<PurchaseOrderStatus, string> = {
  DRAFT: '0',
  RFQ_SENT: '1',
  TO_APPROVE: '2',
  CONFIRMED: '3',
  CANCELLED: '4',
};

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const countryLabel = (code: string | null | undefined): string => {
  const c = code?.trim().toUpperCase();
  if (!c) return 'No country';
  try {
    return regionNames.of(c) || c;
  } catch {
    return c;
  }
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

function statusFilterFor(scope: PurchaseReportScope): Prisma.PurchaseOrderWhereInput['status'] {
  switch (scope) {
    case 'ORDERS': return 'CONFIRMED';
    case 'RFQ': return { in: ['DRAFT', 'RFQ_SENT'] };
    case 'TO_APPROVE': return 'TO_APPROVE';
    case 'CANCELLED': return 'CANCELLED';
    case 'ALL': return undefined;
  }
}

function jakartaDateParts(d: Date) {
  const j = new Date(d.getTime() + 7 * 3_600_000);
  const y = j.getUTCFullYear();
  const m = j.getUTCMonth();
  const day = j.getUTCDate();
  return { y, m, day };
}

function timeBucket(kind: 'day' | 'month' | 'quarter' | 'year', date: Date | null, noneLabel: string): Bucket {
  if (!date) return { key: NONE, label: noneLabel, order: 'zzzz' };
  const { y, m, day } = jakartaDateParts(date);
  if (kind === 'year') return { key: String(y), label: String(y), order: String(y) };
  if (kind === 'quarter') {
    const q = Math.floor(m / 3) + 1;
    return { key: `${y}-Q${q}`, label: `Q${q} ${y}`, order: `${y}-Q${q}` };
  }
  const mm = String(m + 1).padStart(2, '0');
  if (kind === 'month') return { key: `${y}-${mm}`, label: `${MONTHS[m]} ${y}`, order: `${y}-${mm}` };
  const dd = String(day).padStart(2, '0');
  const key = `${y}-${mm}-${dd}`;
  return { key, label: `${day} ${MONTHS[m]} ${y}`, order: key };
}

/** Shared Prisma filter for Odoo 19 purchase.report Pivot, Graph, and List queries. */
export function buildPurchaseReportLineWhere(
  tenantId: string,
  companyId: string,
  filters: PurchaseReportFilterInput,
): Prisma.PurchaseOrderLineWhereInput {
  const scope: PurchaseReportScope = filters.scope ?? 'ORDERS';
  const dateField: PurchaseReportDateField = filters.dateField ?? 'confirmationDate';
  const gte = filters.dateFrom ? startOfLocalDay(filters.dateFrom) : undefined;
  const lte = filters.dateTo ? endOfLocalDay(filters.dateTo) : undefined;
  const dateRange = gte || lte ? { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) } : undefined;
  const search = filters.search?.trim();

    const orderWhere: Prisma.PurchaseOrderWhereInput = {
    tenantId,
    companyId,
    ...(statusFilterFor(scope) ? { status: statusFilterFor(scope) } : {}),
    ...(filters.vendorId ? { vendorId: filters.vendorId } : {}),
    ...(filters.buyerId ? { OR: [{ buyerId: filters.buyerId }, { buyerId: null, createdById: filters.buyerId }] } : {}),
    ...(dateRange
      ? dateField === 'confirmationDate'
        ? { OR: [{ confirmedAt: dateRange }, { confirmedAt: null, status: 'CONFIRMED', orderDate: dateRange }] }
        : { orderDate: dateRange }
      : {}),
  };

  return {
    tenantId,
    companyId,
    purchaseOrder: orderWhere,
    ...(filters.productId ? { productId: filters.productId } : {}),
    ...(filters.categoryId ? { product: { categoryId: filters.categoryId } } : {}),
    ...(search
      ? {
          OR: [
            { productNameSnapshot: { contains: search, mode: 'insensitive' } },
            { productSkuSnapshot: { contains: search, mode: 'insensitive' } },
            { purchaseOrder: { documentNumber: { contains: search, mode: 'insensitive' } } },
            { purchaseOrder: { vendorNameSnapshot: { contains: search, mode: 'insensitive' } } },
            { purchaseOrder: { vendorReference: { contains: search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
}

export const PURCHASE_REPORT_LINE_INCLUDE = {
  purchaseOrder: {
    select: {
      id: true,
      documentNumber: true,
      status: true,
      orderDate: true,
      confirmedAt: true,
      expectedArrivalDate: true,
      vendorId: true,
      vendorNameSnapshot: true,
      companyId: true,
      company: { select: { id: true, name: true } },
      buyerId: true,
      buyer: { select: { id: true, fullName: true } },
      createdById: true,
      createdBy: { select: { id: true, fullName: true } },
      vendor: {
        select: {
          addresses: {
            select: { countryCode: true, isPrimary: true },
            orderBy: [{ isPrimary: 'desc' as const }, { createdAt: 'asc' as const }],
            take: 1,
          },
        },
      },
    },
  },
  product: {
    select: {
      id: true,
      weight: true,
      volume: true,
      purchasePolicy: true,
      categoryId: true,
      category: { select: { id: true, name: true } },
    },
  },
  uom: { select: { id: true, name: true } },
} satisfies Prisma.PurchaseOrderLineInclude;

export type LoadedPurchaseReportLine = Prisma.PurchaseOrderLineGetPayload<{
  include: typeof PURCHASE_REPORT_LINE_INCLUDE;
}>;

function lineMetrics(
  line: LoadedPurchaseReportLine,
  receivedMap: Map<string, Prisma.Decimal>,
  billedMap: Map<string, Prisma.Decimal>,
) {
  const po = line.purchaseOrder;
  const qtyOrdered = Number(line.quantity) || 0;
  const qtyReceived = Number(receivedMap.get(line.id) ?? 0);
  const qtyBilled = Number(billedMap.get(line.id) ?? 0);
  const policy = line.product?.purchasePolicy ?? 'ORDERED';
  const qtyToBeBilled =
    po.status === 'CONFIRMED'
      ? Math.max(0, (policy === 'RECEIVED' ? qtyReceived : qtyOrdered) - qtyBilled)
      : 0;
  const untaxed = Number(lineUntaxed(line)) || 0;
  const total = untaxed + (Number(line.taxAmount) || 0) - (Number(line.withholdingTaxAmount) || 0);
  const weight = (Number(line.product?.weight) || 0) * qtyOrdered;
  const volume = (Number(line.product?.volume) || 0) * qtyOrdered;
  const confirmDays = po.confirmedAt
    ? (po.confirmedAt.getTime() - po.orderDate.getTime()) / 86_400_000
    : null;
  const receiveDays = po.expectedArrivalDate
    ? (po.expectedArrivalDate.getTime() - po.orderDate.getTime()) / 86_400_000
    : (line.leadTimeDays ?? null);

  return {
    qtyOrdered,
    qtyReceived,
    qtyBilled,
    qtyToBeBilled,
    untaxed,
    total,
    weight,
    volume,
    confirmDays,
    receiveDays,
  };
}

function bucketOf(dim: PurchasePivotDimension, line: LoadedPurchaseReportLine): Bucket {
  const po = line.purchaseOrder;
  const confirmDate = po.confirmedAt ?? (po.status === 'CONFIRMED' ? po.orderDate : null);
  switch (dim) {
    case 'confirmationDay': return timeBucket('day', confirmDate, 'Not confirmed');
    case 'confirmationMonth': return timeBucket('month', confirmDate, 'Not confirmed');
    case 'confirmationQuarter': return timeBucket('quarter', confirmDate, 'Not confirmed');
    case 'confirmationYear': return timeBucket('year', confirmDate, 'Not confirmed');
    case 'orderDay': return timeBucket('day', po.orderDate, 'No date');
    case 'orderMonth': return timeBucket('month', po.orderDate, 'No date');
    case 'orderQuarter': return timeBucket('quarter', po.orderDate, 'No date');
    case 'orderYear': return timeBucket('year', po.orderDate, 'No date');
    case 'vendor':
      return { key: po.vendorId, label: po.vendorNameSnapshot || 'Unknown vendor' };
    case 'vendorCountry': {
      const code = po.vendor?.addresses?.[0]?.countryCode?.trim().toUpperCase();
      return code ? { key: code, label: countryLabel(code) } : { key: NONE, label: 'No country' };
    }
    case 'buyer': {
      const buyerKey = po.buyerId ?? po.createdById;
      const buyerLabel = po.buyer?.fullName ?? po.createdBy?.fullName;
      return buyerKey
        ? { key: buyerKey, label: buyerLabel || 'Unknown buyer' }
        : { key: NONE, label: 'Unassigned' };
    }
    case 'product':
      return line.productId
        ? { key: line.productId, label: line.productNameSnapshot || 'Unknown product' }
        : { key: `txt:${line.productNameSnapshot}`, label: line.productNameSnapshot || 'Custom item' };
    case 'productCategory':
      return line.product?.categoryId
        ? { key: line.product.categoryId, label: line.product.category?.name || 'Unknown category' }
        : { key: NONE, label: 'Uncategorized' };
    case 'status':
      return { key: po.status, label: STATUS_LABEL[po.status] ?? po.status, order: STATUS_ORDER[po.status] };
    case 'company':
      return { key: po.companyId, label: po.company?.name || po.companyId };
    case 'order':
      return { key: po.id, label: po.documentNumber };
  }
}

export function buildPurchasePivotReport(
  lines: LoadedPurchaseReportLine[],
  receivedMap: Map<string, Prisma.Decimal>,
  billedMap: Map<string, Prisma.Decimal>,
  opts: {
    rowBy: PurchasePivotDimension;
    colBy: PurchasePivotDimension | null;
    scope: PurchaseReportScope;
    dateField: PurchaseReportDateField;
  },
): PurchasePivotReportDto {
  const rowBuckets = new Map<string, Bucket>();
  const colBuckets = new Map<string, Bucket>();
  const rowTotals = new Map<string, number>();
  const colTotals = new Map<string, number>();

  interface Acc {
    orders: Set<string>;
    orderConfirmDays: Map<string, number>;
    receiveDaysSum: number;
    receiveDaysCount: number;
    lineCount: number;
    untaxed: number;
    total: number;
    qtyOrdered: number;
    qtyReceived: number;
    qtyBilled: number;
    qtyToBeBilled: number;
    weight: number;
    volume: number;
  }
  const makeAcc = (): Acc => ({
    orders: new Set(),
    orderConfirmDays: new Map(),
    receiveDaysSum: 0,
    receiveDaysCount: 0,
    lineCount: 0,
    untaxed: 0,
    total: 0,
    qtyOrdered: 0,
    qtyReceived: 0,
    qtyBilled: 0,
    qtyToBeBilled: 0,
    weight: 0,
    volume: 0,
  });

  const cells = new Map<string, Acc>();
  const globalAcc = makeAcc();

  for (const line of lines) {
    const m = lineMetrics(line, receivedMap, billedMap);
    const poId = line.purchaseOrder.id;

    globalAcc.orders.add(poId);
    if (m.confirmDays !== null) globalAcc.orderConfirmDays.set(poId, m.confirmDays);
    if (m.receiveDays !== null) {
      globalAcc.receiveDaysSum += m.receiveDays;
      globalAcc.receiveDaysCount += 1;
    }
    globalAcc.lineCount += 1;
    globalAcc.untaxed += m.untaxed;
    globalAcc.total += m.total;
    globalAcc.qtyOrdered += m.qtyOrdered;
    globalAcc.qtyReceived += m.qtyReceived;
    globalAcc.qtyBilled += m.qtyBilled;
    globalAcc.qtyToBeBilled += m.qtyToBeBilled;

    const rb = bucketOf(opts.rowBy, line);
    const cb = opts.colBy ? bucketOf(opts.colBy, line) : null;
    rowBuckets.set(rb.key, rb);
    rowTotals.set(rb.key, (rowTotals.get(rb.key) ?? 0) + m.untaxed);
    if (cb) {
      colBuckets.set(cb.key, cb);
      colTotals.set(cb.key, (colTotals.get(cb.key) ?? 0) + m.untaxed);
    }

    const k = `${rb.key}${SEP}${cb?.key ?? ''}`;
    let acc = cells.get(k);
    if (!acc) {
      acc = makeAcc();
      cells.set(k, acc);
    }
    acc.orders.add(poId);
    if (m.confirmDays !== null) acc.orderConfirmDays.set(poId, m.confirmDays);
    if (m.receiveDays !== null) {
      acc.receiveDaysSum += m.receiveDays;
      acc.receiveDaysCount += 1;
    }
    acc.lineCount += 1;
    acc.untaxed += m.untaxed;
    acc.total += m.total;
    acc.qtyOrdered += m.qtyOrdered;
    acc.qtyReceived += m.qtyReceived;
    acc.qtyBilled += m.qtyBilled;
    acc.qtyToBeBilled += m.qtyToBeBilled;
    acc.weight += m.weight;
    acc.volume += m.volume;
  }

  const orderAxis = (map: Map<string, Bucket>, sums: Map<string, number>) =>
    Array.from(map.values())
      .sort((a, b) => {
        if (a.key === NONE && b.key !== NONE) return 1;
        if (b.key === NONE && a.key !== NONE) return -1;
        if (a.order !== undefined && b.order !== undefined && a.order !== b.order) {
          return a.order < b.order ? -1 : 1;
        }
        const diff = (sums.get(b.key) ?? 0) - (sums.get(a.key) ?? 0);
        if (diff !== 0) return diff;
        return a.label.localeCompare(b.label);
      })
      .map((b) => b.key);

  const rowOrder = orderAxis(rowBuckets, rowTotals);
  const colOrder: Array<string | null> = opts.colBy ? orderAxis(colBuckets, colTotals) : [null];

  const groups: PurchasePivotGroupDto[] = [];
  for (const rk of rowOrder) {
    for (const ck of colOrder) {
      const acc = cells.get(`${rk}${SEP}${ck ?? ''}`);
      if (!acc) continue;
      const orderCount = acc.orders.size;
      const confirmVals = Array.from(acc.orderConfirmDays.values());
      const daysToConfirm = confirmVals.length
        ? round2(confirmVals.reduce((s, v) => s + v, 0) / confirmVals.length)
        : 0;
      const daysToReceive = acc.receiveDaysCount
        ? round2(acc.receiveDaysSum / acc.receiveDaysCount)
        : 0;
      groups.push({
        rowKey: rk,
        rowLabel: rowBuckets.get(rk)!.label,
        colKey: ck,
        colLabel: ck ? colBuckets.get(ck)!.label : null,
        orderCount,
        lineCount: acc.lineCount,
        untaxedTotal: round2(acc.untaxed),
        priceTotal: round2(acc.total),
        qtyOrdered: round4(acc.qtyOrdered),
        qtyReceived: round4(acc.qtyReceived),
        qtyBilled: round4(acc.qtyBilled),
        qtyToBeBilled: round4(acc.qtyToBeBilled),
        averageCost: acc.qtyOrdered > 0 ? round2(acc.untaxed / acc.qtyOrdered) : 0,
        avgOrderValue: orderCount > 0 ? round2(acc.untaxed / orderCount) : 0,
        daysToConfirm,
        daysToReceive,
        grossWeight: round4(acc.weight),
        volume: round4(acc.volume),
      });
    }
  }

  const globalOrders = globalAcc.orders.size;
  const globalConfirmVals = Array.from(globalAcc.orderConfirmDays.values());
  return {
    rowBy: opts.rowBy,
    colBy: opts.colBy,
    scope: opts.scope,
    dateField: opts.dateField,
    totals: {
      orderCount: globalOrders,
      lineCount: globalAcc.lineCount,
      untaxedTotal: round2(globalAcc.untaxed),
      priceTotal: round2(globalAcc.total),
      avgOrderValue: globalOrders > 0 ? round2(globalAcc.untaxed / globalOrders) : 0,
      qtyOrdered: round4(globalAcc.qtyOrdered),
      qtyReceived: round4(globalAcc.qtyReceived),
      qtyBilled: round4(globalAcc.qtyBilled),
      qtyToBeBilled: round4(globalAcc.qtyToBeBilled),
      avgDaysToConfirm: globalConfirmVals.length
        ? round2(globalConfirmVals.reduce((s, v) => s + v, 0) / globalConfirmVals.length)
        : 0,
      avgDaysToReceive: globalAcc.receiveDaysCount
        ? round2(globalAcc.receiveDaysSum / globalAcc.receiveDaysCount)
        : 0,
    },
    groups,
  };
}

export function mapPurchaseReportLines(
  lines: LoadedPurchaseReportLine[],
  receivedMap: Map<string, Prisma.Decimal>,
  billedMap: Map<string, Prisma.Decimal>,
  page: number,
  limit: number,
  total: number,
): PurchaseReportLinesResponseDto {
  const items: PurchaseReportLineDto[] = lines.map((line) => {
    const m = lineMetrics(line, receivedMap, billedMap);
    const po = line.purchaseOrder;
    return {
      id: line.id,
      orderId: po.id,
      documentNumber: po.documentNumber,
      orderDate: po.orderDate.toISOString(),
      confirmedAt: po.confirmedAt?.toISOString() ?? null,
      vendorId: po.vendorId,
      vendorName: po.vendorNameSnapshot,
      productId: line.productId,
      productName: line.productNameSnapshot,
      productSku: line.productSkuSnapshot,
      categoryName: line.product?.category?.name ?? null,
      buyerName: po.buyer?.fullName ?? po.createdBy?.fullName ?? null,
      uomName: line.uom?.name ?? line.uomNameSnapshot,
      qtyOrdered: round4(m.qtyOrdered),
      qtyReceived: round4(m.qtyReceived),
      qtyBilled: round4(m.qtyBilled),
      qtyToBeBilled: round4(m.qtyToBeBilled),
      untaxedTotal: round2(m.untaxed),
      priceTotal: round2(m.total),
      status: po.status,
    };
  });
  return {
    items,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}
