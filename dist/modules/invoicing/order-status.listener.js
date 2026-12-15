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
var OrderStatusListener_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.OrderStatusListener = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const domain_events_service_1 = require("../../core/events/domain-events.service");
const order_quantities_service_1 = require("./order-quantities.service");
let OrderStatusListener = OrderStatusListener_1 = class OrderStatusListener {
    prisma;
    events;
    quantities;
    logger = new common_1.Logger(OrderStatusListener_1.name);
    constructor(prisma, events, quantities) {
        this.prisma = prisma;
        this.events = events;
        this.quantities = quantities;
    }
    onModuleInit() {
        this.events.on('sales.order.confirmed', (e) => this.onSalesConfirmed(e));
        this.events.on('purchase.order.confirmed', (e) => this.onPurchaseChanged(e));
        this.events.on('purchase.order.cancelled', (e) => this.onPurchaseChanged(e));
        this.events.on('inventory.order-operation.validated', (e) => this.onOperationValidated(e));
        this.events.on('order.lines-updated', (e) => this.onOperationValidated(e));
    }
    async onApplicationBootstrap() {
        try {
            const legacy = await this.prisma.purchaseOrder.findMany({ where: { status: 'CONFIRMED', invoiceStatus: 'NOTHING', receiptStatus: 'NOTHING' }, select: { id: true }, take: 1000 });
            for (const order of legacy)
                await this.quantities.refreshPurchaseStatus(this.prisma, order.id);
            if (legacy.length > 0)
                this.logger.log(`Purchase order statuses worked out for ${legacy.length} confirmed order(s)`);
        }
        catch (err) {
            this.logger.warn(`Purchase order statuses were not worked out at start-up: ${err?.message}`);
        }
    }
    async onSalesConfirmed(e) {
        await this.prisma.$transaction((tx) => this.quantities.refreshSalesInvoiceStatus(tx, e.orderId));
    }
    async onPurchaseChanged(e) {
        await this.quantities.refreshPurchaseStatus(this.prisma, e.orderId);
    }
    async onOperationValidated(e) {
        if (e.kind === 'purchase') {
            await this.quantities.refreshPurchaseStatus(this.prisma, e.orderId);
        }
        else {
            await this.prisma.$transaction((tx) => this.quantities.refreshSalesInvoiceStatus(tx, e.orderId));
        }
    }
};
exports.OrderStatusListener = OrderStatusListener;
exports.OrderStatusListener = OrderStatusListener = OrderStatusListener_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        domain_events_service_1.DomainEventsService,
        order_quantities_service_1.OrderQuantitiesService])
], OrderStatusListener);
//# sourceMappingURL=order-status.listener.js.map