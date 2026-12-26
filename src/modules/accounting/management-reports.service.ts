import { Injectable } from '@nestjs/common';
import { FinancialAccountType, InvoiceDocumentType, Prisma } from '@prisma/client';
import type {
  ExecutiveSummaryDto,
  ExecutiveSummaryRowDto,
  InvoiceAnalysisDto,
  InvoiceAnalysisGroup,
  InvoiceAnalysisRowDto,
  TaxReportDto,
  TaxReportRowDto,
  TaxReportSectionDto,
} from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { lineUntaxed } from '../../core/taxes/tax-amounts';
import { jakartaDay } from '../../common/date-range';
import { ZERO } from '../invoicing/invoicing.constants';
import { AccountingActor, addDays } from './accounts.service';
import { DEFAULT_GROUP } from './accounting.constants';
import { ReportsService } from './reports.service';
import { CashFlowService } from './cash-flow.service';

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
      taxBase: true,
      taxAmount: true,
      totalAmount: true,
      taxPriceIncluded: true,
      withholdingTaxType: true,
      withholdingTaxNameSnapshot: true,
      withholdingTaxAmount: true,
      taxCode: { select: { name: true, exigibility: true } },
    },
  },
} satisfies Prisma.InvoiceSelect;
type TaxInvoice = Prisma.InvoiceGetPayload<{ select: typeof TAX_SELECT }>;
type CashBasisPart = { from: string; credit: string };

