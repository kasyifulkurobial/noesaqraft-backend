// Barcode scanning (Odoo stock_barcode): every scan is saved on the document at once, and the document obeys the same rules as on its own page.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/inventory-scan.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/nusa_erp\w*_test/.test(process.env.DATABASE_URL || '')) throw new Error('inventory-scan.e2e.mjs refuses to run: DATABASE_URL must point to an isolated test database.');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();
const DIGITS = String(Date.now()).slice(-8);

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const refused = (r, pattern, msg, status) => {
  assert.ok(r.status >= 400 && r.status < 500 && (!status || r.status === status), `${msg}: HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
  assert.match(JSON.stringify(r.data), pattern, msg);
};
const sum = (lines, field) => lines.reduce((n, l) => n + Number(l[field] ?? 0), 0);

test('Barcode scanning', async (t) => {
  t.after(() => prisma.$disconnect());
  const login = async (email, password) => ok(await api('POST', '/auth/login', { body: { email, password } }), 'login').token;
  const token = await login('admin@nusa.erp', 'Admin123!');
  const call = (method, path, body) => api(method, path, { token, body });
  const hq = await prisma.company.findFirstOrThrow({ where: { code: 'HQ' } });
  for (const moduleId of ['inventory', 'purchase', 'sales', 'manufacturing']) {
    await prisma.moduleInstallation.upsert({ where: { tenantId_moduleId: { tenantId: hq.tenantId, moduleId } }, update: { status: 'INSTALLED' }, create: { tenantId: hq.tenantId, moduleId, installedVersion: '1.0.0', status: 'INSTALLED' } });
  }
  const unit = (symbol) => prisma.uom.findFirstOrThrow({ where: { tenantId: hq.tenantId, symbol } });
  const [pcs, dozen] = [await unit('pcs'), await unit('dozen')];
  const partner = ok(await call('POST', '/contacts', { type: 'COMPANY', name: `Partner ${TAG}`, isVendor: true, isCustomer: true }), 'partner').id;
  let n = 0;
  const product = async (name, extra = {}) => {
    const barcode = `8${DIGITS}${String(++n).padStart(4, '0')}`;
    const p = ok(await call('POST', '/products', { name: `${name} ${TAG}`, internalReference: `${name.toUpperCase()}-${TAG}`, barcode, productType: 'GOODS', baseUomId: pcs.id, salePrice: 1000, purchasePrice: 100, canBeSold: true, canBePurchased: true, ...extra }), name);
    return { id: p.id, name: p.name, barcode, sku: `${name.toUpperCase()}-${TAG}` };
  };
  const [cup, plate, milk, phone] = [await product('Cup'), await product('Plate'), await product('Milk', { trackingMethod: 'LOT' }), await product('Phone', { trackingMethod: 'SERIAL' })];
  const cupBox = `7${DIGITS}0001`;
  ok(await call('POST', `/products/${cup.id}/packagings`, { name: 'Box of 6', quantity: 6, barcode: cupBox }), 'packaging');

  const wh = ok(await call('POST', '/inventory/warehouses', { code: `S${TAG}`.slice(0, 6), name: `Scan ${TAG}` }), 'warehouse').id;
  const { stockLocationId: stock } = await prisma.warehouse.findUniqueOrThrow({ where: { id: wh } });
  const stockCode = (await prisma.stockLocation.findUniqueOrThrow({ where: { id: stock } })).code;
  const loc = async (name) => ok(await call('POST', '/inventory/locations', { warehouseId: wh, parentId: stock, code: `${name}${TAG}`, name, type: 'INTERNAL', ...(name === 'SA' ? { barcode: `LOC-${TAG}-A` } : {}) }), name);
  const [shelfA, shelfB] = [await loc('SA'), await loc('SB')];
  const A = `LOC-${TAG}-A`;
  const B = shelfB.code;
  ok(await call('GET', '/inventory/scan/home'), 'a new warehouse gets its operation types');
  const typeOf = (type) => prisma.operationTypeConfig.findFirstOrThrow({ where: { companyId: hq.id, warehouseId: wh, type } });
  const [receiptType, deliveryType, internalType] = [await typeOf('RECEIPT'), await typeOf('DELIVERY'), await typeOf('INTERNAL_TRANSFER')];

  const get = async (id) => ok(await call('GET', `/inventory/operations/${id}`), 'operation');
  const find = (code) => call('GET', `/inventory/scan?code=${encodeURIComponent(code)}`);
  const start = async (body) => ok(await call('POST', '/inventory/scan/start', body), 'start');
  const scan = (op, code, extra = {}) => call('POST', `/inventory/operations/${op.id}/scan`, { code, ...extra });
  const scans = async (op, codes, extra) => { let r; for (const c of codes) r = ok(await scan(op, c, extra), `scan ${c}`); return r; };
  /** A tracked product and then its number, the way the page sends it */
  const scanLot = async (op, p, number, extra = {}) => {
    const first = ok(await scan(op, p.barcode, extra), p.name);
    assert.equal(first.outcome, 'need-lot');
    return scan(op, number, { ...extra, awaiting: { productId: first.awaiting.productId, quantity: Number(first.awaiting.quantity) } });
  };
  const setLine = (op, line, body) => call('PUT', `/inventory/operations/${op.id}/scanned-lines/${line.id}`, body);
  const validate = async (id, extra = {}) => {
    const op = await get(id);
    const lines = op.type === 'ADJUSTMENT' ? undefined : op.lines.map((l) => ({ lineId: l.id, doneQuantity: Number(l.doneQuantity), ...(l.lotNumberSnapshot ? { lotNumber: l.lotNumberSnapshot } : {}) }));
    return call('POST', `/inventory/operations/${id}/validate`, { version: op.version, lines, ...extra });
  };
  const done = async (id, extra) => ok(await validate(id, extra), 'validate');
  const create = async (type, lines, extra = {}) => ok(await call('POST', '/inventory/operations', { type, warehouseId: wh, lines: lines.map(([p, plannedQuantity, more]) => ({ productId: p.id, uomId: pcs.id, plannedQuantity, ...more })), ...extra }), type);
  const ready = async (op) => ok(await call('POST', `/inventory/operations/${op.id}/ready`, { version: op.version }), 'check availability');
  const onHand = async (p, locationId, lotNumber) => {
    const rows = ok(await call('GET', `/inventory/stock?groupBy=detail&productId=${p.id}&warehouseId=${wh}&limit=200`), 'stock').items;
    return sum(rows.filter((r) => (!locationId || r.locationId === locationId) && (!lotNumber || r.lotNumber === lotNumber)), 'onHand');
  };
  const reserved = async (op) => (await prisma.stockReservation.findMany({ where: { operationLine: { operationId: op.id } }, include: { lot: true } })).map((r) => [r.locationId, r.lot?.lotNumber ?? null, Number(r.baseQuantity)]);
  const purchase = async (lines) => {
    const po = ok(await call('POST', '/purchase/orders', { vendorId: partner, warehouseId: wh, lines: lines.map(([p, quantity, uomId = pcs.id]) => ({ productId: p.id, description: p.name, quantity, uomId, unitPrice: 100 })) }), 'purchase order');
    ok(await call('POST', `/purchase/orders/${po.id}/confirm`, { version: po.version }), 'confirm purchase');
    return { po: po.id, op: await get((await prisma.stockOperation.findFirstOrThrow({ where: { purchaseOrderId: po.id, type: 'RECEIPT' } })).id) };
  };

  await t.test('the start page knows what a code is, whatever the case', async () => {
    const kinds = { [cup.barcode]: 'product', [cupBox]: 'product', [cup.sku.toLowerCase()]: 'product', [A.toLowerCase()]: 'location', [B]: 'location', [deliveryType.sequencePrefix]: 'operation-type' };
    for (const [code, kind] of Object.entries(kinds)) assert.equal(ok(await find(code), code).kind, kind, code);
    assert.equal(ok(await find(cupBox), 'box').subtitle, 'Pack of 6 pcs');
    refused(await find(`NOPE-${TAG}`), /Nothing has the barcode/, 'unknown', 404);
    refused(await find('  '), /Scan or type|Nothing has/, 'nothing');
  });

  let receipt;
  await t.test('a receipt of an operation type: an empty draft is used again, products and boxes add up', async () => {
    receipt = await start({ operationTypeId: receiptType.id });
    assert.equal(receipt.type, 'RECEIPT');
    assert.equal((await start({ operationTypeId: receiptType.id })).id, receipt.id, 'no second empty draft');
    const r = await scans(receipt, [cup.barcode, cup.barcode, cupBox, cup.sku]);
    assert.equal(r.outcome, 'done');
    assert.match(r.message, /9 of 9 pcs/);
    assert.deepEqual(r.operation.lines.map((l) => [l.productId, Number(l.plannedQuantity), Number(l.doneQuantity)]), [[cup.id, 9, 9]]);
    assert.ok(r.operation.version > receipt.version, 'another page with this document sees that it changed');
    assert.notEqual((await start({ operationTypeId: receiptType.id })).id, receipt.id, 'a started one is not handed out');
  });

  await t.test('a lot or serial number is asked for, a serial counts once, an expiry can be typed', async () => {
    const first = ok(await scan(receipt, milk.barcode), 'milk');
    assert.deepEqual([first.outcome, first.lineIds.length, first.awaiting.trackingMethod], ['need-lot', 0, 'LOT']);
    ok(await scanLot(receipt, milk, `M1-${TAG}`), 'lot');
    const again = ok(await scanLot(receipt, milk, `M1-${TAG}`), 'same lot');
    assert.deepEqual(again.operation.lines.filter((l) => l.productId === milk.id).map((l) => [l.lotNumberSnapshot, Number(l.doneQuantity)]), [[`M1-${TAG}`, 2]]);
    ok(await scanLot(receipt, phone, `P1-${TAG}`), 'serial');
    refused(await scanLot(receipt, phone, `P1-${TAG}`), /already scanned/, 'the same serial');
    const two = ok(await scanLot(receipt, phone, `P2-${TAG}`), 'second serial');
    assert.equal(two.operation.lines.filter((l) => l.productId === phone.id).length, 2, 'a line per serial');
    refused(await setLine(receipt, two.operation.lines.find((l) => l.productId === phone.id), { quantity: 2 }), /one piece/, 'two pieces of one serial');

    const milkLine = two.operation.lines.find((l) => l.productId === milk.id);
    ok(await setLine(receipt, milkLine, { quantity: 20, expirationDate: '2031-05-01' }), 'type a quantity');
    // (the product scan that waits for a number, and then another product instead)
    const other = ok(await scan(receipt, plate.barcode, { awaiting: { productId: milk.id, quantity: 1 } }), 'went on');
    assert.equal(other.outcome, 'done');
  });

  await t.test('the destination that is scanned after the products is for those products', async () => {
    const r = ok(await scan(receipt, plate.barcode), 'plate');
    refused(await scan(receipt, A), /Scan the products first/, 'a place without products');
    const put = ok(await scan(receipt, A, { recentLineIds: r.lineIds }), 'put away');
    assert.equal(put.outcome, 'destination');
    assert.equal(put.operation.lines.find((l) => l.productId === plate.id).destinationLocationCode, shelfA.code);
    ok(await scan(receipt, plate.barcode), 'one more plate');
    await done(receipt.id);
    assert.deepEqual([await onHand(plate, shelfA.id), await onHand(plate, stock)], [2, 1]);
    assert.deepEqual([await onHand(cup), await onHand(milk, null, `M1-${TAG}`), await onHand(phone)], [9, 20, 2]);
    const lot = await prisma.lotSerial.findFirstOrThrow({ where: { productId: milk.id } });
    assert.equal(lot.expirationDate.toISOString().slice(0, 10), '2031-05-01');
    refused(await scan(receipt, cup.barcode), /already done/, 'a finished document', 409);
  });

  await t.test('what an order asks for is the limit, and serials split its line', async () => {
    const { op } = await purchase([[cup, 2], [phone, 2]]);
    await scans(op, [cup.barcode, cup.barcode]);
    refused(await scan(op, cup.barcode), /already scanned/, 'a third cup');
    refused(await scan(op, cupBox), /already scanned/, 'a box');
    refused(await scan(op, plate.barcode), /not on this document/, 'another product');
    refused(await scanLot(op, phone, `P1-${TAG}`), /already in stock/, 'a serial we have');
    ok(await scanLot(op, phone, `P3-${TAG}`), 'P3');
    let now = ok(await scanLot(op, phone, `P4-${TAG}`), 'P4').operation;
    assert.deepEqual(now.lines.filter((l) => l.productId === phone.id).map((l) => [l.lotNumberSnapshot, Number(l.plannedQuantity)]).sort(), [[`P3-${TAG}`, 1], [`P4-${TAG}`, 1]]);
    // One taken back: the order line asks for it again, and the backorder holds it
    now = ok(await setLine(op, now.lines.find((l) => l.lotNumberSnapshot === `P4-${TAG}`), { quantity: 0 }), 'take back');
    refused(await call('DELETE', `/inventory/operations/${op.id}/scanned-lines/${now.lines[0].id}`), /comes from an order/, 'remove an order line');
    const res = await done(op.id, { createBackorder: true });
    assert.deepEqual(res.backorder && (await get(res.backorder.id)).lines.map((l) => [l.productId, Number(l.plannedQuantity)]), [[phone.id, 1]]);
  });

  await t.test('an order in dozens is scanned per piece', async () => {
    const { po, op } = await purchase([[plate, 2, dozen.id]]);
    const r = await scans(op, [plate.barcode, plate.barcode, plate.barcode]);
    assert.match(r.message, /3 of 24 pcs/);
    const res = await done(op.id, { createBackorder: true });
    assert.equal(sum((await get(res.backorder.id)).lines, 'plannedQuantity'), 21, 'pieces left');
    const line = ok(await call('GET', `/purchase/orders/${po}`), 'purchase order').lines[0];
    assert.equal(Number(line.receivedQuantity), 0.25);
  });

  await t.test('a delivery: what is scanned is what leaves, from the place it is taken', async () => {
    // 1 plate in the stock location, 3 received without a place there too, 2 on shelf A
    const op = await ready(await create('DELIVERY', [[plate, 3]], { partnerId: partner }));
    const take = ok(await scan(op, A), 'from A');
    assert.deepEqual([take.outcome, take.location.id], ['source', shelfA.id]);
    await scans(op, [plate.barcode, plate.barcode], { sourceLocationId: shelfA.id });
    refused(await scan(op, plate.barcode, { sourceLocationId: shelfA.id }), /No .*free at/, 'shelf A is empty');
    const held = await reserved(op);
    assert.equal(held.reduce((s, r) => s + r[2], 0), 3, 'still three reserved');
    assert.ok(held.some(([at, , q]) => at === shelfA.id && q === 2), `the reservation follows the scan: ${JSON.stringify(held)}`);
    await done(op.id, { createBackorder: false });
    assert.deepEqual([await onHand(plate, shelfA.id), await onHand(plate, stock)], [0, 4]);
  });

  await t.test('another lot than the reserved one is taken, and the reserved one is free again', async () => {
    const more = await start({ operationTypeId: receiptType.id });
    for (let i = 0; i < 2; i++) ok(await scanLot(more, milk, `M2-${TAG}`), 'M2');
    await done(more.id);
    const op = await ready(await create('DELIVERY', [[milk, 2]], { partnerId: partner }));
    const planned = (await reserved(op))[0][1];
    const other = planned === `M1-${TAG}` ? `M2-${TAG}` : `M1-${TAG}`;
    ok(await scanLot(op, milk, other), 'the other lot');
    const r = ok(await scan(op, other), 'the lot barcode alone');
    assert.deepEqual(r.operation.lines.map((l) => [l.lotNumberSnapshot, Number(l.doneQuantity)]), [[other, 2]]);
    assert.deepEqual((await reserved(op)).map((x) => x.slice(1)), [[other, 2]]);
    refused(await scanLot(op, milk, `NEW-${TAG}`), /has no lot/, 'a lot that does not exist');
    await done(op.id);
  });

  await t.test('nobody takes what another transfer has reserved', async () => {
    const all = await onHand(cup);
    const first = await ready(await create('DELIVERY', [[cup, all - 1]], { partnerId: partner }));
    const mine = await start({ operationTypeId: deliveryType.id });
    ok(await scan(mine, cup.barcode), 'the last free cup');
    refused(await scan(mine, cup.barcode), /free at/, 'a reserved cup');
    const line = (await get(mine.id)).lines[0];
    refused(await setLine(mine, line, { quantity: 3 }), /free at/, 'typed instead of scanned');
    for (const op of [first, await get(mine.id)]) ok(await call('POST', `/inventory/operations/${op.id}/cancel`, { version: op.version, reason: 'test' }), 'cancel');
  });

  await t.test('two people scan the same document at the same moment: nothing is lost', async () => {
    const op = await start({ operationTypeId: receiptType.id });
    const results = await Promise.all(Array.from({ length: 8 }, () => scan(op, cup.barcode)));
    assert.ok(results.every((r) => r.status === 200), JSON.stringify(results.map((r) => r.status)));
    assert.deepEqual((await get(op.id)).lines.map((l) => Number(l.doneQuantity)), [8]);
    ok(await call('DELETE', `/inventory/operations/${op.id}/scanned-lines/${(await get(op.id)).lines[0].id}`), 'remove');
    assert.equal((await get(op.id)).lines.length, 0);
  });

  let pkg;
  await t.test('goods move between shelves, into a package, and the package leaves with one scan', async () => {
    const op = await start({ sourceLocationId: stock });
    assert.equal(op.sourceLocationId, stock);
    const r = await scans(op, [cup.barcode, cup.barcode, plate.barcode]);
    const lines = r.operation.lines.map((l) => l.id);
    refused(await validate(op.id), /already at|would stay|same/i, 'without a destination nothing moves');
    const now = await get(op.id);
    const packed = ok(await call('POST', `/inventory/operations/${op.id}/pack`, { version: now.version, lines: now.lines.map((l) => ({ lineId: l.id, quantity: Number(l.doneQuantity) })) }), 'put in pack');
    pkg = packed.lines[0].resultPackageNumber;
    assert.ok(pkg);
    ok(await scan(op, B, { recentLineIds: lines }), 'to shelf B');
    await done(op.id);
    assert.deepEqual([await onHand(cup, shelfB.id), await onHand(plate, shelfB.id)], [2, 1]);

    const match = ok(await find(pkg), 'package');
    assert.deepEqual([match.kind, match.stock.length], ['package', 2]);
    const out = await start({ operationTypeId: deliveryType.id });
    const taken = ok(await scan(out, pkg), 'whole package');
    assert.deepEqual(taken.operation.lines.map((l) => Number(l.doneQuantity)).sort(), [1, 2]);
    refused(await scan(out, pkg), /already scanned/, 'twice', 409);
    await done(out.id);
    assert.equal(await onHand(cup, shelfB.id), 0);
  });

  await t.test('a kit is scanned on its own barcode and its parts are taken', async () => {
    const set = await product('Set');
    ok(await call('POST', '/manufacturing/boms', { code: `SET-${TAG}`, type: 'PHANTOM', productId: set.id, quantity: 1, uomId: pcs.id, lines: [{ componentId: cup.id, quantity: 2, uomId: pcs.id }, { componentId: plate.id, quantity: 1, uomId: pcs.id }] }), 'bom');
    const op = await start({ operationTypeId: deliveryType.id });
    const r = ok(await scan(op, set.barcode), 'kit');
    assert.deepEqual(Object.fromEntries(r.operation.lines.map((l) => [l.productId, Number(l.doneQuantity)])), { [cup.id]: 2, [plate.id]: 1 });
    const now = await get(op.id);
    ok(await call('POST', `/inventory/operations/${op.id}/cancel`, { version: now.version, reason: 'test' }), 'cancel');
  });

  await t.test('once something is picked, what was not picked stays behind', async () => {
    const before = await onHand(cup);
    const op = await ready(await create('DELIVERY', [[cup, 3], [plate, 1]], { partnerId: partner }));
    await scans(op, [cup.barcode]);
    const now = await get(op.id);
    const res = ok(await call('POST', `/inventory/operations/${op.id}/validate`, { version: now.version, createBackorder: true }), 'validate without quantities');
    assert.equal(await onHand(cup), before - 1);
    const rest = await get(res.backorder.id);
    assert.deepEqual(Object.fromEntries(rest.lines.map((l) => [l.productId, Number(l.plannedQuantity)])), { [cup.id]: 2, [plate.id]: 1 });
    ok(await call('POST', `/inventory/operations/${rest.id}/cancel`, { version: rest.version, reason: 'test' }), 'cancel');
  });

  await t.test('a quantity typed on a split line takes the rest of the plan with it', async () => {
    const op = await create('RECEIPT', [[milk, 12]], { partnerId: partner });
    const { operation } = ok(await scanLot(op, milk, `TYPED-${TAG}`), 'one carton');
    const line = operation.lines.find((l) => l.lotNumberSnapshot);
    assert.deepEqual(operation.lines.map((l) => Number(l.plannedQuantity)).sort((a, b) => a - b), [1, 11]);
    const nine = ok(await setLine(op, line, { quantity: 9 }), 'nine');
    assert.deepEqual(nine.lines.map((l) => [Number(l.doneQuantity), Number(l.plannedQuantity)]).sort((a, b) => a[0] - b[0]), [[0, 3], [9, 9]]);
    const all = ok(await setLine(op, line, { quantity: 14 }), 'two more than planned');
    assert.deepEqual(all.lines.map((l) => [Number(l.doneQuantity), Number(l.plannedQuantity)]), [[14, 14]]);
    ok(await call('POST', `/inventory/operations/${op.id}/cancel`, { version: all.version, reason: 'test' }), 'cancel');
    // Reserved goods: the reservation follows, and an order is never exceeded
    const out = await ready(await create('DELIVERY', [[cup, 2]], { partnerId: partner }));
    const first = ok(await scan(out, cup.barcode, { sourceLocationId: stock }), 'one cup').operation;
    const both = ok(await setLine(out, first.lines.find((l) => Number(l.doneQuantity) > 0), { quantity: 2 }), 'both');
    assert.deepEqual([both.lines.reduce((sum, l) => sum + Number(l.doneQuantity), 0), both.lines.reduce((sum, l) => sum + Number(l.reservedQuantity), 0)], [2, 2]);
    ok(await call('POST', `/inventory/operations/${out.id}/cancel`, { version: both.version, reason: 'test' }), 'cancel');
  });

  await t.test('editing the details of a transfer keeps what was scanned and the shelf it came from', async () => {
    ok(await call('POST', '/inventory/stock/relocate', { rows: [{ productId: cup.id, locationId: stock, quantity: 1 }], destinationLocationId: shelfB.id }), 'a cup on the shelf');
    const op = await create('DELIVERY', [[cup, 1]], { partnerId: partner });
    const scanned = (await scans(op, [cup.barcode], { sourceLocationId: shelfB.id })).operation;
    assert.equal(scanned.lines[0].sourceLocationId, shelfB.id);
    const saved = ok(await call('PUT', `/inventory/operations/${op.id}`, { version: scanned.version, sourceLocationId: scanned.sourceLocationId, notes: 'Call first' }), 'edit');
    assert.deepEqual([saved.notes, Number(saved.lines[0].doneQuantity), saved.lines[0].sourceLocationId], ['Call first', 1, shelfB.id]);
    ok(await call('POST', `/inventory/operations/${op.id}/cancel`, { version: saved.version, reason: 'test' }), 'cancel');
  });

  await t.test('a transfer made before the operation types existed is on the list of the first type', async () => {
    const readyOf = async () => ok(await call('GET', '/inventory/scan/home'), 'home').operationTypes.find((o) => o.id === receiptType.id).ready;
    const before = await readyOf();
    const op = await create('RECEIPT', [[cup, 1]], { partnerId: partner });
    await prisma.stockOperation.update({ where: { id: op.id }, data: { operationTypeId: null } });
    assert.equal(await readyOf(), before + 1);
    const list = ok(await call('GET', `/inventory/operations?operationTypeId=${receiptType.id}&status=DRAFT&limit=100`), 'list').items;
    assert.ok(list.some((o) => o.id === op.id));
    assert.ok(!ok(await call('GET', `/inventory/operations?operationTypeId=${deliveryType.id}&status=DRAFT&limit=100`), 'list').items.some((o) => o.id === op.id));
    ok(await call('POST', `/inventory/operations/${op.id}/cancel`, { version: op.version, reason: 'test' }), 'cancel');
  });

  await t.test('a count: scanned pieces add up, and what nobody saw is settled on purpose', async () => {
    const [cups, plates] = [await onHand(cup, stock), await onHand(plate, stock)];
    assert.ok(cups > 2 && plates > 0);
    const count = await start({ countLocationId: stock });
    assert.equal((await start({ countLocationId: stock })).id, count.id, 'the same open count');
    await scans(count, [cup.barcode, cup.barcode]);
    assert.equal(ok(await scan(count, stockCode), 'its own place').outcome, 'source');
    assert.equal(ok(await scan(count, B), 'another place').outcome, 'count-elsewhere');
    ok(await scanLot(count, phone, `P1-${TAG}`), 'serial');
    refused(await scanLot(count, phone, `P1-${TAG}`), /already counted/, 'a serial twice', 409);
    await done(count.id);
    assert.deepEqual([await onHand(cup, stock), await onHand(plate, stock)], [2, plates], 'plates were not on the count');
    assert.equal((await find(`P1-${TAG}`)).data.kind, 'lot');
  });

  await t.test('uncounted lines block the count until they are 0 or taken off', async () => {
    const rows = [cup, plate].map((p) => ({ productId: p.id, locationId: stock }));
    const ask = async () => get(ok(await call('POST', '/inventory/stock/request-count', { rows, date: new Date().toISOString().slice(0, 10) }), 'request').operations[0].id);
    let count = await ask();
    assert.ok(count.lines.every((l) => l.countedQuantity === null && l.expectedQuantity !== null));
    await scans(count, [cup.barcode]);
    const now = await get(count.id);
    refused(await call('POST', `/inventory/operations/${count.id}/validate`, { version: now.version }), /count/i, 'a line without a count');
    refused(await call('PUT', `/inventory/operations/${count.id}/uncounted`, { mode: 'maybe' }), /mode/, 'unknown mode');
    count = ok(await call('PUT', `/inventory/operations/${count.id}/uncounted`, { mode: 'skip' }), 'skip');
    assert.deepEqual(count.lines.map((l) => l.productId), [cup.id]);
    await done(count.id);
    const plates = await onHand(plate, stock);
    count = await ask();
    await scans(count, [cup.barcode]);
    ok(await call('PUT', `/inventory/operations/${count.id}/uncounted`, { mode: 'zero' }), 'zero');
    await done(count.id);
    assert.deepEqual([plates > 0, await onHand(plate, stock), await onHand(cup, stock)], [true, 0, 1]);
  });

  await t.test('the start page lists counts that are due and transfers that were begun', async () => {
    const op = await start({ operationTypeId: receiptType.id });
    await scans(op, [cup.barcode]);
    const home = ok(await call('GET', '/inventory/scan/home'), 'home');
    assert.ok(home.started.some((o) => o.id === op.id));
    assert.ok(home.operationTypes.some((x) => x.id === internalType.id));
    assert.equal(ok(await find(op.documentNumber), 'its number').kind, 'operation');
  });

  await t.test('without the right to make transfers nobody scans into one, and other companies do not exist', async () => {
    const op = await start({ operationTypeId: receiptType.id });
    const perms = await prisma.permission.findMany({ where: { code: { in: ['inventory.read', 'inventory.deliveries.create'] } } });
    const role = await prisma.role.create({ data: { tenantId: hq.tenantId, code: `shipper-${TAG}`.toLowerCase(), name: `Shipper ${TAG}`, permissions: { create: perms.map((p) => ({ permissionId: p.id })) } } });
    const email = `shipper.${TAG.toLowerCase()}@scan.test`;
    ok(await call('POST', '/users', { email, fullName: 'Shipper', password: 'Shipper123!', companyIds: [hq.id], roleCodes: [role.code] }), 'user');
    const shipper = await login(email, 'Shipper123!');
    const asShipper = (method, path, body) => api(method, path, { token: shipper, body });
    assert.equal((await asShipper('POST', `/inventory/operations/${op.id}/scan`, { code: cup.barcode })).status, 403, 'a receipt');
    assert.equal((await asShipper('POST', '/inventory/scan/start', { countLocationId: stock })).status, 403, 'a count');
    assert.equal((await asShipper('POST', '/inventory/stock/relocate', { rows: [{ productId: cup.id, locationId: stock }], destinationLocationId: shelfB.id })).status, 403, 'relocate');
    ok(await asShipper('POST', '/inventory/scan/start', { operationTypeId: deliveryType.id }), 'a delivery');
    const ghost = await prisma.stockOperation.findFirst({ where: { companyId: { not: hq.id } }, select: { id: true } });
    if (ghost) assert.equal((await scan(ghost, cup.barcode)).status, 404);
    assert.equal((await scan({ id: '00000000-0000-4000-8000-000000000000' }, cup.barcode)).status, 404);
  });
});
