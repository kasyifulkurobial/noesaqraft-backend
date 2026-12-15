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
exports.PaymentsService = void 0;
const date_range_1 = require("../../common/date-range");
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const invoicing_repository_1 = require("./invoicing.repository");
const ledger_service_1 = require("./ledger.service");
const invoices_service_1 = require("./invoices.service");
const invoicing_constants_1 = require("./invoicing.constants");
const audit_service_1 = require("../../core/audit/audit.service");
const PAYMENT_CURRENCY = 'IDR';
let PaymentsService = class PaymentsService {
    prisma;
    repo;
    ledger;
    invoices;
    audit;
    constructor(prisma, repo, ledger, invoices, audit) {
        this.prisma = prisma;
        this.repo = repo;
        this.ledger = ledger;
        this.invoices = invoices;
        this.audit = audit;
    }
    async get(actor, id) {
        const p = await this.repo.findPayment(this.prisma, actor.tenantId, actor.companyId, id);
        if (!p)
            throw new common_1.NotFoundException('Payment not found');
        return p;
    }
    list(actor, q) {
        return this.repo.findPayments(actor.tenantId, actor.companyId, q);
    }
    async register(actor, dto) {
        const replay = await this.byKey(actor, dto.idempotencyKey);
        if (replay)
            return replay;
        const allocationInputs = dto.allocations ?? [];
        const ids = allocationInputs.map((a) => a.invoiceId);
        if (new Set(ids).size !== ids.length)
            throw new common_1.BadRequestException('Each document can be allocated only once per payment');
        if (ids.length === 0 && dto.amount === undefined)
            throw new common_1.BadRequestException('A payment needs documents to allocate to, or an amount');
        if (ids.length === 0 && (!dto.partnerId || !dto.partnerType))
            throw new common_1.BadRequestException('A payment without documents needs the partner and whether it is a customer or a vendor');
        await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
        let paymentId;
        try {
            paymentId = await this.prisma.$transaction(async (tx) => {
                const journal = await tx.financialJournal.findFirst({
                    where: { id: dto.journalId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, type: { in: ['CASH', 'BANK'] } },
                });
                if (!journal?.defaultAccountId)
                    throw new common_1.BadRequestException('The payment journal must be an active cash or bank journal of this company');
                if ((await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, ids)) !== ids.length) {
                    throw new common_1.BadRequestException('Document not found or belongs to another company');
                }
                const duplicate = await tx.payment.findUnique({
                    where: { companyId_idempotencyKey: { companyId: actor.companyId, idempotencyKey: dto.idempotencyKey } },
                    select: { id: true },
                });
                if (duplicate)
                    return duplicate.id;
                const docs = ids.length > 0 ? await tx.invoice.findMany({ where: { id: { in: ids } } }) : [];
                let partner;
                let meta;
                if (docs.length > 0) {
                    const first = docs[0];
                    meta = invoicing_constants_1.DOCUMENT_TYPES[first.documentType];
                    partner = { id: first.partnerId, name: first.partnerNameSnapshot };
                    if (dto.partnerId && dto.partnerId !== first.partnerId)
                        throw new common_1.BadRequestException('The documents belong to another partner');
                }
                else {
                    const contact = await tx.contact.findFirst({ where: { id: dto.partnerId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true, name: true, isCustomer: true, isVendor: true } });
                    if (!contact)
                        throw new common_1.BadRequestException('Partner not found');
                    if (dto.partnerType === 'CUSTOMER' ? !contact.isCustomer : !contact.isVendor) {
                        throw new common_1.BadRequestException(`${contact.name} is not a ${dto.partnerType === 'CUSTOMER' ? 'customer' : 'vendor'}`);
                    }
                    meta = { side: dto.partnerType, settlementDirection: dto.partnerType === 'CUSTOMER' ? 'INBOUND' : 'OUTBOUND' };
                    partner = { id: contact.id, name: contact.name };
                }
                const allocations = allocationInputs.map((a) => {
                    const doc = docs.find((d) => d.id === a.invoiceId);
                    const label = doc.documentNumber ?? 'draft';
                    if (doc.status !== 'POSTED')
                        throw new common_1.BadRequestException(`Document ${label} is not posted or is cancelled`);
                    if (doc.partnerId !== partner.id)
                        throw new common_1.BadRequestException('All documents in one payment must belong to the same partner');
                    const docMeta = invoicing_constants_1.DOCUMENT_TYPES[doc.documentType];
                    if (docMeta.side !== meta.side || docMeta.settlementDirection !== meta.settlementDirection) {
                        throw new common_1.BadRequestException('Documents with different payment directions cannot be combined in one payment');
                    }
                    if (doc.currencyCode !== PAYMENT_CURRENCY)
                        throw new common_1.BadRequestException('The document currency is not supported for this payment');
                    const amount = (0, invoicing_constants_1.money)(a.amount);
                    const due = doc.totalAmount.sub(doc.amountPaid);
                    if (amount.gt(due)) {
                        throw new common_1.BadRequestException(`The allocation ${(0, invoicing_constants_1.formatIdr)(amount)} exceeds the amount due on ${label} of ${(0, invoicing_constants_1.formatIdr)(due)}`);
                    }
                    return { doc, amount };
                });
                const allocated = (0, invoicing_constants_1.sum)(allocations.map((a) => a.amount));
                const total = dto.amount !== undefined ? (0, invoicing_constants_1.money)(dto.amount) : allocated;
                const difference = total.sub(allocated);
                const writeOff = dto.differenceHandling === 'WRITE_OFF' && !difference.isZero();
                let writeoffAccountId = null;
                if (writeOff) {
                    if (allocations.length === 0)
                        throw new common_1.BadRequestException('A difference can only be written off against documents');
                    if (!dto.writeoffAccountId)
                        throw new common_1.BadRequestException('Choose the difference account to write the difference off to');
                    const account = await tx.financialAccount.findFirst({ where: { id: dto.writeoffAccountId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true } });
                    if (!account)
                        throw new common_1.BadRequestException('The difference account was not found or is inactive');
                    if ((0, invoicing_constants_1.isControlRole)(account.role))
                        throw new common_1.BadRequestException('The difference cannot be written off to a receivable or payable account');
                    writeoffAccountId = account.id;
                }
                else if (total.lt(allocated)) {
                    throw new common_1.BadRequestException(`The amount ${(0, invoicing_constants_1.formatIdr)(total)} is less than the documents it is allocated to (${(0, invoicing_constants_1.formatIdr)(allocated)}). Mark the difference as written off, or allocate less.`);
                }
                const remainder = writeOff ? new client_1.Prisma.Decimal(0) : difference;
                const paymentDate = dto.paymentDate ? new Date(dto.paymentDate) : (0, date_range_1.jakartaDay)();
                const direction = meta.settlementDirection;
                const paymentNumber = await this.repo.generateNumber(tx, actor.tenantId, actor.companyId, `PAYMENT_${direction}`, direction === 'INBOUND' ? 'PAY/IN' : 'PAY/OUT', paymentDate);
                const payment = await tx.payment.create({
                    data: {
                        tenantId: actor.tenantId,
                        companyId: actor.companyId,
                        paymentNumber,
                        direction,
                        partnerType: meta.side,
                        partnerId: partner.id,
                        journalId: journal.id,
                        method: dto.method,
                        paymentDate,
                        amount: total,
                        writtenOffAmount: writeOff && difference.gt(0) ? difference : new client_1.Prisma.Decimal(0),
                        reference: dto.reference?.trim() || null,
                        idempotencyKey: dto.idempotencyKey,
                        createdById: actor.userId,
                        allocations: {
                            create: allocations.map((a) => ({ tenantId: actor.tenantId, companyId: actor.companyId, invoiceId: a.doc.id, amount: a.amount })),
                        },
                    },
                });
                for (const a of allocations)
                    await this.invoices.adjustPaid(tx, a.doc.id, a.amount);
                const partnerAccount = await this.ledger.accountByRole(tx, actor.companyId, meta.side === 'CUSTOMER' ? 'RECEIVABLE' : 'PAYABLE');
                const inbound = direction === 'INBOUND';
                await this.ledger.post(tx, {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    journalId: journal.id,
                    sourceKey: `payment:${payment.id}:post`,
                    date: paymentDate,
                    reference: `${paymentNumber} · ${partner.name}`,
                    paymentId: payment.id,
                    createdById: actor.userId,
                    lines: [
                        { accountId: journal.defaultAccountId, partnerId: partner.id, label: `Pembayaran ${paymentNumber}`, ...(inbound ? { debit: total } : { credit: total }) },
                        ...allocations.map((a) => ({
                            accountId: partnerAccount.id,
                            partnerId: partner.id,
                            label: `Pelunasan ${a.doc.documentNumber}`,
                            ...(inbound ? { credit: a.amount } : { debit: a.amount }),
                        })),
                        ...(writeOff && writeoffAccountId
                            ? [{
                                    accountId: writeoffAccountId,
                                    partnerId: partner.id,
                                    label: dto.writeoffLabel?.trim() || `Selisih pembayaran ${paymentNumber}`,
                                    ...((inbound ? difference.gt(0) : difference.lt(0)) ? { credit: difference.abs() } : { debit: difference.abs() }),
                                }]
                            : []),
                        ...(remainder.gt(0)
                            ? [{
                                    accountId: partnerAccount.id,
                                    partnerId: partner.id,
                                    label: allocations.length > 0 ? `Kelebihan bayar ${paymentNumber}` : `Uang muka ${paymentNumber}`,
                                    ...(inbound ? { credit: remainder } : { debit: remainder }),
                                }]
                            : []),
                    ],
                });
                await this.logIn(tx, actor, 'invoicing.payment.registered', payment.id, {
                    paymentNumber,
                    amount: total.toFixed(2),
                    documents: ids,
                    differenceHandling: writeOff ? 'WRITE_OFF' : 'KEEP_OPEN',
                    writtenOffAmount: payment.writtenOffAmount.toFixed(2),
                    writeoffAccountId,
                    unallocatedAmount: remainder.toFixed(2),
                });
                return payment.id;
            }, invoices_service_1.TX_OPTIONS);
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
                const existing = await this.byKey(actor, dto.idempotencyKey);
                if (existing)
                    return existing;
            }
            throw err;
        }
        return this.get(actor, paymentId);
    }
    async refund(actor, sourceId, dto) {
        const replay = await this.byKey(actor, dto.idempotencyKey);
        if (replay)
            return replay;
        await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
        let paymentId;
        try {
            paymentId = await this.prisma.$transaction(async (tx) => {
                const locked = await tx.$queryRaw `
          SELECT id FROM mod_invoicing_payments WHERE id = ${sourceId} AND "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId} FOR UPDATE`;
                if (locked.length === 0)
                    throw new common_1.NotFoundException('Payment not found');
                const duplicate = await tx.payment.findUnique({ where: { companyId_idempotencyKey: { companyId: actor.companyId, idempotencyKey: dto.idempotencyKey } }, select: { id: true } });
                if (duplicate)
                    return duplicate.id;
                const source = await tx.payment.findUniqueOrThrow({ where: { id: sourceId }, include: { partner: { select: { name: true } } } });
                const normal = (source.partnerType === 'CUSTOMER' && source.direction === 'INBOUND') || (source.partnerType === 'VENDOR' && source.direction === 'OUTBOUND');
                if (source.status !== 'POSTED' || source.refundOfId || !normal) {
                    throw new common_1.BadRequestException('Only a posted payment received from a customer or made to a vendor holds a credit that can be refunded');
                }
                const [row] = await this.repo.unallocatedPayments(tx, actor.tenantId, actor.companyId, { paymentId: sourceId });
                const available = row?.unallocated ?? new client_1.Prisma.Decimal(0);
                if (!available.gt(0))
                    throw new common_1.BadRequestException('This payment has no open credit left to refund');
                const amount = dto.amount !== undefined ? (0, invoicing_constants_1.money)(dto.amount) : available;
                if (amount.gt(available))
                    throw new common_1.BadRequestException(`The refund ${(0, invoicing_constants_1.formatIdr)(amount)} exceeds the open credit of ${source.paymentNumber} (${(0, invoicing_constants_1.formatIdr)(available)})`);
                const journal = await tx.financialJournal.findFirst({
                    where: { id: dto.journalId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, type: { in: ['CASH', 'BANK'] } },
                });
                if (!journal?.defaultAccountId)
                    throw new common_1.BadRequestException('The payment journal must be an active cash or bank journal of this company');
                const paymentDate = dto.paymentDate ? new Date(dto.paymentDate) : (0, date_range_1.jakartaDay)();
                const direction = source.direction === 'INBOUND' ? 'OUTBOUND' : 'INBOUND';
                const paymentNumber = await this.repo.generateNumber(tx, actor.tenantId, actor.companyId, `PAYMENT_${direction}`, direction === 'INBOUND' ? 'PAY/IN' : 'PAY/OUT', paymentDate);
                const payment = await tx.payment.create({
                    data: {
                        tenantId: actor.tenantId,
                        companyId: actor.companyId,
                        paymentNumber,
                        direction,
                        partnerType: source.partnerType,
                        partnerId: source.partnerId,
                        journalId: journal.id,
                        method: dto.method,
                        paymentDate,
                        amount,
                        reference: dto.reference?.trim() || `Pengembalian ${source.paymentNumber}`,
                        idempotencyKey: dto.idempotencyKey,
                        refundOfId: source.id,
                        createdById: actor.userId,
                    },
                });
                const partnerAccount = await this.ledger.accountByRole(tx, actor.companyId, source.partnerType === 'CUSTOMER' ? 'RECEIVABLE' : 'PAYABLE');
                const inbound = direction === 'INBOUND';
                await this.ledger.post(tx, {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    journalId: journal.id,
                    sourceKey: `payment:${payment.id}:post`,
                    date: paymentDate,
                    reference: `${paymentNumber} · ${source.partner.name}`,
                    paymentId: payment.id,
                    createdById: actor.userId,
                    lines: [
                        { accountId: journal.defaultAccountId, partnerId: source.partnerId, label: `Pengembalian ${source.paymentNumber}`, ...(inbound ? { debit: amount } : { credit: amount }) },
                        { accountId: partnerAccount.id, partnerId: source.partnerId, label: `Pengembalian kredit ${source.paymentNumber}`, ...(inbound ? { credit: amount } : { debit: amount }) },
                    ],
                });
                await this.logIn(tx, actor, 'invoicing.payment.refunded', payment.id, { paymentNumber, refundOf: source.paymentNumber, amount: amount.toFixed(2) });
                return payment.id;
            }, invoices_service_1.TX_OPTIONS);
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
                const existing = await this.byKey(actor, dto.idempotencyKey);
                if (existing)
                    return existing;
            }
            throw err;
        }
        return this.get(actor, paymentId);
    }
    async cancel(actor, id, dto) {
        const reason = dto.reason.trim();
        const paymentNumber = await this.prisma.$transaction(async (tx) => {
            const rows = await tx.$queryRaw `
        SELECT id FROM mod_invoicing_payments WHERE id = ${id} AND "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId} FOR UPDATE`;
            if (rows.length === 0)
                throw new common_1.NotFoundException('Payment not found');
            const payment = await tx.payment.findUniqueOrThrow({ where: { id }, include: { allocations: { where: { status: 'ACTIVE' } } } });
            if (payment.status !== 'POSTED')
                throw new common_1.ConflictException('The payment is already cancelled');
            if (payment.version !== dto.version)
                throw new common_1.ConflictException(invoices_service_1.CONCURRENCY_MESSAGE);
            const refunds = await tx.payment.count({ where: { refundOfId: id, status: 'POSTED' } });
            if (refunds > 0)
                throw new common_1.BadRequestException('Part of this payment was refunded. Cancel the refund payments first.');
            await this.ledger.lockEntries(tx, { tenantId: actor.tenantId, companyId: actor.companyId, where: { paymentId: id } });
            const matched = await tx.bankReconciliationMatch.count({ where: { status: 'ACTIVE', entryLine: { entry: { paymentId: id } } } });
            if (matched > 0)
                throw new common_1.BadRequestException('This payment is reconciled with a bank statement line. Remove the match first.');
            await this.ledger.assertOriginalsInOpenPeriod(tx, { tenantId: actor.tenantId, companyId: actor.companyId, where: { paymentId: id }, what: 'This payment' });
            const invoiceIds = payment.allocations.map((a) => a.invoiceId);
            await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, invoiceIds);
            for (const a of payment.allocations)
                await this.invoices.reverseAllocation(tx, a.id, a.invoiceId, null, a.amount);
            await this.invoices.reapplyCreditNotes(tx, actor, invoiceIds);
            await this.ledger.reverseEntries(tx, { tenantId: actor.tenantId, companyId: actor.companyId, where: { paymentId: id }, reason, createdById: actor.userId, date: new Date() });
            const res = await tx.payment.updateMany({
                where: { id, version: dto.version, status: 'POSTED' },
                data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason, version: { increment: 1 } },
            });
            if (res.count === 0)
                throw new common_1.ConflictException(invoices_service_1.CONCURRENCY_MESSAGE);
            await this.logIn(tx, actor, 'invoicing.payment.cancelled', id, { paymentNumber: payment.paymentNumber, amount: payment.amount.toFixed(2), reason });
            return payment.paymentNumber;
        }, invoices_service_1.TX_OPTIONS);
        return this.get(actor, id);
    }
    async byKey(actor, idempotencyKey) {
        const existing = await this.prisma.payment.findUnique({ where: { companyId_idempotencyKey: { companyId: actor.companyId, idempotencyKey } }, select: { id: true } });
        return existing ? this.get(actor, existing.id) : null;
    }
    async logIn(tx, actor, action, entityId, payload) {
        await this.audit.logIn(tx, { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'Payment', entityId, payload });
    }
};
exports.PaymentsService = PaymentsService;
exports.PaymentsService = PaymentsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        invoicing_repository_1.InvoicingRepository,
        ledger_service_1.LedgerService,
        invoices_service_1.InvoicesService,
        audit_service_1.AuditService])
], PaymentsService);
//# sourceMappingURL=payments.service.js.map