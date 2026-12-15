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
exports.AccountsService = void 0;
exports.addDays = addDays;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const ledger_service_1 = require("../invoicing/ledger.service");
const invoicing_constants_1 = require("../invoicing/invoicing.constants");
const accounting_constants_1 = require("./accounting.constants");
const SYSTEM_JOURNALS = ['INV', 'BILL', 'MISC', 'STK'];
let AccountsService = class AccountsService {
    prisma;
    audit;
    ledger;
    constructor(prisma, audit, ledger) {
        this.prisma = prisma;
        this.audit = audit;
        this.ledger = ledger;
    }
    async list(actor, q = {}) {
        await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
        const where = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            ...(q.includeArchived ? {} : { isActive: true }),
            ...(q.type ? { type: q.type } : {}),
            ...(q.search ? { OR: [{ code: { contains: q.search } }, { name: { contains: q.search, mode: 'insensitive' } }] } : {}),
        };
        const [accounts, sums] = await Promise.all([
            this.prisma.financialAccount.findMany({ where, include: { parent: { select: { code: true } } }, orderBy: { code: 'asc' } }),
            this.prisma.journalEntryLine.groupBy({ by: ['accountId'], where: { companyId: actor.companyId }, _sum: { debit: true, credit: true }, _count: { _all: true } }),
        ]);
        const byId = new Map(sums.map((s) => [s.accountId, s]));
        return accounts.map((a) => {
            const s = byId.get(a.id);
            return {
                id: a.id,
                code: a.code,
                name: a.name,
                type: a.type,
                role: a.role,
                reportGroup: a.reportGroup ?? null,
                parentId: a.parentId,
                parentCode: a.parent?.code ?? null,
                reconcilable: a.reconcilable,
                cashFlowActivity: a.cashFlowActivity,
                isActive: a.isActive,
                isControlAccount: (0, invoicing_constants_1.isControlRole)(a.role),
                hasPostings: (s?._count._all ?? 0) > 0,
                balance: (s?._sum.debit ?? invoicing_constants_1.ZERO).sub(s?._sum.credit ?? invoicing_constants_1.ZERO).toFixed(2),
            };
        });
    }
    async get(actor, id) {
        const account = (await this.list(actor, { includeArchived: true })).find((a) => a.id === id);
        if (!account)
            throw new common_1.NotFoundException('Account not found');
        return account;
    }
    async create(actor, dto) {
        await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
        const reportGroup = this.validGroup(dto.type, dto.reportGroup);
        if (dto.parentId)
            await this.assertParent(actor, dto.parentId, dto.type);
        try {
            const created = await this.prisma.financialAccount.create({
                data: {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    code: dto.code,
                    name: dto.name.trim(),
                    type: dto.type,
                    reportGroup,
                    parentId: dto.parentId ?? null,
                    reconcilable: dto.reconcilable ?? false,
                    cashFlowActivity: dto.cashFlowActivity ?? null,
                },
            });
            await this.log(actor, 'accounting.account.created', created.id, { code: dto.code, type: dto.type });
            return this.get(actor, created.id);
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
                throw new common_1.ConflictException(`Account code ${dto.code} is already used in this company`);
            }
            throw err;
        }
    }
    async update(actor, id, dto) {
        const account = await this.prisma.financialAccount.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!account)
            throw new common_1.NotFoundException('Account not found');
        const postings = await this.prisma.journalEntryLine.count({ where: { accountId: id } });
        if (postings > 0 && dto.code !== undefined && dto.code !== account.code) {
            throw new common_1.BadRequestException('The code of an account with journal entries cannot be changed');
        }
        if (postings > 0 && dto.type !== undefined && dto.type !== account.type) {
            throw new common_1.BadRequestException('The type of an account with journal entries cannot be changed because it would alter historical reports');
        }
        if (account.role && dto.type !== undefined && dto.type !== account.type) {
            throw new common_1.BadRequestException('The type of a system account cannot be changed');
        }
        if (dto.type !== undefined && dto.type !== account.type) {
            const mismatched = await this.prisma.financialAccount.count({ where: { parentId: id, type: { not: dto.type } } });
            if (mismatched > 0)
                throw new common_1.BadRequestException('The type cannot be changed while the account has sub-accounts of another type');
        }
        const type = dto.type ?? account.type;
        const reportGroup = dto.reportGroup !== undefined || dto.type !== undefined ? this.validGroup(type, dto.reportGroup ?? account.reportGroup) : undefined;
        if (dto.parentId) {
            if (dto.parentId === id)
                throw new common_1.BadRequestException('An account cannot be its own parent');
            await this.assertParent(actor, dto.parentId, type);
            await this.assertNoCycle(id, dto.parentId);
        }
        if (dto.isActive === false && account.isActive) {
            if (account.role)
                throw new common_1.BadRequestException('System accounts are used for posting and cannot be archived');
            const usedByJournal = await this.prisma.financialJournal.count({ where: { defaultAccountId: id, isActive: true } });
            if (usedByJournal > 0)
                throw new common_1.BadRequestException('The account is still the bank/cash account of an active journal');
            const children = await this.prisma.financialAccount.count({ where: { parentId: id, isActive: true } });
            if (children > 0)
                throw new common_1.BadRequestException('Archive the sub-accounts first');
        }
        try {
            await this.prisma.financialAccount.update({
                where: { id },
                data: {
                    code: dto.code,
                    name: dto.name?.trim(),
                    type: dto.type,
                    reportGroup,
                    parentId: dto.parentId,
                    reconcilable: dto.reconcilable,
                    cashFlowActivity: dto.cashFlowActivity,
                    isActive: dto.isActive,
                },
            });
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException(`Account code ${dto.code} is already used`);
            throw err;
        }
        await this.log(actor, 'accounting.account.updated', id, { before: { code: account.code, name: account.name, type: account.type, isActive: account.isActive }, changes: { ...dto } });
        return this.get(actor, id);
    }
    async installStarterChart(actor) {
        await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
        const existing = new Set((await this.prisma.financialAccount.findMany({ where: { companyId: actor.companyId }, select: { code: true } })).map((a) => a.code));
        const created = [];
        const skipped = [];
        for (const a of accounting_constants_1.STARTER_CHART) {
            if (existing.has(a.code)) {
                skipped.push(a.code);
                continue;
            }
            try {
                await this.prisma.financialAccount.create({
                    data: { tenantId: actor.tenantId, companyId: actor.companyId, code: a.code, name: a.name, type: a.type, reportGroup: a.group, reconcilable: a.reconcilable ?? false },
                });
                created.push(a.code);
            }
            catch (err) {
                if (!(err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002'))
                    throw err;
                skipped.push(a.code);
            }
        }
        await this.log(actor, 'accounting.chart.starter_installed', null, { created, skipped });
        return { created, skipped };
    }
    async journals(actor) {
        await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
        const rows = await this.prisma.financialJournal.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId },
            include: { defaultAccount: { select: { code: true, name: true } }, _count: { select: { entries: true } } },
            orderBy: { code: 'asc' },
        });
        return rows.map((j) => ({
            id: j.id,
            code: j.code,
            name: j.name,
            type: j.type,
            defaultAccountId: j.defaultAccountId,
            defaultAccountCode: j.defaultAccount?.code ?? null,
            defaultAccountName: j.defaultAccount?.name ?? null,
            isActive: j.isActive,
            entryCount: j._count.entries,
        }));
    }
    async updateJournal(actor, id, dto) {
        const journal = await this.prisma.financialJournal.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!journal)
            throw new common_1.NotFoundException('Journal not found');
        if (dto.isActive === false && SYSTEM_JOURNALS.includes(journal.code)) {
            throw new common_1.BadRequestException(`Journal ${journal.code} is used for posting and cannot be deactivated`);
        }
        if (dto.defaultAccountId !== undefined && dto.defaultAccountId !== journal.defaultAccountId) {
            if (journal.type !== 'CASH' && journal.type !== 'BANK')
                throw new common_1.BadRequestException('Only bank and cash journals have a bank/cash account');
            if (!dto.defaultAccountId)
                throw new common_1.BadRequestException('A bank or cash journal needs a bank/cash account');
            const account = await this.prisma.financialAccount.findFirst({ where: { id: dto.defaultAccountId, companyId: actor.companyId, isActive: true } });
            if (!account || account.type !== 'ASSET' || (0, invoicing_constants_1.isControlRole)(account.role)) {
                throw new common_1.BadRequestException('The bank/cash account must be an active asset account of this company (not a receivable or payable account)');
            }
            const matches = await this.prisma.bankReconciliationMatch.count({ where: { status: 'ACTIVE', statementLine: { journalId: id } } });
            if (matches > 0)
                throw new common_1.BadRequestException('The bank/cash account cannot be changed because this journal has active reconciliations');
        }
        await this.prisma.financialJournal.update({ where: { id }, data: { name: dto.name?.trim(), defaultAccountId: dto.defaultAccountId ?? undefined, isActive: dto.isActive } });
        await this.log(actor, 'accounting.journal.updated', id, { code: journal.code, changes: { ...dto } });
        return this.journals(actor);
    }
    async lockDates(actor) {
        const row = await this.prisma.accountingLockDates.findUnique({ where: { companyId: actor.companyId } });
        const d = (v) => (v ? v.toISOString().slice(0, 10) : null);
        return { fiscalLockDate: d(row?.fiscalLockDate), taxLockDate: d(row?.taxLockDate), saleLockDate: d(row?.saleLockDate), purchaseLockDate: d(row?.purchaseLockDate), hardLockDate: d(row?.hardLockDate) };
    }
    async setLockDates(actor, dto) {
        const current = await this.prisma.accountingLockDates.findUnique({ where: { companyId: actor.companyId } });
        const asDate = (v) => (v === undefined ? undefined : v === null ? null : new Date(v.slice(0, 10)));
        const todayKey = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
        const data = {};
        for (const key of ['fiscalLockDate', 'taxLockDate', 'saleLockDate', 'purchaseLockDate']) {
            const v = asDate(dto[key]);
            if (v !== undefined)
                data[key] = v;
        }
        const hard = asDate(dto.hardLockDate);
        if (hard !== undefined) {
            const before = current?.hardLockDate ?? null;
            if (before && (hard === null || hard.getTime() < before.getTime()))
                throw new common_1.BadRequestException('The hard lock date holds for everyone: it can only move forward');
            if (hard && hard.toISOString().slice(0, 10) > todayKey)
                throw new common_1.BadRequestException('The hard lock date cannot be in the future');
            data.hardLockDate = hard;
        }
        await this.prisma.accountingLockDates.upsert({
            where: { companyId: actor.companyId },
            create: { tenantId: actor.tenantId, companyId: actor.companyId, ...data, updatedById: actor.userId },
            update: { ...data, updatedById: actor.userId },
        });
        await this.log(actor, 'accounting.lock-dates.updated', actor.companyId, { ...dto });
        return this.lockDates(actor);
    }
    async periods(actor) {
        const rows = await this.prisma.accountingPeriod.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId }, orderBy: { startDate: 'desc' } });
        const users = await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.lockedById).filter((v) => Boolean(v)) } }, select: { id: true, fullName: true } });
        return Promise.all(rows.map(async (p) => ({
            id: p.id,
            name: p.name,
            startDate: p.startDate.toISOString().slice(0, 10),
            endDate: p.endDate.toISOString().slice(0, 10),
            status: p.status,
            lockedAt: p.lockedAt?.toISOString() ?? null,
            lockedByName: users.find((u) => u.id === p.lockedById)?.fullName ?? null,
            entryCount: await this.prisma.journalEntry.count({ where: { companyId: actor.companyId, date: { gte: p.startDate, lt: addDays(p.endDate, 1) } } }),
        })));
    }
    async createPeriod(actor, dto) {
        const start = new Date(dto.startDate.slice(0, 10));
        const end = new Date(dto.endDate.slice(0, 10));
        if (end < start)
            throw new common_1.BadRequestException('The period end date must be after the start date');
        const overlap = await this.prisma.accountingPeriod.findFirst({ where: { companyId: actor.companyId, startDate: { lte: end }, endDate: { gte: start } }, select: { name: true } });
        if (overlap)
            throw new common_1.ConflictException(`The period overlaps with "${overlap.name}"`);
        const p = await this.prisma.accountingPeriod.create({
            data: { tenantId: actor.tenantId, companyId: actor.companyId, name: dto.name.trim(), startDate: start, endDate: end, createdById: actor.userId },
        });
        await this.log(actor, 'accounting.period.created', p.id, { name: p.name, startDate: dto.startDate, endDate: dto.endDate });
        return this.periods(actor);
    }
    async setPeriodStatus(actor, id, status, reason) {
        const res = await this.prisma.accountingPeriod.updateMany({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId, status: status === 'LOCKED' ? 'OPEN' : 'LOCKED' },
            data: status === 'LOCKED' ? { status, lockedAt: new Date(), lockedById: actor.userId } : { status, lockedAt: null, lockedById: null },
        });
        if (res.count === 0) {
            const exists = await this.prisma.accountingPeriod.count({ where: { id, companyId: actor.companyId } });
            if (!exists)
                throw new common_1.NotFoundException('Period not found');
            throw new common_1.ConflictException(status === 'LOCKED' ? 'The period is already locked' : 'The period is not locked');
        }
        await this.log(actor, status === 'LOCKED' ? 'accounting.period.locked' : 'accounting.period.unlocked', id, reason ? { reason } : {});
        return this.periods(actor);
    }
    validGroup(type, group) {
        if (!group)
            return accounting_constants_1.DEFAULT_GROUP[type];
        if (!accounting_constants_1.REPORT_GROUPS[type].includes(group))
            throw new common_1.BadRequestException(`Report group ${group} does not match account type ${type}`);
        return group;
    }
    async assertParent(actor, parentId, type) {
        const parent = await this.prisma.financialAccount.findFirst({ where: { id: parentId, companyId: actor.companyId } });
        if (!parent)
            throw new common_1.BadRequestException('Parent account not found in this company');
        if (parent.type !== type)
            throw new common_1.BadRequestException('The parent account must have the same type');
    }
    async assertNoCycle(id, parentId) {
        let cursor = parentId;
        for (let depth = 0; cursor && depth < 20; depth++) {
            if (cursor === id)
                throw new common_1.BadRequestException('Circular account hierarchy detected');
            const next = await this.prisma.financialAccount.findUnique({ where: { id: cursor }, select: { parentId: true } });
            cursor = next?.parentId ?? null;
        }
    }
    async log(actor, action, entityId, payload) {
        await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'Accounting', entityId, payload });
    }
    async logIn(tx, actor, action, entityId, payload) {
        await this.audit.logIn(tx, { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'Accounting', entityId, payload });
    }
};
exports.AccountsService = AccountsService;
exports.AccountsService = AccountsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        ledger_service_1.LedgerService])
], AccountsService);
function addDays(d, days) {
    return new Date(d.getTime() + days * 864e5);
}
//# sourceMappingURL=accounts.service.js.map