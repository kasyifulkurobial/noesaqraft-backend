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
var InventoryIntegrationListener_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.InventoryIntegrationListener = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const domain_events_service_1 = require("../../core/events/domain-events.service");
const posting_hooks_service_1 = require("../../core/events/posting-hooks.service");
const inventory_constants_1 = require("./inventory.constants");
const stock_operations_service_1 = require("./stock-operations.service");
let InventoryIntegrationListener = InventoryIntegrationListener_1 = class InventoryIntegrationListener {
    prisma;
    events;
    operations;
    hooks;
    logger = new common_1.Logger(InventoryIntegrationListener_1.name);
    constructor(prisma, events, operations, hooks) {
        this.prisma = prisma;
        this.events = events;
        this.operations = operations;
        this.hooks = hooks;
    }
    onModuleInit() {
        this.events.on('sales.order.confirmed', (e) => this.onConfirmed('sales', e));
        this.events.on('purchase.order.confirmed', (e) => this.onConfirmed('purchase', e));
        this.events.on('sales.order.cancelled', (e) => this.onCancelled('sales', e));
        this.events.on('purchase.order.cancelled', (e) => this.onCancelled('purchase', e));
        this.events.on('order.lines-updated', (e) => this.onLinesUpdated(e));
        this.hooks.register('order.before-lines-update', async (tx, ctx) => {
            const removed = ctx.changes.filter((c) => c.removed).map((c) => c.lineId);
            if (removed.length === 0)
                return;
            const col = ctx.kind === 'sales' ? 'salesOrderLineId' : 'purchaseOrderLineId';
            const link = ctx.kind === 'sales' ? { salesOrderId: ctx.documentId } : { purchaseOrderId: ctx.documentId };
            const open = await tx.stockOperation.findMany({ where: { companyId: ctx.companyId, ...link, status: { in: ['DRAFT', 'READY'] } }, select: { id: true } });
            await tx.stockOperationLine.deleteMany({ where: { [col]: { in: removed }, operationId: { in: open.map((o) => o.id) } } });
            await tx.stockOperationLine.updateMany({ where: { [col]: { in: removed } }, data: { [col]: null } });
        });
    }
    async onLinesUpdated(e) {
        if (!(await this.isInstalled(e.tenantId)))
            return;
        await this.operations.syncOpenOperationsWithOrder({ tenantId: e.tenantId, companyId: e.companyId, userId: e.userId }, e.kind, e.orderId, e.lineIds ?? []);
    }
    async onConfirmed(kind, e) {
        if (!(await this.isInstalled(e.tenantId)))
            return;
        try {
            await this.operations.ensureOperationForOrder({ tenantId: e.tenantId, companyId: e.companyId, userId: e.userId }, kind, e.orderId);
        }
        catch (err) {
            if (err instanceof common_1.HttpException) {
                this.logger.warn(`Stock document for ${kind} order ${e.orderId} was not created: ${err.message}`);
                return;
            }
            throw err;
        }
    }
    async onCancelled(kind, e) {
        if (!(await this.isInstalled(e.tenantId)))
            return;
        await this.operations.cancelOpenOperationsForOrder({ tenantId: e.tenantId, companyId: e.companyId, userId: e.userId }, kind, e.orderId);
    }
    async isInstalled(tenantId) {
        const inst = await this.prisma.moduleInstallation.findUnique({
            where: { tenantId_moduleId: { tenantId, moduleId: inventory_constants_1.INVENTORY_MODULE_ID } },
            select: { status: true },
        });
        return inst?.status === 'INSTALLED';
    }
};
exports.InventoryIntegrationListener = InventoryIntegrationListener;
exports.InventoryIntegrationListener = InventoryIntegrationListener = InventoryIntegrationListener_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        domain_events_service_1.DomainEventsService,
        stock_operations_service_1.StockOperationsService,
        posting_hooks_service_1.PostingHooksService])
], InventoryIntegrationListener);
//# sourceMappingURL=inventory-integration.listener.js.map