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
var CrmIntegrationListener_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.CrmIntegrationListener = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const domain_events_service_1 = require("../../core/events/domain-events.service");
let CrmIntegrationListener = CrmIntegrationListener_1 = class CrmIntegrationListener {
    prisma;
    events;
    audit;
    logger = new common_1.Logger(CrmIntegrationListener_1.name);
    constructor(prisma, events, audit) {
        this.prisma = prisma;
        this.events = events;
        this.audit = audit;
    }
    onModuleInit() {
        this.events.on('sales.order.confirmed', (e) => this.onOrderConfirmed(e));
    }
    async onOrderConfirmed(e) {
        const installed = await this.prisma.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId: e.tenantId, moduleId: 'crm' } }, select: { status: true } });
        if (installed?.status !== 'INSTALLED')
            return;
        const order = await this.prisma.salesOrder.findFirst({
            where: { id: e.orderId, tenantId: e.tenantId, companyId: e.companyId },
            select: { documentNumber: true, opportunityId: true, totalAmount: true, taxTotal: true },
        });
        if (!order?.opportunityId)
            return;
        const untaxed = order.totalAmount.sub(order.taxTotal);
        const raised = await this.prisma.crmRecord.updateMany({
            where: { id: order.opportunityId, tenantId: e.tenantId, companyId: e.companyId, recordType: 'OPPORTUNITY', expectedRevenue: { lt: untaxed } },
            data: { expectedRevenue: untaxed },
        });
        if (raised.count === 0)
            return;
        await this.audit.log({
            tenantId: e.tenantId,
            companyId: e.companyId,
            userId: e.userId,
            action: 'CRM_OPPORTUNITY_REVENUE_UPDATED',
            entity: 'CrmRecord',
            entityId: order.opportunityId,
            payload: { salesOrder: order.documentNumber, expectedRevenue: new client_1.Prisma.Decimal(untaxed).toString() },
        });
        this.logger.log(`Opportunity ${order.opportunityId}: expected revenue raised to ${untaxed.toString()} by ${order.documentNumber}`);
    }
};
exports.CrmIntegrationListener = CrmIntegrationListener;
exports.CrmIntegrationListener = CrmIntegrationListener = CrmIntegrationListener_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        domain_events_service_1.DomainEventsService,
        audit_service_1.AuditService])
], CrmIntegrationListener);
//# sourceMappingURL=crm-integration.listener.js.map