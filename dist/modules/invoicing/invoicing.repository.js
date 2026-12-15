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
exports.InvoicingRepository = exports.entryInclude = exports.invoiceRefSelect = void 0;
exports.toRef = toRef;
exports.toEntryDto = toEntryDto;
exports.toWithholdingCertificateDto = toWithholdingCertificateDto;
const date_range_1 = require("../../common/date-range");
const utc_timestamp_1 = require("../../common/sql/utc-timestamp");
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const analytic_distribution_1 = require("../../core/analytics/analytic-distribution");
const tax_amounts_1 = require("../../core/taxes/tax-amounts");
exports.invoiceRefSelect = {
    id: true,
    documentNumber: true,
    documentType: true,
    isDownPayment: true,
    status: true,
    paymentState: true,
    totalAmount: true,
};
const listInclude = {
    partner: { select: { name: true } },
    paymentTerm: { select: { id: true, name: true } },
    salesOrder: { select: { documentNumber: true } },
    purchaseOrder: { select: { documentNumber: true } },
    reversedInvoice: { select: { documentNumber: true } },
};
exports.entryInclude = {
    journal: { select: { code: true } },
    reversedBy: { select: { id: true } },
    lines: {
        orderBy: { sequence: 'asc' },
        include: { account: { select: { code: true, name: true } }, partner: { select: { name: true } } },
    },
};
const allocationInclude = {
    invoice: { select: { documentNumber: true } },
    payment: { select: { paymentNumber: true } },
    creditNote: { select: { documentNumber: true } },
};
const detailInclude = {
    ...listInclude,
    reversedInvoice: { select: exports.invoiceRefSelect },
    creditNotes: { select: exports.invoiceRefSelect, orderBy: { createdAt: 'asc' } },
    createdBy: { select: { fullName: true } },
    lines: {
        orderBy: { sequence: 'asc' },
        include: { downPaymentInvoice: { select: { documentNumber: true } } },
    },
    allocations: { include: allocationInclude, orderBy: { createdAt: 'asc' } },
    appliedCredits: { include: allocationInclude, orderBy: { createdAt: 'asc' } },
    entries: { include: exports.entryInclude, orderBy: { postedAt: 'asc' } },
    withholdingCertificates: { orderBy: { createdAt: 'asc' } },
};
const paymentListInclude = {
    partner: { select: { name: true } },
    journal: { select: { code: true, name: true } },
    allocations: { select: { amount: true, status: true } },
    refunds: { select: { amount: true, status: true } },
    refundOf: { select: { paymentNumber: true } },
};
let InvoicingRepository = class InvoicingRepository {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async generateNumber(tx, tenantId, companyId, sequenceType, prefix, date) {
        const year = (0, date_range_1.jakartaDay)(date).getUTCFullYear();
        const seq = await tx.companyDocumentSequence.upsert({
            where: { companyId_type_year: { companyId, type: sequenceType, year } },
            create: { tenantId, companyId, type: sequenceType, year, lastNumber: 1 },
            update: { lastNumber: { increment: 1 } },
        });
        return `${prefix}/${year}/${String(seq.lastNumber).padStart(6, '0')}`;
    }
    async lockInvoices(tx, tenantId, companyId, ids) {
        if (ids.length === 0)
            return 0;
        const rows = await tx.$queryRaw `
      SELECT id FROM mod_invoicing_invoices
      WHERE id IN (${client_1.Prisma.join(Array.from(new Set(ids)).sort())}) AND "tenantId" = ${tenantId} AND "companyId" = ${companyId}
      ORDER BY id
      FOR UPDATE`;
        return rows.length;
    }
    async lockOrder(tx, table, tenantId, companyId, id) {
        const rows = table === 'sales'
            ? await tx.$queryRaw `
          SELECT status::text AS status FROM mod_sales_orders WHERE id = ${id} AND "tenantId" = ${tenantId} AND "companyId" = ${companyId} FOR UPDATE`
            : await tx.$queryRaw `
          SELECT status::text AS status FROM mod_purchase_orders WHERE id = ${id} AND "tenantId" = ${tenantId} AND "companyId" = ${companyId} FOR UPDATE`;
        return rows[0] ?? null;
    }
    async findDetail(db, tenantId, companyId, id) {
        const inv = await db.invoice.findFirst({ where: { id, tenantId, companyId }, include: detailInclude });
        if (!inv)
            return null;
        return {
            ...this.toListDto(inv),
            partnerAddressSnapshot: inv.partnerAddressSnapshot,
            partnerTaxIdTypeSnapshot: inv.partnerTaxIdTypeSnapshot,
            partnerTaxIdSnapshot: inv.partnerTaxIdSnapshot,
            partnerNitkuSnapshot: inv.partnerNitkuSnapshot,
            taxTransactionCode: inv.taxTransactionCode ?? null,
            taxInvoiceNumber: inv.taxInvoiceNumber,
            efakturExportedAt: inv.efakturExportedAt?.toISOString() ?? null,
            subtotal: inv.subtotal.toFixed(2),
            discountTotal: inv.discountTotal.toFixed(2),
            ...(0, tax_amounts_1.taxedDocumentDto)(inv),
            paymentTermId: inv.paymentTermId ?? null,
            paymentTermName: inv.paymentTerm?.name ?? null,
            paymentTerm: inv.paymentTerm ?? null,
            salesOrderId: inv.salesOrderId,
            purchaseOrderId: inv.purchaseOrderId,
            invoicingBasis: inv.invoicingBasis ?? null,
            reversedInvoice: inv.reversedInvoice ? toRef(inv.reversedInvoice) : null,
            creditNotes: inv.creditNotes.map(toRef),
            notes: inv.notes,
            version: inv.version,
            postedAt: inv.postedAt?.toISOString() ?? null,
            cancelledAt: inv.cancelledAt?.toISOString() ?? null,
            cancelReason: inv.cancelReason,
            createdByName: inv.createdBy?.fullName ?? null,
            lines: inv.lines.map((l) => ({
                id: l.id,
                sequence: l.sequence,
                lineKind: l.lineKind,
                productId: l.productId,
                productNameSnapshot: l.productNameSnapshot,
                productSkuSnapshot: l.productSkuSnapshot,
                description: l.description,
                quantity: l.quantity.toString(),
                uomId: l.uomId,
                uomNameSnapshot: l.uomNameSnapshot,
                unitPrice: l.unitPrice.toFixed(2),
                discountPercent: l.discountPercent.toFixed(2),
                subtotal: l.subtotal.toFixed(2),
                discountAmount: l.discountAmount.toFixed(2),
                totalAmount: l.totalAmount.toFixed(2),
                ...(0, tax_amounts_1.taxedLineDto)(l),
                analyticDistribution: (0, analytic_distribution_1.readDistribution)(l.analyticDistribution),
                salesOrderLineId: l.salesOrderLineId,
                purchaseOrderLineId: l.purchaseOrderLineId,
                downPaymentInvoiceId: l.downPaymentInvoiceId,
                downPaymentInvoiceNumber: l.downPaymentInvoice?.documentNumber ?? null,
            })),
            allocations: inv.allocations.map(toAllocationDto),
            appliedTo: inv.appliedCredits.map(toAllocationDto),
            journalEntries: inv.entries.map(toEntryDto),
            withholdingCertificates: inv.withholdingCertificates.map((c) => toWithholdingCertificateDto(c, inv.documentNumber, inv.documentType)),
        };
    }
    async findMany(tenantId, companyId, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 20;
        const groupTypes = {
            customer: ['CUSTOMER_INVOICE'],
            vendor: ['VENDOR_BILL'],
            credit: ['CUSTOMER_CREDIT_NOTE', 'VENDOR_CREDIT_NOTE'],
        };
        const where = {
            tenantId,
            companyId,
            ...(q.documentType ? { documentType: q.documentType } : q.group ? { documentType: { in: [...groupTypes[q.group]] } } : {}),
            ...(q.status ? { status: q.status } : {}),
            ...(q.paymentState ? { paymentState: q.paymentState, status: 'POSTED' } : {}),
            ...(q.downPayment !== undefined ? { isDownPayment: q.downPayment } : {}),
            ...(q.partnerId ? { partnerId: q.partnerId } : {}),
            ...(q.salesOrderId ? { salesOrderId: q.salesOrderId } : {}),
            ...(q.purchaseOrderId ? { purchaseOrderId: q.purchaseOrderId } : {}),
            ...(q.originInvoiceId ? { reversedInvoiceId: q.originInvoiceId } : {}),
            ...(q.search
                ? {
                    OR: [
                        { documentNumber: { contains: q.search, mode: 'insensitive' } },
                        { partnerNameSnapshot: { contains: q.search, mode: 'insensitive' } },
                        { vendorReference: { contains: q.search, mode: 'insensitive' } },
                        { salesOrder: { documentNumber: { contains: q.search, mode: 'insensitive' } } },
                        { purchaseOrder: { documentNumber: { contains: q.search, mode: 'insensitive' } } },
                    ],
                }
                : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.invoice.count({ where }),
            this.prisma.invoice.findMany({
                where,
                include: listInclude,
                orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }],
                skip: (page - 1) * limit,
                take: limit,
            }),
        ]);
        return { items: rows.map((r) => this.toListDto(r)), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }
    async findPayment(db, tenantId, companyId, id) {
        const p = await db.payment.findFirst({
            where: { id, tenantId, companyId },
            include: {
                ...paymentListInclude,
                createdBy: { select: { fullName: true } },
                allocations: { include: allocationInclude, orderBy: { createdAt: 'asc' } },
                entries: { include: exports.entryInclude, orderBy: { postedAt: 'asc' } },
            },
        });
        if (!p)
            return null;
        return {
            ...toPaymentListDto(p),
            journalId: p.journalId,
            journalName: p.journal.name,
            version: p.version,
            cancelledAt: p.cancelledAt?.toISOString() ?? null,
            cancelReason: p.cancelReason,
            createdByName: p.createdBy?.fullName ?? null,
            allocations: p.allocations.map(toAllocationDto),
            journalEntries: p.entries.map(toEntryDto),
        };
    }
    async findPayments(tenantId, companyId, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 20;
        const where = {
            tenantId,
            companyId,
            ...(q.direction ? { direction: q.direction } : {}),
            ...(q.status ? { status: q.status } : {}),
            ...(q.partnerId ? { partnerId: q.partnerId } : {}),
            ...(q.invoiceId ? { allocations: { some: { invoiceId: q.invoiceId } } } : {}),
            ...(q.unallocated === 'true' ? { status: 'POSTED', id: { in: (await this.unallocatedPayments(this.prisma, tenantId, companyId, {})).map((r) => r.id) } } : {}),
            ...(q.search
                ? { OR: [{ paymentNumber: { contains: q.search, mode: 'insensitive' } }, { reference: { contains: q.search, mode: 'insensitive' } }, { partner: { name: { contains: q.search, mode: 'insensitive' } } }] }
                : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.payment.count({ where }),
            this.prisma.payment.findMany({ where, include: paymentListInclude, orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * limit, take: limit }),
        ]);
        return { items: rows.map(toPaymentListDto), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }
    async unallocatedPayments(db, tenantId, companyId, f) {
        const upTo = f.asOf ? (0, utc_timestamp_1.utcTimestamp)(new Date(f.asOf.getTime() + 86_400_000)) : null;
        const rows = await db.$queryRaw `
      SELECT p.id, p."paymentNumber", p."paymentDate", p."partnerId", p.amount - p."writtenOffAmount" AS amount,
        (SELECT SUM(a.amount) FROM mod_invoicing_allocations a
          WHERE a."paymentId" = p.id AND (a.status = 'ACTIVE' ${upTo ? client_1.Prisma.sql `OR a."updatedAt" >= ${upTo}` : client_1.Prisma.empty})
            -- an allocation made when the payment was registered happened on the payment date; a later one when it was made
            ${upTo ? client_1.Prisma.sql `AND (CASE WHEN a."createdAt" <= p."createdAt" + interval '10 seconds' THEN p."paymentDate" ELSE a."createdAt" END) < ${upTo}` : client_1.Prisma.empty}) AS applied,
        (SELECT SUM(r.amount) FROM mod_invoicing_payments r
          WHERE r."refundOfId" = p.id AND (r.status = 'POSTED' ${upTo ? client_1.Prisma.sql `OR r."cancelledAt" >= ${upTo}` : client_1.Prisma.empty})
            ${upTo ? client_1.Prisma.sql `AND r."paymentDate" < ${upTo}` : client_1.Prisma.empty}) AS refunded
      FROM mod_invoicing_payments p
      WHERE p."tenantId" = ${tenantId} AND p."companyId" = ${companyId} AND p.status = 'POSTED' AND p."refundOfId" IS NULL
        ${f.partnerId ? client_1.Prisma.sql `AND p."partnerId" = ${f.partnerId}` : client_1.Prisma.empty}
        ${f.partnerType ? client_1.Prisma.sql `AND p."partnerType" = ${f.partnerType}` : client_1.Prisma.empty}
        ${f.direction ? client_1.Prisma.sql `AND p.direction = ${f.direction}::"PaymentDirection"` : client_1.Prisma.empty}
        ${f.paymentId ? client_1.Prisma.sql `AND p.id = ${f.paymentId}` : client_1.Prisma.empty}
        ${upTo ? client_1.Prisma.sql `AND p."paymentDate" < ${upTo}` : client_1.Prisma.empty}
      ORDER BY p."paymentDate" ASC, p."createdAt" ASC`;
        return rows
            .map((r) => ({ id: r.id, paymentNumber: r.paymentNumber, paymentDate: r.paymentDate, partnerId: r.partnerId, amount: new client_1.Prisma.Decimal(r.amount), unallocated: new client_1.Prisma.Decimal(r.amount).sub(new client_1.Prisma.Decimal(r.applied ?? 0)).sub(new client_1.Prisma.Decimal(r.refunded ?? 0)) }))
            .filter((r) => r.unallocated.gt(0));
    }
    async recentPayments(tenantId, companyId, take) {
        const rows = await this.prisma.payment.findMany({ where: { tenantId, companyId }, include: paymentListInclude, orderBy: { createdAt: 'desc' }, take });
        return rows.map(toPaymentListDto);
    }
    toListDto(inv) {
        return {
            id: inv.id,
            documentType: inv.documentType,
            documentNumber: inv.documentNumber,
            isDownPayment: inv.isDownPayment,
            status: inv.status,
            paymentState: inv.paymentState,
            partnerId: inv.partnerId,
            partnerName: inv.partnerNameSnapshot,
            paymentTermId: inv.paymentTermId ?? null,
            paymentTermName: inv.paymentTerm?.name ?? null,
            vendorReference: inv.vendorReference,
            invoiceDate: inv.invoiceDate.toISOString(),
            dueDate: inv.dueDate?.toISOString() ?? null,
            currencyCode: inv.currencyCode,
            totalAmount: inv.totalAmount.toFixed(2),
            amountPaid: inv.amountPaid.toFixed(2),
            amountDue: inv.status === 'POSTED' ? inv.totalAmount.sub(inv.amountPaid).toFixed(2) : '0.00',
            originDocumentNumber: inv.salesOrder?.documentNumber ?? inv.purchaseOrder?.documentNumber ?? inv.reversedInvoice?.documentNumber ?? null,
            createdAt: inv.createdAt.toISOString(),
        };
    }
};
exports.InvoicingRepository = InvoicingRepository;
exports.InvoicingRepository = InvoicingRepository = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], InvoicingRepository);
function toRef(r) {
    return { ...r, totalAmount: r.totalAmount.toFixed(2) };
}
function toAllocationDto(a) {
    return {
        id: a.id,
        amount: a.amount.toFixed(2),
        status: a.status,
        createdAt: a.createdAt.toISOString(),
        invoiceId: a.invoiceId,
        invoiceNumber: a.invoice.documentNumber,
        paymentId: a.paymentId,
        paymentNumber: a.payment?.paymentNumber ?? null,
        creditNoteId: a.creditNoteId,
        creditNoteNumber: a.creditNote?.documentNumber ?? null,
    };
}
function toEntryDto(e) {
    return {
        id: e.id,
        entryNumber: e.entryNumber,
        journalCode: e.journal.code,
        date: e.date.toISOString(),
        reference: e.reference,
        totalDebit: e.totalDebit.toFixed(2),
        totalCredit: e.totalCredit.toFixed(2),
        reversalOfId: e.reversalOfId,
        isReversed: Boolean(e.reversedBy),
        lines: e.lines.map((l) => ({
            accountCode: l.account.code,
            accountName: l.account.name,
            partnerName: l.partner?.name ?? null,
            label: l.label,
            debit: l.debit.toFixed(2),
            credit: l.credit.toFixed(2),
        })),
    };
}
function toPaymentListDto(p) {
    return {
        id: p.id,
        paymentNumber: p.paymentNumber,
        direction: p.direction,
        partnerType: p.partnerType,
        partnerId: p.partnerId,
        partnerName: p.partner.name,
        journalCode: p.journal.code,
        method: p.method,
        paymentDate: p.paymentDate.toISOString(),
        amount: p.amount.toFixed(2),
        unallocatedAmount: p.status === 'POSTED' ? unallocatedOf(p).toFixed(2) : '0.00',
        refundedAmount: refundedOf(p).toFixed(2),
        refundOfId: p.refundOfId,
        refundOfNumber: p.refundOf?.paymentNumber ?? null,
        reference: p.reference,
        status: p.status,
        createdAt: p.createdAt.toISOString(),
    };
}
function refundedOf(p) {
    return p.refunds.filter((r) => r.status === 'POSTED').reduce((s, r) => s.add(r.amount), new client_1.Prisma.Decimal(0));
}
function unallocatedOf(p) {
    if (p.refundOfId)
        return new client_1.Prisma.Decimal(0);
    const applied = p.allocations.filter((a) => a.status === 'ACTIVE').reduce((s, a) => s.add(a.amount), new client_1.Prisma.Decimal(0));
    const rest = p.amount.sub(applied).sub(refundedOf(p)).sub(p.writtenOffAmount);
    return rest.isNegative() ? new client_1.Prisma.Decimal(0) : rest;
}
function toWithholdingCertificateDto(c, invoiceNumber, invoiceDocumentType) {
    return {
        id: c.id,
        correctsCertificateId: c.correctsCertificateId ?? null,
        companyId: c.companyId,
        invoiceId: c.invoiceId,
        invoiceNumber,
        invoiceDocumentType,
        direction: c.direction,
        status: c.status,
        certificateNumber: c.certificateNumber,
        certificateDate: c.certificateDate.toISOString(),
        withholdingTaxCodeId: c.withholdingTaxCodeId,
        taxType: c.taxType,
        taxObjectCode: c.taxObjectCode,
        taxNameSnapshot: c.taxNameSnapshot,
        partnerId: c.partnerId,
        partnerNameSnapshot: c.partnerNameSnapshot,
        partnerTaxIdTypeSnapshot: c.partnerTaxIdTypeSnapshot,
        partnerTaxIdSnapshot: c.partnerTaxIdSnapshot,
        partnerNitkuSnapshot: c.partnerNitkuSnapshot,
        grossAmount: c.grossAmount.toFixed(2),
        taxRate: c.taxRate.toFixed(2),
        taxAmount: c.taxAmount.toFixed(2),
        ntpn: c.ntpn,
        settledAt: c.settledAt?.toISOString() ?? null,
        reportedPeriod: c.reportedPeriod,
        notes: c.notes,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
    };
}
//# sourceMappingURL=invoicing.repository.js.map