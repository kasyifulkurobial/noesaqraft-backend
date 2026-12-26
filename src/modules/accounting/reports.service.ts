import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { FinancialAccountType, Prisma } from '@prisma/client';
import type {
  AccountingOverviewDto,
  BalanceSheetAccountDto,
  BalanceSheetBucket,
  BalanceSheetDto,
  GeneralLedgerDto,
  LedgerLineDto,
  PartnerLedgerDto,
  ProfitLossAccountDto,
  ProfitLossBucket,
  ProfitLossDto,
  ProfitLossSummaryDto,
  ReportGroup,
  ReportLineDto,
  TrialBalanceDto,
} from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CompanyProfileService } from '../../core/companies/company-profile.service';
import { ZERO } from '../invoicing/invoicing.constants';
import { jakartaDay } from '../../common/date-range';
import { AccountingActor, addDays } from './accounts.service';
import { DEFAULT_GROUP, GROUP_LABELS, utcTimestamp } from './accounting.constants';
import { QueryLedgerDto } from './dto/accounting.dto';
import {
  buildBalanceSheetPdf,
  buildBalanceSheetXlsx,
  buildGeneralLedgerPdf,
  buildGeneralLedgerXlsx,
  buildPartnerLedgerPdf,
  buildPartnerLedgerXlsx,
  buildProfitLossPdf,
  buildProfitLossXlsx,
  buildTrialBalancePdf,
  buildTrialBalanceXlsx,
  type BalanceSheetExportOptions,
  type GeneralLedgerExportInput,
  type PartnerLedgerExportOptions,
  type ProfitLossExportOptions,
  type TrialBalanceExportOptions,
} from './balance-sheet-export';

interface AccountBalanceRow {
  id: string;
  code: string;
  name: string;
  type: FinancialAccountType;
  isActive: boolean;
  reportGroup: string | null;
  role: string | null;
  opening: Prisma.Decimal;
  periodDebit: Prisma.Decimal;
  periodCredit: Prisma.Decimal;
}

const EPOCH = new Date('1900-01-01T00:00:00Z');
const D = (v: unknown) => new Prisma.Decimal((v ?? 0) as Prisma.Decimal.Value);

