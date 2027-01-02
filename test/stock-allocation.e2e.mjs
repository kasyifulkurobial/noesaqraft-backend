// Allocation of incoming goods (Odoo stock.report_reception): what is on its way, or just came in, set aside for the documents that need it.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/stock-allocation.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/nusa_erp\w*_test/.test(process.env.DATABASE_URL || '')) throw new Error('stock-allocation.e2e.mjs refuses to run: DATABASE_URL must point to an isolated test database.');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-4).toUpperCase();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, type, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const refused = (r, pattern, msg) => { assert.equal(r.status, 400, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); assert.match(JSON.stringify(r.data), pattern, msg); };
async function until(read, msg) {
  for (let i = 0; i < 60; i++) { const v = await read(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(msg);
}

test('Allocation', async (t) => {
  t.after(() => prisma.$disconnect());
  const token = ok(await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } }), 'login').token;
  const call = (method, path, body) => api(method, path, { token, body });
  const hq = await prisma.company.findFirstOrThrow({ where: { code: 'HQ' } });
  const scope = { tenantId: hq.tenantId, companyId: hq.id };
  const pcs = await prisma.uom.findFirstOrThrow({ where: { tenantId: hq.tenantId, symbol: 'pcs' } });
  const vendor = ok(await call('POST', '/contacts', { type: 'COMPANY', name: `Vendor ${TAG}`, isVendor: true }), 'vendor').id;
  const customer = ok(await call('POST', '/contacts', { type: 'COMPANY', name: `Buyer ${TAG}`, isCustomer: true }), 'customer').id;
  const product = async (name) => ok(await call('POST', '/products', { name: `${name} ${TAG}`, internalReference: `${name}-${TAG}`, productType: 'GOODS', baseUomId: pcs.id, salePrice: 1000, purchasePrice: 400, canBeSold: true, canBePurchased: true }), name).id;
  const warehouse = async (name, code, extra = {}) => prisma.warehouse.findUniqueOrThrow({ where: { id: ok(await call('POST', '/inventory/warehouses', { name: `${name} ${TAG}`, code: `${code}${TAG}`, ...extra }), name).id } });
  const W = await warehouse('Simple', 'S');
  const M = await warehouse('Steps', 'M', { receptionSteps: 'two_steps' });

  const operation = async (id) => ok(await call('GET', `/inventory/operations/${id}`), 'operation');
  const validate = async (id, quantity, extra = {}) => {
    const op = await operation(id);
    return ok(await call('POST', `/inventory/operations/${id}/validate`, { version: op.version, ...(quantity === undefined ? {} : { lines: [{ lineId: op.lines[0].id, doneQuantity: quantity }] }), ...extra }), 'validate');
  };
  const stock = async (productId, quantity, at = W.stockLocationId) => {
    const op = ok(await call('POST', '/inventory/operations', { type: 'ADJUSTMENT', destinationLocationId: at, adjustmentReason: 'COUNT_CORRECTION', lines: [{ productId, uomId: pcs.id, plannedQuantity: 0, countedQuantity: quantity }] }), 'count');
    await validate(op.id);
  };
  const delivery = async (productId, quantity, w = W) => {
    const so = ok(await call('POST', '/sales/orders', { customerId: customer, warehouseId: w.id, lines: [{ productId, quantity, uomId: pcs.id, unitPrice: 1000, description: 'x' }] }), 'sale').id;
    ok(await call('POST', `/sales/orders/${so}/confirm`, {}), 'confirm');
    return (await until(() => prisma.stockOperation.findFirst({ where: { salesOrderId: so } }), 'a delivery')).id;
  };
  const receipt = async (productId, quantity, w = W) => {
    const po = ok(await call('POST', '/purchase/orders', { vendorId: vendor, warehouseId: w.id, lines: [{ productId, quantity, uomId: pcs.id, unitPrice: 450, description: 'x' }] }), 'purchase').id;
    ok(await call('POST', `/purchase/orders/${po}/confirm`, { version: (await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po } })).version }), 'confirm purchase');
    return (await until(() => prisma.stockOperation.findFirst({ where: { purchaseOrderId: po, type: 'RECEIPT' } }), 'a receipt')).id;
  };
  const held = async (id) => Number((await prisma.stockReservation.aggregate({ where: { status: 'ACTIVE', operationLine: { operationId: id } }, _sum: { baseQuantity: true } }))._sum.baseQuantity ?? 0);
  const rows = async (demandId) => (await prisma.stockAllocation.findMany({ where: { demandId }, orderBy: { createdAt: 'asc' } })).map((r) => [r.supplyId, Number(r.baseQuantity), r.arrivedAt !== null]);
  const report = async (operationId) => ok(await call('GET', `/inventory/allocation?operationId=${operationId}`), 'report');
  const assign = (operationId, demandId, productId, quantity) => call('POST', '/inventory/allocation/assign', { operationId, lines: [{ demandId, productId, quantity }] });
  const unassign = (operationId, demandId) => call('POST', '/inventory/allocation/unassign', { operationId, demandId });
  const needOf = (r, id) => { const p = r.demands.find((d) => d.id === id)?.products[0]; return p && [p.needed, p.reserved, p.allocated, p.wanted].map(Number); };
  const supplyOf = (r) => ['quantity', 'ordered', 'allocated', 'free'].map((k) => Number(r.supplies[0][k]));

  await t.test('goods on their way go to the document they were assigned to, not to the one that waited first', async () => {
    const desk = await product('Desk');
    const first = await delivery(desk, 10);
    const second = await delivery(desk, 6);
    const coming = await receipt(desk, 8);
    let r = await report(coming);
    assert.deepEqual(supplyOf(r), [8, 0, 0, 8]);
    assert.equal(r.supplies[0].arrived, false);
    assert.deepEqual([needOf(r, first), needOf(r, second)], [[10, 0, 0, 10], [6, 0, 0, 6]]);

    refused(await assign(coming, second, desk, 7), /needs only 6/, 'more than it needs');
    r = ok(await assign(coming, second, desk, 6), 'assign');
    assert.deepEqual([supplyOf(r), needOf(r, second)], [[8, 0, 6, 2], [6, 0, 6, 0]]);
    refused(await assign(coming, first, desk, 3), /not enough/i, 'more than is left');
    const [supply] = (await operation(second)).supplies;
    assert.deepEqual([supply.action, supply.ordered, supply.arrived, supply.waits, supply.documents[0].id], ['ALLOCATE', '6', '0', true, coming]);

    await stock(desk, 5);
    await until(async () => (await held(first)) === 5, 'the first one takes the free stock');
    assert.equal(await held(second), 0, 'its own goods are on their way: it takes nothing else');

    await validate(coming);
    assert.equal((await operation(second)).status, 'READY');
    assert.deepEqual([await held(first), await held(second)], [7, 6]);
    assert.deepEqual(await rows(second), [[coming, 6, true]]);
    r = await report(coming);
    assert.equal(r.supplies[0].arrived, true);
    refused(await unassign(coming, first), /Nothing is assigned/, 'the first has nothing of it');
    await validate(second);
    assert.equal((await report(coming)).demands.find((d) => d.id === second).isDone, true);
    refused(await unassign(coming, second), /finished/, 'delivered goods stay delivered');
  });

  await t.test('a part that comes later follows the backorder of the receipt, and a part that is delivered later the one of the delivery', async () => {
    const lamp = await product('Lamp');
    const needs = await delivery(lamp, 10);
    const coming = await receipt(lamp, 10);
    ok(await assign(coming, needs, lamp, 10), 'assign');
    const { backorder } = await validate(coming, 4, { createBackorder: true });
    assert.deepEqual(await rows(needs), [[coming, 4, true], [backorder.id, 6, false]]);
    assert.equal(await held(needs), 4);
    await stock(lamp, 20);
    assert.equal(await held(needs), 4, 'six are still on their way');

    const shipped = await validate(needs, 3, { createBackorder: true });
    assert.deepEqual(await rows(needs), [[coming, 3, true]]);
    assert.deepEqual(await rows(shipped.backorder.id), [[coming, 1, true], [backorder.id, 6, false]]);
    assert.equal(await held(shipped.backorder.id), 1);
    await validate(backorder.id);
    assert.equal((await operation(shipped.backorder.id)).status, 'READY');

    const [other, last] = [await delivery(lamp, 30), await receipt(lamp, 9)];
    ok(await assign(last, other, lamp, 9), 'assign');
    const before = await held(other);
    const op = await operation(last);
    ok(await call('POST', `/inventory/operations/${last}/cancel`, { version: op.version, reason: 'Not coming any more' }), 'cancel');
    assert.deepEqual(await rows(other), [], 'goods that never come are not waited for');
    assert.ok((await held(other)) >= before);
  });

  await t.test('goods that came in and are free can be assigned and taken back', async () => {
    const chair = await product('Chair');
    const came = await receipt(chair, 5);
    await validate(came);
    const [a, b] = [await delivery(chair, 5), await delivery(chair, 4)];
    assert.deepEqual([await held(a), await held(b)], [5, 0]);
    let r = await report(came);
    assert.deepEqual([needOf(r, a), needOf(r, b)], [[5, 5, 0, 5], undefined], 'nothing is free for the second one');
    ok(await assign(came, a, chair, 5), 'assign what it holds already');
    assert.equal(await held(a), 5);
    r = ok(await unassign(came, a), 'take back');
    assert.equal(await held(a), 0);
    assert.equal((await operation(a)).status, 'DRAFT');
    assert.deepEqual(needOf(r, b), [4, 0, 0, 4]);
    ok(await assign(came, b, chair, 4), 'give it to the other one');
    assert.deepEqual([await held(b), (await operation(b)).status], [4, 'READY']);
  });

  await t.test('two steps of reception: the goods stay set aside on the way to the stock', async () => {
    const shelf = await product('Shelf');
    const needs = await delivery(shelf, 4, M);
    const coming = await receipt(shelf, 6, M);
    const store = (await prisma.stockOperation.findFirstOrThrow({ where: { chainedPredecessorId: coming } })).id;
    ok(await assign(store, needs, shelf, 4), 'assign from the second step');
    assert.deepEqual(await rows(needs), [[coming, 4, false]], 'kept with the step that is next');
    await validate(coming);
    assert.deepEqual(await rows(needs), [[store, 4, false]]);
    assert.equal(await held(needs), 0);
    assert.deepEqual((await report(coming)).documents.map((d) => d.id), [store]);
    await validate(store);
    assert.deepEqual([await rows(needs), await held(needs)], [[[store, 4, true]], 4]);
    assert.deepEqual(supplyOf(await report(coming)), [6, 0, 4, 2]);
  });

  await t.test('"use our own stock" and Unreserve let go of the goods', async () => {
    const box = await product('Box');
    const needs = await delivery(box, 5);
    const coming = await receipt(box, 5);
    ok(await assign(coming, needs, box, 5), 'assign');
    await stock(box, 5);
    assert.equal(await held(needs), 0);
    const op = ok(await call('POST', `/inventory/operations/${needs}/take-from-stock`, { version: (await operation(needs)).version }), 'own stock');
    assert.deepEqual([op.status, op.supplies, await rows(needs)], ['READY', [], []]);
  });

  await t.test('manufacturing orders need goods and bring goods', async () => {
    await prisma.moduleInstallation.upsert({ where: { tenantId_moduleId: { tenantId: hq.tenantId, moduleId: 'manufacturing' } }, update: { status: 'INSTALLED' }, create: { tenantId: hq.tenantId, moduleId: 'manufacturing', installedVersion: '1.0.0', status: 'INSTALLED' } });
    const [wood, table] = [await product('Wood'), await product('Table')];
    ok(await call('POST', '/manufacturing/boms', { code: `B-${TAG}`, productId: table, type: 'NORMAL', quantity: 1, uomId: pcs.id, lines: [{ componentId: wood, quantity: 2, uomId: pcs.id }] }), 'bom');
    const mo = ok(await call('POST', '/manufacturing/productions', { productId: table, quantity: 5, componentLocationId: W.stockLocationId, finishedLocationId: W.stockLocationId }), 'order');
    let version = ok(await call('POST', `/manufacturing/productions/${mo.id}/confirm`, { version: mo.version }), 'confirm').version;
    const moHeld = async () => Number((await prisma.stockHold.aggregate({ where: { sourceId: mo.id }, _sum: { baseQuantity: true } }))._sum.baseQuantity ?? 0);
    const coming = await receipt(wood, 12);
    const r = await report(coming);
    assert.deepEqual([r.demands[0].kind, r.demands[0].number, r.demands[0].reference, needOf(r, mo.id)], ['PRODUCTION', mo.number, `Table ${TAG}`, [10, 0, 0, 10]]);
    ok(await assign(coming, mo.id, wood, 10), 'assign to the order');
    await stock(wood, 3);
    ok(await call('POST', `/manufacturing/productions/${mo.id}/reserve`, {}), 'check availability');
    assert.equal(await moHeld(), 0, 'its goods are on their way');
    await validate(coming);
    assert.equal(await moHeld(), 10);
    const detail = ok(await call('GET', `/manufacturing/productions/${mo.id}`), 'detail');
    assert.deepEqual([detail.allocated[0].arrived, detail.allocated[0].documents[0].id], ['10', coming]);

    const needs = await delivery(table, 5);
    const out = ok(await call('GET', `/inventory/allocation?productionId=${mo.id}`), 'report of the order');
    assert.deepEqual(supplyOf(out), [5, 0, 0, 5]);
    ok(await call('POST', '/inventory/allocation/assign', { productionId: mo.id, lines: [{ demandId: needs, productId: table, quantity: 5 }] }), 'assign what is made');
    version = ok(await call('POST', `/manufacturing/productions/${mo.id}/start`, { version }), 'start').version;
    ok(await call('POST', `/manufacturing/productions/${mo.id}/done`, { version, producedQuantity: 2, createBackorder: true }), 'two are done');
    const next = await prisma.mrpProduction.findFirstOrThrow({ where: { backorderOfId: mo.id } });
    assert.deepEqual(await rows(needs), [[mo.id, 2, true], [next.id, 3, false]]);
    assert.equal(await held(needs), 2);
    assert.deepEqual([await rows(mo.id), await rows(next.id)], [[[coming, 4, true]], [[coming, 6, true]]], 'the wood that is left is for the rest of the order');
    ok(await call('POST', `/manufacturing/productions/${next.id}/cancel`, { version: next.version, reason: 'Enough' }), 'cancel the rest');
    assert.deepEqual(await rows(needs), [[mo.id, 2, true]]);
  });

  await t.test('goods bought for a sale are not for anybody else', async () => {
    const sofa = await product('Sofa');
    await prisma.vendorProductPrice.create({ data: { ...scope, productId: sofa, vendorId: vendor, unitPrice: 450, minQuantity: 0, sequence: 1, isActive: true, uomId: pcs.id } });
    const routes = ok(await call('GET', '/inventory/routes'), 'routes').items;
    ok(await call('PUT', `/inventory/products/${sofa}/routes`, { routeIds: ['MTO', 'BUY'].map((k) => routes.find((r) => r.kind === k).id) }), 'bought to order');
    const own = await delivery(sofa, 3);
    const { salesOrderId } = await prisma.stockOperation.findUniqueOrThrow({ where: { id: own } });
    const po = await until(() => prisma.purchaseOrder.findFirst({ where: { salesOrderId } }), 'the RFQ');
    ok(await call('POST', `/purchase/orders/${po.id}/confirm`, { version: po.version }), 'confirm');
    const coming = await until(() => prisma.stockOperation.findFirst({ where: { purchaseOrderId: po.id } }), 'receipt');
    const r = await report(coming.id);
    assert.deepEqual([supplyOf(r), r.demands], [[3, 3, 0, 0], []]);
  });

  await t.test('a batch shows the goods of all its receipts; lists, labels and permissions', async () => {
    const tile = await product('Tile');
    const needs = await delivery(tile, 9);
    const [one, two] = [await receipt(tile, 5), await receipt(tile, 5)];
    const batch = ok(await call('POST', '/inventory/batches', { operationIds: [one, two] }), 'batch');
    const r = ok(await call('GET', `/inventory/allocation?batchId=${batch.id}`), 'batch report');
    assert.deepEqual([supplyOf(r), needOf(r, needs)], [[10, 0, 0, 10], [9, 0, 0, 9]]);
    refused(await call('GET', `/inventory/allocation/pdf?batchId=${batch.id}`), /Nothing is assigned/, 'an empty list');
    ok(await call('POST', '/inventory/allocation/assign', { batchId: batch.id, lines: [{ demandId: needs, productId: tile, quantity: 9 }] }), 'assign from both');
    assert.deepEqual((await rows(needs)).map((x) => x[1]).sort(), [4, 5]);
    for (const path of ['pdf', 'labels']) assert.match((await call('GET', `/inventory/allocation/${path}?batchId=${batch.id}`)).type, /pdf/);
    refused(await call('GET', '/inventory/allocation'), /which document/, 'no document');
    assert.equal((await api('GET', `/inventory/allocation?batchId=${batch.id}`)).status, 401);

    const staff = await prisma.user.findFirstOrThrow({ where: { email: 'staff@nusa.erp' } });
    const membership = await prisma.membership.findFirstOrThrow({ where: { userId: staff.id }, include: { roles: true } });
    await prisma.membership.update({ where: { id: membership.id }, data: { companyId: hq.id, isDefault: true } });
    const read = await prisma.permission.findFirstOrThrow({ where: { tenantId: hq.tenantId, code: 'inventory.read' } });
    const role = await prisma.role.create({ data: { tenantId: hq.tenantId, name: `Reader ${TAG}`, code: `reader-${TAG.toLowerCase()}`, permissions: { create: { permissionId: read.id } } } });
    await prisma.membershipRole.deleteMany({ where: { membershipId: membership.id } });
    await prisma.membershipRole.create({ data: { membershipId: membership.id, roleId: role.id } });
    try {
      const reader = ok(await api('POST', '/auth/login', { body: { email: 'staff@nusa.erp', password: 'Staff123!' } }), 'reader').token;
      assert.equal((await api('GET', `/inventory/allocation?batchId=${batch.id}`, { token: reader })).status, 200);
      assert.equal((await api('POST', '/inventory/allocation/unassign', { token: reader, body: { batchId: batch.id, demandId: needs } })).status, 403);
    } finally {
      await prisma.role.delete({ where: { id: role.id } });
      await prisma.membershipRole.createMany({ data: membership.roles });
      await prisma.membership.update({ where: { id: membership.id }, data: { companyId: membership.companyId, isDefault: membership.isDefault } });
    }
  });
});
