// A kit is never stocked (Odoo sale_mrp): the delivery of a sold kit ships its components, the sale and the invoice count kits.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/kit-delivery.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/nusa_erp\w*_test/.test(process.env.DATABASE_URL || '')) throw new Error('kit-delivery.e2e.mjs refuses to run: DATABASE_URL must point to an isolated test database.');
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

test('Kits on deliveries', async (t) => {
  t.after(() => prisma.$disconnect());
  const token = ok(await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } }), 'login').token;
  const call = (method, path, body) => api(method, path, { token, body });
  const hq = await prisma.company.findFirstOrThrow({ where: { code: 'HQ' } });
  const scope = { tenantId: hq.tenantId, companyId: hq.id };
  for (const moduleId of ['inventory', 'invoicing', 'manufacturing']) {
    await prisma.moduleInstallation.upsert({ where: { tenantId_moduleId: { tenantId: hq.tenantId, moduleId } }, update: { status: 'INSTALLED' }, create: { tenantId: hq.tenantId, moduleId, installedVersion: '1.0.0', status: 'INSTALLED' } });
  }
  const unit = (symbol) => prisma.uom.findFirstOrThrow({ where: { tenantId: hq.tenantId, symbol } });
  const [pcs, dozen] = [await unit('pcs'), await unit('dozen')];
  const customer = ok(await call('POST', '/contacts', { type: 'COMPANY', name: `Buyer ${TAG}`, isCustomer: true }), 'customer').id;
  const product = async (name, extra = {}) =>
    ok(await call('POST', '/products', { name: `${name} ${TAG}`, productType: 'GOODS', baseUomId: pcs.id, salePrice: 1000, purchasePrice: 100, canBeSold: true, canBePurchased: true, ...extra }), name).id;
  const [table, top, leg, screw, set, chair] = [await product('Table'), await product('Top'), await product('Leg'), await product('Screw'), await product('Screw set'), await product('Chair')];
  const bom = async (code, productId, lines, extra = {}) =>
    ok(await call('POST', '/manufacturing/boms', { code: `${code}-${TAG}`, type: 'PHANTOM', productId, quantity: 1, uomId: pcs.id, lines: lines.map(([componentId, quantity, uomId = pcs.id]) => ({ componentId, quantity, uomId })), ...extra }), code);
  // Table = 1 top + 4 legs + a screw set, itself a kit of a dozen screws: nested, and in another unit
  await bom('SET', set, [[screw, 1, dozen.id]]);
  const tableBom = await bom('TABLE', table, [[top, 1], [leg, 4], [set, 1]]);

  const stock = async (lines) => {
    const op = ok(await call('POST', '/inventory/operations', { type: 'RECEIPT', lines: lines.map(([productId, plannedQuantity]) => ({ productId, uomId: pcs.id, plannedQuantity })) }), 'receipt');
    ok(await call('POST', `/inventory/operations/${op.id}/validate`, { version: op.version, lines: op.lines.map((l) => ({ lineId: l.id, doneQuantity: Number(l.plannedQuantity) })) }), 'validate receipt');
  };
  const get = async (id) => ok(await call('GET', `/inventory/operations/${id}`), 'operation');
  const sale = async (lines, extra = {}) => {
    const id = ok(await call('POST', '/sales/orders', { customerId: customer, lines: lines.map(([productId, quantity, uomId = pcs.id]) => ({ productId, quantity, uomId, unitPrice: 1000, description: 'x' })), ...extra }), 'sales order').id;
    ok(await call('POST', `/sales/orders/${id}/confirm`, {}), 'confirm');
    return id;
  };
  const openOps = (salesOrderId) => prisma.stockOperation.findMany({ where: { salesOrderId, returnOfId: null, status: { in: ['DRAFT', 'READY'] } }, orderBy: [{ stepNumber: 'asc' }, { createdAt: 'asc' }] });
  const delivery = async (id) => get((await until(async () => (await openOps(id))[0], 'a delivery')).id);
  const planned = (op) => Object.fromEntries(op.lines.map((l) => [l.productId, Number(l.plannedQuantity)]));
  const validate = (op, done = {}, createBackorder = true) =>
    call('POST', `/inventory/operations/${op.id}/validate`, { version: op.version, createBackorder, lines: op.lines.map((l) => ({ lineId: l.id, doneQuantity: done[l.productId] ?? Number(l.plannedQuantity) })) });
  const line = async (id, productId = table) => ok(await call('GET', `/sales/orders/${id}`), 'order').lines.find((l) => l.productId === productId);
  const edit = async (id, change) => {
    const so = ok(await call('GET', `/sales/orders/${id}`), 'order');
    return call('PATCH', `/sales/orders/${id}`, { version: so.version, lines: change(so.lines.map((l) => ({ id: l.id, productId: l.productId, description: l.description, quantity: Number(l.quantity), uomId: l.uomId, unitPrice: Number(l.unitPrice) }))) });
  };
  await stock([[top, 50], [leg, 200], [screw, 1000], [chair, 50]]);

  let order;
  let first;
  await t.test('the delivery holds the components, nested kits and units included, and is reserved', async () => {
    order = await sale([[table, 3], [chair, 2]]);
    first = await delivery(order);
    assert.deepEqual(planned(first), { [top]: 3, [leg]: 12, [screw]: 3, [chair]: 2 });
    assert.equal(first.lines.find((l) => l.productId === screw).uomSymbol, 'dozen');
    assert.equal(first.status, 'READY', 'the stock of the components is reserved');
    assert.match(first.lines.find((l) => l.productId === leg).kitName, /^Table/);
    assert.equal(first.lines.find((l) => l.productId === chair).kitName, null);
  });

  await t.test('more than the kit needs cannot be shipped', async () => {
    refused(await validate(first, { [leg]: 13 }), /exceeds the remaining order quantity/, 'a leg too many');
  });

  await t.test('only whole kits count as delivered, and the backorder holds what is missing', async () => {
    const res = ok(await validate(first, { [top]: 3, [leg]: 9, [screw]: 2 }), 'partial');
    const l = await line(order);
    assert.equal(Number(l.deliveredQuantity), 2, '9 legs are enough for 2 tables');
    assert.equal(ok(await call('GET', `/sales/orders/${order}`), 'order').deliveryStatus, 'PARTIALLY_DELIVERED');
    assert.deepEqual(planned(await get(res.backorder.id)), { [leg]: 3, [screw]: 1 });
  });

  await t.test('the order cannot go below what left the warehouse, even for a started kit', async () => {
    refused(await edit(order, (ls) => ls.map((l) => (l.productId === table ? { ...l, quantity: 2 } : l))), /cannot go below 3/, 'three tops are gone');
    refused(await edit(order, (ls) => ls.filter((l) => l.productId !== table)), /cannot be removed/, 'remove a started kit');
  });

  await t.test('a larger order grows the components of the open delivery', async () => {
    ok(await edit(order, (ls) => ls.map((l) => (l.productId === table ? { ...l, quantity: 5 } : l))), 'increase');
    const open = await until(async () => { const o = await delivery(order); return Object.keys(planned(o)).length === 3 && o; }, 'the open delivery follows');
    assert.deepEqual(planned(open), { [leg]: 11, [screw]: 3, [top]: 2 });
    ok(await validate(open), 'rest');
    assert.equal(Number((await line(order)).deliveredQuantity), 5);
    assert.equal(ok(await call('GET', `/sales/orders/${order}`), 'order').deliveryStatus, 'FULLY_DELIVERED');
    assert.equal((await openOps(order)).length, 0);
  });

  await t.test('increasing a delivered order makes a new delivery of components', async () => {
    ok(await edit(order, (ls) => ls.map((l) => (l.productId === table ? { ...l, quantity: 6 } : l))), 'increase');
    const extra = await delivery(order);
    assert.deepEqual(planned(extra), { [top]: 1, [leg]: 4, [screw]: 1 });
    ok(await validate(extra), 'extra');
  });

  await t.test('returning a component takes back the kits it breaks', async () => {
    const op = await get(first.id);
    const ret = ok(await call('POST', `/inventory/operations/${first.id}/return`, { lines: [{ lineId: op.lines.find((l) => l.productId === leg).id, quantity: 5 }] }), 'return');
    ok(await validate(await get(ret.id)), 'validate return');
    const l = await line(order);
    assert.equal(Number(l.deliveredQuantity), 4, '19 legs are enough for 4 tables');
    assert.equal(Number(l.returnedQuantity), 2);
  });

  await t.test('the cost of a delivered kit is the cost of its components', async () => {
    const id = await sale([[table, 1]]);
    const op = await delivery(id);
    ok(await validate(op), 'deliver');
    const layers = await prisma.stockValuationLayer.findMany({ where: { operationId: op.id } });
    assert.equal(Math.abs(layers.reduce((s, v) => s + Number(v.totalValue), 0)), 1700, '1 top + 4 legs + 12 screws at 100');
    assert.equal(await prisma.stockMovement.count({ where: { productId: table } }), 0, 'the kit itself never moves');
  });

  await t.test('a product invoiced on delivery is invoiced per kit', async () => {
    await prisma.product.update({ where: { id: table }, data: { salesInvoicePolicy: 'DELIVERED' } });
    const id = await sale([[table, 2]]);
    ok(await validate(await delivery(id), { [top]: 2, [leg]: 4, [screw]: 2 }), 'one table');
    const inv = ok(await call('POST', `/invoicing/integrations/sales-orders/${id}/invoice`, { kind: 'REGULAR', basis: 'DELIVERED', requestKey: `kit-${TAG}-1` }), 'invoice');
    const detail = ok(await call('GET', `/invoicing/invoices/${inv.invoice?.id ?? inv.id}`), 'invoice detail');
    assert.equal(Number(detail.lines.find((l) => l.productId === table).quantity), 1);
    await prisma.product.update({ where: { id: table }, data: { salesInvoicePolicy: 'ORDERED' } });
  });

  await t.test('pick, pack and ship move the same components', async () => {
    const wh = ok(await call('POST', '/inventory/warehouses', { code: `K${TAG}`, name: `Kit ${TAG}`, deliverySteps: 'pick_pack_ship' }), 'warehouse');
    const row = await prisma.warehouse.findUniqueOrThrow({ where: { id: wh.id } });
    const op = ok(await call('POST', '/inventory/operations', { type: 'RECEIPT', destinationLocationId: row.stockLocationId, lines: [[top, 2], [leg, 8], [screw, 24]].map(([productId, plannedQuantity]) => ({ productId, uomId: pcs.id, plannedQuantity })) }), 'stock the warehouse');
    ok(await validate(op), 'receive');
    const id = await sale([[table, 2]], { warehouseId: wh.id });
    for (const step of [1, 2, 3]) {
      const current = await until(async () => { const o = (await openOps(id))[0]; return o?.stepNumber === step && get(o.id); }, `step ${step}`);
      assert.deepEqual(planned(current), { [top]: 2, [leg]: 8, [screw]: 2 }, `step ${step}`);
      assert.equal(current.status, 'READY', `step ${step} is reserved`);
      ok(await validate(current), `step ${step}`);
    }
    assert.equal(Number((await line(id)).deliveredQuantity), 2);
  });

  await t.test('a recipe changed later leaves a running order alone; a delivery made anew takes it', async () => {
    const id = await sale([[table, 1]]);
    const before = await delivery(id);
    const b = ok(await call('GET', `/manufacturing/boms/${tableBom.id}`), 'bom');
    ok(await call('PUT', `/manufacturing/boms/${tableBom.id}`, { code: b.code, type: 'PHANTOM', productId: table, quantity: 1, uomId: pcs.id, version: b.version, lines: [[top, 1], [leg, 3]].map(([componentId, quantity]) => ({ componentId, quantity, uomId: pcs.id })) }), 'three legs, no screws');
    ok(await edit(id, (ls) => ls.map((l) => ({ ...l, quantity: 2 }))), 'increase');
    const grown = await until(async () => { const o = await delivery(id); return planned(o)[top] === 2 && o; }, 'grown');
    assert.deepEqual(planned(grown), { [top]: 2, [leg]: 8, [screw]: 2 });
    ok(await call('POST', `/inventory/operations/${before.id}/cancel`, { version: grown.version, reason: 'redo' }), 'cancel');
    ok(await call('POST', `/inventory/integrations/sales-orders/${id}/delivery`), 'make again');
    assert.deepEqual(planned(await delivery(id)), { [top]: 2, [leg]: 6 });
  });

  await t.test('an order from before this change gets its components when it is edited', async () => {
    const id = await sale([[table, 1]]);
    const op = await delivery(id);
    await prisma.stockReservation.deleteMany({ where: { operationLine: { operationId: op.id } } });
    await prisma.stockOperationLine.deleteMany({ where: { operationId: op.id } });
    const so = await line(id);
    await prisma.orderLineKitComponent.deleteMany({ where: { salesOrderLineId: so.id } });
    await prisma.stockOperationLine.create({ data: { ...scope, operationId: op.id, sequence: 1, productId: table, uomId: pcs.id, plannedQuantity: 1, salesOrderLineId: so.id } });
    ok(await edit(id, (ls) => ls.map((l) => ({ ...l, quantity: 2 }))), 'edit');
    const fixed = await until(async () => { const o = await delivery(id); return !planned(o)[table] && o; }, 'converted');
    assert.deepEqual(planned(fixed), { [top]: 2, [leg]: 6 });
  });

  await t.test('a delivery made by hand is filled with the components', async () => {
    const op = ok(await call('POST', '/inventory/operations', { type: 'DELIVERY', partnerId: customer, lines: [{ productId: table, uomId: pcs.id, plannedQuantity: 2 }, { productId: chair, uomId: pcs.id, plannedQuantity: 1 }] }), 'manual');
    assert.deepEqual(planned(op), { [top]: 2, [leg]: 6, [chair]: 1 });
  });

  await t.test('a component made to order is manufactured for the sold kit', async () => {
    const [bench, plank, wood] = [await product('Bench'), await product('Plank'), await product('Wood')];
    await bom('PLANK', plank, [[wood, 2]], { type: 'NORMAL', makeToOrder: true });
    await bom('BENCH', bench, [[plank, 3]]);
    const id = await sale([[bench, 2]]);
    const mo = await until(() => prisma.mrpProduction.findFirst({ where: { ...scope, originKey: { startsWith: `so:${id}:` } } }), 'manufacturing order');
    assert.equal(mo.productId, plank);
    assert.equal(Number(mo.quantity), 6);
  });
});
