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
var SubscriptionsService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.SubscriptionsService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const order_invoicing_service_1 = require("../invoicing/order-invoicing.service");
const core_manifest_1 = require("@nusa-erp/core-manifest");
let SubscriptionsService = SubscriptionsService_1 = class SubscriptionsService {
    prisma;
    audit;
    orderInvoicingService;
    logger = new common_1.Logger(SubscriptionsService_1.name);
    constructor(prisma, audit, orderInvoicingService) {
        this.prisma = prisma;
        this.audit = audit;
        this.orderInvoicingService = orderInvoicingService;
    }
    async getPlans(tenantId, companyId) {
        let plans = await this.prisma.subscriptionPlan.findMany({
            where: { tenantId, companyId },
            orderBy: { sequence: 'asc' },
            include: {
                _count: {
                    select: { salesOrders: true },
                },
            },
        });
        if (plans.length === 0) {
            await this.seedDefaultPlans(tenantId, companyId);
            plans = await this.prisma.subscriptionPlan.findMany({
                where: { tenantId, companyId },
                orderBy: { sequence: 'asc' },
                include: {
                    _count: {
                        select: { salesOrders: true },
                    },
                },
            });
        }
        return plans.map((p) => ({
            id: p.id,
            companyId: p.companyId,
            name: p.name,
            billingPeriodValue: p.billingPeriodValue,
            billingPeriodUnit: p.billingPeriodUnit,
            autoCloseLimit: p.autoCloseLimit,
            sequence: p.sequence,
            isActive: p.isActive,
            subscriptionsCount: p._count.salesOrders,
            createdAt: p.createdAt.toISOString(),
            updatedAt: p.updatedAt.toISOString(),
        }));
    }
    async createPlan(tenantId, companyId, dto) {
        const existing = await this.prisma.subscriptionPlan.findFirst({
            where: { companyId, name: dto.name },
        });
        if (existing) {
            throw new common_1.ConflictException(`Subscription plan "${dto.name}" already exists`);
        }
        const plan = await this.prisma.subscriptionPlan.create({
            data: {
                tenantId,
                companyId,
                name: dto.name,
                billingPeriodValue: dto.billingPeriodValue || 1,
                billingPeriodUnit: (dto.billingPeriodUnit || 'MONTH'),
                autoCloseLimit: dto.autoCloseLimit ?? 15,
                sequence: dto.sequence ?? 10,
                isActive: dto.isActive !== undefined ? dto.isActive : true,
            },
        });
        return plan;
    }
    async updatePlan(tenantId, companyId, id, dto) {
        const existing = await this.prisma.subscriptionPlan.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing) {
            throw new common_1.NotFoundException(`Subscription plan not found`);
        }
        const updated = await this.prisma.subscriptionPlan.update({
            where: { id },
            data: {
                name: dto.name !== undefined ? dto.name : undefined,
                billingPeriodValue: dto.billingPeriodValue !== undefined ? dto.billingPeriodValue : undefined,
                billingPeriodUnit: dto.billingPeriodUnit !== undefined ? dto.billingPeriodUnit : undefined,
                autoCloseLimit: dto.autoCloseLimit !== undefined ? dto.autoCloseLimit : undefined,
                sequence: dto.sequence !== undefined ? dto.sequence : undefined,
                isActive: dto.isActive !== undefined ? dto.isActive : undefined,
            },
        });
        return updated;
    }
    async deletePlan(tenantId, companyId, id) {
        const plan = await this.prisma.subscriptionPlan.findFirst({
            where: { id, tenantId, companyId },
            include: { _count: { select: { salesOrders: true } } },
        });
        if (!plan)
            throw new common_1.NotFoundException(`Subscription plan not found`);
        if (plan._count.salesOrders > 0) {
            throw new common_1.BadRequestException(`Cannot delete plan "${plan.name}" because it is used by ${plan._count.salesOrders} subscription(s). Archive it instead.`);
        }
        await this.prisma.subscriptionPlan.delete({ where: { id } });
        return { success: true };
    }
    async seedDefaultPlans(tenantId, companyId) {
        const defaults = [
            { name: 'Bulanan (1 Bulan)', billingPeriodValue: 1, billingPeriodUnit: 'MONTH', autoCloseLimit: 15, sequence: 10 },
            { name: 'Triwulanan (3 Bulan)', billingPeriodValue: 3, billingPeriodUnit: 'MONTH', autoCloseLimit: 15, sequence: 20 },
            { name: 'Tahunan (12 Bulan)', billingPeriodValue: 1, billingPeriodUnit: 'YEAR', autoCloseLimit: 30, sequence: 30 },
        ];
        for (const item of defaults) {
            await this.prisma.subscriptionPlan.create({
                data: {
                    tenantId,
                    companyId,
                    name: item.name,
                    billingPeriodValue: item.billingPeriodValue,
                    billingPeriodUnit: item.billingPeriodUnit,
                    autoCloseLimit: item.autoCloseLimit,
                    sequence: item.sequence,
                    isActive: true,
                },
            });
        }
    }
    async getCloseReasons(tenantId, companyId) {
        let reasons = await this.prisma.subscriptionCloseReason.findMany({
            where: { tenantId, companyId },
            orderBy: { sequence: 'asc' },
        });
        if (reasons.length === 0) {
            await this.seedDefaultCloseReasons(tenantId, companyId);
            reasons = await this.prisma.subscriptionCloseReason.findMany({
                where: { tenantId, companyId },
                orderBy: { sequence: 'asc' },
            });
        }
        return reasons.map((r) => ({
            id: r.id,
            companyId: r.companyId,
            name: r.name,
            sequence: r.sequence,
            isActive: r.isActive,
            createdAt: r.createdAt.toISOString(),
            updatedAt: r.updatedAt.toISOString(),
        }));
    }
    async createCloseReason(tenantId, companyId, dto) {
        const existing = await this.prisma.subscriptionCloseReason.findFirst({
            where: { companyId, name: dto.name },
        });
        if (existing) {
            throw new common_1.ConflictException(`Close reason "${dto.name}" already exists`);
        }
        return this.prisma.subscriptionCloseReason.create({
            data: {
                tenantId,
                companyId,
                name: dto.name,
                sequence: dto.sequence ?? 10,
                isActive: dto.isActive !== undefined ? dto.isActive : true,
            },
        });
    }
    async updateCloseReason(tenantId, companyId, id, dto) {
        const existing = await this.prisma.subscriptionCloseReason.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing)
            throw new common_1.NotFoundException(`Close reason not found`);
        return this.prisma.subscriptionCloseReason.update({
            where: { id },
            data: {
                name: dto.name !== undefined ? dto.name : undefined,
                sequence: dto.sequence !== undefined ? dto.sequence : undefined,
                isActive: dto.isActive !== undefined ? dto.isActive : undefined,
            },
        });
    }
    async deleteCloseReason(tenantId, companyId, id) {
        const reason = await this.prisma.subscriptionCloseReason.findFirst({
            where: { id, tenantId, companyId },
            include: { _count: { select: { salesOrders: true } } },
        });
        if (!reason)
            throw new common_1.NotFoundException(`Close reason not found`);
        if (reason._count.salesOrders > 0) {
            throw new common_1.BadRequestException(`Cannot delete reason "${reason.name}" because it is linked to ${reason._count.salesOrders} closed subscription(s).`);
        }
        await this.prisma.subscriptionCloseReason.delete({ where: { id } });
        return { success: true };
    }
    async seedDefaultCloseReasons(tenantId, companyId) {
        const defaults = [
            { name: 'Terlalu mahal / Penghematan anggaran', sequence: 10 },
            { name: 'Fitur kurang lengkap', sequence: 20 },
            { name: 'Pindah ke kompetitor', sequence: 30 },
            { name: 'Bisnis tutup / Berhenti beroperasi', sequence: 40 },
            { name: 'Tidak lagi dibutuhkan', sequence: 50 },
        ];
        for (const item of defaults) {
            await this.prisma.subscriptionCloseReason.create({
                data: {
                    tenantId,
                    companyId,
                    name: item.name,
                    sequence: item.sequence,
                    isActive: true,
                },
            });
        }
    }
    async findSubscriptions(tenantId, companyId, query) {
        const page = query.page || 1;
        const limit = query.limit || 20;
        const skip = (page - 1) * limit;
        const where = {
            tenantId,
            companyId,
            isSubscription: true,
        };
        const statusVal = query.status || query.subscriptionState;
        if (statusVal) {
            where.subscriptionState = statusVal;
        }
        if (query.planId) {
            where.subscriptionPlanId = query.planId;
        }
        if (query.customerId) {
            where.customerId = query.customerId;
        }
        if (query.search) {
            where.OR = [
                { documentNumber: { contains: query.search, mode: 'insensitive' } },
                { customerNameSnapshot: { contains: query.search, mode: 'insensitive' } },
            ];
        }
        const [total, orders] = await Promise.all([
            this.prisma.salesOrder.count({ where }),
            this.prisma.salesOrder.findMany({
                where,
                skip,
                take: limit,
                orderBy: { createdAt: 'desc' },
                include: {
                    subscriptionPlan: {
                        select: { name: true, billingPeriodValue: true, billingPeriodUnit: true },
                    },
                    salesperson: { select: { fullName: true } },
                    _count: { select: { invoices: true } },
                },
            }),
        ]);
        const data = orders.map((o) => ({
            id: o.id,
            documentNumber: o.documentNumber,
            customerId: o.customerId,
            customerName: o.customerNameSnapshot,
            planId: o.subscriptionPlanId,
            planName: o.subscriptionPlan?.name || null,
            billingPeriodValue: o.subscriptionPlan?.billingPeriodValue || 1,
            billingPeriodUnit: (o.subscriptionPlan?.billingPeriodUnit || 'MONTH'),
            subscriptionState: (o.subscriptionState || 'DRAFT'),
            subscriptionStartDate: o.subscriptionStartDate ? o.subscriptionStartDate.toISOString() : null,
            nextInvoiceDate: o.nextInvoiceDate ? o.nextInvoiceDate.toISOString() : null,
            subscriptionEndDate: o.subscriptionEndDate ? o.subscriptionEndDate.toISOString() : null,
            recurringMonthly: Number(o.recurringMonthly || 0).toFixed(2),
            totalAmount: Number(o.totalAmount || 0).toFixed(2),
            currencyCode: o.currencyCode,
            salespersonName: o.salesperson?.fullName || null,
            invoicesCount: o._count.invoices,
            createdAt: o.createdAt.toISOString(),
        }));
        return {
            data,
            meta: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit) || 1,
            },
        };
    }
    async getSubscriptionKpis(tenantId, companyId) {
        const whereBase = {
            tenantId,
            companyId,
            isSubscription: true,
        };
        const [activeOrders, churnedCount, pausedCount] = await Promise.all([
            this.prisma.salesOrder.findMany({
                where: { ...whereBase, subscriptionState: 'IN_PROGRESS' },
                select: { recurringMonthly: true },
            }),
            this.prisma.salesOrder.count({
                where: { ...whereBase, subscriptionState: 'CLOSED' },
            }),
            this.prisma.salesOrder.count({
                where: { ...whereBase, subscriptionState: 'PAUSED' },
            }),
        ]);
        const activeCount = activeOrders.length;
        const totalMrrNum = activeOrders.reduce((sum, o) => sum + Number(o.recurringMonthly || 0), 0);
        const totalArrNum = totalMrrNum * 12;
        return {
            activeSubscriptionsCount: activeCount,
            totalMrr: totalMrrNum.toFixed(2),
            totalArr: totalArrNum.toFixed(2),
            churnedSubscriptionsCount: churnedCount,
            pausedSubscriptionsCount: pausedCount,
        };
    }
    async pauseSubscription(tenantId, companyId, orderId, actorId) {
        const order = await this.prisma.salesOrder.findFirst({
            where: { id: orderId, tenantId, companyId, isSubscription: true },
        });
        if (!order)
            throw new common_1.NotFoundException('Subscription order not found');
        if (order.status !== 'CONFIRMED') {
            throw new common_1.BadRequestException('Only the subscription of a confirmed order can be paused');
        }
        if (order.subscriptionState !== 'IN_PROGRESS') {
            throw new common_1.BadRequestException('Only active in-progress subscriptions can be paused');
        }
        const updated = await this.prisma.salesOrder.update({
            where: { id: orderId },
            data: {
                subscriptionState: 'PAUSED',
                updatedById: actorId || null,
            },
        });
        await this.audit.log({
            tenantId,
            companyId,
            userId: actorId,
            action: 'SUBSCRIPTION_PAUSED',
            entity: 'SalesOrder',
            entityId: orderId,
            payload: { documentNumber: order.documentNumber },
        });
        return {
            success: true,
            subscriptionState: updated.subscriptionState,
            closeReasonId: updated.closeReasonId,
            closeReasonDetail: updated.closeReasonDetail,
            subscriptionEndDate: updated.subscriptionEndDate ? updated.subscriptionEndDate.toISOString() : null,
        };
    }
    async resumeSubscription(tenantId, companyId, orderId, actorId) {
        const order = await this.prisma.salesOrder.findFirst({
            where: { id: orderId, tenantId, companyId, isSubscription: true },
        });
        if (!order)
            throw new common_1.NotFoundException('Subscription order not found');
        if (order.status !== 'CONFIRMED') {
            throw new common_1.BadRequestException('Only the subscription of a confirmed order can be resumed');
        }
        if (order.subscriptionState !== 'PAUSED') {
            throw new common_1.BadRequestException('Only paused subscriptions can be resumed');
        }
        const updated = await this.prisma.salesOrder.update({
            where: { id: orderId },
            data: {
                subscriptionState: 'IN_PROGRESS',
                updatedById: actorId || null,
            },
        });
        await this.audit.log({
            tenantId,
            companyId,
            userId: actorId,
            action: 'SUBSCRIPTION_RESUMED',
            entity: 'SalesOrder',
            entityId: orderId,
            payload: { documentNumber: order.documentNumber },
        });
        return {
            success: true,
            subscriptionState: updated.subscriptionState,
            closeReasonId: updated.closeReasonId,
            closeReasonDetail: updated.closeReasonDetail,
            subscriptionEndDate: updated.subscriptionEndDate ? updated.subscriptionEndDate.toISOString() : null,
        };
    }
    async closeSubscription(tenantId, companyId, orderId, dto, actorId) {
        const order = await this.prisma.salesOrder.findFirst({
            where: { id: orderId, tenantId, companyId, isSubscription: true },
        });
        if (!order)
            throw new common_1.NotFoundException('Subscription order not found');
        if (order.status !== 'CONFIRMED') {
            throw new common_1.BadRequestException('Only the subscription of a confirmed order can be closed');
        }
        if (order.subscriptionState === 'CLOSED') {
            throw new common_1.BadRequestException('This subscription is already closed');
        }
        const closeReason = await this.prisma.subscriptionCloseReason.findFirst({
            where: { id: dto.closeReasonId, tenantId, companyId },
        });
        if (!closeReason)
            throw new common_1.NotFoundException('Close reason not found');
        const updated = await this.prisma.salesOrder.update({
            where: { id: orderId },
            data: {
                subscriptionState: 'CLOSED',
                closeReasonId: dto.closeReasonId,
                closeReasonDetail: dto.closeReasonDetail || null,
                subscriptionEndDate: new Date(),
                updatedById: actorId || null,
            },
        });
        await this.audit.log({
            tenantId,
            companyId,
            userId: actorId,
            action: 'SUBSCRIPTION_CLOSED',
            entity: 'SalesOrder',
            entityId: orderId,
            payload: {
                documentNumber: order.documentNumber,
                closeReason: closeReason.name,
                closeReasonDetail: dto.closeReasonDetail,
            },
        });
        return {
            success: true,
            subscriptionState: updated.subscriptionState,
            closeReasonId: updated.closeReasonId,
            closeReasonDetail: updated.closeReasonDetail,
            subscriptionEndDate: updated.subscriptionEndDate ? updated.subscriptionEndDate.toISOString() : null,
        };
    }
    async renewSubscription(tenantId, companyId, orderId, actorId) {
        const order = await this.prisma.salesOrder.findFirst({
            where: { id: orderId, tenantId, companyId, isSubscription: true },
            include: { lines: true, subscriptionPlan: true },
        });
        if (!order)
            throw new common_1.NotFoundException('Subscription order not found');
        if (order.status !== 'CONFIRMED' || !order.subscriptionState || order.subscriptionState === 'DRAFT') {
            throw new common_1.BadRequestException('Only a running, paused or closed subscription can be renewed');
        }
        const renewal = await this.prisma.$transaction(async (tx) => {
            const open = await tx.salesOrder.findFirst({
                where: { tenantId, companyId, subscriptionParentId: order.id, status: { in: ['DRAFT', 'SENT'] } },
                select: { documentNumber: true },
            });
            if (open)
                throw new common_1.ConflictException(`A renewal quote already exists for this subscription (${open.documentNumber})`);
            const currentYear = new Date().getFullYear();
            const seq = await tx.companyDocumentSequence.upsert({
                where: { companyId_type_year: { companyId, type: 'SALES_ORDER', year: currentYear } },
                create: { tenantId, companyId, type: 'SALES_ORDER', year: currentYear, lastNumber: 1 },
                update: { lastNumber: { increment: 1 } },
            });
            const renewalDocNumber = `SO/${currentYear}/${String(seq.lastNumber).padStart(6, '0')}`;
            return tx.salesOrder.create({
                data: {
                    tenantId,
                    companyId,
                    documentNumber: renewalDocNumber,
                    customerId: order.customerId,
                    customerNameSnapshot: order.customerNameSnapshot,
                    customerAddressSnapshot: order.customerAddressSnapshot,
                    customerPhoneSnapshot: order.customerPhoneSnapshot,
                    customerEmailSnapshot: order.customerEmailSnapshot,
                    salespersonId: order.salespersonId,
                    teamId: order.teamId,
                    paymentTermId: order.paymentTermId,
                    priceListId: order.priceListId,
                    warehouseId: order.warehouseId,
                    currencyCode: order.currencyCode,
                    isSubscription: true,
                    subscriptionPlanId: order.subscriptionPlanId,
                    subscriptionState: 'DRAFT',
                    subscriptionParentId: order.id,
                    subtotal: order.subtotal,
                    discountTotal: order.discountTotal,
                    taxTotal: order.taxTotal,
                    totalAmount: order.totalAmount,
                    margin: order.margin,
                    marginPercent: order.marginPercent,
                    recurringMonthly: order.recurringMonthly,
                    status: 'DRAFT',
                    invoiceStatus: 'NOTHING',
                    createdById: actorId || null,
                    lines: {
                        create: order.lines.map(({ id: _id, salesOrderId: _orderId, createdAt: _createdAt, updatedAt: _updatedAt, analyticDistribution, ...line }) => ({
                            ...line,
                            analyticDistribution: analyticDistribution === null ? client_1.Prisma.DbNull : analyticDistribution,
                        })),
                    },
                },
            });
        });
        await this.audit.log({
            tenantId,
            companyId,
            userId: actorId,
            action: 'SUBSCRIPTION_RENEWAL_CREATED',
            entity: 'SalesOrder',
            entityId: renewal.id,
            payload: {
                originalDocumentNumber: order.documentNumber,
                renewalDocumentNumber: renewal.documentNumber,
            },
        });
        return {
            ...renewal,
            linesCount: order.lines.length,
        };
    }
    async updateSubscriptionSettings(tenantId, companyId, orderId, dto, actorId) {
        const order = await this.prisma.salesOrder.findFirst({
            where: { id: orderId, tenantId, companyId, isSubscription: true },
            include: { subscriptionPlan: true },
        });
        if (!order)
            throw new common_1.NotFoundException('Subscription order not found');
        let plan = order.subscriptionPlan;
        if (dto.planId && dto.planId !== order.subscriptionPlanId) {
            plan = await this.prisma.subscriptionPlan.findFirst({
                where: { id: dto.planId, tenantId, companyId },
            });
            if (!plan)
                throw new common_1.NotFoundException('New subscription plan not found');
        }
        let recurringMonthly = order.recurringMonthly;
        if (plan) {
            const subtotalNum = Number(order.subtotal || 0);
            const mrr = (0, core_manifest_1.calculateMrr)(subtotalNum, plan.billingPeriodValue, plan.billingPeriodUnit);
            recurringMonthly = new client_1.Prisma.Decimal(mrr);
        }
        const updated = await this.prisma.salesOrder.update({
            where: { id: orderId },
            data: {
                subscriptionPlanId: dto.planId || undefined,
                nextInvoiceDate: dto.nextInvoiceDate ? new Date(dto.nextInvoiceDate) : undefined,
                subscriptionEndDate: dto.subscriptionEndDate ? new Date(dto.subscriptionEndDate) : undefined,
                recurringMonthly,
                updatedById: actorId || null,
            },
        });
        return updated;
    }
    async generateInvoice(tenantId, companyId, orderId, actor) {
        const order = await this.prisma.salesOrder.findFirst({
            where: { id: orderId, tenantId, companyId, isSubscription: true },
            include: { subscriptionPlan: true },
        });
        if (!order)
            throw new common_1.NotFoundException('Subscription order not found');
        if (order.subscriptionState !== 'IN_PROGRESS') {
            throw new common_1.BadRequestException('Cannot generate recurring invoice for non-active subscriptions');
        }
        const { result, nextInvoiceDate } = await this.invoicePeriod(order, actor);
        return {
            invoice: result.invoice,
            created: result.created,
            nextInvoiceDate: nextInvoiceDate.toISOString(),
        };
    }
    async invoicePeriod(order, actor) {
        const periodStart = order.nextInvoiceDate ?? new Date();
        const result = await this.orderInvoicingService.recurringFromSalesOrder(actor, order.id, periodStart.toISOString().slice(0, 10));
        const plan = order.subscriptionPlan;
        const advanced = plan
            ? (0, core_manifest_1.computeNextInvoiceDate)(periodStart, plan.billingPeriodValue, plan.billingPeriodUnit)
            : (0, core_manifest_1.computeNextInvoiceDate)(periodStart, 1, 'MONTH');
        await this.prisma.salesOrder.updateMany({
            where: { id: order.id, tenantId: order.tenantId, companyId: order.companyId, nextInvoiceDate: order.nextInvoiceDate },
            data: { nextInvoiceDate: advanced },
        });
        const current = await this.prisma.salesOrder.findUnique({ where: { id: order.id }, select: { nextInvoiceDate: true } });
        return { result, nextInvoiceDate: current?.nextInvoiceDate ?? advanced };
    }
    async processDueSubscriptions(tenantId, companyId, actor) {
        const now = new Date();
        const dueSubscriptions = await this.prisma.salesOrder.findMany({
            where: {
                tenantId,
                companyId,
                isSubscription: true,
                subscriptionState: 'IN_PROGRESS',
                nextInvoiceDate: { lte: now },
            },
            include: { subscriptionPlan: true },
        });
        const generatedInvoiceIds = [];
        let skippedCount = 0;
        for (const sub of dueSubscriptions) {
            try {
                const { result } = await this.invoicePeriod(sub, actor);
                if (result.created && result.invoice?.id) {
                    generatedInvoiceIds.push(result.invoice.id);
                }
            }
            catch (err) {
                skippedCount++;
                this.logger.warn(`Subscription ${sub.id} was not invoiced: ${err instanceof Error ? err.message : String(err)}`);
            }
        }
        return {
            processedCount: generatedInvoiceIds.length,
            generatedInvoiceIds,
            skippedCount,
        };
    }
};
exports.SubscriptionsService = SubscriptionsService;
exports.SubscriptionsService = SubscriptionsService = SubscriptionsService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        order_invoicing_service_1.OrderInvoicingService])
], SubscriptionsService);
//# sourceMappingURL=subscriptions.service.js.map