import { journalSettings } from '../../common/journal-settings';
import { incomingMailDomain } from './incoming-mail';
import { jakartaDay } from '../../common/date-range';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  AgedPartnerBalanceDto,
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

@Injectable()
export class InvoicingReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly repo: InvoicingRepository,
    private readonly ledger: LedgerService,
  ) { }

  async overview(actor: InvoicingActor): Promise<InvoicingOverviewDto> {
    const base = { tenantId: actor.tenantId, companyId: actor.companyId };
    const today = jakartaDay();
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

    const [receivableDue, receivableOverdue, payableDue, payableOverdue, draftCustomerInvoices, draftVendorBills, unpaidCustomerInvoices, unpaidVendorBills, recentPayments] =
      await Promise.all([
        due('CUSTOMER_INVOICE', false),
        due('CUSTOMER_INVOICE', true),
        due('VENDOR_BILL', false),
        due('VENDOR_BILL', true),
        count('CUSTOMER_INVOICE', { status: 'DRAFT' }),
        count('VENDOR_BILL', { status: 'DRAFT' }),
        count('CUSTOMER_INVOICE', { status: 'POSTED', paymentState: { not: 'PAID' } }),
        count('VENDOR_BILL', { status: 'POSTED', paymentState: { not: 'PAID' } }),
        this.repo.recentPayments(actor.tenantId, actor.companyId, 8),
      ]);
    const openCredit = async (partnerType: 'CUSTOMER' | 'VENDOR') =>
      (await this.repo.unallocatedPayments(this.prisma, actor.tenantId, actor.companyId, { partnerType, direction: partnerType === 'CUSTOMER' ? 'INBOUND' : 'OUTBOUND' })).reduce((s, r) => s.add(r.unallocated), ZERO);
    const [receivableCredit, payableCredit] = await Promise.all([openCredit('CUSTOMER'), openCredit('VENDOR')]);
    return {
      receivableDue: new Prisma.Decimal(receivableDue).sub(receivableCredit).toFixed(2),
      payableDue: new Prisma.Decimal(payableDue).sub(payableCredit).toFixed(2),
      receivableOverdue, payableOverdue, draftCustomerInvoices, draftVendorBills, unpaidCustomerInvoices, unpaidVendorBills, recentPayments
    };
  }

  /** Outstanding per partner from posted documents (credit notes net against invoices of the same side), bucketed by days overdue relative to `asOf`. */
  async partnerBalances(actor: InvoicingActor, side: 'CUSTOMER' | 'VENDOR', asOf?: string): Promise<PartnerBalanceRowDto[]> {
    const [debitType, creditType] = side === 'CUSTOMER' ? ['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE'] : ['VENDOR_BILL', 'VENDOR_CREDIT_NOTE'];
    const asOfStr = asOf ? asOf.slice(0, 10) : jakartaDay().toISOString().slice(0, 10);
    const asOfDate = new Date(`${asOfStr}T00:00:00Z`);

    // For a date in the past the report is rebuilt as of that date: only documents dated up to it (a document cancelled later
    // was still open then), and only what had been paid or credited by then. Today or later: the current state.
    const historical = asOfStr < jakartaDay().toISOString().slice(0, 10);
    const asOfEnd = new Date(asOfDate.getTime() + 86400000);
    const docs = await this.prisma.invoice.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        documentType: { in: [debitType, creditType] as ('CUSTOMER_INVOICE' | 'CUSTOMER_CREDIT_NOTE' | 'VENDOR_BILL' | 'VENDOR_CREDIT_NOTE')[] },
        ...(historical
          ? { invoiceDate: { lt: asOfEnd }, OR: [{ status: 'POSTED' as const }, { status: 'CANCELLED' as const, postedAt: { not: null }, cancelledAt: { gte: asOfEnd } }] }
          : { status: 'POSTED' as const }),
      },
      include: { partner: { select: { name: true } } },
    });
    const paidAsOf = new Map<string, Prisma.Decimal>();
    if (historical && docs.length > 0) {
      const ids = docs.map((d) => d.id);
      const allocations = await this.prisma.documentAllocation.findMany({
        where: { tenantId: actor.tenantId, companyId: actor.companyId, OR: [{ invoiceId: { in: ids } }, { creditNoteId: { in: ids } }] },
        include: { payment: { select: { paymentDate: true } } },
      });
      for (const a of allocations) {
        const happened = a.payment?.paymentDate ?? a.createdAt; // a credit note settles when it is posted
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
        current: Prisma.Decimal;
        days1To30: Prisma.Decimal;
        days31To60: Prisma.Decimal;
        days61To90: Prisma.Decimal;
        daysOver90: Prisma.Decimal;
      }
    >();

    const place = (partnerId: string, partnerName: string, signed: Prisma.Decimal, daysOverdue: number) => {
      let entry = map.get(partnerId);
      if (!entry) {
        entry = { partnerName, documentCount: 0, current: ZERO, days1To30: ZERO, days31To60: ZERO, days61To90: ZERO, daysOver90: ZERO };
        map.set(partnerId, entry);
      }
      entry.documentCount += 1;
      if (daysOverdue <= 0) entry.current = entry.current.add(signed);
      else if (daysOverdue <= 30) entry.days1To30 = entry.days1To30.add(signed);
      else if (daysOverdue <= 60) entry.days31To60 = entry.days31To60.add(signed);
      else if (daysOverdue <= 90) entry.days61To90 = entry.days61To90.add(signed);
      else entry.daysOver90 = entry.daysOver90.add(signed);
    };

    for (const d of docs) {
      const open = d.totalAmount.sub(historical ? (paidAsOf.get(d.id) ?? ZERO) : d.amountPaid);
      if (open.isZero()) continue;
      const signed = d.documentType === debitType ? open : open.neg();
      const dueStr = (d.dueDate ?? d.invoiceDate).toISOString().slice(0, 10);
      const dueDate = new Date(`${dueStr}T00:00:00Z`);
      const daysOverdue = Math.floor((asOfDate.getTime() - dueDate.getTime()) / 86400000);

      place(d.partnerId, d.partner.name, signed, daysOverdue);
    }

    // A payment that is not applied to any document (an advance, an overpayment) is an open credit of the partner, aged by its date
    const credits = await this.repo.unallocatedPayments(this.prisma, actor.tenantId, actor.companyId, {
      partnerType: side,
      direction: side === 'CUSTOMER' ? 'INBOUND' : 'OUTBOUND',
      ...(historical ? { asOf: asOfDate } : {}),
    });
    if (credits.length > 0) {
      const names = new Map((await this.prisma.contact.findMany({ where: { id: { in: credits.map((c) => c.partnerId) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
      for (const c of credits) {
        const daysOverdue = Math.floor((asOfDate.getTime() - jakartaDay(c.paymentDate).getTime()) / 86400000);
        place(c.partnerId, names.get(c.partnerId) ?? '-', c.unallocated.neg(), daysOverdue);
      }
    }

    return Array.from(map.entries())
      .map(([partnerId, v]) => {
        const overdue = v.days1To30.add(v.days31To60).add(v.days61To90).add(v.daysOver90);
        const total = v.current.add(overdue);
        return {
          partnerId,
          partnerName: v.partnerName,
          side,
          documentCount: v.documentCount,
          current: v.current.toFixed(2),
          days1To30: v.days1To30.toFixed(2),
          days31To60: v.days31To60.toFixed(2),
          days61To90: v.days61To90.toFixed(2),
          daysOver90: v.daysOver90.toFixed(2),
          overdueAmount: overdue.toFixed(2),
          amountDue: total.toFixed(2),
          _sortTotal: total,
        };
      })
      .sort((a, b) => b._sortTotal.comparedTo(a._sortTotal))
      .map(({ _sortTotal: _s, ...row }) => row);
  }

  /** Aged Receivable / Payable summary with grand totals across all aging buckets. */
  async agedBalances(actor: InvoicingActor, side: 'CUSTOMER' | 'VENDOR', asOf?: string): Promise<AgedPartnerBalanceDto> {
    const asOfStr = asOf ? asOf.slice(0, 10) : jakartaDay().toISOString().slice(0, 10);
    const rows = await this.partnerBalances(actor, side, asOfStr);
    const sum = (key: 'current' | 'days1To30' | 'days31To60' | 'days61To90' | 'daysOver90' | 'overdueAmount' | 'amountDue') =>
      rows.reduce((acc, r) => acc.add(new Prisma.Decimal(r[key] ?? '0')), ZERO).toFixed(2);
    return {
      asOf: asOfStr,
      side,
      rows,
      totals: {
        current: sum('current'),
        days1To30: sum('days1To30'),
        days31To60: sum('days31To60'),
        days61To90: sum('days61To90'),
        daysOver90: sum('daysOver90'),
        overdueAmount: sum('overdueAmount'),
        amountDue: sum('amountDue'),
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

  /** Additional journal: cash/bank with its own asset account, credit card with its own liability account, or miscellaneous. */
  async createPaymentJournal(actor: InvoicingActor, dto: CreatePaymentJournalDto): Promise<FinancialJournalDto[]> {
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
    const code = dto.code.toUpperCase();
    try {
      await this.prisma.$transaction(async (tx) => {
        const account =
          dto.type === 'GENERAL'
            ? null
            : await tx.financialAccount.create({
              data: { tenantId: actor.tenantId, companyId: actor.companyId, code: dto.accountCode!, name: dto.name.trim(), type: dto.type === 'CREDIT' ? 'LIABILITY' : 'ASSET' },
            });
        await tx.financialJournal.create({
          data: { tenantId: actor.tenantId, companyId: actor.companyId, code, name: dto.name.trim(), type: dto.type, defaultAccountId: account?.id, paymentSequence: dto.type !== 'GENERAL' },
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
