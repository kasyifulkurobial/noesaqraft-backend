import { readDistribution } from '../../core/analytics/analytic-distribution';
import { Injectable } from '@nestjs/common';
import { taxedDocumentDto, taxedLineDto } from '../../core/taxes/tax-amounts';
import { Prisma } from '@prisma/client';
import { resolveOrderBy } from '../../common/sorting';
import { SALES_SORT } from './sales-sort';
import { PrismaService } from '../../core/prisma/prisma.service';
import { OrderFulfilmentService, SalesLineQuantities } from '../../core/events/order-fulfilment.service';
import { endOfLocalDay, startOfLocalDay } from '../../common/date-range';
import { utcTimestamp } from '../../common/sql/utc-timestamp';
import {
  SalesOrderListItemDto,
  SalesOrderDetailDto,
  SalesOrderLineDto,
  PaginatedSalesOrdersResponse,
  SalesDashboardMetricsDto,
  SalesOrderStatus,
  SalesOrderDeliveryStatus,
} from '@nusa-erp/core-manifest';
import { QuerySalesOrderDto } from './dto/sales.dto';

/** Documents per status of a filtered list: `GET /sales/quotations/status-counts` and `/sales/orders/status-counts` */
export interface SalesOrderStatusCountsDto {
  total: number;
  counts: Record<SalesOrderStatus, number>;
}

