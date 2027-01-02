// Routes and rules (Odoo stock.route / stock.rule): buy and make to order, cross-dock, resupply between warehouses, own routes, push.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/stock-routes.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/nusa_erp\w*_test/.test(process.env.DATABASE_URL || '')) throw new Error('stock-routes.e2e.mjs refuses to run: DATABASE_URL must point to an isolated test database.');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-4).toUpperCase();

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

test('Routes and rules', async (t) => {
  t.after(() => prisma.$disconnect());
  const token = ok(await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } }), 'login').token;
  const call = (method, path, body) => api(method, path, { token, body });
  const hq = await prisma.company.findFirstOrThrow({ where: { code: 'HQ' } });
  const scope = { tenantId: hq.tenantId, companyId: hq.id };
  const pcs = await prisma.uom.findFirstOrThrow({ where: { tenantId: hq.tenantId, symbol: 'pcs' } });
  const vendor = ok(await call('POST', '/contacts', { type: 'COMPANY', name: `Vendor ${TAG}`, isVendor: true }), 'vendor').id;
  const customer = ok(await call('POST', '/contacts', { type: 'COMPANY', name: `Buyer ${TAG}`, isCustomer: true }), 'customer').id;
  const product = async (name, buy = true) => {
    const id = ok(await call('POST', '/products', { name: `${name} ${TAG}`, productType: 'GOODS', baseUomId: pcs.id, salePrice: 1000, purchasePrice: 400, canBeSold: true, canBePurchased: true }), name).id;
    if (buy) await prisma.vendorProductPrice.create({ data: { ...scope, productId: id, vendorId: vendor, unitPrice: 450, minQuantity: 0, sequence: 1, isActive: true, uomId: pcs.id } });
    return id;
  };
  const warehouse = async (name, code, extra = {}) => ok(await call('POST', '/inventory/warehouses', { name: `${name} ${TAG}`, code: `${code}${TAG}`, ...extra }), name);
  const wh = await warehouse('Simple', 'S');
  const multi = await warehouse('Steps', 'M', { receptionSteps: 'two_steps', deliverySteps: 'pick_ship' });
  const plain = (id) => prisma.warehouse.findUniqueOrThrow({ where: { id } });
  const [W, M] = [await plain(wh.id), await plain(multi.id)];
  const location = async (w, code) => ok(await call('POST', '/inventory/locations', { code: `${code}${TAG}`, name: code, type: 'INTERNAL', warehouseId: w.id }), code).id;

  const operation = async (id) => ok(await call('GET', `/inventory/operations/${id}`), 'operation');
  const validate = async (id, lines) => ok(await call('POST', `/inventory/operations/${id}/validate`, { version: (await operation(id)).version, ...(lines ? { lines } : {}) }), 'validate').operation;
  const stock = async (productId, quantity, locationId) => {
    const op = ok(await call('POST', '/inventory/operations', { type: 'ADJUSTMENT', destinationLocationId: locationId, adjustmentReason: 'COUNT_CORRECTION', lines: [{ productId, uomId: pcs.id, plannedQuantity: 0, countedQuantity: quantity }] }), 'count');
    await validate(op.id);
  };
  const line = (productId, quantity, extra = {}) => ({ productId, quantity, uomId: pcs.id, unitPrice: 1000, description: 'x', ...extra });
  const order = async (lines, warehouseId = wh.id, extra = {}) => ok(await call('POST', '/sales/orders', { customerId: customer, warehouseId, lines, ...extra }), 'sales order').id;
  const confirmSale = (id) => call('POST', `/sales/orders/${id}/confirm`, {});
  const sold = async (...a) => { const id = await order(...a); ok(await confirmSale(id), 'confirm sale'); return id; };
  const docs = (salesOrderId) => prisma.stockOperation.findMany({ where: { salesOrderId, status: { not: 'CANCELLED' } }, include: { lines: true }, orderBy: [{ createdAt: 'asc' }] });
  const waitDocs = (id, n) => until(async () => { const d = await docs(id); return d.length >= n && d; }, `${n} documents for the sale`);
  const rfqs = (salesOrderId) => prisma.purchaseOrder.findMany({ where: { salesOrderId, status: { not: 'CANCELLED' } }, include: { lines: true }, orderBy: { createdAt: 'asc' } });
  const waitRfq = (id) => until(async () => (await rfqs(id))[0], 'an RFQ for the sale');
  const version = async (id) => (await prisma.purchaseOrder.findUniqueOrThrow({ where: { id } })).version;
  const buy = async (id) => {
    ok(await call('POST', `/purchase/orders/${id}/confirm`, { version: await version(id) }), 'confirm purchase');
    return until(() => prisma.stockOperation.findFirst({ where: { purchaseOrderId: id, status: { in: ['DRAFT', 'READY'] } }, include: { lines: true }, orderBy: { createdAt: 'asc' } }), 'a receipt');
  };
  const received = async (id, quantity) => { const op = await buy(id); return validate(op.id, quantity === undefined ? undefined : [{ lineId: op.lines[0].id, doneQuantity: quantity }]); };
  const held = async (operationId) => Number((await prisma.stockReservation.aggregate({ where: { status: 'ACTIVE', operationLine: { operationId } }, _sum: { baseQuantity: true } }))._sum.baseQuantity ?? 0);
  const saleLines = async (id) => { const so = ok(await call('GET', `/sales/orders/${id}`), 'sale'); return { version: so.version, lines: so.lines.map((l) => ({ id: l.id, productId: l.productId, description: l.description, quantity: Number(l.quantity), uomId: l.uomId, unitPrice: Number(l.unitPrice) })) }; };
  const edit = async (id, change) => { const so = await saleLines(id); return call('PATCH', `/sales/orders/${id}`, { version: so.version, lines: change(so.lines) }); };

  const routes = ok(await call('GET', '/inventory/routes'), 'routes').items;
  const routeOf = (kind) => routes.find((r) => r.kind === kind).id;
  const useRoutes = async (productId, ...routeIds) => ok(await call('PUT', `/inventory/products/${productId}/routes`, { routeIds }), 'product routes');

  await t.test('the built-in routes are there and cannot be deleted', async () => {
    for (const kind of ['MTO', 'BUY', 'MANUFACTURE', 'CROSS_DOCK']) assert.ok(routeOf(kind), kind);
    refused(await call('DELETE', `/inventory/routes/${routeOf('MTO')}`), /built-in/, 'delete a built-in route');
    const forSale = ok(await call('GET', '/inventory/routes/options?for=sale'), 'options');
    assert.ok(forSale.some((r) => r.kind === 'MTO') && !forSale.some((r) => r.kind === 'BUY'));
    assert.equal((await api('GET', '/inventory/routes')).status, 401);
  });

  const desk = await product('Desk');
  await useRoutes(desk, routeOf('MTO'), routeOf('BUY'));
  let sale;
  let delivery;
  await t.test('bought to order: the delivery waits for its own goods, whatever is in stock', async () => {
    await stock(desk, 50, W.stockLocationId);
    sale = await sold([line(desk, 10)]);
    [delivery] = await waitDocs(sale, 1);
    assert.equal(delivery.type, 'DELIVERY');
    assert.equal(delivery.status, 'DRAFT', 'stock does not serve it');
    assert.equal(await held(delivery.id), 0);
    const rfq = await waitRfq(sale);
    assert.equal(rfq.dropshipContactId, null, 'it is received here, not shipped to the customer');
    assert.equal(rfq.warehouseId, wh.id);
    assert.equal(Number(rfq.lines[0].quantity), 10);
    const [supply] = (await operation(delivery.id)).supplies;
    assert.deepEqual([supply.ordered, supply.arrived, supply.waits, supply.documents[0].id], ['10', '0', true, rfq.id]);
    refused(await call('PUT', `/purchase/orders/${rfq.id}`, { version: rfq.version, warehouseId: multi.id }), /warehouse cannot be changed/, 'the RFQ stays at the warehouse of the sale');
  });

  await t.test('goods that come for somebody else do not count, its own do, as far as they came', async () => {
    const other = ok(await call('POST', '/purchase/orders', { vendorId: vendor, warehouseId: wh.id, lines: [{ productId: desk, quantity: 5, uomId: pcs.id, unitPrice: 450, description: 'x' }] }), 'other purchase');
    await received(other.id);
    assert.equal(await held(delivery.id), 0, 'free stock that arrives is not for it');
    await received((await rfqs(sale))[0].id, 4);
    await until(async () => (await held(delivery.id)) === 4, 'the 4 that came are held');
    assert.equal((await operation(delivery.id)).supplies[0].arrived, '4');
    const competitor = await sold([line(desk, 55, { supplyRoute: 'STOCK' })]);
    const [free] = await waitDocs(competitor, 1);
    assert.equal(await held(free.id), 55, 'a line from stock takes the free stock only');
  });

  await t.test('the rest arrives and the delivery is ready; more is bought when the sale grows', async () => {
    const rest = await prisma.stockOperation.findFirstOrThrow({ where: { purchaseOrder: { salesOrderId: sale }, status: 'READY' } }).catch(() => prisma.stockOperation.findFirstOrThrow({ where: { purchaseOrder: { salesOrderId: sale }, status: 'DRAFT' } }));
    await validate(rest.id);
    await until(async () => (await operation(delivery.id)).status === 'READY', 'ready');
    ok(await edit(sale, (lines) => lines.map((l) => ({ ...l, quantity: 12 }))), 'order 2 more');
    await until(async () => (await rfqs(sale)).length === 2, 'a second RFQ');
    assert.equal(Number((await rfqs(sale))[1].lines[0].quantity), 2);
    assert.equal(await held(delivery.id), 10, 'two are still to come');
  });

  await t.test('a cancelled purchase frees the delivery to take any stock', async () => {
    await stock(desk, 80, W.stockLocationId);
    const second = (await rfqs(sale))[1];
    ok(await call('POST', `/purchase/orders/${second.id}/cancel`, { reason: 'Too slow' }), 'cancel the RFQ');
    await until(async () => (await held(delivery.id)) === 12, 'all 12 from stock');
    assert.equal((await validate(delivery.id)).status, 'DONE');
  });

  await t.test('"use our own stock" releases a waiting delivery', async () => {
    const id = await sold([line(desk, 3)]);
    const [op] = await waitDocs(id, 1);
    assert.equal(op.status, 'DRAFT');
    const after = ok(await call('POST', `/inventory/operations/${op.id}/take-from-stock`, { version: (await operation(op.id)).version }), 'take from stock');
    assert.equal(after.status, 'READY');
    assert.equal(after.supplies[0].waits, false);
    refused(await call('POST', `/inventory/operations/${op.id}/take-from-stock`, { version: after.version }), /Nothing here waits/, 'only once');
  });

  await t.test('a sale that cannot be supplied is refused with the reason', async () => {
    const orphan = await product('Orphan', false);
    await useRoutes(orphan, routeOf('MTO'), routeOf('BUY'));
    refused(await confirmSale(await order([line(orphan, 1)])), /has no vendor/, 'no vendor');
    await useRoutes(orphan, routeOf('MTO'), routeOf('MANUFACTURE'));
    refused(await confirmSale(await order([line(orphan, 1)])), /no bill of materials/, 'no recipe');
    const flow = ok(await call('GET', `/inventory/products/${orphan}/routes`), 'flow').flows.find((f) => f.warehouseId === wh.id);
    assert.match(flow.problem, /bill of materials/);
  });

  await t.test('cross-dock: the goods go from input to output and never enter the stock', async () => {
    const lamp = await product('Lamp');
    await stock(lamp, 20, M.stockLocationId);
    const preview = ok(await call('GET', `/inventory/products/${lamp}/routes?routeIds=${routeOf('CROSS_DOCK')}`), 'preview').flows.find((f) => f.warehouseId === multi.id);
    assert.deepEqual([preview.action, preview.stops.length], ['BUY', 4], 'vendor, input, output, customer');
    const id = await sold([line(lamp, 6, { routeId: routeOf('CROSS_DOCK') }), line(lamp, 2)], multi.id);
    const all = await waitDocs(id, 4);
    const crossed = all.filter((d) => d.routeKey);
    assert.deepEqual(crossed.map((d) => [d.sourceLocationId, d.type]), [[M.inputLocationId, 'INTERNAL_TRANSFER'], [M.outputLocationId, 'DELIVERY']]);
    const usual = all.filter((d) => !d.routeKey);
    assert.deepEqual(usual.map((d) => [d.sourceLocationId, Number(d.lines[0].plannedQuantity)]), [[M.stockLocationId, 2], [M.outputLocationId, 2]], 'the other line takes the standard steps');
    const receipt = await received((await waitRfq(id)).id);
    assert.equal(receipt.destinationLocationId, M.inputLocationId);
    assert.equal(await prisma.stockOperation.count({ where: { chainedPredecessorId: receipt.id } }), 0, 'no put away');
    await until(async () => (await operation(crossed[0].id)).status === 'READY', 'the cross-dock transfer is ready');
    await validate(crossed[0].id);
    assert.equal((await operation(crossed[1].id)).status, 'READY');
    assert.equal((await validate(crossed[1].id)).status, 'DONE');
    assert.equal(Number(ok(await call('GET', `/sales/orders/${id}`), 'sale').lines[0].quantityDelivered ?? 6), 6);
  });

  await t.test('bought to order in a warehouse with steps passes the reception first', async () => {
    const shelf = await product('Shelf');
    await useRoutes(shelf, routeOf('MTO'), routeOf('BUY'));
    const id = await sold([line(shelf, 4)], multi.id);
    const [pick, ship] = await waitDocs(id, 2);
    assert.equal(pick.status, 'DRAFT');
    const receipt = await received((await waitRfq(id)).id);
    assert.equal(await held(pick.id), 0, 'still in the input area');
    const store = await prisma.stockOperation.findFirstOrThrow({ where: { chainedPredecessorId: receipt.id } });
    await validate(store.id);
    await until(async () => (await operation(pick.id)).status === 'READY', 'the pick is ready');
    await validate(pick.id);
    assert.equal((await validate(ship.id)).status, 'DONE');
  });

  await t.test('resupply from another warehouse: a transfer over transit, then the delivery', async () => {
    const chair = await product('Chair');
    ok(await call('PUT', `/inventory/warehouses/${wh.id}`, { resupplyFromIds: [multi.id] }), 'resupply');
    const route = ok(await call('GET', '/inventory/routes'), 'routes').items.find((r) => r.kind === 'RESUPPLY' && r.rules.some((x) => x.warehouseId === wh.id));
    assert.ok(route, 'the warehouse setting makes the route');
    await useRoutes(chair, route.id, routeOf('MTO'));
    await stock(chair, 7, M.stockLocationId);
    const id = await sold([line(chair, 5)]);
    const [out, into, ship] = await waitDocs(id, 3);
    assert.deepEqual([out.sourceLocationId, out.status, out.warehouseId], [M.stockLocationId, 'READY', multi.id]);
    assert.deepEqual([into.destinationLocationId, ship.sourceLocationId, ship.type], [W.stockLocationId, W.stockLocationId, 'DELIVERY']);
    ok(await edit(id, (lines) => lines.map((l) => ({ ...l, quantity: 6 }))), 'one more');
    await until(async () => (await docs(id)).every((d) => Number(d.lines[0].plannedQuantity) === 6), 'every step follows the order');
    for (const step of [out, into, ship]) assert.equal((await validate(step.id)).status, 'DONE');
    ok(await edit(id, (lines) => lines.map((l) => ({ ...l, quantity: 7 }))), 'one more after the delivery');
    const again = await waitDocs(id, 6);
    assert.deepEqual(again.slice(3).map((d) => [d.sourceLocationId, Number(d.lines[0].plannedQuantity), d.stepNumber]), [[M.stockLocationId, 1, 1], [into.sourceLocationId, 1, 2], [W.stockLocationId, 1, 3]], 'the same way for the extra piece');
  });

  const showroom = await location(W, 'SHOW');
  const back = await location(W, 'BACK');
  await t.test('a route of our own: stock if there is, else ordered; checked when it is saved', async () => {
    const rule = (extra) => ({ action: 'PULL', sourceLocationId: back, destinationLocationId: W.stockLocationId, supply: 'STOCK', ...extra });
    const save = (rules, extra = {}) => call('POST', '/inventory/routes', { name: `Own ${TAG}`, forProduct: true, forSale: true, rules, ...extra });
    refused(await save([]), /at least one rule/, 'no rules');
    refused(await save([rule({ sourceLocationId: W.stockLocationId })]), /another location/, 'nowhere to go');
    refused(await save([rule({ sourceLocationId: null })]), /where the goods come from/, 'no source');
    assert.equal((await call('POST', '/inventory/routes', { name: '  ', rules: [rule()] })).status, 400, 'no name');
    const made = ok(await save([rule({ supply: 'STOCK_ELSE_ORDER' }), { action: 'BUY', destinationLocationId: back }, rule({ sourceLocationId: W.stockLocationId, destinationLocationId: (await prisma.stockLocation.findFirstOrThrow({ where: { companyId: hq.id, type: 'CUSTOMER' } })).id, supply: 'ORDER' })]), 'own route');
    assert.equal(made.rules.length, 3);
    const stool = await product('Stool');
    await stock(stool, 3, back);
    const id = await sold([line(stool, 5, { routeId: made.id })]);
    const [move, ship] = await waitDocs(id, 2);
    assert.deepEqual([move.sourceLocationId, ship.sourceLocationId], [back, W.stockLocationId]);
    assert.equal(await held(move.id), 3, 'what is there is taken');
    const rfq = await waitRfq(id);
    assert.equal(Number(rfq.lines[0].quantity), 2, 'only what is missing is bought');
    await received(rfq.id);
    await until(async () => (await operation(move.id)).status === 'READY', 'complete');
    assert.equal((await operation(move.id)).routeName, `Own ${TAG}`);
  });

  await t.test('push rules send on what arrives: with a transfer, or by changing the destination', async () => {
    const push = async (name, isAutomatic) => ok(await call('POST', '/inventory/routes', { name: `${name} ${TAG}`, forProduct: true, rules: [{ action: 'PUSH', sourceLocationId: W.stockLocationId, destinationLocationId: showroom, isAutomatic }] }), name).id;
    const [manual, silent] = [await push('Push', false), await push('Silent', true)];
    const [vase, rug] = [await product('Vase'), await product('Rug')];
    await useRoutes(vase, manual);
    await useRoutes(rug, silent);
    const po = ok(await call('POST', '/purchase/orders', { vendorId: vendor, warehouseId: wh.id, lines: [vase, rug].map((productId) => ({ productId, quantity: 4, uomId: pcs.id, unitPrice: 450, description: 'x' })) }), 'purchase');
    const receipt = await received(po.id);
    const next = await prisma.stockOperation.findMany({ where: { chainedPredecessorId: receipt.id }, include: { lines: true } });
    assert.equal(next.length, 1);
    assert.deepEqual([next[0].status, next[0].destinationLocationId, next[0].lines.map((l) => l.productId)], ['READY', showroom, [vase]]);
    assert.equal(receipt.lines.find((l) => l.productId === rug).destinationLocationId, showroom, 'the rug went straight there');
    await validate(next[0].id);
    assert.equal(await prisma.stockOperation.count({ where: { chainedPredecessorId: next[0].id } }), 0, 'it stops there');
    const empty = await location(W, 'EMPTY');
    const own = (destinationLocationId) => ({ name: `Push ${TAG}`, forProduct: true, productIds: [vase], rules: [{ action: 'PUSH', sourceLocationId: W.stockLocationId, destinationLocationId }] });
    ok(await call('PUT', `/inventory/routes/${manual}`, own(empty)), 'another destination');
    refused(await call('PUT', `/inventory/locations/${empty}`, { isActive: false }), /used by the route/, 'a location that a route uses');
  });

  await t.test('made to order: the manufacturing order brings what the delivery waits for', async () => {
    await prisma.moduleInstallation.upsert({ where: { tenantId_moduleId: { tenantId: hq.tenantId, moduleId: 'manufacturing' } }, update: { status: 'INSTALLED' }, create: { tenantId: hq.tenantId, moduleId: 'manufacturing', installedVersion: '1.0.0', status: 'INSTALLED' } });
    const [table, wood] = [await product('Table', false), await product('Wood')];
    await useRoutes(table, routeOf('MTO'), routeOf('MANUFACTURE'));
    ok(await call('POST', '/manufacturing/boms', { code: `B-${TAG}`, productId: table, type: 'NORMAL', quantity: 1, uomId: pcs.id, lines: [{ componentId: wood, quantity: 2, uomId: pcs.id }] }), 'bom');
    await stock(wood, 100, W.stockLocationId);
    await stock(table, 9, W.stockLocationId);
    const id = await sold([line(table, 3)]);
    const [ship] = await waitDocs(id, 1);
    assert.equal(await held(ship.id), 0);
    const mos = () => prisma.mrpProduction.findMany({ where: { originKey: { startsWith: `so:${id}:` }, status: { not: 'CANCELLED' } }, orderBy: { createdAt: 'asc' } });
    const mo = await until(async () => (await mos())[0], 'a manufacturing order');
    assert.equal(Number(mo.quantity), 3);
    ok(await edit(id, (lines) => lines.map((l) => ({ ...l, quantity: 2 }))), 'one less');
    await until(async () => Number((await mos())[0].quantity) === 2, 'the draft follows');
    ok(await edit(id, (lines) => lines.map((l) => ({ ...l, quantity: 5 }))), 'three more');
    await until(async () => (await mos()).length === 2, 'a second order for the rest');
    for (const m of await mos()) {
      let v = ok(await call('POST', `/manufacturing/productions/${m.id}/confirm`, { version: m.version }), 'confirm').version;
      v = ok(await call('POST', `/manufacturing/productions/${m.id}/start`, { version: v }), 'start').version;
      ok(await call('POST', `/manufacturing/productions/${m.id}/done`, { version: v }), 'done');
    }
    await until(async () => (await operation(ship.id)).status === 'READY', 'the delivery has its goods');
    assert.equal((await operation(ship.id)).supplies[0].documents.length, 2);
  });
});
