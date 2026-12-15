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
exports.InvoicingPdfService = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const pdf_service_1 = require("../../common/pdf/pdf.service");
const invoices_service_1 = require("./invoices.service");
const payments_service_1 = require("./payments.service");
const company_profile_service_1 = require("../../core/companies/company-profile.service");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const TITLES = {
    CUSTOMER_INVOICE: 'FAKTUR PENJUALAN',
    CUSTOMER_CREDIT_NOTE: 'NOTA KREDIT PELANGGAN',
    VENDOR_BILL: 'TAGIHAN VENDOR',
    VENDOR_CREDIT_NOTE: 'NOTA KREDIT VENDOR',
};
const NOT_TAX_DOCUMENT = 'Dokumen ini bukan Faktur Pajak dan tidak memuat perhitungan PPN/PPh.';
const idDate = (iso) => new Date(iso).toLocaleDateString('id-ID', { year: 'numeric', month: 'long', day: 'numeric' });
let InvoicingPdfService = class InvoicingPdfService {
    prisma;
    pdf;
    invoices;
    payments;
    companyProfile;
    constructor(prisma, pdf, invoices, payments, companyProfile) {
        this.prisma = prisma;
        this.pdf = pdf;
        this.invoices = invoices;
        this.payments = payments;
        this.companyProfile = companyProfile;
    }
    async invoicePdf(actor, id) {
        const inv = await this.invoices.get(actor, id);
        const company = await this.company(actor);
        const isCustomer = inv.documentType.startsWith('CUSTOMER');
        const number = inv.documentNumber ?? 'DRAF';
        const buffer = await this.pdf.generateCommercialDocumentPdf({
            documentType: inv.documentType,
            documentTitle: inv.isDownPayment && inv.documentType === 'CUSTOMER_INVOICE' ? 'FAKTUR UANG MUKA' : TITLES[inv.documentType],
            documentNumber: inv.status === 'DRAFT' ? `${number} (BELUM DIPOSTING)` : inv.status === 'CANCELLED' ? `${number} (DIBATALKAN)` : number,
            date: idDate(inv.invoiceDate),
            validOrArrivalDateLabel: 'Jatuh Tempo',
            validOrArrivalDate: inv.dueDate ? idDate(inv.dueDate) : null,
            company,
            partner: {
                label: isCustomer ? 'Pelanggan' : 'Vendor',
                name: inv.partnerName,
                address: inv.partnerAddressSnapshot,
                reference: inv.vendorReference,
                taxId: (0, core_manifest_1.describeTaxId)(inv.partnerTaxIdTypeSnapshot, inv.partnerTaxIdSnapshot),
            },
            creatorName: inv.createdByName,
            currencyCode: inv.currencyCode,
            lines: inv.lines.map((l) => ({
                sequence: l.sequence,
                productName: l.productNameSnapshot,
                sku: l.productSkuSnapshot,
                description: l.description,
                quantity: Number(l.quantity),
                uom: l.uomNameSnapshot ?? '',
                unitPrice: Number(l.unitPrice),
                discountPercent: Number(l.discountPercent),
                totalAmount: Number(l.totalAmount),
            })),
            subtotal: Number(inv.subtotal),
            discountTotal: Number(inv.discountTotal),
            taxRows: (0, pdf_service_1.taxRowsFor)(inv.lines, inv.untaxedTotal),
            totalAmount: Number(inv.totalAmount),
            summaryRows: inv.status === 'POSTED'
                ? [
                    { label: 'Telah Dibayar / Dikreditkan:', amount: Number(inv.amountPaid) },
                    { label: 'SISA TAGIHAN:', amount: Number(inv.amountDue), bold: true },
                ]
                : [],
            notes: [inv.originDocumentNumber ? `Dokumen sumber: ${inv.originDocumentNumber}` : null, inv.notes].filter(Boolean).join('\n') || null,
            footerNote: NOT_TAX_DOCUMENT,
        });
        return { buffer, filename: `${number.replace(/\//g, '-')}.pdf` };
    }
    async paymentPdf(actor, id) {
        const p = await this.payments.get(actor, id);
        const company = await this.company(actor);
        const active = p.allocations.filter((a) => a.status === 'ACTIVE' || p.status === 'CANCELLED');
        const buffer = await this.pdf.generateCommercialDocumentPdf({
            documentType: 'PAYMENT_RECEIPT',
            documentTitle: p.direction === 'INBOUND' ? 'TANDA TERIMA PEMBAYARAN' : 'BUKTI PENGELUARAN KAS/BANK',
            documentNumber: p.status === 'CANCELLED' ? `${p.paymentNumber} (DIBATALKAN)` : p.paymentNumber,
            date: idDate(p.paymentDate),
            validOrArrivalDateLabel: 'Jurnal',
            validOrArrivalDate: `${p.journalCode} — ${p.journalName}`,
            company,
            partner: { label: p.partnerType === 'CUSTOMER' ? 'Pelanggan' : 'Vendor', name: p.partnerName, reference: p.reference },
            creatorName: p.createdByName,
            currencyCode: 'IDR',
            lines: active.map((a, i) => ({
                sequence: i + 1,
                productName: `Pelunasan ${a.invoiceNumber ?? ''}`.trim(),
                quantity: 1,
                uom: '',
                unitPrice: Number(a.amount),
                discountPercent: 0,
                totalAmount: Number(a.amount),
            })),
            subtotal: Number(p.amount),
            discountTotal: 0,
            totalAmount: Number(p.amount),
            notes: 'Pembayaran tercatat di sistem. Dokumen ini tidak membuktikan dana telah diterima bank (belum direkonsiliasi).',
            footerNote: NOT_TAX_DOCUMENT,
        });
        return { buffer, filename: `${p.paymentNumber.replace(/\//g, '-')}.pdf` };
    }
    async company(actor) {
        const c = await this.companyProfile.documentHeader(actor.tenantId, actor.companyId);
        return { name: c.name, code: c.code, address: c.address, phone: c.phone, email: c.email, npwp: c.npwp, logo: c.logo };
    }
};
exports.InvoicingPdfService = InvoicingPdfService;
exports.InvoicingPdfService = InvoicingPdfService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        pdf_service_1.PdfService,
        invoices_service_1.InvoicesService,
        payments_service_1.PaymentsService,
        company_profile_service_1.CompanyProfileService])
], InvoicingPdfService);
//# sourceMappingURL=invoicing-pdf.service.js.map