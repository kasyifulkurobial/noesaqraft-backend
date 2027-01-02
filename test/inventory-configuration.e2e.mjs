// Inventory configuration (Odoo 19 stock): removal strategy, maximum weight of a storage category, return operation type, count
// schedule and barcode of a location.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/inventory-configuration.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) throw new Error('inventory-configuration.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');

const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();
const today = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const plus = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

let token;
async function api(method, path, body, as = token) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(as ? { Authorization: `Bearer ${as}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const ok = async (...args) => {
  const r = await api(...args);
  assert.ok(r.status >= 200 && r.status < 300, `${args[0]} ${args[1]}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};

// Leaves its products, warehouse and documents behind: run it on a throw-away database
test('Inventory configuration', async (t) => {
  const ctx = {};
  t.after(() => prisma.$disconnect());
  const product = (suffix, extra = {}) =>
    prisma.product.create({ data: { tenantId: ctx.tenantId, companyId: ctx.hq, name: `Barang Config ${suffix} ${TAG}`, internalReference: `CFG-${TAG}-${suffix}`, productType: 'GOODS', baseUomId: ctx.pcs, salePrice: 2000, purchasePrice: 1000, ...extra } });
  const line = (p, plannedQuantity, extra = {}) => ({ productId: p.id, uomId: ctx.pcs, plannedQuantity, ...extra });
  const validate = async (op, lines) => ok('POST', `/inventory/operations/${op.id}/validate`, { version: op.version, ...(lines ? { lines } : {}) });
  const location = (code, extra = {}) => ok('POST', '/inventory/locations', { name: `Rak ${code}`, code: `${code}${TAG}`, type: 'INTERNAL', warehouseId: ctx.wh.id, parentId: ctx.wh.stockLocationId, ...extra });

  await t.test('0. Setup', async () => {
    const login = await ok('POST', '/auth/login', { email: 'admin@nusa.erp', password: 'Admin123!' });
    token = login.token;
    ctx.tenantId = login.session.tenant.id;
    ctx.hq = login.session.activeCompany.id;
    for (const moduleId of ['products', 'inventory']) {
      await prisma.moduleInstallation.upsert({ where: { tenantId_moduleId: { tenantId: ctx.tenantId, moduleId } }, create: { tenantId: ctx.tenantId, moduleId, status: 'INSTALLED', installedVersion: '1.0.0' }, update: { status: 'INSTALLED' } });
    }
    ctx.pcs = (await prisma.uom.findFirstOrThrow({ where: { tenantId: ctx.tenantId, symbol: 'pcs' } })).id;
    ctx.wh = await ok('POST', '/inventory/warehouses', { name: `Gudang Config ${TAG}`, code: `K${TAG}`.slice(0, 6) });
  });

  await t.test('2. Removal strategy: category, then location and the ones above, then FEFO', async () => {
    const category = await ok('POST', '/product-categories', { name: `Kategori Config ${TAG}` });
    const p = await product('LOT', { trackingMethod: 'LOT', categoryId: category.id });
    const shelf = await location('R');
    // oldest lot expires last: FEFO takes NEW, FIFO takes OLD, LIFO takes NEW2
    const base = Date.now() - 10 * 86_400_000;
    for (const [i, [lot, days]] of [['OLD', 300], ['SOON', 100], ['NEWEST', 200]].entries()) {
      const r = await ok('POST', '/inventory/operations', { type: 'RECEIPT', warehouseId: ctx.wh.id, destinationLocationId: shelf.id, lines: [line(p, 5)] });
      await validate(r, [{ lineId: r.lines[0].id, doneQuantity: 5, lotNumber: `${lot}-${TAG}` }]);
      await prisma.lotSerial.updateMany({ where: { productId: p.id, lotNumber: `${lot}-${TAG}` }, data: { createdAt: new Date(base + i * 86_400_000), expirationDate: new Date(Date.now() + days * 86_400_000), removalDate: null } });
    }
    const first = async () => (await ok('GET', `/inventory/lots/fefo?productId=${p.id}&locationId=${shelf.id}&quantity=1`)).picks[0].lotNumber.split('-')[0];
    assert.equal(await first(), 'SOON', 'FEFO by default');
    await ok('PUT', `/inventory/locations/${ctx.wh.stockLocationId}`, { removalStrategy: 'LIFO' });
    assert.equal(await first(), 'NEWEST', 'the parent location');
    await ok('PUT', `/inventory/locations/${shelf.id}`, { removalStrategy: 'FEFO' });
    assert.equal(await first(), 'SOON', 'the closest location wins');
    await ok('PATCH', `/product-categories/${category.id}`, { removalStrategy: 'FIFO' });
    assert.equal(await first(), 'OLD', 'the category wins over every location');
    const out = await ok('POST', '/inventory/operations', { type: 'DELIVERY', warehouseId: ctx.wh.id, sourceLocationId: shelf.id, lines: [line(p, 1)] });
    const ready = await ok('POST', `/inventory/operations/${out.id}/ready`, { version: out.version });
    assert.match(JSON.stringify(ready.lines[0]), new RegExp(`OLD-${TAG}`), 'a reservation follows it too');
  });

  await t.test('3. Maximum weight: putaway skips a location the goods would make too heavy', async () => {
    const [heavy, light] = [await product('HV', { weight: 4 }), await product('LT', { weight: 1 })];
    const category = await ok('POST', '/inventory/storage-categories', { name: `Rak 10 kg ${TAG}`, maxWeight: 10 });
    assert.equal(Number(category.maxWeight), 10);
    const arrival = await location('IN');
    const small = await location('W', { parentId: arrival.id, storageCategoryId: category.id });
    await ok('POST', '/inventory/putaway-rules', { locationInId: arrival.id, locationOutId: small.id });
    const receive = async (...lines) => {
      const r = await ok('POST', '/inventory/operations', { type: 'RECEIPT', warehouseId: ctx.wh.id, destinationLocationId: arrival.id, lines });
      await validate(r);
      return (await ok('GET', `/inventory/operations/${r.id}`)).lines.map((l) => l.destinationLocationId ?? null);
    };
    assert.deepEqual(await receive(line(heavy, 2), line(light, 2)), [small.id, small.id], '8 + 2 kg is exactly the limit');
    assert.deepEqual(await receive(line(light, 1)), [null], 'one more kilogram is too much: it stays where it arrived');
  });

  await t.test('4. Returns use the numbering and the location of the return operation type', async () => {
    const p = await product('RET');
    const quarantine = await location('Q');
    const mk = (body) => ok('POST', '/inventory/operation-types', { warehouseId: ctx.wh.id, ...body });
    const back = await mk({ type: 'RECEIPT', name: 'Retur', sequencePrefix: `RT${TAG}`, defaultDestinationLocationId: quarantine.id });
    const types = await ok('GET', `/inventory/operation-types?warehouseId=${ctx.wh.id}`);
    const deliveries = types.find((x) => x.type === 'DELIVERY' && x.warehouseId === ctx.wh.id);
    assert.equal((await api('PUT', `/inventory/operation-types/${deliveries.id}`, { returnOperationTypeId: deliveries.id })).status, 400, 'a delivery cannot be returned by a delivery');
    assert.equal((await ok('PUT', `/inventory/operation-types/${deliveries.id}`, { returnOperationTypeId: back.id })).returnOperationTypeName, 'Retur');
    await validate(await ok('POST', '/inventory/operations', { type: 'RECEIPT', warehouseId: ctx.wh.id, destinationLocationId: ctx.wh.stockLocationId, operationTypeId: types.find((x) => x.type === 'RECEIPT' && x.warehouseId === ctx.wh.id).id, lines: [line(p, 5)] }));
    const out = await ok('POST', '/inventory/operations', { type: 'DELIVERY', warehouseId: ctx.wh.id, sourceLocationId: ctx.wh.stockLocationId, lines: [line(p, 3)] });
    await validate(out);
    const ret = await ok('POST', `/inventory/operations/${out.id}/return`, { lines: [{ lineId: out.lines[0].id, quantity: 2 }] });
    assert.ok(ret.documentNumber.startsWith(`RT${TAG}/`), ret.documentNumber);
    assert.equal((await prisma.stockOperation.findUniqueOrThrow({ where: { id: ret.id } })).destinationLocationId, quarantine.id);
  });

  await t.test('5. Count schedule: due list, and a count (not a write-off) plans the next one', async () => {
    const p = await product('CNT');
    const shelf = await location('T', { countEveryDays: 30, barcode: `BC-${TAG}` });
    assert.deepEqual([shelf.nextCountDate, shelf.lastCountDate, shelf.countDue], [plus(today(), 30), null, false]);
    const due = async () => (await ok('GET', '/inventory/locations?countDue=true&page=1&limit=200')).items.some((l) => l.id === shelf.id);
    assert.equal(await due(), false);
    await prisma.stockLocation.update({ where: { id: shelf.id }, data: { nextCountDate: new Date(`${plus(today(), -3)}T00:00:00Z`) } });
    assert.equal(await due(), true);
    const adjust = async (adjustmentReason, countedQuantity) =>
      validate(await ok('POST', '/inventory/operations', { type: 'ADJUSTMENT', adjustmentReason, destinationLocationId: shelf.id, lines: [line(p, 0, { countedQuantity })] }));
    await adjust('DAMAGED', 4);
    assert.equal(await due(), true, 'a write-off is not a count');
    await adjust('COUNT_CORRECTION', 5);
    assert.equal(await due(), false);
    const after = await ok('GET', `/inventory/locations/${shelf.id}`);
    assert.deepEqual([after.lastCountDate, after.nextCountDate], [today(), plus(today(), 30)]);
  });

  await t.test('6. A barcode names one location and finds it', async () => {
    const found = await ok('GET', `/inventory/locations?search=BC-${TAG}&page=1&limit=10`);
    assert.equal(found.total, 1);
    const other = await location('U');
    assert.equal((await api('PUT', `/inventory/locations/${other.id}`, { barcode: `BC-${TAG}` })).status, 409);
    await ok('PUT', `/inventory/locations/${found.items[0].id}`, { barcode: `BC-${TAG}` });
  });
});
