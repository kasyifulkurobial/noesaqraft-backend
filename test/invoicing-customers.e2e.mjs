// Invoicing > Customers: invoices, credit notes, payments, batch payments and the customer list (Odoo 19 behaviour).
// Mail is checked when the API sends to test/_smtp-sink.mjs (MAIL_SINK_FILE); without it the send has to be refused, not reported as sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) throw new Error('invoicing-customers.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');

const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();
const day = (offset = 0) => new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

async function api(method, path, body, token) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const json = (res.headers.get('content-type') || '').includes('json');
  return { status: res.status, data: json ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}

test('Invoicing > Customers', async (t) => {
  t.after(() => prisma.$disconnect());
  const c = {};
  const admin = (await api('POST', '/auth/login', { email: 'admin@nusa.erp', password: 'Admin123!' })).data;
  const good = async (method, path, body) => {
    const r = await api(method, path, body, admin.token);
    assert.ok(r.status < 300, `${method} ${path}: ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  };
  const refused = async (status, pattern, method, path, body) => {
    const r = await api(method, path, body, admin.token);
    assert.equal(r.status, status, `${method} ${path}: ${r.status} ${JSON.stringify(r.data)}`);
    if (pattern) assert.match(JSON.stringify(r.data), pattern);
  };
  const tenantId = admin.session.tenant.id;
  const companyId = admin.session.activeCompany.id;
  for (const moduleId of ['invoicing', 'sales', 'products'])
    await prisma.moduleInstallation.upsert({ where: { tenantId_moduleId: { tenantId, moduleId } }, update: { status: 'INSTALLED' }, create: { tenantId, moduleId, installedVersion: '1.0.0', status: 'INSTALLED' } });

  const contact = (name, data = {}) => prisma.contact.create({ data: { tenantId, companyId, type: 'COMPANY', name: `${name} ${TAG}`, isCustomer: true, ...data } });
  const address = (type, street, isPrimary) => ({ tenantId, type, label: type, street, city: 'Bandung', province: 'Jawa Barat', postalCode: '40111', isPrimary });
  c.a = await contact('Pelanggan A', { email: 'a@contoh.test', salespersonId: admin.session.user.id, addresses: { create: [address('CONTACT', 'Jl. Kantor 1', true), address('DELIVERY', 'Jl. Gudang 9', false)] } });
  c.b = await contact('Pelanggan B');
  c.bank = (await good('GET', '/invoicing/journals')).find((j) => j.code === 'BNK').id;

  const draft = (partner, amount, extra = {}) =>
    good('POST', '/invoicing/invoices', { documentType: 'CUSTOMER_INVOICE', partnerId: partner.id, invoiceDate: day(), lines: [{ description: 'Jasa', quantity: 1, unitPrice: amount }], ...extra });
  const post = (d) => good('POST', `/invoicing/invoices/${d.id}/post`, { version: d.version });
  const invoice = async (...args) => post(await draft(...args));
  const get = (id) => good('GET', `/invoicing/invoices/${id}`);
  const pay = (doc) => good('POST', '/invoicing/payments', { idempotencyKey: randomUUID(), journalId: c.bank, method: 'BANK_TRANSFER', allocations: [{ invoiceId: doc.id, amount: Number(doc.amountDue) }] });
  const net = (entries, code) => entries.flatMap((e) => e.lines).filter((l) => l.accountCode === code).reduce((s, l) => s + Number(l.debit) - Number(l.credit), 0);

  await t.test('01. Delivery and other info: defaults from the customer, vendor-only fields are left out', async () => {
    const d = await draft(c.a, 1000, { vendorReference: 'PO-77', deliveryDate: day(2), incoterm: 'FOB', accountingDate: day(-40), isReceipt: false, paymentReference: 'X' });
    assert.match(d.deliveryAddress, /Jl\. Gudang 9/);
    assert.equal(d.deliveryDate.slice(0, 10), day(2));
    assert.deepEqual([d.vendorReference, d.incoterm, d.accountingDate, d.paymentReference], ['PO-77', 'FOB', null, null]);
    assert.equal((await draft(c.b, 1, { vendorReference: 'PO-77' })).deliveryAddress, null, 'two customers may use the same number');
    await draft(c.a, 1, { vendorReference: 'PO-77' });
    const moved = await good('PUT', `/invoicing/invoices/${d.id}`, { version: d.version, deliveryAddress: 'Jl. Proyek 3' });
    assert.deepEqual([moved.deliveryAddress, moved.incoterm], ['Jl. Proyek 3', 'FOB']);
    assert.equal((await good('GET', `/invoicing/invoices/${d.id}/pdf`)).subarray(0, 4).toString(), '%PDF');
  });

  await t.test('02. A credit note on its own credits revenue back and can be paid out', async () => {
    const cn = await post(await draft(c.a, 300, { documentType: 'CUSTOMER_CREDIT_NOTE' }));
    assert.match(cn.documentNumber, /^RINV\//);
    assert.deepEqual([net(cn.journalEntries, '4100'), net(cn.journalEntries, '1100')], [300, -300]);
    const p = await pay(cn);
    assert.equal(p.direction, 'OUTBOUND');
    assert.equal((await get(cn.id)).paymentState, 'PAID');
    const again = await good('POST', `/invoicing/invoices/${cn.id}/duplicate`);
    assert.equal(again.documentType, 'CUSTOMER_CREDIT_NOTE');
  });

  await t.test('03. Credit note with a reason and a date; the call without a body still works', async () => {
    const inv = await invoice(c.a, 500, { invoiceDate: day(-5) });
    const r = await good('POST', `/invoicing/invoices/${inv.id}/credit-note`, { reason: 'Barang rusak', date: day(-1) });
    const cn = await get(r.invoice.id);
    assert.deepEqual([r.created, r.replacement, cn.status, cn.invoiceDate.slice(0, 10)], [true, null, 'DRAFT', day(-1)]);
    assert.equal(cn.notes, `Koreksi atas ${inv.documentNumber}: Barang rusak`);
    assert.equal((await good('POST', `/invoicing/invoices/${inv.id}/credit-note`)).created, false);
    await refused(409, /already has a draft credit note/, 'POST', `/invoicing/invoices/${inv.id}/credit-note`, { reinvoice: true });
    assert.equal((await get(inv.id)).creditNotes.length, 1);
  });

  await t.test('04. Credit and invoice again: posted credit note, settled invoice, new draft with the order link', async () => {
    const product = await prisma.product.findFirst({ where: { companyId, isActive: true, productType: 'SERVICE' } });
    assert.ok(product, 'the seed has a service');
    const so = await good('POST', '/sales/orders', { customerId: c.a.id, customerReference: 'PO-SO', lines: [{ productId: product.id, quantity: 2, uomId: product.baseUomId, unitPrice: 1000 }] });
    await good('POST', `/sales/orders/${so.id}/confirm`);
    const made = await good('POST', `/invoicing/integrations/sales-orders/${so.id}/invoice`, { kind: 'REGULAR', basis: 'ORDERED', requestKey: randomUUID() });
    const first = await get(made.invoice.id);
    assert.deepEqual([first.vendorReference, /Gudang 9/.test(first.deliveryAddress)], ['PO-SO', true], 'taken from the order');
    const inv = await post(first);
    const r = await good('POST', `/invoicing/invoices/${inv.id}/credit-note`, { reason: 'Harga salah', reinvoice: true });
    assert.equal(r.invoice.status, 'POSTED');
    assert.equal((await get(inv.id)).paymentState, 'PAID');
    const next = await get(r.replacement.id);
    assert.deepEqual([next.status, next.salesOrderId, next.totalAmount, next.lines[0].salesOrderLineId], ['DRAFT', so.id, inv.totalAmount, inv.lines[0].salesOrderLineId]);
    assert.equal((await post(next)).status, 'POSTED', 'the order can be invoiced again');
    await refused(400, /already credited/, 'POST', `/invoicing/invoices/${inv.id}/credit-note`, { reinvoice: true });
  });

  await t.test('05. Reset a posted invoice to draft: reversed and replaced, or left alone', async () => {
    const inv = await invoice(c.b, 700, { deliveryDate: day(1), dueDate: day(10) });
    const p = await pay(inv);
    await refused(400, /active payments/, 'POST', `/invoicing/invoices/${inv.id}/redraft`, { version: (await get(inv.id)).version });
    assert.equal(await prisma.invoice.count({ where: { partnerId: c.b.id, status: 'DRAFT', totalAmount: 700 } }), 0, 'nothing was made');
    await good('POST', `/invoicing/payments/${p.id}/cancel`, { version: (await good('GET', `/invoicing/payments/${p.id}`)).version, reason: 'salah' });
    const next = await good('POST', `/invoicing/invoices/${inv.id}/redraft`, { version: (await get(inv.id)).version });
    assert.deepEqual([next.status, next.documentNumber, next.totalAmount, next.dueDate.slice(0, 10), next.deliveryDate.slice(0, 10)], ['DRAFT', null, '700.00', day(10), day(1)]);
    const old = await get(inv.id);
    assert.deepEqual([old.status, net(old.journalEntries, '1100')], ['CANCELLED', 0]);
    await refused(400, /Only a posted/, 'POST', `/invoicing/invoices/${next.id}/redraft`, { version: next.version });
  });

  await t.test('06. Deferred revenue waits on a liability and comes back; its credit note does the opposite', async () => {
    const line = { description: 'Langganan', quantity: 1, unitPrice: 1200, deferredStartDate: `${day().slice(0, 4)}-01-01`, deferredEndDate: `${Number(day().slice(0, 4)) + 1}-12-31`, deductiblePercent: 10 };
    const inv = await invoice(c.a, 0, { invoiceDate: `${day().slice(0, 4)}-01-01`, lines: [line] });
    assert.equal(inv.lines[0].deductiblePercent, '100.00', 'no private share on a sale');
    const booked = inv.deferrals.filter((d) => d.entryNumber).reduce((s, d) => s + Number(d.amount), 0);
    assert.equal(inv.deferrals.reduce((s, d) => s + Number(d.amount), 0), 1200);
    assert.ok(Math.abs(net(inv.journalEntries, '4100') + booked) < 0.01, 'only the months that ended are revenue');
    assert.ok(Math.abs(net(inv.journalEntries, '2210') + (1200 - booked)) < 0.01, 'the rest is a liability');
    const r = await good('POST', `/invoicing/invoices/${inv.id}/credit-note`);
    const cn = await post(await get(r.invoice.id));
    assert.ok(net(cn.journalEntries, '2210') > 0, 'the credit note takes the liability back');
  });

  await t.test('07. Lists: summary, payments with a signed total, batches per direction, customers with balance', async () => {
    const before = await good('GET', '/invoicing/documents-summary?type=CUSTOMER_INVOICE');
    await invoice(c.a, 90, { invoiceDate: day(-9), dueDate: day(-3) });
    const after = await good('GET', '/invoicing/documents-summary?type=CUSTOMER_INVOICE');
    assert.deepEqual([after.overdue.count - before.overdue.count, Number(after.overdue.amount) - Number(before.overdue.amount)], [1, 90]);
    await refused(400, null, 'GET', '/invoicing/documents-summary?type=X');

    const received = await pay(await invoice(c.a, 1000));
    const list = await good('GET', `/invoicing/payments?partnerType=CUSTOMER&partnerId=${c.a.id}&limit=200`);
    const signed = list.items.filter((p) => p.status !== 'CANCELLED').reduce((s, p) => s + (p.direction === 'INBOUND' ? 1 : -1) * Number(p.amount), 0);
    assert.equal(Number(list.totalAmount), signed);
    assert.equal(signed, 700, '1000 in, 300 paid back');

    const batch = await good('POST', '/invoicing/batch-payments', { direction: 'INBOUND', journalId: c.bank, methodLine: 'Manual Payment', paymentIds: [received.id] });
    assert.ok((await good('GET', '/invoicing/batch-payments?direction=INBOUND&limit=200')).items.some((b) => b.id === batch.id));
    assert.ok(!(await good('GET', '/invoicing/batch-payments?direction=OUTBOUND&limit=200')).items.some((b) => b.id === batch.id));

    const customers = await good('GET', `/invoicing/customers?search=${TAG}&sortBy=name`);
    assert.deepEqual(customers.items.map((x) => x.id), [c.a.id, c.b.id]);
    assert.equal(customers.items[0].salespersonName, admin.session.user.fullName);
    assert.ok(Number(customers.items[0].overdueAmount) >= 90);
    assert.equal((await good('GET', `/invoicing/vendors?search=${TAG}`)).total, 0);
  });

  await t.test('08. Send by email: only what is posted, with a line in the history', async () => {
    const mail = { recipientEmail: 'a@contoh.test', subject: `Faktur ${TAG}`, bodyText: 'Terlampir.' };
    await refused(400, /Only a posted/, 'POST', `/invoicing/invoices/${(await draft(c.a, 5)).id}/send`, mail);
    const inv = await invoice(c.a, 10);
    await refused(400, /single line/, 'POST', `/invoicing/invoices/${inv.id}/send`, { ...mail, subject: 'a\nBcc: x@y.z' });
    const logged = () => prisma.chatterMessage.count({ where: { documentType: 'INVOICE', documentId: inv.id, body: { contains: 'Sent by email' } } });
    if (!process.env.MAIL_SINK_FILE) {
      await refused(503, null, 'POST', `/invoicing/invoices/${inv.id}/send`, mail);
      return assert.equal(await logged(), 0);
    }
    await good('POST', `/invoicing/invoices/${inv.id}/send`, mail);
    assert.equal(await logged(), 1);
  });

  await t.test('09. Salesperson: from the customer, else the user; only active users of the company', async () => {
    const staff = await prisma.user.findFirstOrThrow({ where: { tenantId, email: 'staff@nusa.erp' } });
    const outsider = !(await prisma.membership.findFirst({ where: { userId: staff.id, companyId } }));
    if (outsider) await refused(400, /active user of this company/, 'POST', '/invoicing/invoices', { documentType: 'CUSTOMER_INVOICE', partnerId: c.a.id, salespersonId: staff.id, lines: [{ description: 'x', quantity: 1, unitPrice: 1 }] });
    if (outsider) await prisma.membership.create({ data: { tenantId, companyId, userId: staff.id } });
    c.staff = staff;
    await prisma.contact.update({ where: { id: c.b.id }, data: { salespersonId: staff.id } });
    const me = admin.session.user;
    const byContact = await draft(c.b, 40);
    assert.deepEqual([byContact.salespersonId, byContact.salespersonName], [staff.id, staff.fullName]);
    assert.equal((await draft(c.b, 41, { salespersonId: me.id })).salespersonId, me.id);
    assert.equal((await draft(c.b, 42, { salespersonId: null })).salespersonId, null, 'left empty on purpose');
    await prisma.membership.updateMany({ where: { userId: staff.id, companyId }, data: { isActive: false } });
    assert.equal((await draft(c.b, 43)).salespersonId, me.id, 'who left is skipped');
    assert.equal((await good('POST', `/invoicing/invoices/${byContact.id}/duplicate`)).salespersonId, me.id);
    const kept = await good('PUT', `/invoicing/invoices/${byContact.id}`, { version: byContact.version, salespersonId: staff.id, notes: 'x' });
    assert.equal(kept.salespersonId, staff.id, 'the one it already had may stay');
    const inv = await post(kept);
    const cn = await good('POST', `/invoicing/invoices/${inv.id}/credit-note`);
    assert.equal((await get(cn.invoice.id)).salespersonId, staff.id);
    assert.ok((await good('GET', `/invoicing/invoices?salespersonId=${staff.id}`)).items.every((i) => i.salespersonId === staff.id));
    const vendor = await contact('Vendor', { isCustomer: false, isVendor: true });
    const bill = await good('POST', '/invoicing/invoices', { documentType: 'VENDOR_BILL', partnerId: vendor.id, salespersonId: me.id, lines: [{ description: 'x', quantity: 1, unitPrice: 1 }] });
    assert.equal(bill.salespersonId, null, 'a bill has none');
  });

  await t.test('10. A second sales journal: its own numbers, its entry, and the credit note follows or goes elsewhere', async () => {
    const code = `X${TAG}`;
    const journals = await good('POST', '/invoicing/journals', { code, name: 'Penjualan ekspor', type: 'SALES' });
    const extra = journals.find((j) => j.code === code);
    const buys = (await good('POST', '/invoicing/journals', { code: `B${TAG}`, name: 'Pembelian impor', type: 'PURCHASE' })).find((j) => j.code === `B${TAG}`);
    const sales = journals.find((j) => j.code === 'INV');
    await refused(400, /active sales journal/, 'POST', '/invoicing/invoices', { documentType: 'CUSTOMER_INVOICE', partnerId: c.a.id, journalId: buys.id, lines: [{ description: 'x', quantity: 1, unitPrice: 1 }] });
    await refused(400, /active sales journal/, 'POST', '/invoicing/invoices', { documentType: 'CUSTOMER_INVOICE', partnerId: c.a.id, journalId: c.bank, lines: [{ description: 'x', quantity: 1, unitPrice: 1 }] });

    const year = day().slice(0, 4);
    const inv = await invoice(c.a, 200, { journalId: extra.id });
    assert.deepEqual([inv.documentNumber, inv.journalEntries[0].journalCode, inv.journalLabel], [`INV/${code}/${year}/000001`, code, `${code} · Penjualan ekspor`]);
    assert.match((await invoice(c.a, 1)).documentNumber, new RegExp(`^INV/${year}/`), 'the default journal numbers as before');
    assert.match((await invoice(c.a, 1, { journalId: sales.id })).documentNumber, new RegExp(`^INV/${year}/`), 'also when it is chosen by name');

    const note = async (over) => get((await good('POST', `/invoicing/invoices/${(await invoice(c.a, 50, { journalId: extra.id })).id}/credit-note`, over)).invoice.id);
    const same = await post(await note({}));
    assert.deepEqual([same.documentNumber, same.journalId], [`RINV/${code}/${year}/000001`, extra.id]);
    assert.match((await post(await note({ journalId: sales.id }))).documentNumber, new RegExp(`^RINV/${year}/`));
    await refused(400, /active sales journal/, 'POST', `/invoicing/invoices/${inv.id}/credit-note`, { journalId: buys.id });
    assert.equal((await good('POST', `/invoicing/invoices/${inv.id}/duplicate`)).journalId, extra.id);
    const again = await good('POST', `/invoicing/invoices/${inv.id}/redraft`, { version: inv.version });
    assert.equal(again.journalId, extra.id);
  });

  await t.test('11. Payment back to draft: undone on its own day, changed, confirmed again under the same number', async () => {
    const inv = await invoice(c.a, 1000, { invoiceDate: day(-6) });
    const other = await invoice(c.a, 400, { invoiceDate: day(-6) });
    const make = (allocations, extra = {}) => good('POST', '/invoicing/payments', { idempotencyKey: randomUUID(), journalId: c.bank, method: 'BANK_TRANSFER', paymentDate: day(-4), allocations, ...extra });
    const reset = (p) => good('POST', `/invoicing/payments/${p.id}/reset-to-draft`, { version: p.version });
    const p = await make([{ invoiceId: inv.id, amount: 1000 }, { invoiceId: other.id, amount: 400 }]);
    await refused(409, /Concurrency/, 'POST', `/invoicing/payments/${p.id}/reset-to-draft`, { version: p.version + 1 });

    const d = await reset(p);
    assert.deepEqual([d.status, d.paymentNumber, d.allocations.length, d.draft.allocations.length], ['DRAFT', p.paymentNumber, 0, 2]);
    assert.equal(net(d.journalEntries, '1100'), 0);
    assert.deepEqual(d.journalEntries.map((e) => e.date.slice(0, 10)), [day(-4), day(-4)], 'nothing is left on any day in between');
    assert.deepEqual([(await get(inv.id)).paymentState, (await get(other.id)).amountDue], ['NOT_PAID', '400.00']);
    await refused(409, /already a draft/, 'POST', `/invoicing/payments/${p.id}/reset-to-draft`, { version: d.version });
    await refused(400, /Cancel it instead of deleting/, 'DELETE', `/invoicing/payments/${p.id}`);

    const changed = await good('PUT', `/invoicing/payments/${p.id}`, { idempotencyKey: randomUUID(), version: d.version, journalId: c.bank, method: 'BANK_TRANSFER', paymentDate: day(-3), allocations: [{ invoiceId: inv.id, amount: 600 }] });
    const q = await good('POST', `/invoicing/payments/${p.id}/confirm`, { version: changed.version });
    assert.deepEqual([q.status, q.paymentNumber, q.journalEntries.length, net(q.journalEntries, '1100')], ['POSTED', p.paymentNumber, 3, -600]);
    assert.equal((await get(inv.id)).amountDue, '400.00');
    const twice = await reset(q);
    const r = await good('POST', `/invoicing/payments/${p.id}/confirm`, { version: twice.version });
    assert.equal(net(r.journalEntries, '1100'), -600, 'as often as needed');

    // Cancelled first, then opened again; a draft that has a number is cancelled, not deleted
    const gone = await good('POST', `/invoicing/payments/${p.id}/cancel`, { version: r.version, reason: 'Salah' });
    const back = await reset(gone);
    assert.deepEqual([back.draft.allocations, back.cancelReason], [[{ invoiceId: inv.id, amount: 600 }], null]);
    const dropped = await good('POST', `/invoicing/payments/${p.id}/cancel`, { version: back.version, reason: 'Batal' });
    assert.deepEqual([dropped.status, net(dropped.journalEntries, '1100')], ['CANCELLED', 0]);
    assert.equal((await reset(dropped)).draft.allocations.length, 1, 'and the request is still known');
  });

  await t.test('12. Back to draft: differences, credits, refunds, batches and closed periods', async () => {
    const make = (allocations, extra = {}) => good('POST', '/invoicing/payments', { idempotencyKey: randomUUID(), journalId: c.bank, method: 'BANK_TRANSFER', allocations, ...extra });
    const path = (p) => `/invoicing/payments/${p.id}/reset-to-draft`;
    const fresh = (p) => good('GET', `/invoicing/payments/${p.id}`);
    const loss = await prisma.financialAccount.findFirstOrThrow({ where: { companyId, type: 'EXPENSE', isActive: true, role: null } });

    const inv = await invoice(c.a, 1000);
    const short = await make([{ invoiceId: inv.id, amount: 1000 }], { amount: 990, differenceHandling: 'WRITE_OFF', writeoffAccountId: loss.id });
    const d = await good('POST', path(short), { version: short.version });
    assert.deepEqual([d.draft.differenceHandling, d.draft.writeoffAccountId, d.draft.amount], ['WRITE_OFF', loss.id, 990]);
    const again = await good('POST', `/invoicing/payments/${short.id}/confirm`, { version: d.version });
    assert.deepEqual([(await get(inv.id)).paymentState, net(again.journalEntries, loss.code)], ['PAID', 10]);
    // Made before the request was kept: how the difference was settled is unknown
    await prisma.payment.update({ where: { id: short.id }, data: { draftRequest: null } }).catch(() => prisma.$executeRaw`UPDATE mod_invoicing_payments SET "draftRequest" = NULL WHERE id = ${short.id}`);
    await refused(400, /not known any more/, 'POST', path(short), { version: again.version });

    // An advance that was applied to an invoice later goes back with that invoice
    const advance = await make([], { amount: 500, partnerId: c.a.id, partnerType: 'CUSTOMER' });
    const later = await invoice(c.a, 300);
    await good('POST', `/invoicing/invoices/${later.id}/credits`, { paymentId: advance.id });
    const back = await good('POST', path(advance), { version: advance.version });
    assert.deepEqual([back.draft.amount, back.draft.allocations], [500, [{ invoiceId: later.id, amount: 300 }]]);
    assert.equal((await get(later.id)).paymentState, 'NOT_PAID');

    const held = await make([], { amount: 80, partnerId: c.a.id, partnerType: 'CUSTOMER' });
    const refund = await good('POST', `/invoicing/payments/${held.id}/refund`, { idempotencyKey: randomUUID(), journalId: c.bank, method: 'BANK_TRANSFER' });
    await refused(400, /was refunded/, 'POST', path(held), { version: held.version });
    await refused(400, /A refund gives back/, 'POST', path(refund), { version: refund.version });

    const inBatch = await make([], { amount: 70, partnerId: c.a.id, partnerType: 'CUSTOMER' });
    const batch = await good('POST', '/invoicing/batch-payments', { direction: 'INBOUND', journalId: c.bank, methodLine: 'Manual Payment', paymentIds: [inBatch.id] });
    await refused(400, /Take it out of the batch/, 'POST', path(inBatch), { version: (await fresh(inBatch)).version });
    assert.ok(batch.id);

    const old = await make([], { amount: 60, partnerId: c.a.id, partnerType: 'CUSTOMER', paymentDate: '2020-05-10' });
    const period = await prisma.accountingPeriod.create({ data: { tenantId, companyId, name: `Mei 2020 ${TAG}`, startDate: new Date('2020-05-01'), endDate: new Date('2020-05-31'), status: 'LOCKED' } });
    await refused(400, /locked accounting period/, 'POST', path(old), { version: old.version });
    assert.equal((await fresh(old)).status, 'POSTED');
    await prisma.accountingPeriod.delete({ where: { id: period.id } });
    await refused(404, null, 'POST', `/invoicing/payments/${randomUUID()}/reset-to-draft`, { version: 1 });
  });

  await t.test('13. Graphs add up to the lists, and follow their filters', async () => {
    const money = (rows, key) => rows.reduce((s, r) => s + Number(r[key]), 0);
    const base = `partnerId=${c.a.id}&documentType=CUSTOMER_INVOICE`;
    const list = await good('GET', `/invoicing/invoices?${base}&limit=200`);
    const live = list.items.filter((i) => i.status !== 'CANCELLED');
    for (const groupBy of ['month', 'partner', 'salesperson']) {
      const rows = await good('GET', `/invoicing/invoices/graph?${base}&groupBy=${groupBy}`);
      assert.deepEqual([rows.reduce((s, r) => s + r.count, 0), money(rows, 'totalAmount'), money(rows, 'amountDue')], [live.length, money(live, 'totalAmount'), Number(list.totals.amountDue)], groupBy);
    }
    assert.equal((await good('GET', `/invoicing/invoices/graph?${base}&groupBy=partner`))[0].label, c.a.name);
    const states = await good('GET', `/invoicing/invoices/graph?${base}&groupBy=status`);
    const count = (key) => states.find((r) => r.key === key)?.count ?? 0;
    assert.deepEqual([count('DRAFT'), count('CANCELLED')], [list.items.filter((i) => i.status === 'DRAFT').length, list.items.length - live.length]);
    assert.equal((await good('GET', `/invoicing/invoices/graph?${base}&status=DRAFT&groupBy=partner`))[0].count, count('DRAFT'));

    const pays = await good('GET', `/invoicing/payments?partnerId=${c.a.id}&limit=200`);
    const moved = pays.items.filter((p) => p.status !== 'CANCELLED');
    for (const groupBy of ['month', 'partner', 'journal', 'method']) {
      const rows = await good('GET', `/invoicing/payments/graph?partnerId=${c.a.id}&groupBy=${groupBy}`);
      assert.deepEqual([rows.reduce((s, r) => s + r.count, 0), money(rows, 'received') - money(rows, 'paid')], [moved.length, Number(pays.totalAmount)], groupBy);
    }
    const perState = await good('GET', `/invoicing/payments/graph?partnerId=${c.a.id}&groupBy=status`);
    for (const r of perState) assert.equal(r.count, pays.items.filter((p) => p.state === r.key).length, r.key);
    await refused(400, /Invalid grouping/, 'GET', '/invoicing/invoices/graph?groupBy=password');
    await refused(400, /Invalid grouping/, 'GET', '/invoicing/payments/graph');
  });

  await t.test('14. Only what has a planned activity', async () => {
    const doc = await draft(c.a, 12);
    const payment = await pay(await invoice(c.a, 13));
    const type = await prisma.activityType.findFirstOrThrow({ where: { tenantId } });
    const plan = (documentType, documentId, status = 'PLANNED', company = companyId) =>
      prisma.recordActivity.create({ data: { tenantId, companyId: company, documentType, documentId, activityTypeId: type.id, summary: 'Telepon', dueDate: new Date(day()), assignedToId: admin.session.user.id, createdById: admin.session.user.id, status } });
    await plan('INVOICE', doc.id);
    await plan('INVOICE', doc.id);
    await plan('PAYMENT_RECEIPT', payment.id);
    await plan('INVOICE', (await draft(c.a, 14)).id, 'DONE');
    assert.deepEqual((await good('GET', `/invoicing/invoices?activity=true&partnerId=${c.a.id}`)).items.map((i) => i.id), [doc.id]);
    assert.deepEqual((await good('GET', `/invoicing/payments?activity=true&partnerId=${c.a.id}`)).items.map((i) => i.id), [payment.id]);
  });
});
