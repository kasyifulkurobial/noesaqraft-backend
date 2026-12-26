import { PAYMENT_JOURNAL_TYPES, journalSettings } from '../../common/journal-settings';
import { incomingMailDomain } from './incoming-mail';
import { jakartaDay } from '../../common/date-range';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  AgedBasedOn,
  AgedPartnerBalanceDto,
  AgedPartnerDocumentDto,
  FinancialAccountDto,
  FinancialJournalDto,
  InvoicingOverviewDto,
  PartnerBalanceRowDto,
  PartnerLedgerDto,
  PartnerLedgerLineDto,
  PartnerLedgerPartnerDto,
} from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { InvoicingRepository } from './invoicing.repository';
import { LedgerService } from './ledger.service';
import { InvoicingActor } from './invoices.service';
import { ZERO } from './invoicing.constants';
import { CreatePaymentJournalDto, UpdateAccountDto } from './dto/invoicing.dto';
import { buildInvoicingDashboardData } from './invoicing-dashboard';

@Injectable()
export class InvoicingReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly repo: InvoicingRepository,
    private readonly ledger: LedgerService,
  ) { }

  async overview(actor: InvoicingActor): Promise<InvoicingOverviewDto> {
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
    const base = { tenantId: actor.tenantId, companyId: actor.companyId };
    const today = jakartaDay();
    const todayStr = today.toISOString().slice(0, 10);
    const thirtyDaysAgo = new Date(today.getTime() - 30 * 86_400_000);

    // Open credit notes that are not yet applied reduce what the partner owes (same netting as the aged balances)
    const due = async (documentType: 'CUSTOMER_INVOICE' | 'VENDOR_BILL', overdue: boolean) => {
      const creditType = documentType === 'CUSTOMER_INVOICE' ? 'CUSTOMER_CREDIT_NOTE' : 'VENDOR_CREDIT_NOTE';
      const open = async (type: 'CUSTOMER_INVOICE' | 'VENDOR_BILL' | 'CUSTOMER_CREDIT_NOTE' | 'VENDOR_CREDIT_NOTE') => {
        const agg = await this.prisma.invoice.aggregate({
          where: { ...base, documentType: type, status: 'POSTED', paymentState: { not: 'PAID' }, ...(overdue ? { dueDate: { lt: today } } : {}) },
          _sum: { totalAmount: true, amountPaid: true },
        });
        return (agg._sum.totalAmount ?? ZERO).sub(agg._sum.amountPaid ?? ZERO);
      };
      const [invoiced, credited] = await Promise.all([open(documentType), open(creditType)]);
      return invoiced.sub(credited).toFixed(2);
    };
    const count = (documentType: 'CUSTOMER_INVOICE' | 'VENDOR_BILL', where: Prisma.InvoiceWhereInput) =>
      this.prisma.invoice.count({ where: { ...base, documentType, ...where } });
    const openCredit = async (partnerType: 'CUSTOMER' | 'VENDOR') =>
      (
        await this.repo.unallocatedPayments(this.prisma, actor.tenantId, actor.companyId, {
          partnerType,
          direction: partnerType === 'CUSTOMER' ? 'INBOUND' : 'OUTBOUND',
        })
      ).reduce((s, r) => s.add(r.unallocated), ZERO);

    const [
      receivableDueRaw,
      receivableOverdue,
      payableDueRaw,
      payableOverdue,
      draftCustomerInvoices,
      draftVendorBills,
      unpaidCustomerInvoices,
      unpaidVendorBills,
      recentPayments,
      receivableCredit,
      payableCredit,
      companyRow,
      accountingMod,
      journalRows,
      dashboardDocs,
      efakturPendingCount,
      unsettledWithholdingCount,
      totalEntryGroups,
      recentEntryGroups,
      latestEntries,
      draftManualGroups,
      accountBalanceGroups,
      recentLiquidityLines,
      statementRows,
      journalPaymentRows,
    ] = await Promise.all([
      due('CUSTOMER_INVOICE', false),
      due('CUSTOMER_INVOICE', true),
      due('VENDOR_BILL', false),
      due('VENDOR_BILL', true),
      count('CUSTOMER_INVOICE', { status: 'DRAFT' }),
      count('VENDOR_BILL', { status: 'DRAFT' }),
      count('CUSTOMER_INVOICE', { status: 'POSTED', paymentState: { not: 'PAID' } }),
      count('VENDOR_BILL', { status: 'POSTED', paymentState: { not: 'PAID' } }),
      this.repo.recentPayments(actor.tenantId, actor.companyId, 8),
      openCredit('CUSTOMER'),
      openCredit('VENDOR'),
      this.prisma.company.findUnique({ where: { id: actor.companyId }, select: { currency: true } }),
      this.prisma.moduleInstallation.findUnique({
        where: { tenantId_moduleId: { tenantId: actor.tenantId, moduleId: 'accounting' } },
        select: { status: true },
      }),
      this.prisma.financialJournal.findMany({
        where: { ...base, isActive: true },
        include: { defaultAccount: { select: { id: true, code: true, name: true } } },
        orderBy: { code: 'asc' },
      }),
      this.prisma.invoice.findMany({
        where: {
          ...base,
          OR: [
            { status: 'DRAFT' },
            { status: 'POSTED', paymentState: { not: 'PAID' } },
            { status: 'POSTED', reviewed: false },
          ],
        },
        select: {
          id: true,
          documentNumber: true,
          documentType: true,
          status: true,
          paymentState: true,
          journalId: true,
          partnerNameSnapshot: true,
          dueDate: true,
          totalAmount: true,
          amountPaid: true,
          reviewed: true,
        },
      }),
      this.prisma.invoice.count({
        where: {
          ...base,
          documentType: 'CUSTOMER_INVOICE',
          status: 'POSTED',
          taxTotal: { gt: 0 },
          taxInvoiceNumber: null,
        },
      }),
      this.prisma.withholdingCertificate.count({ where: { ...base, status: 'POSTED' } }),
      this.prisma.journalEntry.groupBy({ by: ['journalId'], where: base, _count: { _all: true } }),
      this.prisma.journalEntry.groupBy({
        by: ['journalId'],
        where: { ...base, date: { gte: thirtyDaysAgo } },
        _count: { _all: true },
        _sum: { totalDebit: true },
      }),
      this.prisma.journalEntry.findMany({
        where: base,
        orderBy: [{ date: 'desc' }, { postedAt: 'desc' }],
        take: 40,
        select: { journalId: true, entryNumber: true, date: true },
      }),
      this.prisma.manualEntry.groupBy({
        by: ['journalId'],
        where: { ...base, status: 'DRAFT' },
        _count: { _all: true },
      }),
      this.prisma.journalEntryLine.groupBy({
        by: ['accountId'],
        where: base,
        _sum: { debit: true, credit: true },
      }),
      this.prisma.journalEntryLine.findMany({
        where: {
          ...base,
          account: { type: { in: ['ASSET', 'LIABILITY'] } },
          entry: { date: { gte: thirtyDaysAgo } },
        },
        select: { accountId: true, debit: true, credit: true, entry: { select: { date: true } } },
      }),
      this.prisma.bankStatementLine.findMany({
        where: base,
        orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
        select: { journalId: true, transactionDate: true, amount: true, reconciledAmount: true, status: true },
      }),
      this.prisma.payment.findMany({
        where: {
          ...base,
          status: { in: ['DRAFT', 'POSTED'] },
          OR: [{ paymentDate: { gte: thirtyDaysAgo } }, { status: 'DRAFT' }, { sentAt: null }],
        },
        select: { journalId: true, direction: true, status: true, sentAt: true, paymentDate: true, amount: true },
      }),
    ]);

    const receivableDue = new Prisma.Decimal(receivableDueRaw).sub(receivableCredit).toFixed(2);
    const payableDue = new Prisma.Decimal(payableDueRaw).sub(payableCredit).toFixed(2);

    const latestByJournal = new Map<string, { entryNumber: string; date: string }>();
    for (const e of latestEntries) {
      if (!latestByJournal.has(e.journalId)) {
        latestByJournal.set(e.journalId, { entryNumber: e.entryNumber, date: e.date.toISOString().slice(0, 10) });
      }
    }

    const built = buildInvoicingDashboardData({
      todayIso: todayStr,
      aliasDomain: incomingMailDomain(),
      journals: journalRows.map((j) => ({
        id: j.id,
        code: j.code,
        name: j.name,
        type: j.type,
        defaultAccountId: j.defaultAccountId,
        defaultAccountCode: j.defaultAccount?.code ?? null,
        defaultAccountName: j.defaultAccount?.name ?? null,
        bankAccountNumber: j.bankAccountNumber,
        bankFeeds: (j.bankFeeds === 'MANUAL' ? 'MANUAL' : 'UNDEFINED'),
        aliasName: j.aliasName,
      })),
      documents: dashboardDocs.map((d) => ({
        id: d.id,
        documentNumber: d.documentNumber,
        documentType: d.documentType,
        status: d.status,
        paymentState: d.paymentState,
        journalId: d.journalId,
        partnerName: d.partnerNameSnapshot,
        dueDate: d.dueDate ? d.dueDate.toISOString().slice(0, 10) : null,
        totalAmount: Number(d.totalAmount),
        amountPaid: Number(d.amountPaid),
        reviewed: d.reviewed,
      })),
      totalEntriesByJournal: new Map(totalEntryGroups.map((g) => [g.journalId, g._count._all])),
      recentEntriesByJournal: new Map(
        recentEntryGroups.map((g) => [
          g.journalId,
          { count: g._count._all, debitVolume: Number(g._sum.totalDebit ?? ZERO) },
        ]),
      ),
      latestEntryByJournal: latestByJournal,
      draftManualByJournal: new Map(draftManualGroups.map((g) => [g.journalId, g._count._all])),
      accountBalanceById: new Map(
        accountBalanceGroups.map((g) => [g.accountId, Number((g._sum.debit ?? ZERO).sub(g._sum.credit ?? ZERO))]),
      ),
      accountDailyDeltas: recentLiquidityLines.map((l) => ({
        accountId: l.accountId,
        date: l.entry.date.toISOString().slice(0, 10),
        netDelta: Number(l.debit.sub(l.credit)),
      })),
      statementLines: statementRows.map((s) => ({
        journalId: s.journalId,
        transactionDate: s.transactionDate.toISOString().slice(0, 10),
        amount: Number(s.amount),
        reconciledAmount: Number(s.reconciledAmount),
        status: s.status,
      })),
      recentPayments: journalPaymentRows.map((p) => ({
        journalId: p.journalId,
        direction: p.direction,
        status: p.status,
        sentAt: p.sentAt ? p.sentAt.toISOString() : null,
        paymentDate: p.paymentDate.toISOString().slice(0, 10),
        amount: Number(p.amount),
      })),
    });

    const currencyCode = companyRow?.currency || 'IDR';
    const currencySymbol = currencyCode === 'USD' ? '$' : currencyCode === 'EUR' ? '€' : 'Rp';
    const netCashForecast30d = new Prisma.Decimal(built.liquidityTotal)
      .add(new Prisma.Decimal(receivableDue))
      .sub(new Prisma.Decimal(payableDue))
      .toFixed(2);

    return {
      receivableDue,
      payableDue,
      receivableOverdue,
      payableOverdue,
      draftCustomerInvoices,
      draftVendorBills,
      unpaidCustomerInvoices,
      unpaidVendorBills,
      recentPayments,
      currencySymbol,
      accountingEnabled: accountingMod?.status === 'INSTALLED',
      liquidityTotal: built.liquidityTotal,
      netCashForecast30d,
      totalUnreconciledLines: built.totalUnreconciledLines,
      efakturPendingCount,
      unsettledWithholdingCount,
      journals: built.journals,
      urgentDocuments: built.urgentDocuments,
    };
  }

  /** Outstanding per partner from posted documents (credit notes net against invoices of the same side), bucketed by days overdue relative to `asOf`. */
  async partnerBalances(
    actor: InvoicingActor,
    side: 'CUSTOMER' | 'VENDOR',
    asOf?: string,
    opts: { basedOn?: AgedBasedOn; interval?: number; partnerIds?: string | string[]; search?: string } = {},
  ): Promise<PartnerBalanceRowDto[]> {
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const partnerIds = Array.isArray(opts.partnerIds)
      ? opts.partnerIds
      : (opts.partnerIds ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (partnerIds.some((id) => !uuidRe.test(id))) throw new BadRequestException('Invalid partner id');

    const basedOn: AgedBasedOn = opts.basedOn === 'INVOICE_DATE' ? 'INVOICE_DATE' : 'DUE_DATE';
    const interval = opts.interval && [15, 30, 60, 90].includes(opts.interval) ? opts.interval : 30;
    const searchTerm = (opts.search ?? '').trim().toLowerCase();

    const [debitType, creditType] = side === 'CUSTOMER' ? ['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE'] : ['VENDOR_BILL', 'VENDOR_CREDIT_NOTE'];
    const asOfStr = asOf ? asOf.slice(0, 10) : jakartaDay().toISOString().slice(0, 10);
    const asOfDate = new Date(`${asOfStr}T00:00:00Z`);

    // For a date in the past the report is rebuilt as of that date: only documents dated up to it (a document cancelled later
    // was still open then), and only what had been paid or credited by then. Today or later: the current state.
    const historical = asOfStr < jakartaDay().toISOString().slice(0, 10);
    const asOfEnd = new Date(asOfDate.getTime() + 86400000);

    const [docs, controlAccs] = await Promise.all([
      this.prisma.invoice.findMany({
        where: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          ...(partnerIds.length ? { partnerId: { in: partnerIds } } : {}),
          documentType: { in: [debitType, creditType] as ('CUSTOMER_INVOICE' | 'CUSTOMER_CREDIT_NOTE' | 'VENDOR_BILL' | 'VENDOR_CREDIT_NOTE')[] },
          ...(historical
            ? { invoiceDate: { lt: asOfEnd }, OR: [{ status: 'POSTED' as const }, { status: 'CANCELLED' as const, postedAt: { not: null }, cancelledAt: { gte: asOfEnd } }] }
            : { status: 'POSTED' as const }),
        },
        include: { partner: { select: { name: true } } },
        orderBy: [{ invoiceDate: 'asc' }, { documentNumber: 'asc' }],
      }),
      this.prisma.financialAccount.findMany({
        where: { tenantId: actor.tenantId, companyId: actor.companyId, role: { in: ['RECEIVABLE', 'CUSTOMER_DOWN_PAYMENT', 'PAYABLE'] } },
        select: { role: true, code: true, name: true },
      }),
    ]);

    const accByRole = new Map(controlAccs.map((a) => [a.role ?? '', a]));
    const defaultCtrl = side === 'CUSTOMER'
      ? (accByRole.get('RECEIVABLE') ?? { code: '1100', name: 'Account Receivable' })
      : (accByRole.get('PAYABLE') ?? { code: '2100', name: 'Account Payable' });
    const dpCtrl = accByRole.get('CUSTOMER_DOWN_PAYMENT') ?? defaultCtrl;

    const paidAsOf = new Map<string, Prisma.Decimal>();
    if (historical && docs.length > 0) {
      const ids = docs.map((d) => d.id);
      const allocations = await this.prisma.documentAllocation.findMany({
        where: { tenantId: actor.tenantId, companyId: actor.companyId, OR: [{ invoiceId: { in: ids } }, { creditNoteId: { in: ids } }] },
        include: { payment: { select: { paymentDate: true } } },
      });
      for (const a of allocations) {
        const happened = a.payment?.paymentDate ?? a.createdAt;
        const stillApplied = a.status === 'ACTIVE' || a.updatedAt >= asOfEnd;
        if (!(happened < asOfEnd && stillApplied)) continue;
        for (const docId of [a.invoiceId, a.creditNoteId]) {
          if (docId) paidAsOf.set(docId, (paidAsOf.get(docId) ?? ZERO).add(a.amount));
        }
      }
    }

    const map = new Map<
      string,
      {
        partnerName: string;
        documentCount: number;
        periods: [Prisma.Decimal, Prisma.Decimal, Prisma.Decimal, Prisma.Decimal, Prisma.Decimal, Prisma.Decimal];
        lines: AgedPartnerDocumentDto[];
      }
    >();

    const bucketOf = (daysOverdue: number): 0 | 1 | 2 | 3 | 4 | 5 =>
      daysOverdue <= 0 ? 0 : (Math.min(5, Math.ceil(daysOverdue / interval)) as 1 | 2 | 3 | 4 | 5);

    const place = (
      partnerId: string,
      partnerName: string,
      signed: Prisma.Decimal,
      daysOverdue: number,
      doc: Omit<AgedPartnerDocumentDto, 'daysOverdue' | 'bucketIndex' | 'period0' | 'period1' | 'period2' | 'period3' | 'period4' | 'period5' | 'total'>,
    ) => {
      let entry = map.get(partnerId);
      if (!entry) {
        entry = { partnerName, documentCount: 0, periods: [ZERO, ZERO, ZERO, ZERO, ZERO, ZERO], lines: [] };
        map.set(partnerId, entry);
      }
      entry.documentCount += 1;
      const b = bucketOf(daysOverdue);
      entry.periods[b] = entry.periods[b]!.add(signed);
      const pStrs: [string, string, string, string, string, string] = ['0.00', '0.00', '0.00', '0.00', '0.00', '0.00'];
      pStrs[b] = signed.toFixed(2);
      entry.lines.push({
        ...doc,
        daysOverdue,
        bucketIndex: b,
        period0: pStrs[0],
        period1: pStrs[1],
        period2: pStrs[2],
        period3: pStrs[3],
        period4: pStrs[4],
        period5: pStrs[5],
        total: signed.toFixed(2),
      });
    };

    for (const d of docs) {
      const open = d.totalAmount.sub(historical ? (paidAsOf.get(d.id) ?? ZERO) : d.amountPaid);
      if (open.isZero()) continue;
      const isDebitDoc = d.documentType === debitType;
      const signed = isDebitDoc ? open : open.neg();
      const invStr = d.invoiceDate.toISOString().slice(0, 10);
      const dueStr = (d.dueDate ?? d.invoiceDate).toISOString().slice(0, 10);
      const basisStr = basedOn === 'INVOICE_DATE' ? invStr : dueStr;
      const basisDate = new Date(`${basisStr}T00:00:00Z`);
      const daysOverdue = Math.floor((asOfDate.getTime() - basisDate.getTime()) / 86400000);
      const acc = side === 'CUSTOMER' && d.isDownPayment ? dpCtrl : defaultCtrl;

      place(d.partnerId, d.partner.name, signed, daysOverdue, {
        id: d.id,
        kind: isDebitDoc ? 'INVOICE' : 'CREDIT_NOTE',
        documentNumber: d.documentNumber ?? d.id.slice(0, 8),
        reference: d.vendorReference ?? d.paymentReference ?? null,
        invoiceDate: invStr,
        dueDate: d.dueDate ? dueStr : null,
        accountCode: acc.code,
        accountName: acc.name,
      });
    }

    // A payment that is not applied to any document (an advance, an overpayment) is an open credit of the partner, aged by its date
    const allCredits = await this.repo.unallocatedPayments(this.prisma, actor.tenantId, actor.companyId, {
      partnerType: side,
      direction: side === 'CUSTOMER' ? 'INBOUND' : 'OUTBOUND',
      ...(historical ? { asOf: asOfDate } : {}),
    });
    const credits = partnerIds.length ? allCredits.filter((c) => partnerIds.includes(c.partnerId)) : allCredits;
    if (credits.length > 0) {
      const [contacts, payDocs] = await Promise.all([
        this.prisma.contact.findMany({ where: { id: { in: credits.map((c) => c.partnerId) } }, select: { id: true, name: true } }),
        this.prisma.payment.findMany({ where: { id: { in: credits.map((c) => c.id) } }, select: { id: true, paymentNumber: true, reference: true } }),
      ]);
      const names = new Map(contacts.map((c) => [c.id, c.name]));
      const payById = new Map(payDocs.map((p) => [p.id, p]));
      for (const c of credits) {
        const payStr = jakartaDay(c.paymentDate).toISOString().slice(0, 10);
        const daysOverdue = Math.floor((asOfDate.getTime() - jakartaDay(c.paymentDate).getTime()) / 86400000);
        const payDoc = payById.get(c.id);
        place(c.partnerId, names.get(c.partnerId) ?? '-', c.unallocated.neg(), daysOverdue, {
          id: c.id,
          kind: 'PAYMENT',
          documentNumber: payDoc?.paymentNumber ?? 'Payment',
          reference: payDoc?.reference ?? null,
          invoiceDate: payStr,
          dueDate: null,
          accountCode: defaultCtrl.code,
          accountName: defaultCtrl.name,
        });
      }
    }

    return Array.from(map.entries())
      .filter(([, v]) => {
        if (!searchTerm) return true;
        if (v.partnerName.toLowerCase().includes(searchTerm)) return true;
        return v.lines.some((l) => `${l.documentNumber} ${l.reference ?? ''}`.toLowerCase().includes(searchTerm));
      })
      .map(([partnerId, v]) => {
        const [p0, p1, p2, p3, p4, p5] = v.periods;
        const over90 = p4.add(p5);
        const overdue = p1.add(p2).add(p3).add(over90);
        const total = p0.add(overdue);
        const sortedLines = [...v.lines].sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.documentNumber.localeCompare(b.documentNumber));
        return {
          partnerId,
          partnerName: v.partnerName,
          side,
          documentCount: v.documentCount,
          current: p0.toFixed(2),
          days1To30: p1.toFixed(2),
          days31To60: p2.toFixed(2),
          days61To90: p3.toFixed(2),
          daysOver90: over90.toFixed(2),
          period0: p0.toFixed(2),
          period1: p1.toFixed(2),
          period2: p2.toFixed(2),
          period3: p3.toFixed(2),
          period4: p4.toFixed(2),
          period5: p5.toFixed(2),
          earliestDate: sortedLines[0]?.invoiceDate ?? null,
          lines: sortedLines,
          overdueAmount: overdue.toFixed(2),
          amountDue: total.toFixed(2),
          _sortTotal: total,
        };
      })
      .sort((a, b) => b._sortTotal.comparedTo(a._sortTotal))
      .map(({ _sortTotal: _s, ...row }) => row);
  }

  /** Aged Receivable / Payable summary with grand totals across all aging buckets. */
  async agedBalances(
    actor: InvoicingActor,
    side: 'CUSTOMER' | 'VENDOR',
    asOf?: string,
    opts: { basedOn?: AgedBasedOn; interval?: number; partnerIds?: string | string[]; search?: string } = {},
  ): Promise<AgedPartnerBalanceDto> {
    const asOfStr = asOf ? asOf.slice(0, 10) : jakartaDay().toISOString().slice(0, 10);
    const asOfEnd = new Date(new Date(`${asOfStr}T00:00:00Z`).getTime() + 86400000);
    const basedOn: AgedBasedOn = opts.basedOn === 'INVOICE_DATE' ? 'INVOICE_DATE' : 'DUE_DATE';
    const interval = opts.interval && [15, 30, 60, 90].includes(opts.interval) ? opts.interval : 30;
    const docTypes: ('CUSTOMER_INVOICE' | 'CUSTOMER_CREDIT_NOTE' | 'VENDOR_BILL' | 'VENDOR_CREDIT_NOTE')[] =
      side === 'CUSTOMER' ? ['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE'] : ['VENDOR_BILL', 'VENDOR_CREDIT_NOTE'];

    const [rows, company, draftManual, draftDocs] = await Promise.all([
      this.partnerBalances(actor, side, asOfStr, opts),
      this.prisma.company.findFirst({ where: { id: actor.companyId, tenantId: actor.tenantId }, select: { currency: true } }),
      this.prisma.manualEntry.count({ where: { companyId: actor.companyId, status: 'DRAFT', date: { lt: asOfEnd } } }),
      this.prisma.invoice.count({
        where: { companyId: actor.companyId, status: 'DRAFT', documentType: { in: docTypes }, invoiceDate: { lt: asOfEnd } },
      }),
    ]);

    const currencyCode = company?.currency ?? 'IDR';
    const currRow = await this.prisma.currency.findFirst({ where: { tenantId: actor.tenantId, code: currencyCode }, select: { symbol: true } });
    const currencySymbol =
      currRow?.symbol ??
      new Intl.NumberFormat('en', { style: 'currency', currency: currencyCode, currencyDisplay: 'narrowSymbol' })
        .formatToParts(1)
        .find((p) => p.type === 'currency')?.value ??
      currencyCode;

    const bucketLabels: [string, string, string, string, string, string] = [
      'At Date',
      `${1}-${interval}`,
      `${interval + 1}-${interval * 2}`,
      `${interval * 2 + 1}-${interval * 3}`,
      `${interval * 3 + 1}-${interval * 4}`,
      'Older',
    ];

    const sum = (
      key:
        | 'current'
        | 'days1To30'
        | 'days31To60'
        | 'days61To90'
        | 'daysOver90'
        | 'overdueAmount'
        | 'amountDue'
        | 'period0'
        | 'period1'
        | 'period2'
        | 'period3'
        | 'period4'
        | 'period5',
    ) => rows.reduce((acc, r) => acc.add(new Prisma.Decimal(r[key] ?? '0')), ZERO).toFixed(2);

    return {
      asOf: asOfStr,
      side,
      basedOn,
      intervalDays: interval,
      bucketLabels,
      currencySymbol,
      unpostedEntriesCount: draftManual + draftDocs,
      rows,
      totals: {
        current: sum('current'),
        days1To30: sum('days1To30'),
        days31To60: sum('days31To60'),
        days61To90: sum('days61To90'),
        daysOver90: sum('daysOver90'),
        overdueAmount: sum('overdueAmount'),
        amountDue: sum('amountDue'),
        period0: sum('period0'),
        period1: sum('period1'),
        period2: sum('period2'),
        period3: sum('period3'),
        period4: sum('period4'),
        period5: sum('period5'),
      },
    };
  }

  /** Partner Ledger across control accounts (Receivable 1100, Customer Down Payment 2200, Payable 2100). */
  async partnerLedger(
    actor: InvoicingActor,
    q: {
      side?: 'CUSTOMER' | 'VENDOR' | 'ALL';
      partnerId?: string;
      partnerIds?: string | string[];
      journalIds?: string | string[];
      unreconciled?: boolean;
      search?: string;
      dateFrom?: string;
      dateTo?: string;
    },
  ): Promise<PartnerLedgerDto> {
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const parseUuidList = (raw: string | string[] | undefined, label: string) => {
      const list = Array.isArray(raw) ? raw : (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      if (list.some((id) => !uuidRe.test(id))) throw new BadRequestException(`Invalid ${label} id`);
      return Array.from(new Set(list));
    };

    const partnerIds = Array.from(new Set([...(q.partnerId ? [q.partnerId] : []), ...parseUuidList(q.partnerIds, 'partner')]));
    const journalIds = parseUuidList(q.journalIds, 'journal');
    const unreconciledOnly = Boolean(q.unreconciled);
    const searchTerm = (q.search ?? '').trim().toLowerCase();

    const side = q.side === 'CUSTOMER' || q.side === 'VENDOR' ? q.side : 'ALL';
    const roles =
      side === 'CUSTOMER'
        ? ['RECEIVABLE', 'CUSTOMER_DOWN_PAYMENT']
        : side === 'VENDOR'
          ? ['PAYABLE']
          : ['RECEIVABLE', 'CUSTOMER_DOWN_PAYMENT', 'PAYABLE'];

    const dateFromStr = q.dateFrom ? q.dateFrom.slice(0, 10) : null;
    const dateToStr = q.dateTo ? q.dateTo.slice(0, 10) : jakartaDay().toISOString().slice(0, 10);
    const fromDate = dateFromStr ? new Date(`${dateFromStr}T00:00:00Z`) : new Date('1900-01-01T00:00:00Z');
    const toDateExclusive = new Date(`${dateToStr}T00:00:00Z`);
    toDateExclusive.setUTCDate(toDateExclusive.getUTCDate() + 1);

    const [lines, company, draftManual, draftInvoices] = await Promise.all([
      this.prisma.journalEntryLine.findMany({
        where: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          partnerId: partnerIds.length ? { in: partnerIds } : { not: null },
          account: { role: { in: roles } },
          // Reversed entries and their reversals stay: a document that was open at the date was open then, and the totals tie to the General Ledger
          entry: {
            date: { lt: toDateExclusive },
            ...(journalIds.length ? { journalId: { in: journalIds } } : {}),
          },
        },
        include: {
          account: { select: { code: true, name: true } },
          partner: { select: { id: true, name: true } },
          entry: {
            select: {
              id: true,
              entryNumber: true,
              date: true,
              reference: true,
              invoiceId: true,
              paymentId: true,
              reversalOfId: true,
              reversedBy: { select: { id: true } },
              journal: { select: { code: true } },
              manualEntry: { select: { id: true } },
              invoice: {
                select: {
                  id: true,
                  invoiceDate: true,
                  dueDate: true,
                  paymentState: true,
                  status: true,
                  allocations: { where: { status: 'ACTIVE' }, select: { id: true, invoiceId: true, paymentId: true, creditNoteId: true } },
                  appliedCredits: { where: { status: 'ACTIVE' }, select: { id: true, invoiceId: true, paymentId: true, creditNoteId: true } },
                },
              },
              payment: {
                select: {
                  id: true,
                  paymentDate: true,
                  amount: true,
                  writtenOffAmount: true,
                  status: true,
                  refundOfId: true,
                  refunds: { where: { status: 'POSTED' }, select: { amount: true } },
                  allocations: { where: { status: 'ACTIVE' }, select: { id: true, amount: true, invoiceId: true, paymentId: true, creditNoteId: true } },
                },
              },
            },
          },
        },
        orderBy: [{ entry: { date: 'asc' } }, { entry: { entryNumber: 'asc' } }, { sequence: 'asc' }],
      }),
      this.prisma.company.findFirst({ where: { id: actor.companyId, tenantId: actor.tenantId }, select: { currency: true } }),
      this.prisma.manualEntry.count({
        where: {
          companyId: actor.companyId,
          status: 'DRAFT',
          date: { lt: toDateExclusive },
          ...(journalIds.length ? { journalId: { in: journalIds } } : {}),
        },
      }),
      this.prisma.invoice.count({
        where: {
          companyId: actor.companyId,
          status: 'DRAFT',
          invoiceDate: { lt: toDateExclusive },
          ...(partnerIds.length ? { partnerId: { in: partnerIds } } : {}),
        },
      }),
    ]);

    const currencyCode = company?.currency ?? 'IDR';
    const currRow = await this.prisma.currency.findFirst({ where: { tenantId: actor.tenantId, code: currencyCode }, select: { symbol: true } });
    const currencySymbol =
      currRow?.symbol ??
      new Intl.NumberFormat('en', { style: 'currency', currency: currencyCode, currencyDisplay: 'narrowSymbol' })
        .formatToParts(1)
        .find((p) => p.type === 'currency')?.value ??
      currencyCode;

    // Build connected allocation components so an Invoice and its settling Payment(s)/Credit Note(s) share the same Odoo matching number (A1, A2, … or P)
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      const p = parent.get(x);
      if (!p || p === x) {
        parent.set(x, x);
        return x;
      }
      const root = find(p);
      parent.set(x, root);
      return root;
    };
    const union = (a: string, b: string) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(rb, ra);
    };

    const docSettled = new Map<string, boolean>();
    const seenAllocs = new Map<string, { invoiceId: string; paymentId: string | null; creditNoteId: string | null }>();

    for (const l of lines) {
      const inv = l.entry.invoice;
      if (inv) {
        const key = `inv:${inv.id}`;
        docSettled.set(key, inv.paymentState === 'PAID' || inv.status === 'CANCELLED');
        for (const a of [...inv.allocations, ...inv.appliedCredits]) seenAllocs.set(a.id, a);
      }
      const pay = l.entry.payment;
      if (pay) {
        const key = `pay:${pay.id}`;
        const allocSum = pay.allocations.reduce((s, a) => s.add(a.amount), ZERO);
        const refundSum = pay.refunds.reduce((s, r) => s.add(r.amount), ZERO);
        const used = allocSum.add(refundSum).add(pay.writtenOffAmount);
        docSettled.set(key, Boolean(pay.refundOfId) || pay.status === 'CANCELLED' || used.gte(pay.amount.sub(0.005)));
        for (const a of pay.allocations) seenAllocs.set(a.id, a);
      }
    }

    for (const a of seenAllocs.values()) {
      const invNode = `inv:${a.invoiceId}`;
      if (a.paymentId) union(invNode, `pay:${a.paymentId}`);
      if (a.creditNoteId) union(invNode, `inv:${a.creditNoteId}`);
    }

    const compMembers = new Map<string, string[]>();
    for (const node of parent.keys()) {
      const root = find(node);
      const list = compMembers.get(root) ?? [];
      list.push(node);
      compMembers.set(root, list);
    }
    const compFull = new Map<string, boolean>();
    for (const [root, members] of compMembers) {
      compFull.set(root, members.every((m) => docSettled.get(m) ?? true));
    }

    const compCode = new Map<string, string>();
    let nextMatchIdx = 1;
    const revCode = new Map<string, string>();
    let nextRevIdx = 1;

    const matchInfo = (l: (typeof lines)[number]): { matchingNumber: string | null; isReconciled: boolean; invoiceDate: string; dueDate: string | null; isOverdue: boolean } => {
      const entryDateStr = l.entry.date.toISOString().slice(0, 10);
      const isReversalPair = Boolean(l.entry.reversalOfId || l.entry.reversedBy);
      if (isReversalPair) {
        const revKey = l.entry.reversalOfId ?? l.entry.id;
        let code = revCode.get(revKey);
        if (!code) {
          code = `REV${nextRevIdx++}`;
          revCode.set(revKey, code);
        }
        return { matchingNumber: code, isReconciled: true, invoiceDate: entryDateStr, dueDate: null, isOverdue: false };
      }

      if (l.entry.invoice) {
        const inv = l.entry.invoice;
        const invDate = inv.invoiceDate.toISOString().slice(0, 10);
        const dueStr = (inv.dueDate ?? inv.invoiceDate).toISOString().slice(0, 10);
        const node = `inv:${inv.id}`;
        const hasAlloc = parent.has(node);
        if (hasAlloc) {
          const root = find(node);
          if (compFull.get(root)) {
            let code = compCode.get(root);
            if (!code) {
              code = `A${nextMatchIdx++}`;
              compCode.set(root, code);
            }
            return { matchingNumber: code, isReconciled: true, invoiceDate: invDate, dueDate: dueStr, isOverdue: false };
          }
          return { matchingNumber: 'P', isReconciled: false, invoiceDate: invDate, dueDate: dueStr, isOverdue: dueStr < dateToStr };
        }
        const paidWithoutAlloc = inv.paymentState === 'PAID' || inv.status === 'CANCELLED';
        return {
          matchingNumber: null,
          isReconciled: paidWithoutAlloc,
          invoiceDate: invDate,
          dueDate: dueStr,
          isOverdue: !paidWithoutAlloc && dueStr < dateToStr,
        };
      }

      if (l.entry.payment) {
        const pay = l.entry.payment;
        const payDate = pay.paymentDate.toISOString().slice(0, 10);
        const node = `pay:${pay.id}`;
        if (parent.has(node)) {
          const root = find(node);
          if (compFull.get(root)) {
            let code = compCode.get(root);
            if (!code) {
              code = `A${nextMatchIdx++}`;
              compCode.set(root, code);
            }
            return { matchingNumber: code, isReconciled: true, invoiceDate: payDate, dueDate: null, isOverdue: false };
          }
          return { matchingNumber: 'P', isReconciled: false, invoiceDate: payDate, dueDate: null, isOverdue: false };
        }
        const settled = docSettled.get(node) ?? false;
        return { matchingNumber: null, isReconciled: settled, invoiceDate: payDate, dueDate: null, isOverdue: false };
      }

      return { matchingNumber: null, isReconciled: false, invoiceDate: entryDateStr, dueDate: null, isOverdue: false };
    };

    const partnerMap = new Map<
      string,
      {
        partnerId: string;
        partnerName: string;
        opening: Prisma.Decimal;
        periodDebit: Prisma.Decimal;
        periodCredit: Prisma.Decimal;
        running: Prisma.Decimal;
        unreconciledCount: number;
        overdueCount: number;
        lines: PartnerLedgerLineDto[];
      }
    >();

    for (const l of lines) {
      if (!l.partnerId || !l.partner) continue;
      const info = matchInfo(l);
      if (unreconciledOnly && info.isReconciled) continue;

      let p = partnerMap.get(l.partnerId);
      if (!p) {
        p = {
          partnerId: l.partnerId,
          partnerName: l.partner.name,
          opening: ZERO,
          periodDebit: ZERO,
          periodCredit: ZERO,
          running: ZERO,
          unreconciledCount: 0,
          overdueCount: 0,
          lines: [],
        };
        partnerMap.set(l.partnerId, p);
      }

      const delta = l.debit.sub(l.credit);
      if (l.entry.date < fromDate) {
        p.opening = p.opening.add(delta);
        p.running = p.opening;
      } else {
        p.periodDebit = p.periodDebit.add(l.debit);
        p.periodCredit = p.periodCredit.add(l.credit);
        p.running = p.running.add(delta);
        if (!info.isReconciled) p.unreconciledCount += 1;
        if (info.isOverdue) p.overdueCount += 1;
        const source = l.entry.invoiceId
          ? { kind: 'INVOICE' as const, id: l.entry.invoiceId }
          : l.entry.paymentId
            ? { kind: 'PAYMENT' as const, id: l.entry.paymentId }
            : l.entry.manualEntry?.id
              ? { kind: 'MANUAL' as const, id: l.entry.manualEntry.id }
              : { kind: 'OTHER' as const, id: null };
        p.lines.push({
          entryLineId: l.id,
          entryId: l.entry.id,
          entryNumber: l.entry.entryNumber,
          journalCode: l.entry.journal.code,
          accountCode: l.account.code,
          accountName: l.account.name,
          date: l.entry.date.toISOString().slice(0, 10),
          invoiceDate: info.invoiceDate,
          dueDate: info.dueDate,
          matchingNumber: info.matchingNumber,
          isReconciled: info.isReconciled,
          isOverdue: info.isOverdue,
          reference: l.entry.reference,
          label: l.label,
          debit: l.debit.toFixed(2),
          credit: l.credit.toFixed(2),
          runningBalance: p.running.toFixed(2),
          source,
        });
      }
    }

    const partners: PartnerLedgerPartnerDto[] = Array.from(partnerMap.values())
      .filter((p) => !p.opening.isZero() || p.lines.length > 0)
      .filter((p) => {
        if (!searchTerm) return true;
        if (p.partnerName.toLowerCase().includes(searchTerm)) return true;
        return p.lines.some((l) => `${l.entryNumber} ${l.reference} ${l.label} ${l.matchingNumber ?? ''}`.toLowerCase().includes(searchTerm));
      })
      .sort((a, b) => a.partnerName.localeCompare(b.partnerName))
      .map((p) => ({
        partnerId: p.partnerId,
        partnerName: p.partnerName,
        openingBalance: p.opening.toFixed(2),
        periodDebit: p.periodDebit.toFixed(2),
        periodCredit: p.periodCredit.toFixed(2),
        closingBalance: p.opening.add(p.periodDebit).sub(p.periodCredit).toFixed(2),
        unreconciledCount: p.unreconciledCount,
        overdueCount: p.overdueCount,
        lines: p.lines,
      }));

    const sum = (key: 'openingBalance' | 'periodDebit' | 'periodCredit' | 'closingBalance') =>
      partners.reduce((acc, p) => acc.add(new Prisma.Decimal(p[key])), ZERO).toFixed(2);

    return {
      dateFrom: dateFromStr,
      dateTo: dateToStr,
      side,
      journalIds,
      partnerIds,
      unreconciledOnly,
      currencySymbol,
      unpostedEntriesCount: draftManual + draftInvoices,
      partners,
      totals: {
        openingBalance: sum('openingBalance'),
        periodDebit: sum('periodDebit'),
        periodCredit: sum('periodCredit'),
        closingBalance: sum('closingBalance'),
      },
    };
  }

  async accounts(actor: InvoicingActor, withBalance = true): Promise<FinancialAccountDto[]> {
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
    const [accounts, sums] = await Promise.all([
      this.prisma.financialAccount.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId }, orderBy: { code: 'asc' } }),
      this.prisma.journalEntryLine.groupBy({ by: ['accountId'], where: { tenantId: actor.tenantId, companyId: actor.companyId }, _sum: { debit: true, credit: true } }),
    ]);
    return accounts.map((a) => {
      const s = sums.find((x) => x.accountId === a.id);
      return {
        id: a.id,
        code: a.code,
        name: a.name,
        type: a.type,
        role: a.role,
        isActive: a.isActive,
        // The balance is a ledger figure: it needs accounting.read, not just the invoicing screens
        balance: withBalance ? (s?._sum.debit ?? ZERO).sub(s?._sum.credit ?? ZERO).toFixed(2) : null,
      };
    });
  }

  async journals(actor: InvoicingActor): Promise<FinancialJournalDto[]> {
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
    const rows = await this.prisma.financialJournal.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId },
      include: { defaultAccount: { select: { code: true } } },
      orderBy: { code: 'asc' },
    });
    return rows.map((j) => ({
      id: j.id,
      code: j.code,
      name: j.name,
      type: j.type,
      defaultAccountId: j.defaultAccountId,
      defaultAccountCode: j.defaultAccount?.code ?? null,
      isActive: j.isActive,
      ...journalSettings(j),
      aliasDomain: incomingMailDomain(),
    }));
  }

  /** Additional journal: cash/bank with its own asset account, credit card with its own liability account; the other types need no account. */
  async createPaymentJournal(actor: InvoicingActor, dto: CreatePaymentJournalDto): Promise<FinancialJournalDto[]> {
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
    const code = dto.code.toUpperCase();
    const forPayments = PAYMENT_JOURNAL_TYPES.includes(dto.type);
    try {
      await this.prisma.$transaction(async (tx) => {
        const account =
          !forPayments
            ? null
            : await tx.financialAccount.create({
              data: { tenantId: actor.tenantId, companyId: actor.companyId, code: dto.accountCode!, name: dto.name.trim(), type: dto.type === 'CREDIT' ? 'LIABILITY' : 'ASSET' },
            });
        await tx.financialJournal.create({
          data: { tenantId: actor.tenantId, companyId: actor.companyId, code, name: dto.name.trim(), type: dto.type, defaultAccountId: account?.id, paymentSequence: forPayments },
        });
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('The journal code or account code is already used');
      }
      throw err;
    }
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'invoicing.journal.created', entity: 'FinancialJournal', entityId: code, payload: { ...dto } });
    return this.journals(actor);
  }

  async renameAccount(actor: InvoicingActor, id: string, dto: UpdateAccountDto, withBalance = false): Promise<FinancialAccountDto[]> {
    const account = await this.prisma.financialAccount.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!account) throw new NotFoundException('Account not found');
    await this.prisma.financialAccount.update({ where: { id }, data: { name: dto.name.trim() } });
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'invoicing.account.renamed', entity: 'FinancialAccount', entityId: id, payload: { from: account.name, to: dto.name.trim() } });
    return this.accounts(actor, withBalance);
  }
}
