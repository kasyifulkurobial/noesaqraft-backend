// Invoicing > Vendors: bills, refunds, payments, batch payments and the vendor list (Odoo 19 behaviour).
// Runs against an API started with INVOICE_AUTO_POST_INTERVAL_MINUTES=0.02 on an isolated *_test database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { Prisma, PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) throw new Error('invoicing-vendors.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');

const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();
const day = (offset = 0) => new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

async function api(method, path, body, token) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const json = (res.headers.get('content-type') || '').includes('json');
  return { status: res.status, data: json ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}

test('Invoicing > Vendors', async (t) => {
  t.after(() => prisma.$disconnect());
  const c = {};
  const admin = (await api('POST', '/auth/login', { email: 'admin@nusa.erp', password: 'Admin123!' })).data;
  const call = (method, path, body, token = admin.token) => api(method, path, body, token);
  const good = async (method, path, body, token) => {
    const r = await call(method, path, body, token);
    assert.ok(r.status < 300, `${method} ${path}: ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  };
  const refused = async (status, pattern, method, path, body, token) => {
    const r = await call(method, path, body, token);
    assert.equal(r.status, status, `${method} ${path}: ${r.status} ${JSON.stringify(r.data)}`);
    if (pattern) assert.match(JSON.stringify(r.data), pattern);
  };
  const tenantId = admin.session.tenant.id;
  const companyId = admin.session.activeCompany.id;
  const install = (moduleId, status) =>
    prisma.moduleInstallation.upsert({ where: { tenantId_moduleId: { tenantId, moduleId } }, update: { status }, create: { tenantId, moduleId, installedVersion: '1.0.0', status } });
  await install('invoicing', 'INSTALLED');
  await install('accounting', 'INSTALLED');

  const contact = (name, data = {}) => prisma.contact.create({ data: { tenantId, companyId, type: 'COMPANY', name: `${name} ${TAG}`, isVendor: true, ...data } });
  const account = (contactId, accountNumber) => prisma.contactBankAccount.create({ data: { tenantId, companyId, contactId, bankName: 'BCA', accountNumber, accountHolder: 'PT Uji' } });
  c.v1 = await contact('Vendor Satu');
  c.v2 = await contact('Vendor Dua');
  c.v3 = await contact('Vendor Tiga');
  c.acc1 = await account(c.v1.id, '1234567890');
  c.acc2 = await account(c.v2.id, '9876543210');
  const journals = await good('GET', '/invoicing/journals');
  c.bank = journals.find((j) => j.code === 'BNK').id;
  c.cash = journals.find((j) => j.code === 'CSH').id;

  const draft = (partner, amount, extra = {}) =>
    good('POST', '/invoicing/invoices', { documentType: 'VENDOR_BILL', partnerId: partner.id, invoiceDate: day(), lines: [{ description: 'Jasa', quantity: 1, unitPrice: amount }], ...extra });
  const post = (d) => good('POST', `/invoicing/invoices/${d.id}/post`, { version: d.version });
  const bill = async (partner, amount, extra) => post(await draft(partner, amount, extra));
  const payBody = (extra) => ({ idempotencyKey: randomUUID(), journalId: c.bank, method: 'BANK_TRANSFER', ...extra });
  const pay = (doc, extra) => good('POST', '/invoicing/payments', payBody({ allocations: [{ invoiceId: doc.id, amount: Number(doc.amountDue) }], ...extra }));
  const get = (id) => good('GET', `/invoicing/invoices/${id}`);
  const net = (entries, code) => entries.flatMap((e) => e.lines).filter((l) => l.accountCode === code).reduce((s, l) => s + Number(l.debit) - Number(l.credit), 0);
  /** Every state filter returns exactly the rows whose state it names */
  const statesAgree = async (path, states) => {
    for (const s of states) {
      const { items } = await good('GET', `${path}?limit=200&state=${s}`);
      assert.deepEqual([...new Set(items.map((i) => i.state))].filter((x) => x !== s), [], `${path} state=${s}`);
    }
    const all = await good('GET', `${path}?limit=200`);
    const each = await Promise.all(states.map((s) => good('GET', `${path}?limit=200&state=${s}`)));
    assert.equal(each.reduce((n, r) => n + r.total, 0), all.total, `${path}: every row has one state`);
  };

  await t.test('01. A bill keeps its vendor fields and is booked on the accounting date', async () => {
    const extra = { vendorReference: `V-${TAG}`, accountingDate: '2025-12-31', paymentReference: 'PAY-REF', partnerBankAccountId: c.acc1.id, preferredMethod: 'Manual Payment', incoterm: 'FOB', incotermLocation: 'Tanjung Priok' };
    const b = await bill(c.v1, 100000, extra);
    assert.match(b.documentNumber, /^BILL\/2025\//, 'numbered in the year it is booked');
    assert.equal(b.journalEntries[0].date.slice(0, 10), '2025-12-31');
    assert.equal(b.paymentReference, 'PAY-REF', 'posting keeps what the vendor asked to quote');
    assert.equal(b.incoterm, 'FOB');
    assert.equal(b.partnerBankAccountLabel, 'BCA ••••7890 (PT Uji)', 'the whole number is not shown');
    await refused(400, /does not belong/, 'POST', '/invoicing/invoices', { documentType: 'VENDOR_BILL', partnerId: c.v1.id, partnerBankAccountId: c.acc2.id, lines: [{ description: 'x', quantity: 1, unitPrice: 1 }] });
    await refused(400, /incoterm/i, 'POST', '/invoicing/invoices', { documentType: 'VENDOR_BILL', partnerId: c.v1.id, incoterm: 'XXX', lines: [{ description: 'x', quantity: 1, unitPrice: 1 }] });
    const moved = await draft(c.v1, 5, { partnerBankAccountId: c.acc1.id });
    const changed = await good('PUT', `/invoicing/invoices/${moved.id}`, { version: moved.version, partnerId: c.v2.id });
    assert.equal(changed.partnerBankAccountId, null, 'another vendor does not keep the account of the first');
    const twin = await draft(c.v1, 777);
    const second = await draft(c.v1, 777);
    assert.deepEqual(second.possibleDuplicates.map((d) => d.id), [twin.id]);
    c.bill1 = b;
  });

  await t.test('02. A refund stands on its own and settles any open bill of the vendor', async () => {
    const d = await draft(c.v1, 30000, { documentType: 'VENDOR_CREDIT_NOTE', vendorReference: `V-${TAG}` });
    const r = await post(d);
    assert.match(r.documentNumber, /^RBILL\//);
    assert.equal(net(r.journalEntries, '2100'), 30000, 'the vendor owes us');
    assert.equal(net(r.journalEntries, '5100'), -30000);
    const open = await good('GET', `/invoicing/invoices/${r.id}/credits`);
    assert.ok(open.some((o) => o.kind === 'INVOICE' && o.id === c.bill1.id));
    const settled = await good('POST', `/invoicing/invoices/${c.bill1.id}/credits`, { creditNoteId: r.id });
    assert.equal(settled.amountDue, '70000.00');
    const after = await get(r.id);
    assert.equal(after.paymentState, 'PAID');
    await good('POST', `/invoicing/invoices/${c.bill1.id}/credits/${after.appliedTo[0].id}/remove`);
    assert.equal((await get(r.id)).amountDue, '30000.00');
    const copy = await good('POST', `/invoicing/invoices/${r.id}/duplicate`);
    assert.equal(copy.documentType, 'VENDOR_CREDIT_NOTE');
    await refused(409, /Bill reference/, 'POST', '/invoicing/invoices', { documentType: 'VENDOR_CREDIT_NOTE', partnerId: c.v1.id, vendorReference: `v-${TAG}`.toLowerCase(), lines: [{ description: 'x', quantity: 1, unitPrice: 1 }] });
    const refund = await pay(after.id ? await get(r.id) : r);
    assert.equal(refund.direction, 'INBOUND', 'the vendor pays us back');
  });

  await t.test('03. A draft can switch between bill and refund, a linked one cannot', async () => {
    const d = await draft(c.v2, 1000);
    const s = await good('POST', `/invoicing/invoices/${d.id}/switch-type`, { version: d.version });
    assert.equal(s.documentType, 'VENDOR_CREDIT_NOTE');
    await refused(409, null, 'POST', `/invoicing/invoices/${d.id}/switch-type`, { version: d.version });
    const back = await good('POST', `/invoicing/invoices/${d.id}/switch-type`, { version: s.version });
    assert.equal(back.documentType, 'VENDOR_BILL');
    const posted = await post(back);
    const note = await good('POST', `/invoicing/invoices/${posted.id}/credit-note`);
    const linked = await get(note.invoice.id);
    await refused(400, /keeps its type/, 'POST', `/invoicing/invoices/${linked.id}/switch-type`, { version: linked.version });
    const bill2 = await good('POST', `/invoicing/invoices/${posted.id}/review`, { reviewed: false });
    assert.equal(bill2.reviewed, false);
  });

  await t.test('04. A bill on hold cannot be paid', async () => {
    const b = await bill(c.v2, 50000);
    assert.equal(b.reviewed, true, 'posted by someone who may review');
    await good('POST', `/invoicing/invoices/${b.id}/payment-block`, { blocked: true });
    await refused(400, /on hold/, 'POST', '/invoicing/payments', payBody({ allocations: [{ invoiceId: b.id, amount: 1 }] }));
    const listed = await good('GET', '/invoicing/invoices?group=vendor&blocked=true');
    assert.deepEqual(listed.items.map((i) => i.id), [b.id]);
    c.blocked = b;
  });

  await t.test('05. Drafts post themselves on their date, repeat, and keep the reason when they cannot', async () => {
    const once = await draft(c.v3, 10, { autoPost: 'at_date' });
    const later = await draft(c.v3, 11, { autoPost: 'at_date', accountingDate: day(5) });
    const monthly = await draft(c.v3, 12, { autoPost: 'monthly', invoiceDate: '2026-01-31', dueDate: '2026-01-31', autoPostUntil: '2026-03-30' });
    const fails = await draft(c.v3, 13, { autoPost: 'at_date' });
    await prisma.invoice.update({ where: { id: fails.id }, data: { totalAmount: 0 } });
    const chain = () => prisma.invoice.findMany({ where: { partnerId: c.v3.id, autoPost: 'monthly' }, orderBy: { invoiceDate: 'asc' } });
    for (let i = 0; i < 40 && (await chain()).filter((d) => d.status === 'POSTED').length < 3; i++) await new Promise((r) => setTimeout(r, 300));
    assert.equal((await get(once.id)).status, 'POSTED');
    assert.equal((await get(once.id)).reviewed, false, 'nobody looked at it');
    assert.equal((await get(later.id)).status, 'DRAFT');
    const failed = await get(fails.id);
    assert.equal(failed.status, 'DRAFT');
    assert.match(failed.autoPostError, /greater than 0/);
    const rows = await chain();
    assert.equal(rows[0].id, monthly.id);
    // 28 March is the last one on or before 30 March; each copy counts from the one before it
    assert.deepEqual(rows.map((r) => r.invoiceDate.toISOString().slice(0, 10)), ['2026-01-31', '2026-02-28', '2026-03-28']);
    assert.ok(rows.every((r) => r.status === 'POSTED' && Number(r.totalAmount) === 12));
  });

  await t.test('06. A draft payment books nothing until it is confirmed', async () => {
    const b = await bill(c.v1, 40000);
    const body = payBody({ draft: true, allocations: [{ invoiceId: b.id, amount: 40000 }], partnerBankAccountId: c.acc1.id });
    const d = await good('POST', '/invoicing/payments', body);
    assert.equal(d.state, 'DRAFT');
    assert.equal(d.paymentNumber, 'Draft');
    assert.equal(d.journalEntries.length, 0);
    assert.deepEqual(d.draftDocuments, [{ id: b.id, documentNumber: b.documentNumber, amount: '40000.00' }]);
    assert.equal((await good('POST', '/invoicing/payments', body)).id, d.id, 'the same request again gives the same draft');
    assert.equal((await get(b.id)).amountDue, '40000.00');
    const { idempotencyKey, ...rest } = body;
    const edited = await good('PUT', `/invoicing/payments/${d.id}`, { ...rest, idempotencyKey, version: d.version, reference: 'Memo', allocations: [{ invoiceId: b.id, amount: 15000 }] });
    assert.equal(edited.amount, '15000.00');
    await refused(409, null, 'POST', `/invoicing/payments/${d.id}/confirm`, { version: d.version });
    const both = await Promise.all([1, 2].map(() => call('POST', `/invoicing/payments/${d.id}/confirm`, { version: edited.version })));
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409], 'confirmed once');
    const done = both.find((r) => r.status === 201).data;
    assert.equal(done.state, 'IN_PROCESS');
    assert.equal(done.reference, 'Memo');
    assert.match(done.paymentNumber, /^PAY\/OUT\//);
    assert.equal(net(done.journalEntries, '2100'), 15000);
    assert.equal((await get(b.id)).amountDue, '25000.00');
    await refused(400, /Cancel a confirmed/, 'DELETE', `/invoicing/payments/${d.id}`);

    const late = await good('POST', '/invoicing/payments', payBody({ draft: true, allocations: [{ invoiceId: b.id, amount: 25000 }] }));
    await pay(await get(b.id));
    await refused(400, /exceeds the amount due/, 'POST', `/invoicing/payments/${late.id}/confirm`, { version: late.version });
    await good('DELETE', `/invoicing/payments/${late.id}`);
    await refused(400, /does not belong/, 'POST', '/invoicing/payments', payBody({ partnerId: c.v1.id, partnerType: 'VENDOR', amount: 5, partnerBankAccountId: c.acc2.id }));
    await refused(400, /outgoing bank/, 'POST', '/invoicing/payments', payBody({ journalId: c.cash, method: 'CASH', partnerId: c.v1.id, partnerType: 'VENDOR', amount: 5, partnerBankAccountId: c.acc1.id }));
    assert.equal((await good('POST', '/invoicing/payments', payBody({ journalId: c.cash, method: 'CASH', partnerId: c.v1.id, partnerType: 'VENDOR', amount: 5 }))).state, 'PAID', 'cash is paid at once');
  });

  await t.test('07. Several bills are paid at once, one payment per vendor, in one batch', async () => {
    const a1 = await bill(c.v1, 100, { partnerBankAccountId: c.acc1.id });
    const a2 = await bill(c.v1, 200, { partnerBankAccountId: c.acc1.id });
    const b1 = await bill(c.v3, 300);
    const body = { idempotencyKey: randomUUID(), invoiceIds: [a1.id, a2.id, b1.id, c.blocked.id], journalId: c.bank, method: 'BANK_TRANSFER', createBatch: true };
    const r = await good('POST', '/invoicing/payments/bulk', body);
    assert.deepEqual(r.payments.map((p) => Number(p.amount)).sort((x, y) => x - y), [300, 300]);
    assert.equal(r.failed.length, 1, 'the bill on hold does not stop the others');
    assert.match(r.failed[0].message, /on hold/);
    const again = await good('POST', '/invoicing/payments/bulk', body);
    assert.deepEqual(again.payments.map((p) => p.id), r.payments.map((p) => p.id), 'sent again, nothing is paid twice');
    assert.equal(again.batch.id, r.batch.id);
    c.batch = await good('GET', `/invoicing/batch-payments/${r.batch.id}`);
    assert.equal(c.batch.amount, '600.00');
    assert.equal(c.batch.state, 'NEW');
    assert.match(c.batch.name, /^BATCH\/OUT\//);
    const one = await good('GET', `/invoicing/payments/${r.payments.find((p) => p.partnerName.startsWith('Vendor Satu')).id}`);
    assert.equal(one.partnerBankAccountId, c.acc1.id, 'the account the bills name');
  });

  await t.test('08. A batch holds like payments once, is sent as a whole, and leaves its payments when deleted', async () => {
    const path = `/invoicing/batch-payments/${c.batch.id}`;
    const head = { direction: 'OUTBOUND', journalId: c.bank, methodLine: 'Manual Payment' };
    const taken = c.batch.payments[0].id;
    await refused(400, /in no other batch/, 'POST', '/invoicing/batch-payments', { ...head, paymentIds: [taken] });
    await refused(400, /bank journal/, 'POST', '/invoicing/batch-payments', { ...head, journalId: c.cash, paymentIds: [] });
    await refused(400, /no payment method/, 'POST', '/invoicing/batch-payments', { ...head, methodLine: 'Giro', paymentIds: [] });
    const free = await pay(await bill(c.v2, 70));
    const race = await Promise.all([1, 2].map(() => call('POST', '/invoicing/batch-payments', { ...head, paymentIds: [free.id] })));
    assert.deepEqual(race.map((r) => r.status).sort(), [201, 400], 'one payment, one batch');
    const other = race.find((r) => r.status === 201).data;
    await good('DELETE', `/invoicing/batch-payments/${other.id}`);
    assert.equal((await good('GET', `/invoicing/payments/${free.id}`)).batchId, null);

    const more = await good('PUT', path, { version: c.batch.version, paymentIds: [...c.batch.payments.map((p) => p.id), free.id], name: `KU-${TAG}` });
    assert.equal(more.paymentCount, 3);
    await refused(409, /already used/, 'POST', '/invoicing/batch-payments', { ...head, name: `KU-${TAG}`, paymentIds: [] });
    const less = await good('PUT', path, { version: more.version, paymentIds: c.batch.payments.map((p) => p.id) });
    assert.equal(less.amount, '600.00');
    const sent = await good('POST', `${path}/validate`, { version: less.version });
    assert.equal(sent.state, 'SENT');
    assert.ok(sent.payments.every((p) => p.sentAt));
    await refused(400, /cannot be changed/, 'PUT', path, { version: sent.version, paymentIds: [] });
    await refused(400, /in no batch/, 'POST', `/invoicing/payments/${taken}/sent`, { sent: false });
    const back = await good('POST', `${path}/take-back`, { version: sent.version });
    assert.equal(back.state, 'NEW');
    const pdf = await call('GET', `${path}/pdf`);
    assert.equal(pdf.data.subarray(0, 4).toString(), '%PDF');

    const p = back.payments[0];
    await refused(400, /was sent/, 'POST', `/invoicing/payments/${p.id}/cancel`, { version: (await good('GET', `/invoicing/payments/${p.id}`)).version, reason: 'ditolak', rejected: true });
    await good('POST', `${path}/validate`, { version: back.version });
    const rejected = await good('POST', `/invoicing/payments/${p.id}/cancel`, { version: (await good('GET', `/invoicing/payments/${p.id}`)).version, reason: 'ditolak', rejected: true });
    assert.equal(rejected.state, 'REJECTED');
    assert.equal((await good('GET', path)).paymentCount, 1, 'a rejected payment no longer counts');
  });

  await t.test('09. States: with Accounting the bank confirms, without it the settled bills do', async () => {
    const paymentStates = ['DRAFT', 'IN_PROCESS', 'PAID', 'CANCELLED', 'REJECTED'];
    const batchStates = ['NEW', 'SENT', 'RECONCILED'];
    await good('POST', '/invoicing/payments', payBody({ draft: true, partnerId: c.v1.id, partnerType: 'VENDOR', amount: 9 }));
    const path = `/invoicing/batch-payments/${c.batch.id}`;
    await statesAgree('/invoicing/payments', paymentStates);
    await statesAgree('/invoicing/batch-payments', batchStates);
    assert.equal((await good('GET', path)).state, 'SENT');
    await install('accounting', 'DISABLED');
    try {
      assert.equal((await good('GET', path)).state, 'RECONCILED');
      await statesAgree('/invoicing/payments', paymentStates);
      await statesAgree('/invoicing/batch-payments', batchStates);
    } finally {
      await install('accounting', 'INSTALLED');
    }
  });

  await t.test('10. The list totals, the summary and the vendor list say the same', async () => {
    const v = await contact('Vendor Saldo');
    await bill(v, 1000, { invoiceDate: day(-20), dueDate: day(-3) });
    await bill(v, 500, { dueDate: day(2) });
    await bill(v, 250, { dueDate: day(30) });
    await post(await draft(v, 100, { documentType: 'VENDOR_CREDIT_NOTE' }));
    const rows = await good('GET', `/invoicing/invoices?group=vendor&partnerId=${v.id}`);
    assert.deepEqual(rows.totals, { untaxedAmount: '1750.00', taxAmount: '0.00', totalAmount: '1750.00', amountDue: '1750.00' });
    for (const [due, amount] of [['OVERDUE', '1000.00'], ['WEEK', '500.00'], ['LATER', '250.00'], ['OPEN', '1750.00']]) {
      assert.equal((await good('GET', `/invoicing/invoices?group=vendor&partnerId=${v.id}&due=${due}`)).totals.amountDue, amount, due);
    }
    const s = await good('GET', '/invoicing/documents-summary?type=VENDOR_BILL');
    const open = await good('GET', '/invoicing/invoices?group=vendor&due=OPEN&limit=1');
    assert.equal(Number(s.overdue.amount) + Number(s.dueThisWeek.amount) + Number(s.dueLater.amount), Number(open.totals.amountDue));
    assert.ok(s.toReview.count > 0);
    const list = await good('GET', `/invoicing/vendors?search=${encodeURIComponent('saldo')}`);
    assert.equal(list.total, 1);
    assert.equal(list.items[0].amountDue, '1650.00', 'open refunds are taken off');
    assert.equal(list.items[0].overdueAmount, '1000.00');
    assert.equal(list.items[0].nextDueDate.slice(0, 10), day(-3));
    assert.equal((await good('GET', '/invoicing/vendors?search=%25')).total, 0, 'a percent sign is text, not a wildcard');
  });

  await t.test('11. A vendor keeps the defaults of its bills', async () => {
    const terms = await prisma.paymentTerm.findFirst({ where: { companyId } }) ?? (await prisma.paymentTerm.create({ data: { tenantId, companyId, name: `Net ${TAG}`, lines: { create: { tenantId, companyId, sequence: 1, valueType: 'PERCENT', value: 100, days: 30 } } } }));
    await good('PATCH', `/contacts/${c.v2.id}`, { vendorPaymentTermId: terms.id, vendorPaymentMethod: 'Manual Payment', internalReference: 'V-002' });
    const v = await good('GET', `/contacts/${c.v2.id}`);
    assert.deepEqual([v.vendorPaymentTermId, v.vendorPaymentTermName, v.vendorPaymentMethod, v.internalReference], [terms.id, terms.name, 'Manual Payment', 'V-002']);
    await refused(400, /payment term/, 'PATCH', `/contacts/${c.v2.id}`, { vendorPaymentTermId: randomUUID() });
  });

  await t.test('12. The scan of a bill can be attached, though larger than an ordinary request', async () => {
    const fileData = `data:application/pdf;base64,${Buffer.alloc(300_000, 'a').toString('base64')}`;
    await good('POST', '/chatter/attachments', { documentType: 'VENDOR_BILL', documentId: c.bill1.id, fileName: 'scan.pdf', mimeType: 'application/pdf', fileData });
    const listed = (await good('GET', `/invoicing/invoices?documentType=VENDOR_BILL&partnerId=${c.v1.id}&limit=100`)).items;
    assert.deepEqual(listed.filter((i) => i.hasFile).map((i) => i.id), [c.bill1.id]);
    const feed = await call('POST', '/invoicing/invoices', { documentType: 'VENDOR_BILL', partnerId: c.v1.id, notes: 'x'.repeat(200_000), lines: [] });
    assert.equal(feed.status, 413, 'other requests keep the small limit');
  });

  const firstOf = (offset) => { const d = new Date(`${day()}T00:00:00Z`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1)).toISOString().slice(0, 10); };
  const lastOf = (offset) => new Date(new Date(`${firstOf(offset + 1)}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);

  await t.test('14. A bill can be a receipt, and a reviewer can tick a draft', async () => {
    const r = await draft(c.v3, 2500, { isReceipt: true, reviewed: true, vendorReference: `RCP-${TAG}` });
    assert.deepEqual([r.isReceipt, r.reviewed, (await draft(c.v3, 1)).reviewed], [true, true, false]);
    const find = (receipt) => good('GET', `/invoicing/invoices?documentType=VENDOR_BILL&receipt=${receipt}&search=RCP-${TAG}`);
    assert.deepEqual([(await find('true')).total, (await find('false')).total], [1, 0]);
    assert.equal((await good('POST', `/invoicing/invoices/${r.id}/duplicate`)).isReceipt, true);
    const refund = await good('POST', `/invoicing/invoices/${r.id}/switch-type`, { version: r.version });
    assert.equal(refund.isReceipt, false, 'a refund is no receipt');
    await refused(400, /receipt/, 'PUT', `/invoicing/invoices/${r.id}`, { version: refund.version, isReceipt: true });
  });

  await t.test('15. The private share leaves the expense, with its PPN', async () => {
    const line = (deductiblePercent, extra = {}) => ({ description: 'Telepon', quantity: 1, unitPrice: 100000, deductiblePercent, ...extra });
    await prisma.company.update({ where: { id: companyId }, data: { npwp: '0012345678901000', isPkp: true } });
    const ppn = (await good('GET', '/taxes')).find((x) => x.isActive && Number(x.rate) > 0 && x.scope === 'PURCHASE' && !x.priceIncluded);
    const b = await bill(c.v3, 0, { lines: [line(60, { taxCodeId: ppn?.id ?? null })] });
    const tax = Number(b.taxAmount);
    assert.ok(tax > 0, 'the check needs a purchase PPN');
    assert.equal(net(b.journalEntries, '5100'), 60000);
    assert.equal(net(b.journalEntries, '5600'), 40000 + tax * 0.4);
    assert.equal(net(b.journalEntries, '1410'), tax * 0.6);
    assert.equal(net(b.journalEntries, '2100'), -(100000 + tax), 'the vendor is owed the whole amount');
    await refused(400, /between 0 and 100/, 'POST', '/invoicing/invoices', { documentType: 'VENDOR_BILL', partnerId: c.v3.id, lines: [line(101)] });
    const goods = await good('POST', '/products', { name: `Barang ${TAG}`, productType: 'GOODS', baseUomId: (await prisma.uom.findFirst({ where: { tenantId } })).id });
    await refused(400, /for expenses/, 'POST', '/invoicing/invoices', { documentType: 'VENDOR_BILL', partnerId: c.v3.id, lines: [line(50, { productId: goods.id })] });
  });

  await t.test('16. A deferred expense comes back month by month', async () => {
    const lines = [{ description: 'Sewa', quantity: 1, unitPrice: 120000, deferredStartDate: firstOf(-2), deferredEndDate: lastOf(1) }];
    const d = await draft(c.v3, 0, { invoiceDate: firstOf(-2), dueDate: firstOf(-2), lines });
    assert.deepEqual(d.deferrals.map((m) => [m.date.slice(0, 10), m.amount, m.entryNumber]), [-2, -1, 0, 1].map((o) => [lastOf(o), '30000.00', null]));
    const b = await post(d);
    const due = [-2, -1, 0].filter((o) => lastOf(o) <= day()).length;
    assert.equal(b.deferrals.filter((m) => m.entryNumber).length, due, 'the months that have ended are booked');
    assert.equal(net(b.journalEntries, '5100'), 30000 * due);
    assert.equal(net(b.journalEntries, '1450'), 120000 - 30000 * due);
    // The timer takes the months that end later: move this one back in time
    await prisma.invoiceLine.updateMany({ where: { invoiceId: b.id }, data: { deferredEndDate: new Date(lastOf(-1)) } });
    const other = await post(await draft(c.v3, 0, { invoiceDate: firstOf(-2), dueDate: firstOf(-2), documentType: 'VENDOR_CREDIT_NOTE', lines: [{ ...lines[0], deferredEndDate: lastOf(3) }] }));
    assert.equal(net(other.journalEntries, '5100'), -20000 * due, 'a refund gives the expense back the same way');
    await prisma.invoiceLine.updateMany({ where: { invoiceId: other.id }, data: { deferredStartDate: new Date(firstOf(-8)), deferredEndDate: new Date(lastOf(-3)) } });
    await prisma.invoice.update({ where: { id: other.id }, data: { deferralDue: new Date(lastOf(-8)) } });
    for (let i = 0; i < 40 && (await prisma.invoice.findUnique({ where: { id: other.id } })).deferralDue; i++) await new Promise((r) => setTimeout(r, 300));
    const caught = await get(other.id);
    assert.equal(caught.deferrals.filter((m) => m.entryNumber).length, 6);
    const cancelled = await good('POST', `/invoicing/invoices/${other.id}/cancel`, { version: caught.version, reason: 'salah' });
    for (const code of ['5100', '1450', '2100']) assert.equal(net(cancelled.journalEntries, code), 0, `${code} is empty after the cancellation`);
    for (const [bad, why] of [[{ deferredStartDate: day() }, /both/], [{ deferredStartDate: day(), deferredEndDate: day(-1) }, /before it starts/], [{ deferredStartDate: day(), deferredEndDate: '2060-01-01' }, /at most/]])
      await refused(400, why, 'POST', '/invoicing/invoices', { documentType: 'VENDOR_BILL', partnerId: c.v3.id, lines: [{ description: 'x', quantity: 1, unitPrice: 1, ...bad }] });
    const { deferralSchedule } = createRequire(import.meta.url)('../dist/modules/invoicing/deferral-schedule.js');
    const plan = deferralSchedule(new Date('2026-01-15'), new Date('2026-03-20'), new Date('2026-01-15'), new Prisma.Decimal(1000)).map((p) => [p.date.toISOString().slice(0, 10), p.amount.toFixed(2)]);
    assert.deepEqual(plan, [['2026-01-31', '242.42'], ['2026-02-28', '454.55'], ['2026-03-20', '303.03']], 'every month weighs 30 days');
  });

  await t.test('17. A contact keeps what its documents start with, and a photo', async () => {
    const users = await prisma.membership.findFirst({ where: { tenantId, companyId, isActive: true } });
    const terms = await prisma.paymentTerm.findFirst({ where: { companyId } });
    const fields = { jobPosition: 'Direktur', industry: 'Percetakan', companyRegistry: '9120001', salespersonId: users.userId, customerPaymentTermId: terms.id, saleWarning: 'Minta DP', purchaseWarning: 'Cek harga', followUpMode: 'MANUAL', nextFollowUpDate: day(9), avalaraPartnerCode: 'AV-9', avalaraExemption: 'G', tax1099Box: 'MISC-01', peppolScheme: '0088', peppolId: '7300010000001' };
    const saved = await good('PATCH', `/contacts/${c.v3.id}`, fields);
    for (const [k, v] of Object.entries(fields)) assert.equal(k === 'nextFollowUpDate' ? saved[k].slice(0, 10) : saved[k], v, k);
    const cleared = await good('PATCH', `/contacts/${c.v3.id}`, { salespersonId: null, saleWarning: '', nextFollowUpDate: null });
    assert.deepEqual([cleared.salespersonId, cleared.saleWarning, cleared.nextFollowUpDate, cleared.purchaseWarning], [null, null, null, 'Cek harga']);
    for (const k of ['salespersonId', 'priceListId', 'deliveryCarrierId', 'customerPaymentTermId']) await refused(400, null, 'PATCH', `/contacts/${c.v3.id}`, { [k]: randomUUID() });
    for (const k of ['avalaraExemption', 'tax1099Box', 'peppolScheme']) await refused(400, null, 'PATCH', `/contacts/${c.v3.id}`, { [k]: '??' });
    const image = (method, body, type = 'image/png') => fetch(`${BASE_URL}/contacts/${c.v3.id}/image`, { method, headers: { Authorization: `Bearer ${admin.token}`, ...(body ? { 'Content-Type': type } : {}) }, body });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    assert.equal((await image('PUT', Buffer.from('<svg onload=alert(1)>'))).status, 400, 'the content decides, not the header');
    assert.equal((await image('PUT', png)).status, 200);
    const got = await image('GET');
    assert.deepEqual([got.status, got.headers.get('content-type')], [200, 'image/png']);
    assert.ok((await good('GET', `/invoicing/vendors?search=${encodeURIComponent(c.v3.name)}`)).items[0].imageUpdatedAt);
    assert.equal((await image('DELETE')).status, 200);
    assert.equal((await image('GET')).status, 404);
    const summary = await good('GET', `/invoicing/integrations/contacts/${c.v3.id}`);
    assert.deepEqual([summary.totalInvoiced, summary.daysSalesOutstanding], ['0.00', 0]);
  });

  await t.test('13. Rights and companies', async () => {
    const other = await prisma.company.findFirst({ where: { tenantId, id: { not: companyId } } });
    const elsewhere = (await api('POST', '/auth/login', { email: 'admin@nusa.erp', password: 'Admin123!' })).data.token;
    await good('POST', '/auth/switch-company', { companyId: other.id }, elsewhere);
    const payment = c.batch.payments[0].id;
    for (const [method, path, body] of [
      ['GET', `/invoicing/batch-payments/${c.batch.id}`],
      ['POST', `/invoicing/batch-payments/${c.batch.id}/validate`, { version: 1 }],
      ['DELETE', `/invoicing/batch-payments/${c.batch.id}`],
      ['POST', `/invoicing/payments/${payment}/confirm`, { version: 1 }],
      ['DELETE', `/invoicing/payments/${payment}`],
      ['POST', `/invoicing/invoices/${c.bill1.id}/switch-type`, { version: 1 }],
    ]) await refused(404, null, method, path, body, elsewhere);
    await refused(400, null, 'POST', `/invoicing/invoices/${c.bill1.id}/payment-block`, { blocked: true }, elsewhere);
    await refused(400, /another company/, 'POST', '/invoicing/payments/bulk', { idempotencyKey: randomUUID(), invoiceIds: [c.bill1.id], journalId: c.bank, method: 'BANK_TRANSFER' }, elsewhere);
    assert.equal((await good('GET', '/invoicing/vendors?limit=200', undefined, elsewhere)).items.filter((v) => v.name.includes(TAG)).length, 0);

    // A clerk: may write drafts, may not post, pay or review
    const staff = (await api('POST', '/auth/login', { email: 'staff@nusa.erp', password: 'Staff123!' })).data;
    const codes = ['invoicing.read', 'invoicing.create', 'invoicing.update', 'contacts.read'];
    const member = await prisma.membership.findFirst({ where: { userId: staff.session.user.id }, include: { roles: true } }).catch(() => null);
    c.staffKnown = Boolean(member);
    const has = new Set(staff.session.permissions ?? []);
    if (!codes.every((x) => has.has(x))) return t.diagnostic('staff lacks the drafting rights: the clerk checks are skipped');
    await refused(403, null, 'POST', `/invoicing/invoices/${c.bill1.id}/review`, { reviewed: true }, staff.token);
  });
});
