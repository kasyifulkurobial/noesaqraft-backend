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
exports.MatchingService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const posting_hooks_service_1 = require("../../core/events/posting-hooks.service");
const order_quantities_service_1 = require("../invoicing/order-quantities.service");
const invoicing_constants_1 = require("../invoicing/invoicing.constants");
const accounts_service_1 = require("./accounts.service");
const accounting_constants_1 = require("./accounting.constants");
const DEFAULT_POLICY = { quantityTolerancePercent: invoicing_constants_1.ZERO, priceTolerancePercent: invoicing_constants_1.ZERO, blockPosting: true, requirePurchaseOrder: false };
const SEVERITY = ['MATCHED', 'MISSING_PURCHASE_ORDER', 'PRICE_MISMATCH', 'QUANTITY_MISMATCH', 'MISSING_RECEIPT', 'REVIEW_REQUIRED'];
const q = (v) => v.toDecimalPlaces(4).toString();
let MatchingService = class MatchingService {
    prisma;
    hooks;
    quantities;
    accounts;
    constructor(prisma, hooks, quantities, accounts) {
        this.prisma = prisma;
        this.hooks = hooks;
        this.quantities = quantities;
        this.accounts = accounts;
    }
    onModuleInit() {
        this.hooks.register('vendor-bill.before-post', async (tx, ctx) => {
            const installed = await tx.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId: ctx.tenantId, moduleId: accounting_constants_1.ACCOUNTING_MODULE_ID } }, select: { status: true } });
            if (installed?.status !== 'INSTALLED')
                return;
            const policy = await this.policy(tx, ctx.companyId);
            if (!policy.blockPosting)
                return;
            const result = await this.evaluate(tx, ctx.tenantId, ctx.companyId, ctx.documentId, policy);
            const blocking = result.lines.filter((l) => l.blocking && !l.approved);
            if (blocking.length > 0) {
                throw new common_1.BadRequestException(`The bill cannot be posted: three-way matching failed (${blocking.map((l) => `${l.productName}: ${l.classification}`).join('; ')}). Review it in Accounting › Bill Matching.`);
            }
        });
    }
    async policy(db, companyId) {
        const p = await db.billMatchPolicy.findUnique({ where: { companyId } });
        return p ?? DEFAULT_POLICY;
    }
    async getPolicy(actor) {
        return toPolicyDto(await this.policy(this.prisma, actor.companyId));
    }
    async updatePolicy(actor, dto) {
        const before = await this.policy(this.prisma, actor.companyId);
        const data = {
            quantityTolerancePercent: new client_1.Prisma.Decimal(dto.quantityTolerancePercent),
            priceTolerancePercent: new client_1.Prisma.Decimal(dto.priceTolerancePercent),
            blockPosting: dto.blockPosting,
            requirePurchaseOrder: dto.requirePurchaseOrder,
            updatedById: actor.userId,
        };
        const saved = await this.prisma.billMatchPolicy.upsert({
            where: { companyId: actor.companyId },
            create: { tenantId: actor.tenantId, companyId: actor.companyId, ...data },
            update: data,
        });
        await this.accounts.log(actor, 'accounting.matching.policy_updated', saved.id, { before: toPolicyDto(before), after: toPolicyDto(saved) });
        return toPolicyDto(saved);
    }
    async evaluate(db, tenantId, companyId, invoiceId, policy) {
        const bill = await db.invoice.findFirst({
            where: { id: invoiceId, tenantId, companyId, documentType: 'VENDOR_BILL' },
            include: {
                lines: { orderBy: { sequence: 'asc' } },
                purchaseOrder: { select: { id: true, documentNumber: true, status: true, vendorId: true, currencyCode: true } },
                matchApprovals: { include: { approvedBy: { select: { fullName: true } } } },
            },
        });
        if (!bill)
            throw new common_1.NotFoundException('Vendor bill not found');
        const p = policy ?? (await this.policy(db, companyId));
        const po = bill.purchaseOrder;
        const productLines = bill.lines.filter((l) => l.lineKind === 'PRODUCT');
        const poLines = po ? await this.quantities.orderLines(db, 'purchase', po.id) : [];
        const inventory = await this.quantities.inventoryInstalled(db, tenantId);
        const cutoff = bill.status === 'POSTED' ? bill.postedAt : null;
        const received = po && inventory ? await this.receivedBefore(db, poLines, cutoff) : new Map();
        const linkedIds = productLines.map((l) => l.purchaseOrderLineId).filter((v) => Boolean(v));
        const billedOthers = await this.billedBefore(db, linkedIds, bill.id, cutoff);
        const thisBill = new Map();
        for (const l of productLines) {
            if (l.purchaseOrderLineId)
                thisBill.set(l.purchaseOrderLineId, (thisBill.get(l.purchaseOrderLineId) ?? invoicing_constants_1.ZERO).add(l.quantity));
        }
        const lines = productLines.map((l) => {
            const reasons = [];
            const poLine = l.purchaseOrderLineId ? poLines.find((x) => x.id === l.purchaseOrderLineId) : undefined;
            let classification = 'MATCHED';
            let receivedQty = null;
            const others = l.purchaseOrderLineId ? billedOthers.get(l.purchaseOrderLineId) ?? invoicing_constants_1.ZERO : invoicing_constants_1.ZERO;
            if (!po || !poLine) {
                classification = 'MISSING_PURCHASE_ORDER';
                reasons.push(po ? 'The line is not linked to a purchase order line' : 'The bill is not linked to a purchase order');
            }
            else {
                const isGoods = poLine.productType === 'GOODS' && inventory;
                receivedQty = isGoods ? received.get(poLine.id) ?? invoicing_constants_1.ZERO : null;
                if (bill.partnerId !== po.vendorId)
                    reasons.push('The bill vendor differs from the purchase order vendor');
                if (l.uomId !== poLine.uomId)
                    reasons.push('The bill unit of measure differs from the purchase order unit');
                if (bill.currencyCode !== po.currencyCode)
                    reasons.push('Different currency');
                if (po.status !== 'CONFIRMED')
                    reasons.push(`Pesanan berstatus ${po.status}`);
                if (reasons.length)
                    classification = 'REVIEW_REQUIRED';
                else if (isGoods && receivedQty.isZero()) {
                    classification = 'MISSING_RECEIPT';
                    reasons.push('Nothing has been received for this line yet');
                }
                else {
                    const cap = isGoods ? receivedQty : poLine.quantity;
                    const allowed = cap.mul(new client_1.Prisma.Decimal(100).add(p.quantityTolerancePercent)).div(100);
                    const cumulative = others.add(thisBill.get(poLine.id) ?? invoicing_constants_1.ZERO);
                    const priceDiff = l.unitPrice.sub(poLine.unitPrice).abs();
                    const priceAllowed = poLine.unitPrice.mul(p.priceTolerancePercent).div(100);
                    if (cumulative.gt(allowed)) {
                        classification = 'QUANTITY_MISMATCH';
                        reasons.push(`Total billed ${q(cumulative)} exceeds ${isGoods ? 'received' : 'ordered'} ${q(cap)} ${poLine.uomName}`);
                    }
                    else if (priceDiff.gt(priceAllowed) || !l.discountPercent.equals(poLine.discountPercent)) {
                        classification = 'PRICE_MISMATCH';
                        reasons.push(`Bill price ${l.unitPrice.toFixed(2)} (discount ${l.discountPercent.toFixed(2)}%) differs from the PO price ${poLine.unitPrice.toFixed(2)} (discount ${poLine.discountPercent.toFixed(2)}%)`);
                    }
                }
                if (!isGoods && poLine.productType === 'GOODS')
                    reasons.push('Inventory is not installed: quantities are compared with the ordered quantity');
            }
            const blocking = classification !== 'MATCHED' && (classification !== 'MISSING_PURCHASE_ORDER' || p.requirePurchaseOrder);
            const fingerprint = fingerprintOf(classification, l.quantity, l.unitPrice, l.discountPercent, receivedQty, others);
            const approval = bill.matchApprovals.find((a) => a.invoiceLineId === l.id && a.fingerprint === fingerprint) ?? null;
            return {
                invoiceLineId: l.id,
                productName: l.productNameSnapshot,
                purchaseOrderLineId: l.purchaseOrderLineId,
                uomName: l.uomNameSnapshot,
                orderedQuantity: poLine ? q(poLine.quantity) : null,
                receivedQuantity: receivedQty ? q(receivedQty) : null,
                billedOtherQuantity: q(others),
                billQuantity: q(l.quantity),
                purchasePrice: poLine ? poLine.unitPrice.toFixed(2) : null,
                billPrice: l.unitPrice.toFixed(2),
                classification,
                reasons,
                blocking,
                approved: Boolean(approval),
                approval: approval ? { reason: approval.reason, approvedByName: approval.approvedBy?.fullName ?? null, createdAt: approval.createdAt.toISOString() } : null,
            };
        });
        const overall = lines.reduce((worst, l) => (SEVERITY.indexOf(l.classification) > SEVERITY.indexOf(worst) ? l.classification : worst), lines.length ? 'MATCHED' : 'MISSING_PURCHASE_ORDER');
        return {
            invoiceId: bill.id,
            documentNumber: bill.documentNumber,
            status: bill.status,
            vendorName: bill.partnerNameSnapshot,
            purchaseOrderId: po?.id ?? null,
            purchaseOrderNumber: po?.documentNumber ?? null,
            overall,
            blockingCount: lines.filter((l) => l.blocking && !l.approved).length,
            lines,
        };
    }
    async receivedBefore(db, poLines, cutoff) {
        if (!cutoff)
            return this.quantities.shippedQuantities(db, 'purchase', poLines);
        const result = new Map();
        const goods = poLines.filter((l) => l.productType === 'GOODS' && l.baseFactor);
        if (goods.length === 0)
            return result;
        const rows = await db.$queryRaw `
      SELECT l."purchaseOrderLineId" AS "lineId", SUM(CASE WHEN o."returnOfId" IS NOT NULL THEN -m."baseQuantity" ELSE m."baseQuantity" END) AS qty
      FROM mod_inventory_movements m
      JOIN mod_inventory_operation_lines l ON l.id = m."operationLineId"
      JOIN mod_inventory_operations o ON o.id = m."operationId"
      WHERE l."purchaseOrderLineId" IN (${client_1.Prisma.join(goods.map((g) => g.id))}) AND m."effectiveAt" < ${(0, accounting_constants_1.utcTimestamp)(cutoff)} AND (o.type IN ('DELIVERY', 'RECEIPT') OR (o."returnOfId" IS NOT NULL AND EXISTS (SELECT 1 FROM mod_inventory_operations src WHERE src.id = o."returnOfId" AND src.type IN ('DELIVERY', 'RECEIPT'))))
      GROUP BY l."purchaseOrderLineId"`;
        for (const r of rows) {
            const line = goods.find((g) => g.id === r.lineId);
            result.set(r.lineId, new client_1.Prisma.Decimal(r.qty).mul(line.baseFactor).div(line.uomFactor).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP));
        }
        return result;
    }
    async billedBefore(db, lineIds, billId, cutoff) {
        const result = new Map();
        if (lineIds.length === 0)
            return result;
        const rows = await db.invoiceLine.findMany({
            where: {
                purchaseOrderLineId: { in: lineIds },
                lineKind: 'PRODUCT',
                invoiceId: { not: billId },
                invoice: { status: 'POSTED', documentType: { in: ['VENDOR_BILL', 'VENDOR_CREDIT_NOTE'] }, ...(cutoff ? { postedAt: { lt: cutoff } } : {}) },
            },
            select: { purchaseOrderLineId: true, quantity: true, invoice: { select: { documentType: true } } },
        });
        for (const r of rows) {
            const signed = r.invoice.documentType === 'VENDOR_CREDIT_NOTE' ? r.quantity.neg() : r.quantity;
            result.set(r.purchaseOrderLineId, (result.get(r.purchaseOrderLineId) ?? invoicing_constants_1.ZERO).add(signed));
        }
        return result;
    }
    async getBill(actor, invoiceId) {
        return this.evaluate(this.prisma, actor.tenantId, actor.companyId, invoiceId);
    }
    async listBills(actor, query) {
        const page = query.page ?? 1;
        const limit = query.limit ?? 20;
        const where = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            documentType: 'VENDOR_BILL',
            status: query.status ? query.status : { in: ['DRAFT', 'POSTED'] },
        };
        const [total, rows] = await Promise.all([
            this.prisma.invoice.count({ where }),
            this.prisma.invoice.findMany({ where, select: { id: true }, orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * limit, take: limit }),
        ]);
        const policy = await this.policy(this.prisma, actor.companyId);
        const items = [];
        for (const r of rows)
            items.push(await this.evaluate(this.prisma, actor.tenantId, actor.companyId, r.id, policy));
        return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }
    async countDraftsNeedingReview(actor) {
        const drafts = await this.prisma.invoice.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId, documentType: 'VENDOR_BILL', status: 'DRAFT' },
            select: { id: true },
            take: 50,
        });
        const policy = await this.policy(this.prisma, actor.companyId);
        let count = 0;
        for (const d of drafts)
            if ((await this.evaluate(this.prisma, actor.tenantId, actor.companyId, d.id, policy)).blockingCount > 0)
                count++;
        return count;
    }
    async approve(actor, dto) {
        const line = await this.prisma.invoiceLine.findFirst({ where: { id: dto.invoiceLineId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { invoiceId: true } });
        if (!line)
            throw new common_1.NotFoundException('Bill line not found');
        const result = await this.evaluate(this.prisma, actor.tenantId, actor.companyId, line.invoiceId);
        const evaluated = result.lines.find((l) => l.invoiceLineId === dto.invoiceLineId);
        if (!evaluated)
            throw new common_1.BadRequestException('This line is not checked by three-way matching');
        if (evaluated.classification === 'MATCHED')
            throw new common_1.BadRequestException('The line already matches; there is no exception to approve');
        if (evaluated.approved)
            throw new common_1.ConflictException('An exception for this situation is already approved');
        const lineRow = await this.prisma.invoiceLine.findUniqueOrThrow({ where: { id: dto.invoiceLineId } });
        const fingerprint = fingerprintOf(evaluated.classification, lineRow.quantity, lineRow.unitPrice, lineRow.discountPercent, evaluated.receivedQuantity === null ? null : new client_1.Prisma.Decimal(evaluated.receivedQuantity), new client_1.Prisma.Decimal(evaluated.billedOtherQuantity));
        try {
            await this.prisma.billMatchApproval.create({
                data: {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    invoiceId: line.invoiceId,
                    invoiceLineId: dto.invoiceLineId,
                    classification: evaluated.classification,
                    fingerprint,
                    reason: dto.reason.trim(),
                    approvedById: actor.userId,
                },
            });
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException('An exception for this situation is already approved');
            throw err;
        }
        await this.accounts.log(actor, 'accounting.matching.exception_approved', line.invoiceId, {
            invoiceLineId: dto.invoiceLineId,
            classification: evaluated.classification,
            reason: dto.reason.trim(),
        });
        return this.getBill(actor, line.invoiceId);
    }
    async purchaseOrder(actor, purchaseOrderId) {
        const po = await this.prisma.purchaseOrder.findFirst({ where: { id: purchaseOrderId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
        if (!po)
            throw new common_1.NotFoundException('Purchase order not found');
        const poLines = await this.quantities.orderLines(this.prisma, 'purchase', po.id);
        const inventory = await this.quantities.inventoryInstalled(this.prisma, actor.tenantId);
        const received = inventory ? await this.quantities.shippedQuantities(this.prisma, 'purchase', poLines) : null;
        const billed = await this.quantities.invoicedQuantities(this.prisma, 'purchase', poLines.map((l) => l.id), ['POSTED']);
        const bills = await this.prisma.invoice.findMany({
            where: { companyId: actor.companyId, purchaseOrderId: po.id, documentType: 'VENDOR_BILL', status: { not: 'CANCELLED' } },
            select: { id: true },
            orderBy: { createdAt: 'asc' },
        });
        const evaluated = [];
        for (const b of bills)
            evaluated.push(await this.evaluate(this.prisma, actor.tenantId, actor.companyId, b.id));
        const anyBlocking = evaluated.some((e) => e.blockingCount > 0);
        const fullyBilled = poLines.every((l) => (billed.get(l.id) ?? invoicing_constants_1.ZERO).gte(l.quantity));
        return {
            purchaseOrderId: po.id,
            status: evaluated.length === 0 ? 'NOT_BILLED' : anyBlocking ? 'NEEDS_REVIEW' : fullyBilled ? 'MATCHED' : 'PARTIAL',
            bills: evaluated.map((e) => ({ invoiceId: e.invoiceId, documentNumber: e.documentNumber, overall: e.overall })),
            lines: poLines.map((l) => ({
                purchaseOrderLineId: l.id,
                productName: l.productName,
                ordered: q(l.quantity),
                received: received && l.productType === 'GOODS' ? q(received.get(l.id) ?? invoicing_constants_1.ZERO) : null,
                billed: q(billed.get(l.id) ?? invoicing_constants_1.ZERO),
            })),
        };
    }
};
exports.MatchingService = MatchingService;
exports.MatchingService = MatchingService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        posting_hooks_service_1.PostingHooksService,
        order_quantities_service_1.OrderQuantitiesService,
        accounts_service_1.AccountsService])
], MatchingService);
function fingerprintOf(cls, qty, price, discount, received, others) {
    return [cls, q(qty), price.toFixed(2), discount.toFixed(2), received === null ? '-' : q(received), q(others)].join('|');
}
function toPolicyDto(p) {
    return {
        quantityTolerancePercent: new client_1.Prisma.Decimal(p.quantityTolerancePercent).toFixed(2),
        priceTolerancePercent: new client_1.Prisma.Decimal(p.priceTolerancePercent).toFixed(2),
        blockPosting: p.blockPosting,
        requirePurchaseOrder: p.requirePurchaseOrder,
    };
}
//# sourceMappingURL=matching.service.js.map