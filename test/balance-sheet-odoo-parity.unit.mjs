import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import {
  buildBalanceSheetTree,
  computeBalanceSheetGrowth,
  formatBalanceSheetAmount,
  roundingUnitLabel,
} from '../core-manifest/dist/index.js';
import { buildBalanceSheetPdf, buildBalanceSheetXlsx } from '../dist/modules/accounting/balance-sheet-export.js';

const sampleDto = {
  asOf: '2026-12-26',
  compareAsOf: '2025-12-26',
  journalIds: [],
  currencySymbol: 'Rp',
  unpostedEntriesCount: 2,
  assets: [],
  liabilities: [],
  equity: [],
  totalAssets: '54574.00',
  totalLiabilities: '5122.27',
  totalEquity: '49451.73',
  difference: '0.00',
  isBalanced: true,
  compareTotals: {
    totalAssets: '40000.00',
    totalLiabilities: '8000.00',
    totalEquity: '32000.00',
  },
  earnings: {
    currentYear: '49451.73',
    previousYears: '0.00',
    compareCurrentYear: '30000.00',
    comparePreviousYears: '2000.00',
  },
  accounts: [
    {
      accountId: 'acc-bank',
      code: '1020',
      name: 'Bank',
      bucket: 'BANK_CASH',
      amount: '4190.93',
      compareAmount: '3000.00',
      fiscalYearAmount: '1190.93',
      compareFiscalYearAmount: '3000.00',
    },
    {
      accountId: 'acc-ar',
      code: '1100',
      name: 'Account Receivable',
      bucket: 'RECEIVABLE',
      amount: '52074.00',
      compareAmount: '37000.00',
      fiscalYearAmount: '15074.00',
      compareFiscalYearAmount: '37000.00',
    },
    {
      accountId: 'acc-suspense',
      code: '1300',
      name: 'Bank Suspense Account',
      bucket: 'CURRENT_ASSETS',
      amount: '-1690.93',
      compareAmount: '0.00',
      fiscalYearAmount: '-1690.93',
      compareFiscalYearAmount: '0.00',
    },
    {
      accountId: 'acc-ap',
      code: '2100',
      name: 'Account Payable',
      bucket: 'PAYABLES',
      amount: '622.27',
      compareAmount: '1000.00',
      fiscalYearAmount: '-377.73',
      compareFiscalYearAmount: '1000.00',
    },
    {
      accountId: 'acc-ocl',
      code: '2310',
      name: 'PPN Keluaran',
      bucket: 'CURRENT_LIABILITIES',
      amount: '4500.00',
      compareAmount: '7000.00',
      fiscalYearAmount: '-2500.00',
      compareFiscalYearAmount: '7000.00',
    },
  ],
};

