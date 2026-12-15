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
exports.LedgerService = void 0;
const date_range_1 = require("../../common/date-range");
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const invoicing_constants_1 = require("./invoicing.constants");
const isTaxRole = (role) => role === 'VAT_OUTPUT' ||
    role === 'VAT_INPUT' ||
    (role != null && (role.startsWith('PREPAID_TAX_') || role.startsWith('WITHHOLDING_PAYABLE_')));
let LedgerService = class LedgerService {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async ensureDefaults(tenantId, companyId, db) {
        const reader = db ?? this.prisma;
        const [accounts, journals] = await Promise.all([
            reader.financialAccount.findMany({ where: { companyId, role: { not: null } }, select: { role: true, reportGroup: true } }),
            reader.financialJournal.findMany({ where: { companyId }, select: { code: true } }),
        ]);
        const roles = new Map(accounts.map((a) => [a.role, a]));
        const codes = new Set(journals.map((j) => j.code));
        const complete = invoicing_constants_1.DEFAULT_ACCOUNTS.every((a) => roles.get(a.role)?.reportGroup) && invoicing_constants_1.DEFAULT_JOURNALS.every((j) => codes.has(j.code));
        if (complete)
            return;
        for (const a of invoicing_constants_1.DEFAULT_ACCOUNTS) {
            const existing = roles.get(a.role);
            if (!existing) {
                const claimed = await this.prisma.financialAccount.updateMany({
                    where: { companyId, code: a.code, role: null },
                    data: { role: a.role, reportGroup: a.reportGroup, reconcilable: a.reconcilable },
                });
                if (claimed.count === 0) {
                    await this.createIgnoringRace(() => this.prisma.financialAccount.create({
                        data: { tenantId, companyId, code: a.code, name: a.name, type: a.type, role: a.role, reportGroup: a.reportGroup, reconcilable: a.reconcilable },
                    }));
                }
            }
            else if (!existing.reportGroup) {
                await this.prisma.financialAccount.updateMany({
                    where: { companyId, role: a.role, reportGroup: null },
                    data: { reportGroup: a.reportGroup, reconcilable: a.reconcilable },
                });
            }
        }
        for (const j of invoicing_constants_1.DEFAULT_JOURNALS) {
            if (codes.has(j.code))
                continue;
            const defaultAccountId = j.accountRole ? (await this.accountByRole(this.prisma, companyId, j.accountRole)).id : null;
            await this.createIgnoringRace(() => this.prisma.financialJournal.create({ data: { tenantId, companyId, code: j.code, name: j.name, type: j.type, defaultAccountId } }));
        }
    }
    async assertPeriodOpen(db, companyId, date, scope = {}) {
        const day = (0, date_range_1.jakartaDay)(date);
        const locked = await db.accountingPeriod.findFirst({
            where: { companyId, status: 'LOCKED', startDate: { lte: day }, endDate: { gte: day } },
            select: { name: true },
        });
        if (locked) {
            throw new common_1.BadRequestException(`Accounting period "${locked.name}" is locked. Transactions dated ${day.toISOString().slice(0, 10)} cannot be posted.`);
        }
        await this.assertLockDates(db, companyId, day, scope);
    }
    async assertLockDates(db, companyId, day, scope) {
        const locks = await db.accountingLockDates.findUnique({ where: { companyId } });
        if (!locks)
            return;
        const on = (d) => d !== null && day.getTime() <= d.getTime();
        const date = day.toISOString().slice(0, 10);
        const lockedBy = (label, d) => new common_1.BadRequestException(`Transactions dated ${date} cannot be posted: the ${label} lock date is ${d.toISOString().slice(0, 10)}.`);
        if (on(locks.hardLockDate))
            throw lockedBy('hard', locks.hardLockDate);
        if (on(locks.fiscalLockDate))
            throw lockedBy('fiscal year', locks.fiscalLockDate);
        if (scope.journalType === 'SALES' && on(locks.saleLockDate))
            throw lockedBy('sales', locks.saleLockDate);
        if (scope.journalType === 'PURCHASE' && on(locks.purchaseLockDate))
            throw lockedBy('purchase', locks.purchaseLockDate);
        if (scope.taxed && on(locks.taxLockDate))
            throw lockedBy('tax', locks.taxLockDate);
    }
    async assertOriginalsInOpenPeriod(db, params) {
        const entries = await db.journalEntry.findMany({
            where: { ...params.where, tenantId: params.tenantId, companyId: params.companyId, reversalOfId: null, reversedBy: { is: null } },
            select: { date: true, entryNumber: true, journal: { select: { type: true } }, lines: { select: { account: { select: { role: true } } } } },
        });
        for (const e of entries) {
            const day = (0, date_range_1.jakartaDay)(e.date);
            const locked = await db.accountingPeriod.findFirst({
                where: { companyId: params.companyId, status: 'LOCKED', startDate: { lte: day }, endDate: { gte: day } },
                select: { name: true },
            });
            if (locked) {
                throw new common_1.BadRequestException(`${params.what} was posted in the locked accounting period "${locked.name}" (entry ${e.entryNumber}, ${day.toISOString().slice(0, 10)}) and cannot be cancelled. Issue a credit note or a refund instead.`);
            }
            try {
                await this.assertLockDates(db, params.companyId, day, { journalType: e.journal.type, taxed: e.lines.some((l) => isTaxRole(l.account.role)) });
            }
            catch (err) {
                if (err instanceof common_1.BadRequestException) {
                    throw new common_1.BadRequestException(`${params.what} was posted on a date that is locked (entry ${e.entryNumber}, ${day.toISOString().slice(0, 10)}) and cannot be cancelled. Issue a credit note or a refund instead.`);
                }
                throw err;
            }
        }
    }
    async accountByRole(db, companyId, role) {
        const account = await db.financialAccount.findUnique({ where: { companyId_role: { companyId, role } } });
        if (!account || !account.isActive) {
            throw new common_1.BadRequestException(`The financial account for role ${role} is missing or inactive`);
        }
        return account;
    }
    async journalByCode(db, companyId, code) {
        const journal = await db.financialJournal.findUnique({ where: { companyId_code: { companyId, code } } });
        if (!journal || !journal.isActive)
            throw new common_1.BadRequestException(`Journal ${code} is missing or inactive`);
        return journal;
    }
    async post(tx, request) {
        const req = { ...request, date: (0, date_range_1.jakartaDay)(request.date) };
        const lines = req.lines
            .map((l) => ({ ...l, debit: (0, invoicing_constants_1.money)(l.debit ?? invoicing_constants_1.ZERO), credit: (0, invoicing_constants_1.money)(l.credit ?? invoicing_constants_1.ZERO) }))
            .filter((l) => !(l.debit.isZero() && l.credit.isZero()));
        if (lines.length < 2)
            throw new common_1.BadRequestException('A journal entry needs at least two lines');
        for (const l of lines) {
            if (l.debit.isNegative() || l.credit.isNegative() || (!l.debit.isZero() && !l.credit.isZero())) {
                throw new common_1.BadRequestException('Each journal line may only hold a positive debit or credit');
            }
        }
        const totalDebit = (0, invoicing_constants_1.sum)(lines.map((l) => l.debit));
        const totalCredit = (0, invoicing_constants_1.sum)(lines.map((l) => l.credit));
        if (!totalDebit.equals(totalCredit)) {
            throw new common_1.BadRequestException(`The journal entry is not balanced: debit ${totalDebit.toFixed(2)} ≠ credit ${totalCredit.toFixed(2)}`);
        }
        const [journal, accounts] = await Promise.all([
            tx.financialJournal.findFirst({ where: { id: req.journalId, tenantId: req.tenantId, companyId: req.companyId, ...(req.isReversal ? {} : { isActive: true }) } }),
            tx.financialAccount.findMany({
                where: { id: { in: Array.from(new Set(lines.map((l) => l.accountId))) }, tenantId: req.tenantId, companyId: req.companyId, ...(req.isReversal ? {} : { isActive: true }) },
                select: { id: true, role: true },
            }),
        ]);
        if (!journal)
            throw new common_1.BadRequestException('Journal not found, inactive, or belongs to another company');
        if (accounts.length !== new Set(lines.map((l) => l.accountId)).size) {
            throw new common_1.BadRequestException('Journal account not found, inactive, or belongs to another company');
        }
        await this.assertPeriodOpen(tx, req.companyId, req.date, {
            journalType: journal.type,
            taxed: accounts.some((a) => isTaxRole(a.role)),
        });
        const entryNumber = await this.nextEntryNumber(tx, req.tenantId, req.companyId, journal.code, req.date);
        try {
            const entry = await tx.journalEntry.create({
                data: {
                    tenantId: req.tenantId,
                    companyId: req.companyId,
                    journalId: journal.id,
                    entryNumber,
                    sourceKey: req.sourceKey,
                    date: req.date,
                    reference: req.reference.slice(0, 255),
                    invoiceId: req.invoiceId,
                    paymentId: req.paymentId,
                    reversalOfId: req.reversalOfId,
                    totalDebit,
                    totalCredit,
                    createdById: req.createdById,
                    lines: {
                        create: lines.map((l, i) => ({
                            tenantId: req.tenantId,
                            companyId: req.companyId,
                            sequence: i + 1,
                            accountId: l.accountId,
                            partnerId: l.partnerId ?? null,
                            label: l.label.slice(0, 255),
                            debit: l.debit,
                            credit: l.credit,
                        })),
                    },
                },
            });
            await this.postAnalyticLines(tx, req, entry.id, lines);
            return entry.id;
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
                throw new common_1.ConflictException('This transaction is already posted to the journal');
            }
            throw err;
        }
    }
    async postAnalyticLines(tx, req, entryId, lines) {
        if (!lines.some((l) => l.analyticDistribution && Object.keys(l.analyticDistribution).length))
            return;
        const accountIds = Array.from(new Set(lines.flatMap((l) => Object.keys(l.analyticDistribution ?? {}))));
        const accounts = await tx.analyticAccount.findMany({
            where: { id: { in: accountIds }, tenantId: req.tenantId, companyId: req.companyId },
            select: { id: true, planId: true },
        });
        const planOf = new Map(accounts.map((a) => [a.id, a.planId]));
        const typeOf = new Map((await tx.financialAccount.findMany({ where: { id: { in: Array.from(new Set(lines.map((l) => l.accountId))) } }, select: { id: true, type: true } })).map((a) => [a.id, a.type]));
        const saved = await tx.journalEntryLine.findMany({ where: { entryId }, orderBy: { sequence: 'asc' }, select: { id: true } });
        const rows = [];
        lines.forEach((l, i) => {
            for (const [accountId, percent] of Object.entries(l.analyticDistribution ?? {})) {
                const planId = planOf.get(accountId);
                if (!planId)
                    throw new common_1.BadRequestException('An analytic account is missing or belongs to another company');
                rows.push({
                    tenantId: req.tenantId,
                    companyId: req.companyId,
                    accountId,
                    planId,
                    entryId,
                    entryLineId: saved[i]?.id ?? null,
                    invoiceId: req.invoiceId ?? null,
                    partnerId: l.partnerId ?? null,
                    date: req.date,
                    label: l.label.slice(0, 255),
                    kind: typeOf.get(l.accountId) === 'INCOME' ? 'INCOME' : typeOf.get(l.accountId) === 'EXPENSE' ? 'EXPENSE' : l.credit.gt(l.debit) ? 'INCOME' : 'EXPENSE',
                    percent: new client_1.Prisma.Decimal(percent),
                    amount: l.credit.sub(l.debit).mul(percent).div(100).toDecimalPlaces(2),
                });
            }
        });
        if (rows.length)
            await tx.analyticLine.createMany({ data: rows });
    }
    async lockEntries(tx, params) {
        const rows = await tx.journalEntry.findMany({ where: { ...params.where, tenantId: params.tenantId, companyId: params.companyId }, select: { id: true }, orderBy: { id: 'asc' } });
        for (const row of rows)
            await tx.$queryRaw `SELECT id FROM mod_acc_journal_entries WHERE id = ${row.id} FOR UPDATE`;
    }
    async reverseEntries(tx, params) {
        await this.lockEntries(tx, { tenantId: params.tenantId, companyId: params.companyId, where: params.where });
        const entries = await tx.journalEntry.findMany({
            where: { ...params.where, tenantId: params.tenantId, companyId: params.companyId, reversalOfId: null, reversedBy: { is: null } },
            include: { lines: true },
        });
        for (const e of entries) {
            const analytic = await tx.analyticLine.findMany({ where: { entryId: e.id } });
            const mirrorId = await this.post(tx, {
                tenantId: params.tenantId,
                companyId: params.companyId,
                journalId: e.journalId,
                sourceKey: `${e.sourceKey}:reversal`,
                date: params.date,
                reference: `Pembalikan ${e.entryNumber}: ${params.reason}`,
                invoiceId: e.invoiceId ?? undefined,
                paymentId: e.paymentId ?? undefined,
                reversalOfId: e.id,
                isReversal: true,
                createdById: params.createdById,
                lines: e.lines.map((l) => ({ accountId: l.accountId, partnerId: l.partnerId, label: `Pembalikan: ${l.label}`, debit: l.credit, credit: l.debit })),
            });
            if (analytic.length) {
                const bySeq = new Map(e.lines.map((l) => [l.id, l.sequence]));
                const mirrorLines = await tx.journalEntryLine.findMany({ where: { entryId: mirrorId }, select: { id: true, sequence: true } });
                const idBySeq = new Map(mirrorLines.map((m) => [m.sequence, m.id]));
                await tx.analyticLine.createMany({
                    data: analytic.map((a) => ({
                        tenantId: a.tenantId,
                        companyId: a.companyId,
                        accountId: a.accountId,
                        planId: a.planId,
                        entryId: mirrorId,
                        entryLineId: (a.entryLineId && idBySeq.get(bySeq.get(a.entryLineId) ?? -1)) || null,
                        invoiceId: a.invoiceId,
                        partnerId: a.partnerId,
                        date: (0, date_range_1.jakartaDay)(params.date),
                        label: `Pembalikan: ${a.label}`.slice(0, 255),
                        kind: a.kind,
                        percent: a.percent,
                        amount: a.amount.neg(),
                    })),
                });
            }
        }
        return entries.length;
    }
    async nextEntryNumber(tx, tenantId, companyId, journalCode, date) {
        const year = (0, date_range_1.jakartaDay)(date).getUTCFullYear();
        const seq = await tx.companyDocumentSequence.upsert({
            where: { companyId_type_year: { companyId, type: `JOURNAL_${journalCode}`, year } },
            create: { tenantId, companyId, type: `JOURNAL_${journalCode}`, year, lastNumber: 1 },
            update: { lastNumber: { increment: 1 } },
        });
        return `${journalCode}/JE/${year}/${String(seq.lastNumber).padStart(6, '0')}`;
    }
    async createIgnoringRace(fn) {
        try {
            await fn();
        }
        catch (err) {
            if (!(err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002'))
                throw err;
        }
    }
};
exports.LedgerService = LedgerService;
exports.LedgerService = LedgerService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], LedgerService);
//# sourceMappingURL=ledger.service.js.map