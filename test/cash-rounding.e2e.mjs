// Cash Roundings (Odoo account.cash.rounding): the math, the configuration rules, invoice totals and the journal entries.
// Needs a running API, a built core-manifest and DATABASE_URL pointing to an isolated *_test database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const { cashRoundingDifference: diff } = require('../core-manifest/dist/index.js');

const BASE = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) throw new Error('cash-rounding.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');

const api = async (method, p, token, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const login = async (email, password) => (await api('POST', '/auth/login', null, { email, password })).data.token;
const ok = (r, what) => {
  assert.ok(r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};

test('cash rounding difference', () => {
  assert.equal(diff('12345', 100, 'UP'), '55.00');
  assert.equal(diff('12345', 100, 'DOWN'), '-45.00');
  assert.equal(diff('12345', 100, 'HALF-UP'), '-45.00');
  assert.equal(diff('12350', 100, 'HALF-UP'), '50.00');
  assert.equal(diff('12300', 100, 'UP'), '0.00');
  assert.equal(diff('10.02', '0.05', 'UP'), '0.03');
});

test('cash roundings on documents', async (t) => {
  const prisma = new PrismaClient();
  t.after(() => prisma.$disconnect());
  const admin = await login('admin@nusa.erp', 'Admin123!');
  const staff = await login('staff@nusa.erp', 'Staff123!');
  const A = (method, p, body) => api(method, p, admin, body);

  const accounts = ok(await A('GET', '/invoicing/accounts'), 'accounts');
  const account = (role) => accounts.find((a) => a.role === role);
  const gain = account('CASH_ROUNDING').id;
  const loss = account('PURCHASE_EXPENSE').id;
  const code = (role) => account(role).code;
  const partner = ok(await A('POST', '/contacts', { name: `Rounding ${Date.now()}`, type: 'COMPANY', isCustomer: true, isVendor: true }), 'partner');

  const make = async (name, over = {}) => ok(await A('POST', '/invoicing/cash-roundings', { name, rounding: 100, strategy: 'add_invoice_line', method: 'UP', profitAccountId: gain, lossAccountId: loss, ...over }), name);
  const up = await make('Up 100');
  const down = await make('Down 100', { method: 'DOWN' });
  const onTax = await make('On tax', { strategy: 'biggest_tax', profitAccountId: null, lossAccountId: null });

  const draft = async (cashRoundingId, over = {}) =>
    ok(await A('POST', '/invoicing/invoices', { documentType: 'CUSTOMER_INVOICE', partnerId: partner.id, cashRoundingId, lines: [{ description: 'Jasa', quantity: 1, unitPrice: 12345 }], ...over }), 'invoice');
  const post = async (doc) => ok(await A('POST', `/invoicing/invoices/${doc.id}/post`, { version: doc.version }), 'post');
  /** Signed amount (debit − credit) per account code of the posting entry */
  const entry = (doc) => {
    const out = {};
    for (const l of doc.journalEntries[0].lines) out[l.accountCode] = (out[l.accountCode] ?? 0) + Number(l.debit) - Number(l.credit);
    assert.equal(Object.values(out).reduce((a, b) => a + b, 0), 0, 'balanced');
    return out;
  };

  await t.test('configuration is validated and staff cannot write', async () => {
    const body = { name: 'x', rounding: 100, strategy: 'add_invoice_line', method: 'UP', profitAccountId: gain, lossAccountId: loss };
    for (const over of [{ rounding: 0 }, { profitAccountId: null }, { profitAccountId: account('RECEIVABLE').id }, { strategy: 'other' }, { name: '   ' }]) {
      assert.equal((await A('POST', '/invoicing/cash-roundings', { ...body, ...over })).status, 400, JSON.stringify(over));
    }
    assert.equal((await api('POST', '/invoicing/cash-roundings', staff, body)).status, 403);
    assert.equal(onTax.profitAccountId, null);
    assert.equal(up.profitAccountName.startsWith(code('CASH_ROUNDING')), true);
  });

  await t.test('rounding line: up is a gain, down is a loss', async () => {
    const a = await draft(up.id);
    assert.deepEqual([a.totalAmount, a.cashRoundingAmount, a.untaxedTotal, a.cashRoundingName], ['12400.00', '55.00', '12345.00', 'Up 100']);
    const posted = await post(a);
    assert.deepEqual(entry(posted), { [code('RECEIVABLE')]: 12400, [code('SALES_REVENUE')]: -12345, [code('CASH_ROUNDING')]: -55 });

    const b = await post(await draft(down.id));
    assert.equal(b.totalAmount, '12300.00');
    assert.deepEqual(entry(b), { [code('RECEIVABLE')]: 12300, [code('SALES_REVENUE')]: -12345, [code('PURCHASE_EXPENSE')]: 45 });

    const bill = await post(await draft(up.id, { documentType: 'VENDOR_BILL' }));
    assert.equal(entry(bill)[code('PURCHASE_EXPENSE')] >= 55, true, 'paying more on a bill is a loss');
    assert.equal(entry(bill)[code('PAYABLE')], -12400);
    assert.equal((await A('GET', `/invoicing/invoices/${bill.id}/pdf`)).status, 200);
  });

  await t.test('editing the draft works the rounding out again', async () => {
    let d = await draft(up.id);
    d = ok(await A('PUT', `/invoicing/invoices/${d.id}`, { version: d.version, lines: [{ description: 'Jasa', quantity: 2, unitPrice: 12345 }] }), 'lines');
    assert.deepEqual([d.totalAmount, d.cashRoundingAmount], ['24700.00', '10.00']);
    d = ok(await A('PUT', `/invoicing/invoices/${d.id}`, { version: d.version, cashRoundingId: down.id }), 'method only');
    assert.deepEqual([d.totalAmount, d.cashRoundingAmount], ['24600.00', '-90.00']);
    d = ok(await A('PUT', `/invoicing/invoices/${d.id}`, { version: d.version, cashRoundingId: null }), 'removed');
    assert.deepEqual([d.totalAmount, d.cashRoundingAmount, d.cashRoundingId], ['24690.00', '0.00', null]);
  });

  await t.test('modify tax amount: the difference goes into the PPN; nothing without a tax', async (t) => {
    const none = await draft(onTax.id);
    assert.deepEqual([none.totalAmount, none.cashRoundingAmount], ['12345.00', '0.00']);

    // Only a PKP company may use PPN; put back afterwards so later suites see the company they expect
    const companies = await prisma.company.findMany({ select: { id: true, isPkp: true } });
    t.after(async () => {
      for (const c of companies) await prisma.company.update({ where: { id: c.id }, data: { isPkp: c.isPkp } });
    });
    await prisma.company.updateMany({ data: { isPkp: true } });
    const tax = ok(await A('GET', '/taxes?scope=SALE'), 'taxes').find((c) => c.isActive && !c.priceIncluded && Number(c.rate) > 0);
    const d = await draft(onTax.id, { lines: [{ description: 'Jasa', quantity: 1, unitPrice: 12345, taxCodeId: tax.id }] });
    const lineTax = Number(d.lines[0].taxAmount);
    assert.equal(Number(d.totalAmount) % 100, 0);
    assert.equal(Number(d.taxTotal), lineTax + Number(d.cashRoundingAmount));
    assert.equal(d.untaxedTotal, '12345.00');
    const lines = entry(await post(d));
    assert.equal(lines[code('VAT_OUTPUT')], -Number(d.taxTotal));
    assert.equal(lines[code('RECEIVABLE')], Number(d.totalAmount));
  });

  await t.test('a full credit note takes the rounding back and settles the invoice', async () => {
    const inv = await post(await draft(up.id));
    const made = ok(await A('POST', `/invoicing/invoices/${inv.id}/credit-note`), 'credit note');
    const cn = ok(await A('GET', `/invoicing/invoices/${made.invoice.id}`), 'get');
    assert.deepEqual([cn.totalAmount, cn.cashRoundingAmount], ['12400.00', '55.00']);
    assert.deepEqual(entry(await post(cn)), { [code('RECEIVABLE')]: -12400, [code('SALES_REVENUE')]: 12345, [code('CASH_ROUNDING')]: 55 });
    assert.equal(ok(await A('GET', `/invoicing/invoices/${inv.id}`), 'origin').amountDue, '0.00');
  });

  await t.test('a used rounding stays; an unused one can be deleted', async () => {
    assert.equal((await A('DELETE', `/invoicing/cash-roundings/${up.id}`)).status, 400);
    const spare = await make('Spare');
    assert.equal((await api('DELETE', `/invoicing/cash-roundings/${spare.id}`, staff)).status, 403);
    ok(await A('DELETE', `/invoicing/cash-roundings/${spare.id}`), 'delete');
    assert.equal((await A('GET', `/invoicing/cash-roundings/${spare.id}`)).status, 404);
  });
});
