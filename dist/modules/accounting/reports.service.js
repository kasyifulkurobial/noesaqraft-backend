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
exports.ReportsService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const invoicing_constants_1 = require("../invoicing/invoicing.constants");
const date_range_1 = require("../../common/date-range");
const accounts_service_1 = require("./accounts.service");
const accounting_constants_1 = require("./accounting.constants");
const EPOCH = new Date('1900-01-01T00:00:00Z');
const D = (v) => new client_1.Prisma.Decimal((v ?? 0));
function day(value, fallback) {
    return value ? new Date(value.slice(0, 10)) : fallback;
}
function today() {
    return (0, date_range_1.jakartaDay)();
}
let ReportsService = class ReportsService {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async balances(companyId, from, to) {
        const toExclusive = (0, accounts_service_1.addDays)(to, 1);
        const rows = await this.prisma.$queryRaw `
      SELECT a.id, a.code, a.name, a.type::text AS type, a."isActive", a."reportGroup", a.role,
        COALESCE(SUM(CASE WHEN e.date < ${(0, accounting_constants_1.utcTimestamp)(from)} THEN l.debit - l.credit END), 0) AS opening,
        COALESCE(SUM(CASE WHEN e.date >= ${(0, accounting_constants_1.utcTimestamp)(from)} THEN l.debit END), 0) AS "periodDebit",
        COALESCE(SUM(CASE WHEN e.date >= ${(0, accounting_constants_1.utcTimestamp)(from)} THEN l.credit END), 0) AS "periodCredit"
      FROM mod_acc_accounts a
      LEFT JOIN mod_acc_journal_entry_lines l ON l."accountId" = a.id
      LEFT JOIN mod_acc_journal_entries e ON e.id = l."entryId" AND e.date < ${(0, accounting_constants_1.utcTimestamp)(toExclusive)}
      WHERE a."companyId" = ${companyId}
      GROUP BY a.id
      ORDER BY a.code`;
        return rows.map((r) => ({ ...r, opening: D(r.opening), periodDebit: D(r.periodDebit), periodCredit: D(r.periodCredit) }));
    }
    async generalLedger(actor, q) {
        const account = await this.prisma.financialAccount.findFirst({ where: { id: q.accountId, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!account)
            throw new common_1.NotFoundException('Account not found');
        const from = day(q.dateFrom, EPOCH);
        const to = day(q.dateTo, today());
        const toExclusive = (0, accounts_service_1.addDays)(to, 1);
        const page = q.page ?? 1;
        const limit = q.limit ?? 50;
        const journal = q.journalId ? client_1.Prisma.sql `AND e."journalId" = ${q.journalId}` : client_1.Prisma.empty;
        const [[agg], rows] = await Promise.all([
            this.prisma.$queryRaw `
        SELECT
          COALESCE(SUM(CASE WHEN e.date < ${(0, accounting_constants_1.utcTimestamp)(from)} THEN l.debit - l.credit END), 0) AS opening,
          COALESCE(SUM(CASE WHEN e.date >= ${(0, accounting_constants_1.utcTimestamp)(from)} AND e.date < ${(0, accounting_constants_1.utcTimestamp)(toExclusive)} THEN l.debit END), 0) AS debit,
          COALESCE(SUM(CASE WHEN e.date >= ${(0, accounting_constants_1.utcTimestamp)(from)} AND e.date < ${(0, accounting_constants_1.utcTimestamp)(toExclusive)} THEN l.credit END), 0) AS credit,
          COUNT(*) FILTER (WHERE e.date >= ${(0, accounting_constants_1.utcTimestamp)(from)} AND e.date < ${(0, accounting_constants_1.utcTimestamp)(toExclusive)})::bigint AS n
        FROM mod_acc_journal_entry_lines l
        JOIN mod_acc_journal_entries e ON e.id = l."entryId"
        WHERE l."accountId" = ${account.id} AND l."companyId" = ${actor.companyId} ${journal}`,
            this.prisma.$queryRaw `
        SELECT * FROM (
          SELECT l.id AS "entryLineId", e.id AS "entryId", e."entryNumber", j.code AS "journalCode", e.date, e.reference, l.label,
            c.name AS "partnerName", l.debit, l.credit, l.sequence AS seq, e."invoiceId", e."paymentId", m.id AS "manualId",
            SUM(l.debit - l.credit) OVER (ORDER BY e.date, e."entryNumber", l.sequence ROWS UNBOUNDED PRECEDING) AS running
          FROM mod_acc_journal_entry_lines l
          JOIN mod_acc_journal_entries e ON e.id = l."entryId"
          JOIN mod_acc_journals j ON j.id = e."journalId"
          LEFT JOIN mod_contacts c ON c.id = l."partnerId"
          LEFT JOIN mod_acc_manual_entries m ON m."journalEntryId" = e.id
          WHERE l."accountId" = ${account.id} AND l."companyId" = ${actor.companyId} AND e.date >= ${(0, accounting_constants_1.utcTimestamp)(from)} AND e.date < ${(0, accounting_constants_1.utcTimestamp)(toExclusive)} ${journal}
        ) t
        ORDER BY t.date, t."entryNumber", t.seq
        LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
        ]);
        const opening = D(agg?.opening);
        const debit = D(agg?.debit);
        const credit = D(agg?.credit);
        const total = Number(agg?.n ?? 0);
        return {
            account: { id: account.id, code: account.code, name: account.name, type: account.type },
            dateFrom: q.dateFrom ? from.toISOString().slice(0, 10) : null,
            dateTo: to.toISOString().slice(0, 10),
            openingBalance: opening.toFixed(2),
            periodDebit: debit.toFixed(2),
            periodCredit: credit.toFixed(2),
            closingBalance: opening.add(debit).sub(credit).toFixed(2),
            lines: {
                items: rows.map((r) => ({
                    entryLineId: r.entryLineId,
                    entryId: r.entryId,
                    entryNumber: r.entryNumber,
                    journalCode: r.journalCode,
                    date: r.date.toISOString(),
                    reference: r.reference,
                    label: r.label,
                    partnerName: r.partnerName ?? null,
                    debit: D(r.debit).toFixed(2),
                    credit: D(r.credit).toFixed(2),
                    runningBalance: opening.add(D(r.running)).toFixed(2),
                    source: r.invoiceId
                        ? { kind: 'INVOICE', id: r.invoiceId }
                        : r.paymentId
                            ? { kind: 'PAYMENT', id: r.paymentId }
                            : r.manualId
                                ? { kind: 'MANUAL', id: r.manualId }
                                : { kind: 'OTHER', id: null },
                })),
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit)),
            },
        };
    }
    async trialBalance(actor, dateFrom, dateTo) {
        const from = day(dateFrom, EPOCH);
        const to = day(dateTo, today());
        const split = (v) => (v.gte(0) ? { d: v, c: invoicing_constants_1.ZERO } : { d: invoicing_constants_1.ZERO, c: v.neg() });
        const base = await this.balances(actor.companyId, from, to);
        const prior = new Map();
        if (dateFrom) {
            const fiscalYearStart = new Date(Date.UTC(from.getUTCFullYear(), 0, 1));
            for (const r of await this.balances(actor.companyId, fiscalYearStart, to)) {
                if ((r.type === 'INCOME' || r.type === 'EXPENSE') && !r.opening.isZero())
                    prior.set(r.id, r.opening);
            }
        }
        const adjusted = base.map((r) => (prior.has(r.id) ? { ...r, opening: r.opening.sub(prior.get(r.id)) } : r));
        const priorTotal = Array.from(prior.values()).reduce((s, v) => s.add(v), invoicing_constants_1.ZERO);
        if (!priorTotal.isZero()) {
            adjusted.push({ id: '', code: '', name: 'Previous years unallocated earnings', type: 'EQUITY', isActive: true, opening: priorTotal, periodDebit: invoicing_constants_1.ZERO, periodCredit: invoicing_constants_1.ZERO });
        }
        const rows = adjusted
            .filter((r) => !r.opening.isZero() || !r.periodDebit.isZero() || !r.periodCredit.isZero())
            .map((r) => {
            const o = split(r.opening);
            const c = split(r.opening.add(r.periodDebit).sub(r.periodCredit));
            return {
                accountId: r.id,
                code: r.code,
                name: r.name,
                type: r.type,
                isActive: r.isActive,
                openingDebit: o.d,
                openingCredit: o.c,
                periodDebit: r.periodDebit,
                periodCredit: r.periodCredit,
                closingDebit: c.d,
                closingCredit: c.c,
            };
        });
        const keys = ['openingDebit', 'openingCredit', 'periodDebit', 'periodCredit', 'closingDebit', 'closingCredit'];
        const fixed = (v) => ({
            openingDebit: v.openingDebit.toFixed(2),
            openingCredit: v.openingCredit.toFixed(2),
            periodDebit: v.periodDebit.toFixed(2),
            periodCredit: v.periodCredit.toFixed(2),
            closingDebit: v.closingDebit.toFixed(2),
            closingCredit: v.closingCredit.toFixed(2),
        });
        const totals = Object.fromEntries(keys.map((k) => [k, rows.reduce((acc, r) => acc.add(r[k]), invoicing_constants_1.ZERO)]));
        return {
            dateFrom: dateFrom ? from.toISOString().slice(0, 10) : null,
            dateTo: to.toISOString().slice(0, 10),
            rows: rows.map((r) => ({
                accountId: r.accountId,
                code: r.code,
                name: r.name,
                type: r.type,
                isActive: r.isActive,
                ...fixed(r),
            })),
            totals: fixed(totals),
            isBalanced: totals.openingDebit.equals(totals.openingCredit) && totals.periodDebit.equals(totals.periodCredit) && totals.closingDebit.equals(totals.closingCredit),
        };
    }
    async profitLoss(actor, dateFrom, dateTo, compare = false) {
        const now = today();
        const from = day(dateFrom, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
        const to = day(dateTo, now);
        const length = Math.round((to.getTime() - from.getTime()) / 864e5) + 1;
        const compareTo = compare ? (0, accounts_service_1.addDays)(from, -1) : null;
        const compareFrom = compareTo ? (0, accounts_service_1.addDays)(compareTo, -(length - 1)) : null;
        const current = await this.balances(actor.companyId, from, to);
        const previous = compareFrom && compareTo ? await this.balances(actor.companyId, compareFrom, compareTo) : null;
        const movement = (r) => (r.type === 'INCOME' ? r.periodCredit.sub(r.periodDebit) : r.periodDebit.sub(r.periodCredit));
        const lines = (type) => current
            .filter((r) => r.type === type)
            .map((r) => {
            const prev = previous?.find((p) => p.id === r.id);
            const raw = movement(r);
            const rawCompare = prev ? movement(prev) : invoicing_constants_1.ZERO;
            return {
                accountId: r.id,
                code: r.code,
                name: r.name,
                group: accounting_constants_1.GROUP_LABELS[r.reportGroup ?? accounting_constants_1.DEFAULT_GROUP[type]] ?? r.reportGroup ?? '',
                amount: raw.toFixed(2),
                compareAmount: previous ? rawCompare.toFixed(2) : null,
                raw,
                rawCompare,
            };
        })
            .filter((l) => !l.raw.isZero() || !l.rawCompare.isZero());
        const income = lines('INCOME');
        const expense = lines('EXPENSE');
        const total = (ls, key) => ls.reduce((acc, l) => acc.add(l[key]), invoicing_constants_1.ZERO);
        const strip = (ls) => ls.map(({ raw: _r, rawCompare: _c, ...l }) => l);
        return {
            dateFrom: from.toISOString().slice(0, 10),
            dateTo: to.toISOString().slice(0, 10),
            compareFrom: compareFrom?.toISOString().slice(0, 10) ?? null,
            compareTo: compareTo?.toISOString().slice(0, 10) ?? null,
            income: strip(income),
            expense: strip(expense),
            totalIncome: total(income, 'raw').toFixed(2),
            totalExpense: total(expense, 'raw').toFixed(2),
            compareTotalIncome: previous ? total(income, 'rawCompare').toFixed(2) : null,
            compareTotalExpense: previous ? total(expense, 'rawCompare').toFixed(2) : null,
            netProfit: total(income, 'raw').sub(total(expense, 'raw')).toFixed(2),
            compareNetProfit: previous ? total(income, 'rawCompare').sub(total(expense, 'rawCompare')).toFixed(2) : null,
        };
    }
    async balanceSheet(actor, asOf) {
        const date = day(asOf, today());
        const rows = await this.balances(actor.companyId, EPOCH, date);
        const balance = (r) => r.periodDebit.sub(r.periodCredit);
        const section = (type, natural) => rows
            .filter((r) => r.type === type && !balance(r).isZero())
            .map((r) => ({
            accountId: r.id,
            code: r.code,
            name: r.name,
            group: accounting_constants_1.GROUP_LABELS[r.reportGroup ?? accounting_constants_1.DEFAULT_GROUP[type]] ?? '',
            amount: balance(r).mul(natural).toFixed(2),
            compareAmount: null,
        }));
        const assets = section('ASSET', 1);
        const liabilities = section('LIABILITY', -1);
        const equity = section('EQUITY', -1);
        const earnings = rows.filter((r) => r.type === 'INCOME' || r.type === 'EXPENSE').reduce((acc, r) => acc.sub(balance(r)), invoicing_constants_1.ZERO);
        const yearRows = await this.balances(actor.companyId, new Date(Date.UTC(date.getUTCFullYear(), 0, 1)), date);
        const currentYear = yearRows.filter((r) => r.type === 'INCOME' || r.type === 'EXPENSE').reduce((acc, r) => acc.sub(r.periodDebit.sub(r.periodCredit)), invoicing_constants_1.ZERO);
        const previousYears = earnings.sub(currentYear);
        if (!previousYears.isZero()) {
            equity.push({ accountId: null, code: null, name: 'Previous years earnings (not yet closed)', group: accounting_constants_1.GROUP_LABELS.RETAINED_EARNINGS, amount: previousYears.toFixed(2), compareAmount: null });
        }
        if (!currentYear.isZero() || (previousYears.isZero() && !earnings.isZero())) {
            equity.push({ accountId: null, code: null, name: 'Current year earnings (not yet closed)', group: accounting_constants_1.GROUP_LABELS.RETAINED_EARNINGS, amount: currentYear.toFixed(2), compareAmount: null });
        }
        const sumOf = (ls) => ls.reduce((acc, l) => acc.add(l.amount), invoicing_constants_1.ZERO);
        const totalAssets = sumOf(assets);
        const totalLiabilities = sumOf(liabilities);
        const totalEquity = sumOf(equity);
        const difference = totalAssets.sub(totalLiabilities.add(totalEquity));
        return {
            asOf: date.toISOString().slice(0, 10),
            assets,
            liabilities,
            equity,
            totalAssets: totalAssets.toFixed(2),
            totalLiabilities: totalLiabilities.toFixed(2),
            totalEquity: totalEquity.toFixed(2),
            difference: difference.toFixed(2),
            isBalanced: difference.isZero(),
        };
    }
    async overview(actor, billsNeedingReview) {
        const now = today();
        const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
        const [all, month, drafts, unreconciled, locked, totals] = await Promise.all([
            this.balances(actor.companyId, EPOCH, now),
            this.balances(actor.companyId, monthStart, now),
            this.prisma.manualEntry.count({ where: { companyId: actor.companyId, status: 'DRAFT' } }),
            this.prisma.bankStatementLine.count({ where: { companyId: actor.companyId, status: { not: 'RECONCILED' } } }),
            this.prisma.accountingPeriod.count({ where: { companyId: actor.companyId, status: 'LOCKED' } }),
            this.prisma.journalEntryLine.aggregate({ where: { companyId: actor.companyId }, _sum: { debit: true, credit: true } }),
        ]);
        const cashAccounts = new Set((await this.prisma.financialJournal.findMany({ where: { companyId: actor.companyId, type: { in: ['CASH', 'BANK'] } }, select: { defaultAccountId: true } }))
            .map((j) => j.defaultAccountId)
            .filter(Boolean));
        const bal = (r) => r.periodDebit.sub(r.periodCredit);
        const byRole = (role) => all.filter((r) => r.role === role).reduce((acc, r) => acc.add(bal(r)), invoicing_constants_1.ZERO);
        return {
            cashAndBank: all.filter((r) => cashAccounts.has(r.id)).reduce((acc, r) => acc.add(bal(r)), invoicing_constants_1.ZERO).toFixed(2),
            receivable: byRole('RECEIVABLE').toFixed(2),
            payable: byRole('PAYABLE').neg().toFixed(2),
            monthIncome: month.filter((r) => r.type === 'INCOME').reduce((acc, r) => acc.add(r.periodCredit).sub(r.periodDebit), invoicing_constants_1.ZERO).toFixed(2),
            monthExpense: month.filter((r) => r.type === 'EXPENSE').reduce((acc, r) => acc.add(r.periodDebit).sub(r.periodCredit), invoicing_constants_1.ZERO).toFixed(2),
            draftEntries: drafts,
            unreconciledStatementLines: unreconciled,
            billsNeedingReview,
            lockedPeriods: locked,
            ledgerBalanced: D(totals._sum.debit).equals(D(totals._sum.credit)),
        };
    }
};
exports.ReportsService = ReportsService;
exports.ReportsService = ReportsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], ReportsService);
//# sourceMappingURL=reports.service.js.map