@Injectable()
export class SalesRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fulfilment: OrderFulfilmentService,
  ) {}

  /**
   * Concurrency-safe atomic document numbering generator.
   * e.g., "SO/2026/000001"
   */
  async generateDocumentNumber(
    tenantId: string,
    companyId: string,
    year: number,
    tx?: Prisma.TransactionClient,
  ): Promise<string> {
    const client = tx || this.prisma;
    const seq = await client.companyDocumentSequence.upsert({
      where: {
        companyId_type_year: {
          companyId,
          type: 'SALES_ORDER',
          year,
        },
      },
      create: {
        tenantId,
        companyId,
        type: 'SALES_ORDER',
        year,
        lastNumber: 1,
      },
      update: {
        lastNumber: { increment: 1 },
      },
    });

    return `SO/${year}/${String(seq.lastNumber).padStart(6, '0')}`;
  }

  async findById(
    tenantId: string,
    companyId: string,
    id: string,
  ): Promise<SalesOrderDetailDto | null> {
    const order = await this.prisma.salesOrder.findFirst({
      where: { id, tenantId, companyId },
      include: {
        lines: {
          orderBy: { sequence: 'asc' },
          include: { route: { select: { name: true } } },
        },
        customer: {
          select: { id: true, name: true, email: true, phone: true },
        },
        opportunity: {
          select: { id: true, title: true },
        },
        salesperson: {
          select: { id: true, fullName: true, email: true },
        },
        team: {
          select: { id: true, name: true },
        },
        paymentTerm: {
          select: { id: true, name: true },
        },
        priceList: {
          select: { id: true, name: true, currencyCode: true },
        },
        warehouse: {
          select: { id: true, name: true, code: true },
        },
        carrier: {
          select: { id: true, name: true, productId: true },
        },
        utmCampaign: {
          select: { id: true, name: true },
        },
        utmMedium: {
          select: { id: true, name: true },
        },
        utmSource: {
          select: { id: true, name: true },
        },
        template: {
          select: { id: true, name: true },
        },
        subscriptionPlan: {
          select: { id: true, name: true, billingPeriodValue: true, billingPeriodUnit: true },
        },
        closeReason: {
          select: { id: true, name: true },
        },
        lockedBy: {
          select: { id: true, fullName: true },
        },
        tags: {
          include: { tag: true },
        },
        createdBy: {
          select: { id: true, fullName: true, email: true },
        },
      },
    });

    if (!order) return null;
    // What was delivered, returned and invoiced comes from the modules that own those documents, through the core registry
    const quantities = await this.fulfilment.salesQuantities(this.prisma, {
      tenantId,
      lineIds: order.lines.filter((l) => l.lineType === 'PRODUCT').map((l) => l.id),
    });
    return this.mapToDetailDto(order, quantities);
  }

  /** The filters of the quotation and order lists, so the rows, their count and the counts per status all describe the same set */
  private listWhere(tenantId: string, companyId: string, query: QuerySalesOrderDto, statusesAllowed?: SalesOrderStatus[]): Prisma.SalesOrderWhereInput {
    const { status, customerId, productId, opportunityId, salespersonId, teamId, search, startDate, endDate } = query;

    const where: Prisma.SalesOrderWhereInput = {
      tenantId,
      companyId,
    };

    // The list the screen belongs to (quotations or orders) bounds the status: asking for another one finds nothing
    if (statusesAllowed && statusesAllowed.length > 0) {
      where.status = status ? (statusesAllowed.includes(status) ? status : { in: [] }) : { in: statusesAllowed };
    } else if (status) {
      where.status = status;
    }

    if (query.invoiceStatus) {
      where.invoiceStatus = query.invoiceStatus as any;
    }

    if (customerId) {
      where.customerId = customerId;
    }

    if (productId) {
      where.lines = { some: { productId } };
    }

    if (opportunityId) {
      where.opportunityId = opportunityId;
    } else if (query.fromOpportunity === true) {
      where.opportunityId = { not: null };
    }

    if (salespersonId) {
      where.salespersonId = salespersonId;
    }

    if (teamId) {
      where.teamId = teamId;
    }

    if (startDate || endDate) {
      where.quotationDate = {};
      if (startDate) where.quotationDate.gte = startOfLocalDay(startDate);
      if (endDate) where.quotationDate.lte = endOfLocalDay(endDate);
    }

    if (search && search.trim()) {
      const q = search.trim();
      where.OR = [
        { documentNumber: { contains: q, mode: 'insensitive' } },
        { customerNameSnapshot: { contains: q, mode: 'insensitive' } },
        { customerEmailSnapshot: { contains: q, mode: 'insensitive' } },
        { customerPhoneSnapshot: { contains: q, mode: 'insensitive' } },
        { customerReference: { contains: q, mode: 'insensitive' } },
        { sourceDocument: { contains: q, mode: 'insensitive' } },
      ];
    }
    return where;
  }

  /**
   * How many documents of the filtered set sit in each status (all pages, the status filter itself left out so every column of the
   * Kanban shows its own count). Statuses outside the list the screen belongs to are 0.
   */
  async statusCounts(tenantId: string, companyId: string, query: QuerySalesOrderDto, statusesAllowed: SalesOrderStatus[]): Promise<SalesOrderStatusCountsDto> {
    const { status: _ignored, ...filters } = query;
    const rows = await this.prisma.salesOrder.groupBy({ by: ['status'], where: this.listWhere(tenantId, companyId, filters, statusesAllowed), _count: { _all: true } });
    const counts: SalesOrderStatusCountsDto['counts'] = { DRAFT: 0, SENT: 0, CONFIRMED: 0, CANCELLED: 0 };
    for (const r of rows) counts[r.status as SalesOrderStatus] = r._count._all;
    return { total: Object.values(counts).reduce((a, b) => a + b, 0), counts };
  }

  async findMany(
    tenantId: string,
    companyId: string,
    query: QuerySalesOrderDto,
    statusesAllowed?: SalesOrderStatus[],
  ): Promise<PaginatedSalesOrdersResponse> {
    const { page = 1, limit = 20, sortBy = 'createdAt', sortOrder = 'desc' } = query;
    const where = this.listWhere(tenantId, companyId, query, statusesAllowed);

    const skip = (page - 1) * limit;

    const [total, rows] = await Promise.all([
      this.prisma.salesOrder.count({ where }),
      this.prisma.salesOrder.findMany({
        where,
        skip,
        take: limit,
        orderBy: resolveOrderBy<Prisma.SalesOrderOrderByWithRelationInput>(sortBy, sortOrder, SALES_SORT, 'createdAt'),
        include: {
          company: { select: { name: true } },
          opportunity: { select: { title: true } },
          salesperson: { select: { fullName: true } },
          team: { select: { name: true } },
          paymentTerm: { select: { name: true } },
          priceList: { select: { name: true } },
          warehouse: { select: { name: true } },
          template: { select: { name: true } },
          subscriptionPlan: { select: { name: true } },
          tags: { include: { tag: true } },
          createdBy: { select: { fullName: true } },
          _count: { select: { lines: true } },
        },
      }),
    ]);

    const orderIds = rows.map((r: any) => r.id);
    const orderActs = orderIds.length
      ? await this.prisma.recordActivity.findMany({
          where: {
            tenantId,
            companyId,
            documentType: 'SALES_ORDER',
            status: 'PLANNED',
            documentId: { in: orderIds },
          },
          orderBy: { dueDate: 'asc' },
          include: { activityType: { select: { name: true, icon: true } } },
        })
      : [];
    const todayStr = new Date().toISOString().slice(0, 10);
    const actByOrder = new Map<string, SalesOrderListItemDto['nextActivity']>();
    for (const a of orderActs) {
      if (actByOrder.has(a.documentId)) continue;
      const dueStr = a.dueDate.toISOString().slice(0, 10);
      actByOrder.set(a.documentId, {
        id: a.id,
        typeName: a.activityType?.name || 'Activity',
        typeIcon: a.activityType?.icon || 'mdi-clock-outline',
        summary: a.summary,
        dueDate: dueStr,
        urgency: dueStr < todayStr ? 'OVERDUE' : dueStr === todayStr ? 'TODAY' : 'PLANNED',
      });
    }

    const data: SalesOrderListItemDto[] = rows.map((r: any) => ({
      id: r.id,
      companyId: r.companyId,
      companyName: r.company?.name || null,
      documentNumber: r.documentNumber,
      customerId: r.customerId,
      customerName: r.customerNameSnapshot,
      opportunityId: r.opportunityId,
      opportunityTitle: r.opportunity?.title || null,
      salespersonId: r.salespersonId,
      salespersonName: r.salesperson?.fullName || null,
      teamId: r.teamId,
      teamName: r.team?.name || null,
      nextActivity: actByOrder.get(r.id) ?? null,
      customerReference: r.customerReference || null,
      paymentTermId: r.paymentTermId,
      paymentTermName: r.paymentTerm?.name || null,
      priceListId: r.priceListId,
      priceListName: r.priceList?.name || null,
      warehouseId: r.warehouseId,
      warehouseName: r.warehouse?.name || null,
      deliveryDate: r.deliveryDate ? r.deliveryDate.toISOString() : null,
      sourceDocument: r.sourceDocument || null,
      tags: (r.tags || []).map((t: any) => ({
        id: t.tag.id,
        name: t.tag.name,
        colorHex: t.tag.colorHex,
      })),
      status: r.status as SalesOrderStatus,
      invoiceStatus: (r.invoiceStatus || 'NOTHING') as any,
      isLocked: Boolean(r.isLocked),
      lockedAt: r.lockedAt ? r.lockedAt.toISOString() : null,
      lockedById: r.lockedById || null,
      templateId: r.templateId || null,
      templateName: r.template?.name || null,
      quotationDate: r.quotationDate.toISOString(),
      expirationDate: r.expirationDate ? r.expirationDate.toISOString() : null,
      confirmedAt: r.confirmedAt ? r.confirmedAt.toISOString() : null,
      cancelledAt: r.cancelledAt ? r.cancelledAt.toISOString() : null,
      cancelReason: r.cancelReason,
      currencyCode: r.currencyCode,
      subtotal: r.subtotal.toFixed(2),
      discountTotal: r.discountTotal.toFixed(2),
      totalAmount: r.totalAmount.toFixed(2),
      linesCount: r._count.lines,
      version: r.version,
      isSubscription: Boolean(r.isSubscription),
      subscriptionPlanId: r.subscriptionPlanId || null,
      subscriptionPlanName: r.subscriptionPlan?.name || null,
      subscriptionState: r.subscriptionState || null,
      subscriptionStartDate: r.subscriptionStartDate ? r.subscriptionStartDate.toISOString() : null,
      nextInvoiceDate: r.nextInvoiceDate ? r.nextInvoiceDate.toISOString() : null,
      subscriptionEndDate: r.subscriptionEndDate ? r.subscriptionEndDate.toISOString() : null,
      recurringMonthly: r.recurringMonthly != null ? Number(r.recurringMonthly).toFixed(2) : null,
      createdById: r.createdById,
      creatorName: r.createdBy?.fullName || null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  async getDashboardMetrics(
    tenantId: string,
    companyId: string,
    range: { startDate?: string; endDate?: string } = {},
  ): Promise<SalesDashboardMetricsDto> {
    // The counts and amounts follow the report period (by quotation date); the latest-orders list never does
    const recentWhere = { tenantId, companyId };
    const baseWhere: Prisma.SalesOrderWhereInput = { tenantId, companyId };
    if (range.startDate || range.endDate) {
      baseWhere.quotationDate = {};
      if (range.startDate) baseWhere.quotationDate.gte = startOfLocalDay(range.startDate);
      if (range.endDate) baseWhere.quotationDate.lte = endOfLocalDay(range.endDate);
    }

    const [
      totalDraftQuotations,
      totalSentQuotations,
      totalConfirmedOrders,
      totalCancelledOrders,
      confirmedSum,
      sentSum,
      recentRecords,
    ] = await Promise.all([
      this.prisma.salesOrder.count({
        where: { ...baseWhere, status: 'DRAFT' },
      }),
      this.prisma.salesOrder.count({
        where: { ...baseWhere, status: 'SENT' },
      }),
      this.prisma.salesOrder.count({
        where: { ...baseWhere, status: 'CONFIRMED' },
      }),
      this.prisma.salesOrder.count({
        where: { ...baseWhere, status: 'CANCELLED' },
      }),
      this.prisma.salesOrder.aggregate({
        where: { ...baseWhere, status: 'CONFIRMED', currencyCode: 'IDR' }, // no exchange rates
        _sum: { totalAmount: true, taxTotal: true },
      }),
      this.prisma.salesOrder.aggregate({
        where: { ...baseWhere, status: 'SENT', currencyCode: 'IDR' }, // no exchange rates
        _sum: { totalAmount: true, taxTotal: true },
      }),
      this.prisma.salesOrder.findMany({
        where: recentWhere,
        take: 5,
        orderBy: { createdAt: 'desc' },
        include: {
          opportunity: { select: { title: true } },
          createdBy: { select: { fullName: true } },
          _count: { select: { lines: true } },
        },
      }),
    ]);

    const recentOrders: SalesOrderListItemDto[] = recentRecords.map((r) => ({
      id: r.id,
      companyId: r.companyId,
      documentNumber: r.documentNumber,
      customerId: r.customerId,
      customerName: r.customerNameSnapshot,
      opportunityId: r.opportunityId,
      opportunityTitle: r.opportunity?.title || null,
      status: r.status as SalesOrderStatus,
      invoiceStatus: (r.invoiceStatus || 'NOTHING') as any,
      isLocked: Boolean(r.isLocked),
      lockedAt: r.lockedAt ? r.lockedAt.toISOString() : null,
      lockedById: r.lockedById || null,
      templateId: r.templateId || null,
      templateName: null,
      quotationDate: r.quotationDate.toISOString(),
      expirationDate: r.expirationDate ? r.expirationDate.toISOString() : null,
      confirmedAt: r.confirmedAt ? r.confirmedAt.toISOString() : null,
      cancelledAt: r.cancelledAt ? r.cancelledAt.toISOString() : null,
      cancelReason: r.cancelReason,
      currencyCode: r.currencyCode,
      subtotal: r.subtotal.toFixed(2),
      discountTotal: r.discountTotal.toFixed(2),
      totalAmount: r.totalAmount.toFixed(2),
      linesCount: r._count.lines,
      version: r.version,
      createdById: r.createdById,
      creatorName: r.createdBy?.fullName || null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));

    return {
      totalDraftQuotations,
      totalSentQuotations,
      totalConfirmedOrders,
      totalCancelledOrders,
      // Turnover excludes PPN (a tax collected for the state, not revenue)
      totalConfirmedAmount: untaxedSum(confirmedSum._sum),
      totalSentQuotationsAmount: untaxedSum(sentSum._sum),
      recentOrders,
    };
  }

  private mapToDetailDto(order: any, quantities: Map<string, SalesLineQuantities>): SalesOrderDetailDto {
    const lines: SalesOrderLineDto[] = (order.lines || []).map((l: any) => ({
      id: l.id,
      salesOrderId: l.salesOrderId,
      sequence: l.sequence,
      lineType: l.lineType || 'PRODUCT',
      isOptional: Boolean(l.isOptional),
      isDropship: Boolean(l.isDropship),
      supplyRoute: l.supplyRoute ?? null,
      routeId: l.routeId ?? null,
      routeName: l.route?.name ?? null,
      productId: l.productId,
      productNameSnapshot: l.productNameSnapshot,
      productSkuSnapshot: l.productSkuSnapshot,
      description: l.description,
      quantity: l.quantity ? l.quantity.toFixed(4) : '0.0000',
      uomId: l.uomId,
      uomNameSnapshot: l.uomNameSnapshot,
      unitPrice: l.unitPrice ? l.unitPrice.toFixed(2) : '0.00',
      discountPercent: l.discountPercent ? l.discountPercent.toFixed(2) : '0.00',
      subtotal: l.subtotal ? l.subtotal.toFixed(2) : '0.00',
      discountAmount: l.discountAmount ? l.discountAmount.toFixed(2) : '0.00',
      totalAmount: l.totalAmount ? l.totalAmount.toFixed(2) : '0.00',
      costPrice: l.costPrice != null ? Number(l.costPrice).toFixed(2) : '0.00',
      margin: l.margin != null ? Number(l.margin).toFixed(2) : '0.00',
      marginPercent: l.marginPercent != null ? Number(l.marginPercent).toFixed(2) : '0.00',
      ...(l.lineType === 'PRODUCT' ? lineQuantitiesDto(quantities.get(l.id)) : {}),
      ...(l.lineType === 'REWARD' ? { loyaltyProgramId: l.loyaltyProgramId } : {}),
      ...taxedLineDto(l),
      analyticDistribution: readDistribution(l.analyticDistribution),
      createdAt: l.createdAt.toISOString(),
      updatedAt: l.updatedAt.toISOString(),
    }));

    return {
      id: order.id,
      companyId: order.companyId,
      documentNumber: order.documentNumber,
      customerId: order.customerId,
      customerName: order.customerNameSnapshot,
      opportunityId: order.opportunityId,
      opportunityTitle: order.opportunity?.title || null,
      salespersonId: order.salespersonId,
      salespersonName: order.salesperson?.fullName || null,
      teamId: order.teamId,
      teamName: order.team?.name || null,
      customerReference: order.customerReference || null,
      paymentTermId: order.paymentTermId,
      paymentTermName: order.paymentTerm?.name || null,
      priceListId: order.priceListId,
      priceListName: order.priceList?.name || null,
      warehouseId: order.warehouseId,
      warehouseName: order.warehouse?.name || null,
      deliveryDate: order.deliveryDate ? order.deliveryDate.toISOString() : null,
      sourceDocument: order.sourceDocument || null,
      tags: (order.tags || []).map((t: any) => ({
        id: t.tag.id,
        name: t.tag.name,
        colorHex: t.tag.colorHex,
      })),
      status: order.status as SalesOrderStatus,
      invoiceStatus: (order.invoiceStatus || 'NOTHING') as any,
      deliveryStatus: deliveryStatusOf(order.status, order.lines || [], quantities),
      isLocked: Boolean(order.isLocked),
      lockedAt: order.lockedAt ? order.lockedAt.toISOString() : null,
      lockedById: order.lockedById || null,
      lockedBy: order.lockedBy || null,
      templateId: order.templateId || null,
      templateName: order.template?.name || null,
      template: order.template || null,
      quotationDate: order.quotationDate.toISOString(),
      expirationDate: order.expirationDate ? order.expirationDate.toISOString() : null,
      confirmedAt: order.confirmedAt ? order.confirmedAt.toISOString() : null,
      cancelledAt: order.cancelledAt ? order.cancelledAt.toISOString() : null,
      cancelReason: order.cancelReason,
      currencyCode: order.currencyCode,
      subtotal: order.subtotal.toFixed(2),
      discountTotal: order.discountTotal.toFixed(2),
      totalAmount: order.totalAmount.toFixed(2),
      margin: order.margin != null ? Number(order.margin).toFixed(2) : '0.00',
      marginPercent: order.marginPercent != null ? Number(order.marginPercent).toFixed(2) : '0.00',
      ...taxedDocumentDto(order),
      linesCount: lines.length,
      version: order.version,
      isSubscription: Boolean(order.isSubscription),
      subscriptionPlanId: order.subscriptionPlanId || null,
      subscriptionPlanName: order.subscriptionPlan?.name || null,
      subscriptionPlan: order.subscriptionPlan || null,
      subscriptionState: order.subscriptionState || null,
      subscriptionStartDate: order.subscriptionStartDate ? order.subscriptionStartDate.toISOString() : null,
      nextInvoiceDate: order.nextInvoiceDate ? order.nextInvoiceDate.toISOString() : null,
      subscriptionEndDate: order.subscriptionEndDate ? order.subscriptionEndDate.toISOString() : null,
      recurringMonthly: order.recurringMonthly != null ? Number(order.recurringMonthly).toFixed(2) : null,
      closeReasonId: order.closeReasonId || null,
      closeReasonName: order.closeReason?.name || null,
      closeReasonDetail: order.closeReasonDetail || null,
      subscriptionParentId: order.subscriptionParentId || null,
      createdById: order.createdById,
      creatorName: order.createdBy?.fullName || null,
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
      customerAddressSnapshot: order.customerAddressSnapshot,
      customerPhoneSnapshot: order.customerPhoneSnapshot,
      customerEmailSnapshot: order.customerEmailSnapshot,
      invoiceAddressSnapshot: order.invoiceAddressSnapshot || null,
      deliveryAddressSnapshot: order.deliveryAddressSnapshot || null,
      utmCampaignId: order.utmCampaignId || null,
      utmCampaignName: order.utmCampaign?.name || null,
      utmMediumId: order.utmMediumId || null,
      utmMediumName: order.utmMedium?.name || null,
      utmSourceId: order.utmSourceId || null,
      utmSourceName: order.utmSource?.name || null,
      notes: order.notes,
      termsAndConditions: order.termsAndConditions,
      lines,
      customer: order.customer || null,
      opportunity: order.opportunity || null,
      salesperson: order.salesperson || null,
      team: order.team || null,
      paymentTerm: order.paymentTerm || null,
      priceList: order.priceList || null,
      warehouse: order.warehouse || null,
      carrier: order.carrier || null,
      courierServiceName: order.courierServiceName || null,
      utmCampaign: order.utmCampaign || null,
      utmMedium: order.utmMedium || null,
      utmSource: order.utmSource || null,
      creator: order.createdBy || null,
    };

  }

  async findSalesCustomers(
    tenantId: string,
    companyId: string,
    query: {
      search?: string;
      hasOrdersOnly?: boolean;
      page?: number;
      limit?: number;
    },
  ) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const where: Prisma.ContactWhereInput = {
      tenantId,
      companyId,
      isActive: true,
    };

    if (query.hasOrdersOnly) {
      where.salesOrders = { some: { tenantId, companyId, status: { not: 'CANCELLED' } } };
    }

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { email: { contains: query.search, mode: 'insensitive' } },
        { phone: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const [total, contacts] = await Promise.all([
      this.prisma.contact.count({ where }),
      this.prisma.contact.findMany({
        where,
        skip,
        take: limit,
        orderBy: { name: 'asc' },
      }),
    ]);

    const contactIds = contacts.map((c) => c.id);
    const groups =
      contactIds.length > 0
        ? await this.prisma.salesOrder.groupBy({
            by: ['customerId', 'status', 'currencyCode'],
            where: { tenantId, companyId, customerId: { in: contactIds } },
            _count: { _all: true },
            _sum: { totalAmount: true, taxTotal: true },
            _max: { quotationDate: true, createdAt: true },
          })
        : [];

    const statsByCustomer = new Map<
      string,
      { quotationsCount: number; ordersCount: number; totalSpent: Prisma.Decimal; lastOrderDate: Date | null }
    >();
    for (const g of groups) {
      const stat = statsByCustomer.get(g.customerId) ?? {
        quotationsCount: 0,
        ordersCount: 0,
        totalSpent: new Prisma.Decimal(0),
        lastOrderDate: null,
      };
      if (g.status === 'DRAFT' || g.status === 'SENT') {
        stat.quotationsCount += g._count._all;
      } else if (g.status === 'CONFIRMED') {
        stat.ordersCount += g._count._all;
        if (g.currencyCode === 'IDR') stat.totalSpent = stat.totalSpent.add(g._sum.totalAmount ?? 0).sub(g._sum.taxTotal ?? 0);
      }
      if (g.status !== 'CANCELLED') {
        const dt = g._max.quotationDate ?? g._max.createdAt;
        if (dt && (!stat.lastOrderDate || dt > stat.lastOrderDate)) {
          stat.lastOrderDate = dt;
        }
      }
      statsByCustomer.set(g.customerId, stat);
    }

    const data = contacts.map((c) => {
      const stat = statsByCustomer.get(c.id);
      return {
        id: c.id,
        name: c.name,
        email: c.email,
        phone: c.phone,
        type: c.type,
        quotationsCount: stat?.quotationsCount ?? 0,
        ordersCount: stat?.ordersCount ?? 0,
        totalSales: Number((stat?.totalSpent ?? new Prisma.Decimal(0)).toFixed(2)),
        lastOrderDate: stat?.lastOrderDate ? stat.lastOrderDate.toISOString() : null,
        isActive: c.isActive,
      };
    });

    return {
      data,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  async getReportingBreakdown(
    tenantId: string,
    companyId: string,
    query: {
      groupBy?: 'sales' | 'salesperson' | 'product' | 'customer';
      startDate?: string;
      endDate?: string;
    },
  ) {
    const groupBy = query.groupBy || 'sales';
    const baseWhere: Prisma.SalesOrderWhereInput = {
      tenantId,
      companyId,
    };
    if (query.startDate || query.endDate) {
      baseWhere.quotationDate = {};
      if (query.startDate) baseWhere.quotationDate.gte = startOfLocalDay(query.startDate);
      if (query.endDate) baseWhere.quotationDate.lte = endOfLocalDay(query.endDate);
    }
    const ZERO = new Prisma.Decimal(0);
    /** revenue = the untaxed amount, summed as Decimal and handed over as a number with two decimals */
    const untaxed = (total: Prisma.Decimal | null | undefined, tax: Prisma.Decimal | null | undefined) =>
      Number((total ?? ZERO).sub(tax ?? ZERO).toFixed(2));

    if (groupBy === 'salesperson') {
      // The database adds the orders up: one row per salesperson comes back, not every order
      const groups = await this.prisma.salesOrder.groupBy({
        by: ['salespersonId'],
        where: { ...baseWhere, status: 'CONFIRMED', currencyCode: 'IDR' },
        _count: { _all: true },
        _sum: { totalAmount: true, taxTotal: true },
      });
      const ids = groups.map((g) => g.salespersonId).filter((v): v is string => Boolean(v));
      const users = ids.length > 0 ? await this.prisma.user.findMany({ where: { id: { in: ids }, tenantId }, select: { id: true, fullName: true, email: true } }) : [];
      const userById = new Map(users.map((u) => [u.id, u]));

      const rows = groups
        .map((g) => {
          const user = g.salespersonId ? userById.get(g.salespersonId) : undefined;
          const totalRevenue = untaxed(g._sum.totalAmount, g._sum.taxTotal);
          return {
            id: g.salespersonId || 'unassigned',
            name: user?.fullName || 'Unassigned',
            email: user?.email || '-',
            orderCount: g._count._all,
            totalRevenue,
            avgDealSize: g._count._all > 0 ? totalRevenue / g._count._all : 0,
          };
        })
        .sort((a, b) => b.totalRevenue - a.totalRevenue);

      return { groupBy, rows };
    }

    if (groupBy === 'product') {
      // The database adds the lines up: one row per product comes back, not every order line
      const dateSql = this.quotationDateSql(baseWhere);
      const rowsRaw = await this.prisma.$queryRaw<
        { id: string; name: string; sku: string | null; uom: string | null; unitsSold: Prisma.Decimal; revenue: Prisma.Decimal; ordersCount: bigint }[]
      >`
        SELECT COALESCE(l."productId", l."productNameSnapshot", 'unknown') AS id,
               MIN(l."productNameSnapshot") AS name,
               MIN(l."productSkuSnapshot") AS sku,
               MIN(l."uomNameSnapshot") AS uom,
               SUM(l."quantity") AS "unitsSold",
               SUM(CASE WHEN l."taxPriceIncluded" THEN l."totalAmount" - l."taxAmount" ELSE l."totalAmount" END) AS revenue,
               COUNT(DISTINCT l."salesOrderId") AS "ordersCount"
        FROM mod_sales_order_lines l
        JOIN mod_sales_orders o ON o.id = l."salesOrderId"
        WHERE o."tenantId" = ${tenantId} AND o."companyId" = ${companyId}
          AND o."status" = 'CONFIRMED' AND o."currencyCode" = 'IDR'
          AND l."lineType" = 'PRODUCT' AND l."isOptional" = false
          ${dateSql}
        GROUP BY 1
        ORDER BY revenue DESC, id ASC
      `;
      const rows = rowsRaw.map((r) => ({
        id: r.id,
        name: r.name || 'Unknown',
        sku: r.sku || '-',
        uom: r.uom || 'pcs',
        unitsSold: Number(new Prisma.Decimal(r.unitsSold ?? 0).toFixed(4)),
        totalRevenue: Number(new Prisma.Decimal(r.revenue ?? 0).toFixed(2)),
        ordersCount: Number(r.ordersCount),
      }));
      return { groupBy, rows };
    }

    if (groupBy === 'customer') {
      // One row per customer and status comes back from the database (the orders themselves are not read)
      const groups = await this.prisma.salesOrder.groupBy({
        by: ['customerId', 'status', 'currencyCode'],
        where: baseWhere,
        _count: { _all: true },
        _sum: { totalAmount: true, taxTotal: true },
        _max: { quotationDate: true },
      });
      const ids = [...new Set(groups.map((g) => g.customerId))];
      const contacts = ids.length > 0 ? await this.prisma.contact.findMany({ where: { id: { in: ids }, tenantId, companyId }, select: { id: true, name: true, email: true, phone: true } }) : [];
      const contactById = new Map(contacts.map((ct) => [ct.id, ct]));

      const map = new Map<string, { id: string; name: string; email: string; phone: string; quotationCount: number; orderCount: number; revenue: Prisma.Decimal; lastOrderDate: Date | null }>();
      for (const g of groups) {
        const contact = contactById.get(g.customerId);
        const current = map.get(g.customerId) || {
          id: g.customerId,
          name: contact?.name || 'Unknown',
          email: contact?.email || '-',
          phone: contact?.phone || '-',
          quotationCount: 0,
          orderCount: 0,
          revenue: ZERO,
          lastOrderDate: null,
        };
        if (g.status === 'DRAFT' || g.status === 'SENT') current.quotationCount += g._count._all;
        if (g.status === 'CONFIRMED') {
          current.orderCount += g._count._all;
          if (g.currencyCode === 'IDR') current.revenue = current.revenue.add((g._sum.totalAmount ?? ZERO).sub(g._sum.taxTotal ?? ZERO));
        }
        const last = g._max.quotationDate;
        if (last && (!current.lastOrderDate || last > current.lastOrderDate)) current.lastOrderDate = last;
        map.set(g.customerId, current);
      }

      const rows = Array.from(map.values())
        .map((item) => ({
          id: item.id,
          name: item.name,
          email: item.email,
          phone: item.phone,
          quotationCount: item.quotationCount,
          orderCount: item.orderCount,
          totalRevenue: Number(item.revenue.toFixed(2)),
          lastOrderDate: item.lastOrderDate ? item.lastOrderDate.toISOString() : null,
        }))
        .sort((a, b) => b.totalRevenue - a.totalRevenue);
      return { groupBy, rows };
    }

    // Default: 'sales' monthly trend, one row per month straight from the database.
    // The month is the calendar month in the server's time zone (as the report always showed it).
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const rowsRaw = await this.prisma.$queryRaw<{ month: string; quotationCount: bigint; orderCount: bigint; revenue: Prisma.Decimal }[]>`
      SELECT to_char(timezone(${tz}, timezone('UTC', o."quotationDate")), 'YYYY-MM') AS month,
             COUNT(*) FILTER (WHERE o."status" IN ('DRAFT', 'SENT')) AS "quotationCount",
             COUNT(*) FILTER (WHERE o."status" = 'CONFIRMED') AS "orderCount",
             COALESCE(SUM(o."totalAmount" - o."taxTotal") FILTER (WHERE o."status" = 'CONFIRMED' AND o."currencyCode" = 'IDR'), 0) AS revenue
      FROM mod_sales_orders o
      WHERE o."tenantId" = ${tenantId} AND o."companyId" = ${companyId}
        ${this.quotationDateSql(baseWhere)}
      GROUP BY 1
      ORDER BY 1 ASC
    `;
    const rows = rowsRaw.map((m) => ({
      month: m.month,
      quotationCount: Number(m.quotationCount),
      orderCount: Number(m.orderCount),
      revenue: Number(new Prisma.Decimal(m.revenue ?? 0).toFixed(2)),
    }));
    return { groupBy: 'sales', rows };
  }

  /** The quotation-date bounds of a report as raw SQL (empty when the report has no date range) */
  private quotationDateSql(where: Prisma.SalesOrderWhereInput): Prisma.Sql {
    const range = where.quotationDate as { gte?: Date; lte?: Date } | undefined;
    if (!range) return Prisma.empty;
    const parts: Prisma.Sql[] = [];
    if (range.gte) parts.push(Prisma.sql`AND o."quotationDate" >= ${utcTimestamp(range.gte)}`);
    if (range.lte) parts.push(Prisma.sql`AND o."quotationDate" <= ${utcTimestamp(range.lte)}`);
    return parts.length ? Prisma.join(parts, ' ') : Prisma.empty;
  }

}

function untaxedSum(sum: { totalAmount: Prisma.Decimal | null; taxTotal: Prisma.Decimal | null }): string {
  return (sum.totalAmount ?? new Prisma.Decimal(0)).sub(sum.taxTotal ?? new Prisma.Decimal(0)).toFixed(2);
}

const QTY_ZERO = '0.0000';

function lineQuantitiesDto(q: SalesLineQuantities | undefined) {
  return {
    deliveredQuantity: q?.delivered ? q.delivered.toFixed(4) : QTY_ZERO,
    invoicedQuantity: q ? q.invoiced.toFixed(4) : QTY_ZERO,
    returnedQuantity: q?.returned ? q.returned.toFixed(4) : null,
  };
}

/** Odoo delivery_status: only a confirmed order has something to deliver, and only through its stocked, non-optional product lines */
function deliveryStatusOf(
  status: string,
  lines: Array<{ id: string; lineType: string; isOptional: boolean; quantity: Prisma.Decimal }>,
  quantities: Map<string, SalesLineQuantities>,
): SalesOrderDeliveryStatus {
  if (status !== 'CONFIRMED') return 'NOTHING_TO_DELIVER';
  const stocked = lines.filter((l) => l.lineType === 'PRODUCT' && !l.isOptional && quantities.get(l.id)?.delivered != null);
  if (stocked.length === 0) return 'NOTHING_TO_DELIVER';
  const delivered = (l: { id: string }) => quantities.get(l.id)!.delivered!;
  if (stocked.every((l) => delivered(l).lte(0))) return 'TO_DELIVER';
  return stocked.every((l) => delivered(l).gte(l.quantity)) ? 'FULLY_DELIVERED' : 'PARTIALLY_DELIVERED';
}
