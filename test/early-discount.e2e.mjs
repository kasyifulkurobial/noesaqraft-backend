// Payment terms like Odoo: delay types and the early payment discount (on early payment / never / always upon invoice).
// Needs a running API, a built core-manifest and DATABASE_URL pointing to an isolated *_test database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const { computePaymentSchedule, computeTaxedLine, earlyDiscountAmount } = require('../core-manifest/dist/index.js');

const BASE = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) throw new Error('early-discount.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');

const api = async (method, p, token, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const ok = (r, what) => {
  assert.ok(r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};

test('due dates follow the Odoo delay types', () => {
  const due = (line, from) => computePaymentSchedule({ lines: [{ valueType: 'PERCENT', value: 100, sequence: 10, ...line }] }, 1000, from)[0].dueDate;
  assert.equal(due({ days: 15, delayType: 'days_after' }, '2026-01-20'), '2026-02-04');
  assert.equal(due({ days: 10, delayType: 'days_after_end_of_month' }, '2026-01-20'), '2026-02-10');
  assert.equal(due({ days: 10, delayType: 'days_after_end_of_next_month' }, '2026-01-20'), '2026-03-10');
  assert.equal(due({ days: 90, delayType: 'days_end_of_month_on_the', daysNextMonth: 10 }, '2026-01-20'), '2026-05-10');
  assert.equal(due({ days: 0, delayType: 'days_end_of_month_on_the', daysNextMonth: 31 }, '2026-01-20'), '2026-02-28');
  // Lines saved before delay types: add the days, then the end of that month
  assert.equal(due({ days: 30, endOfMonth: true }, '2026-01-10'), '2026-02-28');
});

test('discount amounts and tax on the discounted base', () => {
  assert.equal(earlyDiscountAmount('1110000', '1000000', 2, 'included'), '22200.00');
  assert.equal(earlyDiscountAmount('1110000', '1000000', 2, 'excluded'), '20000.00');
  const tax = { rate: '11.00', dppNumerator: 1, dppDenominator: 1, priceIncluded: false };
  const mixed = computeTaxedLine({ quantity: 1, unitPrice: 1000000, tax, cashDiscountPercent: 2 });
  assert.deepEqual([mixed.taxBase, mixed.taxAmount, mixed.untaxedAmount, mixed.totalAmount], ['980000.00', '107800.00', '1000000.00', '1000000.00']);
  const included = computeTaxedLine({ quantity: 1, unitPrice: 1110000, tax: { ...tax, priceIncluded: true }, cashDiscountPercent: 2 });
  assert.deepEqual([included.untaxedAmount, included.taxAmount, included.totalAmount], ['1000000.00', '107800.00', '1107800.00']);
});

test('early payment discount from invoice to journal', async (t) => {
  const prisma = new PrismaClient();
  const companies = await prisma.company.findMany({ select: { id: true, isPkp: true } });
  t.after(async () => {
    for (const c of companies) await prisma.company.update({ where: { id: c.id }, data: { isPkp: c.isPkp } });
    await prisma.$disconnect();
  });
  await prisma.company.updateMany({ data: { isPkp: true } });

  const login = async (email, password) => (await api('POST', '/auth/login', null, { email, password })).data.token;
  const admin = await login('admin@nusa.erp', 'Admin123!');
  const A = (method, p, body) => api(method, p, admin, body);
  const partner = ok(await A('POST', '/contacts', { name: `Discount ${Date.now()}`, type: 'COMPANY', isCustomer: true, isVendor: true }), 'partner');
  const journal = ok(await A('GET', '/invoicing/journals'), 'journals').find((j) => j.type === 'BANK' && j.isActive);
  const taxOf = async (scope) => ok(await A('GET', `/taxes?scope=${scope}`), 'taxes').find((c) => c.isActive && !c.priceIncluded && Number(c.rate) > 0);
  const saleTax = await taxOf('SALE');
  const purchaseTax = await taxOf('PURCHASE');

  const line100 = { valueType: 'PERCENT', value: 100, days: 30, delayType: 'days_after' };
  const term = async (discountComputation, over = {}) =>
    ok(await A('POST', '/payment-terms', { name: `EPD ${discountComputation} ${randomUUID().slice(0, 6)}`, earlyDiscount: true, discountPercent: 2, discountDays: 10, discountComputation, lines: [line100], ...over }), discountComputation);
  const posted = async (paymentTermId, over = {}) => {
    const vendor = over.documentType === 'VENDOR_BILL';
    const draft = ok(await A('POST', '/invoicing/invoices', { documentType: 'CUSTOMER_INVOICE', partnerId: partner.id, paymentTermId, lines: [{ description: 'Jasa', quantity: 1, unitPrice: 1000000, taxCodeId: (vendor ? purchaseTax : saleTax).id }], ...over }), 'draft');
    return ok(await A('POST', `/invoicing/invoices/${draft.id}/post`, { version: draft.version }), 'post');
  };
  const pay = (doc, amount, over = {}) =>
    A('POST', '/invoicing/payments', { idempotencyKey: randomUUID(), journalId: journal.id, method: 'BANK_TRANSFER', amount, allocations: [{ invoiceId: doc.id, amount: Number(doc.totalAmount) }], differenceHandling: 'EARLY_DISCOUNT', ...over });
  /** debit − credit per account role (the bank account as BANK) of one payment */
  const entry = async (paymentId) => {
    const lines = await prisma.journalEntryLine.findMany({ where: { entry: { paymentId } }, include: { account: true } });
    const out = {};
    for (const l of lines) out[l.account.role] = (out[l.account.role] ?? 0) + Number(l.debit) - Number(l.credit);
    assert.equal(Math.round(Object.values(out).reduce((a, b) => a + b, 0) * 100), 0, 'balanced');
    return out;
  };

  await t.test('a discount needs a single 100% line and positive values', async () => {
    const body = { name: `Bad ${Date.now()}`, earlyDiscount: true, discountPercent: 2, discountDays: 10, lines: [line100] };
    for (const over of [{ discountDays: 0 }, { discountPercent: 0 }, { discountPercent: 100 }, { lines: [{ ...line100, value: 50 }, { ...line100, value: 50, days: 60 }] }]) {
      assert.equal((await A('POST', '/payment-terms', { ...body, ...over })).status, 400, JSON.stringify(over));
    }
  });

  await t.test('on early payment: the discount takes back its share of the PPN', async () => {
    const inv = await posted((await term('included')).id);
    const total = Number(inv.totalAmount);
    const tax = Number(inv.taxTotal);
    const discount = total * 0.02;
    assert.deepEqual([Number(inv.earlyDiscount.amount), Number(inv.earlyDiscount.due), inv.earlyDiscount.date.slice(0, 10) > inv.invoiceDate.slice(0, 10)], [discount, total - discount, true]);
    assert.equal((await pay(inv, total - discount - 1)).status, 400, 'wrong amount');
    assert.equal((await pay(inv, total - discount, { paymentDate: new Date(Date.parse(inv.earlyDiscount.date) + 86_400_000).toISOString() })).status, 400, 'the day after');

    const payment = ok(await pay(inv, total - discount), 'pay');
    const lines = await entry(payment.id);
    assert.equal(lines.BANK, total - discount);
    assert.equal(lines.RECEIVABLE, -total);
    assert.equal(lines.VAT_OUTPUT, tax * 0.02);
    assert.equal(lines.CASH_DISCOUNT_LOSS, discount - tax * 0.02);
    const after = ok(await A('GET', `/invoicing/invoices/${inv.id}`), 'after');
    assert.deepEqual([after.paymentState, after.amountDue, after.earlyDiscount], ['PAID', '0.00', null]);

    ok(await A('POST', `/invoicing/payments/${payment.id}/cancel`, { reason: 'test', version: payment.version }), 'cancel');
    const again = ok(await A('GET', `/invoicing/invoices/${inv.id}`), 'again');
    assert.deepEqual([again.amountDue, Boolean(again.earlyDiscount)], [again.totalAmount, true]);
  });

  await t.test('never: the discount is on the untaxed amount and the PPN stays', async () => {
    const inv = await posted((await term('excluded')).id);
    assert.equal(inv.earlyDiscount.amount, '20000.00');
    const lines = await entry(ok(await pay(inv, Number(inv.totalAmount) - 20000), 'pay').id);
    assert.equal(lines.CASH_DISCOUNT_LOSS, 20000);
    assert.equal(lines.VAT_OUTPUT, undefined);
  });

  await t.test('always: the PPN is computed on the discounted amount from the start', async () => {
    const mixed = await term('mixed');
    const inv = await posted(mixed.id);
    const full = Number((await posted(null)).taxTotal);
    assert.deepEqual([Number(inv.taxTotal), inv.untaxedTotal, inv.taxDiscountPercent, inv.earlyDiscount.amount], [full * 0.98, '1000000.00', '2.00', '20000.00']);
    const lines = await entry(ok(await pay(inv, Number(inv.totalAmount) - 20000), 'pay').id);
    assert.equal(lines.CASH_DISCOUNT_LOSS, 20000);

    // A draft follows its term: removing it brings the full PPN back
    let draft = ok(await A('POST', '/invoicing/invoices', { documentType: 'CUSTOMER_INVOICE', partnerId: partner.id, paymentTermId: mixed.id, lines: [{ description: 'Jasa', quantity: 1, unitPrice: 1000000, taxCodeId: saleTax.id }] }), 'draft');
    draft = ok(await A('PUT', `/invoicing/invoices/${draft.id}`, { version: draft.version, paymentTermId: null }), 'no term');
    assert.deepEqual([Number(draft.taxTotal), draft.taxDiscountPercent], [full, '0.00']);
  });

  await t.test('vendor bill: the discount is a gain', async () => {
    const bill = await posted((await term('included')).id, { documentType: 'VENDOR_BILL' });
    const total = Number(bill.totalAmount);
    const lines = await entry(ok(await pay(bill, total * 0.98), 'pay').id);
    assert.equal(lines.BANK, -total * 0.98);
    assert.equal(lines.CASH_DISCOUNT_GAIN, -(total - Number(bill.taxTotal)) * 0.02);
    assert.equal(lines.VAT_INPUT, -Number(bill.taxTotal) * 0.02);
  });

  await t.test('a used term cannot be deleted', async () => {
    const used = await term('included');
    await posted(used.id);
    assert.equal((await A('DELETE', `/payment-terms/${used.id}`)).status, 409);
    const spare = await term('included');
    ok(await A('DELETE', `/payment-terms/${spare.id}`), 'spare');
  });
});
