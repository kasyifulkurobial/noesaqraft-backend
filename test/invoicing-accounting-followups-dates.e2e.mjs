// Audit Invoicing & Accounting (follow-up 3): parallel follow-up reminders are logged once (the reminder is claimed before it is
// sent), and a duplicated journal entry is dated on the Jakarta day. No email is sent: the customer has no address and the
// reminders are recorded only.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4101/api/v1 node --test test/invoicing-accounting-followups-dates.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) {
  throw new Error('invoicing-accounting-followups-dates.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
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

test('Invoicing and Accounting: follow-up claim and duplicate date', async (t) => {
  const ctx = {};
  t.after(async () => {
    try {
      if (ctx.invoiceId) {
        const inv = await prisma.invoice.findUnique({ where: { id: ctx.invoiceId } });
        const journals = (await api('GET', '/invoicing/journals', { token: ctx.token })).data;
        const cash = (journals.items ?? journals).find((j) => j.type === 'CASH' || j.type === 'BANK');
        // Settled in full so that the shared test ledger keeps no open receivable of this suite
        if (inv?.status === 'POSTED') {
          await api('POST', '/invoicing/payments', { token: ctx.token, body: { idempotencyKey: `fu-${TAG}-settle`, journalId: cash.id, method: 'CASH', allocations: [{ invoiceId: ctx.invoiceId, amount: 1000 }] } });
        }
      }
      if (ctx.customerId) await prisma.dunningLog.deleteMany({ where: { partnerId: ctx.customerId } });
    } finally {
      await prisma.$disconnect();
    }
  });

  const login = await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } });
  assert.equal(login.status, 200, 'admin login');
  ctx.token = login.data.token;
  ctx.tenantId = login.data.session.tenant.id;
  ctx.companyId = login.data.session.activeCompany.id;
  const A = { token: ctx.token };

  const customer = await prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, name: `Followup Customer ${TAG}`, type: 'COMPANY', isCustomer: true } });
  ctx.customerId = customer.id;
  const due = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);
  const inv = await api('POST', '/invoicing/invoices', { ...A, body: { documentType: 'CUSTOMER_INVOICE', partnerId: customer.id, invoiceDate: due, dueDate: due, lines: [{ description: `Overdue ${TAG}`, quantity: 1, unitPrice: 1000 }] } });
  assert.equal(inv.status, 201, JSON.stringify(inv.data));
  ctx.invoiceId = inv.data.id;
  const posted = await api('POST', `/invoicing/invoices/${inv.data.id}/post`, { ...A, body: { version: inv.data.version } });
  assert.equal(posted.status, 201, JSON.stringify(posted.data));
  const send = (body) => api('POST', `/accounting/follow-ups/${customer.id}/send`, { ...A, body });
  const logs = () => prisma.dunningLog.count({ where: { partnerId: customer.id } });

  await t.test('a reminder by email to a customer without an address is refused and leaves no log', async () => {
    const r = await send({});
    assert.equal(r.status, 400, JSON.stringify(r.data));
    assert.match(r.data.message, /no email address/i);
    assert.equal(await logs(), 0);
  });

  await t.test('parallel reminders at the same level: exactly one is recorded, the others are told it was already sent', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => send({ recordOnly: true })));
    const ok = results.filter((r) => r.status === 201);
    assert.equal(ok.length, 1, results.map((r) => r.status).join(','));
    for (const r of results.filter((x) => x.status !== 201)) {
      assert.equal(r.status, 400, JSON.stringify(r.data));
      assert.match(r.data.message, /already sent to this customer/);
    }
    assert.equal(await logs(), 1);
    assert.equal(ok[0].data.channel, 'MANUAL');
  });

  await t.test('sending again on purpose still records another reminder', async () => {
    const r = await send({ recordOnly: true, sendAgain: true });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(await logs(), 2);
  });

  await t.test('a duplicated journal entry is dated on the Jakarta day', async () => {
    const accounts = (await api('GET', '/accounting/accounts', A)).data;
    const expense = (accounts.items ?? accounts).filter((a) => !a.role && a.type === 'EXPENSE' && a.isActive !== false).slice(0, 2);
    const misc = (await api('GET', '/accounting/journals', A)).data.find((j) => j.code === 'MISC');
    assert.ok(expense.length === 2 && misc, 'fixtures');
    const lines = [{ accountId: expense[0].id, label: 'a', debit: 5, credit: 0 }, { accountId: expense[1].id, label: 'b', debit: 0, credit: 5 }];
    const e = await api('POST', '/accounting/entries', { ...A, body: { date: '2026-01-15', journalId: misc.id, reference: `dup-${TAG}`, lines } });
    assert.equal(e.status, 201, JSON.stringify(e.data));
    const copy = await api('POST', `/accounting/entries/${e.data.id}/duplicate`, A);
    assert.equal(copy.status, 201, JSON.stringify(copy.data));
    assert.equal(copy.data.date, TODAY);
    for (const id of [e.data.id, copy.data.id]) await api('DELETE', `/accounting/entries/${id}`, A);
  });

  await t.test('a foreign or unknown customer still answers "no overdue invoices"', async () => {
    const r = await api('POST', `/accounting/follow-ups/${randomUUID()}/send`, { ...A, body: { recordOnly: true } });
    assert.equal(r.status, 400);
  });
});
