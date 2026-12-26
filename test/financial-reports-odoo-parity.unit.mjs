import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { buildProfitLossTree } from '../core-manifest/dist/index.js';
import {
  buildCashFlowPdf,
  buildCashFlowXlsx,
  buildGeneralLedgerPdf,
  buildGeneralLedgerXlsx,
  buildPartnerLedgerPdf,
  buildPartnerLedgerXlsx,
  buildProfitLossPdf,
  buildProfitLossXlsx,
  buildTrialBalancePdf,
  buildTrialBalanceXlsx,
} from '../dist/modules/accounting/balance-sheet-export.js';

const companyHeader = {
  name: 'PT Nusa Teknologi Mandiri',
  code: 'HQ',
  address: 'Jakarta',
  phone: null,
  email: null,
  npwp: '0123456789012345',
  isPkp: true,
  logo: null,
  receiptHeader: null,
  receiptFooter: null,
};

function extractWorksheetXml(xlsx) {
  assert.equal(xlsx.readUInt32LE(0), 0x04034b50, 'valid PKZIP local header');
  assert.equal(xlsx.readUInt32LE(xlsx.length - 22), 0x06054b50, 'valid PKZIP EOCD record');
  const marker = Buffer.from('xl/worksheets/sheet1.xml', 'utf8');
  const namePos = xlsx.indexOf(marker);
  assert.ok(namePos >= 30, 'worksheet entry exists in XLSX archive');
  const localStart = namePos - 30;
  const compSize = xlsx.readUInt32LE(localStart + 18);
  const dataStart = namePos + marker.length;
  return inflateRawSync(xlsx.subarray(dataStart, dataStart + compSize)).toString('utf8');
}

function assertValidPdf(pdf, label) {
  assert.equal(pdf.subarray(0, 7).toString('ascii'), '%PDF-1.', `${label} starts with %PDF-1.`);
  assert.ok(pdf.toString('latin1').includes('%%EOF'), `${label} ends cleanly with %%EOF`);
}

const samplePnl = {
  dateFrom: '2026-01-01',
  dateTo: '2026-12-31',
  compareFrom: '2025-01-01',
  compareTo: '2025-12-31',
  journalIds: [],
  currencySymbol: 'Rp',
  unpostedEntriesCount: 1,
  income: [],
  expense: [],
  totalIncome: '50074.00',
  totalExpense: '10622.27',
  compareTotalIncome: '40000.00',
  compareTotalExpense: '11000.00',
  netProfit: '39451.73',
  compareNetProfit: '29000.00',
  accounts: [
    {
      accountId: 'acc-rev',
      code: '4100',
      name: 'Product Sales',
      bucket: 'OPERATING_REVENUE',
      amount: '50074.00',
      compareAmount: '40000.00',
    },
    {
      accountId: 'acc-cos',
      code: '5100',
      name: 'Cost of Goods Sold',
      bucket: 'COST_OF_SALES',
      amount: '10000.00',
      compareAmount: '10000.00',
    },
    {
      accountId: 'acc-exp',
      code: '6100',
      name: 'Operating Expense',
      bucket: 'OPERATING_EXPENSE',
      amount: '622.27',
      compareAmount: '1000.00',
    },
  ],
};

test('Odoo 19 Profit and Loss (US & Standard): formulas, folding, search, hide-0 & expense growth tone', () => {
  const usFolded = buildProfitLossTree(samplePnl, { variant: 'us' });
  const byKey = new Map(usFolded.map((r) => [r.key, r]));

  assert.equal(byKey.get('INC').amount, 50074);
  assert.equal(byKey.get('COS').amount, 10000);
  assert.equal(byKey.get('GROSS_PROFIT').amount, 40074);
  assert.equal(byKey.get('EXP').amount, 622.27);
  assert.equal(byKey.get('NET_OP_INC').amount, 39451.73);
  assert.equal(byKey.get('NET_OTH_INC').amount, 0);
  assert.equal(byKey.get('NET_INC').amount, 39451.73);

  // Expense decrease (622.27 vs 1000.00 = -37.8%) is green/positive
  assert.equal(byKey.get('EXP').growth.text, '-37.8%');
  assert.equal(byKey.get('EXP').growth.tone, 'positive');

  // Revenue share % on Gross Profit: 40074 / 50074 = 80.0%
  assert.equal(byKey.get('GROSS_PROFIT').revenueSharePct, 80);

  // Unfolding expands account row + Total Income
  const unfolded = buildProfitLossTree(samplePnl, { variant: 'us', unfolded: ['INC'] });
  const uMap = new Map(unfolded.map((r) => [r.key, r]));
  assert.equal(uMap.get('INC').amount, null);
  assert.equal(uMap.get('acc:INC:acc-rev').amount, 50074);
  assert.equal(uMap.get('total:INC').amount, 50074);

  // Hide lines at 0 drops Other Income, Other Expense, and Net Other Income
  const hidden = buildProfitLossTree(samplePnl, { variant: 'us', hideZero: true });
  const hKeys = new Set(hidden.map((r) => r.key));
  assert.equal(hKeys.has('OINC'), false);
  assert.equal(hKeys.has('OEXP'), false);
  assert.equal(hKeys.has('NET_OTH_INC'), false);
  assert.equal(hKeys.has('NET_INC'), true);

  // Search auto-unfolds matching bucket
  const searched = buildProfitLossTree(samplePnl, { variant: 'us', search: '4100' });
  assert.ok(searched.some((r) => r.key === 'acc:INC:acc-rev'));

  // Standard Odoo 19 variant
  const std = buildProfitLossTree(samplePnl, { variant: 'standard', unfoldAll: true });
  const stdMap = new Map(std.map((r) => [r.key, r]));
  assert.equal(stdMap.get('STD_GROSS').amount, 40074);
  assert.equal(stdMap.get('STD_OPINC').amount, 39451.73);
  assert.equal(stdMap.get('STD_NET').amount, 39451.73);
});

