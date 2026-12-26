import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEmptyDueBuckets,
  buildInvoicingDashboardData,
  buildLiquidityBalanceTrend,
} from '../dist/modules/invoicing/invoicing-dashboard.js';

test('Odoo 19 Sales & Purchase journal cards: 6 weekly due buckets, null-journal fallback, credit-note netting & urgent docs', () => {
  // Saturday 2026-12-26 -> Monday of This Week = 2026-12-21; Last Week = 2026-12-14..20; Next Week = 28 Dec - 3 Jan; Week+2 = 4 - 10 Jan
  const { buckets, starts } = buildEmptyDueBuckets('2026-12-26');
  assert.deepEqual(starts, ['2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04', '2027-01-11']);
  assert.equal(buckets[0].label, 'Due');
  assert.equal(buckets[1].label, '14 – 20 Dec');
  assert.equal(buckets[2].label, 'This Week');
  assert.equal(buckets[3].label, '28 Dec – 3 Jan');
  assert.equal(buckets[4].label, '4 – 10 Jan');
  assert.equal(buckets[5].label, 'Not Due');

  const res = buildInvoicingDashboardData({
    todayIso: '2026-12-26',
    aliasDomain: 'mail.nusa.erp',
    journals: [
      {
        id: 'j-inv',
        code: 'INV',
        name: 'Customer Invoices',
        type: 'SALES',
        defaultAccountId: null,
        defaultAccountCode: null,
        defaultAccountName: null,
        bankAccountNumber: null,
        bankFeeds: 'UNDEFINED',
        aliasName: null,
      },
      {
        id: 'j-bill',
        code: 'BILL',
        name: 'Vendor Bills',
        type: 'PURCHASE',
        defaultAccountId: null,
        defaultAccountCode: null,
        defaultAccountName: null,
        bankAccountNumber: null,
        bankFeeds: 'UNDEFINED',
        aliasName: 'bills',
      },
    ],
    documents: [
      // Draft customer invoice (null journalId -> maps to default INV)
      {
        id: 'd1',
        documentNumber: null,
        documentType: 'CUSTOMER_INVOICE',
        status: 'DRAFT',
        paymentState: 'NOT_PAID',
        journalId: null,
        partnerName: 'PT Sinar Abadi',
        dueDate: '2026-12-30',
        totalAmount: 120,
        amountPaid: 0,
        reviewed: false,
      },
      // Overdue > 1 week ('Due' bucket 0): 2026-12-01
      {
        id: 'd2',
        documentNumber: 'INV/2026/0001',
        documentType: 'CUSTOMER_INVOICE',
        status: 'POSTED',
        paymentState: 'PARTIAL',
        journalId: null,
        partnerName: 'PT Mega Karya',
        dueDate: '2026-12-01',
        totalAmount: 40000,
        amountPaid: 2576,
        reviewed: true,
      },
      // Due This Week (bucket 2): 2026-12-24 (also overdue relative to 2026-12-26!)
      {
        id: 'd3',
        documentNumber: 'INV/2026/0002',
        documentType: 'CUSTOMER_INVOICE',
        status: 'POSTED',
        paymentState: 'NOT_PAID',
        journalId: 'j-inv',
        partnerName: 'PT Nusantara Jaya',
        dueDate: '2026-12-24',
        totalAmount: 5000,
        amountPaid: 0,
        reviewed: false,
      },
      // Far future ('Not Due' bucket 5): 2027-02-01
      {
        id: 'd4',
        documentNumber: 'INV/2026/0003',
        documentType: 'CUSTOMER_INVOICE',
        status: 'POSTED',
        paymentState: 'NOT_PAID',
        journalId: 'j-inv',
        partnerName: 'PT Cakrawala',
        dueDate: '2027-02-01',
        totalAmount: 31750,
        amountPaid: 0,
        reviewed: true,
      },
      // Open customer credit note (nets against unpaidAmount and bucket 5)
      {
        id: 'd5',
        documentNumber: 'RINV/2026/0001',
        documentType: 'CUSTOMER_CREDIT_NOTE',
        status: 'POSTED',
        paymentState: 'NOT_PAID',
        journalId: null,
        partnerName: 'PT Cakrawala',
        dueDate: '2027-02-05',
        totalAmount: 1750,
        amountPaid: 0,
        reviewed: true,
      },
      // Vendor bill due This Week
      {
        id: 'b1',
        documentNumber: 'BILL/2026/0011',
        documentType: 'VENDOR_BILL',
        status: 'POSTED',
        paymentState: 'NOT_PAID',
        journalId: null,
        partnerName: 'CV Sumber Makmur',
        dueDate: '2026-12-25',
        totalAmount: 622.27,
        amountPaid: 0,
        reviewed: true,
      },
      // Draft vendor refund (VENDOR_CREDIT_NOTE): must populate creditNoteDraftCount, NOT regular bill draftCount!
      {
        id: 'b2',
        documentNumber: null,
        documentType: 'VENDOR_CREDIT_NOTE',
        status: 'DRAFT',
        paymentState: 'NOT_PAID',
        journalId: null,
        partnerName: 'CV Sumber Makmur',
        dueDate: '2026-12-30',
        totalAmount: 5583000,
        amountPaid: 0,
        reviewed: false,
      },
    ],
    totalEntriesByJournal: new Map(),
    recentEntriesByJournal: new Map(),
    latestEntryByJournal: new Map(),
    draftManualByJournal: new Map(),
    accountBalanceById: new Map(),
    accountDailyDeltas: [],
    statementLines: [],
    recentPayments: [],
  });

  const sales = res.journals.find((j) => j.id === 'j-inv');
  assert.equal(sales.draftCount, 1);
  assert.equal(sales.draftAmount, '120.00');
  assert.equal(sales.creditNoteDraftCount, 0);
  assert.equal(sales.unpaidCount, 3, 'counts unpaid regular invoices');
  // Unpaid regular invoices = 37424 + 5000 + 31750 = 74174.00 (matches Customer Invoices ?due=OPEN list total!)
  assert.equal(sales.unpaidAmount, '74174.00');
  // Late (< 2026-12-26) = d2 (37424) + d3 (5000) = 42424.00 across 2 invoices
  assert.equal(sales.lateCount, 2);
  assert.equal(sales.lateAmount, '42424.00');
  assert.equal(sales.toReviewCount, 1);
  assert.equal(sales.toReviewAmount, '5000.00');
  assert.equal(sales.creditNoteOpenCount, 1);
  assert.equal(sales.creditNoteOpenAmount, '1750.00');
  assert.equal(sales.dueBuckets[0].amount, '37424.00');
  assert.equal(sales.dueBuckets[2].amount, '5000.00');
  assert.equal(sales.dueBuckets[5].amount, '30000.00', '31750 - 1750 credit note in Not Due bucket');

  const purch = res.journals.find((j) => j.id === 'j-bill');
  assert.equal(purch.aliasAddress, 'bills@mail.nusa.erp');
  assert.equal(purch.draftCount, 0, 'regular Vendor Bills draftCount stays 0');
  assert.equal(purch.creditNoteDraftCount, 1, 'draft VENDOR_CREDIT_NOTE tracked in creditNoteDraftCount');
  assert.equal(purch.creditNoteDraftAmount, '5583000.00');
  assert.equal(purch.unpaidCount, 1);
  assert.equal(purch.unpaidAmount, '622.27');
  assert.equal(purch.dueBuckets[2].amount, '622.27');

  // Urgent documents sorted by daysOverdue descending (d2: 25d late, d3: 2d late, b1: 1d late)
  assert.deepEqual(
    res.urgentDocuments.map((u) => [u.documentNumber, u.daysOverdue]),
    [
      ['INV/2026/0001', 25],
      ['INV/2026/0002', 2],
      ['BILL/2026/0011', 1],
    ],
  );
});