/** Reporting days are UTC calendar days of the entry date. `to` is inclusive. */
function day(value: string | undefined, fallback: Date): Date {
  return value ? new Date(value.slice(0, 10)) : fallback;
}
function today(): Date {
  return jakartaDay();
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function parseJournalIds(raw?: string | string[]): string[] {
  const list = Array.isArray(raw) ? raw : (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (list.some((id) => !UUID_RE.test(id))) throw new BadRequestException('Invalid journal id');
  return Array.from(new Set(list));
}

function classifyBalanceSheetBucket(
  a: { id: string; code: string; type: FinancialAccountType; reportGroup: string | null; role: string | null },
  cashBankIds: ReadonlySet<string>,
  creditCardIds: ReadonlySet<string>,
): BalanceSheetBucket | null {
  if (a.type === 'ASSET') {
    if (a.role === 'CASH' || a.role === 'BANK' || cashBankIds.has(a.id)) return 'BANK_CASH';
    if (a.role === 'RECEIVABLE') return 'RECEIVABLE';
    const g = a.reportGroup ?? DEFAULT_GROUP.ASSET;
    if (g === 'FIXED_ASSET') return 'FIXED_ASSETS';
    if (g === 'OTHER_ASSET') return 'NON_CURRENT_ASSETS';
    if ((a.role && a.role.startsWith('PREPAID_TAX_')) || a.code === '1400') return 'PREPAYMENTS';
    return 'CURRENT_ASSETS';
  }
  if (a.type === 'LIABILITY') {
    if (a.role === 'PAYABLE') return 'PAYABLES';
    if (creditCardIds.has(a.id)) return 'CREDIT_CARDS';
    const g = a.reportGroup ?? DEFAULT_GROUP.LIABILITY;
    if (g === 'LONG_TERM_LIABILITY') return 'NON_CURRENT_LIABILITIES';
    return 'CURRENT_LIABILITIES';
  }
  if (a.type === 'EQUITY') return 'EQUITY';
  return null;
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyProfile: CompanyProfileService,
  ) {}

  /** Opening (before `from`) and period movements (from..to inclusive) per account, aggregated in PostgreSQL. */
  async balances(companyId: string, from: Date, to: Date, journalIds: string[] = []): Promise<AccountBalanceRow[]> {
    const toExclusive = addDays(to, 1);
    const journalSql = journalIds.length ? Prisma.sql`AND e."journalId" IN (${Prisma.join(journalIds)})` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<AccountBalanceRow[]>`
      SELECT a.id, a.code, a.name, a.type::text AS type, a."isActive", a."reportGroup", a.role,
        COALESCE(SUM(CASE WHEN e.id IS NOT NULL AND e.date < ${utcTimestamp(from)} THEN l.debit - l.credit END), 0) AS opening,
        COALESCE(SUM(CASE WHEN e.id IS NOT NULL AND e.date >= ${utcTimestamp(from)} THEN l.debit END), 0) AS "periodDebit",
        COALESCE(SUM(CASE WHEN e.id IS NOT NULL AND e.date >= ${utcTimestamp(from)} THEN l.credit END), 0) AS "periodCredit"
      FROM mod_acc_accounts a
      LEFT JOIN mod_acc_journal_entry_lines l ON l."accountId" = a.id
      LEFT JOIN mod_acc_journal_entries e ON e.id = l."entryId" AND e.date < ${utcTimestamp(toExclusive)} ${journalSql}
      WHERE a."companyId" = ${companyId}
      GROUP BY a.id
      ORDER BY a.code`;
    return rows.map((r) => ({ ...r, opening: D(r.opening), periodDebit: D(r.periodDebit), periodCredit: D(r.periodCredit) }));
  }

  async generalLedger(actor: AccountingActor, q: QueryLedgerDto): Promise<GeneralLedgerDto> {
    const account = await this.prisma.financialAccount.findFirst({ where: { id: q.accountId, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!account) throw new NotFoundException('Account not found');
    const from = day(q.dateFrom, EPOCH);
    const to = day(q.dateTo, today());
    const toExclusive = addDays(to, 1);
    const page = q.page ?? 1;
    const limit = q.limit ?? 50;
    const jIds = q.journalIds ? parseJournalIds(q.journalIds) : q.journalId ? [q.journalId] : [];
    const journal = jIds.length ? Prisma.sql`AND e."journalId" IN (${Prisma.join(jIds)})` : Prisma.empty;

    const [[agg], rows] = await Promise.all([
      this.prisma.$queryRaw<Array<{ opening: unknown; debit: unknown; credit: unknown; n: bigint }>>`
        SELECT
          COALESCE(SUM(CASE WHEN e.date < ${utcTimestamp(from)} THEN l.debit - l.credit END), 0) AS opening,
          COALESCE(SUM(CASE WHEN e.date >= ${utcTimestamp(from)} AND e.date < ${utcTimestamp(toExclusive)} THEN l.debit END), 0) AS debit,
          COALESCE(SUM(CASE WHEN e.date >= ${utcTimestamp(from)} AND e.date < ${utcTimestamp(toExclusive)} THEN l.credit END), 0) AS credit,
          COUNT(*) FILTER (WHERE e.date >= ${utcTimestamp(from)} AND e.date < ${utcTimestamp(toExclusive)})::bigint AS n
        FROM mod_acc_journal_entry_lines l
        JOIN mod_acc_journal_entries e ON e.id = l."entryId"
        WHERE l."accountId" = ${account.id} AND l."companyId" = ${actor.companyId} ${journal}`,
      this.prisma.$queryRaw<Array<Record<string, unknown>>>`
        SELECT * FROM (
          SELECT l.id AS "entryLineId", e.id AS "entryId", e."entryNumber", j.code AS "journalCode", e.date, e.reference, l.label,
            c.name AS "partnerName", l.debit, l.credit, l.sequence AS seq, e."invoiceId", e."paymentId", m.id AS "manualId",
            SUM(l.debit - l.credit) OVER (ORDER BY e.date, e."entryNumber", l.sequence ROWS UNBOUNDED PRECEDING) AS running
          FROM mod_acc_journal_entry_lines l
          JOIN mod_acc_journal_entries e ON e.id = l."entryId"
          JOIN mod_acc_journals j ON j.id = e."journalId"
          LEFT JOIN mod_contacts c ON c.id = l."partnerId"
          LEFT JOIN mod_acc_manual_entries m ON m."journalEntryId" = e.id
          WHERE l."accountId" = ${account.id} AND l."companyId" = ${actor.companyId} AND e.date >= ${utcTimestamp(from)} AND e.date < ${utcTimestamp(toExclusive)} ${journal}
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
          entryLineId: r.entryLineId as string,
          entryId: r.entryId as string,
          entryNumber: r.entryNumber as string,
          journalCode: r.journalCode as string,
          date: (r.date as Date).toISOString(),
          reference: r.reference as string,
          label: r.label as string,
          partnerName: (r.partnerName as string | null) ?? null,
          debit: D(r.debit).toFixed(2),
          credit: D(r.credit).toFixed(2),
          runningBalance: opening.add(D(r.running)).toFixed(2),
          source: r.invoiceId
            ? { kind: 'INVOICE' as const, id: r.invoiceId as string }
            : r.paymentId
              ? { kind: 'PAYMENT' as const, id: r.paymentId as string }
              : r.manualId
                ? { kind: 'MANUAL' as const, id: r.manualId as string }
                : { kind: 'OTHER' as const, id: null },
        })),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  /** Shared company currency symbol, journal validation, and Odoo 19 unposted entries count on or before `asOfDate`. */
  private async reportContext(actor: AccountingActor, asOfDate: Date, rawJournalIds?: string | string[]) {
    const journalIds = parseJournalIds(rawJournalIds);
    const [journals, company] = await Promise.all([
      this.prisma.financialJournal.findMany({
        where: { companyId: actor.companyId },
        select: { id: true, code: true, name: true, type: true, defaultAccountId: true },
        orderBy: { code: 'asc' },
      }),
      this.prisma.company.findFirst({ where: { id: actor.companyId, tenantId: actor.tenantId }, select: { currency: true } }),
    ]);

    if (journalIds.length > 0) {
      const validIds = new Set(journals.map((j) => j.id));
      if (journalIds.some((id) => !validIds.has(id))) throw new BadRequestException('Journal not found in active company');
    }

    const currencyCode = company?.currency ?? 'IDR';
    const currRow = await this.prisma.currency.findFirst({ where: { tenantId: actor.tenantId, code: currencyCode }, select: { symbol: true } });
    const currencySymbol =
      currRow?.symbol ??
      new Intl.NumberFormat('en', { style: 'currency', currency: currencyCode, currencyDisplay: 'narrowSymbol' })
        .formatToParts(1)
        .find((p) => p.type === 'currency')?.value ??
      currencyCode;

    const toExclusive = addDays(asOfDate, 1);
    const pickedJournals = journalIds.length ? journals.filter((j) => journalIds.includes(j.id)) : journals;
    const selectedJournalTypes = new Set(pickedJournals.map((j) => j.type));
    const draftDocTypes: Array<'CUSTOMER_INVOICE' | 'CUSTOMER_CREDIT_NOTE' | 'VENDOR_BILL' | 'VENDOR_CREDIT_NOTE'> = [
      ...(selectedJournalTypes.has('SALES') ? (['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE'] as const) : []),
      ...(selectedJournalTypes.has('PURCHASE') ? (['VENDOR_BILL', 'VENDOR_CREDIT_NOTE'] as const) : []),
    ];
    const [draftManual, draftInvoices] = await Promise.all([
      this.prisma.manualEntry.count({
        where: {
          companyId: actor.companyId,
          status: 'DRAFT',
          date: { lt: toExclusive },
          ...(journalIds.length ? { journalId: { in: journalIds } } : {}),
        },
      }),
      draftDocTypes.length
        ? this.prisma.invoice.count({
            where: {
              companyId: actor.companyId,
              status: 'DRAFT',
              invoiceDate: { lt: toExclusive },
              ...(journalIds.length ? { documentType: { in: draftDocTypes } } : {}),
            },
          })
        : Promise.resolve(0),
    ]);

    return {
      journalIds,
      journals,
      journalLabel: journalIds.length ? pickedJournals.map((j) => j.code).join(', ') : 'All Journals',
      currencySymbol,
      unpostedEntriesCount: draftManual + draftInvoices,
    };
  }

  /** Net amounts shown on the debit or credit side by sign; totals must be equal for a balanced ledger. */
  async trialBalance(
    actor: AccountingActor,
    dateFrom?: string,
    dateTo?: string,
    opts: { compareFrom?: string; compareTo?: string; journalIds?: string | string[] } = {},
  ): Promise<TrialBalanceDto> {
    const from = day(dateFrom, EPOCH);
    const to = day(dateTo, today());
    const cmpFrom = opts.compareFrom ? day(opts.compareFrom, from) : null;
    const cmpTo = opts.compareTo ? day(opts.compareTo, to) : null;
    const hasComp = Boolean(cmpFrom && cmpTo);
    const ctx = await this.reportContext(actor, to, opts.journalIds);
    const split = (v: Prisma.Decimal) => (v.gte(0) ? { d: v, c: ZERO } : { d: ZERO, c: v.neg() });

    // Income and expense start over with the fiscal year (the calendar year), as in Odoo: what earlier years made is not in their
    // opening balance but in one line of equity, "Previous years unallocated earnings", so that the opening totals stay equal
    const [base, cmpBase] = await Promise.all([
      this.balances(actor.companyId, from, to, ctx.journalIds),
      hasComp && cmpFrom && cmpTo ? this.balances(actor.companyId, cmpFrom, cmpTo, ctx.journalIds) : Promise.resolve(null),
    ]);
    const cmpById = new Map((cmpBase ?? []).map((r) => [r.id, r]));

    const prior = new Map<string, Prisma.Decimal>();
    if (dateFrom) {
      const fiscalYearStart = new Date(Date.UTC(from.getUTCFullYear(), 0, 1));
      for (const r of await this.balances(actor.companyId, fiscalYearStart, to, ctx.journalIds)) {
        if ((r.type === 'INCOME' || r.type === 'EXPENSE') && !r.opening.isZero()) prior.set(r.id, r.opening);
      }
    }
    const adjusted = base.map((r) => (prior.has(r.id) ? { ...r, opening: r.opening.sub(prior.get(r.id)!) } : r));
    const priorTotal = Array.from(prior.values()).reduce((s, v) => s.add(v), ZERO);
    if (!priorTotal.isZero()) {
      adjusted.push({
        id: '',
        code: '',
        name: 'Previous years unallocated earnings',
        type: 'EQUITY',
        isActive: true,
        reportGroup: 'RETAINED_EARNINGS',
        role: null,
        opening: priorTotal,
        periodDebit: ZERO,
        periodCredit: ZERO,
      });
    }

    const rows = adjusted
      .filter((r) => {
        const cmp = r.id ? cmpById.get(r.id) : undefined;
        return (
          !r.opening.isZero() ||
          !r.periodDebit.isZero() ||
          !r.periodCredit.isZero() ||
          Boolean(cmp && (!cmp.periodDebit.isZero() || !cmp.periodCredit.isZero()))
        );
      })
      .map((r) => {
        const endNet = r.opening.add(r.periodDebit).sub(r.periodCredit);
        const o = split(r.opening);
        const c = split(endNet);
        const cmp = r.id ? cmpById.get(r.id) : undefined;
        return {
          accountId: r.id,
          code: r.code,
          name: r.name,
          type: r.type,
          isActive: r.isActive,
          reportGroup: (r.reportGroup as ReportGroup | null) ?? null,
          openingDebit: o.d,
          openingCredit: o.c,
          periodDebit: r.periodDebit,
          periodCredit: r.periodCredit,
          closingDebit: c.d,
          closingCredit: c.c,
          initialBalance: r.opening.toFixed(2),
          endBalance: endNet.toFixed(2),
          compareDebit: hasComp ? (cmp?.periodDebit ?? ZERO).toFixed(2) : null,
          compareCredit: hasComp ? (cmp?.periodCredit ?? ZERO).toFixed(2) : null,
          rawCmpDebit: cmp?.periodDebit ?? ZERO,
          rawCmpCredit: cmp?.periodCredit ?? ZERO,
        };
      });
    const keys = ['openingDebit', 'openingCredit', 'periodDebit', 'periodCredit', 'closingDebit', 'closingCredit'] as const;
    const fixed = (v: Record<(typeof keys)[number], Prisma.Decimal>): TrialBalanceDto['totals'] => ({
      openingDebit: v.openingDebit.toFixed(2),
      openingCredit: v.openingCredit.toFixed(2),
      periodDebit: v.periodDebit.toFixed(2),
      periodCredit: v.periodCredit.toFixed(2),
      closingDebit: v.closingDebit.toFixed(2),
      closingCredit: v.closingCredit.toFixed(2),
    });
    const totals = Object.fromEntries(keys.map((k) => [k, rows.reduce((acc, r) => acc.add(r[k]), ZERO)])) as Record<(typeof keys)[number], Prisma.Decimal>;
    const cmpTotalDr = rows.reduce((acc, r) => acc.add(r.rawCmpDebit), ZERO);
    const cmpTotalCr = rows.reduce((acc, r) => acc.add(r.rawCmpCredit), ZERO);

    return {
      dateFrom: dateFrom ? from.toISOString().slice(0, 10) : null,
      dateTo: to.toISOString().slice(0, 10),
      compareFrom: hasComp && cmpFrom ? cmpFrom.toISOString().slice(0, 10) : null,
      compareTo: hasComp && cmpTo ? cmpTo.toISOString().slice(0, 10) : null,
      journalIds: ctx.journalIds,
      currencySymbol: ctx.currencySymbol,
      unpostedEntriesCount: ctx.unpostedEntriesCount,
      rows: rows.map((r) => ({
        accountId: r.accountId,
        code: r.code,
        name: r.name,
        type: r.type,
        isActive: r.isActive,
        reportGroup: r.reportGroup,
        initialBalance: r.initialBalance,
        endBalance: r.endBalance,
        compareDebit: r.compareDebit,
        compareCredit: r.compareCredit,
        ...fixed(r),
      })),
      totals: fixed(totals),
      compareTotals: hasComp ? { periodDebit: cmpTotalDr.toFixed(2), periodCredit: cmpTotalCr.toFixed(2) } : null,
      isBalanced: totals.openingDebit.equals(totals.openingCredit) && totals.periodDebit.equals(totals.periodCredit) && totals.closingDebit.equals(totals.closingCredit),
    };
  }

  async profitLoss(
    actor: AccountingActor,
    dateFrom?: string,
    dateTo?: string,
    compareOrOpts: boolean | { compare?: boolean; compareFrom?: string; compareTo?: string; journalIds?: string | string[] } = false,
  ): Promise<ProfitLossDto> {
    const opts = typeof compareOrOpts === 'boolean' ? { compare: compareOrOpts } : compareOrOpts;
    const now = today();
    const from = day(dateFrom, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
    const to = day(dateTo, now);
    const length = Math.round((to.getTime() - from.getTime()) / 864e5) + 1;
    const compareTo = opts.compareTo ? day(opts.compareTo, to) : opts.compare ? addDays(from, -1) : null;
    const compareFrom = opts.compareFrom
      ? day(opts.compareFrom, from)
      : compareTo
        ? addDays(compareTo, -(length - 1))
        : null;

    const ctx = await this.reportContext(actor, to, opts.journalIds);
    const [current, previous] = await Promise.all([
      this.balances(actor.companyId, from, to, ctx.journalIds),
      compareFrom && compareTo ? this.balances(actor.companyId, compareFrom, compareTo, ctx.journalIds) : Promise.resolve(null),
    ]);
    const prevById = new Map((previous ?? []).map((p) => [p.id, p]));

    // Natural sign: income = credit − debit, expense = debit − credit
    const movement = (r: AccountBalanceRow) => (r.type === 'INCOME' ? r.periodCredit.sub(r.periodDebit) : r.periodDebit.sub(r.periodCredit));
    const bucketOf = (r: AccountBalanceRow): ProfitLossBucket => {
      const g = r.reportGroup ?? DEFAULT_GROUP[r.type];
      if (r.type === 'INCOME') return g === 'OTHER_INCOME' ? 'OTHER_INCOME' : 'OPERATING_REVENUE';
      if (g === 'COST_OF_SALES') return 'COST_OF_SALES';
      if (g === 'OTHER_EXPENSE') return 'OTHER_EXPENSE';
      return 'OPERATING_EXPENSE';
    };

    const lines = (type: FinancialAccountType): Array<ReportLineDto & { bucket: ProfitLossBucket; raw: Prisma.Decimal; rawCompare: Prisma.Decimal }> =>
      current
        .filter((r) => r.type === type)
        .map((r) => {
          const prev = prevById.get(r.id);
          const raw = movement(r);
          const rawCompare = prev ? movement(prev) : ZERO;
          return {
            accountId: r.id,
            code: r.code,
            name: r.name,
            group: GROUP_LABELS[r.reportGroup ?? DEFAULT_GROUP[type]] ?? r.reportGroup ?? '',
            bucket: bucketOf(r),
            amount: raw.toFixed(2),
            compareAmount: previous ? rawCompare.toFixed(2) : null,
            raw,
            rawCompare,
          };
        })
        .filter((l) => !l.raw.isZero() || !l.rawCompare.isZero());

    const income = lines('INCOME');
    const expense = lines('EXPENSE');
    const allPnl = [...income, ...expense];
    const accounts: ProfitLossAccountDto[] = allPnl.map((l) => ({
      accountId: l.accountId!,
      code: l.code ?? '',
      name: l.name,
      bucket: l.bucket,
      amount: l.amount,
      compareAmount: l.compareAmount,
    }));

    const sumBucket = (b: ProfitLossBucket, key: 'raw' | 'rawCompare') =>
      allPnl.filter((l) => l.bucket === b).reduce((acc, l) => acc.add(l[key]), ZERO);
    const calcSummary = (key: 'raw' | 'rawCompare') => {
      const opRev = sumBucket('OPERATING_REVENUE', key);
      const cos = sumBucket('COST_OF_SALES', key);
      const gross = opRev.sub(cos);
      const opex = sumBucket('OPERATING_EXPENSE', key);
      const netOp = gross.sub(opex);
      const othInc = sumBucket('OTHER_INCOME', key);
      const othExp = sumBucket('OTHER_EXPENSE', key);
      const netOth = othInc.sub(othExp);
      const net = netOp.add(netOth);
      return {
        operatingRevenue: opRev,
        costOfSales: cos,
        grossProfit: gross,
        operatingExpense: opex,
        netOperatingIncome: netOp,
        otherIncome: othInc,
        otherExpense: othExp,
        netOtherIncome: netOth,
        netIncome: net,
      };
    };
    const curS = calcSummary('raw');
    const cmpS = previous ? calcSummary('rawCompare') : null;
    const pct = (num: Prisma.Decimal, den: Prisma.Decimal): number | null =>
      den.isZero() ? null : Math.round(num.div(den).mul(1000).toNumber()) / 10;

    const summary: ProfitLossSummaryDto = {
      operatingRevenue: curS.operatingRevenue.toFixed(2),
      costOfSales: curS.costOfSales.toFixed(2),
      grossProfit: curS.grossProfit.toFixed(2),
      operatingExpense: curS.operatingExpense.toFixed(2),
      netOperatingIncome: curS.netOperatingIncome.toFixed(2),
      otherIncome: curS.otherIncome.toFixed(2),
      otherExpense: curS.otherExpense.toFixed(2),
      netOtherIncome: curS.netOtherIncome.toFixed(2),
      netIncome: curS.netIncome.toFixed(2),
      grossMarginPct: pct(curS.grossProfit, curS.operatingRevenue),
      operatingMarginPct: pct(curS.netOperatingIncome, curS.operatingRevenue),
      netMarginPct: pct(curS.netIncome, curS.operatingRevenue.add(curS.otherIncome)),
      compare: cmpS
        ? {
            operatingRevenue: cmpS.operatingRevenue.toFixed(2),
            costOfSales: cmpS.costOfSales.toFixed(2),
            grossProfit: cmpS.grossProfit.toFixed(2),
            operatingExpense: cmpS.operatingExpense.toFixed(2),
            netOperatingIncome: cmpS.netOperatingIncome.toFixed(2),
            otherIncome: cmpS.otherIncome.toFixed(2),
            otherExpense: cmpS.otherExpense.toFixed(2),
            netOtherIncome: cmpS.netOtherIncome.toFixed(2),
            netIncome: cmpS.netIncome.toFixed(2),
          }
        : null,
    };

    const total = (ls: typeof income, key: 'raw' | 'rawCompare') => ls.reduce((acc, l) => acc.add(l[key]), ZERO);
    const strip = (ls: typeof income): ReportLineDto[] => ls.map(({ raw: _r, rawCompare: _c, bucket: _b, ...l }) => l);
    return {
      dateFrom: from.toISOString().slice(0, 10),
      dateTo: to.toISOString().slice(0, 10),
      compareFrom: compareFrom?.toISOString().slice(0, 10) ?? null,
      compareTo: compareTo?.toISOString().slice(0, 10) ?? null,
      journalIds: ctx.journalIds,
      currencySymbol: ctx.currencySymbol,
      unpostedEntriesCount: ctx.unpostedEntriesCount,
      income: strip(income),
      expense: strip(expense),
      accounts,
      summary,
      totalIncome: total(income, 'raw').toFixed(2),
      totalExpense: total(expense, 'raw').toFixed(2),
      compareTotalIncome: previous ? total(income, 'rawCompare').toFixed(2) : null,
      compareTotalExpense: previous ? total(expense, 'rawCompare').toFixed(2) : null,
      netProfit: total(income, 'raw').sub(total(expense, 'raw')).toFixed(2),
      compareNetProfit: previous ? total(income, 'rawCompare').sub(total(expense, 'rawCompare')).toFixed(2) : null,
    };
  }

  /** Without year-end closing, cumulative income − expense is shown as unclosed current earnings in equity. */
  async balanceSheet(
    actor: AccountingActor,
    asOf?: string,
    opts: { compareAsOf?: string; journalIds?: string | string[] } = {},
  ): Promise<BalanceSheetDto> {
    const date = day(asOf, today());
    const fiscalStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
    const compareDate = opts.compareAsOf ? day(opts.compareAsOf, date) : null;
    const compareFiscalStart = compareDate ? new Date(Date.UTC(compareDate.getUTCFullYear(), 0, 1)) : null;

    const ctx = await this.reportContext(actor, date, opts.journalIds);
    const { journalIds, journals, currencySymbol, unpostedEntriesCount } = ctx;
    const [rows, cmpRows] = await Promise.all([
      this.balances(actor.companyId, fiscalStart, date, journalIds),
      compareDate && compareFiscalStart ? this.balances(actor.companyId, compareFiscalStart, compareDate, journalIds) : Promise.resolve(null),
    ]);

    const cashBankIds = new Set(journals.filter((j) => (j.type === 'CASH' || j.type === 'BANK') && j.defaultAccountId).map((j) => j.defaultAccountId!));
    const creditCardIds = new Set(journals.filter((j) => j.type === 'CREDIT' && j.defaultAccountId).map((j) => j.defaultAccountId!));

    const fyDelta = (r: AccountBalanceRow) => r.periodDebit.sub(r.periodCredit);
    const closing = (r: AccountBalanceRow) => r.opening.add(fyDelta(r));
    const cmpById = new Map((cmpRows ?? []).map((r) => [r.id, r]));

    const section = (type: FinancialAccountType, natural: 1 | -1): ReportLineDto[] =>
      rows
        .filter((r) => {
          if (r.type !== type) return false;
          const cur = closing(r);
          const prev = cmpById.get(r.id);
          return !cur.isZero() || Boolean(prev && !closing(prev).isZero());
        })
        .map((r) => {
          const prev = cmpById.get(r.id);
          return {
            accountId: r.id,
            code: r.code,
            name: r.name,
            group: GROUP_LABELS[r.reportGroup ?? DEFAULT_GROUP[type]] ?? '',
            amount: closing(r).mul(natural).toFixed(2),
            compareAmount: cmpRows ? (prev ? closing(prev).mul(natural) : ZERO).toFixed(2) : null,
          };
        });

    const assets = section('ASSET', 1);
    const liabilities = section('LIABILITY', -1);
    const equity = section('EQUITY', -1);

    const calcEarnings = (set: AccountBalanceRow[]) => {
      const pnl = set.filter((r) => r.type === 'INCOME' || r.type === 'EXPENSE');
      const currentYear = pnl.reduce((acc, r) => acc.sub(fyDelta(r)), ZERO);
      const previousYears = pnl.reduce((acc, r) => acc.sub(r.opening), ZERO);
      return { currentYear, previousYears, total: previousYears.add(currentYear) };
    };
    const earn = calcEarnings(rows);
    const cmpEarn = cmpRows ? calcEarnings(cmpRows) : null;

    if (!earn.previousYears.isZero() || (cmpEarn && !cmpEarn.previousYears.isZero())) {
      equity.push({
        accountId: null,
        code: null,
        name: 'Previous years earnings (not yet closed)',
        group: GROUP_LABELS.RETAINED_EARNINGS!,
        amount: earn.previousYears.toFixed(2),
        compareAmount: cmpEarn ? cmpEarn.previousYears.toFixed(2) : null,
      });
    }
    if (!earn.currentYear.isZero() || (earn.previousYears.isZero() && !earn.total.isZero()) || (cmpEarn && !cmpEarn.currentYear.isZero())) {
      equity.push({
        accountId: null,
        code: null,
        name: 'Current year earnings (not yet closed)',
        group: GROUP_LABELS.RETAINED_EARNINGS!,
        amount: earn.currentYear.toFixed(2),
        compareAmount: cmpEarn ? cmpEarn.currentYear.toFixed(2) : null,
      });
    }

    const accounts: BalanceSheetAccountDto[] = [];
    for (const r of rows) {
      const bucket = classifyBalanceSheetBucket(r, cashBankIds, creditCardIds);
      if (!bucket) continue;
      const natural = r.type === 'ASSET' ? 1 : -1;
      const amt = closing(r).mul(natural);
      const fyAmt = fyDelta(r).mul(natural);
      const prev = cmpById.get(r.id);
      const cmpAmt = cmpRows ? (prev ? closing(prev).mul(natural) : ZERO) : null;
      const cmpFyAmt = cmpRows ? (prev ? fyDelta(prev).mul(natural) : ZERO) : null;
      if (amt.isZero() && fyAmt.isZero() && (!cmpAmt || cmpAmt.isZero()) && (!cmpFyAmt || cmpFyAmt.isZero())) continue;
      accounts.push({
        accountId: r.id,
        code: r.code,
        name: r.name,
        bucket,
        amount: amt.toFixed(2),
        compareAmount: cmpAmt ? cmpAmt.toFixed(2) : null,
        fiscalYearAmount: fyAmt.toFixed(2),
        compareFiscalYearAmount: cmpFyAmt ? cmpFyAmt.toFixed(2) : null,
      });
    }

    const sumOf = (ls: ReportLineDto[], key: 'amount' | 'compareAmount' = 'amount') =>
      ls.reduce((acc, l) => acc.add(l[key] ?? 0), ZERO);
    const totalAssets = sumOf(assets);
    const totalLiabilities = sumOf(liabilities);
    const totalEquity = sumOf(equity);
    const difference = totalAssets.sub(totalLiabilities.add(totalEquity));

    return {
      asOf: date.toISOString().slice(0, 10),
      compareAsOf: compareDate ? compareDate.toISOString().slice(0, 10) : null,
      journalIds,
      currencySymbol,
      unpostedEntriesCount,
      assets,
      liabilities,
      equity,
      accounts,
      earnings: {
        currentYear: earn.currentYear.toFixed(2),
        previousYears: earn.previousYears.toFixed(2),
        compareCurrentYear: cmpEarn ? cmpEarn.currentYear.toFixed(2) : null,
        comparePreviousYears: cmpEarn ? cmpEarn.previousYears.toFixed(2) : null,
      },
      compareTotals: cmpRows
        ? {
            totalAssets: sumOf(assets, 'compareAmount').toFixed(2),
            totalLiabilities: sumOf(liabilities, 'compareAmount').toFixed(2),
            totalEquity: sumOf(equity, 'compareAmount').toFixed(2),
          }
        : null,
      totalAssets: totalAssets.toFixed(2),
      totalLiabilities: totalLiabilities.toFixed(2),
      totalEquity: totalEquity.toFixed(2),
      difference: difference.toFixed(2),
      isBalanced: difference.isZero(),
    };
  }

  async exportBalanceSheet(
    actor: AccountingActor,
    format: 'pdf' | 'xlsx',
    q: { asOf?: string; compareAsOf?: string; journalIds?: string } & BalanceSheetExportOptions,
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const [dto, company, journals] = await Promise.all([
      this.balanceSheet(actor, q.asOf, { compareAsOf: q.compareAsOf, journalIds: q.journalIds }),
      this.companyProfile.documentHeader(actor.tenantId, actor.companyId),
      q.journalIds
        ? this.prisma.financialJournal.findMany({
            where: { companyId: actor.companyId, id: { in: parseJournalIds(q.journalIds) } },
            select: { code: true },
            orderBy: { code: 'asc' },
          })
        : Promise.resolve([]),
    ]);
    const exportOpts: BalanceSheetExportOptions = {
      ...q,
      journalLabel: journals.length ? journals.map((j) => j.code).join(', ') : 'All Journals',
    };
    const baseName = `balance-sheet-${dto.asOf}`;
    if (format === 'xlsx') {
      return {
        buffer: buildBalanceSheetXlsx(dto, company, exportOpts),
        filename: `${baseName}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    return {
      buffer: await buildBalanceSheetPdf(dto, company, exportOpts),
      filename: `${baseName}.pdf`,
      contentType: 'application/pdf',
    };
  }

  async exportProfitLoss(
    actor: AccountingActor,
    format: 'pdf' | 'xlsx',
    q: {
      dateFrom?: string;
      dateTo?: string;
      compare?: boolean;
      compareFrom?: string;
      compareTo?: string;
      journalIds?: string;
    } & ProfitLossExportOptions,
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const [dto, company, ctx] = await Promise.all([
      this.profitLoss(actor, q.dateFrom, q.dateTo, {
        compare: q.compare,
        compareFrom: q.compareFrom,
        compareTo: q.compareTo,
        journalIds: q.journalIds,
      }),
      this.companyProfile.documentHeader(actor.tenantId, actor.companyId),
      this.reportContext(actor, day(q.dateTo, today()), q.journalIds),
    ]);
    const exportOpts: ProfitLossExportOptions = { ...q, journalLabel: ctx.journalLabel };
    const baseName = `profit-and-loss-${dto.dateFrom}_${dto.dateTo}`;
    if (format === 'xlsx') {
      return {
        buffer: buildProfitLossXlsx(dto, company, exportOpts),
        filename: `${baseName}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    return {
      buffer: await buildProfitLossPdf(dto, company, exportOpts),
      filename: `${baseName}.pdf`,
      contentType: 'application/pdf',
    };
  }

  async exportTrialBalance(
    actor: AccountingActor,
    format: 'pdf' | 'xlsx',
    q: {
      dateFrom?: string;
      dateTo?: string;
      compareFrom?: string;
      compareTo?: string;
      journalIds?: string;
    } & TrialBalanceExportOptions,
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const [dto, company, ctx] = await Promise.all([
      this.trialBalance(actor, q.dateFrom, q.dateTo, {
        compareFrom: q.compareFrom,
        compareTo: q.compareTo,
        journalIds: q.journalIds,
      }),
      this.companyProfile.documentHeader(actor.tenantId, actor.companyId),
      this.reportContext(actor, day(q.dateTo, today()), q.journalIds),
    ]);
    const exportOpts: TrialBalanceExportOptions = { ...q, journalLabel: ctx.journalLabel };
    const baseName = `trial-balance-${dto.dateFrom ?? 'epoch'}_${dto.dateTo}`;
    if (format === 'xlsx') {
      return {
        buffer: buildTrialBalanceXlsx(dto, company, exportOpts),
        filename: `${baseName}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    return {
      buffer: await buildTrialBalancePdf(dto, company, exportOpts),
      filename: `${baseName}.pdf`,
      contentType: 'application/pdf',
    };
  }

  async exportGeneralLedger(
    actor: AccountingActor,
    format: 'pdf' | 'xlsx',
    q: {
      dateFrom?: string;
      dateTo?: string;
      journalIds?: string;
      accountId?: string;
      rounding?: 'decimals' | 'units' | 'thousands' | 'millions';
      unfoldAll?: boolean;
      hideZero?: boolean;
      unfolded?: string[];
      search?: string;
    },
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const from = day(q.dateFrom, EPOCH);
    const to = day(q.dateTo, today());
    const toExclusive = addDays(to, 1);
    const [tb, company, ctx] = await Promise.all([
      this.trialBalance(actor, q.dateFrom, q.dateTo, { journalIds: q.journalIds }),
      this.companyProfile.documentHeader(actor.tenantId, actor.companyId),
      this.reportContext(actor, to, q.journalIds),
    ]);

    const unfoldedSet = new Set(q.unfolded ?? []);
    if (q.accountId) unfoldedSet.add(q.accountId);
    const term = (q.search ?? '').trim().toLowerCase();

    const visibleRows = tb.rows.filter((r) => {
      if (q.accountId && r.accountId !== q.accountId) return false;
      if (term && !`${r.code} ${r.name}`.toLowerCase().includes(term)) return false;
      const endBal = Number(r.endBalance ?? Number(r.closingDebit) - Number(r.closingCredit));
      const hasMove = Number(r.periodDebit) !== 0 || Number(r.periodCredit) !== 0;
      if (q.hideZero && Math.abs(endBal) < 0.005 && !hasMove) return false;
      return hasMove || Math.abs(endBal) >= 0.005 || unfoldedSet.has(r.accountId);
    });

    const targetIds = visibleRows
      .filter((r) => Boolean(r.accountId) && (Boolean(q.unfoldAll) || unfoldedSet.has(r.accountId)))
      .map((r) => r.accountId);

    const linesByAccount = new Map<string, LedgerLineDto[]>();
    if (targetIds.length > 0) {
      const journalSql = ctx.journalIds.length ? Prisma.sql`AND e."journalId" IN (${Prisma.join(ctx.journalIds)})` : Prisma.empty;
      // shortcut: caps exported journal lines across unfolded accounts at 10,000 rows, stream if multi-year exports exceed 10k rows
      const rawLines = await this.prisma.$queryRaw<Array<Record<string, unknown>>>`
        SELECT * FROM (
          SELECT l."accountId", l.id AS "entryLineId", e.id AS "entryId", e."entryNumber", j.code AS "journalCode", e.date, e.reference, l.label,
            c.name AS "partnerName", l.debit, l.credit, l.sequence AS seq, e."invoiceId", e."paymentId", m.id AS "manualId",
            SUM(l.debit - l.credit) OVER (PARTITION BY l."accountId" ORDER BY e.date, e."entryNumber", l.sequence ROWS UNBOUNDED PRECEDING) AS running
          FROM mod_acc_journal_entry_lines l
          JOIN mod_acc_journal_entries e ON e.id = l."entryId"
          JOIN mod_acc_journals j ON j.id = e."journalId"
          LEFT JOIN mod_contacts c ON c.id = l."partnerId"
          LEFT JOIN mod_acc_manual_entries m ON m."journalEntryId" = e.id
          WHERE l."accountId" IN (${Prisma.join(targetIds)})
            AND l."companyId" = ${actor.companyId}
            AND e.date >= ${utcTimestamp(from)}
            AND e.date < ${utcTimestamp(toExclusive)}
            ${journalSql}
        ) t
        ORDER BY t."accountId", t.date, t."entryNumber", t.seq
        LIMIT 10000`;

      const openingByAccount = new Map(
        visibleRows.map((r) => [r.accountId, D(r.initialBalance ?? Number(r.openingDebit) - Number(r.openingCredit))]),
      );
      for (const r of rawLines) {
        const accId = r.accountId as string;
        const open = openingByAccount.get(accId) ?? ZERO;
        const list = linesByAccount.get(accId) ?? [];
        list.push({
          entryLineId: r.entryLineId as string,
          entryId: r.entryId as string,
          entryNumber: r.entryNumber as string,
          journalCode: r.journalCode as string,
          date: (r.date as Date).toISOString(),
          reference: r.reference as string,
          label: r.label as string,
          partnerName: (r.partnerName as string | null) ?? null,
          debit: D(r.debit).toFixed(2),
          credit: D(r.credit).toFixed(2),
          runningBalance: open.add(D(r.running)).toFixed(2),
          source: r.invoiceId
            ? { kind: 'INVOICE' as const, id: r.invoiceId as string }
            : r.paymentId
              ? { kind: 'PAYMENT' as const, id: r.paymentId as string }
              : r.manualId
                ? { kind: 'MANUAL' as const, id: r.manualId as string }
                : { kind: 'OTHER' as const, id: null },
        });
        linesByAccount.set(accId, list);
      }
    }

    const input: GeneralLedgerExportInput = {
      dateFrom: tb.dateFrom,
      dateTo: tb.dateTo,
      currencySymbol: ctx.currencySymbol,
      unpostedEntriesCount: ctx.unpostedEntriesCount,
      journalLabel: ctx.journalLabel,
      rounding: q.rounding,
      accounts: visibleRows.map((r) => {
        const isUnfolded = Boolean(r.accountId) && (Boolean(q.unfoldAll) || unfoldedSet.has(r.accountId));
        return {
          row: r,
          unfolded: isUnfolded,
          openingBalance: Number(r.initialBalance ?? Number(r.openingDebit) - Number(r.openingCredit)),
          lines: linesByAccount.get(r.accountId) ?? [],
        };
      }),
    };
    const baseName = `general-ledger-${tb.dateFrom ?? 'epoch'}_${tb.dateTo}`;
    if (format === 'xlsx') {
      return {
        buffer: buildGeneralLedgerXlsx(input, company),
        filename: `${baseName}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    return {
      buffer: await buildGeneralLedgerPdf(input, company),
      filename: `${baseName}.pdf`,
      contentType: 'application/pdf',
    };
  }

  async exportPartnerLedger(
    actor: AccountingActor,
    format: 'pdf' | 'xlsx',
    dto: PartnerLedgerDto,
    q: { journalIds?: string } & PartnerLedgerExportOptions,
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const [company, ctx] = await Promise.all([
      this.companyProfile.documentHeader(actor.tenantId, actor.companyId),
      this.reportContext(actor, day(dto.dateTo, today()), q.journalIds),
    ]);
    const exportOpts: PartnerLedgerExportOptions = { ...q, journalLabel: ctx.journalLabel };
    const baseName = `partner-ledger-${dto.dateFrom ?? 'epoch'}_${dto.dateTo}`;
    if (format === 'xlsx') {
      return {
        buffer: buildPartnerLedgerXlsx(dto, company, exportOpts),
        filename: `${baseName}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    return {
      buffer: await buildPartnerLedgerPdf(dto, company, exportOpts),
      filename: `${baseName}.pdf`,
      contentType: 'application/pdf',
    };
  }

  async overview(actor: AccountingActor, billsNeedingReview: number): Promise<AccountingOverviewDto> {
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
    const cashAccounts = new Set(
      (await this.prisma.financialJournal.findMany({ where: { companyId: actor.companyId, type: { in: ['CASH', 'BANK'] } }, select: { defaultAccountId: true } }))
        .map((j) => j.defaultAccountId)
        .filter(Boolean),
    );
    const bal = (r: AccountBalanceRow) => r.periodDebit.sub(r.periodCredit);
    const byRole = (role: string) => all.filter((r) => r.role === role).reduce((acc, r) => acc.add(bal(r)), ZERO);
    return {
      cashAndBank: all.filter((r) => cashAccounts.has(r.id)).reduce((acc, r) => acc.add(bal(r)), ZERO).toFixed(2),
      receivable: byRole('RECEIVABLE').toFixed(2),
      payable: byRole('PAYABLE').neg().toFixed(2),
      monthIncome: month.filter((r) => r.type === 'INCOME').reduce((acc, r) => acc.add(r.periodCredit).sub(r.periodDebit), ZERO).toFixed(2),
      monthExpense: month.filter((r) => r.type === 'EXPENSE').reduce((acc, r) => acc.add(r.periodDebit).sub(r.periodCredit), ZERO).toFixed(2),
      draftEntries: drafts,
      unreconciledStatementLines: unreconciled,
      billsNeedingReview,
      lockedPeriods: locked,
      ledgerBalanced: D(totals._sum.debit).equals(D(totals._sum.credit)),
    };
  }
}