/** The reports of Invoicing > Reporting that the ledger statements do not cover */
@Injectable()
export class ManagementReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly cashFlow: CashFlowService,
  ) {}

  /** The period asked for; by default this month so far */
  private period(dateFrom?: string, dateTo?: string) {
    const now = jakartaDay();
    const to = dateTo ? new Date(dateTo.slice(0, 10)) : now;
    const from = dateFrom ? new Date(dateFrom.slice(0, 10)) : new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
    return { from, to, before: addDays(to, 1) };
  }

  /**
   * Tax base and tax per tax, from posted documents. A tax due on payment is reported in the period it was paid, by the
   * share of it that moved off its transition account. POS sales and manual entries have no document and are not in it.
   * shortcut: whether a line waits for payment follows the tax's current setting, store it on the line if that changes
   */
  async taxReport(actor: AccountingActor, dateFrom?: string, dateTo?: string): Promise<TaxReportDto> {
    const { from, to, before } = this.period(dateFrom, dateTo);
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId, status: 'POSTED' as const };
    const sums = new Map<TaxReportSectionDto['key'], Map<string, { label: string; base: Prisma.Decimal; tax: Prisma.Decimal }>>();
    const add = (section: TaxReportSectionDto['key'], key: string, label: string, base: Prisma.Decimal, tax: Prisma.Decimal) => {
      const rows = sums.get(section) ?? sums.set(section, new Map()).get(section)!;
      const row = rows.get(key) ?? { label, base: ZERO, tax: ZERO };
      rows.set(key, { label, base: row.base.add(base), tax: row.tax.add(tax) });
    };
    const waits = (inv: TaxInvoice, line: TaxInvoice['lines'][number]) => Boolean(inv.cashBasis) && line.taxCode?.exigibility === 'ON_PAYMENT';
    const addVat = (inv: TaxInvoice, line: TaxInvoice['lines'][number], share: Prisma.Decimal.Value) => {
      const factor = new Prisma.Decimal(share).mul(isCreditNote(inv.documentType) ? -1 : 1);
      add(isSale(inv.documentType) ? 'SALES' : 'PURCHASES', line.taxCodeId!, line.taxCode?.name ?? 'Tax', line.taxBase.mul(factor), line.taxAmount.mul(factor));
    };

    const invoices = await this.prisma.invoice.findMany({ where: { ...scope, invoiceDate: { gte: from, lt: before } }, select: TAX_SELECT });
    for (const inv of invoices) {
      const sign = isCreditNote(inv.documentType) ? -1 : 1;
      for (const line of inv.lines) {
        if (line.taxCodeId && !waits(inv, line)) addVat(inv, line, 1);
        if (line.withholdingTaxType && !line.withholdingTaxAmount.isZero()) {
          const label = line.withholdingTaxNameSnapshot ?? line.withholdingTaxType;
          add(isSale(inv.documentType) ? 'WITHHOLDING_SALES' : 'WITHHOLDING_PURCHASES', label, label, lineUntaxed(line).mul(sign), line.withholdingTaxAmount.mul(sign));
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

    const LABELS: Record<TaxReportSectionDto['key'], string> = {
      SALES: 'Sales (output tax)',
      PURCHASES: 'Purchases (input tax)',
      WITHHOLDING_SALES: 'Withheld by customers (PPh)',
      WITHHOLDING_PURCHASES: 'Withheld from vendors (PPh)',
    };
    const sections = (Object.keys(LABELS) as TaxReportSectionDto['key'][]).map((key) => {
      const entries = [...(sums.get(key) ?? [])].sort((a, b) => a[1].label.localeCompare(b[1].label));
      const rows: TaxReportRowDto[] = entries.map(([k, r]) => ({ key: k, label: r.label, base: r.base.toFixed(2), tax: r.tax.toFixed(2) }));
      const total = (pick: 'base' | 'tax') => entries.reduce((acc, [, r]) => acc.add(r[pick].toFixed(2)), ZERO);
      return { key, label: LABELS[key], rows, totalBase: total('base').toFixed(2), totalTax: total('tax').toFixed(2) };
    });
    const netVat = new Prisma.Decimal(sections[0]!.totalTax).sub(sections[1]!.totalTax).toFixed(2);
    return { dateFrom: iso(from), dateTo: iso(to), sections, netVat };
  }

  /**
   * Posted invoice lines by month and by partner, product, category or salesperson (Odoo account.invoice.report).
   * shortcut: sums in memory over the period's lines, move to SQL GROUP BY when a period holds more than ~100k lines
   */
  async invoiceAnalysis(
    actor: AccountingActor,
    q: { dateFrom?: string; dateTo?: string; side?: 'CUSTOMER' | 'VENDOR'; groupBy?: InvoiceAnalysisGroup },
  ): Promise<InvoiceAnalysisDto> {
    const { from, to, before } = this.period(q.dateFrom, q.dateTo);
    const side = q.side ?? 'CUSTOMER';
    const groupBy = q.groupBy ?? 'CATEGORY';
    const lines = await this.prisma.invoiceLine.findMany({
      where: {
        companyId: actor.companyId,
        invoice: {
          tenantId: actor.tenantId,
          status: 'POSTED',
          documentType: { in: side === 'CUSTOMER' ? ['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE'] : ['VENDOR_BILL', 'VENDOR_CREDIT_NOTE'] },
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
        product: { select: { category: { select: { id: true, name: true } } } },
        invoice: {
          select: {
            documentType: true,
            invoiceDate: true,
            partnerId: true,
            partnerNameSnapshot: true,
            createdBy: { select: { id: true, fullName: true } },
            salesOrder: { select: { salesperson: { select: { id: true, fullName: true } } } },
          },
        },
      },
    });

    const groupOf = (l: (typeof lines)[number]): [string, string] => {
      if (groupBy === 'PARTNER') return [l.invoice.partnerId, l.invoice.partnerNameSnapshot];
      if (groupBy === 'PRODUCT') return [l.productId ?? l.productNameSnapshot, l.productNameSnapshot];
      if (groupBy === 'CATEGORY') return [l.product?.category?.id ?? '-', l.product?.category?.name ?? 'No category'];
      const person = l.invoice.salesOrder?.salesperson ?? l.invoice.createdBy;
      return [person?.id ?? '-', person?.fullName ?? 'No salesperson'];
    };
    const rows = new Map<string, InvoiceAnalysisRowDto>();
    for (const l of lines) {
      const [key, label] = groupOf(l);
      const month = l.invoice.invoiceDate.toISOString().slice(0, 7);
      const sign = isCreditNote(l.invoice.documentType) ? -1 : 1;
      const untaxed = lineUntaxed(l).mul(sign).toNumber();
      const row = rows.get(`${key}|${month}`) ?? rows.set(`${key}|${month}`, { key, label, month, untaxed: 0, total: 0, quantity: 0 }).get(`${key}|${month}`)!;
      row.untaxed += untaxed;
      row.total += untaxed + l.taxAmount.mul(sign).toNumber();
      row.quantity += l.quantity.mul(sign).toNumber();
    }
    return { dateFrom: iso(from), dateTo: iso(to), side, groupBy, rows: [...rows.values()] };
  }

  /** Odoo's Executive Summary: the period next to the one of the same length before it */
  async executiveSummary(actor: AccountingActor, dateFrom?: string, dateTo?: string): Promise<ExecutiveSummaryDto> {
    const { from, to } = this.period(dateFrom, dateTo);
    const days = Math.round((to.getTime() - from.getTime()) / 864e5) + 1;
    const compareTo = addDays(from, -1);
    const compareFrom = addDays(compareTo, -(days - 1));
    const [now, then] = await Promise.all([this.figures(actor, from, to, days), this.figures(actor, compareFrom, compareTo, days)]);

    type Key = keyof typeof now;
    const row = (key: Key, label: string, unit: ExecutiveSummaryRowDto['unit'] = 'money'): ExecutiveSummaryRowDto => {
      const text = (v: Prisma.Decimal | null) => (v ? v.toFixed(2) : null);
      return { key, label, unit, value: text(now[key]), previous: text(then[key]) };
    };
    return {
      dateFrom: iso(from),
      dateTo: iso(to),
      compareFrom: iso(compareFrom),
      compareTo: iso(compareTo),
      sections: [
        { label: 'Cash', rows: [row('cashIn', 'Cash received'), row('cashOut', 'Cash spent'), row('cashSurplus', 'Cash surplus'), row('cashClosing', 'Closing bank balance')] },
        { label: 'Profitability', rows: [row('revenue', 'Revenue'), row('cost', 'Cost of revenue'), row('gross', 'Gross profit'), row('expenses', 'Expenses'), row('net', 'Net profit')] },
        { label: 'Balance Sheet', rows: [row('receivables', 'Receivables'), row('payables', 'Payables'), row('netAssets', 'Net assets')] },
        { label: 'Performance', rows: [row('grossMargin', 'Gross profit margin', 'percent'), row('netMargin', 'Net profit margin', 'percent'), row('returnOnInvestment', 'Return on investment (per year)', 'percent')] },
        {
          label: 'Position',
          rows: [row('debtorDays', 'Average debtor days', 'days'), row('creditorDays', 'Average creditor days', 'days'), row('cashForecast', 'Short term cash forecast'), row('currentRatio', 'Current assets to liabilities', 'ratio')],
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
    const payables = sum(balances.filter((r) => r.role === 'PAYABLE'), closing).neg();
    const netAssets = sum(of('ASSET'), closing).add(sum(of('LIABILITY'), closing));
    const current = (type: FinancialAccountType, name: string) => sum(of(type).filter((r) => group(r) === name), closing);
    const sumMonths = (pick: 'inflow' | 'outflow') => cash.months.reduce((acc, m) => acc.add(m[pick]), ZERO).abs();

    return {
      cashIn: sumMonths('inflow'),
      cashOut: sumMonths('outflow'),
      cashSurplus: new Prisma.Decimal(cash.netIncrease),
      cashClosing: new Prisma.Decimal(cash.closingBalance),
      revenue,
      cost,
      gross: revenue.sub(cost),
      expenses,
      net,
      receivables,
      payables,
      netAssets,
      grossMargin: ratio(revenue.sub(cost), revenue, 100),
      netMargin: ratio(net, income, 100),
      returnOnInvestment: ratio(net, netAssets, (365 / days) * 100),
      debtorDays: ratio(receivables, revenue, days),
      creditorDays: ratio(payables, allCosts, days),
      cashForecast: receivables.sub(payables),
      currentRatio: ratio(current('ASSET', 'CURRENT_ASSET'), current('LIABILITY', 'CURRENT_LIABILITY').neg()),
    };
  }
}
