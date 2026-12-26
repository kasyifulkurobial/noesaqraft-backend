import type {
  FinancialJournalDto,
  InvoiceDocumentType,
  InvoicingJournalBalancePointDto,
  InvoicingJournalCardDto,
  InvoicingJournalDueBucketDto,
  InvoicingUrgentDocumentDto,
} from '@nusa-erp/core-manifest';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86_400_000;

const parseIsoDay = (iso: string): Date => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
const toIsoDay = (d: Date): string => d.toISOString().slice(0, 10);
const addUtcDays = (d: Date, days: number): Date => new Date(d.getTime() + days * DAY_MS);
const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const fmt2 = (n: number): string => round2(n).toFixed(2);

function formatDayMonth(d: Date): string {
  return `${d.getUTCDate()} ${SHORT_MONTHS[d.getUTCMonth()]}`;
}

function formatWeekRangeLabel(start: Date): string {
  const end = addUtcDays(start, 6);
  if (start.getUTCMonth() === end.getUTCMonth()) {
    return `${start.getUTCDate()} – ${end.getUTCDate()} ${SHORT_MONTHS[end.getUTCMonth()]}`;
  }
  return `${formatDayMonth(start)} – ${formatDayMonth(end)}`;
}

export interface DashboardJournalRecord {
  id: string;
  code: string;
  name: string;
  type: FinancialJournalDto['type'];
  defaultAccountId: string | null;
  defaultAccountCode: string | null;
  defaultAccountName: string | null;
  bankAccountNumber: string | null;
  bankFeeds: 'UNDEFINED' | 'MANUAL';
  aliasName: string | null;
}

export interface DashboardInvoiceRecord {
  id: string;
  documentNumber: string | null;
  documentType: InvoiceDocumentType;
  status: 'DRAFT' | 'POSTED' | 'CANCELLED';
  paymentState: 'NOT_PAID' | 'PARTIAL' | 'PAID';
  journalId: string | null;
  partnerName: string;
  dueDate: string | null;
  totalAmount: number;
  amountPaid: number;
  reviewed: boolean;
}

export interface DashboardStatementRecord {
  journalId: string;
  transactionDate: string;
  amount: number;
  reconciledAmount: number;
  status: 'UNRECONCILED' | 'PARTIAL' | 'RECONCILED';
}

export interface DashboardPaymentRecord {
  journalId: string;
  direction: 'INBOUND' | 'OUTBOUND';
  status: 'DRAFT' | 'POSTED' | 'CANCELLED';
  sentAt: string | null;
  paymentDate: string;
  amount: number;
}

export interface DashboardAccountDailyDelta {
  accountId: string;
  date: string;
  netDelta: number;
}

export interface BuildInvoicingDashboardInput {
  todayIso: string;
  aliasDomain: string | null;
  journals: DashboardJournalRecord[];
  documents: DashboardInvoiceRecord[];
  totalEntriesByJournal: Map<string, number>;
  recentEntriesByJournal: Map<string, { count: number; debitVolume: number }>;
  latestEntryByJournal: Map<string, { entryNumber: string; date: string }>;
  draftManualByJournal: Map<string, number>;
  accountBalanceById: Map<string, number>;
  accountDailyDeltas: DashboardAccountDailyDelta[];
  statementLines: DashboardStatementRecord[];
  recentPayments: DashboardPaymentRecord[];
}

