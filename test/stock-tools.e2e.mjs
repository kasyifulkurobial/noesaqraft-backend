// Daily stock tools: stock at a date, relocate, request a count, and barcode labels (Odoo stock.quant and product labels).
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/stock-tools.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/nusa_erp\w*_test/.test(process.env.DATABASE_URL || '')) throw new Error('stock-tools.e2e.mjs refuses to run: DATABASE_URL must point to an isolated test database.');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, type, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 400)}`); return r.data; };
const refused = (r, pattern, msg, status) => {
  assert.ok(r.status >= 400 && r.status < 500 && (!status || r.status === status), `${msg}: HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
  assert.match(JSON.stringify(r.data), pattern, msg);
};
const day = (offset = 0) => new Date(Date.now() + 7 * 3600e3 + offset * 864e5).toISOString().slice(0, 10);

test('Daily stock tools', async (t) => {
  t.after(() => prisma.$disconnect());
  const token = ok(await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } }), 'login').token;
  const call = (method, path, body) => api(method, path, { token, body });
  const hq = await prisma.company.findFirstOrThrow({ where: { code: 'HQ' } });
  const admin = await prisma.user.findFirstOrThrow({ where: { email: 'admin@nusa.erp' } });
  const pcs = await prisma.uom.findFirstOrThrow({ where: { tenantId: hq.tenantId, symbol: 'pcs' } });
  const partner = ok(await call('POST', '/contacts', { type: 'COMPANY', name: `Owner ${TAG}`, isVendor: true, isCustomer: true }), 'contact').id;
  const product = async (name, extra = {}) => ok(await call('POST', '/products', { name: `${name} ${TAG}`, internalReference: `${name.toUpperCase()}-${TAG}`, productType: 'GOODS', baseUomId: pcs.id, salePrice: 1500, purchasePrice: 100, canBeSold: true, canBePurchased: true, ...extra }), name).id;
  const [cup, milk, bare] = [await product('Cup'), await product('Milk', { trackingMethod: 'LOT' }), await product('Bare', { internalReference: undefined })];
  const wh = ok(await call('POST', '/inventory/warehouses', { code: `T${TAG}`.slice(0, 6), name: `Tools ${TAG}` }), 'warehouse').id;
  const { stockLocationId: stock } = await prisma.warehouse.findUniqueOrThrow({ where: { id: wh } });
  const loc = async (code) => ok(await call('POST', '/inventory/locations', { warehouseId: wh, parentId: stock, code: `${code}${TAG}`, name: code, type: 'INTERNAL' }), code).id;
  const [A, B] = [await loc('SA'), await loc('SB')];
  const get = async (id) => ok(await call('GET', `/inventory/operations/${id}`), 'operation');
  const create = async (type, lines, extra = {}) => ok(await call('POST', '/inventory/operations', { type, warehouseId: wh, lines: lines.map(([productId, plannedQuantity, more]) => ({ productId, uomId: pcs.id, plannedQuantity, ...more })), ...extra }), type);
  const validate = async (op) => ok(await call('POST', `/inventory/operations/${op.id}/validate`, { version: op.version }), 'validate').operation;
  const report = async (query) => ok(await call('GET', `/inventory/stock?warehouseId=${wh}&limit=200&${query}`), query).items;
  const at = async (productId, locationId, match = () => true) => (await report(`groupBy=detail&productId=${productId}`)).filter((r) => r.locationId === locationId && match(r)).reduce((n, r) => n + Number(r.onHand), 0);
  const relocate = (body) => call('POST', '/inventory/stock/relocate', body);

  await validate(await create('RECEIPT', [[cup, 10, {}], [milk, 5, { lotNumber: `L1-${TAG}` }]], { destinationLocationId: A }));

  await t.test('the detailed report has a row per lot, and the stock of an earlier day', async () => {
    // Everything that was received so far happened ten days ago, and today two cups left
    await prisma.stockMovement.updateMany({ where: { companyId: hq.id, productId: { in: [cup, milk] } }, data: { effectiveAt: new Date(Date.now() - 10 * 864e5) } });
    await validate(await create('DELIVERY', [[cup, 2]], { sourceLocationId: A }));
    const rows = await report('groupBy=detail');
    assert.deepEqual(rows.map((r) => [r.productId, r.locationId, r.lotNumber ?? null, Number(r.onHand)]).sort(), [[cup, A, null, 8], [milk, A, `L1-${TAG}`, 5]].sort());
    const on = async (date, groupBy = 'product') => Object.fromEntries((await report(`groupBy=${groupBy}&date=${date}`)).map((r) => [r.productId, [Number(r.onHand), Number(r.value)]]));
    assert.deepEqual(await on(day(-20)), {}, 'before the first receipt');
    assert.deepEqual((await on(day(-5)))[cup], [10, 1000], 'five days ago');
    assert.deepEqual((await on(day()))[cup], [8, 800], 'today');
    assert.deepEqual((await on(day(-5), 'detail'))[cup][0], 10);
    refused(await call('GET', '/inventory/stock?groupBy=product&date=yesterday'), /date/i, 'not a date', 400);
  });

  await t.test('relocate moves what is free, says what is not, and leaves a transfer behind', async () => {
    const hold = await create('DELIVERY', [[cup, 3]], { sourceLocationId: A, partnerId: partner });
    ok(await call('POST', `/inventory/operations/${hold.id}/ready`, { version: hold.version }), 'reserve 3');
    const row = { productId: cup, locationId: A };
    refused(await relocate({ rows: [{ ...row, quantity: 6 }], destinationLocationId: B }), /Only 5 pcs/, 'three are reserved');
    refused(await relocate({ rows: [row], destinationLocationId: A }), /already at/, 'the same place');
    refused(await relocate({ rows: [row] }), /Choose where/, 'nowhere');
    refused(await relocate({ rows: [], destinationLocationId: B }), /Choose the stock/, 'nothing');
    refused(await relocate({ rows: [{ productId: milk, locationId: A }], destinationLocationId: B }), /without a lot/, 'a lot has to be named');
    const res = ok(await relocate({ rows: [{ ...row, quantity: 2 }, { productId: milk, locationId: A, lotId: (await report(`groupBy=detail&productId=${milk}`))[0].lotId }], destinationLocationId: B, reason: 'Shelf A is broken' }), 'relocate');
    assert.equal(res.operations.length, 1);
    const op = await get(res.operations[0].id);
    assert.deepEqual([op.status, op.type, op.origin, op.notes], ['DONE', 'INTERNAL_TRANSFER', 'Relocation', 'Shelf A is broken']);
    assert.deepEqual([await at(cup, A), await at(cup, B), await at(milk, B)], [6, 2, 5]);
    ok(await relocate({ rows: [row], destinationLocationId: B }), 'the rest');
    assert.deepEqual([await at(cup, A), await at(cup, B)], [3, 5], 'the reserved ones stay');
    refused(await relocate({ rows: [row], destinationLocationId: B }), /reserved/, 'only reserved left');
  });

  await t.test('relocate puts goods into a new package where they are, and takes them out again', async () => {
    const res = ok(await relocate({ rows: [{ productId: cup, locationId: B, quantity: 4 }], newPackage: true }), 'into a package');
    assert.ok(res.package.number);
    const inside = (r) => r.packageId === res.package.id;
    assert.deepEqual([await at(cup, B, inside), await at(cup, B, (r) => !r.packageId)], [4, 1]);
    const unpack = ok(await relocate({ rows: [{ productId: cup, locationId: B, packageId: res.package.id, quantity: 1 }], destinationLocationId: stock }), 'out of the package');
    assert.equal(unpack.package, null);
    assert.deepEqual([await at(cup, B, inside), await at(cup, stock, (r) => !r.packageId)], [3, 1]);
    const packages = await prisma.stockPackage.count({ where: { companyId: hq.id } });
    refused(await relocate({ rows: [{ productId: cup, locationId: stock, quantity: 99 }], newPackage: true }), /Only 1/, 'too much');
    assert.equal(await prisma.stockPackage.count({ where: { companyId: hq.id } }), packages, 'no empty package is left behind');
    refused(await relocate({ rows: [{ productId: cup, locationId: B }, { productId: cup, locationId: stock }], newPackage: true }), /different places/, 'one package, two places');
  });

  await t.test('goods of an owner stay theirs', async () => {
    await validate(await create('RECEIPT', [[cup, 4]], { destinationLocationId: A, ownerId: partner }));
    const res = ok(await relocate({ rows: [{ productId: cup, locationId: A, ownerId: partner }], destinationLocationId: B }), 'relocate');
    assert.equal((await get(res.operations[0].id)).ownerId, partner);
    assert.equal(await at(cup, B, (r) => r.ownerId === partner), 4);
  });

  await t.test('a count is asked of a person for a day, once per place and owner', async () => {
    const ask = async (body) => ok(await call('POST', '/inventory/stock/request-count', body), 'request').operations;
    const first = await ask({ rows: [{ productId: cup, locationId: B }], date: day(3), responsibleId: admin.id, showExpected: false });
    assert.equal(first.length, 1);
    let op = await get(first[0].id);
    assert.deepEqual([op.type, op.status, op.responsibleId, op.showExpected], ['ADJUSTMENT', 'DRAFT', admin.id, false]);
    assert.deepEqual(op.lines.map((l) => [l.productId, l.countedQuantity, l.expectedQuantity]), [[cup, null, null]], 'a blind count does not give the answer away');
    const home = ok(await call('GET', '/inventory/scan/home'), 'home');
    assert.ok(!home.counts.some((c) => c.id === op.id), 'not due yet');
    // The whole shelf, today: the same document, with the milk added; the goods of the owner are a count of their own
    const second = await ask({ locationIds: [B], date: day(), showExpected: true });
    assert.equal(second.length, 2);
    assert.ok(second.some((o) => o.id === op.id));
    op = await get(op.id);
    assert.deepEqual(op.lines.map((l) => [l.productId, Number(l.expectedQuantity)]).sort(), [[cup, 4], [milk, 5]].sort());
    assert.equal(op.responsibleId, admin.id, 'the person stays when nobody else is named');
    const due = ok(await call('GET', '/inventory/scan/home'), 'home').counts.find((c) => c.id === op.id);
    assert.deepEqual([due.lineCount, due.countedCount], [2, 0]);
    refused(await call('POST', '/inventory/stock/request-count', { rows: [], date: day() }), /Choose what/, 'nothing', 400);
    refused(await call('POST', '/inventory/stock/request-count', { locationIds: [B], date: 'soon' }), /Choose the date/, 'no date', 400);
    // Two people ask for the same shelf: still one count
    const again = await ask({ locationIds: [B], date: day() });
    assert.deepEqual(again.map((o) => o.id).sort(), second.map((o) => o.id).sort());
  });

  await t.test('labels are PDFs; a product without any code is refused by name', async () => {
    const pdf = async (path) => { const r = await call('GET', `/inventory/labels/${path}`); ok(r, path); assert.match(r.type, /pdf/); return r.data; };
    const pages = (b) => (b.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
    assert.equal(pages(await pdf(`products?ids=${cup}&copies=29&format=a4-4x7&price=true`)), 2, '28 on a sheet');
    assert.equal(pages(await pdf(`products?ids=${cup},${milk}&format=roll`)), 2, 'one per label');
    refused(await call('GET', `/inventory/labels/products?ids=${cup},${bare}`), /barcode or SKU.*Bare/, 'no code', 400);
    refused(await call('GET', '/inventory/labels/products'), /Choose what to print/, 'nothing', 400);
    refused(await call('GET', `/inventory/labels/products?ids=${cup}&copies=0`), /at least 1/, 'zero', 400);
    const lot = await prisma.lotSerial.findFirstOrThrow({ where: { productId: milk } });
    assert.equal(pages(await pdf(`lots?ids=${lot.id}`)), 1);
    assert.equal(pages(await pdf(`locations?ids=${A},${B}`)), 1);
    assert.equal(pages(await pdf('scan-sheet')) > 0, true);
    const op = await create('RECEIPT', [[cup, 30], [milk, 3, { lotNumber: `NEW-${TAG}` }]], { destinationLocationId: A });
    assert.equal(pages(await pdf(`products?operationId=${op.id}`)), 2, '33 pieces');
    assert.equal(pages(await pdf(`lots?operationId=${op.id}`)), 1, 'a lot that is not received yet');
  });
});
