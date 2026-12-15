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
exports.EfakturService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const invoicing_constants_1 = require("./invoicing.constants");
const coretax_xml_1 = require("./coretax-xml");
const TZ = 'Asia/Jakarta';
const CORETAX_START = '2025-01-01';
const MAX_PER_FILE = 1000;
const BUYER_COUNTRY = 'IND';
const NO_TIN = '0000000000000000';
const invoiceInclude = {
    lines: { orderBy: { sequence: 'asc' }, include: { uom: { select: { coretaxUnitCode: true } } } },
    partner: { select: { email: true } },
    creditNotes: { where: { status: 'POSTED' }, select: { id: true } },
};
const localDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
let EfakturService = class EfakturService {
    prisma;
    audit;
    constructor(prisma, audit) {
        this.prisma = prisma;
        this.audit = audit;
    }
    async list(actor, from, to) {
        const range = this.range(from, to);
        const [seller, invoices] = await Promise.all([
            this.seller(actor),
            this.prisma.invoice.findMany({
                where: { ...this.scope(actor), invoiceDate: { gte: range.start, lt: range.end } },
                include: invoiceInclude,
                orderBy: [{ invoiceDate: 'asc' }, { documentNumber: 'asc' }],
            }),
        ]);
        return { from: range.from, to: range.to, rows: invoices.map((inv) => this.row(inv, seller)) };
    }
    async exportXml(actor, invoiceIds) {
        const ids = [...new Set(invoiceIds)];
        if (ids.length === 0)
            throw new common_1.BadRequestException('Select at least one invoice to export');
        if (ids.length > MAX_PER_FILE)
            throw new common_1.BadRequestException(`One import file holds at most ${MAX_PER_FILE} invoices`);
        const seller = await this.seller(actor);
        const invoices = await this.prisma.invoice.findMany({
            where: { ...this.scope(actor), id: { in: ids } },
            include: invoiceInclude,
            orderBy: [{ invoiceDate: 'asc' }, { documentNumber: 'asc' }],
        });
        if (invoices.length !== ids.length)
            throw new common_1.NotFoundException('Some invoices were not found, are not posted, or carry no PPN');
        const problems = [];
        for (const inv of invoices) {
            const errors = this.issues(inv, seller).filter((i) => i.level === 'error');
            if (inv.taxInvoiceNumber)
                errors.push({ level: 'error', message: 'Already has an NSFP from Coretax' });
            for (const e of errors)
                problems.push(`${inv.documentNumber}: ${e.message}`);
        }
        if (problems.length)
            throw new common_1.BadRequestException(`The invoices cannot be exported yet. ${problems.join('; ')}`);
        const xml = (0, coretax_xml_1.buildTaxInvoiceBulk)(seller.npwp, invoices.map((inv) => this.toCoretax(inv, seller)));
        const exportedAt = new Date();
        await this.prisma.$transaction(async (tx) => {
            const stamped = await tx.invoice.updateMany({ where: { id: { in: ids }, ...this.scope(actor) }, data: { efakturExportedAt: exportedAt } });
            if (stamped.count !== ids.length)
                throw new common_1.ConflictException('An invoice was changed or cancelled while the file was prepared. Select the invoices again.');
        });
        await this.audit.log({
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            userId: actor.userId,
            action: 'EFAKTUR_EXPORTED',
            entity: 'Invoice',
            entityId: null,
            payload: { count: invoices.length, documentNumbers: invoices.map((i) => i.documentNumber) },
        });
        const stamp = exportedAt.toISOString().slice(0, 16).replace(/\D/g, '');
        return { filename: `efaktur-coretax-${seller.npwp}-${stamp}.xml`, xml, count: invoices.length };
    }
    async update(actor, id, dto) {
        const inv = await this.prisma.invoice.findFirst({ where: { ...this.scope(actor), id }, include: invoiceInclude });
        if (!inv)
            throw new common_1.NotFoundException('Posted customer invoice with PPN not found');
        const data = {};
        if (dto.transactionCode !== undefined && dto.transactionCode !== inv.taxTransactionCode) {
            if (inv.taxInvoiceNumber)
                throw new common_1.BadRequestException('The transaction code cannot be changed once the NSFP is recorded');
            data.taxTransactionCode = dto.transactionCode;
        }
        if (dto.taxInvoiceNumber !== undefined) {
            if (dto.taxInvoiceNumber === null || dto.taxInvoiceNumber.trim() === '')
                data.taxInvoiceNumber = null;
            else {
                const nsfp = (0, core_manifest_1.normalizeTaxInvoiceNumber)(dto.taxInvoiceNumber);
                if (!nsfp)
                    throw new common_1.BadRequestException('The NSFP must be the 17 digits from Coretax');
                data.taxInvoiceNumber = nsfp;
            }
        }
        if (Object.keys(data).length === 0)
            return this.row(inv, await this.seller(actor));
        try {
            await this.prisma.$transaction(async (tx) => {
                const written = await tx.invoice.updateMany({ where: { ...this.scope(actor), id: inv.id }, data });
                if (written.count === 0)
                    throw new common_1.ConflictException('This invoice was changed or cancelled by someone else. Reload and try again');
                await this.audit.logIn(tx, {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    userId: actor.userId,
                    action: 'INVOICE_EFAKTUR_UPDATED',
                    entity: 'Invoice',
                    entityId: inv.id,
                    payload: { documentNumber: inv.documentNumber, ...(0, audit_service_1.changesOf)({ taxInvoiceNumber: inv.taxInvoiceNumber, taxTransactionCode: inv.taxTransactionCode }, data, ['taxInvoiceNumber', 'taxTransactionCode']) },
                });
            });
        }
        catch (e) {
            if (e instanceof client_1.Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
                throw new common_1.ConflictException('This NSFP is already recorded on another invoice');
            throw e;
        }
        const fresh = await this.prisma.invoice.findUniqueOrThrow({ where: { id: inv.id }, include: invoiceInclude });
        return this.row(fresh, await this.seller(actor));
    }
    scope(actor) {
        return { tenantId: actor.tenantId, companyId: actor.companyId, documentType: 'CUSTOMER_INVOICE', status: 'POSTED', taxTotal: { gt: 0 } };
    }
    async seller(actor) {
        const c = await this.prisma.company.findFirstOrThrow({ where: { id: actor.companyId, tenantId: actor.tenantId }, select: { npwp: true, nitku: true, isPkp: true } });
        return c;
    }
    range(from, to) {
        const valid = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined);
        const today = localDate(new Date());
        const f = valid(from) ?? `${today.slice(0, 7)}-01`;
        const t = valid(to) ?? today;
        if (t < f)
            throw new common_1.BadRequestException('The end date cannot be before the start date');
        const start = new Date(`${f}T00:00:00+07:00`);
        const end = new Date(new Date(`${t}T00:00:00+07:00`).getTime() + 86_400_000);
        return { from: f, to: t, start, end };
    }
    transactionCode(inv) {
        return inv.taxTransactionCode ?? (0, core_manifest_1.defaultTransactionCode)(inv.lines.filter((l) => l.taxCodeId));
    }
    row(inv, seller) {
        const issues = this.issues(inv, seller);
        const state = inv.taxInvoiceNumber ? 'NUMBERED' : issues.some((i) => i.level === 'error') ? 'BLOCKED' : inv.efakturExportedAt ? 'EXPORTED' : 'READY';
        return {
            invoiceId: inv.id,
            documentNumber: inv.documentNumber,
            invoiceDate: inv.invoiceDate.toISOString(),
            partnerName: inv.partnerNameSnapshot,
            untaxedAmount: inv.totalAmount.add(inv.withholdingTaxTotal).sub(inv.taxTotal).toFixed(2),
            taxTotal: inv.taxTotal.toFixed(2),
            totalAmount: inv.totalAmount.toFixed(2),
            transactionCode: this.transactionCode(inv),
            taxInvoiceNumber: inv.taxInvoiceNumber,
            exportedAt: inv.efakturExportedAt?.toISOString() ?? null,
            state,
            issues,
        };
    }
    issues(inv, seller) {
        const out = [];
        const error = (message) => out.push({ level: 'error', message });
        const warn = (message) => out.push({ level: 'warning', message });
        if (!seller.isPkp || !seller.npwp)
            error('The company is not a PKP with an NPWP');
        else if (!seller.nitku)
            warn('The company NITKU is empty; NPWP + 000000 (head office) is used');
        if (inv.currencyCode !== 'IDR')
            error('Export does not support invoices in a foreign currency yet');
        if (localDate(inv.invoiceDate) < CORETAX_START)
            error('The invoice date is before Coretax took effect (1 January 2025)');
        const type = inv.partnerTaxIdTypeSnapshot;
        if (!type || !inv.partnerTaxIdSnapshot)
            error('The buyer tax identity (NPWP/NIK) is not recorded on the invoice');
        else if (type === 'PASSPORT')
            error('Export does not support buyers with a passport yet; create the invoice directly in Coretax');
        else {
            if (type !== 'NPWP' && !inv.partnerAddressSnapshot?.trim())
                error('A buyer address is required for buyers without an NPWP');
            if ((type === 'NPWP' || type === 'NIK') && !inv.partnerNitkuSnapshot)
                warn('The buyer NITKU is empty; NPWP/NIK + 000000 is used');
        }
        if (inv.lines.some((l) => l.lineKind === 'DOWN_PAYMENT_DEDUCTION')) {
            error('Export does not support final invoices with a down payment deduction yet; create the final invoice in Coretax');
        }
        const taxed = inv.lines.filter((l) => l.taxCodeId);
        if (taxed.some((l) => !l.quantity.gt(0) || !(0, invoicing_constants_1.lineUntaxed)(l).gt(0)))
            error('A line with PPN has a zero or negative quantity or amount');
        const code = this.transactionCode(inv);
        const fullBase = (l) => l.taxDppNumerator === l.taxDppDenominator;
        if (code === '04' && taxed.some(fullBase))
            error('Code 04 is only for lines with a DPP (other value); choose another code or split the invoice');
        if (code === '01' && taxed.some((l) => !fullBase(l)))
            error('Code 01 is for a full DPP; lines with a DPP (other value) use code 04');
        if (taxed.length < inv.lines.length && !out.some((i) => i.level === 'error'))
            warn('Lines without PPN are not included in the e-Faktur');
        if (taxed.some((l) => !l.uom?.coretaxUnitCode))
            warn('A unit has no Coretax code; UM.0033 (Lainnya) is used');
        if (inv.creditNotes.length)
            warn('There is a credit note; the buyer records the return in Coretax or the invoice is replaced');
        if (inv.efakturExportedAt && !inv.taxInvoiceNumber)
            warn('Already exported; uploading again can duplicate the invoice in Coretax');
        return out;
    }
    toCoretax(inv, seller) {
        const type = inv.partnerTaxIdTypeSnapshot;
        const id = inv.partnerTaxIdSnapshot;
        const asTin = type === 'NPWP' || type === 'NIK';
        return {
            date: localDate(inv.invoiceDate),
            trxCode: this.transactionCode(inv),
            refDesc: inv.documentNumber ?? '',
            sellerIdtku: seller.nitku ?? `${seller.npwp}000000`,
            buyerTin: asTin ? id : NO_TIN,
            buyerDocument: asTin ? 'TIN' : 'Other ID',
            buyerCountry: BUYER_COUNTRY,
            buyerDocumentNumber: asTin ? '' : id,
            buyerName: inv.partnerNameSnapshot,
            buyerAddress: (inv.partnerAddressSnapshot ?? '').replace(/\s*\n\s*/g, ', '),
            buyerEmail: inv.partner.email ?? '',
            buyerIdtku: asTin ? (inv.partnerNitkuSnapshot ?? `${id}000000`) : '000000',
            lines: inv.lines.filter((l) => l.taxCodeId).map((l) => this.toGoodService(l)),
        };
    }
    toGoodService(l) {
        const untaxed = (0, invoicing_constants_1.lineUntaxed)(l);
        let price = l.unitPrice;
        let discount = l.discountAmount;
        if (l.taxPriceIncluded && l.totalAmount.gt(0)) {
            const grossUntaxed = l.subtotal.mul(untaxed).div(l.totalAmount);
            price = grossUntaxed.div(l.quantity).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_UP);
            discount = price.mul(l.quantity).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP).sub(untaxed);
        }
        const desc = l.description?.trim();
        const name = desc && desc !== l.productNameSnapshot ? `${l.productNameSnapshot} — ${desc}` : l.productNameSnapshot;
        return {
            opt: l.productTypeSnapshot === 'SERVICE' ? 'B' : 'A',
            code: '000000',
            name,
            unit: l.uom?.coretaxUnitCode ?? core_manifest_1.CORETAX_FALLBACK_UNIT,
            price: price.toFixed(2),
            qty: l.quantity.toFixed(4),
            totalDiscount: discount.toFixed(2),
            taxBase: untaxed.toFixed(2),
            otherTaxBase: l.taxBase.toFixed(2),
            vatRate: l.taxRate.toFixed(2),
            vat: l.taxAmount.toFixed(2),
        };
    }
};
exports.EfakturService = EfakturService;
exports.EfakturService = EfakturService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService])
], EfakturService);
//# sourceMappingURL=efaktur.service.js.map