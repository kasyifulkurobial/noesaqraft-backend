// Invoicing > Reporting: tax report (also a tax due on payment), invoice analysis, executive summary, and every
// report working with the Accounting app switched off. Needs a running API on an isolated *_test database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const API = process.env.API_URL || 'http://localhost:4000/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) throw new Error('invoicing-reporting.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
const TAG = randomUUID().slice(0, 6);

const api = async (method, path, token, body) => {
  const res = await fetch(`${API}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const ok = (res, what) => {
  assert.ok(res.status < 300, `${what}: ${res.status} ${JSON.stringify(res.data)}`);
  return res.data;
};

test('invoicing reports', async (t) => {
  const login = async (email, password) => ok(await api('POST', '/auth/login', null, { email, password }), 'login').token;
  const admin = await login('admin@nusa.erp', 'Admin123!');
  const A = (method, path, body) => api(method, path, admin, body);
  const get = async (path) => ok(await A('GET', path), path);

  const customer = ok(await A('POST', '/contacts', { name: `Report ${TAG}`, type: 'COMPANY', isCustomer: true }), 'customer');
  const vat = (await get('/taxes')).find((c) => c.code === 'PPN12-K').id;
  const invoice = async () => {
    const draft = ok(await A('POST', '/invoicing/invoices', { documentType: 'CUSTOMER_INVOICE', partnerId: customer.id, lines: [{ description: `Jasa ${TAG}`, quantity: 1, unitPrice: 1000000, taxCodeId: vat }] }), 'draft');
    return ok(await A('POST', `/invoicing/invoices/${draft.id}/post`, { version: draft.version }), 'post');
  };
  const sales = async () => {
    const section = (await get('/accounting/reports/tax')).sections.find((s) => s.key === 'SALES');
    return { base: Number(section.totalBase), tax: Number(section.totalTax) };
  };
  const figure = async (key) => Number((await get('/accounting/reports/executive-summary')).sections.flatMap((s) => s.rows).find((r) => r.key === key).value);
  const minus = (a, b) => ({ base: Math.round((a.base - b.base) * 100) / 100, tax: Math.round((a.tax - b.tax) * 100) / 100 });

  await t.test('a posted invoice reaches the tax report, the analysis and the summary', async () => {
    const [before, revenue, receivables] = [await sales(), await figure('revenue'), await figure('receivables')];
    const inv = await invoice();
    const added = minus(await sales(), before);
    assert.equal(added.tax, Number(inv.taxTotal));
    assert.ok(added.base > 0);
    const rows = (await get('/accounting/reports/invoice-analysis?groupBy=PARTNER')).rows.filter((r) => r.key === customer.id);
    assert.deepEqual(rows.map((r) => [r.untaxed, r.total, r.quantity]), [[1000000, Number(inv.totalAmount), 1]]);
    assert.equal((await figure('revenue')) - revenue, 1000000);
    assert.equal((await figure('receivables')) - receivables, Number(inv.totalAmount));
    for (const g of ['PRODUCT', 'CATEGORY', 'SALESPERSON']) await get(`/accounting/reports/invoice-analysis?groupBy=${g}`);
  });

  await t.test('a tax due on payment is reported by the share paid', async () => {
    const accounts = await get('/invoicing/accounts');
    const transition = accounts.find((a) => a.type === 'EXPENSE' && a.isActive);
    ok(await A('PATCH', `/taxes/${vat}`, { exigibility: 'ON_PAYMENT', cashBasisAccountId: transition.id }), 'cash basis');
    try {
      const before = await sales();
      const inv = await invoice();
      assert.deepEqual(minus(await sales(), before), { base: 0, tax: 0 }, 'nothing before payment');
      const bank = (await get('/invoicing/journals')).find((j) => j.type === 'BANK' && j.isActive);
      const half = Number(inv.totalAmount) / 2;
      const payment = ok(await A('POST', '/invoicing/payments', { idempotencyKey: randomUUID(), journalId: bank.id, method: 'BANK_TRANSFER', allocations: [{ invoiceId: inv.id, amount: half }] }), 'pay half');
      assert.equal(minus(await sales(), before).tax, Number(inv.taxTotal) / 2);
      ok(await A('POST', `/invoicing/payments/${payment.id}/cancel`, { reason: 'test', version: payment.version }), 'cancel payment');
      assert.deepEqual(minus(await sales(), before), { base: 0, tax: 0 }, 'back to nothing');
    } finally {
      ok(await A('PATCH', `/taxes/${vat}`, { exigibility: 'ON_INVOICE' }), 'restore');
    }
  });

  await t.test('Odoo 19 balance sheet supports comparison, journal filter, unposted count and PDF/XLSX export', async () => {
    const journals = await get('/invoicing/journals');
    const salesJournal = journals.find((j) => j.type === 'SALES' && j.isActive);
    const draft = ok(
      await A('POST', '/invoicing/invoices', {
        documentType: 'CUSTOMER_INVOICE',
        partnerId: customer.id,
        lines: [{ description: `Draft ${TAG}`, quantity: 1, unitPrice: 250000 }],
      }),
      'draft for unposted warning',
    );
    try {
      const bs = await get(`/accounting/reports/balance-sheet?asOf=2030-12-31&compareAsOf=2020-12-31&journalIds=${salesJournal.id}`);
      assert.equal(bs.isBalanced, true);
      assert.equal(bs.compareAsOf, '2020-12-31');
      assert.deepEqual(bs.journalIds, [salesJournal.id]);
      assert.ok(bs.unpostedEntriesCount >= 1, 'draft invoice counted in unpostedEntriesCount');
      assert.ok(Array.isArray(bs.accounts) && bs.accounts.some((a) => a.bucket === 'RECEIVABLE'));

      const pdfRes = await fetch(`${API}/accounting/reports/balance-sheet/export?format=pdf&asOf=2030-12-31&variant=us&unfoldAll=true`, {
        headers: { Authorization: `Bearer ${admin}` },
      });
      assert.equal(pdfRes.status, 200);
      assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
      const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
      assert.equal(pdfBytes.subarray(0, 7).toString('ascii'), '%PDF-1.');

      const xlsxRes = await fetch(`${API}/accounting/reports/balance-sheet/export?format=xlsx&asOf=2030-12-31&variant=standard`, {
        headers: { Authorization: `Bearer ${admin}` },
      });
      assert.equal(xlsxRes.status, 200);
      const xlsxBytes = Buffer.from(await xlsxRes.arrayBuffer());
      assert.equal(xlsxBytes.readUInt32LE(0), 0x04034b50);

      // Profit & Loss, Cash Flow, Trial Balance, General Ledger & Partner Ledger Odoo 19 parity + PDF/XLSX exports
      const pl = await get(`/accounting/reports/profit-loss?dateFrom=2026-01-01&dateTo=2030-12-31&compareFrom=2020-01-01&compareTo=2020-12-31&journalIds=${salesJournal.id}`);
      assert.ok(Array.isArray(pl.accounts) && pl.summary, 'P&L returns accounts and margin summary');
      assert.equal(pl.compareFrom, '2020-01-01');

      const tb = await get(`/accounting/reports/trial-balance?dateFrom=2026-01-01&dateTo=2030-12-31&compareFrom=2020-01-01&compareTo=2020-12-31&journalIds=${salesJournal.id}`);
      assert.equal(tb.isBalanced, true);
      assert.ok(tb.rows.every((r) => typeof r.initialBalance === 'string' && typeof r.endBalance === 'string'));

      const plg = await get(`/accounting/reports/partner-ledger?dateFrom=2026-01-01&dateTo=2030-12-31&partnerIds=${customer.id}&unreconciled=true`);
      assert.ok(Array.isArray(plg.partners));

      const aged = await get(`/accounting/reports/aged-balances?side=CUSTOMER&asOf=2030-12-31&basedOn=DUE_DATE&interval=15&partnerIds=${customer.id}`);
      assert.deepEqual(aged.bucketLabels, ['At Date', '1-15', '16-30', '31-45', '46-60', 'Older']);
      assert.ok(Array.isArray(aged.rows));

      const txCmp = await get('/accounting/reports/tax?dateFrom=2026-01-01&dateTo=2030-12-31&compareFrom=2020-01-01&compareTo=2020-12-31');
      assert.equal(txCmp.compareFrom, '2020-01-01');
      assert.ok(typeof txCmp.compareNetVat === 'string');

      const iaExt = await get('/accounting/reports/invoice-analysis?groupBy=STATUS&statusFilter=ALL&docKind=ALL');
      assert.ok(Array.isArray(iaExt.rows));

      const exCmp = await get('/accounting/reports/executive-summary?dateFrom=2026-01-01&dateTo=2030-12-31&compareFrom=2020-01-01&compareTo=2020-12-31');
      assert.equal(exCmp.compareFrom, '2020-01-01');

      const dash = await get('/invoicing/overview');
      assert.ok(Array.isArray(dash.journals) && dash.journals.length >= 4, 'Odoo 19 journal kanban cards returned');
      const salesCard = dash.journals.find((j) => j.type === 'SALES');
      assert.ok(salesCard && salesCard.dueBuckets.length === 6, 'Sales card carries 6 weekly due buckets');
      const bankCard = dash.journals.find((j) => j.type === 'BANK');
      assert.ok(bankCard && bankCard.balanceTrend.length >= 2, 'Bank card carries 30-day running balance trend');
      await get(`/invoicing/invoices?documentType=CUSTOMER_INVOICE&journalId=${salesCard.id}`);

      for (const ep of [
        '/accounting/reports/profit-loss/export?format=pdf&dateFrom=2026-01-01&dateTo=2030-12-31&variant=us',
        '/accounting/reports/profit-loss/export?format=xlsx&dateFrom=2026-01-01&dateTo=2030-12-31&variant=standard',
        '/accounting/reports/cash-flow/export?format=pdf&dateFrom=2026-01-01&dateTo=2030-12-31',
        '/accounting/reports/cash-flow/export?format=xlsx&dateFrom=2026-01-01&dateTo=2030-12-31',
        '/accounting/reports/trial-balance/export?format=pdf&dateFrom=2026-01-01&dateTo=2030-12-31',
        '/accounting/reports/trial-balance/export?format=xlsx&dateFrom=2026-01-01&dateTo=2030-12-31',
        '/accounting/reports/general-ledger/export?format=pdf&dateFrom=2026-01-01&dateTo=2030-12-31&unfoldAll=true',
        '/accounting/reports/general-ledger/export?format=xlsx&dateFrom=2026-01-01&dateTo=2030-12-31',
        '/accounting/reports/partner-ledger/export?format=pdf&dateFrom=2026-01-01&dateTo=2030-12-31&unfoldAll=true',
        '/accounting/reports/partner-ledger/export?format=xlsx&dateFrom=2026-01-01&dateTo=2030-12-31',
        '/accounting/reports/aged-balances/export?format=pdf&side=CUSTOMER&asOf=2030-12-31&unfoldAll=true&showAccount=true',
        '/accounting/reports/aged-balances/export?format=xlsx&side=VENDOR&asOf=2030-12-31&interval=15',
        '/accounting/reports/tax/export?format=pdf&dateFrom=2026-01-01&dateTo=2030-12-31&grouping=tax_account&unfoldAll=true',
        '/accounting/reports/tax/export?format=xlsx&dateFrom=2026-01-01&dateTo=2030-12-31&grouping=account_tax&compareFrom=2020-01-01&compareTo=2020-12-31',
        '/accounting/reports/invoice-analysis/export?format=pdf&dateFrom=2026-01-01&dateTo=2030-12-31&measure=margin',
        '/accounting/reports/invoice-analysis/export?format=xlsx&dateFrom=2026-01-01&dateTo=2030-12-31&measure=averagePrice',
        '/accounting/reports/executive-summary/export?format=pdf&dateFrom=2026-01-01&dateTo=2030-12-31',
        '/accounting/reports/executive-summary/export?format=xlsx&dateFrom=2026-01-01&dateTo=2030-12-31&compare=true&compareFrom=2020-01-01&compareTo=2020-12-31',
      ]) {
        const expRes = await fetch(`${API}${ep}`, { headers: { Authorization: `Bearer ${admin}` } });
        assert.equal(expRes.status, 200, ep);
        const bytes = Buffer.from(await expRes.arrayBuffer());
        if (ep.includes('format=pdf')) assert.equal(bytes.subarray(0, 7).toString('ascii'), '%PDF-1.', ep);
        else assert.equal(bytes.readUInt32LE(0), 0x04034b50, ep);
      }
    } finally {
      await A('DELETE', `/invoicing/invoices/${draft.id}`);
    }
  });

  await t.test('every report works without the Accounting app; staff see none', async () => {
    const staff = await login('staff@nusa.erp', 'Staff123!');
    assert.equal((await api('GET', '/accounting/reports/tax', staff)).status, 403);
    const account = (await get('/accounting/reports/trial-balance')).rows[0];
    const chain = ['retail', 'restaurant', 'pos', 'accounting'];
    for (const m of chain) ok(await A('POST', `/modules/${m}/disable`), `disable ${m}`);
    try {
      assert.equal((await A('GET', '/accounting/accounts')).status, 403, 'accounting itself stays closed');
      for (const path of ['balance-sheet', 'profit-loss', 'cash-flow', 'trial-balance', 'partner-ledger', 'aged-balances?side=CUSTOMER', 'aged-balances?side=VENDOR', 'tax', 'invoice-analysis', 'executive-summary']) await get(`/accounting/reports/${path}`);
      await get(`/accounting/ledger?accountId=${account.accountId}`);
      const menu = JSON.stringify(await get('/modules/navigation'));
      for (const path of ['balance-sheet', 'profit-loss', 'cash-flow', 'trial-balance', 'general-ledger', 'partner-ledger', 'aged-receivable', 'aged-payable', 'tax', 'invoice-analysis', 'executive-summary']) assert.ok(menu.includes(`/invoicing/reports/${path}`), path);
    } finally {
      for (const m of [...chain].reverse()) ok(await A('POST', `/modules/${m}/enable`), `enable ${m}`);
    }
  });
});