test('Odoo 19 Bank, Cash & Miscellaneous journal cards: 30-day backward running balance, statements & unconfigured bank', () => {
  // Current balance on 2026-12-26 is 6793.93; +2000 arrived on 2026-12-20 and -500 left on 2026-12-10
  // -> 30 days ago (2026-11-26) opening balance must be 6793.93 - 2000 - (-500) = 5293.93!
  const trend = buildLiquidityBalanceTrend(
    '2026-12-26',
    6793.93,
    new Map([
      ['2026-12-10', -500],
      ['2026-12-20', 2000],
    ]),
  );
  assert.equal(trend[0].date, '2026-11-26');
  assert.equal(trend[0].balance, 5293.93);
  assert.equal(trend.find((p) => p.date === '2026-12-10').balance, 4793.93);
  assert.equal(trend.find((p) => p.date === '2026-12-20').balance, 6793.93);
  assert.equal(trend[trend.length - 1].date, '2026-12-26');
  assert.equal(trend[trend.length - 1].balance, 6793.93);

  const res = buildInvoicingDashboardData({
    todayIso: '2026-12-26',
    aliasDomain: null,
    journals: [
      {
        id: 'j-bnk',
        code: 'BNK1',
        name: 'Bank BCA',
        type: 'BANK',
        defaultAccountId: 'acc-1020',
        defaultAccountCode: '1020',
        defaultAccountName: 'Bank',
        bankAccountNumber: '01498887766',
        bankFeeds: 'MANUAL',
        aliasName: null,
      },
      {
        id: 'j-bnk2',
        code: 'BNK2',
        name: 'Unconfigured Bank',
        type: 'BANK',
        defaultAccountId: 'acc-1021',
        defaultAccountCode: '1021',
        defaultAccountName: 'Bank 2',
        bankAccountNumber: null,
        bankFeeds: 'UNDEFINED',
        aliasName: null,
      },
      {
        id: 'j-misc',
        code: 'MISC',
        name: 'Miscellaneous Operations',
        type: 'GENERAL',
        defaultAccountId: null,
        defaultAccountCode: null,
        defaultAccountName: null,
        bankAccountNumber: null,
        bankFeeds: 'UNDEFINED',
        aliasName: null,
      },
    ],
    documents: [],
    totalEntriesByJournal: new Map([
      ['j-bnk', 4],
      ['j-misc', 2],
    ]),
    recentEntriesByJournal: new Map([['j-misc', { count: 2, debitVolume: 1500000 }]]),
    latestEntryByJournal: new Map([['j-misc', { entryNumber: 'MISC/2026/0002', date: '2026-12-22' }]]),
    draftManualByJournal: new Map([['j-misc', 3]]),
    accountBalanceById: new Map([['acc-1020', 6793.93]]),
    accountDailyDeltas: [{ accountId: 'acc-1020', date: '2026-12-20', netDelta: 2000 }],
    statementLines: [
      { journalId: 'j-bnk', transactionDate: '2026-12-21', amount: 7000, reconciledAmount: 7000, status: 'RECONCILED' },
      { journalId: 'j-bnk', transactionDate: '2026-12-25', amount: -322, reconciledAmount: 0, status: 'UNRECONCILED' },
    ],
    recentPayments: [
      { journalId: 'j-bnk', direction: 'OUTBOUND', status: 'POSTED', sentAt: null, paymentDate: '2026-12-23', amount: 18375 },
    ],
  });

  assert.equal(res.liquidityTotal, '6793.93');
  assert.equal(res.totalUnreconciledLines, 1);

  const bnk = res.journals.find((j) => j.id === 'j-bnk');
  assert.equal(bnk.hasEntries, true);
  assert.equal(bnk.glBalance, '6793.93');
  assert.equal(bnk.lastStatementBalance, '6678.00');
  assert.equal(bnk.unreconciledCount, 1);
  assert.equal(bnk.unreconciledAmount, '322.00');
  assert.equal(bnk.paymentsNet30d, '-18375.00');
  assert.equal(bnk.inProcessPaymentsCount, 1);

  const bnk2 = res.journals.find((j) => j.id === 'j-bnk2');
  assert.equal(bnk2.hasEntries, false, 'empty unconfigured bank triggers setup card');

  const misc = res.journals.find((j) => j.id === 'j-misc');
  assert.equal(misc.draftEntriesCount, 3);
  assert.equal(misc.entriesCount30d, 2);
  assert.equal(misc.postedVolume30d, '1500000.00');
  assert.equal(misc.lastEntryNumber, 'MISC/2026/0002');
});
