import { Injectable } from '@nestjs/common';
import { readDistribution } from '../../core/analytics/analytic-distribution';
import { lineUntaxed, taxedDocumentDto, taxedLineDto } from '../../core/taxes/tax-amounts';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { OrderFulfilmentService } from '../../core/events/order-fulfilment.service';
import { endOfLocalDay, startOfLocalDay } from '../../common/date-range';
import { Prisma, PurchaseOrderInvoiceStatus, PurchaseOrderReceiptStatus, PurchaseOrderStatus } from '@prisma/client';
import { resolveOrderBy } from '../../common/sorting';
import { nextCompanySequence } from '../../common/sql/company-sequence';
import { utcTimestamp } from '../../common/sql/utc-timestamp';
import { PURCHASE_SORT } from './purchase-sort';
import type {
  PurchaseOrderDetailDto,
  PurchaseOrderListItemDto,
  VendorProductPriceDto,
  PurchaseOverviewKpiDto,
  PriceComparisonGroupDto,
  PriceComparisonItemDto,
  PurchaseSettingsDto,
  PurchaseAnalysisDto,
  PurchaseAnalysisRowDto,
  PurchaseAnalysisGroupBy,
  PurchasePivotDimension,
  PurchasePivotReportDto,
  PurchaseReportDateField,
  PurchaseReportLinesResponseDto,
  PurchaseReportScope,
} from '@nusa-erp/core-manifest';
import {
  buildPurchasePivotReport,
  buildPurchaseReportLineWhere,
  mapPurchaseReportLines,
  PURCHASE_REPORT_LINE_INCLUDE,
  type PurchaseReportFilterInput,
} from './purchase-report.helper';

