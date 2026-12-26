import { Injectable } from '@nestjs/common';
import { FinancialAccountType, InvoiceDocumentType, Prisma } from '@prisma/client';
import type {
  AgedPartnerBalanceDto,
  ExecutiveSummaryDto,
  ExecutiveSummaryRowDto,
  InvoiceAnalysisDocKind,
  InvoiceAnalysisDto,
  InvoiceAnalysisGroup,
  InvoiceAnalysisRowDto,
  InvoiceAnalysisStatusFilter,
  TaxReportAccountBreakdownDto,
  TaxReportDto,
  TaxReportRowDto,
  TaxReportSectionDto,
} from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CompanyProfileService } from '../../core/companies/company-profile.service';
import { lineUntaxed } from '../../core/taxes/tax-amounts';
import { jakartaDay } from '../../common/date-range';
import { ZERO } from '../invoicing/invoicing.constants';
import { AccountingActor, addDays } from './accounts.service';
import { DEFAULT_GROUP } from './accounting.constants';
import { ReportsService } from './reports.service';
import { CashFlowService } from './cash-flow.service';
import {
  buildAgedBalancesPdf,
  buildAgedBalancesXlsx,
  buildExecutiveSummaryPdf,
  buildExecutiveSummaryXlsx,
  buildInvoiceAnalysisPdf,
  buildInvoiceAnalysisXlsx,
  buildTaxReportPdf,
  buildTaxReportXlsx,
  type AgedBalancesExportOptions,
  type ExecutiveSummaryExportOptions,
  type InvoiceAnalysisExportOptions,
  type TaxReportExportOptions,
} from './balance-sheet-export';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const isCreditNote = (t: InvoiceDocumentType) => t === 'CUSTOMER_CREDIT_NOTE' || t === 'VENDOR_CREDIT_NOTE';
const isSale = (t: InvoiceDocumentType) => t === 'CUSTOMER_INVOICE' || t === 'CUSTOMER_CREDIT_NOTE';

const TAX_SELECT = {
  id: true,
  documentType: true,
  cashBasis: true,
  lines: {
    select: {
      taxCodeId: true,
      taxRate: true,
      taxBase: true,
      taxAmount: true,
      totalAmount: true,
      taxPriceIncluded: true,
      deductiblePercent: true,
      withholdingTaxType: true,
      withholdingTaxNameSnapshot: true,
      withholdingTaxRate: true,
      withholdingTaxAmount: true,
      account: { select: { id: true, code: true, name: true } },
      taxCode: { select: { name: true, rate: true, exigibility: true } },
    },
  },
} satisfies Prisma.InvoiceSelect;
type TaxInvoice = Prisma.InvoiceGetPayload<{ select: typeof TAX_SELECT }>;
type CashBasisPart = { from: string; credit: string };

interface TaxAccAgg {
  accountId: string | null;
  code: string;
  name: string;
  base: Prisma.Decimal;
  tax: Prisma.Decimal;
}
interface TaxRowAgg {
  label: string;
  rate: string | null;
  docIds: Set<string>;
  base: Prisma.Decimal;
  tax: Prisma.Decimal;
  accounts: Map<string, TaxAccAgg>;
}