test('Unified PDF & XLSX exports produce valid documents for P&L, Cash Flow, Trial Balance, General Ledger & Partner Ledger', async () => {
  // 1. Profit & Loss
  const pnlPdf = await buildProfitLossPdf(samplePnl, companyHeader, { variant: 'us', unfoldAll: true });
  assertValidPdf(pnlPdf, 'Profit & Loss PDF');
  const pnlXml = extractWorksheetXml(buildProfitLossXlsx(samplePnl, companyHeader, { variant: 'us', unfoldAll: true }));
  assert.ok(pnlXml.includes('Profit and Loss (US)'));
  assert.ok(pnlXml.includes('Gross Profit'));
  assert.ok(pnlXml.includes('Net Income'));

  // 2. Cash Flow Statement
  const sampleCf = {
    dateFrom: '2026-01-01',
    dateTo: '2026-12-31',
    journalIds: [],
    liquidityAccounts: [{ id: 'acc-bank', code: '1020', name: 'Bank' }],
    openingBalance: '10000.00',
    netIncrease: '25000.00',
    closingBalance: '35000.00',
    unexplainedDifference: '0.00',
    currencySymbol: 'Rp',
    unpostedEntriesCount: 0,
    sections: [
      {
        key: 'operating',
        label: 'Cash flows from operating activities',
        amount: '25000.00',
        lines: [
          {
            key: 'received_operating',
            label: 'Cash received from operating activities',
            amount: '25000.00',
            accounts: [{ accountId: 'acc-rev', code: '4100', name: 'Product Sales', amount: '25000.00' }],
          },
        ],
      },
    ],
    months: [],
    cashRatio: { cash: '35000.00', currentLiabilities: '5000.00', ratio: '7.00' },
  };
  assertValidPdf(await buildCashFlowPdf(sampleCf, companyHeader, { unfoldAll: true }), 'Cash Flow PDF');
  const cfXml = extractWorksheetXml(buildCashFlowXlsx(sampleCf, companyHeader, { unfoldAll: true }));
  assert.ok(cfXml.includes('Cash Flow Statement'));
  assert.ok(cfXml.includes('Cash and cash equivalents, closing balance'));
  assert.ok(cfXml.includes('<v>35000</v>'));

  // 3. Trial Balance (both 4-column Odoo 19 mode and 6-column split mode with comparison)
  const sampleTb = {
    dateFrom: '2026-12-01',
    dateTo: '2026-12-31',
    compareFrom: '2026-11-01',
    compareTo: '2026-11-30',
    journalIds: [],
    currencySymbol: 'Rp',
    unpostedEntriesCount: 1,
    isBalanced: true,
    rows: [
      {
        accountId: 'acc-bank',
        code: '1020',
        name: 'Bank',
        type: 'ASSET',
        isActive: true,
        openingDebit: '1575.00',
        openingCredit: '0.00',
        periodDebit: '10000.00',
        periodCredit: '2000.00',
        closingDebit: '9575.00',
        closingCredit: '0.00',
        initialBalance: '1575.00',
        endBalance: '9575.00',
        compareDebit: '500.00',
        compareCredit: '0.00',
      },
      {
        accountId: 'acc-rev',
        code: '4100',
        name: 'Sales',
        type: 'INCOME',
        isActive: true,
        openingDebit: '0.00',
        openingCredit: '1575.00',
        periodDebit: '0.00',
        periodCredit: '8000.00',
        closingDebit: '0.00',
        closingCredit: '9575.00',
        initialBalance: '-1575.00',
        endBalance: '-9575.00',
        compareDebit: '0.00',
        compareCredit: '500.00',
      },
    ],
    totals: {
      openingDebit: '1575.00',
      openingCredit: '1575.00',
      periodDebit: '10000.00',
      periodCredit: '10000.00',
      closingDebit: '9575.00',
      closingCredit: '9575.00',
    },
  };
  assertValidPdf(await buildTrialBalancePdf(sampleTb, companyHeader, { groupByType: true }), 'Trial Balance PDF');
  const tbXml = extractWorksheetXml(buildTrialBalanceXlsx(sampleTb, companyHeader, { splitColumns: false }));
  assert.ok(tbXml.includes('Trial Balance'));
  assert.ok(tbXml.includes('Initial Balance'));
  assert.ok(tbXml.includes('End Balance'));

  // 4. General Ledger
  const glInput = {
    dateFrom: '2026-12-01',
    dateTo: '2026-12-31',
    currencySymbol: 'Rp',
    unpostedEntriesCount: 0,
    journalLabel: 'All Journals',
    accounts: [
      {
        row: sampleTb.rows[0],
        unfolded: true,
        openingBalance: 1575,
        lines: [
          {
            entryLineId: 'l1',
            entryId: 'e1',
            entryNumber: 'BNK1/2026/0001',
            journalCode: 'BNK1',
            date: '2026-12-10T00:00:00.000Z',
            reference: 'INV/2026/0001',
            label: 'Customer payment',
            partnerName: 'PT Pelanggan Utama',
            debit: '8000.00',
            credit: '0.00',
            runningBalance: '9575.00',
            source: { kind: 'PAYMENT', id: 'p1' },
          },
        ],
      },
    ],
  };
  assertValidPdf(await buildGeneralLedgerPdf(glInput, companyHeader), 'General Ledger PDF');
  const glXml = extractWorksheetXml(buildGeneralLedgerXlsx(glInput, companyHeader));
  assert.ok(glXml.includes('Total General Ledger'));
  assert.ok(glXml.includes('BNK1/2026/0001'));

  // 5. Partner Ledger
  const samplePlg = {
    dateFrom: '2026-01-01',
    dateTo: '2026-12-31',
    side: 'ALL',
    currencySymbol: 'Rp',
    unpostedEntriesCount: 0,
    partners: [
      {
        partnerId: 'part-1',
        partnerName: 'PT Mitra Nusantara',
        openingBalance: '0.00',
        periodDebit: '15000.00',
        periodCredit: '10000.00',
        closingBalance: '5000.00',
        unreconciledCount: 1,
        overdueCount: 1,
        lines: [
          {
            entryLineId: 'pl1',
            entryId: 'pe1',
            entryNumber: 'INV/2026/0010',
            journalCode: 'INV',
            accountCode: '1100',
            accountName: 'Account Receivable',
            date: '2026-03-01',
            invoiceDate: '2026-03-01',
            dueDate: '2026-03-31',
            matchingNumber: 'A1',
            isReconciled: true,
            isOverdue: false,
            reference: 'INV/2026/0010',
            label: 'Consulting services',
            debit: '10000.00',
            credit: '0.00',
            runningBalance: '10000.00',
            source: { kind: 'INVOICE', id: 'inv-1' },
          },
          {
            entryLineId: 'pl2',
            entryId: 'pe2',
            entryNumber: 'PAY/2026/0004',
            journalCode: 'BNK1',
            accountCode: '1100',
            accountName: 'Account Receivable',
            date: '2026-03-15',
            invoiceDate: '2026-03-15',
            dueDate: null,
            matchingNumber: 'A1',
            isReconciled: true,
            isOverdue: false,
            reference: 'PAY/2026/0004',
            label: 'Bank receipt',
            debit: '0.00',
            credit: '10000.00',
            runningBalance: '0.00',
            source: { kind: 'PAYMENT', id: 'pay-1' },
          },
        ],
      },
    ],
    totals: {
      openingBalance: '0.00',
      periodDebit: '15000.00',
      periodCredit: '10000.00',
      closingBalance: '5000.00',
    },
  };
  assertValidPdf(await buildPartnerLedgerPdf(samplePlg, companyHeader, { unfoldAll: true }), 'Partner Ledger PDF');
  const plgXml = extractWorksheetXml(buildPartnerLedgerXlsx(samplePlg, companyHeader, { unfoldAll: true }));
  assert.ok(plgXml.includes('Total Partner Ledger'));
  assert.ok(plgXml.includes('PT Mitra Nusantara'));
  assert.ok(plgXml.includes('A1'));
});
