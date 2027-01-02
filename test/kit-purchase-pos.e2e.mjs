// A kit bought from a vendor or sold at the register moves its components (Odoo purchase_mrp, pos_mrp); the order and the bill count kits.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/kit-purchase-pos.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/nusa_erp\w*_test/.test(process.env.DATABASE_URL || '')) throw new Error('kit-purchase-pos.e2e.mjs refuses to run: DATABASE_URL must point to an isolated test database.');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const refused = (r, pattern, msg) => { assert.equal(r.status, 400, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); assert.match(JSON.stringify(r.data), pattern, msg); };
async function until(read, msg) {
  for (let i = 0; i < 60; i++) { const v = await read(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(msg);
}

test('Kits bought and sold at the register', async (t) => {
  t.after(() => prisma.$disconnect());
  const token = ok(await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } }), 'login').token;
  const call = (method, path, body) => api(method, path, { token, body });
  const hq = await prisma.company.findFirstOrThrow({ where: { code: 'HQ' } });
  for (const moduleId of ['products', 'inventory', 'purchase', 'sales', 'invoicing', 'accounting', 'manufacturing', 'pos']) {
    await prisma.moduleInstallation.upsert({ where: { tenantId_moduleId: { tenantId: hq.tenantId, moduleId } }, update: { status: 'INSTALLED' }, create: { tenantId: hq.tenantId, moduleId, installedVersion: '1.0.0', status: 'INSTALLED' } });
  }
  const wh = ok(await call('POST', '/inventory/warehouses', { name: `Toko ${TAG}`, code: `T${TAG}` }), 'warehouse');
  const unit = (symbol) => prisma.uom.findFirstOrThrow({ where: { tenantId: hq.tenantId, symbol } });
  const [pcs, dozen] = [await unit('pcs'), await unit('dozen')];
  const contact = async (name, extra) => ok(await call('POST', '/contacts', { type: 'COMPANY', name: `${name} ${TAG}`, ...extra }), name).id;
  const [vendor, customer] = [await contact('Vendor', { isVendor: true }), await contact('Buyer', { isCustomer: true })];
  const product = async (name, extra = {}) =>
    ok(await call('POST', '/products', { name: `${name} ${TAG}`, productType: 'GOODS', baseUomId: pcs.id, salePrice: 1500, purchasePrice: 10, canBeSold: true, canBePurchased: true, ...extra }), name).id;
  const [table, top, leg, screw, set] = [await product('Table', { purchasePolicy: 'RECEIVED' }), await product('Top'), await product('Leg'), await product('Screw'), await product('Screw set')];
  const bomBody = (code, productId, lines, extra = {}) => ({ code: `${code}-${TAG}`, type: 'PHANTOM', productId, quantity: 1, uomId: pcs.id, lines: lines.map(([componentId, quantity, costShare, uomId = pcs.id]) => ({ componentId, quantity, uomId, costShare })), ...extra });
  const bom = async (...args) => ok(await call('POST', '/manufacturing/boms', bomBody(...args)), args[0]);

  const get = async (id) => ok(await call('GET', `/inventory/operations/${id}`), 'operation');
  const planned = (op) => Object.fromEntries(op.lines.map((l) => [l.productId, Number(l.plannedQuantity)]));
  const validate = (op, done = {}, createBackorder = true) =>
    call('POST', `/inventory/operations/${op.id}/validate`, { version: op.version, createBackorder, lines: op.lines.map((l) => ({ lineId: l.id, doneQuantity: done[l.productId] ?? Number(l.plannedQuantity) })) });
  const po = async (id) => ok(await call('GET', `/purchase/orders/${id}`), 'purchase order');
  const buy = async (lines, unitPrice = 1000) => {
    const id = ok(await call('POST', '/purchase/orders', { vendorId: vendor, lines: lines.map(([productId, quantity]) => ({ productId, quantity, uomId: pcs.id, unitPrice })) }), 'purchase order').id;
    ok(await call('POST', `/purchase/orders/${id}/confirm`, {}), 'confirm');
    return id;
  };
  const receiptOf = async (purchaseOrderId) =>
    get((await until(() => prisma.stockOperation.findFirst({ where: { purchaseOrderId, returnOfId: null, status: { in: ['DRAFT', 'READY'] } }, orderBy: { createdAt: 'desc' } }), 'a receipt')).id);
  const unitCost = async (operationId, productId) => Number((await prisma.stockMovement.findFirstOrThrow({ where: { operationId, productId } })).unitCost);

  await t.test('the cost shares of a kit make 100% or are left empty', async () => {
    refused(await call('POST', '/manufacturing/boms', bomBody('BAD', table, [[top, 1, 50], [leg, 4, 30]])), /add up to 80.00%/, '80%');
    await bom('SET', set, [[screw, 1, undefined, dozen.id]]);
    const saved = await bom('TABLE', table, [[top, 1, 50], [leg, 4, 30], [set, 1, 20]]);
    assert.deepEqual(saved.lines.map((l) => l.costShare), ['50.00', '30.00', '20.00']);
  });

  let order;
  let first;
  await t.test('the receipt of a bought kit holds its components, at their share of the price', async () => {
    order = await buy([[table, 10]]);
    first = await receiptOf(order);
    assert.deepEqual(planned(first), { [top]: 10, [leg]: 40, [screw]: 10 }, 'nested kits and units included');
    assert.match(first.lines.find((l) => l.productId === leg).kitName, /^Table/);
    refused(await validate(first, { [leg]: 41 }), /exceeds the remaining order quantity/, 'a leg too many');
    const res = ok(await validate(first, { [top]: 10, [leg]: 23, [screw]: 10 }), 'partial receipt');
    assert.deepEqual(planned(await get(res.backorder.id)), { [leg]: 17 });
    assert.deepEqual([await unitCost(first.id, top), await unitCost(first.id, leg), await unitCost(first.id, screw)], [500, 75, 16.6667]);
    assert.equal(Number((await prisma.product.findUniqueOrThrow({ where: { id: leg } })).averageCost), 75, 'the average cost follows the share');
    assert.equal(await prisma.stockMovement.count({ where: { productId: table } }), 0, 'the kit itself never moves');
  });

  let bill;
  await t.test('only whole kits count as received and can be billed', async () => {
    const view = await po(order);
    assert.equal(Number(view.lines[0].receivedQuantity), 5, '23 legs are enough for 5 tables');
    bill = ok(await call('POST', `/invoicing/integrations/purchase-orders/${order}/bill`, { requestKey: randomUUID() }), 'bill');
    const id = bill.invoice?.id ?? bill.id;
    bill = ok(await call('GET', `/invoicing/invoices/${id}`), 'bill detail');
    assert.equal(Number(bill.lines[0].quantity), 5);
    ok(await call('POST', `/invoicing/invoices/${id}/post`, { version: ok(await call('GET', `/invoicing/invoices/${id}`), 'bill').version }), 'post the bill');
  });

  await t.test('the rest arrives: fully received, and the posted bill keeps its match', async () => {
    ok(await validate(await receiptOf(order)), 'rest');
    const view = await po(order);
    assert.equal(Number(view.lines[0].receivedQuantity), 10);
    assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order } })).receiptStatus, 'FULL');
    const match = ok(await call('GET', `/accounting/matching/bills/${bill.id}`), 'match');
    assert.equal(match.lines[0].classification, 'MATCHED');
    assert.equal(Number(match.lines[0].receivedQuantity), 5, 'judged as it stood when it was posted');
    const value = await prisma.stockValuationLayer.aggregate({ where: { operation: { purchaseOrderId: order } }, _sum: { totalValue: true } });
    assert.equal(Math.round(Number(value._sum.totalValue)), 10000, 'the whole price of the kits is in the stock');
  });

  await t.test('a larger order receives the components of the extra kits, and a return breaks kits', async () => {
    const before = await po(order);
    ok(await call('PUT', `/purchase/orders/${order}`, { version: before.version, lines: before.lines.map((l) => ({ id: l.id, productId: l.productId, uomId: l.uomId, unitPrice: Number(l.unitPrice), quantity: 12 })) }), 'increase');
    const extra = await receiptOf(order);
    assert.deepEqual(planned(extra), { [top]: 2, [leg]: 8, [screw]: 2 });
    ok(await validate(extra), 'extra');
    const ret = ok(await call('POST', `/inventory/operations/${first.id}/return`, { lines: [{ lineId: first.lines.find((l) => l.productId === leg).id, quantity: 5 }] }), 'return');
    ok(await validate(await get(ret.id)), 'validate the return');
    assert.equal(Number((await po(order)).lines[0].receivedQuantity), 10, '43 legs are enough for 10 tables');
  });

  await t.test('shares left empty split the price evenly', async () => {
    const [box, a, b, c] = [await product('Box'), await product('A'), await product('B'), await product('C')];
    await bom('BOX', box, [[a, 1], [b, 1], [c, 1]]);
    const id = await buy([[box, 7]], 1000);
    const op = await receiptOf(id);
    ok(await validate(op), 'receive');
    const moves = await prisma.stockMovement.findMany({ where: { operationId: op.id } });
    assert.equal(Math.round(moves.reduce((s, m) => s + Number(m.totalValue), 0)), 7000, 'the thirds add up to the whole price');
  });

  await t.test('a dropshipped kit ships its components to the customer and counts on both orders', async () => {
    await prisma.vendorProductPrice.create({ data: { tenantId: hq.tenantId, companyId: hq.id, productId: table, vendorId: vendor, unitPrice: 900, minQuantity: 0, sequence: 1, isActive: true, uomId: pcs.id } });
    const sale = ok(await call('POST', '/sales/orders', { customerId: customer, lines: [{ productId: table, quantity: 2, uomId: pcs.id, unitPrice: 1500, description: 'x', supplyRoute: 'DROPSHIP' }] }), 'sale').id;
    ok(await call('POST', `/sales/orders/${sale}/confirm`, {}), 'confirm sale');
    const rfq = await until(() => prisma.purchaseOrder.findFirst({ where: { salesOrderId: sale } }), 'RFQ');
    ok(await call('POST', `/purchase/orders/${rfq.id}/confirm`, { version: rfq.version }), 'confirm purchase');
    const op = await receiptOf(rfq.id);
    assert.equal(op.type, 'DROPSHIP');
    assert.deepEqual(planned(op), { [top]: 2, [leg]: 8, [screw]: 2 });
    ok(await validate(op, { [top]: 2, [leg]: 4, [screw]: 2 }), 'one table');
    assert.equal(Number(ok(await call('GET', `/sales/orders/${sale}`), 'sale').lines[0].deliveredQuantity), 1);
    assert.equal(Number((await po(rfq.id)).lines[0].receivedQuantity), 1);
  });

  await t.test('a receipt made before this change still receives the kit it lists', async () => {
    const id = await buy([[table, 2]]);
    const op = await receiptOf(id);
    const line = await prisma.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: id } });
    await prisma.stockOperationLine.deleteMany({ where: { operationId: op.id } });
    await prisma.orderLineKitComponent.deleteMany({ where: { purchaseOrderLineId: line.id } });
    await prisma.stockOperationLine.create({ data: { tenantId: hq.tenantId, companyId: hq.id, operationId: op.id, sequence: 1, productId: table, uomId: pcs.id, plannedQuantity: 2, purchaseOrderLineId: line.id } });
    ok(await validate(await get(op.id)), 'receive');
    assert.equal(Number((await po(id)).lines[0].receivedQuantity), 2);
  });

  // ---- register
  const loc = wh.stockLocationId;
  const onHand = async (productId) => {
    const sum = async (where) => Number((await prisma.stockMovement.aggregate({ where: { productId, ...where }, _sum: { baseQuantity: true } }))._sum.baseQuantity ?? 0);
    return (await sum({ destinationLocationId: loc })) - (await sum({ sourceLocationId: loc }));
  };
  const bag = await product('Bag');
  const wine = await product('Wine', { trackingMethod: 'LOT' });
  const gift = await product('Gift', { salePrice: 50000, trackingMethod: 'LOT' });
  await bom('GIFT', gift, [[bag, 1], [wine, 2]]);
  const stock = ok(await call('POST', '/inventory/operations', { type: 'RECEIPT', destinationLocationId: loc, lines: [{ productId: bag, uomId: pcs.id, plannedQuantity: 9 }, { productId: wine, uomId: pcs.id, plannedQuantity: 3, lotNumber: `W1-${TAG}` }, { productId: wine, uomId: pcs.id, plannedQuantity: 4, lotNumber: `W2-${TAG}` }] }), 'stock');
  ok(await validate(stock), 'stock the shop');
  const journals = ok(await call('GET', '/accounting/journals'), 'journals');
  const register = ok(await call('POST', '/pos/registers', { name: `Kasir ${TAG}`, code: `G${TAG}`, warehouseId: wh.id, stockLocationId: loc, cashJournalId: journals.find((j) => j.code === 'CSH').id, maxDiscountPercent: 10 }), 'register').id;
  const cash = ok(await call('GET', '/pos/payment-methods'), 'methods').find((m) => m.type === 'CASH' && m.isActive).id;
  const session = ok(await call('POST', '/pos/sessions', { registerId: register, openingCash: 1000000 }), 'session').id;
  const shelf = async () => ok(await call('GET', `/pos/registers/${register}/catalog?search=${encodeURIComponent(`Gift ${TAG}`)}`), 'catalog').items[0];
  const sell = (quantity, extra = []) => call('POST', '/pos/orders', { idempotencyKey: randomUUID(), sessionId: session, lines: [{ productId: gift, quantity }, ...extra], payments: [{ paymentMethodId: cash, amount: 1000000 }] });
  const refund = (o, quantity, restock = true) => call('POST', `/pos/orders/${o.id}/refunds`, { idempotencyKey: randomUUID(), sessionId: session, paymentMethodId: cash, reason: 'Retur', confirmed: true, lines: [{ orderLineId: o.lines.find((l) => l.productId === gift).id, quantity, restock }] });

  await t.test('the register shows how many kits the components are enough for', async () => {
    const item = await shelf();
    assert.equal(item.available, '3.0000', '7 bottles make 3 gifts');
    assert.equal(item.trackingMethod, 'NONE', 'no lot is asked for the kit itself');
    refused(await sell(4), /Wine/, 'the component that is short is named');
  });

  let sale;
  await t.test('a sold kit takes its components, lots included, at their cost', async () => {
    sale = ok(await sell(3, [{ productId: bag, quantity: 1 }]), 'sell');
    assert.deepEqual([await onHand(bag), await onHand(wine), await onHand(gift)], [5, 1, 0]);
    assert.equal((await shelf()).available, '0.0000');
    const moves = await prisma.stockMovement.findMany({ where: { operationId: sale.stockOperationId, productId: wine } });
    assert.equal(moves.reduce((s, m) => s + Number(m.baseQuantity), 0), 6);
    assert.ok(moves.every((m) => m.lotId), 'the bottles leave by lot');
    const cost = await prisma.stockValuationLayer.aggregate({ where: { operationId: sale.stockOperationId }, _sum: { totalValue: true } });
    assert.equal(Math.abs(Number(cost._sum.totalValue)), 100, '4 bags and 6 bottles at 10');
    const lines = await prisma.posOrderLine.findMany({ where: { orderId: sale.id } });
    assert.ok(lines.every((l) => l.stockOperationLineId), 'both lines lead to the stock document');
  });

  await t.test('a refund brings the components back into the lots they left, never more than was sold', async () => {
    ok(await refund(sale, 1), 'one gift back');
    assert.deepEqual([await onHand(bag), await onHand(wine)], [6, 3]);
    ok(await refund(sale, 1, false), 'a damaged gift');
    assert.deepEqual([await onHand(bag), await onHand(wine)], [6, 3], 'damaged goods stay out');
    ok(await refund(sale, 1), 'the last gift');
    assert.deepEqual([await onHand(bag), await onHand(wine)], [7, 5]);
    for (const number of [`W1-${TAG}`, `W2-${TAG}`]) {
      const lot = await prisma.lotSerial.findFirstOrThrow({ where: { lotNumber: number } });
      const sum = async (where) => Number((await prisma.stockMovement.aggregate({ where: { lotId: lot.id, ...where }, _sum: { baseQuantity: true } }))._sum.baseQuantity ?? 0);
      const left = (await sum({ destinationLocationId: loc })) - (await sum({ sourceLocationId: loc }));
      assert.ok(left >= 0 && left <= (number.startsWith('W1') ? 3 : 4), `${number}: ${left}`);
    }
    refused(await refund(sale, 1), /fully refunded|exceeds/, 'a fourth gift');
  });

  await t.test('a recipe changed after the sale does not change what a refund brings back', async () => {
    const o = ok(await sell(1), 'sell one');
    const b = (await prisma.mrpBom.findFirstOrThrow({ where: { productId: gift } }));
    ok(await call('PUT', `/manufacturing/boms/${b.id}`, { ...bomBody('GIFT', gift, [[bag, 5]]), version: b.version }), 'new recipe');
    const [bags, bottles] = [await onHand(bag), await onHand(wine)];
    ok(await refund(o, 1), 'refund');
    assert.deepEqual([await onHand(bag), await onHand(wine)], [bags + 1, bottles + 2]);
  });
});
