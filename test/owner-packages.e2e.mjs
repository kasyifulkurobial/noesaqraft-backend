// Owners (consignment) and packages on transfers (Odoo stock.quant owner_id / package_id, stock.package, stock.package.type).
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/owner-packages.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/nusa_erp\w*_test/.test(process.env.DATABASE_URL || '')) throw new Error('owner-packages.e2e.mjs refuses to run: DATABASE_URL must point to an isolated test database.');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const refused = (r, pattern, msg) => { assert.equal(r.status, 400, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); assert.match(JSON.stringify(r.data), pattern, msg); };

test('Code 128', () => {
  const { code128 } = createRequire(import.meta.url)('../dist/common/pdf/code128.js');
  const symbols = code128('PJJ123C').join('').match(/.{1,6}/g);
  assert.equal(symbols[0], '211214', 'starts in set B');
  assert.equal(symbols[8], '311321', 'the check symbol of PJJ123C in set B is 55');
  assert.ok(symbols.slice(0, 9).every((s) => Array.from(s).reduce((a, n) => a + Number(n), 0) === 11), 'every symbol is 11 modules wide');
  assert.equal(new Set(Array.from({ length: 95 }, (_, i) => code128(String.fromCharCode(32 + i)).slice(6, 12).join(''))).size, 95);
  assert.throws(() => code128('é'));
});

