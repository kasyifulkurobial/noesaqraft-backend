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
var ManufacturingIntegrationListener_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ManufacturingIntegrationListener = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const domain_events_service_1 = require("../../core/events/domain-events.service");
const productions_service_1 = require("./productions.service");
const MODULE_ID = 'manufacturing';
let ManufacturingIntegrationListener = ManufacturingIntegrationListener_1 = class ManufacturingIntegrationListener {
    prisma;
    events;
    productions;
    logger = new common_1.Logger(ManufacturingIntegrationListener_1.name);
    constructor(prisma, events, productions) {
        this.prisma = prisma;
        this.events = events;
        this.productions = productions;
    }
    onModuleInit() {
        this.events.on('sales.order.confirmed', (e) => this.onConfirmed(e));
        this.events.on('sales.order.cancelled', (e) => this.onCancelled(e));
    }
    actor(e) {
        return { tenantId: e.tenantId, companyId: e.companyId, userId: e.userId, can: () => true };
    }
    async installed(tenantId) {
        const row = await this.prisma.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId, moduleId: MODULE_ID } }, select: { status: true } });
        return row?.status === 'INSTALLED';
    }
    async onConfirmed(e) {
        if (!(await this.installed(e.tenantId)))
            return;
        const order = await this.prisma.salesOrder.findFirst({
            where: { id: e.orderId, tenantId: e.tenantId, companyId: e.companyId },
            select: { documentNumber: true, warehouseId: true, lines: { where: { lineType: 'PRODUCT', isOptional: false, productId: { not: null } }, orderBy: { sequence: 'asc' }, select: { id: true, productId: true, quantity: true, uomId: true } } },
        });
        if (!order || order.lines.length === 0)
            return;
        const warehouse = order.warehouseId
            ? await this.prisma.warehouse.findFirst({ where: { id: order.warehouseId, tenantId: e.tenantId, companyId: e.companyId, isActive: true }, select: { stockLocationId: true } })
            : await this.prisma.warehouse.findFirst({ where: { tenantId: e.tenantId, companyId: e.companyId, isActive: true, stockLocationId: { not: null } }, orderBy: { createdAt: 'asc' }, select: { stockLocationId: true } });
        const location = warehouse?.stockLocationId;
        if (!location) {
            this.logger.warn(`Sales order ${order.documentNumber}: no active warehouse, so no manufacturing order was opened`);
            return;
        }
        for (const line of order.lines) {
            const bom = await this.prisma.mrpBom.findFirst({
                where: { tenantId: e.tenantId, companyId: e.companyId, isActive: true, type: 'NORMAL', makeToOrder: true, productId: line.productId },
                orderBy: { createdAt: 'desc' },
                include: { uom: { select: { categoryId: true, conversionFactor: true } } },
            });
            if (!bom)
                continue;
            const key = `so:${e.orderId}:${line.id}`;
            if (await this.prisma.mrpProduction.count({ where: { companyId: e.companyId, originKey: key } }))
                continue;
            const lineUom = line.uomId ? await this.prisma.uom.findFirst({ where: { id: line.uomId }, select: { categoryId: true, conversionFactor: true } }) : null;
            if (lineUom && lineUom.categoryId !== bom.uom.categoryId) {
                this.logger.warn(`Sales order ${order.documentNumber}: the unit of a line does not match the recipe; skipped`);
                continue;
            }
            const quantity = lineUom ? line.quantity.mul(lineUom.conversionFactor).div(bom.uom.conversionFactor).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP) : line.quantity;
            try {
                await this.productions.create(this.actor(e), { productId: line.productId, bomId: bom.id, quantity: Number(quantity), componentLocationId: location, finishedLocationId: location, notes: `For sales order ${order.documentNumber}` }, { label: order.documentNumber, key });
            }
            catch (err) {
                if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                    continue;
                if (err instanceof common_1.HttpException) {
                    this.logger.warn(`Sales order ${order.documentNumber}: manufacturing order not created: ${err.message}`);
                    continue;
                }
                throw err;
            }
        }
    }
    async onCancelled(e) {
        if (!(await this.installed(e.tenantId)))
            return;
        const open = await this.prisma.mrpProduction.findMany({
            where: { tenantId: e.tenantId, companyId: e.companyId, originKey: { startsWith: `so:${e.orderId}:` }, status: { in: ['DRAFT', 'CONFIRMED'] } },
            select: { id: true, version: true },
        });
        for (const p of open) {
            try {
                await this.productions.cancel(this.actor(e), p.id, { version: p.version, reason: 'The sales order was cancelled' });
            }
            catch (err) {
                if (!(err instanceof common_1.HttpException))
                    throw err;
                this.logger.warn(`Manufacturing order ${p.id} was not cancelled with its sales order: ${err.message}`);
            }
        }
    }
};
exports.ManufacturingIntegrationListener = ManufacturingIntegrationListener;
exports.ManufacturingIntegrationListener = ManufacturingIntegrationListener = ManufacturingIntegrationListener_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        domain_events_service_1.DomainEventsService,
        productions_service_1.ProductionsService])
], ManufacturingIntegrationListener);
//# sourceMappingURL=manufacturing-integration.listener.js.map