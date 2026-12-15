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
exports.partnerSnapshot = exports.InvoicesService = exports.totalsOf = exports.TX_OPTIONS = exports.CONCURRENCY_MESSAGE = void 0;
exports.paymentStateFor = paymentStateFor;
const date_range_1 = require("../../common/date-range");
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const ownership_1 = require("../../core/commercial/ownership");
const contact_address_1 = require("../../common/contact-address");
const audit_service_1 = require("../../core/audit/audit.service");
const invoicing_repository_1 = require("./invoicing.repository");
const ledger_service_1 = require("./ledger.service");
const invoicing_constants_1 = require("./invoicing.constants");
const taxes_service_1 = require("../../core/taxes/taxes.service");
const tax_amounts_1 = require("../../core/taxes/tax-amounts");
const order_quantities_service_1 = require("./order-quantities.service");
const analytic_distribution_1 = require("../../core/analytics/analytic-distribution");
const posting_hooks_service_1 = require("../../core/events/posting-hooks.service");
exports.CONCURRENCY_MESSAGE = 'Concurrency conflict: the document was changed by another user. Reload the data and try again.';
exports.TX_OPTIONS = { timeout: 20000, maxWait: 10000 };
function paymentStateFor(total, paid) {
    if (paid.gte(total) && total.gt(0))
        return 'PAID';
    return paid.gt(0) ? 'PARTIAL' : 'NOT_PAID';
}
exports.totalsOf = tax_amounts_1.documentTotals;
let InvoicesService = class InvoicesService {
    prisma;
    audit;
    repo;
    ledger;
    quantities;
    hooks;
    taxes;
    constructor(prisma, audit, repo, ledger, quantities, hooks, taxes) {
        this.prisma = prisma;
        this.audit = audit;
        this.repo = repo;
        this.ledger = ledger;
        this.quantities = quantities;
        this.hooks = hooks;
        this.taxes = taxes;
    }
    async get(actor, id) {
        const inv = await this.repo.findDetail(this.prisma, actor.tenantId, actor.companyId, id);
        if (!inv)
            throw new common_1.NotFoundException('Document not found');
        return inv;
    }
    list(actor, q) {
        return this.repo.findMany(actor.tenantId, actor.companyId, q);
    }
    async create(actor, dto) {
        await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
        const partner = await this.resolvePartner(actor, dto.partnerId, dto.documentType === 'CUSTOMER_INVOICE' ? 'CUSTOMER' : 'VENDOR');
        const vendorReference = dto.documentType === 'VENDOR_BILL' ? dto.vendorReference?.trim() || null : null;
        if (vendorReference)
            await this.assertUniqueVendorReference(this.prisma, actor, partner.id, vendorReference);
        await (0, ownership_1.assertOwned)(this.prisma, actor, { paymentTerm: [dto.paymentTermId] });
        const lines = await this.buildManualLines(actor, dto.lines, invoicing_constants_1.DOCUMENT_TYPES[dto.documentType].side);
        let dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
        if (!dueDate && dto.paymentTermId) {
            const term = await this.prisma.paymentTerm.findFirst({
                where: { id: dto.paymentTermId, tenantId: actor.tenantId, companyId: actor.companyId },
                include: { lines: { orderBy: { sequence: 'asc' } } },
            });
            if (term && term.lines.length > 0) {
                const docTotals = (0, exports.totalsOf)(lines);
                const schedule = (0, core_manifest_1.computePaymentSchedule)(term, Number(docTotals.totalAmount), dto.invoiceDate ? new Date(dto.invoiceDate) : (0, date_range_1.jakartaDay)());
                if (schedule.length > 0) {
                    dueDate = new Date(schedule[schedule.length - 1].dueDate);
                }
            }
        }
        const invoiceDay = dto.invoiceDate ? new Date(dto.invoiceDate) : (0, date_range_1.jakartaDay)();
        if (dueDate && (0, date_range_1.jakartaDay)(dueDate).getTime() < (0, date_range_1.jakartaDay)(invoiceDay).getTime()) {
            throw new common_1.BadRequestException('The due date cannot be before the invoice date');
        }
        const created = await this.prisma.invoice.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                documentType: dto.documentType,
                ...(0, exports.partnerSnapshot)(partner),
                vendorReference,
                paymentTermId: dto.paymentTermId || null,
                invoiceDate: dto.invoiceDate ? new Date(dto.invoiceDate) : (0, date_range_1.jakartaDay)(),
                dueDate,
                notes: dto.notes?.trim() || null,
                ...(0, exports.totalsOf)(lines),
                createdById: actor.userId,
                lines: { create: lines },
            },
        });
        await this.log(actor, 'invoicing.document.created', created.id, { documentType: dto.documentType, totalAmount: created.totalAmount.toFixed(2) });
        return this.get(actor, created.id);
    }
    async update(actor, id, dto) {
        const existing = await this.prisma.invoice.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { lines: { orderBy: { sequence: 'asc' } } },
        });
        if (!existing)
            throw new common_1.NotFoundException('Document not found');
        if (existing.status !== 'DRAFT')
            throw new common_1.BadRequestException('A posted document cannot be edited. Use a credit note for corrections.');
        if (existing.version !== dto.version)
            throw new common_1.ConflictException(exports.CONCURRENCY_MESSAGE);
        const meta = invoicing_constants_1.DOCUMENT_TYPES[existing.documentType];
        const isLinked = Boolean(existing.salesOrderId || existing.purchaseOrderId || existing.reversedInvoiceId || existing.isDownPayment);
        let partner;
        if (dto.partnerId && dto.partnerId !== existing.partnerId) {
            if (isLinked)
                throw new common_1.BadRequestException('The partner of a document created from an order or an origin invoice cannot be changed');
            partner = await this.resolvePartner(actor, dto.partnerId, meta.side);
        }
        const vendorReference = meta.side === 'VENDOR' && dto.vendorReference !== undefined ? dto.vendorReference?.trim() || null : undefined;
        if (vendorReference)
            await this.assertUniqueVendorReference(this.prisma, actor, partner?.id ?? existing.partnerId, vendorReference, id);
        let lines;
        if (dto.lines) {
            lines = isLinked ? await this.applyLinkedLineEdits(actor, existing.lines, dto.lines, meta.side) : await this.buildManualLines(actor, dto.lines, meta.side);
        }
        let dueDate = dto.dueDate !== undefined ? (dto.dueDate ? new Date(dto.dueDate) : null) : undefined;
        const invoiceDate = dto.invoiceDate ? new Date(dto.invoiceDate) : existing.invoiceDate;
        const termId = dto.paymentTermId !== undefined ? dto.paymentTermId : existing.paymentTermId;
        const termChanged = Boolean(dto.paymentTermId) && dto.paymentTermId !== existing.paymentTermId;
        if (termChanged)
            await (0, ownership_1.assertOwned)(this.prisma, actor, { paymentTerm: [dto.paymentTermId] });
        const dateChanged = Boolean(dto.invoiceDate) && (0, date_range_1.jakartaDay)(invoiceDate).getTime() !== (0, date_range_1.jakartaDay)(existing.invoiceDate).getTime();
        if (dueDate === undefined && termId && (termChanged || dateChanged)) {
            const term = await this.prisma.paymentTerm.findFirst({
                where: { id: termId, tenantId: actor.tenantId, companyId: actor.companyId },
                include: { lines: { orderBy: { sequence: 'asc' } } },
            });
            if (term && term.lines.length > 0) {
                const total = lines ? (0, exports.totalsOf)(lines).totalAmount : existing.totalAmount;
                const schedule = (0, core_manifest_1.computePaymentSchedule)(term, Number(total), invoiceDate);
                if (schedule.length > 0) {
                    dueDate = new Date(schedule[schedule.length - 1].dueDate);
                }
            }
        }
        if (dto.invoiceDate || dto.dueDate !== undefined) {
            const finalDue = dueDate !== undefined ? dueDate : existing.dueDate;
            if (finalDue && (0, date_range_1.jakartaDay)(finalDue).getTime() < (0, date_range_1.jakartaDay)(invoiceDate).getTime()) {
                throw new common_1.BadRequestException('The due date cannot be before the invoice date');
            }
        }
        await this.prisma.$transaction(async (tx) => {
            const res = await tx.invoice.updateMany({
                where: { id, companyId: actor.companyId, version: dto.version, status: 'DRAFT' },
                data: {
                    ...(partner ? (0, exports.partnerSnapshot)(partner) : {}),
                    vendorReference,
                    paymentTermId: dto.paymentTermId !== undefined ? dto.paymentTermId || null : undefined,
                    invoiceDate: dto.invoiceDate ? new Date(dto.invoiceDate) : undefined,
                    dueDate,
                    notes: dto.notes !== undefined ? dto.notes?.trim() || null : undefined,
                    ...(lines ? (0, exports.totalsOf)(lines) : {}),
                    updatedById: actor.userId,
                    version: { increment: 1 },
                },
            });
            if (res.count === 0)
                throw new common_1.ConflictException(exports.CONCURRENCY_MESSAGE);
            if (lines) {
                await tx.invoiceLine.deleteMany({ where: { invoiceId: id } });
                await tx.invoiceLine.createMany({ data: lines.map((l) => ({ ...l, invoiceId: id })) });
            }
        }, exports.TX_OPTIONS);
        await this.log(actor, 'invoicing.document.updated', id, {});
        return this.get(actor, id);
    }
    async deleteDraft(actor, id) {
        await this.prisma.$transaction(async (tx) => {
            const inv = await tx.invoice.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
            if (!inv)
                throw new common_1.NotFoundException('Document not found');
            if (inv.status !== 'DRAFT')
                throw new common_1.BadRequestException('Only draft documents can be deleted. Cancel a posted document or issue a credit note instead.');
            const res = await tx.invoice.deleteMany({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId, status: 'DRAFT' } });
            if (res.count === 0)
                throw new common_1.ConflictException(exports.CONCURRENCY_MESSAGE);
            if (!inv.isDownPayment)
                await this.refreshOrderStatus(tx, inv);
            await this.logIn(tx, actor, 'invoicing.document.deleted', id, { documentType: inv.documentType, partner: inv.partnerNameSnapshot, totalAmount: inv.totalAmount.toFixed(2) });
        }, exports.TX_OPTIONS);
        return { id, deleted: true };
    }
    async duplicate(actor, id) {
        const src = await this.prisma.invoice.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { lines: { orderBy: { sequence: 'asc' } } },
        });
        if (!src)
            throw new common_1.NotFoundException('Document not found');
        if (invoicing_constants_1.DOCUMENT_TYPES[src.documentType].isCreditNote) {
            throw new common_1.BadRequestException('A credit note belongs to its origin document and cannot be duplicated');
        }
        const lines = src.lines.filter((l) => l.lineKind === 'PRODUCT');
        if (lines.length === 0)
            throw new common_1.BadRequestException('This document has no lines that can be duplicated');
        const created = await this.create(actor, {
            documentType: src.documentType,
            partnerId: src.partnerId,
            paymentTermId: src.paymentTermId,
            notes: src.notes,
            lines: lines.map((l) => ({
                productId: l.productId,
                description: l.description ?? (l.productId ? null : l.productNameSnapshot),
                quantity: Number(l.quantity),
                uomId: l.uomId,
                unitPrice: Number(l.unitPrice),
                discountPercent: Number(l.discountPercent),
                taxCodeId: l.taxCodeId,
                withholdingTaxCodeId: l.withholdingTaxCodeId,
                analyticDistribution: (0, analytic_distribution_1.readDistribution)(l.analyticDistribution),
            })),
        });
        await this.log(actor, 'invoicing.document.duplicated', created.id, { sourceId: id });
        return created;
    }
    async resetToDraft(actor, id, version) {
        await this.prisma.$transaction(async (tx) => {
            const head = await tx.invoice.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { reversedInvoiceId: true } });
            if (!head)
                throw new common_1.NotFoundException('Document not found');
            await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, [id, ...(head.reversedInvoiceId ? [head.reversedInvoiceId] : [])]);
            const inv = await tx.invoice.findUniqueOrThrow({ where: { id } });
            if (inv.status !== 'CANCELLED')
                throw new common_1.BadRequestException('Only cancelled documents can be reset to draft');
            if (version !== undefined && inv.version !== version)
                throw new common_1.ConflictException(exports.CONCURRENCY_MESSAGE);
            if (inv.efakturExportedAt || inv.taxInvoiceNumber) {
                throw new common_1.BadRequestException('This document already has an e-Faktur tax invoice number or was exported (Coretax) and cannot be reopened. Issue a credit note instead.');
            }
            if (inv.postedAt || inv.documentNumber) {
                throw new common_1.BadRequestException('A document that was posted and then cancelled has reversed ledger entries and cannot be reopened. Duplicate it to start a new draft.');
            }
            const res = await tx.invoice.updateMany({
                where: { id, version: inv.version, status: 'CANCELLED' },
                data: { status: 'DRAFT', cancelledAt: null, cancelReason: null, updatedById: actor.userId, version: { increment: 1 } },
            });
            if (res.count === 0)
                throw new common_1.ConflictException(exports.CONCURRENCY_MESSAGE);
            if (!inv.isDownPayment)
                await this.refreshOrderStatus(tx, inv);
            await this.logIn(tx, actor, 'invoicing.document.reset_to_draft', id, { documentType: inv.documentType });
        }, exports.TX_OPTIONS);
        return this.get(actor, id);
    }
    async post(actor, id, version) {
        await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
        await this.prisma.$transaction(async (tx) => {
            const head = await tx.invoice.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { reversedInvoiceId: true } });
            if (!head)
                throw new common_1.NotFoundException('Document not found');
            await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, [id, ...(head.reversedInvoiceId ? [head.reversedInvoiceId] : [])]);
            const inv = await tx.invoice.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { sequence: 'asc' } } } });
            if (inv.status !== 'DRAFT')
                throw new common_1.ConflictException(`The document is already ${inv.status} and cannot be posted again`);
            if (inv.version !== version)
                throw new common_1.ConflictException(exports.CONCURRENCY_MESSAGE);
            const meta = invoicing_constants_1.DOCUMENT_TYPES[inv.documentType];
            const settledByDownPayment = inv.totalAmount.isZero() && !meta.isCreditNote && !inv.isDownPayment && inv.lines.some((l) => l.lineKind === 'DOWN_PAYMENT_DEDUCTION') && inv.lines.some((l) => l.lineKind === 'PRODUCT');
            if (!inv.totalAmount.gt(0) && !settledByDownPayment)
                throw new common_1.BadRequestException('The document total must be greater than 0 to post it');
            const partner = await tx.contact.findFirst({
                where: { id: inv.partnerId, companyId: actor.companyId, isActive: true },
                select: { id: true, taxIdType: true, taxIdNumber: true, nitku: true },
            });
            if (!partner)
                throw new common_1.BadRequestException('The document partner is inactive or not found');
            if (inv.vendorReference)
                await this.assertUniqueVendorReference(tx, actor, inv.partnerId, inv.vendorReference, inv.id);
            if (!meta.isCreditNote && inv.lines.some((l) => l.taxCodeId)) {
                const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { isPkp: true } });
                if (!company.isPkp)
                    throw new common_1.BadRequestException('The company is no longer a PKP; documents with tax cannot be posted');
            }
            if (inv.salesOrderId || inv.purchaseOrderId)
                await this.quantities.assertPostable(tx, actor, inv);
            if (meta.isCreditNote) {
                await this.assertCreditNoteWithinOriginal(tx, inv);
                await this.assertCreditNoteLinesWithinOriginal(tx, inv);
            }
            if (inv.documentType === 'VENDOR_BILL') {
                await this.hooks.run('vendor-bill.before-post', tx, { tenantId: actor.tenantId, companyId: actor.companyId, documentId: inv.id });
            }
            const { entryLines, lineAccounts } = await this.buildEntryLines(tx, actor.companyId, inv);
            const journal = await this.ledger.journalByCode(tx, actor.companyId, meta.journalCode);
            const documentNumber = await this.repo.generateNumber(tx, actor.tenantId, actor.companyId, meta.sequenceType, inv.isDownPayment ? (meta.isCreditNote ? 'RDP' : 'DP') : meta.prefix, inv.invoiceDate);
            await this.ledger.post(tx, {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                journalId: journal.id,
                sourceKey: `invoice:${inv.id}:post`,
                date: inv.invoiceDate,
                reference: `${documentNumber} · ${inv.partnerNameSnapshot}`,
                invoiceId: inv.id,
                createdById: actor.userId,
                lines: entryLines,
            });
            for (const [lineId, accountId] of lineAccounts) {
                await tx.invoiceLine.update({ where: { id: lineId }, data: { accountId } });
            }
            const res = await tx.invoice.updateMany({
                where: { id, version, status: 'DRAFT' },
                data: {
                    status: 'POSTED',
                    documentNumber,
                    postedAt: new Date(),
                    ...(settledByDownPayment ? { paymentState: 'PAID' } : {}),
                    ...(meta.isCreditNote ? {} : taxSnapshot(partner)),
                    updatedById: actor.userId,
                    version: { increment: 1 },
                },
            });
            if (res.count === 0)
                throw new common_1.ConflictException(exports.CONCURRENCY_MESSAGE);
            await this.generateWithholdingCertificates(tx, actor, inv, documentNumber, partner);
            let applied = invoicing_constants_1.ZERO;
            if (meta.isCreditNote && inv.reversedInvoiceId)
                applied = await this.applyCreditNote(tx, actor, inv.id, inv.reversedInvoiceId, inv.totalAmount);
            if (!inv.isDownPayment)
                await this.refreshOrderStatus(tx, inv);
            await this.logIn(tx, actor, 'invoicing.document.posted', id, { documentNumber, totalAmount: inv.totalAmount.toFixed(2), appliedCredit: applied.toFixed(2) });
            return { documentNumber, applied };
        }, exports.TX_OPTIONS);
        return this.get(actor, id);
    }
    async cancel(actor, id, dto) {
        const reason = dto.reason.trim();
        await this.prisma.$transaction(async (tx) => {
            const head = await tx.invoice.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { reversedInvoiceId: true } });
            if (!head)
                throw new common_1.NotFoundException('Document not found');
            await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, [id, ...(head.reversedInvoiceId ? [head.reversedInvoiceId] : [])]);
            const inv = await tx.invoice.findUniqueOrThrow({ where: { id } });
            if (inv.status === 'CANCELLED')
                throw new common_1.ConflictException('The document is already cancelled');
            if (inv.version !== dto.version)
                throw new common_1.ConflictException(exports.CONCURRENCY_MESSAGE);
            if (inv.status === 'POSTED') {
                if (inv.documentType === 'CUSTOMER_INVOICE' && (inv.efakturExportedAt || inv.taxInvoiceNumber)) {
                    throw new common_1.BadRequestException('This invoice already has an e-Faktur tax invoice number or was exported (Coretax). Issue a credit note to correct it instead of cancelling it.');
                }
                const payments = await tx.documentAllocation.count({ where: { invoiceId: id, status: 'ACTIVE', paymentId: { not: null } } });
                if (payments > 0)
                    throw new common_1.BadRequestException('The document has active payments. Cancel the payments first.');
                const creditsApplied = await tx.documentAllocation.count({ where: { invoiceId: id, status: 'ACTIVE', creditNoteId: { not: null } } });
                if (creditsApplied > 0)
                    throw new common_1.BadRequestException('The document was credited by a credit note. Cancel the credit note first.');
                const creditNotes = await tx.invoice.count({ where: { reversedInvoiceId: id, status: 'POSTED' } });
                if (creditNotes > 0)
                    throw new common_1.BadRequestException('The document has credit notes. Cancel the credit notes first.');
                await this.ledger.assertOriginalsInOpenPeriod(tx, { tenantId: actor.tenantId, companyId: actor.companyId, where: { invoiceId: id }, what: 'This document' });
                if (inv.isDownPayment) {
                    const deducted = await tx.invoiceLine.count({ where: { downPaymentInvoiceId: id, invoice: { status: { not: 'CANCELLED' } } } });
                    if (deducted > 0)
                        throw new common_1.BadRequestException('This down payment was already deducted on another invoice. Cancel that invoice first.');
                }
                const ownApplications = await tx.documentAllocation.findMany({ where: { creditNoteId: id, status: 'ACTIVE' } });
                for (const a of ownApplications)
                    await this.reverseAllocation(tx, a.id, a.invoiceId, id, a.amount);
                await this.ledger.reverseEntries(tx, {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    where: { invoiceId: id },
                    reason,
                    createdById: actor.userId,
                    date: new Date(),
                });
                const issued = await tx.withholdingCertificate.findFirst({
                    where: { invoiceId: id, status: { in: ['SETTLED', 'REPORTED'] } },
                    select: { certificateNumber: true, status: true },
                });
                if (issued) {
                    throw new common_1.BadRequestException(`The withholding certificate ${issued.certificateNumber} is already ${issued.status.toLowerCase()}: it must be cancelled before this document can be`);
                }
                await tx.withholdingCertificate.updateMany({
                    where: { invoiceId: id, status: { not: 'CANCELLED' } },
                    data: { status: 'CANCELLED' },
                });
            }
            const res = await tx.invoice.updateMany({
                where: { id, version: dto.version, status: { not: 'CANCELLED' } },
                data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason, updatedById: actor.userId, version: { increment: 1 } },
            });
            if (res.count === 0)
                throw new common_1.ConflictException(exports.CONCURRENCY_MESSAGE);
            if (!inv.isDownPayment)
                await this.refreshOrderStatus(tx, inv);
            await this.logIn(tx, actor, 'invoicing.document.cancelled', id, { documentNumber: inv.documentNumber, totalAmount: inv.totalAmount.toFixed(2), wasPosted: inv.status === 'POSTED', reason });
            return inv.documentNumber;
        }, exports.TX_OPTIONS);
        return this.get(actor, id);
    }
    async createCreditNote(actor, originalId) {
        const original = await this.prisma.invoice.findFirst({
            where: { id: originalId, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { lines: { orderBy: { sequence: 'asc' } } },
        });
        if (!original)
            throw new common_1.NotFoundException('Origin document not found');
        if (original.status !== 'POSTED')
            throw new common_1.BadRequestException('A credit note can only be created for a posted document');
        if (invoicing_constants_1.DOCUMENT_TYPES[original.documentType].isCreditNote)
            throw new common_1.BadRequestException('A credit note cannot be created from a credit note');
        const draft = await this.prisma.invoice.findFirst({ where: { reversedInvoiceId: originalId, status: 'DRAFT' }, select: invoicing_repository_1.invoiceRefSelect });
        if (draft)
            return { invoice: (0, invoicing_repository_1.toRef)(draft), created: false };
        const credited = await this.prisma.invoice.aggregate({ where: { reversedInvoiceId: originalId, status: 'POSTED' }, _sum: { totalAmount: true } });
        if ((credited._sum.totalAmount ?? invoicing_constants_1.ZERO).gte(original.totalAmount)) {
            throw new common_1.BadRequestException('The full amount of this document is already credited');
        }
        if (original.isDownPayment && original.documentType === 'CUSTOMER_INVOICE') {
            const left = original.totalAmount.sub(credited._sum.totalAmount ?? invoicing_constants_1.ZERO).sub(await this.quantities.deductedAmount(this.prisma, originalId));
            if (!left.gt(0))
                throw new common_1.BadRequestException('This down payment was already deducted on a final invoice: credit that invoice instead');
        }
        const lines = original.lines.map((l, i) => ({
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            sequence: i + 1,
            lineKind: l.lineKind,
            productId: l.productId,
            productNameSnapshot: l.productNameSnapshot,
            productSkuSnapshot: l.productSkuSnapshot,
            productTypeSnapshot: l.productTypeSnapshot,
            description: l.description,
            quantity: l.quantity,
            uomId: l.uomId,
            uomNameSnapshot: l.uomNameSnapshot,
            unitPrice: l.unitPrice,
            discountPercent: l.discountPercent,
            subtotal: l.subtotal,
            discountAmount: l.discountAmount,
            totalAmount: l.totalAmount,
            salesOrderLineId: l.salesOrderLineId,
            purchaseOrderLineId: l.purchaseOrderLineId,
            downPaymentInvoiceId: l.downPaymentInvoiceId,
            taxCodeId: l.taxCodeId,
            taxNameSnapshot: l.taxNameSnapshot,
            taxRate: l.taxRate,
            taxDppNumerator: l.taxDppNumerator,
            taxDppDenominator: l.taxDppDenominator,
            taxPriceIncluded: l.taxPriceIncluded,
            taxBase: l.taxBase,
            taxAmount: l.taxAmount,
            withholdingTaxCodeId: l.withholdingTaxCodeId,
            withholdingTaxNameSnapshot: l.withholdingTaxNameSnapshot,
            withholdingTaxType: l.withholdingTaxType,
            withholdingTaxObjectCode: l.withholdingTaxObjectCode,
            withholdingTaxRate: l.withholdingTaxRate,
            withholdingTaxAmount: l.withholdingTaxAmount,
            analyticDistribution: l.analyticDistribution ?? client_1.Prisma.DbNull,
        }));
        const created = await this.prisma.invoice.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                documentType: (0, invoicing_constants_1.creditNoteTypeFor)(original.documentType),
                isDownPayment: original.isDownPayment,
                partnerId: original.partnerId,
                partnerNameSnapshot: original.partnerNameSnapshot,
                partnerAddressSnapshot: original.partnerAddressSnapshot,
                partnerTaxIdTypeSnapshot: original.partnerTaxIdTypeSnapshot,
                partnerTaxIdSnapshot: original.partnerTaxIdSnapshot,
                partnerNitkuSnapshot: original.partnerNitkuSnapshot,
                currencyCode: original.currencyCode,
                salesOrderId: original.salesOrderId,
                purchaseOrderId: original.purchaseOrderId,
                reversedInvoiceId: original.id,
                notes: `Koreksi atas ${original.documentNumber}`,
                ...(0, exports.totalsOf)(lines),
                createdById: actor.userId,
                lines: { create: lines },
            },
            select: invoicing_repository_1.invoiceRefSelect,
        });
        await this.log(actor, 'invoicing.credit_note.created', created.id, { originalId });
        return { invoice: (0, invoicing_repository_1.toRef)(created), created: true };
    }
    async resolvePartner(actor, partnerId, side) {
        const contact = await this.prisma.contact.findFirst({
            where: { id: partnerId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true },
            include: { addresses: { orderBy: { isPrimary: 'desc' } } },
        });
        if (!contact)
            throw new common_1.BadRequestException('Partner not found, inactive, or belongs to another company');
        if (side === 'CUSTOMER' && !contact.isCustomer)
            throw new common_1.BadRequestException(`Contact "${contact.name}" is not marked as a customer`);
        if (side === 'VENDOR' && !contact.isVendor)
            throw new common_1.BadRequestException(`Contact "${contact.name}" is not marked as a vendor`);
        const a = (0, contact_address_1.pickAddress)(contact.addresses, side === 'CUSTOMER' ? 'INVOICE' : 'CONTACT');
        return {
            id: contact.id,
            name: contact.name,
            address: a ? [a.street, a.street2, a.city, a.province, a.postalCode].filter(Boolean).join(', ') : null,
            taxIdType: contact.taxIdType,
            taxIdNumber: contact.taxIdNumber,
            nitku: contact.nitku,
        };
    }
    async assertUniqueVendorReference(db, actor, partnerId, reference, excludeId) {
        const clash = await db.invoice.findFirst({
            where: {
                companyId: actor.companyId,
                partnerId,
                documentType: 'VENDOR_BILL',
                status: { not: 'CANCELLED' },
                vendorReference: { equals: reference, mode: 'insensitive' },
                ...(excludeId ? { id: { not: excludeId } } : {}),
            },
            select: { documentNumber: true },
        });
        if (clash) {
            throw new common_1.ConflictException(`Vendor bill reference "${reference}" is already used on ${clash.documentNumber ?? 'another draft bill'} for this vendor`);
        }
    }
    resolveLineTaxes(actor, input, side) {
        const scope = side === 'CUSTOMER' ? 'SALE' : 'PURCHASE';
        const taxIds = input.map((l) => l.taxCodeId).filter((v) => Boolean(v));
        const whtIds = input.map((l) => l.withholdingTaxCodeId).filter((v) => Boolean(v));
        return Promise.all([
            this.taxes.resolveForLines(this.prisma, actor.tenantId, actor.companyId, taxIds, scope),
            this.taxes.resolveWithholdingForLines(this.prisma, actor.tenantId, actor.companyId, whtIds, scope),
        ]);
    }
    async buildManualLines(actor, input, side) {
        const productIds = input.map((l) => l.productId).filter((v) => Boolean(v));
        const uomIds = input.map((l) => l.uomId).filter((v) => Boolean(v));
        const [[taxCodes, whtCodes], products, uoms] = await Promise.all([
            this.resolveLineTaxes(actor, input, side),
            this.prisma.product.findMany({
                where: { id: { in: productIds }, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true },
                include: { baseUom: true },
            }),
            this.prisma.uom.findMany({ where: { id: { in: uomIds }, tenantId: actor.tenantId, isActive: true } }),
        ]);
        const distributions = await Promise.all(input.map((l) => (0, analytic_distribution_1.validateDistribution)(this.prisma, actor.tenantId, actor.companyId, l.analyticDistribution)));
        return input.map((l, i) => {
            const product = l.productId ? products.find((p) => p.id === l.productId) : undefined;
            if (l.productId && !product)
                throw new common_1.BadRequestException('Product not found, inactive, or belongs to another company');
            const uom = l.uomId ? uoms.find((u) => u.id === l.uomId) : product?.baseUom;
            if (l.uomId && !uom)
                throw new common_1.BadRequestException('Unit of measure not found or inactive');
            if (product && uom && uom.categoryId !== product.baseUom.categoryId) {
                throw new common_1.BadRequestException(`Unit "${uom.name}" does not match the unit category of product "${product.name}"`);
            }
            if (!product && !l.description?.trim())
                throw new common_1.BadRequestException('A line without a product needs a description');
            const quantity = new client_1.Prisma.Decimal(l.quantity);
            const unitPrice = new client_1.Prisma.Decimal(l.unitPrice);
            const discountPercent = new client_1.Prisma.Decimal(l.discountPercent ?? 0);
            const tax = (0, taxes_service_1.taxSnapshotOf)(l.taxCodeId ? taxCodes.get(l.taxCodeId) : null, l.withholdingTaxCodeId ? whtCodes.get(l.withholdingTaxCodeId) : null);
            return {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                sequence: i + 1,
                lineKind: 'PRODUCT',
                productId: product?.id ?? null,
                productNameSnapshot: product?.name ?? l.description.trim().slice(0, 255),
                productSkuSnapshot: product?.internalReference ?? null,
                productTypeSnapshot: product?.productType ?? null,
                description: l.description?.trim() || null,
                quantity,
                uomId: uom?.id ?? null,
                uomNameSnapshot: uom?.name ?? null,
                unitPrice,
                discountPercent,
                analyticDistribution: (0, analytic_distribution_1.distributionJson)(distributions[i]),
                ...tax,
                ...(0, invoicing_constants_1.taxedLineAmounts)(quantity, unitPrice, discountPercent, (0, taxes_service_1.taxRuleOfLine)(tax), (0, taxes_service_1.withholdingRuleOfLine)(tax)),
            };
        });
    }
    async applyLinkedLineEdits(actor, existing, input, side) {
        if (input.length !== existing.length) {
            throw new common_1.BadRequestException('Lines of a document created from an order or an origin invoice cannot be added or removed');
        }
        const scope = side === 'CUSTOMER' ? 'SALE' : 'PURCHASE';
        const wantedTax = (i) => (existing[i].lineKind === 'PRODUCT' ? input[i].taxCodeId ?? null : existing[i].taxCodeId);
        const changedTax = existing.flatMap((l, i) => (wantedTax(i) && wantedTax(i) !== l.taxCodeId ? [wantedTax(i)] : []));
        const wantedWht = (i) => existing[i].lineKind === 'PRODUCT'
            ? input[i].withholdingTaxCodeId !== undefined
                ? input[i].withholdingTaxCodeId
                : existing[i].withholdingTaxCodeId
            : existing[i].withholdingTaxCodeId;
        const changedWht = existing.flatMap((l, i) => (wantedWht(i) && wantedWht(i) !== l.withholdingTaxCodeId ? [wantedWht(i)] : []));
        const [taxCodes, whtCodes] = await Promise.all([
            this.taxes.resolveForLines(this.prisma, actor.tenantId, actor.companyId, changedTax, scope),
            this.taxes.resolveWithholdingForLines(this.prisma, actor.tenantId, actor.companyId, changedWht, scope),
        ]);
        const distributions = await Promise.all(input.map((e, i) => e.analyticDistribution === undefined || existing[i].lineKind !== 'PRODUCT'
            ? Promise.resolve(undefined)
            : (0, analytic_distribution_1.validateDistribution)(this.prisma, actor.tenantId, actor.companyId, e.analyticDistribution)));
        return existing.map((line, i) => {
            const edit = input[i];
            const keep = line.lineKind === 'DOWN_PAYMENT_DEDUCTION';
            const quantity = keep ? line.quantity : new client_1.Prisma.Decimal(edit.quantity);
            const unitPrice = keep ? line.unitPrice : new client_1.Prisma.Decimal(edit.unitPrice);
            const discountPercent = keep ? line.discountPercent : new client_1.Prisma.Decimal(edit.discountPercent ?? 0);
            const { id: _id, invoiceId: _inv, accountId: _acc, analyticDistribution: keptDistribution, ...rest } = line;
            const wantT = wantedTax(i);
            const wantW = wantedWht(i);
            const ppnPart = wantT === line.taxCodeId
                ? {
                    taxCodeId: line.taxCodeId,
                    taxNameSnapshot: line.taxNameSnapshot,
                    taxRate: line.taxRate,
                    taxDppNumerator: line.taxDppNumerator,
                    taxDppDenominator: line.taxDppDenominator,
                    taxPriceIncluded: line.taxPriceIncluded,
                }
                : (0, taxes_service_1.taxSnapshotOf)(wantT ? taxCodes.get(wantT) : null, null);
            const whtPart = wantW === line.withholdingTaxCodeId
                ? {
                    withholdingTaxCodeId: line.withholdingTaxCodeId,
                    withholdingTaxNameSnapshot: line.withholdingTaxNameSnapshot,
                    withholdingTaxType: line.withholdingTaxType,
                    withholdingTaxObjectCode: line.withholdingTaxObjectCode,
                    withholdingTaxRate: line.withholdingTaxRate,
                }
                : (() => {
                    const s = (0, taxes_service_1.taxSnapshotOf)(null, wantW ? whtCodes.get(wantW) : null);
                    return {
                        withholdingTaxCodeId: s.withholdingTaxCodeId,
                        withholdingTaxNameSnapshot: s.withholdingTaxNameSnapshot,
                        withholdingTaxType: s.withholdingTaxType,
                        withholdingTaxObjectCode: s.withholdingTaxObjectCode,
                        withholdingTaxRate: s.withholdingTaxRate,
                    };
                })();
            const tax = { ...ppnPart, ...whtPart };
            return {
                ...rest,
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                description: keep ? line.description : edit.description?.trim() || null,
                analyticDistribution: distributions[i] === undefined ? (keptDistribution ?? client_1.Prisma.DbNull) : (0, analytic_distribution_1.distributionJson)(distributions[i]),
                quantity,
                unitPrice,
                discountPercent,
                ...tax,
                ...(0, invoicing_constants_1.taxedLineAmounts)(quantity, unitPrice, discountPercent, (0, taxes_service_1.taxRuleOfLine)(tax), (0, taxes_service_1.withholdingRuleOfLine)(tax)),
            };
        });
    }
    async standardPriceDifferences(tx, companyId, inv, vendorSide, landedProductIds) {
        const result = new Map();
        if (!vendorSide)
            return result;
        const goods = inv.lines.filter((l) => l.productId && l.productTypeSnapshot === 'GOODS' && !landedProductIds.has(l.productId));
        if (goods.length === 0)
            return result;
        const products = await tx.product.findMany({
            where: { id: { in: Array.from(new Set(goods.map((l) => l.productId))) }, companyId, category: { costingMethod: 'STANDARD', valuationMode: 'AUTOMATED' } },
            select: { id: true, purchasePrice: true, baseUom: { select: { conversionFactor: true } } },
        });
        if (products.length === 0)
            return result;
        const byId = new Map(products.map((p) => [p.id, p]));
        const uoms = await tx.uom.findMany({ where: { id: { in: goods.map((l) => l.uomId).filter((v) => Boolean(v)) } }, select: { id: true, conversionFactor: true } });
        const factor = new Map(uoms.map((u) => [u.id, u.conversionFactor]));
        for (const line of goods) {
            const product = byId.get(line.productId);
            if (!product)
                continue;
            const lineFactor = line.uomId ? factor.get(line.uomId) : null;
            const baseQty = lineFactor ? line.quantity.mul(lineFactor).div(product.baseUom.conversionFactor) : line.quantity;
            const standardValue = baseQty.mul(product.purchasePrice ?? 0).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
            const diff = (0, invoicing_constants_1.lineUntaxed)(line).sub(standardValue);
            if (!diff.isZero())
                result.set(line.id, diff);
        }
        return result;
    }
    async buildEntryLines(tx, companyId, inv) {
        const meta = invoicing_constants_1.DOCUMENT_TYPES[inv.documentType];
        const landedProductIds = new Set(meta.side === 'VENDOR'
            ? (await tx.product.findMany({ where: { id: { in: inv.lines.map((l) => l.productId).filter((v) => Boolean(v)) }, landedCostOk: true }, select: { id: true } })).map((p) => p.id)
            : []);
        const roleFor = (line) => {
            if (meta.side === 'CUSTOMER')
                return line.lineKind === 'PRODUCT' ? 'SALES_REVENUE' : 'CUSTOMER_DOWN_PAYMENT';
            if (line.productId && landedProductIds.has(line.productId))
                return 'LANDED_COST_CLEARING';
            return line.productTypeSnapshot === 'GOODS' ? 'STOCK_PURCHASE_CLEARING' : 'PURCHASE_EXPENSE';
        };
        const whtRoleFor = (type) => {
            if (meta.side === 'VENDOR') {
                if (type === 'PPH_23')
                    return 'WITHHOLDING_PAYABLE_23';
                if (type === 'PPH_4_2')
                    return 'WITHHOLDING_PAYABLE_4_2';
                if (type === 'PPH_21')
                    return 'WITHHOLDING_PAYABLE_21';
                return 'WITHHOLDING_PAYABLE_22';
            }
            if (type === 'PPH_23')
                return 'PREPAID_TAX_23';
            if (type === 'PPH_4_2')
                return 'PREPAID_TAX_4_2';
            if (type === 'PPH_21') {
                throw new common_1.BadRequestException('PPh 21 withholding is only supported on vendor bills; it cannot be posted on customer documents');
            }
            return 'PREPAID_TAX_22';
        };
        const whtLabelFor = (type) => {
            const prefix = meta.side === 'VENDOR' ? 'Utang' : 'Pajak Dibayar di Muka';
            if (type === 'PPH_23')
                return `${prefix} PPh Pasal 23`;
            if (type === 'PPH_4_2')
                return `${prefix} PPh Final Pasal 4(2)`;
            if (type === 'PPH_21')
                return `${prefix} PPh Pasal 21`;
            return `${prefix} PPh Pasal 22`;
        };
        const accounts = new Map();
        const accountId = async (role) => {
            if (!accounts.has(role))
                accounts.set(role, (await this.ledger.accountByRole(tx, companyId, role)).id);
            return accounts.get(role);
        };
        const lineOnCredit = (meta.side === 'CUSTOMER') !== meta.isCreditNote;
        const entryLines = [];
        const lineAccounts = new Map();
        const push = (account, label, amount, analyticDistribution) => {
            if (amount.isZero())
                return;
            const credit = amount.gte(0) === lineOnCredit;
            entryLines.push({
                accountId: account,
                partnerId: inv.partnerId,
                label,
                ...(credit ? { credit: amount.abs() } : { debit: amount.abs() }),
                ...(analyticDistribution ? { analyticDistribution } : {}),
            });
        };
        const priceDiffs = await this.standardPriceDifferences(tx, companyId, inv, meta.side === 'VENDOR', landedProductIds);
        const priceDiffAccount = priceDiffs.size
            ? await tx.financialAccount.findUnique({ where: { companyId_role: { companyId, role: 'PURCHASE_PRICE_DIFFERENCE' } }, select: { id: true, isActive: true } })
            : null;
        for (const line of inv.lines) {
            const id = await accountId(roleFor(line));
            lineAccounts.set(line.id, id);
            const diff = priceDiffAccount?.isActive ? (priceDiffs.get(line.id) ?? null) : null;
            push(id, line.productNameSnapshot, diff ? (0, invoicing_constants_1.lineUntaxed)(line).sub(diff) : (0, invoicing_constants_1.lineUntaxed)(line), (0, analytic_distribution_1.readDistribution)(line.analyticDistribution));
            if (diff)
                push(priceDiffAccount.id, `${line.productNameSnapshot} (selisih harga)`, diff, (0, analytic_distribution_1.readDistribution)(line.analyticDistribution));
        }
        const taxTotal = (0, invoicing_constants_1.sum)(inv.lines.map((l) => l.taxAmount));
        if (!taxTotal.isZero()) {
            push(await accountId(meta.side === 'CUSTOMER' ? 'VAT_OUTPUT' : 'VAT_INPUT'), meta.side === 'CUSTOMER' ? 'PPN Keluaran' : 'PPN Masukan', taxTotal);
        }
        const whtByType = new Map();
        for (const line of inv.lines) {
            if (!line.withholdingTaxType || line.withholdingTaxAmount.isZero())
                continue;
            whtByType.set(line.withholdingTaxType, (whtByType.get(line.withholdingTaxType) ?? invoicing_constants_1.ZERO).add(line.withholdingTaxAmount));
        }
        for (const [type, amount] of whtByType) {
            if (amount.isZero())
                continue;
            const acc = await accountId(whtRoleFor(type));
            entryLines.push({
                accountId: acc,
                partnerId: inv.partnerId,
                label: whtLabelFor(type),
                ...(lineOnCredit ? { debit: amount } : { credit: amount }),
            });
        }
        const partnerAccount = await accountId(meta.side === 'CUSTOMER' ? 'RECEIVABLE' : 'PAYABLE');
        entryLines.push({
            accountId: partnerAccount,
            partnerId: inv.partnerId,
            label: `${meta.label} ${inv.partnerNameSnapshot}`,
            ...(lineOnCredit ? { debit: inv.totalAmount } : { credit: inv.totalAmount }),
        });
        return { entryLines, lineAccounts };
    }
    async generateWithholdingCertificates(tx, actor, inv, documentNumber, partner) {
        const groups = new Map();
        for (const line of inv.lines) {
            if (!line.withholdingTaxCodeId || !line.withholdingTaxType || line.withholdingTaxAmount.lte(0))
                continue;
            const key = `${line.withholdingTaxCodeId ?? ''}|${line.withholdingTaxType}|${line.withholdingTaxObjectCode ?? ''}|${line.withholdingTaxRate.toFixed(2)}`;
            const gross = (0, invoicing_constants_1.lineUntaxed)(line);
            const existing = groups.get(key);
            if (existing) {
                existing.grossAmount = existing.grossAmount.add(gross);
                existing.taxAmount = existing.taxAmount.add(line.withholdingTaxAmount);
            }
            else {
                groups.set(key, {
                    withholdingTaxCodeId: line.withholdingTaxCodeId,
                    taxType: line.withholdingTaxType,
                    taxObjectCode: line.withholdingTaxObjectCode ?? '24-104-01',
                    taxNameSnapshot: line.withholdingTaxNameSnapshot ?? line.withholdingTaxType,
                    taxRate: line.withholdingTaxRate,
                    grossAmount: gross,
                    taxAmount: line.withholdingTaxAmount,
                });
            }
        }
        if (groups.size === 0)
            return;
        const isCredit = inv.documentType === 'VENDOR_CREDIT_NOTE' || inv.documentType === 'CUSTOMER_CREDIT_NOTE';
        const direction = inv.documentType === 'VENDOR_BILL' || inv.documentType === 'VENDOR_CREDIT_NOTE' ? 'OUTBOUND_VENDOR' : 'INBOUND_CUSTOMER';
        const reportedPeriod = (0, date_range_1.jakartaDay)(inv.invoiceDate).toISOString().slice(0, 7);
        const sign = isCredit ? new client_1.Prisma.Decimal(-1) : new client_1.Prisma.Decimal(1);
        const originals = isCredit && inv.reversedInvoiceId
            ? await tx.withholdingCertificate.findMany({
                where: { invoiceId: inv.reversedInvoiceId, status: { not: 'CANCELLED' }, correctsCertificateId: null },
                orderBy: { createdAt: 'asc' },
            })
            : [];
        for (const g of groups.values()) {
            const certificateNumber = await this.repo.generateNumber(tx, actor.tenantId, actor.companyId, 'WITHHOLDING_CERTIFICATE', isCredit ? 'BUPOT-KOR' : 'BUPOT', inv.invoiceDate);
            const original = originals.find((o) => o.withholdingTaxCodeId === g.withholdingTaxCodeId) ?? null;
            await tx.withholdingCertificate.create({
                data: {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    invoiceId: inv.id,
                    invoiceNumberSnapshot: documentNumber,
                    direction,
                    status: 'POSTED',
                    certificateNumber,
                    certificateDate: inv.invoiceDate,
                    withholdingTaxCodeId: g.withholdingTaxCodeId,
                    taxType: g.taxType,
                    taxObjectCode: g.taxObjectCode,
                    taxNameSnapshot: g.taxNameSnapshot,
                    partnerId: inv.partnerId,
                    partnerNameSnapshot: inv.partnerNameSnapshot,
                    partnerTaxIdTypeSnapshot: original ? original.partnerTaxIdTypeSnapshot : partner.taxIdType,
                    partnerTaxIdSnapshot: original ? original.partnerTaxIdSnapshot : partner.taxIdNumber,
                    partnerNitkuSnapshot: original ? original.partnerNitkuSnapshot : partner.nitku,
                    grossAmount: g.grossAmount.mul(sign),
                    taxRate: g.taxRate,
                    taxAmount: g.taxAmount.mul(sign),
                    correctsCertificateId: original?.id ?? null,
                    reportedPeriod,
                    createdById: actor.userId,
                },
            });
        }
    }
    async refreshOrderStatus(tx, inv) {
        let { salesOrderId, purchaseOrderId } = inv;
        if (!salesOrderId && !purchaseOrderId && inv.reversedInvoiceId) {
            const credited = await tx.invoice.findUnique({ where: { id: inv.reversedInvoiceId }, select: { salesOrderId: true, purchaseOrderId: true } });
            salesOrderId = credited?.salesOrderId ?? null;
            purchaseOrderId = credited?.purchaseOrderId ?? null;
        }
        if (salesOrderId)
            await this.quantities.refreshSalesInvoiceStatus(tx, salesOrderId);
        if (purchaseOrderId)
            await this.quantities.refreshPurchaseStatus(tx, purchaseOrderId);
    }
    async assertCreditNoteWithinOriginal(tx, cn) {
        if (!cn.reversedInvoiceId)
            return;
        const original = await tx.invoice.findUniqueOrThrow({ where: { id: cn.reversedInvoiceId } });
        if (original.status !== 'POSTED')
            throw new common_1.BadRequestException('The origin document of the credit note is no longer POSTED');
        const credited = await tx.invoice.aggregate({ where: { reversedInvoiceId: original.id, status: 'POSTED' }, _sum: { totalAmount: true } });
        let remaining = original.totalAmount.sub(credited._sum.totalAmount ?? invoicing_constants_1.ZERO);
        if (original.isDownPayment && original.documentType === 'CUSTOMER_INVOICE') {
            remaining = remaining.sub(await this.quantities.deductedAmount(tx, original.id));
            if (cn.totalAmount.gt(remaining)) {
                throw new common_1.BadRequestException(`The credit note amount ${(0, invoicing_constants_1.formatIdr)(cn.totalAmount)} exceeds what is left of this down payment (${(0, invoicing_constants_1.formatIdr)(client_1.Prisma.Decimal.max(invoicing_constants_1.ZERO, remaining))}): the rest was already deducted on a final invoice`);
            }
        }
        if (cn.totalAmount.gt(remaining)) {
            throw new common_1.BadRequestException(`The credit note amount ${(0, invoicing_constants_1.formatIdr)(cn.totalAmount)} exceeds the remaining creditable amount ${(0, invoicing_constants_1.formatIdr)(remaining)}`);
        }
    }
    async assertCreditNoteLinesWithinOriginal(tx, cn) {
        if (!cn.reversedInvoiceId)
            return;
        const original = await tx.invoice.findUniqueOrThrow({ where: { id: cn.reversedInvoiceId }, include: { lines: { orderBy: { sequence: 'asc' } } } });
        const earlier = await tx.invoice.findMany({ where: { reversedInvoiceId: original.id, status: 'POSTED', id: { not: cn.id } }, include: { lines: { orderBy: { sequence: 'asc' } } } });
        const mine = [...cn.lines].sort((a, b) => a.sequence - b.sequence);
        if (mine.length !== original.lines.length)
            throw new common_1.BadRequestException('The lines of a credit note have to match the lines of its origin document');
        if (original.lines.some((l) => l.lineKind === 'DOWN_PAYMENT_DEDUCTION')) {
            const partial = mine.some((line, i) => line.lineKind === 'PRODUCT' && !line.quantity.eq(original.lines[i].quantity));
            if (partial || earlier.length > 0) {
                throw new common_1.BadRequestException('An invoice that deducted a down payment can only be credited in full: all quantities as invoiced, in one credit note');
            }
        }
        mine.forEach((line, i) => {
            const origin = original.lines[i];
            if (line.lineKind !== 'PRODUCT')
                return;
            const credited = earlier.reduce((sum, other) => sum.add(other.lines.find((l) => l.sequence === origin.sequence)?.quantity ?? invoicing_constants_1.ZERO), invoicing_constants_1.ZERO);
            const room = origin.quantity.sub(credited);
            if (line.quantity.gt(room)) {
                throw new common_1.BadRequestException(`Line ${i + 1} of the credit note credits ${line.quantity.toString()} but only ${room.toString()} of the ${origin.quantity.toString()} charged on the origin document is left to credit`);
            }
            const net = (l) => l.unitPrice.mul(new client_1.Prisma.Decimal(100).sub(l.discountPercent)).div(100);
            if (net(line).gt(net(origin))) {
                throw new common_1.BadRequestException(`Line ${i + 1} of the credit note cannot credit a higher price after discount than the origin document line charged`);
            }
            if ((line.taxCodeId ?? null) !== (origin.taxCodeId ?? null) || (line.withholdingTaxCodeId ?? null) !== (origin.withholdingTaxCodeId ?? null)) {
                throw new common_1.BadRequestException(`Line ${i + 1} of the credit note has to keep the tax and withholding of the origin document line`);
            }
        });
    }
    async applyCreditNote(tx, actor, creditNoteId, originalId, creditTotal) {
        const original = await tx.invoice.findUniqueOrThrow({ where: { id: originalId } });
        const due = original.totalAmount.sub(original.amountPaid);
        const applied = (0, invoicing_constants_1.money)(client_1.Prisma.Decimal.min(due, creditTotal));
        if (!applied.gt(0))
            return invoicing_constants_1.ZERO;
        await tx.documentAllocation.create({
            data: { tenantId: actor.tenantId, companyId: actor.companyId, invoiceId: originalId, creditNoteId, amount: applied },
        });
        await this.adjustPaid(tx, originalId, applied);
        await this.adjustPaid(tx, creditNoteId, applied);
        return applied;
    }
    async reapplyCreditNotes(tx, actor, invoiceIds) {
        for (const invoiceId of Array.from(new Set(invoiceIds))) {
            const creditNotes = await tx.invoice.findMany({
                where: { reversedInvoiceId: invoiceId, status: 'POSTED', tenantId: actor.tenantId, companyId: actor.companyId },
                orderBy: { postedAt: 'asc' },
                select: { id: true, totalAmount: true, amountPaid: true },
            });
            for (const cn of creditNotes) {
                const unapplied = cn.totalAmount.sub(cn.amountPaid);
                if (!unapplied.gt(0))
                    continue;
                await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, [cn.id]);
                await this.applyCreditNote(tx, actor, cn.id, invoiceId, unapplied);
            }
        }
    }
    async outstandingCredits(actor, invoiceId) {
        const inv = await this.prisma.invoice.findFirst({
            where: { id: invoiceId, tenantId: actor.tenantId, companyId: actor.companyId },
            select: { documentType: true, status: true, partnerId: true, totalAmount: true, amountPaid: true, isDownPayment: true },
        });
        if (!inv)
            throw new common_1.NotFoundException('Document not found');
        const meta = invoicing_constants_1.DOCUMENT_TYPES[inv.documentType];
        if (meta.isCreditNote || inv.status !== 'POSTED' || !inv.totalAmount.sub(inv.amountPaid).gt(0))
            return [];
        const payments = await this.repo.unallocatedPayments(this.prisma, actor.tenantId, actor.companyId, {
            partnerId: inv.partnerId,
            partnerType: meta.side,
            direction: meta.settlementDirection,
        });
        const creditNotes = await this.prisma.invoice.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId, partnerId: inv.partnerId, documentType: (0, invoicing_constants_1.creditNoteTypeFor)(inv.documentType), status: 'POSTED', isDownPayment: false },
            orderBy: { postedAt: 'asc' },
            select: { id: true, documentNumber: true, invoiceDate: true, totalAmount: true, amountPaid: true },
        });
        return [
            ...payments.map((p) => ({ kind: 'PAYMENT', id: p.id, number: p.paymentNumber, date: p.paymentDate.toISOString(), amount: p.amount.toFixed(2), available: p.unallocated.toFixed(2) })),
            ...creditNotes
                .filter((c) => c.totalAmount.sub(c.amountPaid).gt(0))
                .map((c) => ({ kind: 'CREDIT_NOTE', id: c.id, number: c.documentNumber, date: c.invoiceDate.toISOString(), amount: c.totalAmount.toFixed(2), available: c.totalAmount.sub(c.amountPaid).toFixed(2) })),
        ];
    }
    async applyCredit(actor, invoiceId, dto) {
        if (Boolean(dto.paymentId) === Boolean(dto.creditNoteId))
            throw new common_1.BadRequestException('Choose a payment or a credit note to apply');
        const applied = await this.prisma.$transaction(async (tx) => {
            if (dto.paymentId) {
                const rows = await tx.$queryRaw `
          SELECT id FROM mod_invoicing_payments WHERE id = ${dto.paymentId} AND "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId} FOR UPDATE`;
                if (rows.length === 0)
                    throw new common_1.NotFoundException('Payment not found');
            }
            const lockIds = [invoiceId, ...(dto.creditNoteId ? [dto.creditNoteId] : [])];
            if ((await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, lockIds)) !== lockIds.length)
                throw new common_1.NotFoundException('Document not found');
            const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
            const meta = invoicing_constants_1.DOCUMENT_TYPES[inv.documentType];
            if (meta.isCreditNote)
                throw new common_1.BadRequestException('Credits are applied to invoices and bills');
            if (inv.status !== 'POSTED')
                throw new common_1.BadRequestException('Only a posted document can be settled');
            const due = inv.totalAmount.sub(inv.amountPaid);
            if (!due.gt(0))
                throw new common_1.BadRequestException('This document has nothing left to pay');
            let available;
            let creditLabel;
            if (dto.paymentId) {
                const [row] = await this.repo.unallocatedPayments(tx, actor.tenantId, actor.companyId, {
                    paymentId: dto.paymentId,
                    partnerId: inv.partnerId,
                    partnerType: meta.side,
                    direction: meta.settlementDirection,
                });
                if (!row)
                    throw new common_1.BadRequestException('This payment has nothing left to apply to this document (another partner, another direction, cancelled or fully applied)');
                available = row.unallocated;
                creditLabel = row.paymentNumber;
            }
            else {
                const cn = await tx.invoice.findFirst({ where: { id: dto.creditNoteId, tenantId: actor.tenantId, companyId: actor.companyId } });
                if (!cn || cn.status !== 'POSTED' || cn.documentType !== (0, invoicing_constants_1.creditNoteTypeFor)(inv.documentType) || cn.partnerId !== inv.partnerId || cn.isDownPayment) {
                    throw new common_1.BadRequestException('This credit note cannot be applied to this document');
                }
                available = cn.totalAmount.sub(cn.amountPaid);
                if (!available.gt(0))
                    throw new common_1.BadRequestException('This credit note is already fully applied');
                creditLabel = cn.documentNumber ?? 'credit note';
            }
            const amount = dto.amount !== undefined ? (0, invoicing_constants_1.money)(dto.amount) : (0, invoicing_constants_1.money)(client_1.Prisma.Decimal.min(available, due));
            if (!amount.gt(0))
                throw new common_1.BadRequestException('Nothing to apply');
            if (amount.gt(available))
                throw new common_1.BadRequestException(`The amount ${(0, invoicing_constants_1.formatIdr)(amount)} exceeds what ${creditLabel} still holds (${(0, invoicing_constants_1.formatIdr)(available)})`);
            if (amount.gt(due))
                throw new common_1.BadRequestException(`The amount ${(0, invoicing_constants_1.formatIdr)(amount)} exceeds what is due on this document (${(0, invoicing_constants_1.formatIdr)(due)})`);
            await tx.documentAllocation.create({
                data: { tenantId: actor.tenantId, companyId: actor.companyId, invoiceId, amount, ...(dto.paymentId ? { paymentId: dto.paymentId } : { creditNoteId: dto.creditNoteId }) },
            });
            await this.adjustPaid(tx, invoiceId, amount);
            if (dto.creditNoteId)
                await this.adjustPaid(tx, dto.creditNoteId, amount);
            return { amount, creditLabel, documentNumber: inv.documentNumber };
        }, exports.TX_OPTIONS);
        await this.log(actor, 'invoicing.credit.applied', invoiceId, { credit: applied.creditLabel, amount: applied.amount.toFixed(2), documentNumber: applied.documentNumber });
        return this.get(actor, invoiceId);
    }
    async removeCredit(actor, invoiceId, allocationId) {
        const info = await this.prisma.$transaction(async (tx) => {
            const alloc = await tx.documentAllocation.findFirst({ where: { id: allocationId, invoiceId, tenantId: actor.tenantId, companyId: actor.companyId, status: 'ACTIVE' } });
            if (!alloc)
                throw new common_1.NotFoundException('Allocation not found or already removed');
            if (alloc.paymentId) {
                await tx.$queryRaw `SELECT id FROM mod_invoicing_payments WHERE id = ${alloc.paymentId} FOR UPDATE`;
            }
            const lockIds = [invoiceId, ...(alloc.creditNoteId ? [alloc.creditNoteId] : [])];
            await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, lockIds);
            const fresh = await tx.documentAllocation.findUniqueOrThrow({ where: { id: allocationId } });
            if (fresh.status !== 'ACTIVE')
                throw new common_1.ConflictException('This allocation was already removed');
            if (alloc.paymentId) {
                const [payment, active] = await Promise.all([
                    tx.payment.findUniqueOrThrow({ where: { id: alloc.paymentId }, select: { amount: true } }),
                    tx.documentAllocation.aggregate({ where: { paymentId: alloc.paymentId, status: 'ACTIVE' }, _sum: { amount: true } }),
                ]);
                if ((active._sum.amount ?? invoicing_constants_1.ZERO).gt(payment.amount)) {
                    throw new common_1.BadRequestException('This payment settled more than it received (a short pay written off to the difference account). Cancel the payment instead of removing one allocation');
                }
            }
            await this.reverseAllocation(tx, allocationId, invoiceId, alloc.creditNoteId, alloc.amount);
            return { amount: alloc.amount };
        }, exports.TX_OPTIONS);
        await this.log(actor, 'invoicing.credit.removed', invoiceId, { allocationId, amount: info.amount.toFixed(2) });
        return this.get(actor, invoiceId);
    }
    async reverseAllocation(tx, allocationId, invoiceId, creditNoteId, amount) {
        await tx.documentAllocation.update({ where: { id: allocationId }, data: { status: 'REVERSED' } });
        await this.adjustPaid(tx, invoiceId, amount.neg());
        if (creditNoteId)
            await this.adjustPaid(tx, creditNoteId, amount.neg());
    }
    async adjustPaid(tx, invoiceId, delta) {
        const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { totalAmount: true, amountPaid: true } });
        const paid = inv.amountPaid.add(delta);
        if (paid.isNegative() || paid.gt(inv.totalAmount))
            throw new common_1.ConflictException('The allocations exceed the document amount');
        await tx.invoice.update({ where: { id: invoiceId }, data: { amountPaid: paid, paymentState: paymentStateFor(inv.totalAmount, paid) } });
    }
    async log(actor, action, entityId, payload) {
        await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'Invoice', entityId, payload });
    }
    async logIn(tx, actor, action, entityId, payload) {
        await this.audit.logIn(tx, { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'Invoice', entityId, payload });
    }
};
exports.InvoicesService = InvoicesService;
exports.InvoicesService = InvoicesService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        invoicing_repository_1.InvoicingRepository,
        ledger_service_1.LedgerService,
        order_quantities_service_1.OrderQuantitiesService,
        posting_hooks_service_1.PostingHooksService,
        taxes_service_1.TaxesService])
], InvoicesService);
const taxSnapshot = (p) => ({
    partnerTaxIdTypeSnapshot: p.taxIdType,
    partnerTaxIdSnapshot: p.taxIdNumber,
    partnerNitkuSnapshot: p.nitku,
});
const partnerSnapshot = (p) => ({
    partnerId: p.id,
    partnerNameSnapshot: p.name,
    partnerAddressSnapshot: p.address,
    ...taxSnapshot(p),
});
exports.partnerSnapshot = partnerSnapshot;
//# sourceMappingURL=invoices.service.js.map