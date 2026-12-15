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
exports.AnalyticService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const num = (d) => Number(d ?? 0);
let AnalyticService = class AnalyticService {
    prisma;
    audit;
    constructor(prisma, audit) {
        this.prisma = prisma;
        this.audit = audit;
    }
    async listPlans(actor, includeArchived = false) {
        const plans = await this.prisma.analyticPlan.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId, ...(includeArchived ? {} : { isActive: true }) },
            include: { _count: { select: { accounts: true } } },
            orderBy: { name: 'asc' },
        });
        return plans.map((p) => ({ id: p.id, name: p.name, isActive: p.isActive, accountCount: p._count.accounts }));
    }
    async createPlan(actor, dto) {
        const plan = await this.uniqueGuard(() => this.prisma.analyticPlan.create({ data: { tenantId: actor.tenantId, companyId: actor.companyId, name: dto.name.trim() } }), 'An analytic plan with this name already exists');
        await this.log(actor, 'accounting.analytic-plan.created', plan.id, { name: plan.name });
        return { id: plan.id, name: plan.name, isActive: plan.isActive, accountCount: 0 };
    }
    async updatePlan(actor, id, dto) {
        await this.findPlan(actor, id);
        await this.uniqueGuard(() => this.prisma.analyticPlan.update({
            where: { id },
            data: { ...(dto.name !== undefined ? { name: dto.name.trim() } : {}), ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}) },
        }), 'An analytic plan with this name already exists');
        await this.log(actor, 'accounting.analytic-plan.updated', id, { ...dto });
        return (await this.listPlans(actor, true)).find((p) => p.id === id);
    }
    async listAccounts(actor, q = {}) {
        const accounts = await this.prisma.analyticAccount.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                ...(q.includeArchived ? {} : { isActive: true }),
                ...(q.planId ? { planId: q.planId } : {}),
                ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { code: { contains: q.search, mode: 'insensitive' } }] } : {}),
            },
            include: { plan: { select: { name: true } }, partner: { select: { name: true } } },
            orderBy: [{ plan: { name: 'asc' } }, { name: 'asc' }],
        });
        const balances = await this.prisma.analyticLine.groupBy({
            by: ['accountId'],
            where: { tenantId: actor.tenantId, companyId: actor.companyId, accountId: { in: accounts.map((a) => a.id) } },
            _sum: { amount: true },
        });
        const balanceOf = new Map(balances.map((b) => [b.accountId, num(b._sum.amount)]));
        return accounts.map((a) => ({
            id: a.id,
            planId: a.planId,
            planName: a.plan.name,
            code: a.code,
            name: a.name,
            partnerId: a.partnerId,
            partnerName: a.partner?.name ?? null,
            isActive: a.isActive,
            balance: balanceOf.get(a.id) ?? 0,
        }));
    }
    async createAccount(actor, dto) {
        const plan = await this.findPlan(actor, dto.planId);
        if (!plan.isActive)
            throw new common_1.ConflictException('The plan is archived');
        await this.assertPartner(actor, dto.partnerId);
        const account = await this.uniqueGuard(() => this.prisma.analyticAccount.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                planId: dto.planId,
                code: dto.code?.trim() || null,
                name: dto.name.trim(),
                partnerId: dto.partnerId ?? null,
            },
        }), 'This plan already has an analytic account with this name');
        await this.log(actor, 'accounting.analytic-account.created', account.id, { name: account.name, planId: account.planId });
        return (await this.listAccounts(actor, { includeArchived: true })).find((a) => a.id === account.id);
    }
    async updateAccount(actor, id, dto) {
        const existing = await this.prisma.analyticAccount.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!existing)
            throw new common_1.NotFoundException('Analytic account not found');
        if (dto.partnerId !== undefined)
            await this.assertPartner(actor, dto.partnerId);
        await this.uniqueGuard(() => this.prisma.analyticAccount.update({
            where: { id },
            data: {
                ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
                ...(dto.code !== undefined ? { code: dto.code?.trim() || null } : {}),
                ...(dto.partnerId !== undefined ? { partnerId: dto.partnerId } : {}),
                ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
            },
        }), 'This plan already has an analytic account with this name');
        await this.log(actor, 'accounting.analytic-account.updated', id, { ...dto });
        return (await this.listAccounts(actor, { includeArchived: true })).find((a) => a.id === id);
    }
    async report(actor, q = {}) {
        const date = {};
        if (q.dateFrom)
            date.gte = new Date(q.dateFrom);
        if (q.dateTo)
            date.lt = new Date(new Date(`${q.dateTo.slice(0, 10)}T00:00:00Z`).getTime() + 86_400_000);
        const base = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            ...(q.dateFrom || q.dateTo ? { date } : {}),
            ...(q.planId ? { planId: q.planId } : {}),
        };
        const [income, expense] = await Promise.all([
            this.prisma.analyticLine.groupBy({ by: ['accountId'], where: { ...base, kind: 'INCOME' }, _sum: { amount: true } }),
            this.prisma.analyticLine.groupBy({ by: ['accountId'], where: { ...base, kind: 'EXPENSE' }, _sum: { amount: true } }),
        ]);
        const ids = Array.from(new Set([...income.map((r) => r.accountId), ...expense.map((r) => r.accountId)]));
        const accounts = await this.prisma.analyticAccount.findMany({
            where: { id: { in: ids } },
            select: { id: true, name: true, code: true, planId: true, plan: { select: { name: true } } },
        });
        const incomeOf = new Map(income.map((r) => [r.accountId, num(r._sum.amount)]));
        const expenseOf = new Map(expense.map((r) => [r.accountId, -num(r._sum.amount)]));
        const rows = accounts
            .map((a) => {
            const inc = incomeOf.get(a.id) ?? 0;
            const exp = expenseOf.get(a.id) ?? 0;
            return { accountId: a.id, accountName: a.name, accountCode: a.code, planId: a.planId, planName: a.plan.name, income: inc, expense: exp, balance: inc - exp };
        })
            .sort((x, y) => x.planName.localeCompare(y.planName) || y.balance - x.balance);
        const totals = rows.reduce((t, r) => ({ income: t.income + r.income, expense: t.expense + r.expense, balance: t.balance + r.balance }), { income: 0, expense: 0, balance: 0 });
        return { startDate: q.dateFrom ?? null, endDate: q.dateTo ?? null, planId: q.planId ?? null, rows, totals };
    }
    async findPlan(actor, id) {
        const plan = await this.prisma.analyticPlan.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!plan)
            throw new common_1.NotFoundException('Analytic plan not found');
        return plan;
    }
    async assertPartner(actor, partnerId) {
        if (!partnerId)
            return;
        const partner = await this.prisma.contact.findFirst({ where: { id: partnerId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
        if (!partner)
            throw new common_1.NotFoundException('Partner not found');
    }
    async uniqueGuard(fn, message) {
        try {
            return await fn();
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException(message);
            throw err;
        }
    }
    log(actor, action, id, details) {
        return this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'AnalyticAccounting', entityId: id, payload: details });
    }
};
exports.AnalyticService = AnalyticService;
exports.AnalyticService = AnalyticService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService])
], AnalyticService);
//# sourceMappingURL=analytic.service.js.map