const companyHeader = {
  name: 'PT Nusa Craft Indonesia',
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

test('Odoo 19 Balance Sheet (US & Standard variants): hierarchy, folding, hide-0, comparison & rounding', () => {
  // Folded by default: foldable groups carry inline sums; unfolding expands accounts + Total row
  const usRows = buildBalanceSheetTree(sampleDto, { variant: 'us', unfolded: ['BA', 'REC', 'OCAS', 'AP'] });
  const byKey = new Map(usRows.map((r) => [r.key, r]));

  assert.equal(byKey.get('BA').amount, null, 'unfolded Bank and Cash header omits inline amount');
  assert.equal(byKey.get('total:BA').amount, 4190.93, 'Total Bank and Cash footer holds sum');
  assert.equal(byKey.get('OCL').amount, 4500, 'folded Other Current Liabilities keeps inline sum');
  assert.equal(byKey.has('total:OCL'), false, 'folded group has no separate Total row');
  assert.equal(byKey.get('total:TA').amount, 54574, 'Total Assets matches');
  assert.equal(byKey.get('total:LE').amount, 54574, 'Total Liabilities & Equity balances Total Assets');

  // Hide lines at 0 drops zero groups (Fixed Assets, Other Assets, Credit Cards, Long-term Liabilities, Equity)
  const hiddenZero = buildBalanceSheetTree(sampleDto, { variant: 'us', hideZero: true });
  const hiddenKeys = new Set(hiddenZero.map((r) => r.key));
  for (const zeroKey of ['FA', 'OA', 'CC', 'LTL', 'EQ_ACC']) {
    assert.equal(hiddenKeys.has(zeroKey), false, `${zeroKey} should be hidden when 0`);
  }
  assert.equal(hiddenKeys.has('total:TA'), true, 'Total Assets stays visible');

  // Standard Odoo 19 variant (`ASSETS`, `LIABILITIES`, `EQUITY`, `LIABILITIES + EQUITY`)
  const stdRows = buildBalanceSheetTree(sampleDto, { variant: 'standard', unfoldAll: true });
  const stdMap = new Map(stdRows.map((r) => [r.key, r]));
  assert.equal(stdMap.get('total:STD_TA').amount, 54574);
  assert.equal(stdMap.get('STD_LE').amount, 54574);

  // Liability growth flips colour: decrease in payable (622.27 vs 1000.00 = -37.8%) is positive (green)
  const apGrowth = computeBalanceSheetGrowth(622.27, 1000, false);
  assert.equal(apGrowth.text, '-37.8%');
  assert.equal(apGrowth.tone, 'positive');
  assert.equal(computeBalanceSheetGrowth(100, 0, true).text, 'n/a');

  // Rounding unit formatting mirrors Odoo 19 formatLang
  assert.equal(formatBalanceSheetAmount(52074.46, 'decimals'), '52,074.46');
  assert.equal(formatBalanceSheetAmount(52074.5, 'units'), '52,075');
  assert.equal(formatBalanceSheetAmount(52074, 'thousands'), '52');
  assert.equal(formatBalanceSheetAmount(52600000, 'millions'), '53');
  assert.equal(roundingUnitLabel('Rp', 'thousands').short, 'In KRp');
});

test('Odoo 19 Balance Sheet PDF & XLSX binary exports produce valid archives with report figures', async () => {
  const pdf = await buildBalanceSheetPdf(sampleDto, companyHeader, { variant: 'us', unfoldAll: true });
  assert.equal(pdf.subarray(0, 7).toString('ascii'), '%PDF-1.');
  assert.ok(pdf.toString('latin1').includes('%%EOF'), 'PDF ends cleanly with %%EOF');

  const xlsx = buildBalanceSheetXlsx(sampleDto, companyHeader, { variant: 'us', unfoldAll: true });
  assert.equal(xlsx.readUInt32LE(0), 0x04034b50, 'valid PKZIP local header');
  assert.equal(xlsx.readUInt32LE(xlsx.length - 22), 0x06054b50, 'valid PKZIP EOCD record');

  // Locate and inflate xl/worksheets/sheet1.xml inside the ZIP archive to verify worksheet contents
  const marker = Buffer.from('xl/worksheets/sheet1.xml', 'utf8');
  const namePos = xlsx.indexOf(marker);
  assert.ok(namePos >= 30, 'worksheet entry exists in XLSX archive');
  const localStart = namePos - 30;
  const compSize = xlsx.readUInt32LE(localStart + 18);
  const dataStart = namePos + marker.length;
  const xml = inflateRawSync(xlsx.subarray(dataStart, dataStart + compSize)).toString('utf8');

  assert.ok(xml.includes('Balance Sheet (US)'), 'title written to worksheet');
  assert.ok(xml.includes('Total Assets'), 'Total Assets row written');
  assert.ok(xml.includes('Total Liabilities &amp; Equity'), 'Total Liabilities & Equity row written');
  assert.ok(xml.includes('<v>54574</v>'), 'numeric balance written');
  assert.ok(xml.includes('unposted Journal Entries'), 'unposted entries note written');
});
