// Quality (Odoo quality_control, quality_mrp): control points make checks, checks hold documents back, failed goods go elsewhere, alerts.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/quality.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/nusa_erp\w*_test/.test(process.env.DATABASE_URL || '')) throw new Error('quality.e2e.mjs refuses to run: DATABASE_URL must point to an isolated test database.');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, type, data: type.includes('json') ? await res.json() : await res.text() };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const refused = (r, status, pattern, msg) => { assert.equal(r.status, status, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); assert.match(JSON.stringify(r.data), pattern, msg); };
async function until(read, msg) {
  for (let i = 0; i < 60; i++) { const v = await read(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(msg);
}

test('Quality', async (t) => {
  t.after(() => prisma.$disconnect());
  const token = ok(await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } }), 'login').token;
  const call = (method, path, body) => api(method, path, { token, body });
  const hq = await prisma.company.findFirstOrThrow({ where: { code: 'HQ' } });
  const scope = { tenantId: hq.tenantId, companyId: hq.id };
  const pcs = await prisma.uom.findFirstOrThrow({ where: { tenantId: hq.tenantId, symbol: 'pcs' } });
  const vendor = ok(await call('POST', '/contacts', { type: 'COMPANY', name: `QVendor ${TAG}`, isVendor: true }), 'vendor').id;
  const customer = ok(await call('POST', '/contacts', { type: 'COMPANY', name: `QBuyer ${TAG}`, isCustomer: true }), 'customer').id;
  const product = async (name, extra = {}) => ok(await call('POST', '/products', { name: `${name} ${TAG}`, productType: 'GOODS', baseUomId: pcs.id, salePrice: 1000, purchasePrice: 400, canBeSold: true, canBePurchased: true, ...extra }), name).id;
  const warehouse = async (code, extra = {}) => prisma.warehouse.findUniqueOrThrow({ where: { id: ok(await call('POST', '/inventory/warehouses', { name: `Quality ${code} ${TAG}`, code: `${code}${TAG}`, ...extra }), code).id } });
  const W = await warehouse('Q');
  const steps = await warehouse('R', { receptionSteps: 'two_steps', deliverySteps: 'pick_ship' });
  const location = async (w, code) => ok(await call('POST', '/inventory/locations', { code: `${code}${TAG}`, name: code, type: 'INTERNAL', warehouseId: w.id }), code).id;
  const reject = await location(W, 'REJ');
  const supplier = (await prisma.stockLocation.findFirstOrThrow({ where: { companyId: hq.id, type: 'SUPPLIER' } })).id;
  const typeOf = async (w, type) => (await until(async () => { await call('GET', '/inventory/operation-types'); return prisma.operationTypeConfig.findFirst({ where: { companyId: hq.id, warehouseId: w.id, type, isActive: true }, orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }] }); }, `an operation type ${type}`)).id;
  const [IN, OUT] = [await typeOf(W, 'RECEIPT'), await typeOf(W, 'DELIVERY')];

  const setup = ok(await call('GET', '/inventory/quality/setup'), 'setup');
  const team = setup.teams[0].id;
  const point = async (extra) => ok(await call('POST', '/inventory/quality/points', { title: `Point ${TAG}`, teamId: team, operationTypeIds: [IN], controlPer: 'PRODUCT', frequency: 'ALL', testType: 'PASS_FAIL', failureLocationIds: [], ...extra }), 'control point');
  const operation = async (id) => ok(await call('GET', `/inventory/operations/${id}`), 'operation');
  const receipt = async (lines, warehouseId = W.id) => ok(await call('POST', '/inventory/operations', { type: 'RECEIPT', warehouseId, partnerId: vendor, sourceLocationId: supplier, destinationLocationId: (warehouseId === W.id ? W : steps).stockLocationId, lines: lines.map(([productId, plannedQuantity, extra]) => ({ productId, uomId: pcs.id, plannedQuantity, ...extra })) }), 'receipt');
  const validate = async (id, extra = {}) => call('POST', `/inventory/operations/${id}/validate`, { version: (await operation(id)).version, ...extra });
  const quality = async (operationId) => ok(await call('GET', `/inventory/quality/document?operationId=${operationId}`), 'quality of a transfer');
  const result = (id, body) => call('POST', `/inventory/quality/checks/${id}/result`, body);
  const onHand = async (productId, locationId) => {
    const [{ qty }] = await prisma.$queryRaw`SELECT COALESCE(SUM(CASE WHEN "destinationLocationId" = ${locationId} THEN "baseQuantity" ELSE 0 END - CASE WHEN "sourceLocationId" = ${locationId} THEN "baseQuantity" ELSE 0 END), 0)::float AS qty FROM mod_inventory_movements WHERE "productId" = ${productId} AND ("destinationLocationId" = ${locationId} OR "sourceLocationId" = ${locationId})`;
    return qty;
  };
  const stock = async (productId, quantity, locationId) => {
    const op = ok(await call('POST', '/inventory/operations', { type: 'ADJUSTMENT', destinationLocationId: locationId, adjustmentReason: 'COUNT_CORRECTION', lines: [{ productId, uomId: pcs.id, plannedQuantity: 0, countedQuantity: quantity }] }), 'count');
    ok(await validate(op.id), 'count validated');
  };

  await t.test('the first visit sets up a team, the stages and the root causes of Odoo', async () => {
    assert.ok(setup.teams.length >= 1 && setup.reasons.length >= 4);
    assert.deepEqual(setup.stages.map((s) => s.name), ['New', 'Confirmed', 'Action Proposed', 'Solved']);
    assert.ok(setup.stages[3].isDone);
    assert.equal((await api('GET', '/inventory/quality/setup')).status, 401);
  });

  await t.test('a control point has to make sense', async () => {
    const body = { title: 'x', teamId: team, operationTypeIds: [IN], controlPer: 'PRODUCT', frequency: 'ALL', testType: 'MEASURE' };
    refused(await call('POST', '/inventory/quality/points', { ...body, operationTypeIds: [] }), 400, /at least one operation/, 'no operation');
    refused(await call('POST', '/inventory/quality/points', body), 400, /smallest or the largest/, 'a measure without limits');
    refused(await call('POST', '/inventory/quality/points', { ...body, toleranceMin: 5, toleranceMax: 4 }), 400, /above the largest/, 'limits the wrong way round');
    refused(await call('POST', '/inventory/quality/points', { ...body, toleranceMin: 5, toleranceMax: 6, norm: 7 }), 400, /outside its own/, 'a norm outside');
    refused(await call('POST', '/inventory/quality/points', { ...body, testType: 'PASS_FAIL', failureLocationIds: [supplier] }), 400, /internal location/, 'a failure location at the vendor');
  });

  await t.test('a receipt waits for its checks, and a check that passes lets it go', async () => {
    const [a, b] = [await product('Checked'), await product('Free')];
    const p = await point({ productIds: [a] });
    const op = await receipt([[a, 5], [b, 2]]);
    // Nobody looked at the checks yet: validating finds them by itself
    refused(await validate(op.id), 409, /still need to do a quality check/, 'validate with a check to do');
    const { checks } = await quality(op.id);
    assert.equal(checks.length, 1);
    assert.deepEqual([checks[0].productId, checks[0].quantity, checks[0].status, checks[0].pointNumber], [a, '5', 'TODO', p.number]);
    // Only the other product is processed: its check does not matter
    const lineB = (await operation(op.id)).lines.find((l) => l.productId === b).id;
    const back = ok(await validate(op.id, { lines: [{ lineId: lineB, doneQuantity: 2 }, { lineId: (await operation(op.id)).lines.find((l) => l.productId === a).id, doneQuantity: 0 }] }), 'the unchecked product alone').backorder;
    assert.equal((await quality(op.id)).checks.length, 0, 'the check did not follow the goods');
    const [again] = (await quality(back.id)).checks;
    assert.equal(again.status, 'TODO');
    ok(await result(again.id, { result: 'PASSED', note: 'fine' }), 'pass');
    refused(await result(again.id, { result: 'FAILED' }), 409, /done already/, 'twice');
    ok(await validate(back.id), 'validate after the check');
    assert.equal(await onHand(a, W.stockLocationId), 5);
    refused(await call('POST', `/inventory/quality/checks/${again.id}/correct`), 400, /finished/, 'correct after the transfer is done');
    ok(await call('PUT', `/inventory/quality/points/${p.id}`, { title: 'Off', teamId: team, operationTypeIds: [IN], controlPer: 'PRODUCT', frequency: 'ALL', testType: 'PASS_FAIL', isActive: false }), 'archive');
    refused(await call('DELETE', `/inventory/quality/points/${p.id}`), 400, /archive it/, 'delete a point with history');
  });

  await t.test('a part of a line fails: it goes to the failure location, the rest to stock', async () => {
    const a = await product('Partly');
    await point({ productIds: [a], controlPer: 'QUANTITY', lotTestPercent: 30, failureLocationIds: [reject] });
    const op = await receipt([[a, 10]]);
    const [check] = (await quality(op.id)).checks;
    assert.deepEqual([check.quantity, check.quantityToTest], ['10', '3']);
    refused(await result(check.id, { result: 'FAILED', quantityFailed: 11 }), 400, /can fail/, 'more than there is');
    refused(await result(check.id, { result: 'FAILED', failureLocationId: W.stockLocationId }), 400, /one of the failure locations/, 'another location');
    const failed = ok(await result(check.id, { result: 'FAILED', quantityFailed: 4, failureLocationId: reject }), 'fail 4');
    assert.deepEqual([failed.status, failed.quantity, failed.quantityFailed], ['FAILED', '4', '4']);
    assert.match(failed.failureLocationCode, new RegExp(`REJ${TAG}$`));
    const after = (await quality(op.id)).checks;
    assert.deepEqual(after.map((c) => [c.status, c.quantity]).sort(), [['FAILED', '4'], ['PASSED', '6']]);
    ok(await validate(op.id), 'validate');
    assert.deepEqual([await onHand(a, W.stockLocationId), await onHand(a, reject)], [6, 4]);
  });

  await t.test('fewer goods come than planned: the check counts those, and the backorder asks again', async () => {
    const a = await product('Short');
    await point({ productIds: [a], controlPer: 'QUANTITY', lotTestPercent: 20, failureLocationIds: [reject] });
    await point({ productIds: [a] });
    const op = await receipt([[a, 30]]);
    for (const c of (await quality(op.id)).checks) ok(await result(c.id, c.controlPer === 'QUANTITY' ? { result: 'FAILED', failureLocationId: reject } : { result: 'PASSED' }), 'check');
    const line = (await operation(op.id)).lines[0].id;
    const back = ok(await validate(op.id, { lines: [{ lineId: line, doneQuantity: 2 }] }), 'receive 2 of 30').backorder;
    const done = (await quality(op.id)).checks;
    assert.deepEqual(done.map((c) => [c.controlPer, c.quantity, c.quantityFailed]).sort(), [['PRODUCT', '2', null], ['QUANTITY', '2', '2']]);
    const again = (await quality(back.id)).checks;
    assert.deepEqual(again.map((c) => [c.status, c.quantity]), [['TODO', '28'], ['TODO', '28']]);
    for (const c of again) ok(await result(c.id, { result: 'PASSED' }), 'pass the rest');
    ok(await validate(back.id), 'the rest');
    assert.deepEqual([await onHand(a, reject), await onHand(a, W.stockLocationId)], [2, 28], 'the rest did not follow the failed goods');
  });

  await t.test('"correct" sends failed goods back on their way', async () => {
    const a = await product('Corrected');
    await point({ productIds: [a], failureLocationIds: [reject] });
    const op = await receipt([[a, 3]]);
    const [check] = (await quality(op.id)).checks;
    ok(await result(check.id, { result: 'FAILED', failureLocationId: reject }), 'fail');
    const open = ok(await call('POST', `/inventory/quality/checks/${check.id}/correct`), 'correct');
    assert.deepEqual([open.status, open.failureLocationCode], ['TODO', null]);
    ok(await result(check.id, { result: 'PASSED' }), 'pass');
    ok(await validate(op.id), 'validate');
    assert.deepEqual([await onHand(a, W.stockLocationId), await onHand(a, reject)], [3, 0]);
  });

  await t.test('a measure is judged by its tolerance, and the point shows the spread', async () => {
    const a = await product('Measured');
    const p = await point({ productIds: [a], testType: 'MEASURE', norm: 10, toleranceMin: 9.5, toleranceMax: 10.5, normUnit: 'cm' });
    for (const [measure, status] of [[9.5, 'PASSED'], [10.5, 'PASSED'], [10.6, 'FAILED']]) {
      const op = await receipt([[a, 1]]);
      const [check] = (await quality(op.id)).checks;
      refused(await result(check.id, { result: 'PASSED' }), 400, /Enter the measure/, 'no measure');
      assert.equal(ok(await result(check.id, { measure }), 'measure').status, status);
      ok(await validate(op.id), 'validate');
    }
    const stats = ok(await call('GET', `/inventory/quality/points/${p.id}`), 'statistics');
    assert.deepEqual([stats.passed, stats.failed, stats.measures.map((m) => m.value)], [2, 1, [9.5, 10.5, 10.6]]);
    assert.ok(Math.abs(stats.average - 10.2) < 1e-9 && Math.abs(stats.deviation - 0.6083) < 1e-3);
  });

  await t.test('a picture test needs a picture, and only people of the company see it', async () => {
    const a = await product('Pictured');
    await point({ productIds: [a], testType: 'PICTURE' });
    const op = await receipt([[a, 1]]);
    const [check] = (await quality(op.id)).checks;
    refused(await result(check.id, {}), 400, /picture first/, 'no picture');
    refused(await result(check.id, { picture: 'data:text/html;base64,PGI+' }), 400, /document or an image/, 'not a picture');
    // The size of a real photo: more than the 100 kB that a JSON body may have elsewhere
    const side = 420;
    const photo = await sharp(randomBytes(side * side * 3), { raw: { width: side, height: side, channels: 3 } }).png().toBuffer();
    assert.ok(photo.length > 400_000);
    ok(await result(check.id, { picture: `data:image/png;base64,${photo.toString('base64')}` }), 'picture');
    const image = await api('GET', `/inventory/quality/checks/${check.id}/picture`, { token });
    assert.match(image.type, /^image\//);
    assert.equal((await api('GET', `/inventory/quality/checks/${check.id}/picture`)).status, 401);
  });

  await t.test('randomly, periodically, on demand, by category', async () => {
    const category = ok(await call('POST', '/product-categories', { name: `QCat ${TAG}` }), 'category').id;
    const child = ok(await call('POST', '/product-categories', { name: `QSub ${TAG}`, parentId: category }), 'sub category').id;
    const a = await product('Sub', { categoryId: child });
    const daily = await point({ title: 'Daily', categoryIds: [category], frequency: 'PERIODICAL', everyValue: 1, everyUnit: 'DAY' });
    const demand = await point({ title: 'Demand', categoryIds: [category], frequency: 'ON_DEMAND' });
    const [one, two] = [await receipt([[a, 1]]), await receipt([[a, 1]])];
    assert.deepEqual((await quality(one.id)).checks.map((c) => c.pointId), [daily.id]);
    const second = await quality(two.id);
    assert.equal(second.checks.length, 0, 'one check a day is enough');
    assert.deepEqual(second.onDemand.map((p) => p.id), [demand.id]);
    await prisma.qualityCheck.updateMany({ where: { pointId: daily.id }, data: { createdAt: new Date(Date.now() - 2 * 86_400_000) } });
    assert.equal((await quality(two.id)).checks.length, 1, 'the period is over');
    const [added] = ok(await call('POST', '/inventory/quality/checks', { operationId: two.id, pointId: demand.id }), 'on demand');
    assert.ok(added.canRemove);
    const [free] = ok(await call('POST', '/inventory/quality/checks', { operationId: two.id, title: 'Smell it' }), 'by hand');
    refused(await validate(two.id), 409, /3 quality checks/, 'checks by hand count too');
    for (const c of [added, free]) ok(await call('DELETE', `/inventory/quality/checks/${c.id}`), 'remove');
    const [auto] = (await quality(two.id)).checks;
    refused(await call('DELETE', `/inventory/quality/checks/${auto.id}`), 400, /change the control point/, 'remove a check a point asks for');
  });

  await t.test('two people open a transfer at once: its checks are made once', async () => {
    const a = await product('Once');
    const p = await point({ productIds: [a], controlPer: 'QUANTITY' });
    const op = await receipt([[a, 1], [a, 2]]);
    await Promise.all(Array.from({ length: 6 }, () => quality(op.id)));
    assert.equal(await prisma.qualityCheck.count({ where: { pointId: p.id } }), 2);
    ok(await call('POST', `/inventory/operations/${op.id}/cancel`, { version: (await operation(op.id)).version, reason: 'test' }), 'cancel');
    assert.equal((await quality(op.id)).checks.length, 0, 'a cancelled transfer needs no checks');
  });

  const sale = async (productId, quantity, warehouseId) => {
    const id = ok(await call('POST', '/sales/orders', { customerId: customer, warehouseId, lines: [{ productId, quantity, uomId: pcs.id, unitPrice: 1000, description: 'x' }] }), 'sale').id;
    ok(await call('POST', `/sales/orders/${id}/confirm`, {}), 'confirm');
    return id;
  };
  const docs = (salesOrderId, where = {}) => prisma.stockOperation.findMany({ where: { salesOrderId, status: { not: 'CANCELLED' }, ...where }, include: { lines: true }, orderBy: { createdAt: 'asc' } });

  await t.test('a delivery: failed goods leave the shelf at once, and the delivery takes good ones', async () => {
    const a = await product('Shipped');
    await point({ productIds: [a], operationTypeIds: [OUT], controlPer: 'QUANTITY', failureLocationIds: [reject] });
    await stock(a, 12, W.stockLocationId);
    const so = await sale(a, 10, W.id);
    const [op] = await until(async () => { const d = await docs(so, { status: 'READY' }); return d.length && d; }, 'a ready delivery');
    const [check] = (await quality(op.id)).checks;
    const failed = ok(await result(check.id, { result: 'FAILED', quantityFailed: 2, failureLocationId: reject }), 'fail 2');
    assert.ok(failed.rejectOperationNumber && !failed.canCorrect);
    assert.equal(await onHand(a, reject), 2);
    const now = await operation(op.id);
    assert.equal(now.status, 'READY');
    assert.equal(now.lines.reduce((s, l) => s + Number(l.plannedQuantity), 0), 10, 'the customer still gets 10');
    const todo = (await quality(op.id)).checks.filter((c) => c.status === 'TODO');
    assert.deepEqual(todo.map((c) => c.quantity), ['2'], 'the goods that came instead are checked too');
    refused(await validate(op.id), 409, /quality check/, 'not before');
    ok(await result(todo[0].id, { result: 'PASSED' }), 'pass');
    ok(await validate(op.id), 'validate');
    assert.deepEqual([await onHand(a, W.stockLocationId), await onHand(a, reject)], [0, 2]);
  });

  await t.test('pick and ship: what fails at the last step is picked again', async () => {
    const a = await product('Routed');
    const bin = await location(steps, 'REJ2');
    await point({ productIds: [a], operationTypeIds: [await typeOf(steps, 'DELIVERY')], failureLocationIds: [bin] });
    await stock(a, 8, steps.stockLocationId);
    const so = await sale(a, 4, steps.id);
    const [pick, ship] = await until(async () => { const d = await docs(so); return d.length === 2 && d[0].status === 'READY' && d; }, 'two steps');
    ok(await validate(pick.id), 'pick');
    const [check] = (await quality(ship.id)).checks;
    ok(await result(check.id, { result: 'FAILED', failureLocationId: bin }), 'everything fails');
    assert.equal(await onHand(a, bin), 4);
    const open = await docs(so, { status: { in: ['DRAFT', 'READY'] } });
    assert.deepEqual(open.map((o) => [o.type, o.status, Number(o.lines[0].plannedQuantity)]), [['INTERNAL_TRANSFER', 'READY', 4], ['DELIVERY', 'DRAFT', 4]]);
    ok(await validate(open[0].id), 'pick again');
    const [next] = (await quality(open[1].id)).checks;
    ok(await result(next.id, { result: 'PASSED' }), 'pass');
    ok(await validate(open[1].id), 'ship');
    assert.equal(ok(await call('GET', `/sales/orders/${so}`), 'sale').lines[0].deliveredQuantity * 1, 4);
  });

  await t.test('two-step receipt: failed goods do not go on to the next step', async () => {
    const a = await product('Stepped');
    const bin = await location(steps, 'REJ3');
    await point({ productIds: [a], operationTypeIds: [await typeOf(steps, 'RECEIPT')], controlPer: 'QUANTITY', failureLocationIds: [bin] });
    const po = ok(await call('POST', '/purchase/orders', { vendorId: vendor, warehouseId: steps.id, lines: [{ productId: a, quantity: 9, uomId: pcs.id, unitPrice: 400, description: 'x' }] }), 'purchase');
    ok(await call('POST', `/purchase/orders/${po.id}/confirm`, { version: po.version }), 'confirm purchase');
    const [first, second] = await until(async () => { const d = await prisma.stockOperation.findMany({ where: { purchaseOrderId: po.id }, orderBy: { createdAt: 'asc' } }); return d.length === 2 && d; }, 'two steps');
    const [check] = (await quality(first.id)).checks;
    ok(await result(check.id, { result: 'FAILED', quantityFailed: 2, failureLocationId: bin }), 'fail 2');
    ok(await validate(first.id), 'receive');
    const store = await operation(second.id);
    assert.deepEqual([store.status, store.lines.map((l) => Number(l.plannedQuantity))], ['READY', [7]]);
    assert.equal(await onHand(a, bin), 2);
    ok(await validate(second.id), 'store');
    assert.equal(await onHand(a, steps.stockLocationId), 7);
  });

  await t.test('a manufacturing order waits for its checks, and failed goods go elsewhere', async () => {
    const [made, part] = [await product('Made'), await product('Part')];
    await stock(part, 20, W.stockLocationId);
    await point({ productIds: [made], operationTypeIds: [], forProduction: true, failureLocationIds: [reject] });
    const bom = ok(await call('POST', '/manufacturing/boms', { productId: made, code: `B${TAG}`, quantity: 1, uomId: pcs.id, lines: [{ componentId: part, quantity: 1, uomId: pcs.id }] }), 'bom');
    const order = async () => {
      const mo = ok(await call('POST', '/manufacturing/productions', { productId: made, bomId: bom.id, quantity: 3, componentLocationId: W.stockLocationId, finishedLocationId: W.stockLocationId }), 'order');
      return ok(await call('POST', `/manufacturing/productions/${mo.id}/confirm`, { version: mo.version }), 'confirm');
    };
    const of = async (id) => ok(await call('GET', `/inventory/quality/document?productionId=${id}`), 'quality of an order');
    const mo = await order();
    const finish = async (m, body = {}) => call('POST', `/manufacturing/productions/${m.id}/done`, { version: ok(await call('GET', `/manufacturing/productions/${m.id}`), 'order').version, ...body });
    refused(await finish(mo), 409, /quality check/, 'finish before the check');
    const { checks, isOpen } = await of(mo.id);
    assert.ok(isOpen);
    assert.deepEqual([checks[0].quantity, checks[0].productionNumber], ['3', mo.number]);
    ok(await result(checks[0].id, { result: 'FAILED', failureLocationId: reject }), 'fail');
    ok(await finish(mo), 'finish');
    assert.deepEqual([await onHand(made, W.stockLocationId), await onHand(made, reject)], [0, 3]);
    const cancelled = await order();
    ok(await call('POST', `/manufacturing/productions/${cancelled.id}/cancel`, { version: cancelled.version, reason: 'test' }), 'cancel');
    assert.equal((await of(cancelled.id)).checks.length, 0);
  });

  await t.test('alerts: filled in from the check, followed through the stages', async () => {
    const a = await product('Alerted');
    await point({ title: 'Look', productIds: [a] });
    const op = await receipt([[a, 1]]);
    const [check] = (await quality(op.id)).checks;
    ok(await result(check.id, { result: 'FAILED' }), 'fail without a location');
    const alert = ok(await call('POST', '/inventory/quality/alerts', { checkId: check.id }), 'alert');
    assert.deepEqual([alert.title, alert.productId, alert.vendorId, alert.operationId, alert.stageName, alert.priority], ['Look failed', a, vendor, op.id, 'New', 0]);
    assert.equal((await quality(op.id)).alerts.length, 1);
    const solved = ok(await call('PUT', `/inventory/quality/alerts/${alert.id}`, { stageId: setup.stages[3].id, priority: 3, rootCauseId: setup.reasons[0].id, correctiveAction: 'Sent back' }), 'solve');
    assert.ok(solved.isClosed && solved.closedAt && solved.title === 'Look failed');
    const feed = ok(await call('GET', `/chatter/feed?documentType=QUALITY_ALERT&documentId=${alert.id}`), 'history');
    assert.match(JSON.stringify(feed), /Very high/);
    assert.equal(ok(await call('PUT', `/inventory/quality/alerts/${alert.id}`, { stageId: setup.stages[1].id }), 'reopen').closedAt, null);
    refused(await call('POST', '/inventory/quality/alerts', {}), 400, /few words/, 'an alert about nothing');
    const counts = ok(await call('GET', `/inventory/quality/counts?productId=${a}`), 'counts');
    assert.deepEqual([counts.points >= 1, counts.failed, counts.alerts], [true, 1, 1]);
    const day = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    for (const [checksBy, alertsBy] of [['product', 'reason'], ['point', 'stage'], ['vendor', 'product'], ['person', 'vendor'], ['team', 'team'], ['month', 'month']]) {
      const r = ok(await call('GET', `/inventory/quality/analysis?from=${day}&to=${day}&checksBy=${checksBy}&alertsBy=${alertsBy}`), `analysis ${checksBy}`);
      assert.ok(r.checks.failed >= 1 && r.alerts.opened >= 1 && r.checks.rows.every((x) => x.label));
    }
  });

  await t.test('the lists of quality: renamed, reordered, refused when in use', async () => {
    const stages = ok(await call('GET', '/inventory/quality/setup'), 'setup').stages;
    refused(await call('PUT', '/inventory/quality/setup/stages', { items: stages.filter((s) => s.name !== 'Confirmed') }), 400, /alerts in the stage/, 'delete a used stage');
    refused(await call('PUT', '/inventory/quality/setup/stages', { items: stages.map((s) => ({ ...s, isDone: true })) }), 400, /open stage/, 'no open stage');
    const swapped = stages.map((s) => ({ ...s, name: { New: 'Confirmed', Confirmed: 'New' }[s.name] ?? s.name }));
    assert.deepEqual(ok(await call('PUT', '/inventory/quality/setup/stages', { items: swapped }), 'swap names').stages.map((s) => s.name), ['Confirmed', 'New', 'Action Proposed', 'Solved']);
    ok(await call('PUT', '/inventory/quality/setup/stages', { items: stages }), 'back');
    const tags = ok(await call('PUT', '/inventory/quality/setup/tags', { items: [{ name: 'Scratch' }, { name: 'Dent' }] }), 'tags').tags;
    assert.deepEqual(tags.map((x) => x.name), ['Dent', 'Scratch']);
    refused(await call('PUT', '/inventory/quality/setup/teams', { items: [] }), 400, /at least one team/, 'no team');
    refused(await call('PUT', '/inventory/quality/setup/teams', { items: [{ name: 'Other' }] }), 400, /cannot be deleted/, 'delete a used team');
  });

  await t.test('permissions: staff without rights cannot change quality, another company sees nothing', async () => {
    const staff = ok(await api('POST', '/auth/login', { body: { email: 'staff@nusa.erp', password: 'Staff123!' } }), 'staff').token;
    const as = (method, path, body) => api(method, path, { token: staff, body });
    assert.equal((await as('PUT', '/inventory/quality/setup/tags', { items: [] })).status, 403);
    assert.equal((await as('POST', '/inventory/quality/points', { title: 'x' })).status, 403);
    const foreign = await prisma.company.findFirst({ where: { id: { not: hq.id } } });
    if (foreign) {
      const row = await prisma.qualityTeam.create({ data: { tenantId: foreign.tenantId, companyId: foreign.id, name: `Foreign ${TAG}` } });
      refused(await call('POST', '/inventory/quality/points', { title: 'x', teamId: row.id, operationTypeIds: [IN], controlPer: 'PRODUCT', frequency: 'ALL', testType: 'PASS_FAIL' }), 400, /team was not found/, 'team of another company');
    }
  });
});
