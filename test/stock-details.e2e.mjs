// The small details of Odoo's stock app: where packages are stored, messages on a contact, the yearly count date, what a transfer prints.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/stock-details.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/nusa_erp\w*_test/.test(process.env.DATABASE_URL || '')) throw new Error('stock-details.e2e.mjs refuses to run: DATABASE_URL must point to an isolated test database.');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-4).toUpperCase();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, type, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const refused = (r, pattern, msg, status = 400) => { assert.equal(r.status, status, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); assert.match(JSON.stringify(r.data), pattern, msg); };

test('Small details of the stock app', async (t) => {
  t.after(() => prisma.$disconnect());
  const token = ok(await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } }), 'login').token;
  const call = (method, path, body) => api(method, path, { token, body });
  const hq = await prisma.company.findFirstOrThrow({ where: { code: 'HQ' } });
  const pcs = await prisma.uom.findFirstOrThrow({ where: { tenantId: hq.tenantId, symbol: 'pcs' } });
  const product = async (name, extra = {}) => ok(await call('POST', '/products', { name: `${name} ${TAG}`, internalReference: `${name}-${TAG}`, productType: 'GOODS', baseUomId: pcs.id, salePrice: 1000, purchasePrice: 400, canBeSold: true, canBePurchased: true, ...extra }), name).id;
  const wh = await prisma.warehouse.findUniqueOrThrow({ where: { id: ok(await call('POST', '/inventory/warehouses', { name: `Details ${TAG}`, code: `D${TAG}` }), 'warehouse').id } });
  const place = async (code, extra = {}) => ok(await call('POST', '/inventory/locations', { warehouseId: wh.id, parentId: wh.stockLocationId, code: `${code}-${TAG}`, name: code, type: 'INTERNAL', ...extra }), code).id;
  const vendors = await prisma.stockLocation.findFirstOrThrow({ where: { companyId: hq.id, type: 'SUPPLIER' } });
  const vendor = ok(await call('POST', '/contacts', { type: 'COMPANY', name: `Vendor ${TAG}`, isVendor: true }), 'vendor').id;
  const receipt = async (lines, extra = {}) => ok(await call('POST', '/inventory/operations', { type: 'RECEIPT', partnerId: vendor, sourceLocationId: vendors.id, destinationLocationId: wh.stockLocationId, lines: lines.map(([productId, quantity]) => ({ productId, uomId: pcs.id, plannedQuantity: quantity })), ...extra }), 'receipt');
  const validate = async (id) => { const op = ok(await call('GET', `/inventory/operations/${id}`), 'read'); ok(await call('POST', `/inventory/operations/${id}/validate`, { version: op.version }), 'validate'); };
  /** Where a receipt of these goods ends up, in one package per line when a package type is given */
  const storedAt = async (lines, packageTypeId) => {
    const op = await receipt(lines);
    if (packageTypeId) {
      for (const line of op.lines) {
        const now = ok(await call('GET', `/inventory/operations/${op.id}`), 'read');
        ok(await call('POST', `/inventory/operations/${op.id}/pack`, { version: now.version, lines: [{ lineId: line.id, quantity: Number(line.plannedQuantity) }], packageTypeId }), 'put in pack');
      }
    }
    await validate(op.id);
    const moves = await prisma.stockMovement.findMany({ where: { operationId: op.id }, orderBy: { baseQuantity: 'desc' } });
    return moves.map((m) => m.destinationLocationId);
  };

  await t.test('putaway rules for package types, and storage categories that count packages', async () => {
    const type = async (name) => ok(await call('POST', '/inventory/package-types', { name: `${name} ${TAG}` }), name).find((x) => x.name === `${name} ${TAG}`).id;
    const [pallet, carton] = [await type('Pallet'), await type('Carton')];
    refused(await call('POST', '/inventory/storage-categories', { name: `X ${TAG}`, packageCapacities: [{ packageTypeId: pallet, quantity: 1 }, { packageTypeId: pallet, quantity: 2 }] }), /once|twice/i, 'a package type twice');
    const category = ok(await call('POST', '/inventory/storage-categories', { name: `Pallet place ${TAG}`, packageCapacities: [{ packageTypeId: pallet, quantity: 2 }] }), 'category');
    assert.deepEqual(category.packageCapacities.map((c) => [c.packageTypeId, Number(c.quantity)]), [[pallet, 2]]);
    const [A, B, C] = [await place('A', { storageCategoryId: category.id }), await place('B', { storageCategoryId: category.id }), await place('C')];
    const [rice, soap] = [await product('Rice'), await product('Soap')];

    const rules = '/inventory/putaway-rules';
    refused(await call('POST', rules, { locationInId: wh.stockLocationId, locationOutId: wh.stockLocationId, sublocation: 'CLOSEST' }), /storage category/, 'closest without a category');
    refused(await call('POST', rules, { locationInId: wh.stockLocationId, locationOutId: wh.stockLocationId }), /another location/, 'the same location');
    const closest = ok(await call('POST', rules, { locationInId: wh.stockLocationId, locationOutId: wh.stockLocationId, sublocation: 'CLOSEST', storageCategoryId: category.id, packageTypeIds: [pallet] }), 'rule for pallets');
    assert.deepEqual([closest.packageTypes[0].id, closest.storageCategoryId, closest.sublocation], [pallet, category.id, 'CLOSEST']);
    const other = ok(await call('POST', rules, { locationInId: wh.stockLocationId, locationOutId: C, productId: rice }), 'rule for the product').id;

    assert.deepEqual(await storedAt([[rice, 10]]), [C], 'loose goods follow the rule of the product');
    assert.deepEqual(await storedAt([[rice, 10]], carton), [C], 'another package type does too');
    assert.deepEqual(await storedAt([[rice, 30], [rice, 20], [rice, 10]], pallet), [A, A, B], 'two pallets fit in one place');
    assert.deepEqual(await storedAt([[soap, 5]], pallet), [B], 'next to the pallet that is there');
    assert.deepEqual(await storedAt([[soap, 5]], pallet), [wh.stockLocationId], 'nowhere left: stays where it arrives');
    const crate = await type('Crate');
    ok(await call('POST', '/inventory/storage-categories', { name: `Crates ${TAG}`, packageCapacities: [{ packageTypeId: crate, quantity: 1 }] }), 'category for crates');
    refused(await call('DELETE', `/inventory/package-types/${crate}`), /putaway|storage/i, 'a package type in use');

    ok(await call('DELETE', `${rules}/${closest.id}`), 'remove');
    assert.deepEqual(await storedAt([[rice, 1]], pallet), [C]);
    ok(await call('PUT', `${rules}/${other}`, { locationOutId: wh.stockLocationId, sublocation: 'LAST_USED' }), 'last used');
    assert.deepEqual(await storedAt([[rice, 3]]), [C], 'where the last of it went');
  });

  await t.test('messages on a contact', async () => {
    const parent = ok(await call('POST', '/contacts', { type: 'COMPANY', name: `Group ${TAG}`, isCustomer: true, isVendor: true, saleWarning: 'Pays late', transferWarning: 'Call before you come' }), 'company').id;
    const child = ok(await call('POST', '/contacts', { type: 'PERSON', name: `Person ${TAG}`, parentContactId: parent, isCustomer: true, isVendor: true, purchaseWarning: 'Ask for a discount', transferWarning: 'Use the back door' }), 'person').id;
    const of = async (id, kind) => ok(await call('GET', `/contacts/${id}/warnings?kind=${kind}`), kind).map((w) => w.message);
    assert.deepEqual([await of(child, 'sale'), await of(child, 'purchase'), await of(parent, 'purchase')], [['Pays late'], ['Ask for a discount'], []]);
    refused(await call('GET', `/contacts/${child}/warnings?kind=x`), /kind/, 'an unknown kind');
    const goods = await product('Pen');
    const op = await receipt([[goods, 1]], { partnerId: child });
    assert.deepEqual(op.warnings.map((w) => w.message), ['Call before you come', 'Use the back door']);
    await validate(op.id);
    assert.deepEqual(ok(await call('GET', `/inventory/operations/${op.id}`), 'done').warnings, [], 'nothing left to warn about');
  });

  await t.test('the day of the yearly count', async () => {
    const shelf = await place('Y');
    const own = await place('Z', { countEveryDays: 7 });
    const next = async (id) => ok(await call('GET', `/inventory/locations/${id}`), 'location').nextCountDate;
    const before = ok(await call('GET', '/inventory/annual-count'), 'now');
    const date = await next(own);
    try {
      assert.deepEqual(ok(await call('PUT', '/inventory/annual-count', { month: 2, day: 31 }), 'end of February'), { month: 2, day: 31 });
      assert.match(await next(shelf), /-02-2[89]$/);
      ok(await call('PUT', '/inventory/annual-count', { month: null, day: 31 }), 'no yearly count');
      assert.deepEqual([await next(shelf), await next(own)], [null, date], 'its own rhythm stays');
      for (const body of [{ month: 13, day: 1 }, { month: 1, day: 0 }]) assert.equal((await call('PUT', '/inventory/annual-count', body)).status, 400);
    } finally {
      ok(await call('PUT', '/inventory/annual-count', before), 'put it back');
    }
  });

  await t.test('what a transfer prints by itself', async () => {
    const types = ok(await call('GET', `/inventory/operation-types?warehouseId=${wh.id}&limit=50`), 'types').items;
    const out = types.find((x) => x.kind === 'DELIVERY' || x.type === 'DELIVERY');
    assert.equal((await call('PUT', `/inventory/operation-types/${out.id}`, { autoPrints: ['NOPE'] })).status, 400);
    const saved = ok(await call('PUT', `/inventory/operation-types/${out.id}`, { autoPrintSlip: true, autoPrints: ['RETURN_SLIP', 'PRODUCT_LABELS'], productLabelFormat: 'roll', autoAllocation: true }), 'save');
    assert.deepEqual([saved.autoPrints, saved.productLabelFormat, saved.lotLabelFormat, saved.autoAllocation], [['RETURN_SLIP', 'PRODUCT_LABELS'], 'roll', 'a4-4x7', true]);

    const mug = await product('Mug');
    await validate((await receipt([[mug, 4]])).id);
    const customers = await prisma.stockLocation.findFirstOrThrow({ where: { companyId: hq.id, type: 'CUSTOMER' } });
    const op = ok(await call('POST', '/inventory/operations', { type: 'DELIVERY', partnerId: vendor, sourceLocationId: wh.stockLocationId, destinationLocationId: customers.id, lines: [{ productId: mug, uomId: pcs.id, plannedQuantity: 4 }] }), 'delivery');
    await validate(op.id);
    const prints = ok(await call('GET', `/inventory/operations/${op.id}/prints`), 'prints');
    assert.deepEqual(prints.map((p) => [p.print, p.automatic]), [['SLIP', true], ['RETURN_SLIP', true], ['PRODUCT_LABELS', true]]);
    assert.equal(prints[2].format, 'roll');
    assert.match((await call('GET', `/inventory/operations/${op.id}/return-slip`)).type, /pdf/);
    const came = await receipt([[mug, 1]]);
    refused(await call('GET', `/inventory/operations/${came.id}/return-slip`), /Only a delivery/, 'a receipt has none');
  });
});