/** Builds Odoo 19's 6 weekly due buckets: Due | Last Week | This Week | Next Week | Week +2 | Not Due. */
export function buildEmptyDueBuckets(todayIso: string): {
  buckets: InvoicingJournalDueBucketDto[];
  starts: [string, string, string, string, string];
} {
  const today = parseIsoDay(todayIso);
  // Monday-first business week
  const dow = (today.getUTCDay() + 6) % 7;
  const w0 = addUtcDays(today, -dow);
  const wm1 = addUtcDays(w0, -7);
  const wp1 = addUtcDays(w0, 7);
  const wp2 = addUtcDays(w0, 14);
  const wp3 = addUtcDays(w0, 21);

  return {
    starts: [toIsoDay(wm1), toIsoDay(w0), toIsoDay(wp1), toIsoDay(wp2), toIsoDay(wp3)],
    buckets: [
      { key: 'due', label: 'Due', tone: 'past', amount: '0.00', count: 0, regularCount: 0, creditCount: 0, dueFilter: 'OVERDUE' },
      { key: 'last_week', label: formatWeekRangeLabel(wm1), tone: 'past', amount: '0.00', count: 0, regularCount: 0, creditCount: 0, dueFilter: 'OVERDUE' },
      { key: 'this_week', label: 'This Week', tone: 'current', amount: '0.00', count: 0, regularCount: 0, creditCount: 0, dueFilter: 'WEEK' },
      { key: 'next_week', label: formatWeekRangeLabel(wp1), tone: 'future', amount: '0.00', count: 0, regularCount: 0, creditCount: 0, dueFilter: 'LATER' },
      { key: 'week_plus_2', label: formatWeekRangeLabel(wp2), tone: 'future', amount: '0.00', count: 0, regularCount: 0, creditCount: 0, dueFilter: 'LATER' },
      { key: 'not_due', label: 'Not Due', tone: 'future', amount: '0.00', count: 0, regularCount: 0, creditCount: 0, dueFilter: 'LATER' },
    ],
  };
}

/** Reconstructs 30-day running balance curve walking backwards from today's GL balance (Odoo 19 _get_bank_cash_graph_data). */
export function buildLiquidityBalanceTrend(
  todayIso: string,
  currentBalance: number,
  dailyDeltas: Map<string, number>,
): InvoicingJournalBalancePointDto[] {
  const today = parseIsoDay(todayIso);
  const startDay = addUtcDays(today, -30);
  const startIso = toIsoDay(startDay);

  // Walk backward day-by-day over the 30-day window so we have exact end-of-day balances
  const endOfDay = new Map<string, number>();
  let running = round2(currentBalance);
  for (let offset = 0; offset <= 30; offset++) {
    const d = addUtcDays(today, -offset);
    const iso = toIsoDay(d);
    endOfDay.set(iso, running);
    const delta = dailyDeltas.get(iso) ?? 0;
    running = round2(running - delta);
  }

  // Emit start point (30d ago), every day with an actual movement, 5-day checkpoints for smooth sparklines, and today
  const chosenDays = new Set<string>([startIso, todayIso.slice(0, 10)]);
  for (let offset = 25; offset >= 5; offset -= 5) {
    chosenDays.add(toIsoDay(addUtcDays(today, -offset)));
  }
  for (const [iso, delta] of dailyDeltas) {
    if (iso >= startIso && iso <= todayIso.slice(0, 10) && Math.abs(delta) >= 0.005) {
      chosenDays.add(iso);
    }
  }

  return [...chosenDays].sort().map((iso) => ({
    date: iso,
    label: formatDayMonth(parseIsoDay(iso)),
    balance: round2(endOfDay.get(iso) ?? currentBalance),
  }));
}

const TYPE_PRIORITY: Record<FinancialJournalDto['type'], number> = {
  SALES: 1,
  PURCHASE: 2,
  BANK: 3,
  CASH: 4,
  CREDIT: 5,
  GENERAL: 6,
};

