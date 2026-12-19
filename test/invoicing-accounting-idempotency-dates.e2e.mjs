// Audit Invoicing & Accounting (follow-up 2): an idempotency key reused for a different payment request is refused (409), and
// document dates outside 2000-2100 are refused (400) on invoices, payments, journal entries, bank lines and periods.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4101/api/v1 node --test test/invoicing-accounting-idempotency-dates.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) {
  throw new Error('invoicing-accounting-idempotency-dates.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
}

const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.includes('application/json') ? await res.json() : await res.text() };
}

test('Invoicing and Accounting: idempotency key reuse and document dates', async (t) => {
  const ctx = {};
  const payments = []; // cancelled again at the end so the shared test ledger keeps no leftovers
  const drafts = [];
  t.after(async () => {
    for (const id of payments.reverse()) {
      const p = await prisma.payment.findUnique({ where: { id } });
      if (p?.status === 'POSTED') await api('POST', `/invoicing/payments/${id}/cancel`, { token: ctx.token, body: { version: p.version, reason: 'idempotency test cleanup' } });
    }
    for (const id of drafts) await api('DELETE', `/invoicing/invoices/${id}`, { token: ctx.token });
    await prisma.$disconnect();
  });

  const login = await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } });
  assert.equal(login.status, 200, 'admin login');
  ctx.token = login.data.token;
  ctx.tenantId = login.data.session.tenant.id;
  ctx.companyId = login.data.session.activeCompany.id;
  ctx.customer = await prisma.contact.findFirstOrThrow({ where: { tenantId: ctx.tenantId, companyId: ctx.companyId, isCustomer: true, isActive: true } });
  const journals = (await api('GET', '/invoicing/journals', { token: ctx.token })).data;
  ctx.cash = (journals.items ?? journals).find((j) => j.type === 'CASH' || j.type === 'BANK');
  assert.ok(ctx.cash, 'a cash or bank journal');
  const A = { token: ctx.token };

  const invoice = async (price, { post = true, date = TODAY } = {}) => {
    const r = await api('POST', '/invoicing/invoices', { ...A, body: { documentType: 'CUSTOMER_INVOICE', partnerId: ctx.customer.id, invoiceDate: date, lines: [{ description: `idem ${TAG}`, quantity: 1, unitPrice: price }] } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    if (!post) { drafts.push(r.data.id); return r.data; }
    const p = await api('POST', `/invoicing/invoices/${r.data.id}/post`, { ...A, body: { version: r.data.version } });
    assert.equal(p.status, 201, JSON.stringify(p.data));
    return r.data;
  };
  const pay = (key, body) => api('POST', '/invoicing/payments', { ...A, body: { idempotencyKey: key, journalId: ctx.cash.id, method: 'CASH', ...body } });
  const keep = (r) => { if (r.status < 300) payments.push(r.data.id); return r; };

  await t.test('the same key with the same request returns the same payment, also in parallel and with allocations reordered', async () => {
    const a = await invoice(1000);
    const b = await invoice(1000);
    const key = `idem-${TAG}-1`;
    const body = { allocations: [{ invoiceId: a.id, amount: 100 }, { invoiceId: b.id, amount: 50 }], reference: ' ref ' };
    const first = keep(await pay(key, body));
    assert.equal(first.status, 201, JSON.stringify(first.data));
    const again = await pay(key, { ...body, reference: 'ref', allocations: [...body.allocations].reverse() });
    assert.equal(again.status, 201, JSON.stringify(again.data));
    assert.equal(again.data.id, first.data.id);
    const parallel = await Promise.all([1, 2, 3].map(() => pay(key, body)));
    assert.ok(parallel.every((r) => r.status === 201 && r.data.id === first.data.id), parallel.map((r) => r.status).join(','));
    assert.equal(await prisma.payment.count({ where: { companyId: ctx.companyId, idempotencyKey: key } }), 1);
  });

  await t.test('the same key with a different amount, document, method, date, or reference is refused with 409 and changes nothing', async () => {
    const a = await invoice(1000);
    const b = await invoice(1000);
    const key = `idem-${TAG}-2`;
    const first = keep(await pay(key, { allocations: [{ invoiceId: a.id, amount: 100 }] }));
    assert.equal(first.status, 201, JSON.stringify(first.data));
    const variants = [
      { allocations: [{ invoiceId: a.id, amount: 200 }] },
      { allocations: [{ invoiceId: b.id, amount: 100 }] },
      { allocations: [{ invoiceId: a.id, amount: 100 }], method: 'BANK_TRANSFER' },
      { allocations: [{ invoiceId: a.id, amount: 100 }], paymentDate: '2026-01-01' },
      { allocations: [{ invoiceId: a.id, amount: 100 }], amount: 150 },
      { allocations: [{ invoiceId: a.id, amount: 100 }], reference: 'other' },
    ];
    for (const v of variants) {
      const r = await pay(key, v);
      assert.equal(r.status, 409, `${JSON.stringify(v)} -> ${r.status} ${JSON.stringify(r.data)}`);
      assert.match(r.data.message, /idempotency key was already used/i);
    }
    const parallelMismatch = await Promise.all([1, 2, 3].map(() => pay(key, { allocations: [{ invoiceId: a.id, amount: 300 }] })));
    assert.ok(parallelMismatch.every((r) => r.status === 409), parallelMismatch.map((r) => r.status).join(','));
    assert.equal(await prisma.payment.count({ where: { companyId: ctx.companyId, idempotencyKey: key } }), 1);
    const inv = await prisma.invoice.findUnique({ where: { id: a.id } });
    assert.equal(inv.amountPaid.toFixed(2), '100.00', 'the invoice was paid once');
  });

  await t.test('a payment made before the hash existed (no stored hash) still answers a replay as before', async () => {
    const a = await invoice(1000);
    const key = `idem-${TAG}-3`;
    const first = keep(await pay(key, { allocations: [{ invoiceId: a.id, amount: 10 }] }));
    assert.equal(first.status, 201);
    await prisma.payment.update({ where: { id: first.data.id }, data: { requestHash: null } });
    const replay = await pay(key, { allocations: [{ invoiceId: a.id, amount: 10 }] });
    assert.equal(replay.status, 201);
    assert.equal(replay.data.id, first.data.id);
  });

  await t.test('refund: the same request replays, a different amount is refused', async () => {
    const a = await invoice(1000);
    const over = keep(await pay(`idem-${TAG}-4`, { allocations: [{ invoiceId: a.id, amount: 1000 }], amount: 1300 }));
    assert.equal(over.status, 201, JSON.stringify(over.data));
    const refund = (key, body) => api('POST', `/invoicing/payments/${over.data.id}/refund`, { ...A, body: { idempotencyKey: key, journalId: ctx.cash.id, method: 'CASH', ...body } });
    const key = `idem-${TAG}-5`;
    const first = keep(await refund(key, { amount: 300 }));
    assert.equal(first.status, 201, JSON.stringify(first.data));
    const again = await refund(key, { amount: 300 });
    assert.equal(again.status, 201);
    assert.equal(again.data.id, first.data.id);
    const different = await refund(key, { amount: 100 });
    assert.equal(different.status, 409, JSON.stringify(different.data));
    assert.equal(await prisma.payment.count({ where: { refundOfId: over.data.id } }), 1);
  });

  await t.test('invoice and due dates outside 2000-2100 are refused on create and update; the bounds are accepted', async () => {
    const line = [{ description: `dates ${TAG}`, quantity: 1, unitPrice: 1 }];
    const mk = (extra) => api('POST', '/invoicing/invoices', { ...A, body: { documentType: 'CUSTOMER_INVOICE', partnerId: ctx.customer.id, lines: line, ...extra } });
    for (const date of ['0001-01-01', '1999-12-31', '2101-01-01', '9999-12-31']) {
      const r = await mk({ invoiceDate: date });
      assert.equal(r.status, 400, `${date}: ${JSON.stringify(r.data)}`);
      assert.match(r.data.message, /invoice date must be between 2000 and 2100/);
    }
    const due = await mk({ invoiceDate: TODAY, dueDate: '9999-12-31' });
    assert.equal(due.status, 400);
    assert.match(due.data.message, /due date must be between/);
    for (const date of ['2000-01-01', '2100-12-31']) {
      const r = await mk({ invoiceDate: date });
      assert.equal(r.status, 201, `${date}: ${JSON.stringify(r.data)}`);
      drafts.push(r.data.id);
    }
    const base = await invoice(5, { post: false });
    const up = await api('PUT', `/invoicing/invoices/${base.id}`, { ...A, body: { version: base.version, invoiceDate: '0001-01-01' } });
    assert.equal(up.status, 400, JSON.stringify(up.data));
    const same = await api('GET', `/invoicing/invoices/${base.id}`, A);
    assert.equal(same.data.version, base.version);
  });

  await t.test('payment and refund dates outside 2000-2100 are refused before anything is recorded', async () => {
    const a = await invoice(1000);
    for (const paymentDate of ['0001-01-01', '1999-12-31', '2101-01-01', '9999-12-31']) {
      const key = `idem-${TAG}-d-${paymentDate}`;
      const r = await pay(key, { allocations: [{ invoiceId: a.id, amount: 10 }], paymentDate });
      assert.equal(r.status, 400, `${paymentDate}: ${JSON.stringify(r.data)}`);
      assert.match(r.data.message, /payment date must be between 2000 and 2100/);
      assert.equal(await prisma.payment.count({ where: { companyId: ctx.companyId, idempotencyKey: key } }), 0);
    }
    const bad = await api('POST', `/invoicing/payments/${randomUUID()}/refund`, { ...A, body: { idempotencyKey: `idem-${TAG}-rd`, journalId: ctx.cash.id, method: 'CASH', paymentDate: '9999-12-31' } });
    assert.equal(bad.status, 400, JSON.stringify(bad.data));
    const ok = keep(await pay(`idem-${TAG}-d-ok`, { allocations: [{ invoiceId: a.id, amount: 10 }], paymentDate: TODAY }));
    assert.equal(ok.status, 201, JSON.stringify(ok.data));
  });

  await t.test('journal entry, reversal, bank line and period dates outside 2000-2100 are refused', async () => {
    const accounts = (await api('GET', '/accounting/accounts', A)).data;
    const expense = (accounts.items ?? accounts).filter((a) => !a.role && a.type === 'EXPENSE' && a.isActive !== false).slice(0, 2);
    const misc = (await api('GET', '/accounting/journals', A)).data.find((j) => j.code === 'MISC');
    assert.ok(expense.length === 2 && misc, 'fixtures');
    const lines = [{ accountId: expense[0].id, label: 'a', debit: 5, credit: 0 }, { accountId: expense[1].id, label: 'b', debit: 0, credit: 5 }];
    const mk = (date) => api('POST', '/accounting/entries', { ...A, body: { date, journalId: misc.id, reference: `dates-${TAG}`, lines } });
    for (const date of ['0001-01-01', '9999-12-31']) {
      const r = await mk(date);
      assert.equal(r.status, 400, `${date}: ${JSON.stringify(r.data)}`);
      assert.match(r.data.message, /entry date must be between 2000 and 2100/);
    }
    const e = await mk(TODAY);
    assert.equal(e.status, 201, JSON.stringify(e.data));
    const up = await api('PUT', `/accounting/entries/${e.data.id}`, { ...A, body: { version: e.data.version, date: '9999-12-31' } });
    assert.equal(up.status, 400, JSON.stringify(up.data));
    const posted = await api('POST', `/accounting/entries/${e.data.id}/post`, { ...A, body: { version: e.data.version } });
    assert.equal(posted.status, 201, JSON.stringify(posted.data));
    const rev = await api('POST', `/accounting/entries/${e.data.id}/reverse`, { ...A, body: { version: posted.data.version, reason: 'date test', date: '9999-12-31' } });
    assert.equal(rev.status, 400, JSON.stringify(rev.data));
    assert.match(rev.data.message, /reversal date must be between/);
    const okRev = await api('POST', `/accounting/entries/${e.data.id}/reverse`, { ...A, body: { version: posted.data.version, reason: 'date test cleanup' } });
    assert.equal(okRev.status, 201, JSON.stringify(okRev.data));

    const bank = await api('POST', '/accounting/bank/statement-lines', { ...A, body: { journalId: ctx.cash.id, lines: [{ transactionDate: '0001-01-01', description: `dates ${TAG}`, amount: 1 }] } });
    assert.equal(bank.status, 400, JSON.stringify(bank.data));
    assert.match(bank.data.message, /transaction date must be between/);
    const period = await api('POST', '/accounting/periods', { ...A, body: { name: `Dates ${TAG}`, startDate: '0001-01-01', endDate: '0001-12-31' } });
    assert.equal(period.status, 400, JSON.stringify(period.data));
  });
});
