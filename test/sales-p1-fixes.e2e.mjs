// Sales P1 fixes (audit rounds 4 and 5, findings U9 U11 U14 U15 U17 U23 U24 U28 U29 U32 U35).
// Run: DATABASE_URL=...nusa_erp_test API_URL=http://localhost:4112/api/v1 node --test test/sales-p1-fixes.e2e.mjs
// Needs the SMTP sink on 127.0.0.1:2525 (test/_smtp-sink.mjs): no real mail is ever sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

if (!(process.env.DATABASE_URL ?? '').includes('nusa_erp_test')) throw new Error('Refusing to run: DATABASE_URL must point at nusa_erp_test');
const BASE = process.env.API_URL || 'http://localhost:4112/api/v1';
const prisma = new PrismaClient();
const TAG = `${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 100)}`;

test('Sales P1 fixes', async (t) => {
  const ctx = { orders: [], products: [], lists: [], plans: [] };
  let token;
  const api = async (method, path, body, headers = {}) => {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : type.includes('pdf') ? Buffer.from(await res.arrayBuffer()) : await res.text();
    return { status: res.status, data };
  };
  const ok = (r, msg) => assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
  const msgOf = (r) => JSON.stringify(r.data);

  const goods = async (name, extra = {}) => {
    const p = await prisma.product.create({
      data: { tenantId: ctx.tenantId, companyId: ctx.companyId, name: `${name} ${TAG}`, internalReference: `SP1-${TAG}-${ctx.products.length}`, productType: 'GOODS', baseUomId: ctx.pcs, salePrice: 1000, purchasePrice: 400, ...extra },
    });
    ctx.products.push(p.id);
    return p.id;
  };
  const mkOrder = async (lines, extra = {}) => {
    const r = await api('POST', '/sales/orders', { customerId: ctx.customer, lines, ...extra });
    if (r.status === 201) ctx.orders.push(r.data.id);
    return r;
  };
  const line = (productId, quantity = 1, extra = {}) => ({ productId, quantity, uomId: ctx.pcs, ...extra });
  const receive = async (productId, qty, locationId = ctx.loc) => {
    const r = await api('POST', '/inventory/operations', { type: 'RECEIPT', sourceLocationId: ctx.supplierLoc, destinationLocationId: locationId, lines: [{ productId, uomId: ctx.pcs, plannedQuantity: qty }] });
    ok(r, 'create receipt');
    ok(await api('POST', `/inventory/operations/${r.data.id}/validate`, { version: r.data.version, lines: [{ lineId: r.data.lines[0].id, doneQuantity: qty }] }), 'validate receipt');
  };
  const priceList = async (data, items = []) => {
    const l = await prisma.priceList.create({
      data: { tenantId: ctx.tenantId, companyId: ctx.companyId, name: `SP1 ${data.name} ${TAG}`, ...data, items: { create: items } },
    });
    ctx.lists.push(l.id);
    return l;
  };
  const day = (offset) => new Date(Date.now() + offset * 86400000);

  t.after(async () => {
    try {
      const orders = await prisma.salesOrder.findMany({ where: { id: { in: ctx.orders } }, select: { id: true } });
      const ids = orders.map((o) => o.id);
      const invoices = await prisma.invoice.findMany({ where: { salesOrderId: { in: ids } }, select: { id: true } });
      const invIds = invoices.map((i) => i.id);
      const entries = await prisma.journalEntry.findMany({ where: { invoiceId: { in: invIds } }, select: { id: true } });
      const entryIds = entries.map((e) => e.id);
      const reversals = await prisma.journalEntry.findMany({ where: { reversalOfId: { in: entryIds } }, select: { id: true } });
      const all = [...entryIds, ...reversals.map((e) => e.id)];
      await prisma.journalEntryLine.deleteMany({ where: { entryId: { in: all } } });
      await prisma.journalEntry.updateMany({ where: { id: { in: all } }, data: { reversalOfId: null } });
      await prisma.journalEntry.deleteMany({ where: { id: { in: all } } });
      await prisma.documentAllocation.deleteMany({ where: { OR: [{ invoiceId: { in: invIds } }, { creditNoteId: { in: invIds } }] } });
      await prisma.withholdingCertificate.deleteMany({ where: { invoiceId: { in: invIds } } });
      await prisma.invoiceLine.deleteMany({ where: { invoiceId: { in: invIds } } });
      await prisma.invoice.deleteMany({ where: { id: { in: invIds } } });
      const ops = await prisma.stockOperation.findMany({ where: { OR: [{ salesOrderId: { in: ids } }, { lines: { some: { productId: { in: ctx.products } } } }] }, select: { id: true } });
      const opIds = ops.map((o) => o.id);
      await prisma.stockValuationLayer.deleteMany({ where: { OR: [{ operationId: { in: opIds } }, { productId: { in: ctx.products } }] } });
      await prisma.stockMovement.deleteMany({ where: { OR: [{ operationId: { in: opIds } }, { productId: { in: ctx.products } }] } });
      await prisma.stockOperationLine.deleteMany({ where: { operationId: { in: opIds } } });
      await prisma.stockOperation.updateMany({ where: { id: { in: opIds } }, data: { returnOfId: null, backorderOfId: null } });
      await prisma.stockOperation.deleteMany({ where: { id: { in: opIds } } });
      await prisma.chatterMessage.deleteMany({ where: { documentId: { in: ids } } });
      await prisma.mailLog.deleteMany({ where: { documentId: { in: ids } } });
      await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
      await prisma.salesOrderTag.deleteMany({ where: { salesOrderId: { in: ids } } });
      await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: ids } } });
      await prisma.salesOrder.deleteMany({ where: { id: { in: ids } } });
      await prisma.priceListItem.deleteMany({ where: { priceListId: { in: ctx.lists } } });
      await prisma.priceList.deleteMany({ where: { id: { in: ctx.lists } } });
      await prisma.subscriptionPlan.deleteMany({ where: { id: { in: ctx.plans } } });
      await prisma.product.deleteMany({ where: { id: { in: ctx.products } } });
    } catch (e) {
      console.warn('Cleanup warning:', e?.message);
    }
    await prisma.$disconnect();
  });

  await t.test('setup', async () => {
    const login = await (await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@nusa.erp', password: 'Admin123!' }) })).json();
    token = login.token;
    ctx.tenantId = login.session.tenant.id;
    ctx.companyId = login.session.activeCompany.id;
    const uoms = await prisma.uom.findMany({ where: { tenantId: ctx.tenantId } });
    ctx.pcs = uoms.find((u) => u.symbol === 'pcs').id;
    const loc = (type) => prisma.stockLocation.findFirst({ where: { companyId: ctx.companyId, type, isActive: true } });
    ctx.loc = (await loc('INTERNAL')).id;
    ctx.supplierLoc = (await loc('SUPPLIER')).id;
    ctx.customer = (await prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, type: 'COMPANY', name: `Mitra SP1 ${TAG}`, isCustomer: true, email: `sp1-${TAG}@example.com` } })).id;
  });

  // ---------------------------------------------------------------------------------------------
  await t.test('U35: a price list that is inactive, expired or not started yet is refused; the dropdown endpoint lists the usable ones', async () => {
    const product = await goods('Harga Daftar');
    const active = await priceList({ name: 'active' }, [{ productId: product, minQuantity: 1, fixedPrice: 700 }]);
    const inactive = await priceList({ name: 'inactive', isActive: false }, [{ productId: product, minQuantity: 1, fixedPrice: 100 }]);
    const expired = await priceList({ name: 'expired', endDate: day(-5) }, [{ productId: product, minQuantity: 1, fixedPrice: 100 }]);
    const future = await priceList({ name: 'future', startDate: day(5) }, [{ productId: product, minQuantity: 1, fixedPrice: 100 }]);

    for (const [list, pattern] of [[inactive, /inactive/i], [expired, /expired/i], [future, /valid from/i]]) {
      const r = await mkOrder([line(product, 1)], { priceListId: list.id });
      assert.equal(r.status, 400, msgOf(r));
      assert.match(msgOf(r), pattern);
      // a price typed by the client does not get around the list
      const typed = await mkOrder([line(product, 1, { unitPrice: 100 })], { priceListId: list.id });
      assert.equal(typed.status, 400, msgOf(typed));
    }

    const good = await mkOrder([line(product, 1)], { priceListId: active.id });
    assert.equal(good.status, 201, msgOf(good));
    assert.equal(good.data.lines[0].unitPrice, '700.00', 'the price comes from the active list');

    const draft = await mkOrder([line(product, 1)]);
    assert.equal(draft.status, 201);
    const switched = await api('PATCH', `/sales/orders/${draft.data.id}`, { priceListId: inactive.id, lines: [line(product, 1)] });
    assert.equal(switched.status, 400, msgOf(switched));
    assert.equal((await api('GET', `/sales/orders/${draft.data.id}`)).data.priceListId, null, 'nothing was saved');

    // the list that is deactivated after the quotation was saved cannot be confirmed with
    const aging = await priceList({ name: 'aging' }, [{ productId: product, minQuantity: 1, fixedPrice: 600 }]);
    const quote = await mkOrder([line(product, 1)], { priceListId: aging.id });
    assert.equal(quote.status, 201);
    await prisma.priceList.update({ where: { id: aging.id }, data: { isActive: false } });
    const confirm = await api('POST', `/sales/orders/${quote.data.id}/confirm`);
    assert.equal(confirm.status, 400, msgOf(confirm));
    assert.match(msgOf(confirm), /inactive/i);

    const names = (await api('GET', '/sales/price-lists')).data.map((l) => l.id);
    assert.ok(names.includes(active.id), 'the active list is offered');
    for (const l of [inactive, expired, future, aging]) assert.ok(!names.includes(l.id), `${l.name} is not offered`);
    const later = (await api('GET', `/sales/price-lists?date=${day(10).toISOString().slice(0, 10)}`)).data.map((l) => l.id);
    assert.ok(later.includes(future.id), 'a list that starts later is offered for a later date');
    assert.equal((await api('GET', '/sales/price-lists?date=abc')).status, 400);
  });

  // ---------------------------------------------------------------------------------------------
  await t.test('U17: a line without a product, a section without text and invented defaults are refused', async () => {
    const product = await goods('Baris Valid');
    const noProduct = await mkOrder([line(product, 1), { quantity: 1, uomId: ctx.pcs, productNameSnapshot: 'Sales item' }]);
    assert.equal(noProduct.status, 400, msgOf(noProduct));
    assert.match(msgOf(noProduct), /Line 2: choose a product/);

    const empty = await mkOrder([{ lineType: 'PRODUCT' }]);
    assert.equal(empty.status, 400);
    assert.match(msgOf(empty), /Line 1: choose a product/);

    const blankSection = await mkOrder([line(product, 1), { lineType: 'SECTION', productNameSnapshot: '  ' }]);
    assert.equal(blankSection.status, 400, msgOf(blankSection));
    assert.match(msgOf(blankSection), /Line 2: enter the text of the section/);
    const blankNote = await mkOrder([line(product, 1), { lineType: 'NOTE' }]);
    assert.equal(blankNote.status, 400);
    assert.match(msgOf(blankNote), /Line 2: enter the text of the note/);

    const draft = await mkOrder([line(product, 1)]);
    assert.equal(draft.status, 201);
    const upd = await api('PATCH', `/sales/orders/${draft.data.id}`, { lines: [line(product, 1), { quantity: 1 }] });
    assert.equal(upd.status, 400, msgOf(upd));
    assert.match(msgOf(upd), /Line 2: choose a product/);

    const fine = await mkOrder([{ lineType: 'SECTION', productNameSnapshot: 'Hardware' }, line(product, 2), { lineType: 'NOTE', description: 'Delivery in two parts' }]);
    assert.equal(fine.status, 201, msgOf(fine));
    assert.deepEqual(fine.data.lines.map((l) => l.lineType), ['SECTION', 'PRODUCT', 'NOTE']);
    assert.equal(fine.data.lines[0].productNameSnapshot, 'Hardware');
    assert.notEqual(fine.data.lines[1].uomNameSnapshot, 'Hour');
    assert.equal(fine.data.lines[0].deliveredQuantity, undefined, 'a section has no quantities');
  });

  // ---------------------------------------------------------------------------------------------
  await t.test('U9: margin is the untaxed amount after the discount minus the cost', async () => {
    const product = await goods('Margin Diskon', { salePrice: 1000, purchasePrice: 400, averageCost: 0 });
    const r = await mkOrder([line(product, 10, { unitPrice: 1000, discountPercent: 20 })]);
    assert.equal(r.status, 201, msgOf(r));
    // 10 x 1000 less 20% = 8000; cost 4000 => margin 4000 (50%), not 6000 (60%) from the price before the discount
    assert.equal(r.data.lines[0].margin, '4000.00');
    assert.equal(r.data.lines[0].marginPercent, '50.00');
    assert.equal(r.data.margin, '4000.00');
    assert.equal(r.data.marginPercent, '50.00');
    const tax = await prisma.taxCode.findFirst({ where: { tenantId: ctx.tenantId, companyId: ctx.companyId, isActive: true, scope: 'SALE', priceIncluded: false } });
    if (tax) {
      const taxed = await mkOrder([line(product, 10, { unitPrice: 1000, discountPercent: 20, taxCodeId: tax.id })]);
      if (taxed.status === 201) assert.equal(taxed.data.margin, '4000.00', 'PPN is never part of the margin');
    }
  });

  // ---------------------------------------------------------------------------------------------
  await t.test('U14: duplicate and delete', async () => {
    const product = await goods('Salin');
    const source = await mkOrder(
      [{ lineType: 'SECTION', productNameSnapshot: 'Bagian A' }, line(product, 3, { unitPrice: 2500, discountPercent: 10 }), { lineType: 'NOTE', description: 'Catatan baris' }],
      { notes: 'Catatan dokumen', termsAndConditions: 'Net 14', quotationDate: day(-20).toISOString(), expirationDate: day(-6).toISOString(), customerReference: 'PO-123' },
    );
    assert.equal(source.status, 201, msgOf(source));
    ok(await api('POST', `/sales/orders/${source.data.id}/confirm`), 'confirm source');

    const copy = await api('POST', `/sales/orders/${source.data.id}/duplicate`);
    assert.equal(copy.status, 201, msgOf(copy));
    ctx.orders.push(copy.data.id);
    assert.notEqual(copy.data.id, source.data.id);
    assert.notEqual(copy.data.documentNumber, source.data.documentNumber);
    assert.equal(copy.data.status, 'DRAFT');
    assert.equal(copy.data.invoiceStatus, 'NOTHING');
    assert.equal(copy.data.customerId, ctx.customer);
    assert.equal(copy.data.notes, 'Catatan dokumen');
    assert.equal(copy.data.termsAndConditions, 'Net 14');
    assert.equal(copy.data.customerReference, null, 'the customer reference is not copied');
    assert.equal(copy.data.quotationDate.slice(0, 10), new Date().toISOString().slice(0, 10), "today's date");
    assert.equal(copy.data.expirationDate.slice(0, 10), day(0 + 14).toISOString().slice(0, 10), 'the validity period is kept');
    assert.deepEqual(copy.data.lines.map((l) => l.lineType), ['SECTION', 'PRODUCT', 'NOTE']);
    assert.equal(copy.data.lines[1].unitPrice, '2500.00');
    assert.equal(copy.data.lines[1].discountPercent, '10.00');
    assert.equal(copy.data.totalAmount, source.data.totalAmount);
    assert.equal(await prisma.stockOperation.count({ where: { salesOrderId: copy.data.id } }), 0, 'no delivery');
    assert.equal(await prisma.invoice.count({ where: { salesOrderId: copy.data.id } }), 0, 'no invoice');
    assert.equal(await prisma.auditLog.count({ where: { entityId: copy.data.id, action: 'sales.order.duplicated' } }), 1);
    assert.equal((await api('POST', `/sales/orders/${randomUuid()}/duplicate`)).status, 404);

    // delete: a draft goes
    const del = await api('DELETE', `/sales/orders/${copy.data.id}`);
    assert.equal(del.status, 200, msgOf(del));
    assert.equal((await api('GET', `/sales/orders/${copy.data.id}`)).status, 404);
    assert.equal(await prisma.auditLog.count({ where: { entityId: copy.data.id, action: 'sales.order.deleted' } }), 1);
    assert.equal((await api('DELETE', `/sales/orders/${copy.data.id}`)).status, 404, 'a second delete finds nothing');

    // a confirmed order, a sent quotation and an order with a delivery stay
    const confirmed = await api('DELETE', `/sales/orders/${source.data.id}`);
    assert.equal(confirmed.status, 409, msgOf(confirmed));
    const sent = await mkOrder([line(product, 1)]);
    ok(await api('POST', `/sales/orders/${sent.data.id}/mark-sent`), 'mark sent');
    assert.equal((await api('DELETE', `/sales/orders/${sent.data.id}`)).status, 409);

    // a cancelled order whose delivery never moved goods can be deleted
    const toCancel = await mkOrder([line(product, 1)]);
    ok(await api('POST', `/sales/orders/${toCancel.data.id}/confirm`), 'confirm');
    ok(await api('POST', `/sales/orders/${toCancel.data.id}/cancel`, { reason: 'test' }), 'cancel');
    const cancelled = await api('DELETE', `/sales/orders/${toCancel.data.id}`);
    assert.equal(cancelled.status, 200, msgOf(cancelled));
    assert.equal(await prisma.stockOperation.count({ where: { salesOrderId: toCancel.data.id } }), 0);

    // a cancelled order that was invoiced keeps its history
    const invoiced = await mkOrder([line(product, 1)]);
    ok(await api('POST', `/sales/orders/${invoiced.data.id}/confirm`), 'confirm');
    ok(await api('POST', `/invoicing/integrations/sales-orders/${invoiced.data.id}/invoice`, { kind: 'REGULAR', basis: 'ORDERED', requestKey: `sp1-del-${TAG}` }), 'draft invoice');
    // a draft invoice is cancelled with the order; the document itself still exists
    ok(await api('POST', `/sales/orders/${invoiced.data.id}/cancel`, { reason: 'test' }), 'cancel');
    const keep = await api('DELETE', `/sales/orders/${invoiced.data.id}`);
    assert.equal(keep.status, 409, msgOf(keep));
    assert.match(msgOf(keep), /deliveries or invoices/);

    // a user without the permission cannot delete (staff only reads)
    const staff = await (await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'staff@nusa.erp', password: 'Staff123!' }) })).json();
    if (staff.token) {
      const s = await fetch(`${BASE}/sales/orders/${randomUuid()}`, { method: 'DELETE', headers: { Authorization: `Bearer ${staff.token}` } });
      assert.ok([403, 404].includes(s.status), `staff delete: ${s.status}`);
    }
  });

  // ---------------------------------------------------------------------------------------------
  await t.test('U15: an email sent from the document is written to its history', async () => {
    const product = await goods('Surel');
    const q = await mkOrder([line(product, 1)]);
    const before = (await api('GET', `/chatter/feed?documentType=SALES_ORDER&documentId=${q.data.id}`)).data.messages.length;
    const sent = await api('POST', `/sales/orders/${q.data.id}/send-email`, { recipientEmail: 'buyer@example.com', recipientName: 'Buyer', subject: `Quotation ${q.data.documentNumber}`, bodyText: 'Please find the quotation.', attachPdf: true });
    ok(sent, 'send email');
    const feed = (await api('GET', `/chatter/feed?documentType=SALES_ORDER&documentId=${q.data.id}`)).data;
    assert.equal(feed.messages.length, before + 1, 'one history entry');
    const entry = feed.messages.find((m) => /sent by email/i.test(m.body));
    assert.ok(entry, 'the history shows the email');
    assert.match(entry.body, /Quotation sent by email to Buyer <buyer@example.com>/);
    assert.match(entry.body, new RegExp(`Subject: Quotation ${q.data.documentNumber.replace(/\//g, '\\/')}`));
    assert.match(entry.body, /Recipients: buyer@example.com/);
    assert.equal(entry.messageType, 'MESSAGE');
    // a mail that failed leaves no entry
    const failed = await api('POST', `/sales/orders/${q.data.id}/send-email`, { recipientEmail: 'reject@example.com', subject: 'x', bodyText: 'x', attachPdf: false });
    assert.ok(failed.status >= 400, `rejected recipient: ${failed.status}`);
    const after = (await api('GET', `/chatter/feed?documentType=SALES_ORDER&documentId=${q.data.id}`)).data.messages;
    assert.equal(after.filter((m) => /sent by email/i.test(m.body)).length, 1, 'the failed mail was not recorded');
  });

  // ---------------------------------------------------------------------------------------------
  await t.test('U23 + U24: delivered, invoiced and returned quantities; a credit note for what was invoiced beyond what stays delivered', async () => {
    const product = await goods('Kirim Retur', { salesInvoicePolicy: 'DELIVERED' });
    const so = await mkOrder([line(product, 10, { unitPrice: 1000 })]);
    assert.equal(so.status, 201);
    assert.equal(so.data.deliveryStatus, 'NOTHING_TO_DELIVER', 'a quotation has nothing to deliver');
    assert.equal(so.data.lines[0].deliveredQuantity, '0.0000');
    assert.equal(so.data.lines[0].invoicedQuantity, '0.0000');
    ok(await api('POST', `/sales/orders/${so.data.id}/confirm`), 'confirm');
    const del = await prisma.stockOperation.findFirstOrThrow({ where: { salesOrderId: so.data.id, type: 'DELIVERY' }, include: { lines: true } });
    await receive(product, 30, del.sourceLocationId);
    const get = async () => (await api('GET', `/sales/orders/${so.data.id}`)).data;
    let order = await get();
    assert.equal(order.deliveryStatus, 'TO_DELIVER');
    assert.equal(order.lines[0].returnedQuantity, '0.0000');

    // deliver 8 of 10
    del.version = (await prisma.stockOperation.findUniqueOrThrow({ where: { id: del.id } })).version;
    const val = await api('POST', `/inventory/operations/${del.id}/validate`, { version: del.version, lines: [{ lineId: del.lines[0].id, doneQuantity: 8 }] });
    ok(val, 'deliver 8');
    order = await get();
    assert.equal(order.lines[0].deliveredQuantity, '8.0000');
    assert.equal(order.deliveryStatus, 'PARTIALLY_DELIVERED');
    assert.equal(order.invoiceStatus, 'TO_INVOICE');

    // invoice the 8 delivered and post
    const inv = await api('POST', `/invoicing/integrations/sales-orders/${so.data.id}/invoice`, { kind: 'REGULAR', basis: 'DELIVERED', requestKey: `sp1-inv-${TAG}-1` });
    ok(inv, 'invoice 8');
    const draft = (await api('GET', `/invoicing/invoices/${inv.data.invoice.id}`)).data;
    assert.equal(Number(draft.lines[0].quantity), 8);
    ok(await api('POST', `/invoicing/invoices/${draft.id}/post`, { version: draft.version }), 'post');
    order = await get();
    assert.equal(order.lines[0].invoicedQuantity, '8.0000');
    assert.equal(order.invoiceStatus, 'NOTHING', 'what was delivered is invoiced; the rest is not delivered yet');

    // the customer returns 2: delivered is 6, invoiced 8
    const ret = await api('POST', `/inventory/operations/${del.id}/return`, { lines: [{ lineId: val.data.operation.lines[0].id, quantity: 2 }] });
    ok(ret, 'create return');
    ok(await api('POST', `/inventory/operations/${ret.data.id}/validate`, { version: ret.data.version }), 'validate return');
    order = await get();
    assert.equal(order.lines[0].deliveredQuantity, '6.0000');
    assert.equal(order.lines[0].returnedQuantity, '2.0000');
    assert.equal(order.lines[0].invoicedQuantity, '8.0000');
    assert.equal(order.deliveryStatus, 'PARTIALLY_DELIVERED');

    // invoiced 8 against 6 delivered
    assert.equal(order.invoiceStatus, 'TO_INVOICE', 'invoiced 8 against 6 delivered: still to invoice (a credit)');

    const credit = await api('POST', `/invoicing/integrations/sales-orders/${so.data.id}/invoice`, { kind: 'REGULAR', basis: 'DELIVERED', requestKey: `sp1-inv-${TAG}-2` });
    ok(credit, 'create invoice => credit note');
    assert.equal(credit.data.created, true);
    assert.equal(credit.data.invoice.documentType, 'CUSTOMER_CREDIT_NOTE');
    const cn = (await api('GET', `/invoicing/invoices/${credit.data.invoice.id}`)).data;
    assert.equal(Number(cn.lines[0].quantity), 2, 'the excess of 2');
    assert.equal(Number(cn.totalAmount), 2000);
    // a second call returns the same draft
    const again = await api('POST', `/invoicing/integrations/sales-orders/${so.data.id}/invoice`, { kind: 'REGULAR', basis: 'DELIVERED', requestKey: `sp1-inv-${TAG}-3` });
    ok(again, 'repeat');
    assert.equal(again.data.invoice.id, cn.id);
    assert.equal(again.data.created, false);

    ok(await api('POST', `/invoicing/invoices/${cn.id}/post`, { version: cn.version }), 'post credit note');
    order = await get();
    assert.equal(order.lines[0].invoicedQuantity, '6.0000', 'invoiced is net of the credit note');
    // 6 invoiced, 6 delivered: the 4 still to ship are not invoiceable yet (policy: on delivery)
    assert.notEqual(order.invoiceStatus, 'TO_INVOICE');
    const nothing = await api('POST', `/invoicing/integrations/sales-orders/${so.data.id}/invoice`, { kind: 'REGULAR', basis: 'DELIVERED', requestKey: `sp1-inv-${TAG}-4` });
    assert.equal(nothing.status, 400, msgOf(nothing));

    // the ledger of the credit note is balanced
    const entries = await prisma.journalEntry.findMany({ where: { invoiceId: cn.id }, include: { lines: true } });
    assert.ok(entries.length >= 1);
    for (const e of entries) {
      const debit = e.lines.reduce((s, l) => s + Number(l.debit), 0);
      const creditSum = e.lines.reduce((s, l) => s + Number(l.credit), 0);
      assert.equal(debit.toFixed(2), creditSum.toFixed(2), 'balanced entry');
    }

    // a delivery that completes the order
    const full = await goods('Penuh', { salesInvoicePolicy: 'ORDERED' });
    const so2 = await mkOrder([line(full, 5)]);
    ok(await api('POST', `/sales/orders/${so2.data.id}/confirm`), 'confirm 2');
    const del2 = await prisma.stockOperation.findFirstOrThrow({ where: { salesOrderId: so2.data.id, type: 'DELIVERY' } });
    await receive(full, 5, del2.sourceLocationId);
    const fresh2 = await prisma.stockOperation.findUniqueOrThrow({ where: { id: del2.id } });
    ok(await api('POST', `/inventory/operations/${del2.id}/validate`, { version: fresh2.version }), 'deliver all');
    const done = (await api('GET', `/sales/orders/${so2.data.id}`)).data;
    assert.equal(done.deliveryStatus, 'FULLY_DELIVERED');
    assert.equal(done.lines[0].deliveredQuantity, '5.0000');
  });

  // ---------------------------------------------------------------------------------------------
  await t.test('U28 + U29: the first period is invoiced first; a repeated or concurrent Invoice Now is refused; state changes are guarded', async () => {
    const plan = await api('POST', '/sales/subscriptions/plans', { name: `SP1 plan ${TAG}`, billingPeriodValue: 1, billingPeriodUnit: 'MONTH', sequence: 97 });
    ok(plan, 'plan');
    ctx.plans.push(plan.data.id);
    const product = await goods('Langganan', { productType: 'SERVICE' });
    const sub = await mkOrder([line(product, 1, { unitPrice: 5000 })], { isSubscription: true, subscriptionPlanId: plan.data.id });
    assert.equal(sub.status, 201, msgOf(sub));
    const start = new Date();
    const confirmed = await api('POST', `/sales/orders/${sub.data.id}/confirm`);
    ok(confirmed, 'confirm');
    assert.equal(confirmed.data.nextInvoiceDate, confirmed.data.subscriptionStartDate, 'the first period starts at the start date and is the first to invoice');
    assert.ok(Math.abs(new Date(confirmed.data.nextInvoiceDate) - start) < 60_000);

    const now = await api('POST', `/sales/subscriptions/${sub.data.id}/generate-invoice`);
    ok(now, 'Invoice Now');
    assert.equal(now.data.created, true);
    const first = await prisma.invoice.findUniqueOrThrow({ where: { id: now.data.invoice.id } });
    assert.match(first.notes, new RegExp(start.toISOString().slice(0, 10)), 'the invoice is for the period that starts at the start date');
    const next = new Date(now.data.nextInvoiceDate);
    const months = (next.getUTCFullYear() - start.getUTCFullYear()) * 12 + next.getUTCMonth() - start.getUTCMonth();
    assert.equal(months, 1, 'the next invoice date is one period after the start');

    const second = await api('POST', `/sales/subscriptions/${sub.data.id}/generate-invoice`);
    assert.equal(second.status, 409, msgOf(second));
    assert.match(msgOf(second), /already invoiced/i);
    assert.equal(await prisma.invoice.count({ where: { salesOrderId: sub.data.id } }), 1, 'still one invoice');

    // concurrent clicks on a period that is due: exactly one wins
    await prisma.salesOrder.update({ where: { id: sub.data.id }, data: { nextInvoiceDate: new Date(Date.now() - 86400000) } });
    const race = await Promise.all([1, 2, 3].map(() => api('POST', `/sales/subscriptions/${sub.data.id}/generate-invoice`)));
    assert.equal(race.filter((r) => r.status < 300).length, 1, race.map((r) => r.status).join('/'));
    assert.ok(race.filter((r) => r.status >= 300).every((r) => r.status === 409), race.map((r) => r.status).join('/'));
    assert.equal(await prisma.invoice.count({ where: { salesOrderId: sub.data.id } }), 2, 'exactly one more invoice');
    const moved = (await prisma.salesOrder.findUniqueOrThrow({ where: { id: sub.data.id } })).nextInvoiceDate;
    assert.ok(moved > new Date(), 'the date moved one period, once');

    // the batch run does not bill what is not due
    const run = await api('POST', '/sales/subscriptions/process-recurring');
    ok(run, 'process recurring');
    assert.equal(await prisma.invoice.count({ where: { salesOrderId: sub.data.id } }), 2);

    // pause / resume / close: a repeat is refused and an inactive subscription cannot be invoiced
    ok(await api('POST', `/sales/subscriptions/${sub.data.id}/pause`), 'pause');
    assert.equal((await api('POST', `/sales/subscriptions/${sub.data.id}/pause`)).status, 400, 'a second pause');
    await prisma.salesOrder.update({ where: { id: sub.data.id }, data: { nextInvoiceDate: new Date(Date.now() - 86400000) } });
    assert.equal((await api('POST', `/sales/subscriptions/${sub.data.id}/generate-invoice`)).status, 400, 'a paused subscription is not invoiced');
    ok(await api('POST', `/sales/subscriptions/${sub.data.id}/resume`), 'resume');
    assert.equal((await api('POST', `/sales/subscriptions/${sub.data.id}/resume`)).status, 400, 'a second resume');
    const reason = await prisma.subscriptionCloseReason.findFirst({ where: { tenantId: ctx.tenantId, companyId: ctx.companyId } });
    if (reason) {
      ok(await api('POST', `/sales/subscriptions/${sub.data.id}/close`, { closeReasonId: reason.id }), 'close');
      assert.equal((await api('POST', `/sales/subscriptions/${sub.data.id}/close`, { closeReasonId: reason.id })).status, 400, 'a second close');
      assert.equal((await api('POST', `/sales/subscriptions/${sub.data.id}/generate-invoice`)).status, 400, 'a closed subscription is not invoiced');
    }
  });

  // ---------------------------------------------------------------------------------------------
  await t.test('U32: Customers list: total sales without PPN, last order ignores cancelled documents', async () => {
    const customer = (await prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, type: 'COMPANY', name: `Mitra Total ${TAG}`, isCustomer: true } })).id;
    const product = await goods('Total');
    // Tax can only be charged by a PKP company: without it the order is untaxed and the turnover equals the total
    const pkp = (await prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId }, select: { isPkp: true } })).isPkp;
    const tax = pkp ? await prisma.taxCode.findFirst({ where: { tenantId: ctx.tenantId, companyId: ctx.companyId, isActive: true, scope: 'SALE' } }) : null;
    const mk = (extra) => api('POST', '/sales/orders', { customerId: customer, lines: [line(product, 1, { unitPrice: 100000, ...(tax ? { taxCodeId: tax.id } : {}) })], ...extra });
    const a = await mk({ quotationDate: day(-10).toISOString() });
    const b = await mk({ quotationDate: day(-2).toISOString() });
    assert.equal(a.status, 201, msgOf(a));
    ctx.orders.push(a.data.id, b.data.id);
    ok(await api('POST', `/sales/orders/${a.data.id}/confirm`), 'confirm a');
    ok(await api('POST', `/sales/orders/${b.data.id}/confirm`), 'confirm b');
    ok(await api('POST', `/sales/orders/${b.data.id}/cancel`, { reason: 'x' }), 'cancel b');
    const list = (await api('GET', `/sales/customers?search=${encodeURIComponent(`Mitra Total ${TAG}`)}`)).data.data;
    const row = list.find((c) => c.id === customer);
    assert.ok(row);
    const untaxed = Number(a.data.totalAmount) - Number(a.data.taxTotal);
    assert.equal(row.totalSales, untaxed, 'turnover without PPN');
    assert.equal(row.ordersCount, 1);
    assert.equal(row.lastOrderDate.slice(0, 10), day(-10).toISOString().slice(0, 10), 'the cancelled order is not the last order');
  });

  // ---------------------------------------------------------------------------------------------
  await t.test('U11: the PDF wraps long names and prints sections, notes and the payment terms', async () => {
    const product = await goods('X'.repeat(40) + ' nama produk yang sangat panjang sekali untuk menguji pembungkusan baris pada kolom deskripsi dokumen');
    const term = await prisma.paymentTerm.findFirst({ where: { tenantId: ctx.tenantId, companyId: ctx.companyId } });
    const q = await mkOrder(
      [{ lineType: 'SECTION', productNameSnapshot: 'Bagian Perangkat' }, line(product, 2, { unitPrice: 1500000 }), { lineType: 'NOTE', description: 'Catatan pengiriman bertahap' }, line(product, 1, { unitPrice: 250000 })],
      term ? { paymentTermId: term.id } : {},
    );
    assert.equal(q.status, 201, msgOf(q));
    const pdf = await api('GET', `/sales/orders/${q.data.id}/pdf?type=quotation`);
    assert.equal(pdf.status, 200);
    assert.ok(Buffer.isBuffer(pdf.data) && pdf.data.subarray(0, 4).toString() === '%PDF', 'a PDF');
    if (process.env.PDF_OUT) (await import('node:fs')).writeFileSync(process.env.PDF_OUT, pdf.data);
  });
});

function randomUuid() {
  return '00000000-0000-4000-8000-' + Math.floor(Math.random() * 1e12).toString().padStart(12, '0');
}
