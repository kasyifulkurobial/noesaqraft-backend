// Purchase audit round 4 (U3, U4, U7): bill matching follows the product's purchase policy, partial credit notes on invoices that
// deducted a down payment, and sending an RFQ / purchase order by email. Mail goes to the local SMTP sink (test/_smtp-sink.mjs):
// start it first and start the API with SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_USER= SMTP_PASS= EMAIL_FROM=tests@nusa.test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4000/api/v1';
const SINK_FILE = process.env.MAIL_SINK_FILE || path.join(os.tmpdir(), 'nusa-mail-sink.jsonl');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36);

async function api(method, route, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data };
}
const ok = (r, m) => assert.ok(r.status >= 200 && r.status < 300, `${m}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
const cents = (v) => Math.round(Number(v) * 100);

const sinkMessages = () =>
  fs.existsSync(SINK_FILE)
    ? fs
        .readFileSync(SINK_FILE, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

test('Purchase P1 fixes: bill matching policy, credit notes with down payments, RFQ email', async (t) => {
  const ctx = {};
  const A = () => ({ token: ctx.admin });

  t.after(async () => {
    await prisma.$disconnect();
  });

  const get = (id) => api('GET', `/invoicing/invoices/${id}`, A());
  const post = async (id) => api('POST', `/invoicing/invoices/${id}/post`, { ...A(), body: { version: (await get(id)).data.version } });
  const assertBalanced = (entries) => {
    assert.ok(entries.length > 0, 'the document has a journal entry');
    for (const e of entries) {
      const d = e.lines.reduce((s, l) => s + cents(l.debit), 0);
      const c = e.lines.reduce((s, l) => s + cents(l.credit), 0);
      assert.equal(d, c, `entry ${e.entryNumber} balanced`);
    }
  };
  const entrySum = (entries, code) => entries.flatMap((e) => e.lines).filter((l) => l.accountCode === code).reduce((s, l) => s + cents(l.debit) - cents(l.credit), 0);
  const editBill = async (id, quantities) => {
    const draft = (await get(id)).data;
    return api('PUT', `/invoicing/invoices/${id}`, {
      ...A(),
      body: { version: draft.version, lines: draft.lines.map((l, i) => ({ quantity: quantities[i] ?? Number(l.quantity), unitPrice: Number(l.unitPrice) })) },
    });
  };
  const receive = async (poId, done) => {
    const receipt = (await api('GET', `/inventory/operations?purchaseOrderId=${poId}`, A())).data.items.find((o) => o.status !== 'DONE' && o.status !== 'CANCELLED');
    const r = (await api('GET', `/inventory/operations/${receipt.id}`, A())).data;
    const v = await api('POST', `/inventory/operations/${r.id}/validate`, { ...A(), body: { version: r.version, lines: [{ lineId: r.lines[0].id, doneQuantity: done }] } });
    ok(v, `receive ${done}`);
  };
  const purchaseOrder = async (productId, uomId, quantity, unitPrice = 500) => {
    const po = await api('POST', '/purchase/orders', { ...A(), body: { vendorId: ctx.vendor, lines: [{ productId, quantity, uomId, unitPrice }] } });
    ok(po, 'create PO');
    ok(await api('POST', `/purchase/orders/${po.data.id}/confirm`, A()), 'confirm PO');
    return po.data;
  };

  await t.test('01. Session and fixtures', async () => {
    const admin = (await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data;
    ctx.admin = admin.token;
    ctx.tenantId = admin.session.tenant.id;
    ctx.hqId = admin.session.activeCompany.id;
    const staff = (await api('POST', '/auth/login', { body: { email: 'staff@nusa.erp', password: 'Staff123!' } })).data;
    ctx.staff = staff.token;
    for (const moduleId of ['purchase', 'sales', 'inventory', 'invoicing', 'accounting']) {
      await prisma.moduleInstallation.upsert({
        where: { tenantId_moduleId: { tenantId: ctx.tenantId, moduleId } },
        update: { status: 'INSTALLED' },
        create: { tenantId: ctx.tenantId, moduleId, installedVersion: '1.0.0', status: 'INSTALLED' },
      });
    }
    await prisma.billMatchPolicy.deleteMany({ where: { companyId: ctx.hqId } });
    const uoms = await prisma.uom.findMany({ where: { tenantId: ctx.tenantId } });
    ctx.pcs = uoms.find((u) => u.symbol === 'pcs').id;
    ctx.svcUom = uoms.find((u) => u.symbol === 'service').id;
    const product = (name, extra = {}) =>
      prisma.product.create({
        data: { tenantId: ctx.tenantId, companyId: ctx.hqId, name: `${name} ${TAG}`, internalReference: `P1-${TAG}-${name.slice(0, 4).toUpperCase()}`, productType: 'GOODS', baseUomId: ctx.pcs, salePrice: 1000, purchasePrice: 500, ...extra },
      });
    ctx.ordered = (await product('Ordered', { purchasePolicy: 'ORDERED' })).id;
    ctx.received = (await product('Received', { purchasePolicy: 'RECEIVED' })).id;
    ctx.seat = (await product('Seat', { productType: 'SERVICE', baseUomId: ctx.svcUom, salePrice: 1250000, purchasePrice: 0 })).id;
    const contact = (name, extra) => prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.hqId, type: 'COMPANY', name: `${name} ${TAG}`, ...extra } });
    ctx.vendor = (await contact('Vendor P1', { isVendor: true, email: `vendor-${TAG}@example.test` })).id;
    ctx.vendorNoEmail = (await contact('Vendor tanpa email', { isVendor: true })).id;
    ctx.customer = (await contact('Customer P1', { isCustomer: true })).id;
  });

  await t.test('02. U3: a product billed on ordered quantities is compared with the order, not the receipts', async () => {
    const po = await purchaseOrder(ctx.ordered, ctx.pcs, 10);
    await receive(po.id, 6);
    const bill = await api('POST', `/invoicing/integrations/purchase-orders/${po.id}/bill`, { ...A(), body: { requestKey: randomUUID() } });
    ok(bill, 'create bill');
    const id = bill.data.invoice.id;
    const draft = (await get(id)).data;
    assert.equal(Number(draft.lines[0].quantity), 10, 'Create bill suggests the ordered quantity for the ordered-quantities policy');
    const match = (await api('GET', `/accounting/matching/bills/${id}`, A())).data;
    assert.equal(match.lines[0].classification, 'MATCHED', JSON.stringify(match.lines[0]));
    assert.equal(match.lines[0].receivedQuantity, '6', 'the received quantity is still reported');
    assert.equal(match.blockingCount, 0);
    ok(await post(id), 'the bill the system suggested can be posted');

    const over = await api('POST', `/invoicing/integrations/purchase-orders/${(await purchaseOrder(ctx.ordered, ctx.pcs, 10)).id}/bill`, { ...A(), body: { requestKey: randomUUID() } });
    ok(over, 'second bill');
    ok(await editBill(over.data.invoice.id, [12]), 'bill 12 of 10 ordered');
    const m = (await api('GET', `/accounting/matching/bills/${over.data.invoice.id}`, A())).data.lines[0];
    assert.equal(m.classification, 'QUANTITY_MISMATCH', 'billing more than ordered is still caught');
    assert.match(m.reasons[0], /ordered 10/);
    assert.equal((await post(over.data.invoice.id)).status, 400, 'and it cannot be posted');
  });

  await t.test('03. U3: a product billed on received quantities is held to what was received', async () => {
    const po = await purchaseOrder(ctx.received, ctx.pcs, 10);
    const early = await api('POST', `/invoicing/integrations/purchase-orders/${po.id}/bill`, { ...A(), body: { requestKey: randomUUID() } });
    assert.equal(early.status, 400, 'nothing received yet: Create bill suggests nothing for the received-quantities policy');
    await receive(po.id, 6);
    const bill = await api('POST', `/invoicing/integrations/purchase-orders/${po.id}/bill`, { ...A(), body: { requestKey: randomUUID() } });
    ok(bill, 'create bill');
    const id = bill.data.invoice.id;
    assert.equal(Number((await get(id)).data.lines[0].quantity), 6, 'Create bill suggests the received quantity');
    assert.equal((await api('GET', `/accounting/matching/bills/${id}`, A())).data.lines[0].classification, 'MATCHED');
    ok(await editBill(id, [10]), 'bill 10 with 6 received');
    const m = (await api('GET', `/accounting/matching/bills/${id}`, A())).data.lines[0];
    assert.equal(m.classification, 'QUANTITY_MISMATCH');
    assert.match(m.reasons[0], /received 6/);
    assert.equal((await post(id)).status, 400, 'posting is blocked for the received-quantities policy');
    ok(await editBill(id, [6]), 'back to 6');
    ok(await post(id), 'posts once it matches the receipt');
  });

  await t.test('04. U4: a partial credit note of an invoice with a down payment deduction credits the returned lines', async () => {
    const so = await api('POST', '/sales/orders', { ...A(), body: { customerId: ctx.customer, lines: [{ productId: ctx.seat, quantity: 3, uomId: ctx.svcUom, unitPrice: 1250000 }] } });
    ok(so, 'create SO');
    ok(await api('POST', `/sales/orders/${so.data.id}/confirm`, A()), 'confirm');
    const dp = await api('POST', `/invoicing/integrations/sales-orders/${so.data.id}/invoice`, { ...A(), body: { kind: 'DOWN_PAYMENT_PERCENT', percent: 30, requestKey: randomUUID() } });
    ok(dp, 'down payment');
    assert.equal(dp.data.invoice.totalAmount, '1125000.00');
    ok(await post(dp.data.invoice.id), 'post down payment');
    const fin = await api('POST', `/invoicing/integrations/sales-orders/${so.data.id}/invoice`, { ...A(), body: { kind: 'REGULAR', requestKey: randomUUID() } });
    ok(fin, 'final invoice');
    assert.equal(fin.data.invoice.totalAmount, '2625000.00', 'invoice with the automatic deduction');
    ok(await post(fin.data.invoice.id), 'post invoice');

    const cn1 = await api('POST', `/invoicing/invoices/${fin.data.invoice.id}/credit-note`, A());
    ok(cn1, 'credit note');
    let draft = (await get(cn1.data.invoice.id)).data;
    assert.equal(draft.totalAmount, '2625000.00', 'a new credit note starts as the full reversal');
    const lines = (productQty, extra = {}) => draft.lines.map((l) => (l.lineKind === 'PRODUCT' ? { quantity: productQty, unitPrice: Number(l.unitPrice) } : { quantity: 1, unitPrice: 0, ...extra }));
    const edit = (productQty, extra) => api('PUT', `/invoicing/invoices/${draft.id}`, { ...A(), body: { version: draft.version, lines: lines(productQty, extra) } });

    ok(await edit(1), 'return 1 seat');
    draft = (await get(draft.id)).data;
    assert.equal(draft.totalAmount, '1250000.00', 'returning 1 seat credits Rp 1.250.000, not Rp 125.000');
    const deduction = draft.lines.find((l) => l.lineKind === 'DOWN_PAYMENT_DEDUCTION');
    assert.equal(deduction.totalAmount, '0.00', 'the down payment deduction is not reversed on a partial credit note');
    const posted1 = await post(draft.id);
    ok(posted1, 'post the partial credit note');
    assert.equal(posted1.data.totalAmount, '1250000.00');
    assertBalanced(posted1.data.journalEntries);
    assert.equal(entrySum(posted1.data.journalEntries, '2200'), 0, 'the down payment liability is untouched');
    assert.equal(entrySum(posted1.data.journalEntries, '4100'), 125000000, 'revenue reversed for the returned seat');

    const cn2 = await api('POST', `/invoicing/invoices/${fin.data.invoice.id}/credit-note`, A());
    ok(cn2, 'second credit note');
    draft = (await get(cn2.data.invoice.id)).data;
    ok(await edit(2), 'return the other 2 seats');
    draft = (await get(draft.id)).data;
    assert.equal(draft.totalAmount, '1375000.00', 'the credit note that completes the credit gives the deduction back: 2 x 1.250.000 - 1.125.000');
    const posted2 = await post(draft.id);
    ok(posted2, 'post the completing credit note');
    assertBalanced(posted2.data.journalEntries);
    assert.equal(entrySum(posted2.data.journalEntries, '2200'), -112500000, 'the deduction is given back: down payment liability credited again');
    const credited = (await get(fin.data.invoice.id)).data;
    assert.equal(credited.totalAmount, '2625000.00');
    const third = await api('POST', `/invoicing/invoices/${fin.data.invoice.id}/credit-note`, A());
    assert.equal(third.status, 400, 'the invoice is credited in full');
  });

  await t.test('05. U4: the deduction is given back whole by a full credit note, or when selected explicitly', async () => {
    const run = async (quantity) => {
      const so = await api('POST', '/sales/orders', { ...A(), body: { customerId: ctx.customer, lines: [{ productId: ctx.seat, quantity, uomId: ctx.svcUom, unitPrice: 1250000 }] } });
      ok(await api('POST', `/sales/orders/${so.data.id}/confirm`, A()), 'confirm');
      const dp = await api('POST', `/invoicing/integrations/sales-orders/${so.data.id}/invoice`, { ...A(), body: { kind: 'DOWN_PAYMENT_PERCENT', percent: 30, requestKey: randomUUID() } });
      ok(await post(dp.data.invoice.id), 'post down payment');
      const fin = await api('POST', `/invoicing/integrations/sales-orders/${so.data.id}/invoice`, { ...A(), body: { kind: 'REGULAR', requestKey: randomUUID() } });
      ok(await post(fin.data.invoice.id), 'post invoice');
      return fin.data.invoice;
    };
    const full = await run(4);
    const cnFull = await api('POST', `/invoicing/invoices/${full.id}/credit-note`, A());
    const fullPosted = await post(cnFull.data.invoice.id);
    ok(fullPosted, 'post the full credit note');
    assert.equal(fullPosted.data.totalAmount, full.totalAmount, 'the full credit note reverses the whole invoice');
    assertBalanced(fullPosted.data.journalEntries);
    assert.equal(entrySum(fullPosted.data.journalEntries, '2200'), -150000000, 'the deduction is reversed with the invoice');

    const partial = await run(4);
    const cn = await api('POST', `/invoicing/invoices/${partial.id}/credit-note`, A());
    const draft = (await get(cn.data.invoice.id)).data;
    const edit = await api('PUT', `/invoicing/invoices/${draft.id}`, {
      ...A(),
      body: { version: draft.version, lines: draft.lines.map((l) => (l.lineKind === 'PRODUCT' ? { quantity: 3, unitPrice: Number(l.unitPrice) } : { quantity: 1, unitPrice: 0, reverseDownPayment: true })) },
    });
    ok(edit, 'partial with the deduction selected');
    assert.equal(edit.data.totalAmount, '2250000.00', '3 x 1.250.000 - 1.500.000');
    const posted = await post(draft.id);
    ok(posted, 'post');
    assertBalanced(posted.data.journalEntries);
    const bad = await api('PUT', `/invoicing/invoices/${draft.id}`, { ...A(), body: { version: 1, lines: [{ quantity: 1, unitPrice: 1, reverseDownPayment: 'yes' }] } });
    assert.equal(bad.status, 400, 'a malformed flag is a 400');
  });

  await t.test('06. U7: Send RFQ by email with the PDF, RFQ becomes SENT, the mail is logged', async () => {
    const po = await api('POST', '/purchase/orders', { ...A(), body: { vendorId: ctx.vendor, lines: [{ productId: ctx.ordered, quantity: 3, uomId: ctx.pcs, unitPrice: 500 }] } });
    ok(po, 'create RFQ');
    ctx.rfq = po.data;
    assert.equal(po.data.status, 'DRAFT');
    const before = sinkMessages().length;
    const sent = await api('POST', `/purchase/orders/${po.data.id}/send-email`, { ...A(), body: {} });
    ok(sent, 'send RFQ');
    assert.equal(sent.data.order.status, 'RFQ_SENT', 'a draft RFQ becomes sent, like Odoo');
    assert.equal(sent.data.recipientEmail, `vendor-${TAG}@example.test`, 'the recipient defaults to the vendor email');
    const mails = sinkMessages().slice(before);
    assert.equal(mails.length, 1, 'exactly one mail reached the sink');
    const mail = mails[0];
    assert.deepEqual(mail.to, [`vendor-${TAG}@example.test`]);
    assert.match(mail.data, new RegExp(`Subject: Request for Quotation ${po.data.documentNumber.replace(/\//g, '\\/')}`));
    assert.match(mail.data, /Content-Type: application\/pdf/);
    assert.match(mail.data, /filename=/);
    const pdfBase64 = mail.data.match(/Content-Disposition: attachment; filename=[^\r\n]*\r?\n\r?\n([\s\S]*?)\r?\n--/)?.[1]?.replace(/\s+/g, '');
    assert.ok(pdfBase64, 'the PDF is attached');
    assert.equal(Buffer.from(pdfBase64, 'base64').subarray(0, 4).toString(), '%PDF');
    assert.match(mail.data, /Yth\. Bapak\/Ibu/, 'the body is Indonesian');

    const feed = await api('GET', `/chatter/feed?documentType=PURCHASE_ORDER&documentId=${po.data.id}`, A());
    ok(feed, 'chatter feed');
    assert.equal(feed.data.mailLogs.length, 1, 'the mail is logged in the order chatter');
    assert.equal(feed.data.mailLogs[0].recipientEmail, `vendor-${TAG}@example.test`);
    assert.equal(feed.data.mailLogs[0].hasAttachment, true);
  });

  await t.test('07. U7: after confirmation the mail is a Purchase Order, overrides apply, input is validated', async () => {
    ok(await api('POST', `/purchase/orders/${ctx.rfq.id}/confirm`, A()), 'confirm');
    const before = sinkMessages().length;
    const sent = await api('POST', `/purchase/orders/${ctx.rfq.id}/send-email`, { ...A(), body: { recipientEmail: `other-${TAG}@example.test`, bodyText: 'Mohon konfirmasi pesanan terlampir.' } });
    ok(sent, 'send PO');
    assert.equal(sent.data.order.status, 'CONFIRMED', 'a confirmed order keeps its status');
    const mail = sinkMessages().slice(before)[0];
    assert.deepEqual(mail.to, [`other-${TAG}@example.test`]);
    assert.match(mail.data, new RegExp(`Subject: Purchase Order ${ctx.rfq.documentNumber.replace(/\//g, '\\/')}`));
    assert.match(mail.data, /Mohon konfirmasi pesanan terlampir\./);

    const noPdf = await api('POST', `/purchase/orders/${ctx.rfq.id}/send-email`, { ...A(), body: { attachPdf: false } });
    ok(noPdf, 'send without the PDF');
    assert.doesNotMatch(sinkMessages().at(-1).data, /application\/pdf/);

    assert.equal((await api('POST', `/purchase/orders/${ctx.rfq.id}/send-email`, { ...A(), body: { recipientEmail: 'not-an-email' } })).status, 400);
    assert.equal((await api('POST', `/purchase/orders/${ctx.rfq.id}/send-email`, { ...A(), body: { subject: 'a\nb' } })).status, 400, 'a subject is one line');
    assert.equal((await api('POST', `/purchase/orders/${randomUUID()}/send-email`, { ...A(), body: {} })).status, 404);

    const orphan = await api('POST', '/purchase/orders', { ...A(), body: { vendorId: ctx.vendorNoEmail, lines: [{ productId: ctx.ordered, quantity: 1, uomId: ctx.pcs, unitPrice: 500 }] } });
    ok(orphan, 'RFQ of a vendor without email');
    const count = sinkMessages().length;
    const missing = await api('POST', `/purchase/orders/${orphan.data.id}/send-email`, { ...A(), body: {} });
    assert.equal(missing.status, 400, 'no recipient and no vendor email');
    assert.match(missing.data.message, /email/i);
    assert.equal(sinkMessages().length, count, 'nothing was sent');
    assert.equal((await api('GET', `/purchase/orders/${orphan.data.id}`, A())).data.status, 'DRAFT', 'a failed send leaves the RFQ draft');

    ok(await api('POST', `/purchase/orders/${orphan.data.id}/cancel`, { ...A(), body: { reason: 'Uji' } }), 'cancel');
    const cancelled = await api('POST', `/purchase/orders/${orphan.data.id}/send-email`, { ...A(), body: { recipientEmail: `x-${TAG}@example.test` } });
    assert.equal(cancelled.status, 400, 'a cancelled order is not sent');
  });

  await t.test('08. U7: sending needs purchase update permission', async () => {
    const reject = await api('POST', `/purchase/orders/${ctx.rfq.id}/send-email`, { token: ctx.staff, body: {} });
    assert.ok([401, 403, 404].includes(reject.status), `staff: ${reject.status}`);
    assert.equal((await api('POST', `/purchase/orders/${ctx.rfq.id}/send-email`, { body: {} })).status, 401);
  });
});