test('Owners and packages', async (t) => {
  t.after(() => prisma.$disconnect());
  const token = ok(await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } }), 'login').token;
  const call = (method, path, body) => api(method, path, { token, body });
  const hq = await prisma.company.findFirstOrThrow({ where: { code: 'HQ' } });
  const pcs = await prisma.uom.findFirstOrThrow({ where: { tenantId: hq.tenantId, symbol: 'pcs' } });
  const contact = async (name) => ok(await call('POST', '/contacts', { type: 'COMPANY', name: `${name} ${TAG}`, isVendor: true, isCustomer: true }), name).id;
  const [owner, buyer] = [await contact('Owner'), await contact('Buyer')];
  const product = async (name, extra = {}) => ok(await call('POST', '/products', { name: `${name} ${TAG}`, productType: 'GOODS', baseUomId: pcs.id, salePrice: 1000, purchasePrice: 100, weight: 2, canBeSold: true, canBePurchased: true, ...extra }), name).id;
  const [box, mug, milk] = [await product('Box'), await product('Mug'), await product('Milk', { trackingMethod: 'LOT' })];
  const wh = ok(await call('POST', '/inventory/warehouses', { code: `P${TAG}`.slice(0, 6), name: `Pack ${TAG}` }), 'warehouse').id;
  const { stockLocationId: stock } = await prisma.warehouse.findUniqueOrThrow({ where: { id: wh } });
  const loc = async (code) => ok(await call('POST', '/inventory/locations', { warehouseId: wh, code: `${code}${TAG}`, name: code, type: 'INTERNAL' }), code).id;
  const [shelfA, shelfB] = [await loc('SA'), await loc('SB')];
  const l = (productId, plannedQuantity, extra = {}) => ({ productId, uomId: pcs.id, plannedQuantity, ...extra });
  const create = async (type, lines, extra = {}) => ok(await call('POST', '/inventory/operations', { type, warehouseId: wh, lines, ...extra }), `create ${type}`);
  const validate = (op, extra = {}) => call('POST', `/inventory/operations/${op.id}/validate`, { version: op.version, ...extra });
  const done = async (op, extra) => ok(await validate(op, extra), `validate ${op.type}`).operation;
  const ready = async (op) => ok(await call('POST', `/inventory/operations/${op.id}/ready`, { version: op.version }), 'check availability');
  const pack = (op, lines, extra = {}) => call('POST', `/inventory/operations/${op.id}/pack`, { version: op.version, lines, ...extra });
  const packageOf = async (id) => ok(await call('GET', `/inventory/packages/${id}`), 'package');
  const report = async (groupBy, productId, extra = '') => ok(await call('GET', `/inventory/stock?groupBy=${groupBy}&warehouseId=${wh}&productId=${productId}${extra}`), groupBy).items;
  const receive = async (productId, qty, extra = {}, line = {}) => done(await create('RECEIPT', [l(productId, qty, line)], { destinationLocationId: stock, ...extra }));

  await t.test('goods of an owner are stock without value and are not ours to sell', async () => {
    await receive(box, 10);
    const op = await receive(box, 7, { ownerId: owner });
    assert.equal(op.ownerName, `Owner ${TAG}`);
    assert.equal(op.journalEntryId ?? null, null, 'consigned goods are not booked');
    assert.equal(await prisma.stockValuationLayer.count({ where: { productId: box, operation: { ownerId: owner } } }), 0);
    const own = await report('product', box);
    assert.equal(Number(own[0].onHand), 10, 'our stock');
    const byOwner = await report('owner', box);
    const theirs = byOwner.find((r) => r.ownerId === owner);
    assert.equal(Number(theirs.onHand), 7);
    assert.equal(Number(theirs.value ?? 0), 0);
    // 10 of ours: a delivery of 12 cannot borrow from the owner
    const big = ok(await call('POST', `/inventory/operations/${(await create('DELIVERY', [l(box, 12)], { sourceLocationId: stock, partnerId: buyer })).id}/ready`, { version: 1 }), 'ready');
    assert.equal(big.status, 'DRAFT', 'still waiting for 2');
    ok(await call('POST', `/inventory/operations/${big.id}/cancel`, { version: big.version, reason: 'test' }), 'cancel');
    const out = await done(await create('DELIVERY', [l(box, 3)], { sourceLocationId: stock, partnerId: buyer, ownerId: owner }));
    assert.equal(out.journalEntryId ?? null, null);
    assert.equal(Number((await report('owner', box)).find((r) => r.ownerId === owner).onHand), 4);
    assert.equal(Number((await report('product', box))[0].onHand), 10, 'ours did not move');
    const over = await create('DELIVERY', [l(box, 5)], { sourceLocationId: stock, ownerId: owner });
    refused(await validate(over, { lines: [{ lineId: over.lines[0].id, doneQuantity: 5 }] }), /owner|availab|reserved|Insufficient/i, 'more than the owner has');
    ok(await call('POST', `/inventory/operations/${over.id}/cancel`, { version: over.version, reason: 'test' }), 'cancel');
  });

  let type;
  let pkg;
  await t.test('put in pack on a receipt: a partial line is split and the package is stored', async () => {
    const types = ok(await call('POST', '/inventory/package-types', { name: `Carton ${TAG}`, baseWeight: 0.5, maxWeight: 20, length: 300, width: 200, height: 100 }), 'package type');
    type = types.find((x) => x.name === `Carton ${TAG}`);
    assert.equal((await call('POST', '/inventory/package-types', { name: `Carton ${TAG}` })).status, 409, 'a name is used once');
    let op = await create('RECEIPT', [l(mug, 10)], { destinationLocationId: shelfA });
    refused(await pack(op, [{ lineId: op.lines[0].id, quantity: 11 }]), /Only 10/, 'more than planned');
    op = ok(await pack(op, [{ lineId: op.lines[0].id, quantity: 6 }], { packageTypeId: type.id }), 'pack 6');
    assert.deepEqual(op.lines.map((x) => [Number(x.plannedQuantity), Boolean(x.resultPackageId)]).sort(), [[4, false], [6, true]]);
    pkg = op.lines.find((x) => x.resultPackageId);
    await done(op);
    const p = await packageOf(pkg.resultPackageId);
    assert.equal(Number(p.contents[0].quantity), 6);
    assert.equal(p.locationId, shelfA);
    assert.equal(Number(p.computedWeight), 12.5, 'the carton plus 6 mugs of 2 kg');
    const rows = await report('package', mug);
    assert.equal(Number(rows.find((r) => r.packageId === p.id).onHand), 6);
    assert.equal(rows.length, 1, 'loose stock is not in a package');
  });

  await t.test('a take from a package leaves it there; the whole package moves as it is', async () => {
    const id = pkg.resultPackageId;
    // 5 mugs: the 4 loose ones first, then 1 out of the package
    let op = await ready(await create('INTERNAL_TRANSFER', [l(mug, 5)], { sourceLocationId: shelfA, destinationLocationId: shelfB }));
    assert.deepEqual(op.lines.map((x) => [Number(x.plannedQuantity), x.packageId]).sort(), [[1, id], [4, null]].sort());
    await done(op);
    let p = await packageOf(id);
    assert.deepEqual([p.locationId, Number(p.contents[0].quantity)], [shelfA, 5], 'it stays with what is left');
    assert.equal(Number((await report('location', mug)).find((r) => r.locationId === shelfB).onHand), 5);
    // The whole package, added in one go
    op = await create('INTERNAL_TRANSFER', [l(box, 1)], { sourceLocationId: stock, destinationLocationId: shelfB });
    refused(await call('POST', `/inventory/operations/${op.id}/add-package`, { version: op.version, packageId: (await prisma.stockPackage.create({ data: { tenantId: hq.tenantId, companyId: hq.id, number: `EMPTY${TAG}` } })).id }), /not at the source/, 'empty package');
    op = await create('INTERNAL_TRANSFER', [l(mug, 5, { packageId: id })], { sourceLocationId: shelfA, destinationLocationId: shelfB });
    op = await ready(op);
    assert.equal(op.status, 'READY');
    refused(await call('POST', `/inventory/packages/${id}/unpack`), /reserved/, 'unpack while reserved');
    await done(op);
    p = await packageOf(id);
    assert.deepEqual([p.locationId, Number(p.contents[0].quantity)], [shelfB, 5], 'the package moved');
    assert.equal(p.transfers.length, 3);
  });

  await t.test('a package cannot be in two places', async () => {
    const id = pkg.resultPackageId;
    await receive(mug, 2, { destinationLocationId: shelfA });
    let op = await create('INTERNAL_TRANSFER', [l(mug, 2)], { sourceLocationId: shelfA, destinationLocationId: stock });
    op = ok(await pack(op, [{ lineId: op.lines[0].id, quantity: 2 }], { packageId: id }), 'into the existing package');
    refused(await validate(op), /2 places at once/, 'torn package');
    ok(await call('POST', `/inventory/operations/${op.id}/take-out`, { version: op.version, lineIds: [op.lines[0].id] }), 'take out again');
  });

  await t.test('unpacking keeps the stock where it is', async () => {
    const id = pkg.resultPackageId;
    const before = Number((await report('product', mug))[0].onHand);
    const op = ok(await call('POST', `/inventory/packages/${id}/unpack`), 'unpack').operation;
    assert.equal(op.status, 'DONE');
    assert.equal((await packageOf(id)).contents.length, 0);
    assert.equal(Number((await report('product', mug))[0].onHand), before);
    assert.equal(Number((await report('location', mug)).find((r) => r.locationId === shelfB).onHand), 10);
    refused(await call('POST', `/inventory/packages/${id}/unpack`), /is empty/, 'twice');
    refused(await call('POST', `/inventory/operations/${op.id}/return`, { lines: [{ lineId: (await prisma.stockOperationLine.findFirstOrThrow({ where: { operationId: op.id } })).id, quantity: 1 }] }), /nothing to return/, 'return of an unpack');
  });

  await t.test('lots keep their package, and a delivered package comes back out of it', async () => {
    let op = await create('RECEIPT', [l(milk, 6, { lotNumber: `L1${TAG}` }), l(milk, 4, { lotNumber: `L2${TAG}` })], { destinationLocationId: shelfA });
    op = ok(await pack(op, op.lines.map((x) => ({ lineId: x.id, quantity: Number(x.plannedQuantity) }))), 'pack both lots');
    const id = op.lines[0].resultPackageId;
    await done(op);
    assert.equal((await packageOf(id)).contents.length, 2);
    op = await ready(await create('DELIVERY', [l(milk, 10)], { sourceLocationId: shelfA, partnerId: buyer }));
    assert.ok(op.lines.every((x) => x.packageId === id && x.lotId), 'reserved lot by lot, in the package');
    const sent = await done(op);
    assert.equal((await packageOf(id)).locationType, 'CUSTOMER', 'the whole package left');
    const first = sent.lines.find((x) => Number(x.doneQuantity) === 6);
    const back = ok(await call('POST', `/inventory/operations/${sent.id}/return`, { lines: [{ lineId: first.id, quantity: 2 }] }), 'return');
    await done(back);
    assert.equal((await packageOf(id)).contents.reduce((s, c) => s + Number(c.quantity), 0), 8, 'two came out of the package at the customer');
  });

  await t.test('a count loss, a scrap and a POS-like take all know about packages', async () => {
    let op = await create('RECEIPT', [l(mug, 3)], { destinationLocationId: shelfA });
    op = ok(await pack(op, [{ lineId: op.lines[0].id, quantity: 3 }]), 'pack');
    const id = op.lines[0].resultPackageId;
    await done(op);
    const count = ok(await call('POST', '/inventory/operations', { type: 'ADJUSTMENT', warehouseId: wh, destinationLocationId: shelfA, adjustmentReason: 'COUNT_CORRECTION', lines: [{ productId: mug, uomId: pcs.id, plannedQuantity: 0, countedQuantity: 2 }] }), 'count');
    await done(count);
    assert.equal(Number((await packageOf(id)).contents[0].quantity), 2, '2 loose lost first, then 1 of the package');
    const scrap = ok(await call('POST', '/inventory/scraps', { productId: mug, uomId: pcs.id, quantity: 1, sourceLocationId: shelfA }), 'scrap');
    ok(await call('POST', `/inventory/scraps/${scrap.id}/validate`, { version: scrap.version }), 'validate the scrap');
    assert.equal(Number((await packageOf(id)).contents[0].quantity), 1);
  });

  await t.test('lists, type rules and the batch PDF', async () => {
    const list = ok(await call('GET', `/inventory/packages?state=in-stock&search=${encodeURIComponent(`Mug ${TAG}`)}`), 'list');
    assert.equal(list.total, 1);
    assert.match(list.items[0].contentSummary, /Mug .* × 1/);
    assert.ok(ok(await call('GET', '/inventory/packages?state=shipped'), 'shipped').total >= 1);
    assert.equal((await call('DELETE', `/inventory/package-types/${type.id}`)).status, 400, 'a used type is kept');
    const ops = [await create('DELIVERY', [l(box, 1)], { sourceLocationId: stock }), await create('DELIVERY', [l(box, 2)], { sourceLocationId: stock })];
    const ready2 = [await ready(ops[0]), await ready(ops[1])];
    const batch = ok(await call('POST', '/inventory/batches', { operationIds: ready2.map((o) => o.id) }), 'batch');
    const pdf = await call('GET', `/inventory/batches/${batch.id}/pdf`);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.data.subarray(0, 5).toString(), '%PDF-');
  });

  await t.test('packages inside packages', async () => {
    const contain = (packageIds, to, extra = {}) => call('POST', '/inventory/packages/contain', { packageIds, to, ...extra });
    let op = await create('RECEIPT', [l(mug, 6), l(box, 4)], { destinationLocationId: shelfA });
    op = ok(await pack(op, [{ lineId: op.lines[0].id, quantity: 6 }], { packageTypeId: type.id }), 'first carton');
    op = ok(await pack(op, [{ lineId: op.lines.find((x) => x.productId === box).id, quantity: 4 }]), 'second carton');
    const [a, b] = [op.lines.find((x) => x.productId === mug).resultPackageId, op.lines.find((x) => x.productId === box).resultPackageId];
    const { container: pallet } = ok(await contain([a, b], 'new', { packageTypeId: type.id }), 'on a pallet');
    assert.equal((await packageOf(a)).containerNumber, pallet.number);
    const labels = await call('GET', `/inventory/packages/labels?operationId=${op.id}`);
    assert.equal(labels.status, 200, labels.data.toString());
    assert.equal(labels.data.toString('latin1').match(/\/Type \/Page\b/g).length, 3, 'two cartons and the pallet');
    await done(op);

    let p = await packageOf(pallet.id);
    assert.deepEqual([p.locationId, p.packageCount, p.contents.length, p.packages.map((x) => x.id).sort()], [shelfA, 2, 0, [a, b].sort()]);
    assert.equal(Number(p.computedWeight), 21, 'pallet 0.5, carton 0.5 and 6 mugs of 2 kg, 4 boxes of 2 kg');
    const listed = ok(await call('GET', `/inventory/packages?operationId=${op.id}`), 'list');
    assert.equal(listed.total, 3);
    assert.equal(ok(await call('GET', `/inventory/packages?locationId=${shelfA}&search=${pallet.number}`), 'by place').items[0].productCount, 2);

    refused(await contain([pallet.id], 'existing', { containerId: a }), /cannot go into itself/, 'a circle');
    refused(await contain([a], 'existing', { containerId: a }), /cannot go into itself/, 'itself');
    assert.equal((await contain([a], 'existing')).status, 400, 'no container given');

    // The whole pallet moves and stays one
    op = await create('INTERNAL_TRANSFER', [l(box, 1)], { sourceLocationId: shelfA, destinationLocationId: shelfB });
    op = ok(await call('PUT', `/inventory/operations/${op.id}`, { version: op.version, sourceLocationId: shelfA, destinationLocationId: shelfB, lines: [l(box, 1)] }), 'transfer');
    op = ok(await call('POST', `/inventory/operations/${op.id}/add-package`, { version: op.version, packageId: pallet.id }), 'add the pallet');
    assert.deepEqual(op.lines.slice(-2).map((x) => [x.packageId, x.containerNumber]).sort(), [[a, pallet.number], [b, pallet.number]].sort());
    refused(await call('POST', `/inventory/operations/${op.id}/add-package`, { version: op.version, packageId: a }), /already on this transfer/, 'its carton again');
    op = ok(await call('PUT', `/inventory/operations/${op.id}`, { version: op.version, sourceLocationId: shelfA, destinationLocationId: shelfB, lines: op.lines.slice(-2).map((x) => l(x.productId, Number(x.plannedQuantity), { packageId: x.packageId })) }), 'only the pallet');
    await done(await ready(op));
    p = await packageOf(pallet.id);
    assert.deepEqual([p.locationId, p.packageCount], [shelfB, 2], 'moved as one');

    // One carton leaves the pallet
    op = await ready(await create('INTERNAL_TRANSFER', [l(box, 4, { packageId: b })], { sourceLocationId: shelfB, destinationLocationId: shelfA }));
    await done(op);
    assert.deepEqual([(await packageOf(b)).containerId, (await packageOf(a)).containerId, (await packageOf(pallet.id)).locationId], [null, pallet.id, shelfB]);
    refused(await contain([b], 'existing', { containerId: pallet.id }), /different places/, 'it is somewhere else now');

    // Two people stacking at once cannot make a circle
    const other = (await contain([b], 'new')).data.container.id;
    const loose = (await create('RECEIPT', [l(mug, 1)], { destinationLocationId: shelfA }));
    const third = ok(await pack(loose, [{ lineId: loose.lines[0].id, quantity: 1 }]), 'third').lines[0].resultPackageId;
    const both = await Promise.all([contain([other], 'existing', { containerId: third }), contain([third], 'existing', { containerId: other })]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 400]);

    // Unpacking a pallet keeps the cartons
    const out = ok(await call('POST', `/inventory/packages/${pallet.id}/unpack`), 'unpack the pallet');
    assert.equal(out.operation, null);
    assert.deepEqual([(await packageOf(a)).containerId, (await packageOf(a)).contents.length], [null, 1]);
    refused(await call('POST', `/inventory/packages/${pallet.id}/unpack`), /is empty/, 'nothing left');

    // Shipped with its container; one carton comes back alone
    const crate = ok(await contain([a], 'new'), 'crate').container.id;
    op = await ready(await create('DELIVERY', [l(mug, 6, { packageId: a })], { sourceLocationId: shelfB, partnerId: buyer }));
    const sent = await done(op);
    assert.equal((await packageOf(crate)).locationType, 'CUSTOMER');
    refused(await contain([a], 'none'), /has left the warehouse/, 'out of reach');
    assert.equal((await call('GET', `/inventory/packages/labels?ids=${a},${crate}`)).status, 200);
    await done(ok(await call('POST', `/inventory/operations/${sent.id}/return`, { lines: [{ lineId: sent.lines[0].id, quantity: 6 }] }), 'return'));
    assert.deepEqual([(await packageOf(crate)).locationType, (await packageOf(crate)).packageCount], ['INTERNAL', 1], 'a whole carton comes back in its crate');
    ok(await call('POST', `/inventory/packages/${a}/unpack`), 'empty the carton');
    assert.equal((await packageOf(crate)).packageCount, 0, 'the emptied carton is not in it any more');
    assert.equal((await call('GET', `/inventory/packages/labels?ids=${buyer}`)).status, 404);
  });
});
