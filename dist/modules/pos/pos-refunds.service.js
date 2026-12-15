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
exports.PosRefundsService = void 0;
const common_1 = require("@nestjs/common");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const tax_amounts_1 = require("../../core/taxes/tax-amounts");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const ledger_service_1 = require("../invoicing/ledger.service");
const invoicing_constants_1 = require("../invoicing/invoicing.constants");
const stock_operations_service_1 = require("../inventory/stock-operations.service");
const pos_config_service_1 = require("./pos-config.service");
const pos_orders_service_1 = require("./pos-orders.service");
const pos_sessions_service_1 = require("./pos-sessions.service");
const pos_constants_1 = require("./pos.constants");
let PosRefundsService = class PosRefundsService {
    prisma;
    ledger;
    stock;
    orders;
    sessions;
    config;
    constructor(prisma, ledger, stock, orders, sessions, config) {
        this.prisma = prisma;
        this.ledger = ledger;
        this.stock = stock;
        this.orders = orders;
        this.sessions = sessions;
        this.config = config;
    }
    async refund(actor, orderId, dto) {
        const hash = (0, pos_constants_1.requestHash)({ orderId, paymentMethodId: dto.paymentMethodId, sessionId: dto.sessionId ?? null, lines: dto.lines });
        const replay = await this.replay(actor, dto.idempotencyKey, hash, orderId);
        if (replay)
            return replay;
        if (!dto.confirmed)
            throw new common_1.BadRequestException('Confirm that the money was handed over or the refund transfer was sent');
        const method = await this.prisma.posPaymentMethod.findFirst({ where: { id: dto.paymentMethodId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true }, include: { journal: true } });
        if (!method)
            throw new common_1.BadRequestException('The refund method was not found or is not active');
        const reference = dto.reference?.trim() || null;
        if (method.type === 'CASH' && !dto.sessionId)
            throw new common_1.BadRequestException('A cash refund must be paid from an open session');
        if (method.type !== 'CASH' && (!reference || reference.length < 3))
            throw new common_1.BadRequestException('Enter the reference number of the refund transfer');
        const seen = new Set();
        for (const l of dto.lines) {
            if (seen.has(l.orderLineId))
                throw new common_1.BadRequestException('An order line may appear only once in a refund');
            seen.add(l.orderLineId);
        }
        let refundId;
        try {
            refundId = await this.prisma.$transaction(async (tx) => {
                const order = await this.orders.lockOrder(tx, actor, orderId);
                if (order.status !== 'COMPLETED' && order.status !== 'PARTIALLY_REFUNDED') {
                    throw new common_1.BadRequestException('Only completed orders that are not fully refunded can be refunded');
                }
                let cashJournal = null;
                let cashStep = 0;
                if (method.type === 'CASH') {
                    const session = await this.sessions.lock(tx, actor, dto.sessionId);
                    if (session.status !== 'OPEN')
                        throw new common_1.BadRequestException('The session for the cash refund is not open');
                    this.sessions.assertOwner(actor, session);
                    const register = await tx.posRegister.findUniqueOrThrow({ where: { id: session.registerId }, include: { cashJournal: true } });
                    cashJournal = register.cashJournal;
                    cashStep = register.cashRoundingStep;
                }
                const orderLines = await tx.posOrderLine.findMany({ where: { orderId }, include: { refundLines: { select: { amount: true, taxAmount: true } } } });
                const register = await tx.posRegister.findUniqueOrThrow({ where: { id: order.registerId } });
                const planned = dto.lines.map((l) => {
                    const line = orderLines.find((x) => x.id === l.orderLineId);
                    if (!line)
                        throw new common_1.BadRequestException('The refund line was not found on this order');
                    const quantity = new client_1.Prisma.Decimal(l.quantity).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP);
                    const remaining = line.quantity.sub(line.refundedQuantity);
                    if (quantity.gt(remaining)) {
                        throw new common_1.BadRequestException(`The refund quantity of "${line.productNameSnapshot}" exceeds what can still be refunded (${remaining.toFixed(4).replace(/\.?0+$/, '')})`);
                    }
                    const paid = (0, tax_amounts_1.lineUntaxed)(line).add(line.taxAmount);
                    const last = quantity.equals(remaining);
                    const amount = last ? paid.sub((0, invoicing_constants_1.sum)(line.refundLines.map((r) => r.amount))) : (0, invoicing_constants_1.money)(paid.mul(quantity).div(line.quantity));
                    const taxAmount = last
                        ? line.taxAmount.sub((0, invoicing_constants_1.sum)(line.refundLines.map((r) => r.taxAmount)))
                        : line.taxAmount.mul(quantity).div(line.quantity).toDecimalPlaces(0, client_1.Prisma.Decimal.ROUND_HALF_UP);
                    return { line, quantity, amount, taxAmount, restock: l.restock && line.productType === 'GOODS' };
                });
                const amount = (0, invoicing_constants_1.sum)(planned.map((p) => p.amount));
                if (!amount.gt(0))
                    throw new common_1.BadRequestException('The refund amount must be greater than 0');
                const taxAmount = (0, invoicing_constants_1.sum)(planned.map((p) => p.taxAmount));
                let rounding = new client_1.Prisma.Decimal(0);
                if (method.type === 'CASH' && cashStep > 0) {
                    const payments = await tx.posPayment.findMany({ where: { orderId }, select: { methodType: true } });
                    if (payments.length > 0 && payments.every((pm) => pm.methodType === 'CASH')) {
                        const earlierCash = await tx.posRefund.findMany({ where: { orderId, methodType: 'CASH' }, select: { amount: true, roundingAmount: true } });
                        const cashBefore = (0, invoicing_constants_1.sum)(earlierCash.map((x) => x.amount));
                        const roundedBefore = (0, invoicing_constants_1.sum)(earlierCash.map((x) => x.roundingAmount));
                        rounding = new client_1.Prisma.Decimal((0, core_manifest_1.cashRoundingOf)(cashBefore.add(amount).toFixed(2), cashStep)).sub(roundedBefore);
                    }
                }
                const payout = amount.add(rounding);
                const refundNumber = await (0, pos_constants_1.nextDocumentNumber)(tx, actor.tenantId, actor.companyId, 'POS_REFUND', 'POSR');
                const refund = await tx.posRefund.create({
                    data: {
                        tenantId: actor.tenantId,
                        companyId: actor.companyId,
                        orderId,
                        sessionId: method.type === 'CASH' ? dto.sessionId : null,
                        refundNumber,
                        idempotencyKey: dto.idempotencyKey,
                        requestHash: hash,
                        paymentMethodId: method.id,
                        methodType: method.type,
                        amount,
                        taxAmount,
                        roundingAmount: rounding,
                        reason: dto.reason.trim(),
                        reference,
                        createdById: actor.userId,
                        lines: { create: planned.map((p) => ({ orderLineId: p.line.id, quantity: p.quantity, amount: p.amount, taxAmount: p.taxAmount, restock: p.restock })) },
                    },
                    include: { lines: true },
                });
                let stockOperationId = null;
                const restock = planned.filter((p) => p.restock);
                if (restock.length > 0) {
                    const requestLines = [];
                    const firstIndex = [];
                    const returningNow = new Map();
                    for (const p of restock) {
                        firstIndex.push(requestLines.length);
                        const soldRows = order.stockOperationId
                            ? await tx.stockMovement.findMany({ where: { operationId: order.stockOperationId, productId: p.line.productId, lotId: { not: null } }, orderBy: [{ operationLine: { sequence: 'asc' } }, { id: 'asc' }], select: { lotId: true, quantity: true } })
                            : [];
                        const earlier = await tx.posRefund.findMany({ where: { orderId, stockOperationId: { not: null } }, select: { stockOperationId: true } });
                        const returnedRows = earlier.length
                            ? await tx.stockMovement.findMany({ where: { operationId: { in: earlier.map((r) => r.stockOperationId) }, productId: p.line.productId, lotId: { not: null } }, select: { lotId: true, quantity: true } })
                            : [];
                        const returned = new Map();
                        for (const m of returnedRows)
                            returned.set(m.lotId, (returned.get(m.lotId) ?? new client_1.Prisma.Decimal(0)).add(m.quantity));
                        for (const [lotId, q] of returningNow)
                            returned.set(lotId, (returned.get(lotId) ?? new client_1.Prisma.Decimal(0)).add(q));
                        const sold = soldRows
                            .map((m) => {
                            const back = client_1.Prisma.Decimal.min(returned.get(m.lotId) ?? new client_1.Prisma.Decimal(0), m.quantity);
                            returned.set(m.lotId, (returned.get(m.lotId) ?? new client_1.Prisma.Decimal(0)).sub(back));
                            return { lotId: m.lotId, quantity: m.quantity.sub(back) };
                        })
                            .filter((m) => m.quantity.gt(0));
                        let left = p.quantity;
                        for (const m of sold) {
                            if (!left.gt(0))
                                break;
                            const take = client_1.Prisma.Decimal.min(left, m.quantity);
                            requestLines.push({ productId: p.line.productId, uomId: p.line.uomId, quantity: take, lotId: m.lotId });
                            returningNow.set(m.lotId, (returningNow.get(m.lotId) ?? new client_1.Prisma.Decimal(0)).add(take));
                            left = left.sub(take);
                        }
                        if (left.gt(0) || soldRows.length === 0)
                            requestLines.push({ productId: p.line.productId, uomId: p.line.uomId, quantity: left.gt(0) ? left : p.quantity });
                    }
                    const posted = await this.stock.postImmediate(tx, actor, {
                        type: 'RECEIPT',
                        locationId: register.stockLocationId,
                        partnerId: order.customerId,
                        notes: `Retur POS ${refundNumber} atas ${order.orderNumber}`,
                        lines: requestLines,
                    });
                    stockOperationId = posted.operationId;
                    for (const [i, p] of restock.entries()) {
                        const refundLine = refund.lines.find((rl) => rl.orderLineId === p.line.id);
                        await tx.posRefundLine.update({ where: { id: refundLine.id }, data: { stockOperationLineId: posted.lineIds[firstIndex[i]] } });
                    }
                }
                const journalId = method.type === 'CASH' ? cashJournal.id : method.journalId;
                const creditAccountId = method.type === 'CASH' ? cashJournal.defaultAccountId : method.journal?.defaultAccountId;
                if (!creditAccountId)
                    throw new common_1.BadRequestException(`Method ${method.name} has no cash/bank account yet`);
                const revenue = await this.ledger.accountByRole(tx, actor.companyId, 'SALES_REVENUE');
                const journalEntryId = await this.ledger.post(tx, {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    journalId,
                    sourceKey: `pos:refund:${refund.id}`,
                    date: (0, pos_constants_1.ledgerDate)(),
                    reference: `Retur POS ${refundNumber} atas ${order.orderNumber}`,
                    createdById: actor.userId,
                    lines: [
                        { accountId: revenue.id, partnerId: order.customerId, label: `Retur penjualan ${order.orderNumber}`, debit: amount.sub(taxAmount) },
                        ...(taxAmount.isZero() ? [] : [{ accountId: (await this.ledger.accountByRole(tx, actor.companyId, 'VAT_OUTPUT')).id, label: `PPN retur ${refundNumber}`, debit: taxAmount }]),
                        ...(rounding.isZero()
                            ? []
                            : [{ accountId: (await this.ledger.accountByRole(tx, actor.companyId, 'CASH_ROUNDING')).id, label: `Pembulatan tunai ${refundNumber}`, ...(rounding.gt(0) ? { debit: rounding } : { credit: rounding.abs() }) }]),
                        { accountId: creditAccountId, label: `Pengembalian dana ${refundNumber}`, credit: payout },
                    ],
                });
                await tx.posRefund.update({ where: { id: refund.id }, data: { stockOperationId, journalEntryId } });
                for (const p of planned) {
                    await tx.posOrderLine.update({ where: { id: p.line.id }, data: { refundedQuantity: { increment: p.quantity } } });
                }
                const lines = await tx.posOrderLine.findMany({ where: { orderId }, select: { quantity: true, refundedQuantity: true } });
                const fully = lines.every((l) => l.refundedQuantity.gte(l.quantity));
                const updated = await tx.posOrder.update({
                    where: { id: orderId },
                    data: { status: fully ? 'REFUNDED' : 'PARTIALLY_REFUNDED', refundedAmount: { increment: amount }, version: { increment: 1 } },
                });
                if (updated.customerId && (updated.loyaltyPointsEarned > 0 || updated.loyaltyPointsSpent > 0)) {
                    const share = fully ? 1 : Math.min(1, Number(updated.refundedAmount) / Number(updated.totalAmount));
                    const reverse = Math.round(updated.loyaltyPointsEarned * share) - updated.loyaltyPointsReversed;
                    const restore = Math.round(updated.loyaltyPointsSpent * share) - updated.loyaltyPointsRestored;
                    if (reverse !== 0 || restore !== 0) {
                        await tx.$executeRaw `UPDATE mod_contacts SET "loyaltyPoints" = GREATEST(0, "loyaltyPoints" - ${reverse}::int + ${restore}::int) WHERE id = ${updated.customerId} AND "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId}`;
                        await tx.posOrder.update({ where: { id: orderId }, data: { loyaltyPointsReversed: { increment: reverse }, loyaltyPointsRestored: { increment: restore } } });
                    }
                }
                return refund.id;
            }, pos_constants_1.TX);
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002' && String(err.meta?.target ?? '').includes('idempotencyKey')) {
                const winner = await this.replay(actor, dto.idempotencyKey, hash, orderId);
                if (winner)
                    return winner;
            }
            throw err;
        }
        await this.config.log(actor, 'pos.order.refunded', orderId, { refundId, reason: dto.reason.trim(), method: method.name }, 'PosOrder');
        const restocked = await this.prisma.posRefundLine.findMany({ where: { refundId, restock: true }, select: { orderLine: { select: { productId: true } } } });
        if (restocked.length > 0) {
            const location = await this.prisma.posRefund.findUnique({ where: { id: refundId }, select: { order: { select: { session: { select: { register: { select: { stockLocationId: true } } } } } } } });
            const locationId = location?.order.session.register.stockLocationId;
            if (locationId)
                await this.stock.assignWaiting(actor, [locationId], Array.from(new Set(restocked.map((r) => r.orderLine.productId))));
        }
        return this.orders.get(actor, orderId);
    }
    async replay(actor, key, hash, orderId) {
        const existing = await this.prisma.posRefund.findUnique({
            where: { companyId_idempotencyKey: { companyId: actor.companyId, idempotencyKey: key } },
            select: { orderId: true, requestHash: true, tenantId: true },
        });
        if (!existing || existing.tenantId !== actor.tenantId)
            return null;
        if (existing.orderId !== orderId || existing.requestHash !== hash)
            throw new common_1.ConflictException('This refund key was already used for a different request');
        return this.orders.get(actor, orderId);
    }
};
exports.PosRefundsService = PosRefundsService;
exports.PosRefundsService = PosRefundsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        ledger_service_1.LedgerService,
        stock_operations_service_1.StockOperationsService,
        pos_orders_service_1.PosOrdersService,
        pos_sessions_service_1.PosSessionsService,
        pos_config_service_1.PosConfigService])
], PosRefundsService);
//# sourceMappingURL=pos-refunds.service.js.map