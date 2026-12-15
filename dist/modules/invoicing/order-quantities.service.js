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
exports.OrderQuantitiesService = void 0;
const analytic_distribution_1 = require("../../core/analytics/analytic-distribution");
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const invoicing_repository_1 = require("./invoicing.repository");
const invoicing_constants_1 = require("./invoicing.constants");
const tax_amounts_1 = require("../../core/taxes/tax-amounts");
const ACTIVE = ['DRAFT', 'POSTED'];
const POSTED = ['POSTED'];
let OrderQuantitiesService = class OrderQuantitiesService {
    prisma;
    repo;
    constructor(prisma, repo) {
        this.prisma = prisma;
        this.repo = repo;
    }
    async orderLines(db, kind, orderId) {
        const include = {
            product: {
                select: {
                    productType: true,
                    purchasePolicy: true,
                    salesInvoicePolicy: true,
                    baseUom: { select: { conversionFactor: true } },
                },
            },
            uom: { select: { conversionFactor: true } },
        };
        const lines = kind === 'sales'
            ? await db.salesOrderLine.findMany({ where: { salesOrderId: orderId, lineType: 'PRODUCT', isOptional: false }, include, orderBy: { sequence: 'asc' } })
            : await db.purchaseOrderLine.findMany({ where: { purchaseOrderId: orderId }, include, orderBy: { sequence: 'asc' } });
        const productLines = lines.filter((l) => l.uomId && l.uom);
        return productLines.map((l) => ({
            id: l.id,
            productId: l.productId,
            productName: l.productNameSnapshot,
            productSku: l.productSkuSnapshot,
            productType: l.product?.productType ?? null,
            purchasePolicy: (l.product?.purchasePolicy ?? 'ORDERED'),
            salesInvoicePolicy: (l.product?.salesInvoicePolicy ?? 'ORDERED'),
            description: l.description,
            quantity: l.quantity,
            uomId: l.uomId,
            uomName: l.uomNameSnapshot ?? '',
            unitPrice: l.unitPrice,
            discountPercent: l.discountPercent,
            uomFactor: l.uom.conversionFactor,
            baseFactor: l.product?.baseUom.conversionFactor ?? null,
            tax: (0, tax_amounts_1.snapshotOfLine)(l),
            analyticDistribution: (0, analytic_distribution_1.readDistribution)(l.analyticDistribution),
        }));
    }
    async refreshSalesInvoiceStatus(tx, salesOrderId) {
        const order = await tx.salesOrder.findUnique({ where: { id: salesOrderId }, select: { tenantId: true, status: true, invoiceStatus: true, isSubscription: true } });
        if (!order || order.status !== 'CONFIRMED')
            return;
        if (order.isSubscription) {
            if (order.invoiceStatus !== 'TO_INVOICE')
                await tx.salesOrder.update({ where: { id: salesOrderId }, data: { invoiceStatus: 'TO_INVOICE' } });
            return;
        }
        const lines = await this.orderLines(tx, 'sales', salesOrderId);
        const invoicedQty = await this.invoicedQuantities(tx, 'sales', lines.map((l) => l.id), ACTIVE);
        const invInstalled = await this.inventoryInstalled(tx, order.tenantId);
        const shipped = invInstalled ? await this.shippedQuantities(tx, 'sales', lines) : new Map();
        const lineStatuses = lines.map((l) => {
            const invoiced = invoicedQty.get(l.id) ?? invoicing_constants_1.ZERO;
            const delivered = shipped.get(l.id) ?? invoicing_constants_1.ZERO;
            const onDelivered = invInstalled && l.productType === 'GOODS' && l.salesInvoicePolicy === 'DELIVERED';
            const qtyToInvoice = onDelivered ? delivered.sub(invoiced) : l.quantity.sub(invoiced);
            if (qtyToInvoice.gt(0))
                return 'TO_INVOICE';
            if (!onDelivered && invInstalled && delivered.gt(l.quantity))
                return 'UPSELLING';
            if (invoiced.gte(l.quantity))
                return 'INVOICED';
            return 'NOTHING';
        });
        let next = 'NOTHING';
        if (lineStatuses.some((s) => s === 'TO_INVOICE')) {
            next = 'TO_INVOICE';
        }
        else if (lineStatuses.length > 0 && lineStatuses.every((s) => s === 'INVOICED')) {
            next = 'INVOICED';
        }
        else if (lineStatuses.length > 0 && lineStatuses.every((s) => s === 'INVOICED' || s === 'UPSELLING')) {
            next = 'UPSELLING';
        }
        if (next !== order.invoiceStatus)
            await tx.salesOrder.update({ where: { id: salesOrderId }, data: { invoiceStatus: next } });
    }
    async refreshPurchaseStatus(db, purchaseOrderId) {
        const order = await db.purchaseOrder.findUnique({ where: { id: purchaseOrderId }, select: { tenantId: true, status: true, invoiceStatus: true, receiptStatus: true } });
        if (!order)
            return;
        let invoiceStatus = 'NOTHING';
        let receiptStatus = 'NOTHING';
        if (order.status === 'CONFIRMED') {
            const lines = await this.orderLines(db, 'purchase', purchaseOrderId);
            const invInstalled = await this.inventoryInstalled(db, order.tenantId);
            const received = invInstalled ? await this.shippedQuantities(db, 'purchase', lines) : new Map();
            const billed = await this.invoicedQuantities(db, 'purchase', lines.map((l) => l.id), ACTIVE);
            const goods = invInstalled ? lines.filter((l) => l.productId && l.productType === 'GOODS') : [];
            if (goods.length > 0) {
                const total = goods.reduce((sum, l) => sum.add(received.get(l.id) ?? invoicing_constants_1.ZERO), invoicing_constants_1.ZERO);
                receiptStatus = total.lte(0) ? 'PENDING' : goods.every((l) => (received.get(l.id) ?? invoicing_constants_1.ZERO).gte(l.quantity)) ? 'FULL' : 'PARTIAL';
            }
            let anyBilled = false;
            let anyToBill = false;
            for (const l of lines) {
                const billedQty = billed.get(l.id) ?? invoicing_constants_1.ZERO;
                if (billedQty.gt(0))
                    anyBilled = true;
                const billable = invInstalled && l.productType === 'GOODS' && l.purchasePolicy === 'RECEIVED' ? received.get(l.id) ?? invoicing_constants_1.ZERO : l.quantity;
                if (billable.gt(billedQty))
                    anyToBill = true;
            }
            invoiceStatus = anyToBill ? 'TO_INVOICE' : anyBilled ? 'INVOICED' : 'NOTHING';
        }
        if (invoiceStatus !== order.invoiceStatus || receiptStatus !== order.receiptStatus) {
            await db.purchaseOrder.update({ where: { id: purchaseOrderId }, data: { invoiceStatus, receiptStatus } });
        }
    }
    async invoicedQuantities(db, kind, lineIds, statuses, excludeInvoiceId) {
        const [invoiceType, creditType] = kind === 'sales' ? ['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE'] : ['VENDOR_BILL', 'VENDOR_CREDIT_NOTE'];
        const result = new Map();
        if (lineIds.length === 0)
            return result;
        const lineFilter = kind === 'sales' ? { salesOrderLineId: { in: lineIds } } : { purchaseOrderLineId: { in: lineIds } };
        const rows = await db.invoiceLine.findMany({
            where: {
                ...lineFilter,
                lineKind: 'PRODUCT',
                ...(excludeInvoiceId ? { invoiceId: { not: excludeInvoiceId } } : {}),
                OR: [
                    { invoice: { documentType: invoiceType, isDownPayment: false, status: { in: [...statuses] } } },
                    { invoice: { documentType: creditType, isDownPayment: false, status: 'POSTED' } },
                ],
            },
            select: { salesOrderLineId: true, purchaseOrderLineId: true, quantity: true, invoice: { select: { documentType: true } } },
        });
        for (const r of rows) {
            const key = (kind === 'sales' ? r.salesOrderLineId : r.purchaseOrderLineId);
            const signed = r.invoice.documentType === creditType ? r.quantity.neg() : r.quantity;
            result.set(key, (result.get(key) ?? invoicing_constants_1.ZERO).add(signed));
        }
        return result;
    }
    async shippedQuantities(db, kind, lines) {
        const result = new Map();
        const goods = lines.filter((l) => l.productType === 'GOODS' && l.baseFactor);
        if (goods.length === 0)
            return result;
        const col = client_1.Prisma.raw(kind === 'sales' ? 'l."salesOrderLineId"' : 'l."purchaseOrderLineId"');
        const rows = await db.$queryRaw `
      SELECT ${col} AS "lineId", SUM(CASE WHEN o."returnOfId" IS NOT NULL THEN -m."baseQuantity" ELSE m."baseQuantity" END) AS qty
      FROM mod_inventory_movements m
      JOIN mod_inventory_operation_lines l ON l.id = m."operationLineId"
      JOIN mod_inventory_operations o ON o.id = m."operationId"
      -- only the documents that move goods to or from the outside (and their returns): the internal steps of a multi-step route (pick,
      -- pack, store) carry the same order line and would count the same goods once per step
      WHERE ${col} IN (${client_1.Prisma.join(goods.map((g) => g.id))}) AND (o.type IN ('DELIVERY', 'RECEIPT') OR (o."returnOfId" IS NOT NULL AND EXISTS (SELECT 1 FROM mod_inventory_operations src WHERE src.id = o."returnOfId" AND src.type IN ('DELIVERY', 'RECEIPT'))))
      GROUP BY ${col}`;
        for (const r of rows) {
            const line = goods.find((g) => g.id === r.lineId);
            result.set(r.lineId, new client_1.Prisma.Decimal(r.qty).mul(line.baseFactor).div(line.uomFactor).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP));
        }
        return result;
    }
    async inventoryInstalled(db, tenantId) {
        const inst = await db.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId, moduleId: 'inventory' } }, select: { status: true } });
        return inst?.status === 'INSTALLED';
    }
    async regularInvoicedAmount(db, salesOrderId, statuses, excludeInvoiceId) {
        const rows = await db.invoiceLine.findMany({
            where: {
                lineKind: 'PRODUCT',
                invoice: {
                    salesOrderId,
                    isDownPayment: false,
                    OR: [
                        { documentType: 'CUSTOMER_INVOICE', status: { in: [...statuses] }, ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}) },
                        { documentType: 'CUSTOMER_CREDIT_NOTE', status: 'POSTED' },
                    ],
                },
            },
            select: { totalAmount: true, taxAmount: true, taxPriceIncluded: true, withholdingTaxAmount: true, invoice: { select: { documentType: true } } },
        });
        let total = invoicing_constants_1.ZERO;
        for (const r of rows) {
            const amount = (0, tax_amounts_1.documentTotals)([r]).totalAmount;
            total = r.invoice.documentType === 'CUSTOMER_CREDIT_NOTE' ? total.sub(amount) : total.add(amount);
        }
        return total;
    }
    async creditedAmount(db, invoiceId) {
        const credited = await db.invoice.aggregate({ where: { reversedInvoiceId: invoiceId, status: 'POSTED' }, _sum: { totalAmount: true } });
        return credited._sum.totalAmount ?? invoicing_constants_1.ZERO;
    }
    async downPaymentAmount(db, salesOrderId, statuses, excludeInvoiceId) {
        const [invoiced, credited] = await Promise.all([
            db.invoice.aggregate({
                where: { salesOrderId, documentType: 'CUSTOMER_INVOICE', isDownPayment: true, status: { in: [...statuses] }, ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}) },
                _sum: { totalAmount: true },
            }),
            db.invoice.aggregate({ where: { salesOrderId, documentType: 'CUSTOMER_CREDIT_NOTE', isDownPayment: true, status: 'POSTED' }, _sum: { totalAmount: true } }),
        ]);
        return (invoiced._sum.totalAmount ?? invoicing_constants_1.ZERO).sub(credited._sum.totalAmount ?? invoicing_constants_1.ZERO);
    }
    async undeductedDownPayments(db, salesOrderId, statuses, excludeInvoiceId) {
        const dps = await db.invoice.findMany({
            where: { salesOrderId, documentType: 'CUSTOMER_INVOICE', isDownPayment: true, status: { in: [...statuses] }, ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}) },
            select: { id: true, totalAmount: true },
        });
        let total = invoicing_constants_1.ZERO;
        for (const dp of dps) {
            total = total.add(dp.totalAmount.sub(await this.creditedAmount(db, dp.id)).sub(await this.deductedAmount(db, dp.id)));
        }
        return total;
    }
    async deductedAmount(db, downPaymentId, excludeInvoiceId) {
        const rows = await db.invoiceLine.findMany({
            where: {
                downPaymentInvoiceId: downPaymentId,
                lineKind: 'DOWN_PAYMENT_DEDUCTION',
                ...(excludeInvoiceId ? { invoiceId: { not: excludeInvoiceId } } : {}),
                OR: [
                    { invoice: { documentType: 'CUSTOMER_INVOICE', status: { in: [...ACTIVE] } } },
                    { invoice: { documentType: 'CUSTOMER_CREDIT_NOTE', status: 'POSTED' } },
                ],
            },
            select: { totalAmount: true, invoice: { select: { documentType: true } } },
        });
        return rows.reduce((acc, r) => (r.invoice.documentType === 'CUSTOMER_INVOICE' ? acc.sub(r.totalAmount) : acc.add(r.totalAmount)), invoicing_constants_1.ZERO);
    }
    async assertPostable(tx, actor, inv) {
        const kind = inv.salesOrderId ? 'sales' : 'purchase';
        const orderId = (inv.salesOrderId ?? inv.purchaseOrderId);
        const isCredit = inv.documentType === 'CUSTOMER_CREDIT_NOTE' || inv.documentType === 'VENDOR_CREDIT_NOTE';
        const order = await this.repo.lockOrder(tx, kind, actor.tenantId, actor.companyId, orderId);
        if (!order)
            throw new common_1.BadRequestException('Source order not found');
        if (isCredit)
            return;
        if (order.status !== 'CONFIRMED')
            throw new common_1.BadRequestException('The source order is no longer CONFIRMED');
        if (inv.isDownPayment) {
            const so = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { totalAmount: true } });
            const others = (await this.undeductedDownPayments(tx, orderId, POSTED, inv.id)).add(await this.regularInvoicedAmount(tx, orderId, POSTED));
            if (others.add(inv.totalAmount).gt(so.totalAmount)) {
                throw new common_1.BadRequestException(`The down payment ${(0, invoicing_constants_1.formatIdr)(inv.totalAmount)} exceeds the order amount not yet invoiced ${(0, invoicing_constants_1.formatIdr)(so.totalAmount.sub(others))}`);
            }
            return;
        }
        const lines = await this.orderLines(tx, kind, orderId);
        if (inv.invoicingBasis === 'RECURRING') {
            const perLine = new Map();
            for (const l of inv.lines) {
                const key = kind === 'sales' ? l.salesOrderLineId : l.purchaseOrderLineId;
                if (key && l.lineKind === 'PRODUCT')
                    perLine.set(key, (perLine.get(key) ?? invoicing_constants_1.ZERO).add(l.quantity));
            }
            for (const [lineId, qty] of perLine) {
                const orderLine = lines.find((l) => l.id === lineId);
                if (!orderLine)
                    throw new common_1.BadRequestException('Source order line not found');
                if (qty.gt(orderLine.quantity)) {
                    throw new common_1.BadRequestException(`The quantity of "${orderLine.productName}" exceeds the subscription quantity: ${orderLine.quantity.toString()} ${orderLine.uomName} per period, ${qty.toString()} invoiced`);
                }
            }
            return;
        }
        const linked = inv.lines.filter((l) => (kind === 'sales' ? l.salesOrderLineId : l.purchaseOrderLineId));
        const lineIds = linked.map((l) => (kind === 'sales' ? l.salesOrderLineId : l.purchaseOrderLineId));
        const invoiced = await this.invoicedQuantities(tx, kind, lineIds, POSTED, inv.id);
        const invInstalled = await this.inventoryInstalled(tx, actor.tenantId);
        const needsShipped = (inv.invoicingBasis && inv.invoicingBasis !== 'ORDERED') ||
            (kind === 'purchase' && invInstalled && lines.some((l) => l.productType === 'GOODS' && l.purchasePolicy === 'RECEIVED'));
        const shipped = needsShipped ? await this.shippedQuantities(tx, kind, lines) : null;
        const thisDoc = new Map();
        for (const l of linked) {
            const key = (kind === 'sales' ? l.salesOrderLineId : l.purchaseOrderLineId);
            thisDoc.set(key, (thisDoc.get(key) ?? invoicing_constants_1.ZERO).add(l.quantity));
        }
        for (const [lineId, qty] of thisDoc) {
            const orderLine = lines.find((l) => l.id === lineId);
            if (!orderLine)
                throw new common_1.BadRequestException('Source order line not found');
            const useShippedForLine = orderLine.productType === 'GOODS' &&
                ((inv.invoicingBasis && inv.invoicingBasis !== 'ORDERED') ||
                    (kind === 'purchase' && invInstalled && orderLine.purchasePolicy === 'RECEIVED'));
            const cap = shipped && useShippedForLine
                ? kind === 'sales'
                    ? shipped.get(lineId) ?? invoicing_constants_1.ZERO
                    : client_1.Prisma.Decimal.min(orderLine.quantity, shipped.get(lineId) ?? invoicing_constants_1.ZERO)
                : orderLine.quantity;
            const remaining = cap.sub(invoiced.get(lineId) ?? invoicing_constants_1.ZERO);
            if (qty.gt(remaining)) {
                throw new common_1.BadRequestException(`The quantity of "${orderLine.productName}" exceeds what is left to invoice: ${remaining.toString()} ${orderLine.uomName} left, ${qty.toString()} invoiced`);
            }
        }
        for (const d of inv.lines.filter((l) => l.lineKind === 'DOWN_PAYMENT_DEDUCTION')) {
            const dp = await tx.invoice.findUnique({ where: { id: d.downPaymentInvoiceId } });
            if (!dp || dp.status !== 'POSTED' || !dp.isDownPayment || dp.salesOrderId !== inv.salesOrderId) {
                throw new common_1.BadRequestException('The deducted down payment is invalid or not posted');
            }
            const deducted = await this.deductedAmount(tx, dp.id, inv.id);
            if (deducted.add(d.totalAmount.neg()).gt(dp.totalAmount.sub(await this.creditedAmount(tx, dp.id)))) {
                throw new common_1.BadRequestException(`The deduction of down payment ${dp.documentNumber} exceeds the remaining down payment amount`);
            }
        }
    }
};
exports.OrderQuantitiesService = OrderQuantitiesService;
exports.OrderQuantitiesService = OrderQuantitiesService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        invoicing_repository_1.InvoicingRepository])
], OrderQuantitiesService);
//# sourceMappingURL=order-quantities.service.js.map