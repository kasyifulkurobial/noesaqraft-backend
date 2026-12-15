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
exports.OrderCancelGuardService = void 0;
const common_1 = require("@nestjs/common");
const posting_hooks_service_1 = require("../../core/events/posting-hooks.service");
const order_quantities_service_1 = require("./order-quantities.service");
const invoicing_constants_1 = require("./invoicing.constants");
let OrderCancelGuardService = class OrderCancelGuardService {
    hooks;
    quantities;
    constructor(hooks, quantities) {
        this.hooks = hooks;
        this.quantities = quantities;
    }
    onModuleInit() {
        this.hooks.register('purchase-order.before-cancel', async (tx, ctx) => {
            const posted = await tx.invoice.findFirst({
                where: { tenantId: ctx.tenantId, companyId: ctx.companyId, purchaseOrderId: ctx.documentId, status: { notIn: ['DRAFT', 'CANCELLED'] } },
                select: { documentNumber: true },
            });
            if (posted) {
                throw new common_1.BadRequestException(`Unable to cancel the purchase order: cancel its related vendor bill${posted.documentNumber ? ` ${posted.documentNumber}` : ''} first.`);
            }
        });
        this.hooks.register('order.before-lines-update', async (tx, ctx) => {
            const lines = await this.quantities.orderLines(tx, ctx.kind, ctx.documentId);
            const invoiced = await this.quantities.invoicedQuantities(tx, ctx.kind, ctx.changes.map((c) => c.lineId), ['DRAFT', 'POSTED']);
            const tenant = ctx.tenantId;
            const shipped = (await this.quantities.inventoryInstalled(tx, tenant)) ? await this.quantities.shippedQuantities(tx, ctx.kind, lines) : new Map();
            const verb = ctx.kind === 'sales' ? 'delivered' : 'received';
            for (const change of ctx.changes) {
                const billed = invoiced.get(change.lineId) ?? invoicing_constants_1.ZERO;
                const moved = shipped.get(change.lineId) ?? invoicing_constants_1.ZERO;
                if (billed.lte(0) && moved.lte(0))
                    continue;
                const floor = billed.gt(moved) ? billed : moved;
                const what = moved.gt(billed) ? verb : 'invoiced';
                const name = change.productName;
                if (change.removed) {
                    throw new common_1.BadRequestException(`"${name}" cannot be removed: ${floor.toString()} of it is already ${what}`);
                }
                if (change.newQuantity !== null && floor.gt(change.newQuantity)) {
                    throw new common_1.BadRequestException(`The quantity of "${name}" cannot go below ${floor.toString()}, which is already ${what}`);
                }
                if (change.productChanged)
                    throw new common_1.BadRequestException(`The product or unit of "${name}" cannot change: it is already ${what}`);
                if (change.priceChanged && billed.gt(0))
                    throw new common_1.BadRequestException(`The price of "${name}" cannot change: it is already invoiced`);
            }
            const removed = ctx.changes.filter((c) => c.removed).map((c) => c.lineId);
            if (removed.length > 0) {
                const col = ctx.kind === 'sales' ? 'salesOrderLineId' : 'purchaseOrderLineId';
                await tx.invoiceLine.updateMany({ where: { [col]: { in: removed } }, data: { [col]: null } });
            }
        });
        this.hooks.register('sales-order.before-cancel', async (tx, ctx) => {
            await tx.invoice.updateMany({
                where: { tenantId: ctx.tenantId, companyId: ctx.companyId, salesOrderId: ctx.documentId, status: 'DRAFT' },
                data: {
                    status: 'CANCELLED',
                    cancelledAt: new Date(),
                    cancelReason: 'The sales order was cancelled',
                    updatedById: ctx.userId ?? undefined,
                    version: { increment: 1 },
                },
            });
        });
        this.hooks.register('uom.before-factor-change', async (tx, ctx) => {
            const lines = await tx.invoiceLine.count({ where: { uomId: ctx.uomId, invoice: { tenantId: ctx.tenantId } } });
            if (lines > 0) {
                throw new common_1.BadRequestException('This unit is used on customer invoices or vendor bills. Its conversion factor cannot be changed.');
            }
        });
        this.hooks.register('product.before-delete', async (tx, ctx) => {
            const lines = await tx.invoiceLine.count({
                where: { productId: ctx.productId, invoice: { tenantId: ctx.tenantId, companyId: ctx.companyId } },
            });
            if (lines > 0) {
                throw new common_1.BadRequestException('This product is used on customer invoices or vendor bills and cannot be deleted. Archive it instead.');
            }
        });
    }
};
exports.OrderCancelGuardService = OrderCancelGuardService;
exports.OrderCancelGuardService = OrderCancelGuardService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [posting_hooks_service_1.PostingHooksService,
        order_quantities_service_1.OrderQuantitiesService])
], OrderCancelGuardService);
//# sourceMappingURL=order-cancel-guard.service.js.map