/** The reports of Invoicing > Reporting that the ledger statements do not cover */
@Injectable()
export class ManagementReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly cashFlow: CashFlowService,
    private readonly companyProfile: CompanyProfileService,
  ) {}

  /** The period asked for; by default this month so far */
  private period(dateFrom?: string, dateTo?: string) {
    const now = jakartaDay();
    const to = dateTo ? new Date(dateTo.slice(0, 10)) : now;
    const from = dateFrom ? new Date(dateFrom.slice(0, 10)) : new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
    return { from, to, before: addDays(to, 1) };
  }

  private async meta(actor: AccountingActor, before: Date) {
    const [company, draftManual, draftInvoices] = await Promise.all([
      this.prisma.company.findFirst({ where: { id: actor.companyId, tenantId: actor.tenantId }, select: { currency: true } }),
      this.prisma.manualEntry.count({ where: { companyId: actor.companyId, status: 'DRAFT', date: { lt: before } } }),
      this.prisma.invoice.count({ where: { companyId: actor.companyId, status: 'DRAFT', invoiceDate: { lt: before } } }),
    ]);
    const currencyCode = company?.currency ?? 'IDR';
    const currRow = await this.prisma.currency.findFirst({ where: { tenantId: actor.tenantId, code: currencyCode }, select: { symbol: true } });
    const currencySymbol =
      currRow?.symbol ??
      new Intl.NumberFormat('en', { style: 'currency', currency: currencyCode, currencyDisplay: 'narrowSymbol' })
        .formatToParts(1)
        .find((p) => p.type === 'currency')?.value ??
      currencyCode;
    return { currencySymbol, unpostedEntriesCount: draftManual + draftInvoices };
  }

  private async computePeriodTaxes(actor: AccountingActor, from: Date, before: Date) {
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId, status: 'POSTED' as const };
    const sums = new Map<TaxReportSectionDto['key'], Map<string, TaxRowAgg>>();

    const add = (
      section: TaxReportSectionDto['key'],
      key: string,
      label: string,
      rate: string | null,
      docId: string,
      acc: { id: string; code: string; name: string } | null,
      base: Prisma.Decimal,
      tax: Prisma.Decimal,
    ) => {
      const rows = sums.get(section) ?? sums.set(section, new Map()).get(section)!;
      const row = rows.get(key) ?? { label, rate, docIds: new Set<string>(), base: ZERO, tax: ZERO, accounts: new Map<string, TaxAccAgg>() };
      row.docIds.add(docId);
      row.base = row.base.add(base);
      row.tax = row.tax.add(tax);
      if (rate && !row.rate) row.rate = rate;
      const accKey = acc?.id ?? 'default';
      const fallbackAcc = section === 'SALES' || section === 'WITHHOLDING_SALES'
        ? { code: '4100', name: 'Operating Revenue' }
        : { code: '5100', name: 'Purchases & Expenses' };
      const curAcc = row.accounts.get(accKey) ?? {
        accountId: acc?.id ?? null,
        code: acc?.code ?? fallbackAcc.code,
        name: acc?.name ?? fallbackAcc.name,
        base: ZERO,
        tax: ZERO,
      };
      curAcc.base = curAcc.base.add(base);
      curAcc.tax = curAcc.tax.add(tax);
      row.accounts.set(accKey, curAcc);
      rows.set(key, row);
    };

    const waits = (inv: TaxInvoice, line: TaxInvoice['lines'][number]) => Boolean(inv.cashBasis) && line.taxCode?.exigibility === 'ON_PAYMENT';
    const addVat = (inv: TaxInvoice, line: TaxInvoice['lines'][number], share: Prisma.Decimal.Value) => {
      // The private share of a bill line cannot be credited
      const factor = new Prisma.Decimal(share).mul(line.deductiblePercent).div(100).mul(isCreditNote(inv.documentType) ? -1 : 1);
      const rateVal = line.taxCode?.rate ?? line.taxRate;
      add(
        isSale(inv.documentType) ? 'SALES' : 'PURCHASES',
        line.taxCodeId!,
        line.taxCode?.name ?? 'Tax',
        rateVal ? rateVal.toFixed(2) : null,
        inv.id,
        line.account,
        line.taxBase.mul(factor),
        line.taxAmount.mul(factor),
      );
    };

    const invoices = await this.prisma.invoice.findMany({ where: { ...scope, invoiceDate: { gte: from, lt: before } }, select: TAX_SELECT });
    for (const inv of invoices) {
      const sign = isCreditNote(inv.documentType) ? -1 : 1;
      for (const line of inv.lines) {
        if (line.taxCodeId && !waits(inv, line)) addVat(inv, line, 1);
        if (line.withholdingTaxType && !line.withholdingTaxAmount.isZero()) {
          const label = line.withholdingTaxNameSnapshot ?? line.withholdingTaxType;
          add(
            isSale(inv.documentType) ? 'WITHHOLDING_SALES' : 'WITHHOLDING_PURCHASES',
            label,
            label,
            line.withholdingTaxRate ? line.withholdingTaxRate.toFixed(2) : null,
            inv.id,
            line.account,
            lineUntaxed(line).mul(sign),
            line.withholdingTaxAmount.mul(sign),
          );
        }
      }
    }

    const moves = await this.prisma.journalEntry.findMany({
      where: { companyId: actor.companyId, sourceKey: { startsWith: 'cashbasis:' }, date: { gte: from, lt: before } },
      select: { invoiceId: true, lines: { select: { accountId: true, debit: true, credit: true } } },
    });
    if (moves.length) {
      const paid = await this.prisma.invoice.findMany({ where: { ...scope, id: { in: moves.map((m) => m.invoiceId!) } }, select: TAX_SELECT });
      for (const inv of paid) {
        const parts = (inv.cashBasis ?? []) as unknown as CashBasisPart[];
        const waiting = parts.reduce((acc, p) => acc.add(p.credit), ZERO);
        if (waiting.isZero()) continue;
        const from_ = new Set(parts.map((p) => p.from));
        const moved = moves
          .filter((m) => m.invoiceId === inv.id)
          .flatMap((m) => m.lines)
          .filter((l) => from_.has(l.accountId))
          .reduce((acc, l) => acc.add(l.debit).sub(l.credit), ZERO);
        if (moved.isZero()) continue;
        for (const line of inv.lines) if (line.taxCodeId && waits(inv, line)) addVat(inv, line, moved.div(waiting));
      }
    }

    return sums;
  }

  /**
   * Tax base and tax per tax, from posted documents. A tax due on payment is reported in the period it was paid, by the
   * share of it that moved off its transition account. POS sales and manual entries have no document and are not in it.
   * shortcut: whether a line waits for payment follows the tax's current setting, store it on the line if that changes
   */
  async taxReport(
    actor: AccountingActor,
    dateFrom?: string,
    dateTo?: string,
    opts: { compareFrom?: string; compareTo?: string } = {},
  ): Promise<TaxReportDto> {
    const { from, to, before } = this.period(dateFrom, dateTo);
    const hasComp = Boolean(opts.compareFrom && opts.compareTo);
    const cmpPeriod = hasComp ? this.period(opts.compareFrom, opts.compareTo) : null;

    const [curSums, cmpSums, meta] = await Promise.all([
      this.computePeriodTaxes(actor, from, before),
      cmpPeriod ? this.computePeriodTaxes(actor, cmpPeriod.from, cmpPeriod.before) : Promise.resolve(null),
      this.meta(actor, before),
    ]);

    const LABELS: Record<TaxReportSectionDto['key'], string> = {
      SALES: 'Sales (output tax)',
      PURCHASES: 'Purchases (input tax)',
      WITHHOLDING_SALES: 'Withheld by customers (PPh)',
      WITHHOLDING_PURCHASES: 'Withheld from vendors (PPh)',
    };

    const sections = (Object.keys(LABELS) as TaxReportSectionDto['key'][]).map((secKey) => {
      const curMap = curSums.get(secKey) ?? new Map<string, TaxRowAgg>();
      const cmpMap = cmpSums?.get(secKey) ?? new Map<string, TaxRowAgg>();
      const allKeys = Array.from(new Set([...curMap.keys(), ...cmpMap.keys()]));
      const merged = allKeys
        .map((k) => {
          const cur = curMap.get(k);
          const cmp = cmpMap.get(k);
          const label = cur?.label ?? cmp?.label ?? k;
          const accKeys = Array.from(new Set([...(cur?.accounts.keys() ?? []), ...(cmp?.accounts.keys() ?? [])]));
          const accounts: TaxReportAccountBreakdownDto[] = accKeys
            .map((ak) => {
              const ca = cur?.accounts.get(ak);
              const pa = cmp?.accounts.get(ak);
              return {
                accountId: ca?.accountId ?? pa?.accountId ?? null,
                code: ca?.code ?? pa?.code ?? '',
                name: ca?.name ?? pa?.name ?? '',
                base: (ca?.base ?? ZERO).toFixed(2),
                tax: (ca?.tax ?? ZERO).toFixed(2),
                compareBase: hasComp ? (pa?.base ?? ZERO).toFixed(2) : null,
                compareTax: hasComp ? (pa?.tax ?? ZERO).toFixed(2) : null,
              };
            })
            .sort((a, b) => a.code.localeCompare(b.code));

          return {
            key: k,
            label,
            rate: cur?.rate ?? cmp?.rate ?? null,
            documentCount: cur?.docIds.size ?? 0,
            base: (cur?.base ?? ZERO).toFixed(2),
            tax: (cur?.tax ?? ZERO).toFixed(2),
            compareBase: hasComp ? (cmp?.base ?? ZERO).toFixed(2) : null,
            compareTax: hasComp ? (cmp?.tax ?? ZERO).toFixed(2) : null,
            accounts,
          } satisfies TaxReportRowDto;
        })
        .sort((a, b) => a.label.localeCompare(b.label));

      const sumCol = (pick: 'base' | 'tax' | 'compareBase' | 'compareTax') =>
        merged.reduce((acc, r) => acc.add(r[pick] ?? '0'), ZERO).toFixed(2);

      return {
        key: secKey,
        label: LABELS[secKey],
        rows: merged,
        totalBase: sumCol('base'),
        totalTax: sumCol('tax'),
        compareTotalBase: hasComp ? sumCol('compareBase') : null,
        compareTotalTax: hasComp ? sumCol('compareTax') : null,
      } satisfies TaxReportSectionDto;
    });

    const netVat = new Prisma.Decimal(sections[0]!.totalTax).sub(sections[1]!.totalTax).toFixed(2);
    const compareNetVat = hasComp
      ? new Prisma.Decimal(sections[0]!.compareTotalTax ?? '0').sub(sections[1]!.compareTotalTax ?? '0').toFixed(2)
      : null;
    const netWithholding = new Prisma.Decimal(sections[3]!.totalTax).sub(sections[2]!.totalTax).toFixed(2);
    const compareNetWithholding = hasComp
      ? new Prisma.Decimal(sections[3]!.compareTotalTax ?? '0').sub(sections[2]!.compareTotalTax ?? '0').toFixed(2)
      : null;

    return {
      dateFrom: iso(from),
      dateTo: iso(to),
      compareFrom: cmpPeriod ? iso(cmpPeriod.from) : null,
      compareTo: cmpPeriod ? iso(cmpPeriod.to) : null,
      currencySymbol: meta.currencySymbol,
      unpostedEntriesCount: meta.unpostedEntriesCount,
      sections,
      netVat,
      compareNetVat,
      netWithholding,
      compareNetWithholding,
    };
  }

  /**
   * Invoice lines by month and by partner, product, category, salesperson, status or journal (Odoo account.invoice.report).
   * shortcut: sums in memory over the period's lines, move to SQL GROUP BY when a period holds more than ~100k lines
   */
  async invoiceAnalysis(
    actor: AccountingActor,
    q: {
      dateFrom?: string;
      dateTo?: string;
      side?: 'CUSTOMER' | 'VENDOR';
      groupBy?: InvoiceAnalysisGroup;
      statusFilter?: InvoiceAnalysisStatusFilter;
      docKind?: InvoiceAnalysisDocKind;
      search?: string;
    },
  ): Promise<InvoiceAnalysisDto> {
    const { from, to, before } = this.period(q.dateFrom, q.dateTo);
    const side = q.side ?? 'CUSTOMER';
    const groupBy = q.groupBy ?? 'CATEGORY';
    const statusFilter: InvoiceAnalysisStatusFilter = q.statusFilter ?? 'POSTED';
    const docKind: InvoiceAnalysisDocKind = q.docKind ?? 'ALL';
    const searchTerm = (q.search ?? '').trim().toLowerCase();

    const [invType, cnType] =
      side === 'CUSTOMER'
        ? (['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE'] as const)
        : (['VENDOR_BILL', 'VENDOR_CREDIT_NOTE'] as const);
    const docTypes = docKind === 'INVOICE' ? [invType] : docKind === 'CREDIT_NOTE' ? [cnType] : [invType, cnType];
    const statuses = statusFilter === 'ALL' ? (['POSTED', 'DRAFT'] as const) : ([statusFilter] as const);

    const [lines, meta] = await Promise.all([
      this.prisma.invoiceLine.findMany({
        where: {
          companyId: actor.companyId,
          invoice: {
            tenantId: actor.tenantId,
            status: { in: [...statuses] },
            documentType: { in: docTypes },
            invoiceDate: { gte: from, lt: before },
          },
        },
        select: {
          quantity: true,
          totalAmount: true,
          taxAmount: true,
          taxPriceIncluded: true,
          productId: true,
          productNameSnapshot: true,
          product: {
            select: {
              averageCost: true,
              purchasePrice: true,
              category: { select: { id: true, name: true } },
            },
          },
          invoice: {
            select: {
              id: true,
              documentNumber: true,
              status: true,
              documentType: true,
              invoiceDate: true,
              partnerId: true,
              partnerNameSnapshot: true,
              createdBy: { select: { id: true, fullName: true } },
              salesOrder: { select: { salesperson: { select: { id: true, fullName: true } } } },
              entries: {
                where: { reversalOfId: null },
                take: 1,
                select: { journal: { select: { id: true, code: true, name: true } } },
              },
            },
          },
        },
      }),
      this.meta(actor, before),
    ]);

    const groupOf = (l: (typeof lines)[number]): [string, string] => {
      if (groupBy === 'PARTNER') return [l.invoice.partnerId, l.invoice.partnerNameSnapshot];
      if (groupBy === 'PRODUCT') return [l.productId ?? l.productNameSnapshot, l.productNameSnapshot];
      if (groupBy === 'CATEGORY') return [l.product?.category?.id ?? '-', l.product?.category?.name ?? 'No category'];
      if (groupBy === 'STATUS') return [l.invoice.status, l.invoice.status === 'POSTED' ? 'Invoiced (Posted)' : 'To Invoice (Draft)'];
      if (groupBy === 'JOURNAL') {
        const j = l.invoice.entries[0]?.journal;
        return j ? [j.id, `${j.code} ${j.name}`] : ['draft', 'Unposted Draft'];
      }
      const person = l.invoice.salesOrder?.salesperson ?? l.invoice.createdBy;
      return [person?.id ?? '-', person?.fullName ?? 'No salesperson'];
    };

    const rows = new Map<string, InvoiceAnalysisRowDto & { _docs: Set<string> }>();
    for (const l of lines) {
      const [key, label] = groupOf(l);
      if (
        searchTerm &&
        !`${label} ${l.invoice.partnerNameSnapshot} ${l.productNameSnapshot} ${l.invoice.documentNumber ?? ''}`
          .toLowerCase()
          .includes(searchTerm)
      ) {
        continue;
      }
      const month = l.invoice.invoiceDate.toISOString().slice(0, 7);
      const sign = isCreditNote(l.invoice.documentType) ? -1 : 1;
      const untaxed = lineUntaxed(l).mul(sign).toNumber();
      const qty = l.quantity.mul(sign).toNumber();
      const unitCost = Number(l.product?.averageCost ?? 0) || Number(l.product?.purchasePrice ?? 0);
      const lineMargin = isSale(l.invoice.documentType) ? untaxed - unitCost * qty : 0;
      const invSign = l.invoice.documentType === 'CUSTOMER_INVOICE' || l.invoice.documentType === 'VENDOR_CREDIT_NOTE' ? -1 : 1;
      const invVal = l.quantity.toNumber() * unitCost * invSign;

      const cellKey = `${key}|${month}`;
      const row =
        rows.get(cellKey) ??
        rows
          .set(cellKey, {
            key,
            label,
            month,
            untaxed: 0,
            total: 0,
            quantity: 0,
            margin: 0,
            inventoryValue: 0,
            averagePrice: 0,
            count: 0,
            _docs: new Set<string>(),
          })
          .get(cellKey)!;
      row.untaxed += untaxed;
      row.total += untaxed + l.taxAmount.mul(sign).toNumber();
      row.quantity += qty;
      row.margin = (row.margin ?? 0) + lineMargin;
      row.inventoryValue = (row.inventoryValue ?? 0) + invVal;
      row._docs.add(l.invoice.id);
    }

    const finalRows: InvoiceAnalysisRowDto[] = [...rows.values()].map(({ _docs, ...r }) => ({
      ...r,
      margin: Math.round((r.margin ?? 0) * 100) / 100,
      inventoryValue: Math.round((r.inventoryValue ?? 0) * 100) / 100,
      averagePrice: Math.abs(r.quantity) > 1e-6 ? Math.round((r.untaxed / r.quantity) * 100) / 100 : 0,
      count: _docs.size,
    }));

    return {
      dateFrom: iso(from),
      dateTo: iso(to),
      side,
      groupBy,
      statusFilter,
      docKind,
      currencySymbol: meta.currencySymbol,
      rows: finalRows,
    };
  }

  /** Odoo 19 Executive Summary: Cash, Profitability, Balance Sheet, Performance and Position */
  async executiveSummary(
    actor: AccountingActor,
    dateFrom?: string,
    dateTo?: string,
    opts: { compareFrom?: string; compareTo?: string } = {},
  ): Promise<ExecutiveSummaryDto> {
    const { from, to, before } = this.period(dateFrom, dateTo);
    const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / 864e5) + 1);
    const compareTo = opts.compareTo ? new Date(opts.compareTo.slice(0, 10)) : addDays(from, -1);
    const compareFrom = opts.compareFrom ? new Date(opts.compareFrom.slice(0, 10)) : addDays(compareTo, -(days - 1));
    const cmpDays = Math.max(1, Math.round((compareTo.getTime() - compareFrom.getTime()) / 864e5) + 1);

    const [now, then, meta] = await Promise.all([
      this.figures(actor, from, to, days),
      this.figures(actor, compareFrom, compareTo, cmpDays),
      this.meta(actor, before),
    ]);

    type Key = keyof typeof now;
    const row = (
      key: Key,
      label: string,
      unit: ExecutiveSummaryRowDto['unit'] = 'money',
      extra: Pick<ExecutiveSummaryRowDto, 'formulaHint' | 'greenOnPositive' | 'drillTarget'> = {},
    ): ExecutiveSummaryRowDto => {
      const text = (v: Prisma.Decimal | null) => (v ? v.toFixed(2) : null);
      return { key, label, unit, value: text(now[key]), previous: text(then[key]), ...extra };
    };
    return {
      dateFrom: iso(from),
      dateTo: iso(to),
      compareFrom: iso(compareFrom),
      compareTo: iso(compareTo),
      currencySymbol: meta.currencySymbol,
      unpostedEntriesCount: meta.unpostedEntriesCount,
      sections: [
        {
          label: 'Cash',
          rows: [
            row('cashIn', 'Cash received', 'money', { drillTarget: 'cash-flow' }),
            row('cashOut', 'Cash spent', 'money', { drillTarget: 'cash-flow' }),
            row('cashSurplus', 'Cash surplus', 'money', { formulaHint: 'Cash received + Cash spent', drillTarget: 'cash-flow' }),
            row('cashClosing', 'Closing bank balance', 'money', { drillTarget: 'balance-sheet' }),
          ],
        },
        {
          label: 'Profitability',
          rows: [
            row('revenue', 'Revenue', 'money', { drillTarget: 'profit-loss' }),
            row('cost', 'Cost of Revenue', 'money', { greenOnPositive: false, drillTarget: 'profit-loss' }),
            row('gross', 'Gross profit', 'money', { formulaHint: 'Revenue − Cost of Revenue', drillTarget: 'profit-loss' }),
            row('expenses', 'Expenses', 'money', { greenOnPositive: false, drillTarget: 'profit-loss' }),
            row('net', 'Net Profit', 'money', { drillTarget: 'profit-loss' }),
          ],
        },
        {
          label: 'Balance Sheet',
          rows: [
            row('receivables', 'Receivables', 'money', { drillTarget: 'aged-receivable' }),
            row('payables', 'Payables', 'money', { drillTarget: 'aged-payable' }),
            row('netAssets', 'Net assets', 'money', { formulaHint: 'Total Assets − Total Liabilities', drillTarget: 'balance-sheet' }),
          ],
        },
        {
          label: 'Performance',
          rows: [
            row('grossMargin', 'Gross profit margin (gross profit / operating income)', 'percent', {
              formulaHint: 'Gross profit / Revenue',
              drillTarget: 'profit-loss',
            }),
            row('netMargin', 'Net profit margin (net profit / revenue)', 'percent', {
              formulaHint: 'Net Profit / Revenue',
              drillTarget: 'profit-loss',
            }),
            row('returnOnInvestment', 'Return on investments (net profit / assets)', 'percent', {
              formulaHint: 'Net Profit / Total Assets',
              drillTarget: 'balance-sheet',
            }),
          ],
        },
        {
          label: 'Position',
          rows: [
            row('debtorDays', 'Average debtors days', 'days', {
              greenOnPositive: false,
              formulaHint: 'Receivables / Revenue × Days',
              drillTarget: 'aged-receivable',
            }),
            row('creditorDays', 'Average creditors days', 'days', {
              greenOnPositive: false,
              formulaHint: 'Payables / Total Costs × Days',
              drillTarget: 'aged-payable',
            }),
            row('cashForecast', 'Short term cash forecast', 'money', {
              formulaHint: 'Receivables + Payables',
              drillTarget: 'cash-flow',
            }),
            row('currentRatio', 'Current assets to liabilities', 'ratio', {
              formulaHint: 'Current Assets / Current Liabilities',
              drillTarget: 'balance-sheet',
            }),
          ],
        },
      ],
    };
  }

  private async figures(actor: AccountingActor, from: Date, to: Date, days: number) {
    const [balances, cash] = await Promise.all([
      this.reports.balances(actor.companyId, from, to),
      this.cashFlow.report(actor, { dateFrom: iso(from), dateTo: iso(to) }),
    ]);
    type Row = (typeof balances)[number];
    const sum = (rows: Row[], of: (r: Row) => Prisma.Decimal) => rows.reduce((acc, r) => acc.add(of(r)), ZERO);
    const group = (r: Row) => r.reportGroup ?? DEFAULT_GROUP[r.type];
    const moved = (r: Row) => r.periodDebit.sub(r.periodCredit);
    const closing = (r: Row) => r.opening.add(moved(r));
    const of = (type: FinancialAccountType) => balances.filter((r) => r.type === type);
    const ratio = (a: Prisma.Decimal, b: Prisma.Decimal, times = 1) => (b.isZero() ? null : a.div(b).mul(times));

    const income = sum(of('INCOME'), moved).neg();
    const revenue = sum(of('INCOME').filter((r) => group(r) === 'OPERATING_REVENUE'), moved).neg();
    const cost = sum(of('EXPENSE').filter((r) => group(r) === 'COST_OF_SALES'), moved);
    const allCosts = sum(of('EXPENSE'), moved);
    const expenses = allCosts.sub(cost);
    const net = income.sub(allCosts);
    const receivables = sum(balances.filter((r) => r.role === 'RECEIVABLE'), closing);
    const payablesSigned = sum(balances.filter((r) => r.role === 'PAYABLE'), closing); // negative when owed to vendors (Odoo CRE.balance)
    const payablesAbs = payablesSigned.neg();
    const totalAssets = sum(of('ASSET'), closing);
    const netAssets = totalAssets.add(sum(of('LIABILITY'), closing));
    const current = (type: FinancialAccountType, name: string) => sum(of(type).filter((r) => group(r) === name), closing);
    const sumMonths = (pick: 'inflow' | 'outflow') => cash.months.reduce((acc, m) => acc.add(m[pick]), ZERO).abs();

    return {
      cashIn: sumMonths('inflow'),
      cashOut: sumMonths('outflow').neg(),
      cashSurplus: new Prisma.Decimal(cash.netIncrease),
      cashClosing: new Prisma.Decimal(cash.closingBalance),
      revenue,
      cost,
      gross: revenue.sub(cost),
      expenses,
      net,
      receivables,
      payables: payablesSigned,
      netAssets,
      grossMargin: ratio(revenue.sub(cost), revenue, 100),
      netMargin: ratio(net, revenue.isZero() ? income : revenue, 100),
      returnOnInvestment: ratio(net, totalAssets.isZero() ? netAssets : totalAssets, 100),
      debtorDays: ratio(receivables, revenue, days),
      creditorDays: ratio(payablesAbs, allCosts, days),
      cashForecast: receivables.add(payablesSigned),
      currentRatio: ratio(current('ASSET', 'CURRENT_ASSET'), current('LIABILITY', 'CURRENT_LIABILITY').neg()),
    };
  }

  async exportAgedBalances(
    actor: AccountingActor,
    format: 'pdf' | 'xlsx',
    dto: AgedPartnerBalanceDto,
    opts: AgedBalancesExportOptions = {},
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const company = await this.companyProfile.documentHeader(actor.tenantId, actor.companyId);
    const slug = dto.side === 'CUSTOMER' ? 'aged-receivable' : 'aged-payable';
    const baseName = `${slug}-${dto.asOf}`;
    if (format === 'xlsx') {
      return {
        buffer: buildAgedBalancesXlsx(dto, company, opts),
        filename: `${baseName}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    return {
      buffer: await buildAgedBalancesPdf(dto, company, opts),
      filename: `${baseName}.pdf`,
      contentType: 'application/pdf',
    };
  }

  async exportTaxReport(
    actor: AccountingActor,
    format: 'pdf' | 'xlsx',
    q: { dateFrom?: string; dateTo?: string; compareFrom?: string; compareTo?: string } & TaxReportExportOptions,
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const [dto, company] = await Promise.all([
      this.taxReport(actor, q.dateFrom, q.dateTo, { compareFrom: q.compareFrom, compareTo: q.compareTo }),
      this.companyProfile.documentHeader(actor.tenantId, actor.companyId),
    ]);
    const baseName = `tax-report-${dto.dateFrom}_${dto.dateTo}`;
    if (format === 'xlsx') {
      return {
        buffer: buildTaxReportXlsx(dto, company, q),
        filename: `${baseName}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    return {
      buffer: await buildTaxReportPdf(dto, company, q),
      filename: `${baseName}.pdf`,
      contentType: 'application/pdf',
    };
  }

  async exportInvoiceAnalysis(
    actor: AccountingActor,
    format: 'pdf' | 'xlsx',
    q: {
      dateFrom?: string;
      dateTo?: string;
      side?: 'CUSTOMER' | 'VENDOR';
      groupBy?: InvoiceAnalysisGroup;
      statusFilter?: InvoiceAnalysisStatusFilter;
      docKind?: InvoiceAnalysisDocKind;
      search?: string;
    } & InvoiceAnalysisExportOptions,
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const [dto, company] = await Promise.all([
      this.invoiceAnalysis(actor, q),
      this.companyProfile.documentHeader(actor.tenantId, actor.companyId),
    ]);
    const slug = dto.side === 'VENDOR' ? 'bills-analysis' : 'invoices-analysis';
    const baseName = `${slug}-${dto.dateFrom}_${dto.dateTo}`;
    if (format === 'xlsx') {
      return {
        buffer: buildInvoiceAnalysisXlsx(dto, company, q),
        filename: `${baseName}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    return {
      buffer: await buildInvoiceAnalysisPdf(dto, company, q),
      filename: `${baseName}.pdf`,
      contentType: 'application/pdf',
    };
  }

  async exportExecutiveSummary(
    actor: AccountingActor,
    format: 'pdf' | 'xlsx',
    q: { dateFrom?: string; dateTo?: string; compareFrom?: string; compareTo?: string } & ExecutiveSummaryExportOptions,
  ): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
    const [dto, company] = await Promise.all([
      this.executiveSummary(actor, q.dateFrom, q.dateTo, { compareFrom: q.compareFrom, compareTo: q.compareTo }),
      this.companyProfile.documentHeader(actor.tenantId, actor.companyId),
    ]);
    const baseName = `executive-summary-${dto.dateFrom}_${dto.dateTo}`;
    if (format === 'xlsx') {
      return {
        buffer: buildExecutiveSummaryXlsx(dto, company, q),
        filename: `${baseName}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    return {
      buffer: await buildExecutiveSummaryPdf(dto, company, q),
      filename: `${baseName}.pdf`,
      contentType: 'application/pdf',
    };
  }
}
