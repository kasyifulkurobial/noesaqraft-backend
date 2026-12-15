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
exports.SalesRepository = void 0;
const analytic_distribution_1 = require("../../core/analytics/analytic-distribution");
const common_1 = require("@nestjs/common");
const tax_amounts_1 = require("../../core/taxes/tax-amounts");
const client_1 = require("@prisma/client");
const sorting_1 = require("../../common/sorting");
const sales_sort_1 = require("./sales-sort");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const date_range_1 = require("../../common/date-range");
let SalesRepository = class SalesRepository {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async generateDocumentNumber(tenantId, companyId, year, tx) {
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
    async findById(tenantId, companyId, id) {
        const order = await this.prisma.salesOrder.findFirst({
            where: { id, tenantId, companyId },
            include: {
                lines: {
                    orderBy: { sequence: 'asc' },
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
        if (!order)
            return null;
        return this.mapToDetailDto(order);
    }
    async findMany(tenantId, companyId, query, statusesAllowed) {
        const { status, customerId, opportunityId, salespersonId, teamId, search, startDate, endDate, page = 1, limit = 20, sortBy = 'createdAt', sortOrder = 'desc', } = query;
        const where = {
            tenantId,
            companyId,
        };
        if (statusesAllowed && statusesAllowed.length > 0) {
            where.status = status ? (statusesAllowed.includes(status) ? status : { in: [] }) : { in: statusesAllowed };
        }
        else if (status) {
            where.status = status;
        }
        if (query.invoiceStatus) {
            where.invoiceStatus = query.invoiceStatus;
        }
        if (customerId) {
            where.customerId = customerId;
        }
        if (opportunityId) {
            where.opportunityId = opportunityId;
        }
        else if (query.fromOpportunity === true) {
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
            if (startDate)
                where.quotationDate.gte = (0, date_range_1.startOfLocalDay)(startDate);
            if (endDate)
                where.quotationDate.lte = (0, date_range_1.endOfLocalDay)(endDate);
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
        const skip = (page - 1) * limit;
        const [total, rows] = await Promise.all([
            this.prisma.salesOrder.count({ where }),
            this.prisma.salesOrder.findMany({
                where,
                skip,
                take: limit,
                orderBy: (0, sorting_1.resolveOrderBy)(sortBy, sortOrder, sales_sort_1.SALES_SORT, 'createdAt'),
                include: {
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
        const data = rows.map((r) => ({
            id: r.id,
            companyId: r.companyId,
            documentNumber: r.documentNumber,
            customerId: r.customerId,
            customerName: r.customerNameSnapshot,
            opportunityId: r.opportunityId,
            opportunityTitle: r.opportunity?.title || null,
            salespersonId: r.salespersonId,
            salespersonName: r.salesperson?.fullName || null,
            teamId: r.teamId,
            teamName: r.team?.name || null,
            customerReference: r.customerReference || null,
            paymentTermId: r.paymentTermId,
            paymentTermName: r.paymentTerm?.name || null,
            priceListId: r.priceListId,
            priceListName: r.priceList?.name || null,
            warehouseId: r.warehouseId,
            warehouseName: r.warehouse?.name || null,
            deliveryDate: r.deliveryDate ? r.deliveryDate.toISOString() : null,
            sourceDocument: r.sourceDocument || null,
            tags: (r.tags || []).map((t) => ({
                id: t.tag.id,
                name: t.tag.name,
                colorHex: t.tag.colorHex,
            })),
            status: r.status,
            invoiceStatus: (r.invoiceStatus || 'NOTHING'),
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
    async getDashboardMetrics(tenantId, companyId) {
        const baseWhere = { tenantId, companyId };
        const [totalDraftQuotations, totalSentQuotations, totalConfirmedOrders, totalCancelledOrders, confirmedSum, sentSum, recentRecords,] = await Promise.all([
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
                where: { ...baseWhere, status: 'CONFIRMED' },
                _sum: { totalAmount: true, taxTotal: true },
            }),
            this.prisma.salesOrder.aggregate({
                where: { ...baseWhere, status: 'SENT' },
                _sum: { totalAmount: true, taxTotal: true },
            }),
            this.prisma.salesOrder.findMany({
                where: baseWhere,
                take: 5,
                orderBy: { createdAt: 'desc' },
                include: {
                    opportunity: { select: { title: true } },
                    createdBy: { select: { fullName: true } },
                    _count: { select: { lines: true } },
                },
            }),
        ]);
        const recentOrders = recentRecords.map((r) => ({
            id: r.id,
            companyId: r.companyId,
            documentNumber: r.documentNumber,
            customerId: r.customerId,
            customerName: r.customerNameSnapshot,
            opportunityId: r.opportunityId,
            opportunityTitle: r.opportunity?.title || null,
            status: r.status,
            invoiceStatus: (r.invoiceStatus || 'NOTHING'),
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
            totalConfirmedAmount: untaxedSum(confirmedSum._sum),
            totalSentQuotationsAmount: untaxedSum(sentSum._sum),
            recentOrders,
        };
    }
    mapToDetailDto(order) {
        const lines = (order.lines || []).map((l) => ({
            id: l.id,
            salesOrderId: l.salesOrderId,
            sequence: l.sequence,
            lineType: l.lineType || 'PRODUCT',
            isOptional: Boolean(l.isOptional),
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
            ...(0, tax_amounts_1.taxedLineDto)(l),
            analyticDistribution: (0, analytic_distribution_1.readDistribution)(l.analyticDistribution),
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
            tags: (order.tags || []).map((t) => ({
                id: t.tag.id,
                name: t.tag.name,
                colorHex: t.tag.colorHex,
            })),
            status: order.status,
            invoiceStatus: (order.invoiceStatus || 'NOTHING'),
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
            ...(0, tax_amounts_1.taxedDocumentDto)(order),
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
            utmCampaign: order.utmCampaign || null,
            utmMedium: order.utmMedium || null,
            utmSource: order.utmSource || null,
            creator: order.createdBy || null,
        };
    }
    async findSalesCustomers(tenantId, companyId, query) {
        const page = query.page || 1;
        const limit = query.limit || 20;
        const skip = (page - 1) * limit;
        const where = {
            tenantId,
            companyId,
            isActive: true,
        };
        if (query.hasOrdersOnly) {
            where.salesOrders = { some: { tenantId, companyId } };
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
                include: {
                    salesOrders: {
                        where: { tenantId, companyId },
                        select: {
                            id: true,
                            status: true,
                            totalAmount: true,
                            quotationDate: true,
                            createdAt: true,
                        },
                    },
                },
            }),
        ]);
        const data = contacts.map((c) => {
            const orders = c.salesOrders || [];
            const quotations = orders.filter((o) => o.status === 'DRAFT' || o.status === 'SENT');
            const confirmedOrders = orders.filter((o) => o.status === 'CONFIRMED');
            const totalSpent = confirmedOrders.reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);
            let lastOrderDate = null;
            if (orders.length > 0) {
                const sorted = [...orders].sort((a, b) => new Date(b.quotationDate || b.createdAt).getTime() - new Date(a.quotationDate || a.createdAt).getTime());
                lastOrderDate = (sorted[0].quotationDate || sorted[0].createdAt).toISOString();
            }
            return {
                id: c.id,
                name: c.name,
                email: c.email,
                phone: c.phone,
                type: c.type,
                quotationsCount: quotations.length,
                ordersCount: confirmedOrders.length,
                totalSales: totalSpent,
                lastOrderDate,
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
    async getReportingBreakdown(tenantId, companyId, query) {
        const groupBy = query.groupBy || 'sales';
        const baseWhere = {
            tenantId,
            companyId,
        };
        if (query.startDate || query.endDate) {
            baseWhere.quotationDate = {};
            if (query.startDate)
                baseWhere.quotationDate.gte = (0, date_range_1.startOfLocalDay)(query.startDate);
            if (query.endDate)
                baseWhere.quotationDate.lte = (0, date_range_1.endOfLocalDay)(query.endDate);
        }
        if (groupBy === 'salesperson') {
            const orders = await this.prisma.salesOrder.findMany({
                where: { ...baseWhere, status: 'CONFIRMED' },
                include: {
                    salesperson: { select: { id: true, fullName: true, email: true } },
                },
            });
            const map = new Map();
            for (const o of orders) {
                const key = o.salespersonId || 'unassigned';
                const name = o.salesperson?.fullName || 'Unassigned';
                const email = o.salesperson?.email || '-';
                const current = map.get(key) || { id: key, name, email, orderCount: 0, totalRevenue: 0 };
                current.orderCount += 1;
                current.totalRevenue += Number(o.totalAmount || 0) - Number(o.taxTotal || 0);
                map.set(key, current);
            }
            const rows = Array.from(map.values())
                .map((item) => ({
                ...item,
                avgDealSize: item.orderCount > 0 ? item.totalRevenue / item.orderCount : 0,
            }))
                .sort((a, b) => b.totalRevenue - a.totalRevenue);
            return { groupBy, rows };
        }
        if (groupBy === 'product') {
            const lines = await this.prisma.salesOrderLine.findMany({
                where: {
                    salesOrder: {
                        ...baseWhere,
                        status: 'CONFIRMED',
                    },
                    lineType: 'PRODUCT',
                    isOptional: false,
                },
            });
            const map = new Map();
            for (const l of lines) {
                const key = l.productId || l.productNameSnapshot || 'unknown';
                const name = l.productNameSnapshot || 'Unknown';
                const sku = l.productSkuSnapshot || '-';
                const uom = l.uomNameSnapshot || 'pcs';
                const current = map.get(key) || { id: key, name, sku, uom, unitsSold: 0, totalRevenue: 0, orderIds: new Set() };
                current.unitsSold += Number(l.quantity || 0);
                current.totalRevenue += Number(l.totalAmount || 0) - Number(l.taxAmount || 0);
                current.orderIds.add(l.salesOrderId);
                map.set(key, current);
            }
            const rows = Array.from(map.values())
                .map((item) => ({
                id: item.id,
                name: item.name,
                sku: item.sku,
                uom: item.uom,
                unitsSold: item.unitsSold,
                totalRevenue: item.totalRevenue,
                ordersCount: item.orderIds.size,
            }))
                .sort((a, b) => b.totalRevenue - a.totalRevenue);
            return { groupBy, rows };
        }
        if (groupBy === 'customer') {
            const orders = await this.prisma.salesOrder.findMany({
                where: baseWhere,
                include: {
                    customer: { select: { id: true, name: true, email: true, phone: true } },
                },
                orderBy: { quotationDate: 'desc' },
            });
            const map = new Map();
            for (const o of orders) {
                const key = o.customerId;
                const name = o.customer?.name || o.customerNameSnapshot;
                const email = o.customer?.email || '-';
                const phone = o.customer?.phone || '-';
                const isConfirmed = o.status === 'CONFIRMED';
                const isQuotation = o.status === 'DRAFT' || o.status === 'SENT';
                const current = map.get(key) || {
                    id: key,
                    name,
                    email,
                    phone,
                    quotationCount: 0,
                    orderCount: 0,
                    totalRevenue: 0,
                    lastOrderDate: null,
                };
                if (isQuotation)
                    current.quotationCount += 1;
                if (isConfirmed) {
                    current.orderCount += 1;
                    current.totalRevenue += Number(o.totalAmount || 0) - Number(o.taxTotal || 0);
                }
                if (!current.lastOrderDate) {
                    current.lastOrderDate = (o.quotationDate || o.createdAt).toISOString();
                }
                map.set(key, current);
            }
            const rows = Array.from(map.values()).sort((a, b) => b.totalRevenue - a.totalRevenue);
            return { groupBy, rows };
        }
        const allOrders = await this.prisma.salesOrder.findMany({
            where: baseWhere,
            orderBy: { quotationDate: 'asc' },
        });
        const monthMap = new Map();
        for (const o of allOrders) {
            const d = new Date(o.quotationDate || o.createdAt);
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            const current = monthMap.get(key) || { month: key, quotationCount: 0, orderCount: 0, revenue: 0 };
            if (o.status === 'DRAFT' || o.status === 'SENT') {
                current.quotationCount += 1;
            }
            else if (o.status === 'CONFIRMED') {
                current.orderCount += 1;
                current.revenue += Number(o.totalAmount || 0) - Number(o.taxTotal || 0);
            }
            monthMap.set(key, current);
        }
        const rows = Array.from(monthMap.values());
        return { groupBy: 'sales', rows };
    }
    async findLoyaltyPrograms(tenantId, companyId, query) {
        const where = {
            tenantId,
            companyId,
        };
        if (query?.isActive !== undefined) {
            where.isActive = query.isActive;
        }
        if (query?.programType) {
            where.programType = query.programType;
        }
        if (query?.search) {
            where.OR = [
                { name: { contains: query.search, mode: 'insensitive' } },
                { promoCode: { contains: query.search, mode: 'insensitive' } },
            ];
        }
        const programs = await this.prisma.loyaltyProgram.findMany({
            where,
            orderBy: { createdAt: 'desc' },
        });
        return programs.map((p) => ({
            ...p,
            rewardValue: Number(p.rewardValue),
            minPurchase: Number(p.minPurchase),
        }));
    }
    async createLoyaltyProgram(tenantId, companyId, data) {
        return this.prisma.loyaltyProgram.create({
            data: {
                tenantId,
                companyId,
                name: data.name,
                programType: data.programType,
                rewardType: data.rewardType,
                rewardValue: new client_1.Prisma.Decimal(data.rewardValue),
                minPurchase: new client_1.Prisma.Decimal(data.minPurchase),
                promoCode: data.promoCode?.trim() || null,
                isActive: data.isActive !== undefined ? data.isActive : true,
                startDate: data.startDate ? new Date(data.startDate) : null,
                endDate: data.endDate ? new Date(data.endDate) : null,
            },
        });
    }
    async deleteLoyaltyProgram(tenantId, companyId, id) {
        return this.prisma.loyaltyProgram.deleteMany({
            where: { id, tenantId, companyId },
        });
    }
};
exports.SalesRepository = SalesRepository;
exports.SalesRepository = SalesRepository = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], SalesRepository);
function untaxedSum(sum) {
    return (sum.totalAmount ?? new client_1.Prisma.Decimal(0)).sub(sum.taxTotal ?? new client_1.Prisma.Decimal(0)).toFixed(2);
}
//# sourceMappingURL=sales.repository.js.map