@Injectable()
export class PurchaseRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fulfilment: OrderFulfilmentService,
  ) { }

  /**
   * Concurrency-safe atomic sequence generator using CompanyDocumentSequence
   * e.g., "PO/2026/000001"
   */
  async generateDocumentNumber(
    tenantId: string,
    companyId: string,
    year: number,
    tx?: Prisma.TransactionClient,
  ): Promise<string> {
    const client = tx || this.prisma;
    const lastNumber = await nextCompanySequence(client, tenantId, companyId, 'PURCHASE_ORDER', year);

    return `PO/${year}/${String(lastNumber).padStart(6, '0')}`;
  }

  async findById(
    tenantId: string,
    companyId: string,
    id: string,
  ): Promise<PurchaseOrderDetailDto | null> {
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id, tenantId, companyId },
      include: {
        lines: {
          orderBy: { sequence: 'asc' },
          include: {
            product: {
              select: {
                productType: true,
                purchasePolicy: true,
                baseUom: { select: { conversionFactor: true } },
              },
            },
            uom: { select: { conversionFactor: true } },
          },
        },
        warehouse: { select: { id: true, name: true } },
        paymentTerm: { select: { id: true, name: true } },
        fiscalPosition: { select: { id: true, name: true } },
        agreement: { select: { id: true, documentNumber: true } },
        salesOrder: { select: { documentNumber: true } },
        dropshipContact: { select: { name: true } },
        buyer: { select: { fullName: true } },
        createdBy: {
          select: { fullName: true },
        },
      },
    });

    if (!order) return null;

    // What was received and billed comes from the modules that own those documents, through the core registry
    const { received: receivedMap, billed: billedMap } = await this.fulfilment.purchaseQuantities(this.prisma, {
      tenantId,
      lineIds: order.lines.map((l) => l.id),
    });

    return {
      id: order.id,
      companyId: order.companyId,
      documentNumber: order.documentNumber,
      vendorId: order.vendorId,
      vendorReference: order.vendorReference,
      status: order.status as any,
      priority: order.priority,
      isLocked: order.isLocked,
      acknowledged: order.acknowledged,
      acknowledgedAt: order.acknowledgedAt?.toISOString() || null,
      invoiceStatus: order.invoiceStatus,
      receiptStatus: order.receiptStatus,
      orderDate: order.orderDate.toISOString(),
      expectedArrivalDate: order.expectedArrivalDate?.toISOString() || null,
      receiptReminderEmail: order.receiptReminderEmail,
      reminderDateBeforeReceipt: order.reminderDateBeforeReceipt,
      warehouseId: order.warehouseId ?? null,
      warehouseName: order.warehouse?.name ?? null,
      paymentTermId: order.paymentTermId ?? null,
      paymentTermName: order.paymentTerm?.name ?? null,
      fiscalPositionId: order.fiscalPositionId ?? null,
      fiscalPositionName: order.fiscalPosition?.name ?? null,
      buyerId: order.buyerId ?? order.createdById ?? null,
      buyerName: order.buyer?.fullName ?? order.createdBy?.fullName ?? null,
      origin: order.origin ?? null,
      incotermCode: order.incotermCode ?? null,
      incotermLocation: order.incotermLocation ?? null,
      salesOrderId: order.salesOrderId,
      salesOrderNumber: order.salesOrder?.documentNumber ?? null,
      dropshipContactId: order.dropshipContactId,
      dropshipContactName: order.dropshipContact?.name ?? null,
      agreementId: order.agreementId ?? null,
      agreementNumber: order.agreement?.documentNumber ?? null,
      confirmedAt: order.confirmedAt?.toISOString() || null,
      cancelledAt: order.cancelledAt?.toISOString() || null,
      cancelReason: order.cancelReason,
      approvalRequestedAt: order.approvalRequestedAt?.toISOString() || null,
      approvedAt: order.approvedAt?.toISOString() || null,
      approvedById: order.approvedById,
      currencyCode: order.currencyCode,
      vendorNameSnapshot: order.vendorNameSnapshot,
      vendorAddressSnapshot: order.vendorAddressSnapshot,
      vendorPhoneSnapshot: order.vendorPhoneSnapshot,
      vendorEmailSnapshot: order.vendorEmailSnapshot,
      subtotal: order.subtotal.toString(),
      discountTotal: order.discountTotal.toString(),
      totalAmount: order.totalAmount.toString(),
      ...taxedDocumentDto(order),
      notes: order.notes,
      termsAndConditions: order.termsAndConditions,
      alternativeGroupId: order.alternativeGroupId,
      version: order.version,
      createdById: order.createdById,
      creatorName: order.createdBy?.fullName || null,
      updatedById: order.updatedById,
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
      lines: order.lines.map((l) => ({
        id: l.id,
        purchaseOrderId: l.purchaseOrderId,
        sequence: l.sequence,
        productId: l.productId,
        productNameSnapshot: l.productNameSnapshot,
        productSkuSnapshot: l.productSkuSnapshot,
        description: l.description,
        quantity: l.quantity.toString(),
        uomId: l.uomId,
        uomNameSnapshot: l.uomNameSnapshot,
        unitPrice: l.unitPrice.toString(),
        discountPercent: l.discountPercent.toString(),
        subtotal: l.subtotal.toString(),
        discountAmount: l.discountAmount.toString(),
        totalAmount: l.totalAmount.toString(),
        ...taxedLineDto(l),
        analyticDistribution: readDistribution(l.analyticDistribution),
        leadTimeDays: l.leadTimeDays,
        receivedQuantity: (receivedMap.get(l.id) ?? new Prisma.Decimal(0)).toString(),
        billedQuantity: (billedMap.get(l.id) ?? new Prisma.Decimal(0)).toString(),
        purchasePolicy: (l.product?.purchasePolicy ?? 'ORDERED') as 'ORDERED' | 'RECEIVED',
        createdAt: l.createdAt.toISOString(),
        updatedAt: l.updatedAt.toISOString(),
      })),
    };
  }

  async findMany(
    tenantId: string,
    companyId: string,
    params: {
      page?: number;
      limit?: number;
      status?: PurchaseOrderStatus;
      vendorId?: string;
      buyerId?: string;
      agreementId?: string;
      salesOrderId?: string;
      priority?: number;
      lateRfq?: boolean;
      notAcknowledged?: boolean;
      lateReceipt?: boolean;
      alternativeGroupId?: string;
      search?: string;
      isRfq?: boolean;
      receiptStatuses?: PurchaseOrderReceiptStatus[];
      invoiceStatuses?: PurchaseOrderInvoiceStatus[];
      startDate?: string;
      endDate?: string;
      sortBy?: string;
      sortOrder?: string;
    },
  ): Promise<{ items: PurchaseOrderListItemDto[]; total: number; page: number; limit: number; totalPages: number }> {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 20));
    const skip = (page - 1) * limit;

    const now = new Date();
    const andFilters: Prisma.PurchaseOrderWhereInput[] = [];
    const where: Prisma.PurchaseOrderWhereInput = {
      tenantId,
      companyId,
    };

    if (params.status) {
      where.status = params.status;
    } else if (params.isRfq !== undefined) {
      if (params.isRfq) {
        where.status = { in: ['DRAFT', 'RFQ_SENT', 'TO_APPROVE'] };
      } else {
        where.status = { in: ['CONFIRMED', 'CANCELLED'] };
      }
    }

    if (params.vendorId) {
      where.vendorId = params.vendorId;
    }
    if (params.salesOrderId) {
      where.salesOrderId = params.salesOrderId;
    }
    if (params.agreementId) {
      where.agreementId = params.agreementId;
    }
    if (params.buyerId) {
      andFilters.push({ OR: [{ buyerId: params.buyerId }, { buyerId: null, createdById: params.buyerId }] });
    }
    if (params.priority !== undefined) {
      where.priority = params.priority;
    }
    const orderDateRange: Prisma.DateTimeFilter<'PurchaseOrder'> = {};
    if (params.lateRfq) {
      where.status = { in: ['DRAFT', 'RFQ_SENT', 'TO_APPROVE'] };
      orderDateRange.lt = now;
    }
    if (params.notAcknowledged) {
      where.status = 'CONFIRMED';
      where.acknowledged = false;
    }
    if (params.lateReceipt) {
      where.status = 'CONFIRMED';
      where.receiptStatus = { in: ['PENDING', 'PARTIAL'] };
      where.expectedArrivalDate = { lt: now };
    }
    if (params.receiptStatuses?.length) where.receiptStatus = { in: params.receiptStatuses };
    if (params.invoiceStatuses?.length) where.invoiceStatus = { in: params.invoiceStatuses };
    if (params.startDate) orderDateRange.gte = startOfLocalDay(params.startDate);
    if (params.endDate) orderDateRange.lte = endOfLocalDay(params.endDate);
    if (Object.keys(orderDateRange).length > 0) where.orderDate = orderDateRange;

    if (params.alternativeGroupId) {
      where.alternativeGroupId = params.alternativeGroupId;
    }

    if (params.search) {
      const q = params.search.trim();
      andFilters.push({
        OR: [
          { documentNumber: { contains: q, mode: 'insensitive' } },
          { vendorNameSnapshot: { contains: q, mode: 'insensitive' } },
          { vendorReference: { contains: q, mode: 'insensitive' } },
          { origin: { contains: q, mode: 'insensitive' } },
        ],
      });
    }
    if (andFilters.length > 0) where.AND = andFilters;

    const [total, orders] = await Promise.all([
      this.prisma.purchaseOrder.count({ where }),
      this.prisma.purchaseOrder.findMany({
        where,
        skip,
        take: limit,
        orderBy: resolveOrderBy<Prisma.PurchaseOrderOrderByWithRelationInput>(params.sortBy, params.sortOrder ?? 'desc', PURCHASE_SORT, 'orderDate'),
        include: {
          buyer: { select: { fullName: true } },
          createdBy: { select: { fullName: true } },
          _count: {
            select: { lines: true },
          },
        },
      }),
    ]);

    const items: PurchaseOrderListItemDto[] = orders.map((o) => ({
      id: o.id,
      documentNumber: o.documentNumber,
      vendorId: o.vendorId,
      vendorName: o.vendorNameSnapshot,
      vendorReference: o.vendorReference,
      status: o.status as any,
      priority: o.priority,
      isLocked: o.isLocked,
      acknowledged: o.acknowledged,
      buyerId: o.buyerId ?? o.createdById ?? null,
      buyerName: o.buyer?.fullName ?? o.createdBy?.fullName ?? null,
      origin: o.origin ?? null,
      invoiceStatus: o.invoiceStatus,
      receiptStatus: o.receiptStatus,
      orderDate: o.orderDate.toISOString(),
      confirmedAt: o.confirmedAt?.toISOString() || null,
      expectedArrivalDate: o.expectedArrivalDate?.toISOString() || null,
      untaxedTotal: new Prisma.Decimal(o.totalAmount).sub(o.taxTotal).add(o.withholdingTaxTotal).toString(),
      totalAmount: o.totalAmount.toString(),
      currencyCode: o.currencyCode,
      lineCount: o._count.lines,
      alternativeGroupId: o.alternativeGroupId,
      createdAt: o.createdAt.toISOString(),
    }));

    return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async create(
    tenantId: string,
    companyId: string,
    data: Omit<Prisma.PurchaseOrderUncheckedCreateInput, 'tenantId' | 'companyId'>,
    lines: Prisma.PurchaseOrderLineUncheckedCreateWithoutPurchaseOrderInput[],
    tx?: Prisma.TransactionClient,
  ): Promise<any> {
    const client = tx || this.prisma;
    return client.purchaseOrder.create({
      data: {
        ...data,
        tenantId,
        companyId,
        lines: {
          create: lines,
        },
      },
      include: {
        lines: true,
      },
    });
  }

  async update(
    tenantId: string,
    companyId: string,
    id: string,
    data: Prisma.PurchaseOrderUncheckedUpdateInput,
    lines?: Prisma.PurchaseOrderLineUncheckedCreateWithoutPurchaseOrderInput[],
    tx?: Prisma.TransactionClient,
  ): Promise<any> {
    const client = tx || this.prisma;

    if (lines) {
      await client.purchaseOrderLine.deleteMany({
        where: { purchaseOrderId: id, tenantId, companyId },
      });

      return client.purchaseOrder.update({
        where: { id, tenantId, companyId },
        data: {
          ...data,
          version: { increment: 1 },
          lines: {
            create: lines,
          },
        },
        include: {
          lines: true,
        },
      });
    }

    return client.purchaseOrder.update({
      where: { id, tenantId, companyId },
      data: {
        ...data,
        version: { increment: 1 },
      },
    });
  }

  /**
   * Moves an order to `to` only if it is still in one of the `from` statuses; false means someone changed it first (the check
   * and the change are one statement, so two concurrent confirm/cancel calls cannot both win).
   */
  async transition(
    tenantId: string,
    companyId: string,
    id: string,
    from: PurchaseOrderStatus[],
    to: PurchaseOrderStatus,
    extraFields: {
      confirmedAt?: Date | null;
      cancelledAt?: Date | null;
      cancelReason?: string | null;
      approvalRequestedAt?: Date | null;
      approvedAt?: Date | null;
      approvedById?: string | null;
      isLocked?: boolean;
      updatedById?: string;
    } = {},
    /** The version the caller based its decision on: an edit in between (which raises it) makes the transition fail instead of confirming the new content */
    expectedVersion?: number,
  ): Promise<boolean> {
    const res = await this.prisma.purchaseOrder.updateMany({
      where: { id, tenantId, companyId, status: { in: from }, ...(expectedVersion !== undefined ? { version: expectedVersion } : {}) },
      data: { status: to, ...extraFields, version: { increment: 1 } },
    });
    return res.count > 0;
  }

  async updateStatus(
    tenantId: string,
    companyId: string,
    id: string,
    status: PurchaseOrderStatus,
    extraFields: {
      confirmedAt?: Date;
      cancelledAt?: Date;
      cancelReason?: string;
      approvalRequestedAt?: Date;
      approvedAt?: Date;
      approvedById?: string;
      updatedById?: string;
    } = {},
    tx?: Prisma.TransactionClient,
  ): Promise<any> {
    const client = tx || this.prisma;
    return client.purchaseOrder.update({
      where: { id, tenantId, companyId },
      data: {
        status,
        ...extraFields,
        version: { increment: 1 },
      },
    });
  }

  async getSettings(tenantId: string, companyId: string): Promise<PurchaseSettingsDto> {
    const row = await this.prisma.purchaseSettings.findUnique({ where: { companyId } });
    return {
      doubleValidation: row?.doubleValidation ?? false,
      doubleValidationAmount: (row?.doubleValidationAmount ?? new Prisma.Decimal(20000000)).toString(),
      lockConfirmedOrders: row?.lockConfirmedOrders ?? false,
      orderWarnings: row?.orderWarnings ?? false,
      purchaseAgreementsEnabled: row?.purchaseAgreementsEnabled ?? false,
      compareAlternativesEnabled: row?.compareAlternativesEnabled ?? false,
      receiptReminderEnabled: row?.receiptReminderEnabled ?? false,
      receiptReminderDaysBefore: row?.receiptReminderDaysBefore ?? 2,
      threeWayMatching: row?.threeWayMatching ?? false,
      defaultBillingPolicy: (row?.defaultBillingPolicy === 'ORDERED' ? 'ORDERED' : 'RECEIVED'),
      variantGridEntry: row?.variantGridEntry ?? false,
    };
  }

  async saveSettings(
    tenantId: string,
    companyId: string,
    userId: string,
    data: {
      doubleValidation: boolean;
      doubleValidationAmount: number;
      lockConfirmedOrders?: boolean;
      orderWarnings?: boolean;
      purchaseAgreementsEnabled?: boolean;
      compareAlternativesEnabled?: boolean;
      receiptReminderEnabled?: boolean;
      receiptReminderDaysBefore?: number;
      threeWayMatching?: boolean;
      defaultBillingPolicy?: 'ORDERED' | 'RECEIVED';
      variantGridEntry?: boolean;
    },
  ): Promise<PurchaseSettingsDto> {
    const payload = {
      doubleValidation: data.doubleValidation,
      doubleValidationAmount: data.doubleValidationAmount,
      ...(data.lockConfirmedOrders !== undefined ? { lockConfirmedOrders: data.lockConfirmedOrders } : {}),
      ...(data.orderWarnings !== undefined ? { orderWarnings: data.orderWarnings } : {}),
      ...(data.purchaseAgreementsEnabled !== undefined ? { purchaseAgreementsEnabled: data.purchaseAgreementsEnabled } : {}),
      ...(data.compareAlternativesEnabled !== undefined ? { compareAlternativesEnabled: data.compareAlternativesEnabled } : {}),
      ...(data.receiptReminderEnabled !== undefined ? { receiptReminderEnabled: data.receiptReminderEnabled } : {}),
      ...(data.receiptReminderDaysBefore !== undefined ? { receiptReminderDaysBefore: data.receiptReminderDaysBefore } : {}),
      ...(data.threeWayMatching !== undefined ? { threeWayMatching: data.threeWayMatching } : {}),
      ...(data.defaultBillingPolicy !== undefined ? { defaultBillingPolicy: data.defaultBillingPolicy } : {}),
      ...(data.variantGridEntry !== undefined ? { variantGridEntry: data.variantGridEntry } : {}),
    };
    const row = await this.prisma.purchaseSettings.upsert({
      where: { companyId },
      create: { tenantId, companyId, updatedById: userId, ...payload },
      update: { updatedById: userId, ...payload },
    });
    return {
      doubleValidation: row.doubleValidation,
      doubleValidationAmount: row.doubleValidationAmount.toString(),
      lockConfirmedOrders: row.lockConfirmedOrders,
      orderWarnings: row.orderWarnings,
      purchaseAgreementsEnabled: row.purchaseAgreementsEnabled,
      compareAlternativesEnabled: row.compareAlternativesEnabled,
      receiptReminderEnabled: row.receiptReminderEnabled,
      receiptReminderDaysBefore: row.receiptReminderDaysBefore,
      threeWayMatching: row.threeWayMatching,
      defaultBillingPolicy: row.defaultBillingPolicy === 'ORDERED' ? 'ORDERED' : 'RECEIVED',
      variantGridEntry: row.variantGridEntry,
    };
  }

  /**
   * Confirmed purchase analysis (Odoo 19 purchase.report): PPN is excluded from `untaxedTotal`. The database adds the orders up
   * (one row per group comes back, not every order); months are Jakarta months, the same days the date filter uses.
   */
  async getAnalysis(
    tenantId: string,
    companyId: string,
    query: { groupBy?: PurchaseAnalysisGroupBy; startDate?: string; endDate?: string },
  ): Promise<PurchaseAnalysisDto> {
    const groupBy: PurchaseAnalysisGroupBy = query.groupBy ?? 'purchase';
    const bounds: Prisma.Sql[] = [];
    if (query.startDate) bounds.push(Prisma.sql`AND o."orderDate" >= ${utcTimestamp(startOfLocalDay(query.startDate))}`);
    if (query.endDate) bounds.push(Prisma.sql`AND o."orderDate" <= ${utcTimestamp(endOfLocalDay(query.endDate))}`);
    const dateSql = bounds.length ? Prisma.join(bounds, ' ') : Prisma.empty;
    // untaxed = total - PPN + PPh withholding; on a line the PPN only leaves the total when the price includes it
    const orderUntaxed = Prisma.sql`(o."totalAmount" - o."taxTotal" + o."withholdingTaxTotal")`;
    const lineUntaxedSql = Prisma.sql`(CASE WHEN l."taxPriceIncluded" THEN l."totalAmount" - l."taxAmount" ELSE l."totalAmount" END)`;

    type Raw = { id: string; name: string | null; subtitle: string | null; orders: bigint; quantity: Prisma.Decimal | null; untaxed: Prisma.Decimal | null; total: Prisma.Decimal | null };
    let raw: Raw[];
    if (groupBy === 'product') {
      raw = await this.prisma.$queryRaw<Raw[]>`
        SELECT COALESCE(l."productId", l."productNameSnapshot") AS id,
               MIN(l."productNameSnapshot") AS name,
               MIN(l."productSkuSnapshot") AS subtitle,
               COUNT(DISTINCT o.id) AS orders,
               SUM(l."quantity") AS quantity,
               SUM(${lineUntaxedSql}) AS untaxed,
               SUM(${lineUntaxedSql} + l."taxAmount" - l."withholdingTaxAmount") AS total
        FROM mod_purchase_order_lines l
        JOIN mod_purchase_orders o ON o.id = l."purchaseOrderId"
        WHERE o."tenantId" = ${tenantId} AND o."companyId" = ${companyId} AND o."status" = 'CONFIRMED' ${dateSql}
        GROUP BY 1
      `;
    } else if (groupBy === 'vendor') {
      raw = await this.prisma.$queryRaw<Raw[]>`
        SELECT o."vendorId" AS id, MIN(o."vendorNameSnapshot") AS name, MIN(o."vendorEmailSnapshot") AS subtitle,
               COUNT(*) AS orders, 0 AS quantity, SUM(${orderUntaxed}) AS untaxed, SUM(o."totalAmount") AS total
        FROM mod_purchase_orders o
        WHERE o."tenantId" = ${tenantId} AND o."companyId" = ${companyId} AND o."status" = 'CONFIRMED' ${dateSql}
        GROUP BY 1
      `;
    } else if (groupBy === 'buyer') {
      raw = await this.prisma.$queryRaw<Raw[]>`
        SELECT COALESCE(o."createdById", 'unassigned') AS id, MIN(u."fullName") AS name, MIN(u."email") AS subtitle,
               COUNT(*) AS orders, 0 AS quantity, SUM(${orderUntaxed}) AS untaxed, SUM(o."totalAmount") AS total
        FROM mod_purchase_orders o
        LEFT JOIN core_users u ON u.id = o."createdById"
        WHERE o."tenantId" = ${tenantId} AND o."companyId" = ${companyId} AND o."status" = 'CONFIRMED' ${dateSql}
        GROUP BY 1
      `;
    } else {
      raw = await this.prisma.$queryRaw<Raw[]>`
        SELECT to_char(o."orderDate" + interval '7 hours', 'YYYY-MM') AS id, NULL::text AS name, NULL::text AS subtitle,
               COUNT(*) AS orders, 0 AS quantity, SUM(${orderUntaxed}) AS untaxed, SUM(o."totalAmount") AS total
        FROM mod_purchase_orders o
        WHERE o."tenantId" = ${tenantId} AND o."companyId" = ${companyId} AND o."status" = 'CONFIRMED' ${dateSql}
        GROUP BY 1
      `;
    }

    const [totalsRow] = await this.prisma.$queryRaw<Array<{ orders: bigint; untaxed: Prisma.Decimal | null; total: Prisma.Decimal | null }>>`
      SELECT COUNT(*) AS orders, SUM(${orderUntaxed}) AS untaxed, SUM(o."totalAmount") AS total
      FROM mod_purchase_orders o
      WHERE o."tenantId" = ${tenantId} AND o."companyId" = ${companyId} AND o."status" = 'CONFIRMED' ${dateSql}
    `;
    const money = (v: Prisma.Decimal | null | undefined) => Number(new Prisma.Decimal(v ?? 0).toFixed(2));

    const rows: PurchaseAnalysisRowDto[] = raw.map((r) => {
      const orderCount = Number(r.orders);
      const untaxed = money(r.untaxed);
      return {
        id: r.id,
        name: r.name ?? (groupBy === 'buyer' ? 'Unassigned' : r.id),
        subtitle: r.subtitle ?? '-',
        orderCount,
        quantity: Number(new Prisma.Decimal(r.quantity ?? 0).toFixed(4)),
        untaxedTotal: untaxed,
        total: money(r.total),
        avgOrderValue: orderCount > 0 ? untaxed / orderCount : 0,
      };
    });
    if (groupBy === 'purchase') rows.sort((x, y) => x.id.localeCompare(y.id));
    else rows.sort((x, y) => y.untaxedTotal - x.untaxedTotal || x.id.localeCompare(y.id));

    const orderCount = Number(totalsRow?.orders ?? 0);
    const untaxedTotal = money(totalsRow?.untaxed);
    return {
      groupBy,
      totals: { orderCount, untaxedTotal, total: money(totalsRow?.total), avgOrderValue: orderCount > 0 ? untaxedTotal / orderCount : 0 },
      rows,
    };
  }

  /** Odoo 19 purchase.report 2D Pivot / Graph aggregation with fulfilment & billing measures. */
  async getPivotReport(
    tenantId: string,
    companyId: string,
    query: PurchaseReportFilterInput & { rowBy?: PurchasePivotDimension; colBy?: PurchasePivotDimension },
  ): Promise<PurchasePivotReportDto> {
    const where = buildPurchaseReportLineWhere(tenantId, companyId, query);
    const lines = await this.prisma.purchaseOrderLine.findMany({
      where,
      include: PURCHASE_REPORT_LINE_INCLUDE,
    });
    const { received, billed } = await this.fulfilment.purchaseQuantities(this.prisma, {
      tenantId,
      lineIds: lines.map((l) => l.id),
    });
    return buildPurchasePivotReport(lines, received, billed, {
      rowBy: query.rowBy ?? 'confirmationDay',
      colBy: query.colBy ?? null,
      scope: query.scope ?? 'ORDERS',
      dateField: query.dateField ?? 'confirmationDate',
    });
  }

  /** Odoo 19 purchase.report line-level list view matching the active analytical filters. */
  async getReportLines(
    tenantId: string,
    companyId: string,
    query: PurchaseReportFilterInput & { page?: number; limit?: number },
  ): Promise<PurchaseReportLinesResponseDto> {
    const page = query.page && query.page > 0 ? query.page : 1;
    const limit = query.limit && query.limit > 0 ? Math.min(200, query.limit) : 20;
    const where = buildPurchaseReportLineWhere(tenantId, companyId, query);
    const [total, lines] = await Promise.all([
      this.prisma.purchaseOrderLine.count({ where }),
      this.prisma.purchaseOrderLine.findMany({
        where,
        include: PURCHASE_REPORT_LINE_INCLUDE,
        orderBy: [{ purchaseOrder: { orderDate: 'desc' } }, { sequence: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    const { received, billed } = await this.fulfilment.purchaseQuantities(this.prisma, {
      tenantId,
      lineIds: lines.map((l) => l.id),
    });
    return mapPurchaseReportLines(lines, received, billed, page, limit, total);
  }

  async getKpis(tenantId: string, companyId: string): Promise<PurchaseOverviewKpiDto> {
    const now = new Date();
    const [
      draftCount,
      rfqSentCount,
      toApproveCount,
      confirmedCount,
      cancelledCount,
      lateRfqCount,
      notAcknowledgedCount,
      lateReceiptCount,
      confirmedDates,
      confirmedAgg,
      recent,
    ] = await Promise.all([
      this.prisma.purchaseOrder.count({ where: { tenantId, companyId, status: 'DRAFT' } }),
      this.prisma.purchaseOrder.count({ where: { tenantId, companyId, status: 'RFQ_SENT' } }),
      this.prisma.purchaseOrder.count({ where: { tenantId, companyId, status: 'TO_APPROVE' } }),
      this.prisma.purchaseOrder.count({ where: { tenantId, companyId, status: 'CONFIRMED' } }),
      this.prisma.purchaseOrder.count({ where: { tenantId, companyId, status: 'CANCELLED' } }),
      this.prisma.purchaseOrder.count({
        where: { tenantId, companyId, status: { in: ['DRAFT', 'RFQ_SENT', 'TO_APPROVE'] }, orderDate: { lt: now } },
      }),
      this.prisma.purchaseOrder.count({
        where: { tenantId, companyId, status: 'CONFIRMED', acknowledged: false },
      }),
      this.prisma.purchaseOrder.count({
        where: { tenantId, companyId, status: 'CONFIRMED', receiptStatus: { in: ['PENDING', 'PARTIAL'] }, expectedArrivalDate: { lt: now } },
      }),
      this.prisma.purchaseOrder.findMany({
        where: { tenantId, companyId, status: 'CONFIRMED', confirmedAt: { not: null } },
        select: { orderDate: true, confirmedAt: true },
        take: 200,
        orderBy: { confirmedAt: 'desc' },
      }),
      this.prisma.purchaseOrder.aggregate({
        where: { tenantId, companyId, status: 'CONFIRMED' },
        _sum: { totalAmount: true, taxTotal: true, withholdingTaxTotal: true },
      }),
      this.prisma.purchaseOrder.findMany({
        where: { tenantId, companyId },
        take: 5,
        orderBy: { orderDate: 'desc' },
        include: {
          buyer: { select: { fullName: true } },
          createdBy: { select: { fullName: true } },
          _count: { select: { lines: true } },
        },
      }),
    ]);

    const daysList = confirmedDates
      .map((d) => (d.confirmedAt ? Math.max(0, (d.confirmedAt.getTime() - d.orderDate.getTime()) / 86_400_000) : null))
      .filter((v): v is number => v !== null);
    const avgDaysToOrder = daysList.length
      ? Math.round((daysList.reduce((s, v) => s + v, 0) / daysList.length) * 100) / 100
      : 0;

    return {
      draftCount,
      rfqSentCount,
      toApproveCount,
      confirmedCount,
      cancelledCount,
      lateRfqCount,
      notAcknowledgedCount,
      lateReceiptCount,
      avgDaysToOrder,
      // Purchase value excludes creditable PPN Masukan and restores PPh withholding (untaxed = total - tax + wht)
      totalConfirmedAmount: new Prisma.Decimal(confirmedAgg._sum.totalAmount || 0)
        .sub(confirmedAgg._sum.taxTotal || 0)
        .add(confirmedAgg._sum.withholdingTaxTotal || 0)
        .toString(),
      recentOrders: recent.map((o) => ({
        id: o.id,
        documentNumber: o.documentNumber,
        vendorId: o.vendorId,
        vendorName: o.vendorNameSnapshot,
        vendorReference: o.vendorReference,
        status: o.status as any,
        priority: o.priority,
        isLocked: o.isLocked,
        acknowledged: o.acknowledged,
        buyerId: o.buyerId ?? o.createdById ?? null,
        buyerName: o.buyer?.fullName ?? o.createdBy?.fullName ?? null,
        origin: o.origin ?? null,
        invoiceStatus: o.invoiceStatus,
        receiptStatus: o.receiptStatus,
        orderDate: o.orderDate.toISOString(),
        confirmedAt: o.confirmedAt?.toISOString() || null,
        expectedArrivalDate: o.expectedArrivalDate?.toISOString() || null,
        totalAmount: o.totalAmount.toString(),
        currencyCode: o.currencyCode,
        lineCount: o._count.lines,
        alternativeGroupId: o.alternativeGroupId,
        createdAt: o.createdAt.toISOString(),
      })),
    };
  }

  async findVendorPrices(
    tenantId: string,
    companyId: string,
    params: { vendorId?: string; productId?: string },
  ): Promise<VendorProductPriceDto[]> {
    const where: Prisma.VendorProductPriceWhereInput = {
      tenantId,
      companyId,
    };
    if (params.vendorId) where.vendorId = params.vendorId;
    if (params.productId) where.productId = params.productId;

    const prices = await this.prisma.vendorProductPrice.findMany({
      where,
      orderBy: [{ productId: 'asc' }, { sequence: 'asc' }, { minQuantity: 'asc' }],
      include: {
        company: { select: { name: true } },
        vendor: { select: { name: true } },
        product: {
          select: {
            name: true,
            internalReference: true,
            templateId: true,
            variantValues: { include: { attributeValue: { select: { name: true } } } },
          },
        },
        uom: { select: { name: true, symbol: true } },
      },
    });

    return prices.map((p) => {
      const variantLabel = p.product.variantValues.length
        ? p.product.variantValues.map((vv) => vv.attributeValue.name).join(', ')
        : null;
      return {
        id: p.id,
        companyId: p.companyId,
        companyName: p.company.name,
        vendorId: p.vendorId,
        vendorName: p.vendor.name,
        productId: p.productId,
        productTemplateId: p.product.templateId,
        productName: p.product.name,
        productSku: p.product.internalReference,
        variantLabel,
        vendorProductName: p.vendorProductName,
        vendorProductCode: p.vendorProductCode,
        agreementReference: p.agreementReference,
        sequence: p.sequence,
        minQuantity: p.minQuantity.toString(),
        uomId: p.uomId,
        uomName: p.uom.name,
        currencyCode: p.currencyCode,
        unitPrice: p.unitPrice.toString(),
        discountPercent: p.discountPercent.toString(),
        leadTimeDays: p.leadTimeDays,
        validFrom: p.validFrom?.toISOString() || null,
        validTo: p.validTo?.toISOString() || null,
        isActive: p.isActive,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      };
    });
  }

  /**
   * The vendor price that applies to a purchase line (Odoo _select_seller): active, valid on the date, in the currency of
   * the order (a price in another currency is not converted, so it is skipped), and whose minimum quantity the ordered
   * quantity reaches once both are expressed in the unit of the price. The best tier wins (highest minimum, then lowest
   * price). The returned unit price is per the REQUESTED unit (the unit of the product when none is given), so a price kept
   * per box applies to a line in pieces.
   */
  async findApplicableVendorPrice(
    tenantId: string,
    companyId: string,
    vendorId: string,
    productId: string,
    quantity: number,
    opts: { uomId?: string | null; date?: Date; currencyCode?: string } = {},
  ): Promise<VendorProductPriceDto | null> {
    const date = opts.date ?? new Date();
    const candidates = await this.prisma.vendorProductPrice.findMany({
      where: {
        tenantId,
        companyId,
        vendorId,
        productId,
        isActive: true,
        currencyCode: opts.currencyCode ?? 'IDR',
        // validFrom and validTo are days: the price is still valid all through its last day
        OR: [{ validFrom: null }, { validFrom: { lte: endOfLocalDay(date) } }],
        AND: [{ OR: [{ validTo: null }, { validTo: { gte: startOfLocalDay(date) } }] }],
      },
      include: {
        company: { select: { name: true } },
        vendor: { select: { name: true } },
        product: {
          select: {
            name: true,
            internalReference: true,
            templateId: true,
            baseUomId: true,
            variantValues: { include: { attributeValue: { select: { name: true } } } },
          },
        },
        uom: { select: { name: true, symbol: true, conversionFactor: true } },
      },
    });
    if (candidates.length === 0) return null;

    const requestedUomId = opts.uomId ?? candidates[0]!.product.baseUomId;
    const requested = await this.prisma.uom.findFirst({ where: { id: requestedUomId, tenantId }, select: { id: true, name: true, conversionFactor: true } });
    const qty = new Prisma.Decimal(quantity);
    const factor = requested ? requested.conversionFactor : null;
    const inPriceUnit = (c: (typeof candidates)[number]) => (factor ? qty.mul(factor).div(c.uom.conversionFactor) : qty);
    const netUnitPrice = (c: (typeof candidates)[number]) => {
      const gross = factor ? c.unitPrice.mul(factor).div(c.uom.conversionFactor) : c.unitPrice;
      return c.discountPercent.gt(0)
        ? gross.mul(new Prisma.Decimal(100).sub(c.discountPercent)).div(100)
        : gross;
    };
    const candidate = candidates
      .filter((c) => inPriceUnit(c).gte(c.minQuantity))
      .sort((a, b) => a.sequence - b.sequence || b.minQuantity.comparedTo(a.minQuantity) || netUnitPrice(a).comparedTo(netUnitPrice(b)) || a.id.localeCompare(b.id))[0];
    if (!candidate) return null;
    const perRequestedUnit = netUnitPrice(candidate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

    return {
      id: candidate.id,
      companyId: candidate.companyId,
      companyName: candidate.company.name,
      vendorId: candidate.vendorId,
      vendorName: candidate.vendor.name,
      productId: candidate.productId,
      productTemplateId: candidate.product.templateId,
      productName: candidate.product.name,
      productSku: candidate.product.internalReference,
      variantLabel: candidate.product.variantValues.length
        ? candidate.product.variantValues.map((vv) => vv.attributeValue.name).join(', ')
        : null,
      vendorProductName: candidate.vendorProductName,
      vendorProductCode: candidate.vendorProductCode,
      agreementReference: candidate.agreementReference,
      sequence: candidate.sequence,
      minQuantity: candidate.minQuantity.toString(),
      uomId: requested?.id ?? candidate.uomId,
      uomName: requested?.name ?? candidate.uom.name,
      currencyCode: candidate.currencyCode,
      unitPrice: perRequestedUnit.toString(),
      discountPercent: candidate.discountPercent.toString(),
      leadTimeDays: candidate.leadTimeDays,
      validFrom: candidate.validFrom?.toISOString() || null,
      validTo: candidate.validTo?.toISOString() || null,
      isActive: candidate.isActive,
      createdAt: candidate.createdAt.toISOString(),
      updatedAt: candidate.updatedAt.toISOString(),
    };
  }

  async createVendorPrice(
    tenantId: string,
    companyId: string,
    data: Omit<Prisma.VendorProductPriceUncheckedCreateInput, 'tenantId' | 'companyId'>,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<VendorProductPriceDto> {
    const created = await db.vendorProductPrice.create({
      data: {
        ...data,
        tenantId,
        companyId,
      },
      include: {
        company: { select: { name: true } },
        vendor: { select: { name: true } },
        product: {
          select: {
            name: true,
            internalReference: true,
            templateId: true,
            variantValues: { include: { attributeValue: { select: { name: true } } } },
          },
        },
        uom: { select: { name: true, symbol: true } },
      },
    });
    return {
      id: created.id,
      companyId: created.companyId,
      companyName: created.company.name,
      vendorId: created.vendorId,
      vendorName: created.vendor.name,
      productId: created.productId,
      productTemplateId: created.product.templateId,
      productName: created.product.name,
      productSku: created.product.internalReference,
      variantLabel: created.product.variantValues.length
        ? created.product.variantValues.map((vv) => vv.attributeValue.name).join(', ')
        : null,
      vendorProductName: created.vendorProductName,
      vendorProductCode: created.vendorProductCode,
      agreementReference: created.agreementReference,
      sequence: created.sequence,
      minQuantity: created.minQuantity.toString(),
      uomId: created.uomId,
      uomName: created.uom.name,
      currencyCode: created.currencyCode,
      unitPrice: created.unitPrice.toString(),
      discountPercent: created.discountPercent.toString(),
      leadTimeDays: created.leadTimeDays,
      validFrom: created.validFrom?.toISOString() || null,
      validTo: created.validTo?.toISOString() || null,
      isActive: created.isActive,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  }

  async updateVendorPrice(
    tenantId: string,
    companyId: string,
    id: string,
    data: Prisma.VendorProductPriceUncheckedUpdateInput,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<VendorProductPriceDto> {
    const updated = await db.vendorProductPrice.update({
      where: { id, tenantId, companyId },
      data,
      include: {
        company: { select: { name: true } },
        vendor: { select: { name: true } },
        product: {
          select: {
            name: true,
            internalReference: true,
            templateId: true,
            variantValues: { include: { attributeValue: { select: { name: true } } } },
          },
        },
        uom: { select: { name: true, symbol: true } },
      },
    });
    return {
      id: updated.id,
      companyId: updated.companyId,
      companyName: updated.company.name,
      vendorId: updated.vendorId,
      vendorName: updated.vendor.name,
      productId: updated.productId,
      productTemplateId: updated.product.templateId,
      productName: updated.product.name,
      productSku: updated.product.internalReference,
      variantLabel: updated.product.variantValues.length
        ? updated.product.variantValues.map((vv) => vv.attributeValue.name).join(', ')
        : null,
      vendorProductName: updated.vendorProductName,
      vendorProductCode: updated.vendorProductCode,
      agreementReference: updated.agreementReference,
      sequence: updated.sequence,
      minQuantity: updated.minQuantity.toString(),
      uomId: updated.uomId,
      uomName: updated.uom.name,
      currencyCode: updated.currencyCode,
      unitPrice: updated.unitPrice.toString(),
      discountPercent: updated.discountPercent.toString(),
      leadTimeDays: updated.leadTimeDays,
      validFrom: updated.validFrom?.toISOString() || null,
      validTo: updated.validTo?.toISOString() || null,
      isActive: updated.isActive,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async deleteVendorPrice(tenantId: string, companyId: string, id: string): Promise<any> {
    return this.prisma.vendorProductPrice.delete({
      where: { id, tenantId, companyId },
    });
  }

  async getPriceComparison(
    tenantId: string,
    companyId: string,
    alternativeGroupId: string,
  ): Promise<PriceComparisonGroupDto> {
    const orders = await this.prisma.purchaseOrder.findMany({
      where: {
        tenantId,
        companyId,
        alternativeGroupId,
        status: { not: 'CANCELLED' },
      },
      include: {
        lines: { include: { uom: { select: { conversionFactor: true } } } },
      },
    });

    const items: PriceComparisonItemDto[] = [];

    // The lowest untaxed price per product (Odoo get_tender_best_lines). Quotes are only comparable in one currency and per one
    // unit: a price per box is brought to the base unit, and quotes in another currency are compared among themselves.
    type Line = (typeof orders)[number]['lines'][number];
    const untaxedUnitOf = (line: Line) => {
      const qty = Number(line.quantity);
      const untaxed = Number(lineUntaxed(line));
      return qty > 0 ? untaxed / qty : untaxed;
    };
    const untaxedPerBaseUnit = (line: Line) => {
      const baseQty = Number(line.quantity) * Number(line.uom.conversionFactor);
      return baseQty > 0 ? Number(lineUntaxed(line)) / baseQty : Number(lineUntaxed(line));
    };
    const comparableKey = (ord: { currencyCode: string }, line: Line) => `${line.productId || line.productNameSnapshot}|${ord.currencyCode}`;

    const minPriceByKey: Record<string, number> = {};
    for (const ord of orders) {
      for (const line of ord.lines) {
        const key = comparableKey(ord, line);
        const value = untaxedPerBaseUnit(line);
        if (minPriceByKey[key] === undefined || value < minPriceByKey[key]!) minPriceByKey[key] = value;
      }
    }

    for (const ord of orders) {
      for (const line of ord.lines) {
        const key = comparableKey(ord, line);
        const unitVal = untaxedUnitOf(line);
        const isLowest = minPriceByKey[key] !== undefined && untaxedPerBaseUnit(line) <= minPriceByKey[key]! + 0.0001;

        items.push({
          rfqId: ord.id,
          documentNumber: ord.documentNumber,
          status: ord.status as any,
          vendorId: ord.vendorId,
          vendorName: ord.vendorNameSnapshot,
          orderDate: ord.orderDate.toISOString(),
          expectedArrivalDate: ord.expectedArrivalDate?.toISOString() || null,
          currencyCode: ord.currencyCode,
          productId: line.productId,
          productName: line.productNameSnapshot,
          productSku: line.productSkuSnapshot,
          quantity: line.quantity.toString(),
          uomId: line.uomId,
          uomName: line.uomNameSnapshot,
          unitPrice: line.unitPrice.toString(),
          untaxedUnitPrice: unitVal.toFixed(2),
          discountPercent: line.discountPercent.toString(),
          totalAmount: line.totalAmount.toString(),
          leadTimeDays: line.leadTimeDays,
          isLowestPrice: isLowest,
        });
      }
    }

    return {
      alternativeGroupId,
      totalRfqs: orders.length,
      items,
    };
  }
}
