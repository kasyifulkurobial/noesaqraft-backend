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
exports.OrderInvoicingService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const invoicing_repository_1 = require("./invoicing.repository");
const ledger_service_1 = require("./ledger.service");
const invoices_service_1 = require("./invoices.service");
const order_quantities_service_1 = require("./order-quantities.service");
const invoicing_constants_1 = require("./invoicing.constants");
const tax_amounts_1 = require("../../core/taxes/tax-amounts");
const ACTIVE = ['DRAFT', 'POSTED'];
let OrderInvoicingService = class OrderInvoicingService {
    prisma;
    repo;
    ledger;
    invoices;
    quantities;
    constructor(prisma, repo, ledger, invoices, quantities) {
        this.prisma = prisma;
        this.repo = repo;
        this.ledger = ledger;
        this.invoices = invoices;
        this.quantities = quantities;
    }
    async fromSalesOrder(actor, salesOrderId, dto) {
        const replay = await this.byRequestKey(actor, dto.requestKey, { salesOrderId, isDownPayment: dto.kind !== 'REGULAR' });
        if (replay)
            return replay;
        await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
        if (dto.basis === 'DELIVERED' && !(await this.quantities.inventoryInstalled(this.prisma, actor.tenantId))) {
            throw new common_1.BadRequestException('Penagihan berdasarkan pengiriman membutuhkan modul Inventory');
        }
        try {
            const result = await this.prisma.$transaction(async (tx) => {
                await this.lockConfirmed(tx, actor, 'sales', salesOrderId);
                const so = await tx.salesOrder.findUniqueOrThrow({
                    where: { id: salesOrderId },
                    select: { customerId: true, documentNumber: true, totalAmount: true, paymentTermId: true },
                });
                const partner = await this.invoices.resolvePartner(actor, so.customerId, 'CUSTOMER');
                if (dto.kind === 'REGULAR') {
                    const existing = await tx.invoice.findFirst({
                        where: { salesOrderId, documentType: 'CUSTOMER_INVOICE', isDownPayment: false, status: 'DRAFT' },
                        select: invoicing_repository_1.invoiceRefSelect,
                    });
                    if (existing)
                        return { invoice: (0, invoicing_repository_1.toRef)(existing), created: false };
                    const lines = await this.invoiceableLines(tx, actor, 'sales', salesOrderId, dto.basis ?? 'ORDERED');
                    const productTotal = (0, invoices_service_1.totalsOf)(lines).totalAmount;
                    lines.push(...(await this.downPaymentDeductions(tx, actor, salesOrderId, productTotal, lines.length)));
                    return this.createDraft(tx, actor, {
                        documentType: 'CUSTOMER_INVOICE',
                        partner,
                        salesOrderId,
                        paymentTermId: so.paymentTermId,
                        basis: dto.basis ?? 'ORDERED',
                        requestKey: dto.requestKey,
                        notes: `Ditagih dari ${so.documentNumber}`,
                        lines,
                    });
                }
                const amount = dto.kind === 'DOWN_PAYMENT_PERCENT'
                    ? (0, invoicing_constants_1.money)(so.totalAmount.mul(this.required(dto.percent, 'The down payment percentage is required')).div(100))
                    : (0, invoicing_constants_1.money)(this.required(dto.amount, 'The down payment amount is required'));
                if (!amount.gt(0))
                    throw new common_1.BadRequestException('The down payment amount must be greater than 0');
                const committed = (await this.quantities.undeductedDownPayments(tx, salesOrderId, ACTIVE)).add(await this.quantities.regularInvoicedAmount(tx, salesOrderId, ACTIVE));
                const remaining = so.totalAmount.sub(committed);
                if (amount.gt(remaining)) {
                    throw new common_1.BadRequestException(`The down payment ${(0, invoicing_constants_1.formatIdr)(amount)} exceeds the order amount not yet invoiced ${(0, invoicing_constants_1.formatIdr)(client_1.Prisma.Decimal.max(remaining, invoicing_constants_1.ZERO))}`);
                }
                const label = dto.kind === 'DOWN_PAYMENT_PERCENT' ? `Uang muka ${new client_1.Prisma.Decimal(dto.percent).toString()}% untuk ${so.documentNumber}` : `Uang muka untuk ${so.documentNumber}`;
                const one = new client_1.Prisma.Decimal(1);
                const dpTax = await this.downPaymentTax(tx, salesOrderId);
                return this.createDraft(tx, actor, {
                    documentType: 'CUSTOMER_INVOICE',
                    isDownPayment: true,
                    partner,
                    salesOrderId,
                    paymentTermId: so.paymentTermId,
                    requestKey: dto.requestKey,
                    notes: label,
                    lines: [
                        {
                            tenantId: actor.tenantId,
                            companyId: actor.companyId,
                            sequence: 1,
                            lineKind: 'DOWN_PAYMENT',
                            productNameSnapshot: label,
                            quantity: one,
                            unitPrice: amount,
                            discountPercent: invoicing_constants_1.ZERO,
                            ...dpTax,
                            ...(0, tax_amounts_1.taxedLineAmounts)(one, amount, invoicing_constants_1.ZERO, (0, tax_amounts_1.taxRuleOfLine)(dpTax)),
                        },
                    ],
                });
            }, invoices_service_1.TX_OPTIONS);
            await this.afterGenerate(actor, result, { salesOrderId, kind: dto.kind });
            return result;
        }
        catch (err) {
            return this.replayOnRace(actor, dto.requestKey, err, { salesOrderId, isDownPayment: dto.kind !== 'REGULAR' });
        }
    }
    async recurringFromSalesOrder(actor, salesOrderId, periodKey) {
        const requestKey = `sub-${salesOrderId}-${periodKey}`;
        const replay = await this.byRequestKey(actor, requestKey, { salesOrderId, isDownPayment: false });
        if (replay)
            return replay;
        await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
        try {
            const result = await this.prisma.$transaction(async (tx) => {
                await this.lockConfirmed(tx, actor, 'sales', salesOrderId);
                const so = await tx.salesOrder.findUniqueOrThrow({
                    where: { id: salesOrderId },
                    select: { customerId: true, documentNumber: true, paymentTermId: true },
                });
                const partner = await this.invoices.resolvePartner(actor, so.customerId, 'CUSTOMER');
                const lines = await this.invoiceableLines(tx, actor, 'sales', salesOrderId, 'RECURRING');
                return this.createDraft(tx, actor, {
                    documentType: 'CUSTOMER_INVOICE',
                    partner,
                    salesOrderId,
                    paymentTermId: so.paymentTermId,
                    basis: 'RECURRING',
                    requestKey,
                    notes: `Langganan ${so.documentNumber}, periode ${periodKey}`,
                    lines,
                    keepOrderStatus: true,
                });
            }, invoices_service_1.TX_OPTIONS);
            await this.afterGenerate(actor, result, { salesOrderId, kind: 'RECURRING', period: periodKey });
            return result;
        }
        catch (err) {
            return this.replayOnRace(actor, requestKey, err, { salesOrderId, isDownPayment: false });
        }
    }
    async fromPurchaseOrder(actor, purchaseOrderId, dto) {
        const replay = await this.byRequestKey(actor, dto.requestKey, { purchaseOrderId });
        if (replay)
            return replay;
        await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
        if (dto.basis === 'RECEIVED' && !(await this.quantities.inventoryInstalled(this.prisma, actor.tenantId))) {
            throw new common_1.BadRequestException('Penagihan berdasarkan penerimaan membutuhkan modul Inventory');
        }
        try {
            const result = await this.prisma.$transaction(async (tx) => {
                await this.lockConfirmed(tx, actor, 'purchase', purchaseOrderId);
                const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: purchaseOrderId }, select: { vendorId: true, documentNumber: true, paymentTermId: true } });
                const partner = await this.invoices.resolvePartner(actor, po.vendorId, 'VENDOR');
                const existing = await tx.invoice.findFirst({ where: { purchaseOrderId, documentType: 'VENDOR_BILL', status: 'DRAFT' }, select: invoicing_repository_1.invoiceRefSelect });
                if (existing)
                    return { invoice: (0, invoicing_repository_1.toRef)(existing), created: false };
                const lines = await this.invoiceableLines(tx, actor, 'purchase', purchaseOrderId, dto.basis ?? 'ORDERED');
                return this.createDraft(tx, actor, {
                    documentType: 'VENDOR_BILL',
                    partner,
                    purchaseOrderId,
                    paymentTermId: po.paymentTermId,
                    basis: dto.basis ?? 'ORDERED',
                    requestKey: dto.requestKey,
                    notes: `Ditagih dari ${po.documentNumber}`,
                    lines,
                });
            }, invoices_service_1.TX_OPTIONS);
            await this.afterGenerate(actor, result, { purchaseOrderId });
            return result;
        }
        catch (err) {
            return this.replayOnRace(actor, dto.requestKey, err, { purchaseOrderId });
        }
    }
    async orderSummary(actor, kind, orderId) {
        const link = kind === 'sales' ? { salesOrderId: orderId } : { purchaseOrderId: orderId };
        const order = kind === 'sales'
            ? await this.prisma.salesOrder.findFirst({ where: { id: orderId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { totalAmount: true } })
            : await this.prisma.purchaseOrder.findFirst({ where: { id: orderId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { totalAmount: true } });
        if (!order)
            throw new common_1.NotFoundException('Order not found');
        const docs = await this.prisma.invoice.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId, ...link }, select: invoicing_repository_1.invoiceRefSelect, orderBy: { createdAt: 'asc' } });
        const refs = docs.map(invoicing_repository_1.toRef);
        const isCredit = (t) => t.endsWith('CREDIT_NOTE');
        const live = docs.filter((d) => d.status !== 'CANCELLED');
        const net = (filter) => live.filter(filter).reduce((acc, d) => (isCredit(d.documentType) ? acc.sub(d.totalAmount) : acc.add(d.totalAmount)), invoicing_constants_1.ZERO);
        let downPaymentUndeducted = invoicing_constants_1.ZERO;
        if (kind === 'sales') {
            for (const dp of docs.filter((d) => d.isDownPayment && d.status === 'POSTED' && !isCredit(d.documentType))) {
                const remaining = dp.totalAmount.sub(await this.quantities.creditedAmount(this.prisma, dp.id)).sub(await this.quantities.deductedAmount(this.prisma, dp.id));
                if (remaining.gt(invoicing_constants_1.ZERO))
                    downPaymentUndeducted = downPaymentUndeducted.add(remaining);
            }
        }
        return {
            orderTotal: order.totalAmount.toFixed(2),
            invoicedAmount: (kind === 'sales' ? await this.quantities.regularInvoicedAmount(this.prisma, orderId, ACTIVE) : net((d) => !d.isDownPayment)).toFixed(2),
            downPaymentTotal: net((d) => d.isDownPayment).toFixed(2),
            downPaymentUndeducted: downPaymentUndeducted.toFixed(2),
            invoices: refs.filter((r) => !r.isDownPayment && !isCredit(r.documentType)),
            downPayments: refs.filter((r) => r.isDownPayment && !isCredit(r.documentType)),
            creditNotes: refs.filter((r) => isCredit(r.documentType)),
        };
    }
    async contactSummary(actor, contactId) {
        const base = { tenantId: actor.tenantId, companyId: actor.companyId, partnerId: contactId };
        const due = async (documentType) => {
            const open = async (type) => {
                const agg = await this.prisma.invoice.aggregate({ where: { ...base, documentType: type, status: 'POSTED' }, _sum: { totalAmount: true, amountPaid: true } });
                return (agg._sum.totalAmount ?? invoicing_constants_1.ZERO).sub(agg._sum.amountPaid ?? invoicing_constants_1.ZERO);
            };
            const [invoiced, credited] = await Promise.all([open(documentType), open(documentType === 'CUSTOMER_INVOICE' ? 'CUSTOMER_CREDIT_NOTE' : 'VENDOR_CREDIT_NOTE')]);
            return invoiced.sub(credited);
        };
        const [customerInvoices, vendorBills, payments, receivableDueGross, payableDueGross, contact] = await Promise.all([
            this.prisma.invoice.count({ where: { ...base, documentType: 'CUSTOMER_INVOICE' } }),
            this.prisma.invoice.count({ where: { ...base, documentType: 'VENDOR_BILL' } }),
            this.prisma.payment.count({ where: base }),
            due('CUSTOMER_INVOICE'),
            due('VENDOR_BILL'),
            this.prisma.contact.findFirst({
                where: { id: contactId, tenantId: actor.tenantId, companyId: actor.companyId },
                select: { creditLimit: true },
            }),
        ]);
        const customerCredit = (await this.repo.unallocatedPayments(this.prisma, actor.tenantId, actor.companyId, { partnerId: contactId, partnerType: 'CUSTOMER', direction: 'INBOUND' })).reduce((s, r) => s.add(r.unallocated), invoicing_constants_1.ZERO);
        const vendorCredit = (await this.repo.unallocatedPayments(this.prisma, actor.tenantId, actor.companyId, { partnerId: contactId, partnerType: 'VENDOR', direction: 'OUTBOUND' })).reduce((s, r) => s.add(r.unallocated), invoicing_constants_1.ZERO);
        const receivableDueDec = receivableDueGross.sub(customerCredit);
        const payableDueDec = payableDueGross.sub(vendorCredit);
        const creditLimitDec = contact?.creditLimit ?? invoicing_constants_1.ZERO;
        const creditLimit = creditLimitDec.toFixed(2);
        const availableCredit = creditLimitDec.gt(0)
            ? client_1.Prisma.Decimal.max(invoicing_constants_1.ZERO, creditLimitDec.sub(receivableDueDec)).toFixed(2)
            : '0.00';
        const creditExceeded = creditLimitDec.gt(0) && receivableDueDec.gt(creditLimitDec);
        return {
            customerInvoices,
            vendorBills,
            payments,
            receivableDue: receivableDueDec.toFixed(2),
            payableDue: payableDueDec.toFixed(2),
            customerCredit: customerCredit.toFixed(2),
            vendorCredit: vendorCredit.toFixed(2),
            creditLimit,
            availableCredit,
            creditExceeded,
        };
    }
    async invoiceableLines(tx, actor, kind, orderId, basis) {
        const orderLines = await this.quantities.orderLines(tx, kind, orderId);
        const invoiced = await this.quantities.invoicedQuantities(tx, kind, orderLines.map((l) => l.id), ACTIVE);
        const invInstalled = await this.quantities.inventoryInstalled(tx, actor.tenantId);
        const recurring = basis === 'RECURRING';
        const byOrder = basis === 'ORDERED' || recurring;
        const hasReceivedPolicyLine = !recurring &&
            kind === 'purchase' &&
            invInstalled &&
            orderLines.some((l) => l.productType === 'GOODS' && l.purchasePolicy === 'RECEIVED');
        const hasDeliveredPolicyLine = !recurring &&
            kind === 'sales' &&
            invInstalled &&
            orderLines.some((l) => l.productType === 'GOODS' && l.salesInvoicePolicy === 'DELIVERED');
        const needsShipped = !byOrder || hasReceivedPolicyLine || hasDeliveredPolicyLine;
        const shipped = needsShipped ? await this.quantities.shippedQuantities(tx, kind, orderLines) : null;
        const lines = [];
        for (const l of orderLines) {
            const useShippedForLine = l.productType === 'GOODS' &&
                (!byOrder ||
                    (!recurring && kind === 'purchase' && invInstalled && l.purchasePolicy === 'RECEIVED') ||
                    (!recurring && kind === 'sales' && invInstalled && l.salesInvoicePolicy === 'DELIVERED'));
            const cap = shipped && useShippedForLine ? (kind === 'sales' ? shipped.get(l.id) ?? invoicing_constants_1.ZERO : client_1.Prisma.Decimal.min(l.quantity, shipped.get(l.id) ?? invoicing_constants_1.ZERO)) : l.quantity;
            const quantity = recurring ? cap : cap.sub(invoiced.get(l.id) ?? invoicing_constants_1.ZERO);
            if (quantity.lte(0))
                continue;
            lines.push({
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                sequence: lines.length + 1,
                lineKind: 'PRODUCT',
                productId: l.productId,
                productNameSnapshot: l.productName,
                productSkuSnapshot: l.productSku,
                productTypeSnapshot: l.productType,
                description: l.description,
                quantity,
                uomId: l.uomId,
                uomNameSnapshot: l.uomName,
                unitPrice: l.unitPrice,
                discountPercent: l.discountPercent,
                ...l.tax,
                ...(l.analyticDistribution ? { analyticDistribution: l.analyticDistribution } : {}),
                ...(0, tax_amounts_1.taxedLineAmounts)(quantity, l.unitPrice, l.discountPercent, (0, tax_amounts_1.taxRuleOfLine)(l.tax), (0, tax_amounts_1.withholdingRuleOfLine)(l.tax)),
                ...(kind === 'sales' ? { salesOrderLineId: l.id } : { purchaseOrderLineId: l.id }),
            });
        }
        if (lines.length === 0) {
            const usingShipped = !byOrder || hasReceivedPolicyLine || hasDeliveredPolicyLine;
            throw new common_1.BadRequestException(!usingShipped
                ? 'Nothing to invoice: all order lines are already invoiced'
                : `Nothing to invoice: no ${kind === 'sales' ? 'delivered' : 'received'} quantity exceeds the quantity already invoiced`);
        }
        return lines;
    }
    async downPaymentTax(tx, salesOrderId) {
        const lines = await tx.salesOrderLine.findMany({ where: { salesOrderId, lineType: 'PRODUCT', isOptional: false } });
        const key = (l) => (l.taxCodeId ? `${l.taxCodeId}|${l.taxRate.toFixed(2)}|${l.taxDppNumerator}/${l.taxDppDenominator}` : 'none');
        const kinds = new Set(lines.map(key));
        if (kinds.size > 1) {
            throw new common_1.BadRequestException('A down payment cannot be created for an order with different taxes on its lines. Use the same tax on all lines or invoice without a down payment.');
        }
        const first = lines[0];
        if (!first || !first.taxCodeId)
            return emptySnapshot;
        return { ...(0, tax_amounts_1.snapshotOfLine)(first), taxPriceIncluded: true };
    }
    async downPaymentDeductions(tx, actor, salesOrderId, productTotal, offset) {
        const dps = await tx.invoice.findMany({
            where: { salesOrderId, documentType: 'CUSTOMER_INVOICE', isDownPayment: true, status: 'POSTED' },
            orderBy: { postedAt: 'asc' },
            include: { lines: { where: { lineKind: 'DOWN_PAYMENT' }, take: 1 } },
        });
        const result = [];
        let room = productTotal;
        for (const dp of dps) {
            if (!room.gt(0))
                break;
            const remaining = dp.totalAmount.sub(await this.quantities.creditedAmount(tx, dp.id)).sub(await this.quantities.deductedAmount(tx, dp.id));
            const amount = (0, invoicing_constants_1.money)(client_1.Prisma.Decimal.min(remaining, room));
            if (!amount.gt(0))
                continue;
            room = room.sub(amount);
            const one = new client_1.Prisma.Decimal(1);
            result.push({
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                sequence: offset + result.length + 1,
                lineKind: 'DOWN_PAYMENT_DEDUCTION',
                productNameSnapshot: `Pengurangan uang muka ${dp.documentNumber}`,
                quantity: one,
                unitPrice: amount.neg(),
                discountPercent: invoicing_constants_1.ZERO,
                ...(dp.lines[0] ? (0, tax_amounts_1.snapshotOfLine)(dp.lines[0]) : {}),
                ...(0, tax_amounts_1.taxedLineAmounts)(one, amount.neg(), invoicing_constants_1.ZERO, dp.lines[0] ? (0, tax_amounts_1.taxRuleOfLine)(dp.lines[0]) : null),
                downPaymentInvoiceId: dp.id,
            });
        }
        return result;
    }
    async createDraft(tx, actor, d) {
        let dueDate = null;
        if (d.paymentTermId) {
            const term = await tx.paymentTerm.findFirst({
                where: { id: d.paymentTermId, tenantId: actor.tenantId, companyId: actor.companyId },
                include: { lines: { orderBy: { sequence: 'asc' } } },
            });
            if (term && term.lines.length > 0) {
                const docTotals = (0, invoices_service_1.totalsOf)(d.lines);
                const schedule = (0, core_manifest_1.computePaymentSchedule)(term, Number(docTotals.totalAmount), new Date());
                if (schedule.length > 0) {
                    dueDate = new Date(schedule[schedule.length - 1].dueDate);
                }
            }
        }
        const created = await tx.invoice.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                documentType: d.documentType,
                isDownPayment: d.isDownPayment ?? false,
                ...(0, invoices_service_1.partnerSnapshot)(d.partner),
                salesOrderId: d.salesOrderId,
                purchaseOrderId: d.purchaseOrderId,
                paymentTermId: d.paymentTermId ?? null,
                dueDate,
                invoicingBasis: d.basis ?? null,
                requestKey: d.requestKey,
                notes: d.notes,
                ...(0, invoices_service_1.totalsOf)(d.lines),
                createdById: actor.userId,
                lines: { create: d.lines },
            },
            select: invoicing_repository_1.invoiceRefSelect,
        });
        if (d.salesOrderId && !d.isDownPayment && !d.keepOrderStatus) {
            await this.quantities.refreshSalesInvoiceStatus(tx, d.salesOrderId);
        }
        if (d.purchaseOrderId && !d.isDownPayment)
            await this.quantities.refreshPurchaseStatus(tx, d.purchaseOrderId);
        return { invoice: (0, invoicing_repository_1.toRef)(created), created: true };
    }
    async lockConfirmed(tx, actor, kind, orderId) {
        const order = await this.repo.lockOrder(tx, kind, actor.tenantId, actor.companyId, orderId);
        if (!order)
            throw new common_1.NotFoundException(kind === 'sales' ? 'Sales order not found' : 'Purchase order not found');
        if (order.status !== 'CONFIRMED')
            throw new common_1.BadRequestException('An invoice can only be created from a CONFIRMED order');
        return order;
    }
    async byRequestKey(actor, requestKey, expect) {
        const existing = await this.prisma.invoice.findUnique({
            where: { companyId_requestKey: { companyId: actor.companyId, requestKey } },
            select: { ...invoicing_repository_1.invoiceRefSelect, salesOrderId: true, purchaseOrderId: true, isDownPayment: true },
        });
        if (!existing)
            return null;
        const sameOrder = (expect.salesOrderId === undefined || existing.salesOrderId === expect.salesOrderId) && (expect.purchaseOrderId === undefined || existing.purchaseOrderId === expect.purchaseOrderId);
        const sameKind = expect.isDownPayment === undefined || existing.isDownPayment === expect.isDownPayment;
        if (!sameOrder || !sameKind)
            throw new common_1.ConflictException('This request key was already used for another invoice');
        return { invoice: (0, invoicing_repository_1.toRef)(existing), created: false };
    }
    async replayOnRace(actor, requestKey, err, expect) {
        if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
            const replay = await this.byRequestKey(actor, requestKey, expect);
            if (replay)
                return replay;
        }
        throw err;
    }
    async afterGenerate(actor, result, payload) {
        if (result.created)
            await this.invoices.log(actor, 'invoicing.document.generated', result.invoice.id, payload);
    }
    required(value, message) {
        if (value === undefined || value === null)
            throw new common_1.BadRequestException(message);
        return new client_1.Prisma.Decimal(value);
    }
};
exports.OrderInvoicingService = OrderInvoicingService;
exports.OrderInvoicingService = OrderInvoicingService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        invoicing_repository_1.InvoicingRepository,
        ledger_service_1.LedgerService,
        invoices_service_1.InvoicesService,
        order_quantities_service_1.OrderQuantitiesService])
], OrderInvoicingService);
const emptySnapshot = {
    taxCodeId: null,
    taxNameSnapshot: null,
    taxRate: new client_1.Prisma.Decimal(0),
    taxDppNumerator: 1,
    taxDppDenominator: 1,
    taxPriceIncluded: false,
    withholdingTaxCodeId: null,
    withholdingTaxNameSnapshot: null,
    withholdingTaxType: null,
    withholdingTaxObjectCode: null,
    withholdingTaxRate: new client_1.Prisma.Decimal(0),
};
//# sourceMappingURL=order-invoicing.service.js.map