export function buildInvoicingDashboardData(input: BuildInvoicingDashboardInput): {
  journals: InvoicingJournalCardDto[];
  urgentDocuments: InvoicingUrgentDocumentDto[];
  liquidityTotal: string;
  totalUnreconciledLines: number;
} {
  const today = input.todayIso.slice(0, 10);
  const todayMs = parseIsoDay(today).getTime();
  const start30Iso = toIsoDay(addUtcDays(parseIsoDay(today), -30));

  const salesJournals = input.journals.filter((j) => j.type === 'SALES');
  const purchaseJournals = input.journals.filter((j) => j.type === 'PURCHASE');
  const defaultSalesId = (salesJournals.find((j) => j.code === 'INV') ?? salesJournals[0])?.id ?? null;
  const defaultPurchaseId = (purchaseJournals.find((j) => j.code === 'BILL') ?? purchaseJournals[0])?.id ?? null;
  const journalById = new Map(input.journals.map((j) => [j.id, j]));

  // Group documents by resolved journal
  const docsByJournal = new Map<string, DashboardInvoiceRecord[]>();
  const urgentCandidates: InvoicingUrgentDocumentDto[] = [];

  for (const doc of input.documents) {
    const isCustomer = doc.documentType === 'CUSTOMER_INVOICE' || doc.documentType === 'CUSTOMER_CREDIT_NOTE';
    const resolvedId = doc.journalId ?? (isCustomer ? defaultSalesId : defaultPurchaseId);
    if (resolvedId) {
      let arr = docsByJournal.get(resolvedId);
      if (!arr) {
        arr = [];
        docsByJournal.set(resolvedId, arr);
      }
      arr.push(doc);
    }

    const isCredit = doc.documentType === 'CUSTOMER_CREDIT_NOTE' || doc.documentType === 'VENDOR_CREDIT_NOTE';
    const residual = round2(doc.totalAmount - doc.amountPaid);
    if (
      !isCredit &&
      doc.status === 'POSTED' &&
      doc.paymentState !== 'PAID' &&
      residual > 0.005 &&
      doc.dueDate &&
      doc.dueDate < today
    ) {
      const daysOverdue = Math.max(1, Math.round((todayMs - parseIsoDay(doc.dueDate).getTime()) / DAY_MS));
      const jMeta = resolvedId ? journalById.get(resolvedId) : undefined;
      urgentCandidates.push({
        id: doc.id,
        documentNumber: doc.documentNumber,
        documentType: doc.documentType,
        partnerName: doc.partnerName,
        dueDate: doc.dueDate,
        daysOverdue,
        amountDue: fmt2(residual),
        journalId: resolvedId,
        journalCode: jMeta?.code ?? (isCustomer ? 'INV' : 'BILL'),
      });
    }
  }

  urgentCandidates.sort((a, b) => b.daysOverdue - a.daysOverdue || Number(b.amountDue) - Number(a.amountDue));

  // Group daily deltas by accountId
  const deltasByAccount = new Map<string, Map<string, number>>();
  for (const row of input.accountDailyDeltas) {
    let byDay = deltasByAccount.get(row.accountId);
    if (!byDay) {
      byDay = new Map();
      deltasByAccount.set(row.accountId, byDay);
    }
    const day = row.date.slice(0, 10);
    byDay.set(day, round2((byDay.get(day) ?? 0) + row.netDelta));
  }

  // Group statement lines by journalId
  const stmtsByJournal = new Map<string, DashboardStatementRecord[]>();
  let totalUnreconciledLines = 0;
  for (const st of input.statementLines) {
    if (st.status !== 'RECONCILED') totalUnreconciledLines += 1;
    let list = stmtsByJournal.get(st.journalId);
    if (!list) {
      list = [];
      stmtsByJournal.set(st.journalId, list);
    }
    list.push(st);
  }

  // Group payments by journalId
  const paysByJournal = new Map<string, DashboardPaymentRecord[]>();
  for (const p of input.recentPayments) {
    let list = paysByJournal.get(p.journalId);
    if (!list) {
      list = [];
      paysByJournal.set(p.journalId, list);
    }
    list.push(p);
  }

  let liquiditySum = 0;

  const sortedJournals = [...input.journals].sort(
    (a, b) => TYPE_PRIORITY[a.type] - TYPE_PRIORITY[b.type] || a.code.localeCompare(b.code),
  );

  const cards: InvoicingJournalCardDto[] = sortedJournals.map((j) => {
    const totalEntries = input.totalEntriesByJournal.get(j.id) ?? 0;
    const recent30 = input.recentEntriesByJournal.get(j.id) ?? { count: 0, debitVolume: 0 };
    const latestEntry = input.latestEntryByJournal.get(j.id) ?? null;
    const draftManual = input.draftManualByJournal.get(j.id) ?? 0;

    // Sales & Purchases calculations: keep regular Invoices/Bills distinct from Credit Notes/Refunds so every count & link matches its target list
    const { buckets, starts } = buildEmptyDueBuckets(today);
    const bucketSums = [0, 0, 0, 0, 0, 0];
    let draftCount = 0;
    let draftSum = 0;
    let creditNoteDraftCount = 0;
    let creditNoteDraftSum = 0;
    let unpaidCount = 0;
    let unpaidSum = 0;
    let lateCount = 0;
    let lateSum = 0;
    let toReviewCount = 0;
    let toReviewSum = 0;
    let creditNoteToReviewCount = 0;
    let creditNoteToReviewSum = 0;
    let creditNoteOpenCount = 0;
    let creditNoteOpenSum = 0;

    const jDocs = docsByJournal.get(j.id) ?? [];
    if (j.type === 'SALES' || j.type === 'PURCHASE') {
      for (const d of jDocs) {
        const isCredit = d.documentType === 'CUSTOMER_CREDIT_NOTE' || d.documentType === 'VENDOR_CREDIT_NOTE';
        const sign = isCredit ? -1 : 1;

        if (d.status === 'DRAFT') {
          if (isCredit) {
            creditNoteDraftCount += 1;
            creditNoteDraftSum += d.totalAmount;
          } else {
            draftCount += 1;
            draftSum += d.totalAmount;
          }
          continue;
        }
        if (d.status !== 'POSTED') continue;

        const residual = round2(d.totalAmount - d.amountPaid);
        if (!d.reviewed) {
          if (isCredit) {
            creditNoteToReviewCount += 1;
            creditNoteToReviewSum += d.totalAmount;
          } else {
            toReviewCount += 1;
            toReviewSum += d.totalAmount;
          }
        }

        if (d.paymentState !== 'PAID' && residual > 0.004) {
          const signedRes = sign * residual;
          if (isCredit) {
            creditNoteOpenCount += 1;
            creditNoteOpenSum += residual;
          } else {
            unpaidCount += 1;
            unpaidSum += residual;
          }

          const due = d.dueDate ? d.dueDate.slice(0, 10) : null;
          if (due && due < today && !isCredit) {
            lateCount += 1;
            lateSum += residual;
          }

          let bIdx = 5;
          if (due) {
            if (due < starts[0]) bIdx = 0;
            else if (due < starts[1]) bIdx = 1;
            else if (due < starts[2]) bIdx = 2;
            else if (due < starts[3]) bIdx = 3;
            else if (due < starts[4]) bIdx = 4;
            else bIdx = 5;
          }
          bucketSums[bIdx] = (bucketSums[bIdx] ?? 0) + signedRes;
          buckets[bIdx]!.count += 1;
          if (isCredit) buckets[bIdx]!.creditCount = (buckets[bIdx]!.creditCount ?? 0) + 1;
          else buckets[bIdx]!.regularCount = (buckets[bIdx]!.regularCount ?? 0) + 1;
        }
      }

      for (let i = 0; i < 6; i++) {
        buckets[i]!.amount = fmt2(bucketSums[i] ?? 0);
      }
    }

    // Bank / Cash / Credit calculations
    const isLiquidity = j.type === 'BANK' || j.type === 'CASH' || j.type === 'CREDIT';
    const rawGlBal = j.defaultAccountId ? (input.accountBalanceById.get(j.defaultAccountId) ?? 0) : 0;
    if (isLiquidity) liquiditySum += rawGlBal;

    const stmts = stmtsByJournal.get(j.id) ?? [];
    const hasStatements = stmts.length > 0;
    let stmtBalance = 0;
    let unreconciledCount = 0;
    let unreconciledSum = 0;
    for (const s of stmts) {
      stmtBalance += s.amount;
      if (s.status !== 'RECONCILED') {
        unreconciledCount += 1;
        unreconciledSum += Math.abs(s.amount) - Math.abs(s.reconciledAmount);
      }
    }

    const jPays = paysByJournal.get(j.id) ?? [];
    let paymentsNet30d = 0;
    let inProcessPaymentsCount = 0;
    for (const p of jPays) {
      if (p.status === 'DRAFT' || (p.status === 'POSTED' && !p.sentAt && p.direction === 'OUTBOUND')) {
        inProcessPaymentsCount += 1;
      }
      if (p.status === 'POSTED' && p.paymentDate.slice(0, 10) >= start30Iso) {
        paymentsNet30d += p.direction === 'INBOUND' ? p.amount : -p.amount;
      }
    }

    const balanceTrend = isLiquidity
      ? buildLiquidityBalanceTrend(
          today,
          rawGlBal,
          (j.defaultAccountId ? deltasByAccount.get(j.defaultAccountId) : undefined) ?? new Map(),
        )
      : [];

    const hasEntries =
      totalEntries > 0 ||
      jDocs.length > 0 ||
      stmts.length > 0 ||
      jPays.length > 0 ||
      draftManual > 0 ||
      Math.abs(rawGlBal) >= 0.005;

    return {
      id: j.id,
      code: j.code,
      name: j.name,
      type: j.type,
      defaultAccountId: j.defaultAccountId,
      defaultAccountCode: j.defaultAccountCode,
      defaultAccountName: j.defaultAccountName,
      bankAccountNumber: j.bankAccountNumber,
      bankFeeds: j.bankFeeds,
      aliasAddress: j.aliasName && input.aliasDomain ? `${j.aliasName}@${input.aliasDomain}` : null,
      isDefaultForType:
        (j.type === 'SALES' && j.id === defaultSalesId) || (j.type === 'PURCHASE' && j.id === defaultPurchaseId),
      hasEntries,
      entriesCount30d: recent30.count,
      draftCount,
      draftAmount: fmt2(draftSum),
      creditNoteDraftCount,
      creditNoteDraftAmount: fmt2(creditNoteDraftSum),
      unpaidCount,
      unpaidAmount: fmt2(unpaidSum),
      lateCount,
      lateAmount: fmt2(lateSum),
      toReviewCount,
      toReviewAmount: fmt2(toReviewSum),
      creditNoteToReviewCount,
      creditNoteToReviewAmount: fmt2(creditNoteToReviewSum),
      creditNoteOpenCount,
      creditNoteOpenAmount: fmt2(creditNoteOpenSum),
      dueBuckets: j.type === 'SALES' || j.type === 'PURCHASE' ? buckets : [],
      glBalance: fmt2(rawGlBal),
      lastStatementBalance: hasStatements ? fmt2(stmtBalance) : null,
      lastStatementDate: hasStatements ? stmts[0]!.transactionDate.slice(0, 10) : null,
      hasStatements,
      unreconciledCount,
      unreconciledAmount: fmt2(unreconciledSum),
      paymentsNet30d: fmt2(paymentsNet30d),
      inProcessPaymentsCount,
      balanceTrend,
      draftEntriesCount: draftManual,
      postedVolume30d: fmt2(recent30.debitVolume),
      lastEntryNumber: latestEntry?.entryNumber ?? null,
      lastEntryDate: latestEntry?.date ?? null,
    };
  });

  return {
    journals: cards,
    urgentDocuments: urgentCandidates.slice(0, 8),
    liquidityTotal: fmt2(liquiditySum),
    totalUnreconciledLines,
  };
}
