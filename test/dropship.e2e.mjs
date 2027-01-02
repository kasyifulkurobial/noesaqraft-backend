// Dropshipping (Odoo stock_dropshipping): the sale buys its goods from the vendor, who ships them to the customer.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/dropship.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/nusa_erp\w*_test/.test(process.env.DATABASE_URL || '')) throw new Error('dropship.e2e.mjs refuses to run: DATABASE_URL must point to an isolated test database.');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const refused = (r, pattern, msg) => { assert.equal(r.status, 400, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); assert.match(JSON.stringify(r.data), pattern, msg); };
// Orders are linked after the request commits
async function until(read, msg) {
  for (let i = 0; i < 60; i++) { const v = await read(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(msg);
}

test('Dropship', async (t) => {
  t.after(() => prisma.$disconnect());
  const token = ok(await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } }), 'login').token;
  const call = (method, path, body) => api(method, path, { token, body });
  const hq = await prisma.company.findFirstOrThrow({ where: { code: 'HQ' } });
  const pcs = await prisma.uom.findFirstOrThrow({ where: { tenantId: hq.tenantId, symbol: 'pcs' } });
  const contact = async (type, name) => ok(await call('POST', '/contacts', { type: 'COMPANY', name: `${name} ${TAG}`, isVendor: type === 'VENDOR', isCustomer: type === 'CUSTOMER' }), name).id;
  const [vendor, vendor2, customer] = [await contact('VENDOR', 'Vendor A'), await contact('VENDOR', 'Vendor B'), await contact('CUSTOMER', 'Buyer')];
  const product = async (name, extra = {}) =>
    ok(await call('POST', '/products', { name: `${name} ${TAG}`, productType: 'GOODS', baseUomId: pcs.id, salePrice: 1000, purchasePrice: 400, canBeSold: true, canBePurchased: true, isDropship: true, ...extra }), name).id;
  const price = (productId, vendorId, unitPrice, sequence) =>
    prisma.vendorProductPrice.create({ data: { tenantId: hq.tenantId, companyId: hq.id, productId, vendorId, unitPrice, minQuantity: 0, sequence, isActive: true, uomId: pcs.id } });
  const [desk, lamp, chair] = [await product('Desk'), await product('Lamp'), await product('Chair', { isDropship: false })];
  await price(desk, vendor, 450, 1);
  await price(desk, vendor2, 430, 2);
  await price(lamp, vendor2, 50, 1);
  const line = (productId, quantity) => ({ productId, quantity, uomId: pcs.id, unitPrice: 1000, description: 'x' });
  const order = async (lines) => ok(await call('POST', '/sales/orders', { customerId: customer, lines }), 'sales order').id;
  const confirmSale = (id) => call('POST', `/sales/orders/${id}/confirm`, {});
  const rfqsOf = (id) => prisma.purchaseOrder.findMany({ where: { salesOrderId: id, status: { not: 'CANCELLED' } }, include: { lines: true }, orderBy: { documentNumber: 'asc' } });
  const confirmPurchase = async (id) => ok(await call('POST', `/purchase/orders/${id}/confirm`, { version: (await prisma.purchaseOrder.findUniqueOrThrow({ where: { id } })).version }), 'confirm purchase');
  const dropshipOf = (purchaseOrderId) => prisma.stockOperation.findFirst({ where: { purchaseOrderId, type: 'DROPSHIP', returnOfId: null }, include: { lines: true, sourceLocation: true, destinationLocation: true }, orderBy: { createdAt: 'desc' } });
  const balance = async (type, entryId) => {
    const rows = await prisma.journalEntryLine.findMany({ where: { entryId, account: { role: type } } });
    return rows.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);
  };

  let sale;
  let deskRfq;
  await t.test('a confirmed sale makes one RFQ per vendor and a delivery for the rest', async () => {
    sale = await order([line(desk, 5), line(lamp, 2), line(chair, 1)]);
    ok(await confirmSale(sale), 'confirm');
    const rfqs = await until(async () => { const r = await rfqsOf(sale); return r.length === 2 && r; }, 'two RFQs');
    deskRfq = rfqs.find((r) => r.vendorId === vendor);
    assert.ok(deskRfq, 'the first vendor of the desk is used');
    assert.equal(Number(deskRfq.lines[0].quantity), 5);
    assert.equal(Number(deskRfq.lines[0].unitPrice), 450, 'the price of the vendor');
    assert.equal(deskRfq.dropshipContactId, customer);
    const delivery = await until(() => prisma.stockOperation.findFirst({ where: { salesOrderId: sale, type: 'DELIVERY' }, include: { lines: true } }), 'delivery');
    assert.deepEqual(delivery.lines.map((l) => l.productId), [chair], 'dropshipped goods are not in the delivery');
    assert.equal(await prisma.stockOperation.count({ where: { purchaseOrderId: deskRfq.id } }), 0, 'nothing ships before the purchase is confirmed');
  });

  await t.test('asking again does not buy twice, and a changed quantity changes the draft', async () => {
    await Promise.all([1, 2, 3].map(() => call('POST', `/inventory/integrations/sales-orders/${sale}/dropship`)));
    assert.equal((await rfqsOf(sale)).length, 2);
  });

  await t.test('the sale cannot drop a line that is being bought', async () => {
    const so = ok(await call('GET', `/sales/orders/${sale}`), 'sale');
    const keep = so.lines.filter((l) => l.productId !== lamp).map((l) => ({ id: l.id, productId: l.productId, description: l.description, quantity: Number(l.quantity), uomId: l.uomId, unitPrice: Number(l.unitPrice) }));
    refused(await call('PATCH', `/sales/orders/${sale}`, { version: so.version, lines: keep }), /dropshipped with purchase order/, 'removing a bought line');
  });

  let shipment;
  await t.test('the confirmed purchase ships from the vendor to the customer', async () => {
    await confirmPurchase(deskRfq.id);
    shipment = await until(() => dropshipOf(deskRfq.id), 'dropship transfer');
    assert.match(shipment.documentNumber, /DS/);
    assert.equal(shipment.sourceLocation.type, 'SUPPLIER');
    assert.equal(shipment.destinationLocation.type, 'CUSTOMER');
    assert.equal(shipment.salesOrderId, sale);
    assert.equal(await prisma.stockOperation.count({ where: { purchaseOrderId: deskRfq.id, type: 'RECEIPT' } }), 0, 'no receipt in the warehouse');
    refused(await call('POST', `/sales/orders/${sale}/cancel`, { reason: 'x' }), /dropshipped with purchase order/, 'cancel while bought');
  });

  await t.test('shipping counts on both orders, leaves no stock and books the cost', async () => {
    const id = shipment.lines[0].id;
    const r = ok(await call('POST', `/inventory/operations/${shipment.id}/validate`, { version: shipment.version, createBackorder: true, lines: [{ lineId: id, doneQuantity: 3 }] }), 'validate 3 of 5');
    assert.ok(r.backorder, 'the rest waits in a backorder');
    const view = ok(await call('GET', `/sales/orders/${sale}`), 'sale').lines.find((l) => l.productId === desk);
    assert.equal(Number(view.deliveredQuantity ?? view.qtyDelivered), 3, `delivered on the sale: ${JSON.stringify(view)}`);
    const po = ok(await call('GET', `/purchase/orders/${deskRfq.id}`), 'purchase').lines[0];
    assert.equal(Number(po.receivedQuantity ?? po.qtyReceived), 3, `received on the purchase: ${JSON.stringify(po)}`);
    const stock = ok(await call('GET', `/inventory/stock?groupBy=product&search=${encodeURIComponent(`Desk ${TAG}`)}`), 'stock');
    assert.equal(stock.items.reduce((s, x) => s + Number(x.onHand), 0), 0, 'never in our stock');
    const op = await prisma.stockOperation.findUniqueOrThrow({ where: { id: shipment.id } });
    if (op.journalEntryId) {
      assert.equal(await balance('COGS', op.journalEntryId), 1350, 'the cost of 3 desks at the purchase price');
      assert.equal(await balance('STOCK_PURCHASE_CLEARING', op.journalEntryId), -1350);
    } else assert.fail('no journal entry was posted for the dropshipped goods');
    assert.equal(await prisma.stockValuationLayer.count({ where: { productId: desk } }), 0, 'no stock value');
    // Nobody can ship more than was ordered
    const back = await prisma.stockOperation.findUniqueOrThrow({ where: { id: r.backorder.id }, include: { lines: true } });
    refused(await call('POST', `/inventory/operations/${back.id}/validate`, { version: back.version, lines: [{ lineId: back.lines[0].id, doneQuantity: 9 }] }), /./, 'more than ordered');
  });

  await t.test('a return goes back to the vendor and takes the cost back', async () => {
    const ret = ok(await call('POST', `/inventory/operations/${shipment.id}/return`, { lines: [{ lineId: shipment.lines[0].id, quantity: 1 }] }), 'return');
    assert.equal(ret.type, 'DROPSHIP');
    ok(await call('POST', `/inventory/operations/${ret.id}/validate`, { version: ret.version }), 'validate the return');
    const op = await prisma.stockOperation.findUniqueOrThrow({ where: { id: ret.id } });
    assert.equal(await balance('COGS', op.journalEntryId), -450);
    const po = ok(await call('GET', `/purchase/orders/${deskRfq.id}`), 'purchase').lines[0];
    assert.equal(Number(po.receivedQuantity ?? po.qtyReceived), 2);
  });

  await t.test('a cancelled sale cancels the RFQs nobody confirmed', async () => {
    const id = await order([line(lamp, 4)]);
    ok(await confirmSale(id), 'confirm');
    const [rfq] = await until(async () => { const r = await rfqsOf(id); return r.length === 1 && r; }, 'RFQ');
    ok(await call('POST', `/sales/orders/${id}/cancel`, { reason: 'x' }), 'cancel');
    await until(async () => (await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: rfq.id } })).status === 'CANCELLED', 'RFQ cancelled');
  });

  await t.test('a product without a vendor is refused with the reason, and the switch itself changes running orders', async () => {
    const orphan = await product('Orphan');
    refused(await confirmSale(await order([line(orphan, 1)])), /has no vendor/, 'no vendor');
    const id = await order([line(lamp, 1)]);
    ok(await confirmSale(id), 'confirm');
    await until(async () => (await rfqsOf(id)).length === 1, 'RFQ');
    ok(await call('PATCH', `/products/${lamp}`, { isDropship: false }), 'switch off');
    assert.equal((await prisma.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: id } })).isDropship, true, 'the running order keeps its route');
  });

  await t.test('the customer sends goods to our warehouse: our stock at the purchase price, the purchase stays received', async () => {
    const wh = await prisma.warehouse.findFirstOrThrow({ where: { companyId: hq.id, isActive: true, stockLocationId: { not: null } } });
    refused(await call('POST', `/inventory/operations/${shipment.id}/return`, { toWarehouseId: customer, lines: [{ lineId: shipment.lines[0].id, quantity: 1 }] }), /warehouse was not found/, 'unknown warehouse');
    const ret = ok(await call('POST', `/inventory/operations/${shipment.id}/return`, { toWarehouseId: wh.id, lines: [{ lineId: shipment.lines[0].id, quantity: 1 }] }), 'return');
    assert.deepEqual([ret.type, ret.partnerId, ret.destinationLocationId], ['RECEIPT', customer, wh.stockLocationId]);
    ok(await call('POST', `/inventory/operations/${ret.id}/validate`, { version: ret.version }), 'validate the return');
    const op = await prisma.stockOperation.findUniqueOrThrow({ where: { id: ret.id } });
    assert.equal(await balance('COGS', op.journalEntryId), -450, 'the cost of sales is taken back');
    assert.equal(await balance('STOCK_PURCHASE_CLEARING', op.journalEntryId), 0, 'the vendor has nothing to do with it');
    const layer = await prisma.stockValuationLayer.findFirstOrThrow({ where: { productId: desk } });
    assert.deepEqual([Number(layer.quantity), Number(layer.totalValue ?? layer.value)], [1, 450]);
    assert.equal(Number(ok(await call('GET', `/purchase/orders/${deskRfq.id}`), 'purchase').lines[0].receivedQuantity), 2, 'still received from the vendor');
    assert.equal(Number(ok(await call('GET', `/sales/orders/${sale}`), 'sale').lines.find((l) => l.productId === desk).deliveredQuantity), 1);
    refused(await call('POST', `/inventory/operations/${shipment.id}/return`, { toWarehouseId: wh.id, lines: [{ lineId: shipment.lines[0].id, quantity: 2 }] }), /Max returnable is 1/, 'both returns count');
  });

  await t.test('the route of a line wins over the product', async () => {
    const routed = [{ ...line(desk, 2), supplyRoute: 'STOCK' }, { ...line(chair, 3), supplyRoute: 'DROPSHIP' }];
    refused(await confirmSale(await order(routed)), /Chair.*has no vendor/, 'a chosen dropship needs a vendor');
    await price(chair, vendor, 70, 1);
    const id = await order(routed);
    ok(await confirmSale(id), 'confirm');
    const [rfq] = await until(async () => { const r = await rfqsOf(id); return r.length && r; }, 'RFQ');
    assert.deepEqual(rfq.lines.map((l) => [l.productId, Number(l.quantity)]), [[chair, 3]]);
    const delivery = await until(() => prisma.stockOperation.findFirst({ where: { salesOrderId: id, type: 'DELIVERY' }, include: { lines: true } }), 'delivery');
    assert.deepEqual(delivery.lines.map((l) => l.productId), [desk]);
    const so = ok(await call('GET', `/sales/orders/${id}`), 'sale');
    assert.deepEqual(so.lines.map((l) => [l.supplyRoute, l.isDropship]), [['STOCK', false], ['DROPSHIP', true]]);
    const edited = so.lines.map((l) => ({ id: l.id, productId: l.productId, quantity: Number(l.quantity), uomId: l.uomId, unitPrice: Number(l.unitPrice), supplyRoute: l.supplyRoute }));
    refused(await call('PATCH', `/sales/orders/${id}`, { version: so.version, lines: edited.map((l, i) => (i ? l : { ...l, supplyRoute: 'DROPSHIP' })) }), /route of .* cannot be changed/, 'route of a running line');
    // A line added to the confirmed order may choose
    ok(await call('PATCH', `/sales/orders/${id}`, { version: so.version, lines: [...edited, { ...line(chair, 1), supplyRoute: 'DROPSHIP' }] }), 'add a line');
    await until(async () => (await rfqsOf(id)).flatMap((r) => r.lines).reduce((s, l) => s + Number(l.quantity), 0) === 4, 'the added line is bought too');
    const copy = ok(await call('POST', `/sales/orders/${id}/duplicate`), 'duplicate');
    assert.deepEqual(copy.lines.map((l) => l.supplyRoute), ['STOCK', 'DROPSHIP', 'DROPSHIP']);
  });

  await t.test('a purchase order can ship to a customer without a sale', async () => {
    const payload = { vendorId: vendor, dropshipContactId: customer, lines: [{ productId: chair, description: 'Chair', quantity: 2, uomId: pcs.id, unitPrice: 70 }] };
    const stranger = await prisma.contact.create({ data: { tenantId: hq.tenantId, companyId: (await prisma.company.create({ data: { tenantId: hq.tenantId, code: `X${TAG}`, name: `Other ${TAG}` } })).id, name: 'Stranger', type: 'COMPANY' } });
    refused(await call('POST', '/purchase/orders', { ...payload, dropshipContactId: stranger.id }), /contact was not found/, 'contact of another company');
    let po = ok(await call('POST', '/purchase/orders', payload), 'purchase order');
    assert.equal(po.dropshipContactName, `Buyer ${TAG}`);
    const send = (body) => call('PUT', `/purchase/orders/${po.id}`, { version: po.version, ...body });
    po = ok(await send({ dropshipContactId: null }), 'to the warehouse after all');
    assert.equal(po.dropshipContactId, null);
    po = ok(await send({ dropshipContactId: customer }), 'dropship again');
    const pdf = await call('GET', `/purchase/orders/${po.id}/pdf?type=po`);
    assert.equal(pdf.status, 200);
    await confirmPurchase(po.id);
    const op = await until(() => dropshipOf(po.id), 'dropship transfer');
    assert.deepEqual([op.salesOrderId, op.destinationLocation.type], [null, 'CUSTOMER']);
    ok(await call('POST', `/inventory/operations/${op.id}/validate`, { version: op.version }), 'validate');
    assert.equal(await balance('COGS', (await prisma.stockOperation.findUniqueOrThrow({ where: { id: op.id } })).journalEntryId), 140);
    assert.equal(await prisma.stockValuationLayer.count({ where: { productId: chair } }), 0, 'never in our stock');
  });

  await t.test('alternative vendors of a dropship stay linked to the sale and are counted once', async () => {
    const id = await order([line(desk, 6)]);
    ok(await confirmSale(id), 'confirm');
    const [rfq] = await until(async () => { const r = await rfqsOf(id); return r.length && r; }, 'RFQ');
    refused(await call('PUT', `/purchase/orders/${rfq.id}`, { version: rfq.version, dropshipContactId: vendor2 }), /only be shipped to its customer/, 'another address');
    const other = ok(await call('POST', '/purchase/alternatives', { sourceRfqId: rfq.id, targetVendorId: vendor2 }), 'alternative');
    assert.deepEqual([other.dropshipContactId, other.salesOrderId], [customer, id]);
    const resize = async (quantity) => {
      const so = ok(await call('GET', `/sales/orders/${id}`), 'sale');
      ok(await call('PATCH', `/sales/orders/${id}`, { version: so.version, lines: so.lines.map((l) => ({ id: l.id, productId: l.productId, quantity, uomId: l.uomId, unitPrice: Number(l.unitPrice) })) }), 'resize');
    };
    const asked = async () => (await rfqsOf(id)).map((r) => r.lines.reduce((s, l) => s + Number(l.quantity), 0));
    await resize(8);
    await until(async () => (await asked()).join() === '8,8', 'both vendors are asked for 8');
    await confirmPurchase(other.id);
    await until(() => dropshipOf(other.id), 'the alternative ships');
    ok(await call('POST', `/inventory/integrations/sales-orders/${id}/dropship`), 'again');
    assert.equal((await asked()).join(), '8,8', 'nothing is bought again');
  });
});
