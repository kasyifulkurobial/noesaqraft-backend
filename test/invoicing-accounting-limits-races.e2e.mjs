// Audit Invoicing & Accounting (follow-up): amounts above the stored range answer 400 (not 500), parallel credit-note creation
// yields one draft, parallel vendor bills with the same reference yield one draft.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4101/api/v1 node --test test/invoicing-accounting-limits-races.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) {
  throw new Error('invoicing-accounting-limits-races.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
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

test('Invoicing and Accounting: amount limits and parallel creation', async (t) => {
  const ctx = {};
  const drafts = [];
  t.after(async () => {
    for (const id of drafts) await api('DELETE', `/invoicing/invoices/${id}`, { token: ctx.token });
    await prisma.$disconnect();
  });

  const login = await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } });
  assert.equal(login.status, 200, 'admin login');
  ctx.token = login.data.token;
  ctx.tenantId = login.data.session.tenant.id;
  ctx.companyId = login.data.session.activeCompany.id;
  ctx.customer = await prisma.contact.findFirstOrThrow({ where: { tenantId: ctx.tenantId, companyId: ctx.companyId, isCustomer: true, isActive: true } });
  ctx.vendor = await prisma.contact.findFirstOrThrow({ where: { tenantId: ctx.tenantId, companyId: ctx.companyId, isVendor: true, isActive: true } });

  const A = { token: ctx.token };
  const makeInvoice = (lines, extra = {}) =>
    api('POST', '/invoicing/invoices', { ...A, body: { documentType: 'CUSTOMER_INVOICE', partnerId: ctx.customer.id, invoiceDate: TODAY, lines, ...extra } });
  const line = (quantity, unitPrice, extra = {}) => ({ description: `limits ${TAG}`, quantity, unitPrice, ...extra });

  await t.test('amounts above the stored range answer 400 with a clear message, not 500', async () => {
    const cases = [
      [line(99999999999, 9999999999999)],
      [line(10000000000, 1000000000)],
      Array.from({ length: 5 }, () => line(1, 9000000000000)),
      [line(10000000000, 5000000000000, { discountPercent: 99.99 })],
    ];
    for (const lines of cases) {
      const r = await makeInvoice(lines);
      assert.equal(r.status, 400, `expected 400, got ${r.status} ${JSON.stringify(r.data)}`);
      assert.match(r.data.message, /too large/i);
    }
  });

  await t.test('the largest storable amount is still accepted', async () => {
    const r = await makeInvoice([line(1, 9999999999999)]);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    drafts.push(r.data.id);
    assert.equal(r.data.totalAmount, '9999999999999.00');
  });

  await t.test('editing a draft to an oversize amount is rejected and keeps the draft unchanged', async () => {
    const r = await makeInvoice([line(1, 100)]);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    drafts.push(r.data.id);
    const up = await api('PUT', `/invoicing/invoices/${r.data.id}`, { ...A, body: { version: r.data.version, lines: [line(99999999999, 9999999999999)] } });
    assert.equal(up.status, 400, JSON.stringify(up.data));
    const after = await api('GET', `/invoicing/invoices/${r.data.id}`, A);
    assert.equal(after.data.totalAmount, '100.00');
    assert.equal(after.data.version, r.data.version);
  });

  await t.test('a journal entry above the stored range cannot be posted (400, not 500)', async () => {
    const accounts = (await api('GET', '/accounting/accounts', A)).data;
    const expense = (accounts.items ?? accounts).filter((a) => !a.role && a.type === 'EXPENSE' && a.isActive !== false).slice(0, 2);
    const journal = (await api('GET', '/accounting/journals', A)).data.find((j) => j.code === 'MISC');
    assert.ok(expense.length === 2 && journal, 'fixtures: two expense accounts and the MISC journal');
    const lines = [];
    for (let i = 0; i < 20; i++) {
      lines.push({ accountId: expense[0].id, label: `d${i}`, debit: 9000000000000, credit: 0 });
      lines.push({ accountId: expense[1].id, label: `c${i}`, debit: 0, credit: 9000000000000 });
    }
    const created = await api('POST', '/accounting/entries', { ...A, body: { date: TODAY, journalId: journal.id, reference: `limits-${TAG}`, lines } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const posted = await api('POST', `/accounting/entries/${created.data.id}/post`, { ...A, body: { version: created.data.version } });
    assert.equal(posted.status, 400, JSON.stringify(posted.data));
    assert.match(posted.data.message, /too large/i);
    await api('DELETE', `/accounting/entries/${created.data.id}`, A);
  });

  await t.test('parallel credit-note requests for one invoice create a single draft', async () => {
    const inv = await makeInvoice([line(1, 1000)]);
    assert.equal(inv.status, 201);
    const posted = await api('POST', `/invoicing/invoices/${inv.data.id}/post`, { ...A, body: { version: inv.data.version } });
    assert.equal(posted.status, 201, JSON.stringify(posted.data));
    const results = await Promise.all(Array.from({ length: 5 }, () => api('POST', `/invoicing/invoices/${inv.data.id}/credit-note`, A)));
    assert.ok(results.every((r) => r.status === 201), results.map((r) => r.status).join(','));
    assert.equal(new Set(results.map((r) => r.data.invoice.id)).size, 1, 'one draft credit note');
    assert.equal(results.filter((r) => r.data.created).length, 1, 'exactly one request created it');
    assert.equal(await prisma.invoice.count({ where: { reversedInvoiceId: inv.data.id } }), 1);
    drafts.push(results[0].data.invoice.id);
  });

  await t.test('a credit note of an unknown or foreign document is still 404', async () => {
    const r = await api('POST', `/invoicing/invoices/${randomUUID()}/credit-note`, A);
    assert.equal(r.status, 404);
  });

  const vendorBill = (reference, price = 5) =>
    api('POST', '/invoicing/invoices', { ...A, body: { documentType: 'VENDOR_BILL', partnerId: ctx.vendor.id, invoiceDate: TODAY, vendorReference: reference, lines: [line(1, price)] } });

  await t.test('parallel vendor bills with the same reference create a single draft (case-insensitive)', async () => {
    const ref = `VR-${TAG}-A`;
    const results = await Promise.all([ref, ref, ref.toLowerCase(), ref].map((r) => vendorBill(r)));
    const ok = results.filter((r) => r.status === 201);
    results.filter((r) => r.status !== 201).forEach((r) => assert.equal(r.status, 409, JSON.stringify(r.data)));
    assert.equal(ok.length, 1, results.map((r) => r.status).join(','));
    drafts.push(ok[0].data.id);
    // the surviving draft can still be posted (no mutual conflict between duplicates)
    const posted = await api('POST', `/invoicing/invoices/${ok[0].data.id}/post`, { ...A, body: { version: ok[0].data.version } });
    assert.equal(posted.status, 201, JSON.stringify(posted.data));
    drafts.pop();
  });

  await t.test('two drafts edited to the same reference in parallel: one wins', async () => {
    const a = await vendorBill(`VR-${TAG}-B1`);
    const b = await vendorBill(`VR-${TAG}-B2`);
    assert.ok(a.status === 201 && b.status === 201);
    drafts.push(a.data.id, b.data.id);
    const shared = `VR-${TAG}-B-SHARED`;
    const ups = await Promise.all([a, b].map((x) => api('PUT', `/invoicing/invoices/${x.data.id}`, { ...A, body: { version: x.data.version, vendorReference: shared } })));
    assert.equal(ups.filter((r) => r.status === 200).length, 1, ups.map((r) => r.status).join(','));
    assert.equal(ups.filter((r) => r.status === 409).length, 1);
  });

  await t.test('concurrent parent-account updates cannot create a cycle', async () => {
    const suffix = Date.now().toString().slice(-4);
    const accA = await api('POST', '/accounting/accounts', {
      ...A,
      body: { code: `69${suffix}1`, name: `Cycle A ${TAG}`, type: 'EXPENSE', reportGroup: 'OPERATING_EXPENSE' },
    });
    const accB = await api('POST', '/accounting/accounts', {
      ...A,
      body: { code: `69${suffix}2`, name: `Cycle B ${TAG}`, type: 'EXPENSE', reportGroup: 'OPERATING_EXPENSE' },
    });
    assert.ok(accA.status === 201 && accB.status === 201, `account setup: ${accA.status} ${accB.status}`);
    const [rA, rB] = await Promise.all([
      api('PUT', `/accounting/accounts/${accA.data.id}`, { ...A, body: { parentId: accB.data.id } }),
      api('PUT', `/accounting/accounts/${accB.data.id}`, { ...A, body: { parentId: accA.data.id } }),
    ]);
    assert.ok([200, 400].includes(rA.status) && [200, 400].includes(rB.status), `unexpected status: ${rA.status}, ${rB.status}`);
    assert.ok(rA.status === 400 || rB.status === 400, 'at least one update must fail with circular hierarchy');
    const [latestA, latestB] = await Promise.all([
      prisma.financialAccount.findUniqueOrThrow({ where: { id: accA.data.id }, select: { parentId: true } }),
      prisma.financialAccount.findUniqueOrThrow({ where: { id: accB.data.id }, select: { parentId: true } }),
    ]);
    assert.ok(!(latestA.parentId === accB.data.id && latestB.parentId === accA.data.id), 'accounts must never form A <-> B cycle');
    await api('PUT', `/accounting/accounts/${accA.data.id}`, { ...A, body: { parentId: null, isActive: false } });
    await api('PUT', `/accounting/accounts/${accB.data.id}`, { ...A, body: { parentId: null, isActive: false } });
  });

  await t.test('lock dates reject out-of-range years and analytic search enforces max length', async () => {
    const low = await api('PUT', '/accounting/lock-dates', { ...A, body: { fiscalLockDate: '0001-01-01' } });
    assert.equal(low.status, 400, JSON.stringify(low.data));
    const high = await api('PUT', '/accounting/lock-dates', { ...A, body: { taxLockDate: '9999-12-31' } });
    assert.equal(high.status, 400, JSON.stringify(high.data));
    const longSearch = await api('GET', `/accounting/analytic/accounts?search=${'a'.repeat(101)}`, A);
    assert.equal(longSearch.status, 400, JSON.stringify(longSearch.data));
  });

  await t.test('parallel invoice postings assign distinct sequence numbers with zero P2002 errors', async () => {
    const created = await Promise.all(Array.from({ length: 4 }, (_, i) => makeInvoice([line(1, 10 + i)])));
    assert.ok(created.every((r) => r.status === 201), 'all drafts created');
    const posted = await Promise.all(
      created.map((r) => api('POST', `/invoicing/invoices/${r.data.id}/post`, { ...A, body: { version: r.data.version } })),
    );
    assert.ok(posted.every((r) => r.status === 201), `expected all 201, got ${posted.map((r) => r.status).join(',')}`);
    const numbers = posted.map((r) => r.data.documentNumber);
    assert.equal(new Set(numbers).size, 4, `duplicate numbers: ${numbers.join(',')}`);
    assert.ok(numbers.every((n) => /^INV\/\d{4}\/\d{6}$/.test(n)), `unexpected format: ${numbers.join(',')}`);
  });
});
