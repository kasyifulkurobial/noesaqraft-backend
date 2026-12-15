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
exports.PosReportsService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const company_profile_service_1 = require("../../core/companies/company-profile.service");
const pdf_service_1 = require("../../common/pdf/pdf.service");
const invoicing_constants_1 = require("../invoicing/invoicing.constants");
const accounting_constants_1 = require("../accounting/accounting.constants");
const pos_config_service_1 = require("./pos-config.service");
const pos_orders_service_1 = require("./pos-orders.service");
const pos_sessions_service_1 = require("./pos-sessions.service");
const pos_constants_1 = require("./pos.constants");
const d2 = (v) => (v ?? invoicing_constants_1.ZERO).toFixed(2);
let PosReportsService = class PosReportsService {
    prisma;
    pdf;
    config;
    orders;
    companyProfile;
    constructor(prisma, pdf, config, orders, companyProfile) {
        this.prisma = prisma;
        this.pdf = pdf;
        this.config = config;
        this.orders = orders;
        this.companyProfile = companyProfile;
    }
    async overview(actor) {
        const today = (0, pos_constants_1.localDay)();
        const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
        const [sales, openSessions, pending, registers] = await Promise.all([
            this.prisma.posOrder.aggregate({
                where: { ...scope, status: { in: [...pos_sessions_service_1.SETTLED_STATUSES] }, completedAt: { gte: (0, pos_constants_1.localDayStart)(today), lt: (0, pos_constants_1.localDayStart)((0, pos_constants_1.addDays)(today, 1)) } },
                _sum: { totalAmount: true, taxTotal: true },
                _count: { _all: true },
            }),
            this.prisma.posSession.count({ where: { ...scope, status: { in: ['OPEN', 'CLOSING'] } } }),
            this.prisma.posOrder.count({ where: { ...scope, status: 'DRAFT' } }),
            this.config.registers(actor, false),
        ]);
        return { todayNetSales: untaxed(sales._sum), todayOrders: sales._count._all, openSessions, pendingVerifications: pending, registers };
    }
    async payments(actor, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 20;
        const where = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            order: { status: { not: 'CANCELLED' }, ...(q.sessionId ? { sessionId: q.sessionId } : {}) },
            ...(q.methodType ? { methodType: q.methodType } : {}),
            ...(q.verificationStatus ? { verificationStatus: q.verificationStatus } : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.posPayment.count({ where }),
            this.prisma.posPayment.findMany({
                where,
                include: { verifiedBy: { select: { fullName: true } }, order: { select: { orderNumber: true } } },
                orderBy: { createdAt: 'desc' },
                skip: (page - 1) * limit,
                take: limit,
            }),
        ]);
        return { items: rows.map((p) => (0, pos_orders_service_1.toPaymentDto)(p, p.order.orderNumber)), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }
    async report(actor, q) {
        const dateTo = q.dateTo?.slice(0, 10) ?? (0, pos_constants_1.localDay)();
        const dateFrom = q.dateFrom?.slice(0, 10) ?? `${dateTo.slice(0, 8)}01`;
        const from = (0, pos_constants_1.localDayStart)(dateFrom);
        const to = (0, pos_constants_1.localDayStart)((0, pos_constants_1.addDays)(dateTo, 1));
        const scope = { tenantId: actor.tenantId, companyId: actor.companyId, ...(q.registerId ? { registerId: q.registerId } : {}) };
        const orderWhere = { ...scope, status: { in: [...pos_sessions_service_1.SETTLED_STATUSES] }, completedAt: { gte: from, lt: to } };
        const refundWhere = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            createdAt: { gte: from, lt: to },
            ...(q.registerId ? { order: { registerId: q.registerId } } : {}),
        };
        const register = q.registerId ? client_1.Prisma.sql `AND o."registerId" = ${q.registerId}` : client_1.Prisma.empty;
        const refundRegister = q.registerId ? client_1.Prisma.sql `AND o."registerId" = ${q.registerId}` : client_1.Prisma.empty;
        const [totals, refunds, byRegister, byCashier, byProduct, byMethod, salesByDay, refundsByDay, sessions, registers, users] = await Promise.all([
            this.prisma.posOrder.aggregate({ where: orderWhere, _sum: { subtotal: true, discountTotal: true, totalAmount: true, taxTotal: true }, _count: { _all: true } }),
            this.prisma.posRefund.aggregate({ where: refundWhere, _sum: { amount: true, taxAmount: true } }),
            this.prisma.posOrder.groupBy({ by: ['registerId'], where: orderWhere, _sum: { totalAmount: true, taxTotal: true }, _count: { _all: true } }),
            this.prisma.posOrder.groupBy({ by: ['createdById'], where: orderWhere, _sum: { totalAmount: true, taxTotal: true }, _count: { _all: true } }),
            this.prisma.posOrderLine.groupBy({
                by: ['productId', 'productNameSnapshot', 'taxPriceIncluded'],
                where: { order: orderWhere },
                _sum: { quantity: true, refundedQuantity: true, totalAmount: true, taxAmount: true },
                orderBy: { _sum: { totalAmount: 'desc' } },
                take: 100,
            }),
            this.prisma.posPayment.groupBy({ by: ['methodName', 'methodType'], where: { verificationStatus: 'VERIFIED', order: orderWhere }, _sum: { amount: true }, orderBy: { methodName: 'asc' } }),
            this.prisma.$queryRaw `
        SELECT to_char((o."completedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${pos_constants_1.BUSINESS_TZ}, 'YYYY-MM-DD') AS day, COUNT(*)::bigint AS n, SUM(o."totalAmount" - o."taxTotal") AS net
        FROM mod_pos_orders o
        WHERE o."companyId" = ${actor.companyId} AND o."tenantId" = ${actor.tenantId}
          AND o.status::text IN ('COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED')
          AND o."completedAt" >= ${(0, accounting_constants_1.utcTimestamp)(from)} AND o."completedAt" < ${(0, accounting_constants_1.utcTimestamp)(to)} ${register}
        GROUP BY 1 ORDER BY 1`,
            this.prisma.$queryRaw `
        SELECT to_char((r."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${pos_constants_1.BUSINESS_TZ}, 'YYYY-MM-DD') AS day, SUM(r.amount - r."taxAmount") AS amount
        FROM mod_pos_refunds r JOIN mod_pos_orders o ON o.id = r."orderId"
        WHERE r."companyId" = ${actor.companyId} AND r."tenantId" = ${actor.tenantId}
          AND r."createdAt" >= ${(0, accounting_constants_1.utcTimestamp)(from)} AND r."createdAt" < ${(0, accounting_constants_1.utcTimestamp)(to)} ${refundRegister}
        GROUP BY 1 ORDER BY 1`,
            this.prisma.posSession.findMany({
                where: { ...scope, status: 'CLOSED', closedAt: { gte: from, lt: to } },
                include: { register: { select: { name: true } } },
                orderBy: { closedAt: 'asc' },
            }),
            this.prisma.posRegister.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true, name: true } }),
            this.prisma.user.findMany({ where: { tenantId: actor.tenantId }, select: { id: true, fullName: true } }),
        ]);
        const net = (totals._sum.totalAmount ?? invoicing_constants_1.ZERO).sub(totals._sum.taxTotal ?? invoicing_constants_1.ZERO);
        const refundTotal = (refunds._sum.amount ?? invoicing_constants_1.ZERO).sub(refunds._sum.taxAmount ?? invoicing_constants_1.ZERO);
        const taxes = (totals._sum.taxTotal ?? invoicing_constants_1.ZERO).sub(refunds._sum.taxAmount ?? invoicing_constants_1.ZERO);
        const products = new Map();
        for (const r of byProduct) {
            const p = products.get(r.productId) ?? { productId: r.productId, productName: r.productNameSnapshot, quantity: invoicing_constants_1.ZERO, refundedQuantity: invoicing_constants_1.ZERO, net: invoicing_constants_1.ZERO };
            p.quantity = p.quantity.add(r._sum.quantity ?? invoicing_constants_1.ZERO);
            p.refundedQuantity = p.refundedQuantity.add(r._sum.refundedQuantity ?? invoicing_constants_1.ZERO);
            p.net = p.net.add((r._sum.totalAmount ?? invoicing_constants_1.ZERO).sub(r.taxPriceIncluded ? (r._sum.taxAmount ?? invoicing_constants_1.ZERO) : invoicing_constants_1.ZERO));
            products.set(r.productId, p);
        }
        const days = new Map();
        for (const r of salesByDay)
            days.set(r.day, { day: r.day, orderCount: Number(r.n), netSales: new client_1.Prisma.Decimal(r.net ?? 0), refunds: invoicing_constants_1.ZERO });
        for (const r of refundsByDay) {
            const d = days.get(r.day) ?? { day: r.day, orderCount: 0, netSales: invoicing_constants_1.ZERO, refunds: invoicing_constants_1.ZERO };
            d.refunds = new client_1.Prisma.Decimal(r.amount ?? 0);
            days.set(r.day, d);
        }
        return {
            dateFrom,
            dateTo,
            timezone: pos_constants_1.BUSINESS_TZ,
            totals: {
                orderCount: totals._count._all,
                grossSales: d2(totals._sum.subtotal),
                discounts: d2(totals._sum.discountTotal),
                netSales: net.toFixed(2),
                taxes: taxes.toFixed(2),
                refunds: refundTotal.toFixed(2),
                netAfterRefunds: net.sub(refundTotal).toFixed(2),
            },
            byDay: Array.from(days.values())
                .sort((a, b) => a.day.localeCompare(b.day))
                .map((d) => ({ day: d.day, orderCount: d.orderCount, netSales: d.netSales.toFixed(2), refunds: d.refunds.toFixed(2) })),
            byRegister: byRegister.map((r) => ({ registerId: r.registerId, registerName: registers.find((x) => x.id === r.registerId)?.name ?? '—', orderCount: r._count._all, netSales: untaxed(r._sum) })),
            byCashier: byCashier.map((r) => ({ userId: r.createdById, cashierName: users.find((u) => u.id === r.createdById)?.fullName ?? 'Unknown', orderCount: r._count._all, netSales: untaxed(r._sum) })),
            byProduct: Array.from(products.values())
                .sort((a, b) => b.net.comparedTo(a.net))
                .slice(0, 50)
                .map((p) => ({ productId: p.productId, productName: p.productName, quantity: p.quantity.toFixed(4), refundedQuantity: p.refundedQuantity.toFixed(4), netSales: p.net.toFixed(2) })),
            byPaymentMethod: byMethod.map((m) => ({ methodName: m.methodName, methodType: m.methodType, amount: d2(m._sum.amount) })),
            sessions: sessions.map((s) => ({
                sessionId: s.id,
                sessionNumber: s.sessionNumber,
                registerName: s.register.name,
                closedAt: s.closedAt?.toISOString() ?? null,
                expectedCash: s.expectedCash?.toFixed(2) ?? null,
                countedCash: s.countedCash?.toFixed(2) ?? null,
                cashDifference: s.cashDifference?.toFixed(2) ?? null,
            })),
        };
    }
    async relatedCount(actor, link) {
        const count = await this.prisma.posOrder.count({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                status: { not: 'CANCELLED' },
                ...(link.customerId ? { customerId: link.customerId } : {}),
                ...(link.productId ? { lines: { some: { productId: link.productId } } } : {}),
            },
        });
        return { count };
    }
    async receiptPdf(actor, orderId) {
        const o = await this.orders.get(actor, orderId);
        if (!o.orderNumber)
            throw new common_1.NotFoundException('A receipt is available only for completed orders');
        const c = await this.companyProfile.documentHeader(actor.tenantId, actor.companyId);
        const company = { name: c.name, code: c.code, address: c.address, phone: c.phone, email: c.email, npwp: c.isPkp ? c.npwp : null, logo: c.logo };
        const at = new Date(o.completedAt ?? o.createdAt).toLocaleString('id-ID', { timeZone: pos_constants_1.BUSINESS_TZ, dateStyle: 'long', timeStyle: 'short' });
        const buffer = await this.pdf.generateCommercialDocumentPdf({
            documentType: 'POS_RECEIPT',
            documentTitle: 'STRUK PENJUALAN',
            documentNumber: o.orderNumber,
            date: at,
            validOrArrivalDateLabel: 'Kasir',
            validOrArrivalDate: `${o.registerName} · ${o.cashierName ?? '—'}`,
            company,
            partner: { label: 'Pelanggan', name: o.customerName ?? 'Pelanggan umum' },
            creatorName: o.cashierName,
            currencyCode: o.currencyCode,
            lines: o.lines.map((l) => ({
                sequence: l.sequence,
                productName: l.productName,
                sku: l.productSku,
                quantity: Number(l.quantity),
                uom: l.uomName,
                unitPrice: Number(l.unitPrice),
                discountPercent: Number(l.discountPercent),
                totalAmount: Number(l.totalAmount),
            })),
            subtotal: Number(o.subtotal),
            discountTotal: Number(o.discountTotal),
            taxRows: (0, pdf_service_1.taxRowsFor)(o.lines, o.untaxedTotal),
            totalAmount: Number(o.totalAmount),
            summaryRows: [
                ...(Number(o.roundingAmount) ? [{ label: 'Pembulatan', amount: Number(o.roundingAmount) }, { label: 'Total dibayar', amount: Number(o.paidAmount), bold: true }] : []),
                ...o.payments.map((p) => ({ label: `${p.methodName}${p.tenderedAmount ? ' (diterima)' : ''}`, amount: Number(p.tenderedAmount ?? p.amount) })),
                ...(Number(o.changeAmount) > 0 ? [{ label: 'Kembalian', amount: Number(o.changeAmount) }] : []),
                ...(Number(o.refundedAmount) > 0 ? [{ label: 'Diretur', amount: Number(o.refundedAmount), bold: true }] : []),
            ],
            footerNote: 'Struk ini bukan Faktur Pajak.',
        });
        return { buffer, filename: `${o.orderNumber.replace(/\//g, '-')}.pdf` };
    }
};
exports.PosReportsService = PosReportsService;
exports.PosReportsService = PosReportsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        pdf_service_1.PdfService,
        pos_config_service_1.PosConfigService,
        pos_orders_service_1.PosOrdersService,
        company_profile_service_1.CompanyProfileService])
], PosReportsService);
function untaxed(sum) {
    return (sum.totalAmount ?? invoicing_constants_1.ZERO).sub(sum.taxTotal ?? invoicing_constants_1.ZERO).toFixed(2);
}
//# sourceMappingURL=pos-reports.service.js.map