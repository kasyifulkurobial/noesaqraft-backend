// Follow-up audit of the Inventory, Products and Purchase reports: findings PU-A, PU-B, IN-A..IN-D, PR-A, PR-B.
//
// Runs against an API instance connected to an ISOLATED database:
//   DATABASE_URL=...nusa_erp_test PORT=4101 node dist/main.js
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4101/api/v1 node --test test/inventory-products-purchase-followup.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/nusa_erp_test?schema=public';
const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4101/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL)) {
  throw new Error('inventory-products-purchase-followup.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
}

const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.includes('application/json') ? await res.json() : await res.text() };
}
const ok = (r, what) => assert.ok(r.status >= 200 && r.status < 300, `${what}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
const msg = (r) => JSON.stringify(r.data?.message ?? r.data?.error?.message ?? r.data);

test('Inventory / Products / Purchase follow-up audit', async (t) => {
  const fx = { products: [], vendor: null, warehouses: [], locations: [], templates: [], attributes: [] };
  let A, T, HQ, pcs, wh;

  t.after(async () => {
    try {
      const pids = (await prisma.product.findMany({ where: { OR: [{ id: { in: fx.products } }, { templateId: { in: fx.templates } }] }, select: { id: true } })).map((p) => p.id);
      const ops = await prisma.stockOperation.findMany({ where: { OR: [{ lines: { some: { productId: { in: pids } } } }, { warehouseId: { in: fx.warehouses } }] }, select: { id: true, journalEntryId: true } });
      const opIds = ops.map((o) => o.id);
      const layers = await prisma.stockValuationLayer.findMany({ where: { productId: { in: pids } }, select: { journalEntryId: true } });
      const jes = [...ops.map((o) => o.journalEntryId), ...layers.map((l) => l.journalEntryId)].filter(Boolean);
      await prisma.stockReservation.deleteMany({ where: { operationLine: { operationId: { in: opIds } } } });
      await prisma.stockValuationLayer.deleteMany({ where: { productId: { in: pids } } });
      await prisma.stockMovement.deleteMany({ where: { OR: [{ operationId: { in: opIds } }, { productId: { in: pids } }] } });
      await prisma.stockOperationLine.deleteMany({ where: { operationId: { in: opIds } } });
      await prisma.stockOperation.updateMany({ where: { id: { in: opIds } }, data: { journalEntryId: null, returnOfId: null } });
      await prisma.stockOperation.deleteMany({ where: { id: { in: opIds } } });
      if (jes.length) {
        await prisma.journalEntryLine.deleteMany({ where: { entryId: { in: jes } } });
        await prisma.journalEntry.deleteMany({ where: { id: { in: jes } } });
      }
      await prisma.lotSerial.deleteMany({ where: { productId: { in: pids } } });
      await prisma.vendorProductPrice.deleteMany({ where: { OR: [{ productId: { in: pids } }, ...(fx.vendor ? [{ vendorId: fx.vendor }] : [])] } });
      await prisma.productVariantValue.deleteMany({ where: { productId: { in: pids } } });
      await prisma.reorderingRule.deleteMany({ where: { productId: { in: pids } } });
      await prisma.product.deleteMany({ where: { id: { in: pids } } });
      await prisma.productTemplateAttribute.deleteMany({ where: { templateId: { in: fx.templates } } });
      await prisma.productTemplate.deleteMany({ where: { id: { in: fx.templates } } });
      await prisma.productAttributeValue.deleteMany({ where: { attributeId: { in: fx.attributes } } });
      await prisma.productAttribute.deleteMany({ where: { id: { in: fx.attributes } } });
      await prisma.stockLocation.updateMany({ where: { id: { in: fx.locations } }, data: { parentId: null } });
      await prisma.stockLocation.deleteMany({ where: { id: { in: fx.locations } } });
      await prisma.operationTypeConfig.deleteMany({ where: { warehouseId: { in: fx.warehouses } } });
      await prisma.warehouse.updateMany({ where: { id: { in: fx.warehouses } }, data: { stockLocationId: null, inputLocationId: null, qualityLocationId: null, packingLocationId: null, outputLocationId: null } });
      await prisma.stockLocation.updateMany({ where: { warehouseId: { in: fx.warehouses } }, data: { parentId: null } });
      await prisma.stockLocation.deleteMany({ where: { warehouseId: { in: fx.warehouses } } });
      await prisma.warehouse.deleteMany({ where: { id: { in: fx.warehouses } } });
      if (fx.vendor) await prisma.contact.deleteMany({ where: { id: fx.vendor } });
    } catch (e) {
      console.log('cleanup error', e.message);
    }
    await prisma.$disconnect();
  });

  const product = async (label, extra = {}) => {
    const p = await prisma.product.create({ data: { tenantId: T, companyId: HQ, name: `FU ${label} ${TAG}`, internalReference: `FU-${label}-${TAG}`, productType: 'GOODS', baseUomId: pcs, salePrice: 2000, purchasePrice: 1000, canBePurchased: true, ...extra } });
    fx.products.push(p.id);
    return p;
  };
  const receiveInto = async (warehouseId, locationId, productId, qty) => {
    const r = await api('POST', '/inventory/operations', { ...A, body: { type: 'RECEIPT', warehouseId, destinationLocationId: locationId, lines: [{ productId, uomId: pcs, plannedQuantity: qty }] } });
    ok(r, 'create receipt');
    const v = await api('POST', `/inventory/operations/${r.data.id}/validate`, { ...A, body: { version: r.data.version, lines: r.data.lines.map((l) => ({ lineId: l.id, doneQuantity: qty })) } });
    ok(v, 'validate receipt');
  };

  await t.test('setup', async () => {
    const login = await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } });
    ok(login, 'login');
    A = { token: login.data.token };
    T = login.data.session.tenant.id;
    HQ = login.data.session.activeCompany.id;
    pcs = (await prisma.uom.findFirstOrThrow({ where: { tenantId: T, symbol: 'pcs' } })).id;
    wh = await prisma.warehouse.findFirstOrThrow({ where: { companyId: HQ, isActive: true, stockLocationId: { not: null } }, orderBy: { createdAt: 'asc' } });
  });

  await t.test('PU-A — identical vendor prices sent at once: one is created, the others are refused', async () => {
    fx.vendor = (await prisma.contact.create({ data: { tenantId: T, companyId: HQ, type: 'COMPANY', name: `FU Vendor ${TAG}`, isVendor: true } })).id;
    const p = await product('PRICE');
    const body = { vendorId: fx.vendor, productId: p.id, uomId: pcs, unitPrice: 900, minQuantity: 5, currencyCode: 'IDR' };
    for (let round = 0; round < 3; round++) {
      const rs = await Promise.all(Array.from({ length: 6 }, () => api('POST', '/purchase/pricelists', { ...A, body: { ...body, minQuantity: 5 + round } })));
      assert.equal(rs.filter((r) => r.status === 201).length, 1, `round ${round}: ${rs.map((r) => r.status)}`);
      assert.ok(rs.every((r) => r.status === 201 || r.status === 409), rs.map((r) => r.status).join(','));
      assert.equal(await prisma.vendorProductPrice.count({ where: { vendorId: fx.vendor, productId: p.id, minQuantity: 5 + round } }), 1);
    }
    // Two edits that would each turn a different price into the same one: only one may land
    const a = await api('POST', '/purchase/pricelists', { ...A, body: { ...body, minQuantity: 20 } });
    const b = await api('POST', '/purchase/pricelists', { ...A, body: { ...body, minQuantity: 21 } });
    ok(a, 'price a');
    ok(b, 'price b');
    const edits = await Promise.all([a, b].map((r) => api('PUT', `/purchase/pricelists/${r.data.id}`, { ...A, body: { minQuantity: 30 } })));
    assert.deepEqual(edits.map((r) => r.status).sort(), [200, 409], edits.map((r) => `${r.status} ${msg(r)}`).join(' | '));
  });

  await t.test('PU-B — filter dates outside years 1–9999 are a 400, not a 500', async () => {
    const p = await product('DATE');
    for (const d of ['99999', '+010000-01-01', '+275760-09-13', 'abc']) {
      const e = encodeURIComponent(d);
      for (const path of [`/purchase/orders?startDate=${e}`, `/purchase/orders?endDate=${e}`, `/purchase/reports/analysis?startDate=${e}`, `/purchase/reports/analysis?endDate=${e}`, `/purchase/pricelists/suggest?vendorId=${HQ}&productId=${p.id}&date=${e}`]) {
        const r = await api('GET', path, A);
        assert.equal(r.status, 400, `${path}: HTTP ${r.status} ${msg(r)}`);
      }
    }
    for (const d of ['2026-01-01', '9999-12-31', '2026-12-20T10:00:00.000Z']) {
      const r = await api('GET', `/purchase/orders?startDate=${encodeURIComponent(d)}`, A);
      assert.equal(r.status, 200, `${d}: ${msg(r)}`);
    }
  });

  await t.test('IN-A — an archived warehouse takes its locations and operation types with it, and gets them back on restore', async () => {
    const p = await product('WH');
    const code = `F${TAG}`.slice(0, 5);
    const w = await api('POST', '/inventory/warehouses', { ...A, body: { name: `FU WH ${TAG}`, code } });
    ok(w, 'create warehouse');
    fx.warehouses.push(w.data.id);
    const sub = await api('POST', '/inventory/locations', { ...A, body: { name: `FU sub ${TAG}`, code: 'SUB', type: 'INTERNAL', warehouseId: w.data.id, parentId: w.data.stockLocationId } });
    ok(sub, 'sub-location');
    const opType = await api('POST', '/inventory/operation-types', { ...A, body: { warehouseId: w.data.id, type: 'RECEIPT', name: `FU Receipts ${TAG}`, sequencePrefix: `${code}/IN`, defaultDestinationLocationId: w.data.stockLocationId } });
    ok(opType, 'operation type of the warehouse');

    // Stock left in it: archiving is refused and nothing changes
    await receiveInto(w.data.id, w.data.stockLocationId, p.id, 2);
    const refused = await api('PUT', `/inventory/warehouses/${w.data.id}`, { ...A, body: { isActive: false } });
    assert.equal(refused.status, 400, msg(refused));
    assert.equal((await prisma.warehouse.findUnique({ where: { id: w.data.id } })).isActive, true);

    // Ship the stock out, then archive
    const out = await api('POST', '/inventory/operations', { ...A, body: { type: 'DELIVERY', warehouseId: w.data.id, sourceLocationId: w.data.stockLocationId, lines: [{ productId: p.id, uomId: pcs, plannedQuantity: 2 }] } });
    ok(out, 'delivery');
    ok(await api('POST', `/inventory/operations/${out.data.id}/validate`, { ...A, body: { version: out.data.version, lines: out.data.lines.map((l) => ({ lineId: l.id, doneQuantity: 2 })) } }), 'validate delivery');
    ok(await api('PUT', `/inventory/warehouses/${w.data.id}`, { ...A, body: { isActive: false } }), 'archive warehouse');
    const locs = await prisma.stockLocation.findMany({ where: { warehouseId: w.data.id }, select: { code: true, isActive: true } });
    assert.ok(locs.length >= 2 && locs.every((l) => !l.isActive), `all locations archived: ${JSON.stringify(locs)}`);
    const types = await prisma.operationTypeConfig.findMany({ where: { warehouseId: w.data.id }, select: { isActive: true } });
    assert.ok(types.length >= 1 && types.every((x) => !x.isActive), `operation types of the warehouse archived: ${JSON.stringify(types)}`);

    // It can neither receive nor ship
    const rin = await api('POST', '/inventory/operations', { ...A, body: { type: 'RECEIPT', warehouseId: w.data.id, destinationLocationId: w.data.stockLocationId, lines: [{ productId: p.id, uomId: pcs, plannedQuantity: 1 }] } });
    assert.equal(rin.status, 400, `receipt into archived warehouse: ${rin.status} ${msg(rin)}`);
    const rout = await api('POST', '/inventory/operations', { ...A, body: { type: 'DELIVERY', warehouseId: w.data.id, sourceLocationId: w.data.stockLocationId, lines: [{ productId: p.id, uomId: pcs, plannedQuantity: 1 }] } });
    assert.equal(rout.status, 400, `delivery from archived warehouse: ${rout.status} ${msg(rout)}`);

    ok(await api('PUT', `/inventory/warehouses/${w.data.id}`, { ...A, body: { isActive: true } }), 'restore warehouse');
    const back = await prisma.stockLocation.findMany({ where: { warehouseId: w.data.id }, select: { isActive: true } });
    assert.ok(back.every((l) => l.isActive), 'locations restored');
    assert.ok((await prisma.operationTypeConfig.findMany({ where: { warehouseId: w.data.id } })).every((x) => x.isActive), 'operation types restored');
    await receiveInto(w.data.id, w.data.stockLocationId, p.id, 1);
  });

  await t.test('IN-A — an operation type of another warehouse defaulting to one of its locations blocks the archive', async () => {
    const code = `G${TAG}`.slice(0, 5);
    const w = await api('POST', '/inventory/warehouses', { ...A, body: { name: `FU WH2 ${TAG}`, code } });
    ok(w, 'create warehouse 2');
    fx.warehouses.push(w.data.id);
    // The borrowing operation type belongs to a third warehouse of the test (shared operation types are never touched)
    const other = await api('POST', '/inventory/warehouses', { ...A, body: { name: `FU WH3 ${TAG}`, code: `H${TAG}`.slice(0, 5) } });
    ok(other, 'create warehouse 3');
    fx.warehouses.push(other.data.id);
    const borrower = await api('POST', '/inventory/operation-types', { ...A, body: { warehouseId: other.data.id, type: 'INTERNAL_TRANSFER', name: `FU Borrow ${TAG}`, sequencePrefix: `H${TAG}/INT`.slice(0, 20), defaultSourceLocationId: other.data.stockLocationId, defaultDestinationLocationId: w.data.stockLocationId } });
    ok(borrower, 'operation type of warehouse 3 into warehouse 2');
    const r = await api('PUT', `/inventory/warehouses/${w.data.id}`, { ...A, body: { isActive: false } });
    assert.equal(r.status, 400, msg(r));
    assert.match(msg(r), /default source or destination/);
    assert.equal((await prisma.warehouse.findUnique({ where: { id: w.data.id } })).isActive, true);
  });

  await t.test('IN-E — without a warehouse, the operation type of the oldest warehouse is chosen, and always the same one', async () => {
    const p = await product('DEF');
    const main = await prisma.warehouse.findFirstOrThrow({ where: { companyId: HQ, isActive: true, stockLocationId: { not: null } }, orderBy: { createdAt: 'asc' } });
    for (const type of ['RECEIPT', 'DELIVERY']) {
      const candidates = await prisma.operationTypeConfig.findMany({ where: { companyId: HQ, type, isActive: true, warehouseId: main.id }, orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], take: 1 });
      if (candidates.length === 0) continue;
      const expected = candidates[0];
      // Rewriting the winning row moves it in the table heap: before the fix the choice then flipped to another warehouse
      await prisma.operationTypeConfig.update({ where: { id: expected.id }, data: { updatedAt: new Date() } });
      const r = await api('POST', '/inventory/operations', { ...A, body: { type, lines: [{ productId: p.id, uomId: pcs, plannedQuantity: 1 }] } });
      ok(r, `${type} without a warehouse`);
      const row = await prisma.stockOperation.findUnique({ where: { id: r.data.id } });
      const side = type === 'RECEIPT' ? row.destinationLocationId : row.sourceLocationId;
      const want = type === 'RECEIPT' ? expected.defaultDestinationLocationId : expected.defaultSourceLocationId;
      if (want) assert.equal(side, want, `${type} uses ${expected.name} of ${main.code}`);
      await api('POST', `/inventory/operations/${r.data.id}/cancel`, { ...A, body: { version: r.data.version } });
    }
  });

  await t.test('IN-B — a location is restored only under an active parent', async () => {
    const mk = (c, parentId) => api('POST', '/inventory/locations', { ...A, body: { name: `FU ${c} ${TAG}`, code: `${c}${TAG}`, type: 'INTERNAL', warehouseId: wh.id, parentId } });
    const P = await mk('RP', wh.stockLocationId);
    ok(P, 'parent');
    fx.locations.push(P.data.id);
    const C = await mk('RC', P.data.id);
    ok(C, 'child');
    fx.locations.unshift(C.data.id);
    ok(await api('PUT', `/inventory/locations/${C.data.id}`, { ...A, body: { isActive: false } }), 'archive child');
    ok(await api('PUT', `/inventory/locations/${P.data.id}`, { ...A, body: { isActive: false } }), 'archive parent');
    const r = await api('PUT', `/inventory/locations/${C.data.id}`, { ...A, body: { isActive: true } });
    assert.equal(r.status, 400, msg(r));
    assert.match(msg(r), /parent location .* is archived/);
    assert.equal((await prisma.stockLocation.findUnique({ where: { id: C.data.id } })).isActive, false);
    ok(await api('PUT', `/inventory/locations/${P.data.id}`, { ...A, body: { isActive: true } }), 'restore parent');
    ok(await api('PUT', `/inventory/locations/${C.data.id}`, { ...A, body: { isActive: true } }), 'restore child under the active parent');
  });

  await t.test('IN-C — a moved location and its sub-locations get the code of their new parent', async () => {
    const mk = (c, parentId) => api('POST', '/inventory/locations', { ...A, body: { name: `FU ${c} ${TAG}`, code: `${c}${TAG}`, type: 'INTERNAL', warehouseId: wh.id, parentId } });
    const P = await mk('MP', wh.stockLocationId);
    const Q = await mk('MQ', wh.stockLocationId);
    ok(P, 'P');
    ok(Q, 'Q');
    const C = await mk('MC', P.data.id);
    ok(C, 'C');
    const G = await mk('MG', C.data.id);
    ok(G, 'G');
    fx.locations.unshift(G.data.id, C.data.id, P.data.id, Q.data.id);
    assert.equal(G.data.code, `${P.data.code}/MC${TAG}/MG${TAG}`);

    ok(await api('PUT', `/inventory/locations/${C.data.id}`, { ...A, body: { parentId: Q.data.id } }), 'move C under Q');
    const rows = Object.fromEntries((await prisma.stockLocation.findMany({ where: { id: { in: [C.data.id, G.data.id] } }, select: { id: true, code: true } })).map((r) => [r.id, r.code]));
    assert.equal(rows[C.data.id], `${Q.data.code}/MC${TAG}`);
    assert.equal(rows[G.data.id], `${Q.data.code}/MC${TAG}/MG${TAG}`);

    // Detached from its parent, it hangs under the warehouse code again
    ok(await api('PUT', `/inventory/locations/${C.data.id}`, { ...A, body: { parentId: null } }), 'detach C');
    assert.equal((await prisma.stockLocation.findUnique({ where: { id: C.data.id } })).code, `${wh.code}/MC${TAG}`);

    // A code already used in the company is a 409 and nothing moves
    const twin = await mk('MC', Q.data.id);
    ok(twin, 'twin under Q');
    fx.locations.unshift(twin.data.id);
    const clash = await api('PUT', `/inventory/locations/${C.data.id}`, { ...A, body: { parentId: Q.data.id } });
    assert.equal(clash.status, 409, msg(clash));
    const still = await prisma.stockLocation.findUnique({ where: { id: C.data.id } });
    assert.equal(still.code, `${wh.code}/MC${TAG}`);
    assert.equal(still.parentId, null);
  });

  await t.test('IN-D — search text of landed costs, eligible receipts and putaway rules is limited to 100 characters', async () => {
    for (const path of ['/inventory/landed-costs', '/inventory/landed-costs/eligible-operations', '/inventory/putaway-rules']) {
      assert.equal((await api('GET', `${path}?search=${'z'.repeat(101)}`, A)).status, 400, path);
      assert.equal((await api('GET', `${path}?search=${'z'.repeat(100)}`, A)).status, 200, path);
    }
  });

  await t.test('PR-A / PR-B — variants follow the tracking and the price of their template', async () => {
    const attr = await api('POST', '/product-variants/attributes', { ...A, body: { name: `FU Size ${TAG}`, values: [{ name: 'S', code: 'S', priceExtra: 0 }, { name: 'L', code: 'L', priceExtra: 500 }] } });
    ok(attr, 'attribute');
    const a = await prisma.productAttribute.findFirstOrThrow({ where: { tenantId: T, name: `FU Size ${TAG}` }, include: { values: true } });
    fx.attributes.push(a.id);
    const tpl = await api('POST', '/product-variants/templates', { ...A, body: { name: `FU Shirt ${TAG}`, skuPrefix: `FU${TAG}`, productType: 'GOODS', baseUomId: pcs, salePrice: 10000, purchasePrice: 4000, attributeIds: [a.id] } });
    ok(tpl, 'template');
    fx.templates.push(tpl.data.id);
    ok(await api('POST', `/product-variants/templates/${tpl.data.id}/variants`, { ...A, body: { selections: [{ attributeId: a.id, valueIds: a.values.map((v) => v.id) }] } }), 'generate');
    const variants = async () => Object.fromEntries((await prisma.product.findMany({ where: { templateId: tpl.data.id }, select: { name: true, salePrice: true, purchasePrice: true, trackingMethod: true } })).map((v) => [v.name.split(' - ').pop(), v]));

    // Price: template price + extras, the cost stays per variant
    ok(await api('PATCH', `/product-variants/templates/${tpl.data.id}`, { ...A, body: { salePrice: 20000, purchasePrice: 8000 } }), 'template price');
    let v = await variants();
    assert.equal(v.S.salePrice.toString(), '20000');
    assert.equal(v.L.salePrice.toString(), '20500');
    assert.equal(v.S.purchasePrice.toString(), '4000', 'cost is per variant (Odoo standard_price)');

    // Price extra of a value: the variants carrying it are repriced, never below 0
    const L = a.values.find((x) => x.code === 'L');
    ok(await api('PATCH', `/product-variants/attributes/${a.id}/values/${L.id}`, { ...A, body: { priceExtra: 3000 } }), 'extra 3000');
    v = await variants();
    assert.equal(v.L.salePrice.toString(), '23000');
    assert.equal(v.S.salePrice.toString(), '20000');
    ok(await api('PATCH', `/product-variants/attributes/${a.id}/values/${L.id}`, { ...A, body: { priceExtra: -50000 } }), 'extra -50000');
    assert.equal((await variants()).L.salePrice.toString(), '0');

    // Tracking: every variant follows the template
    ok(await api('PATCH', `/product-variants/templates/${tpl.data.id}`, { ...A, body: { trackingMethod: 'LOT' } }), 'tracking LOT');
    v = await variants();
    assert.deepEqual([v.S.trackingMethod, v.L.trackingMethod], ['LOT', 'LOT']);

    // ... unless a variant already has stock moves: refused, template and variants unchanged (same rule as a product edit)
    const sId = (await prisma.product.findFirst({ where: { templateId: tpl.data.id, name: { endsWith: ' - S' } } })).id;
    const r = await api('POST', '/inventory/operations', { ...A, body: { type: 'RECEIPT', warehouseId: wh.id, destinationLocationId: wh.stockLocationId, lines: [{ productId: sId, uomId: pcs, plannedQuantity: 1, lotNumber: `FUL${TAG}` }] } });
    ok(r, 'receipt of variant S');
    ok(await api('POST', `/inventory/operations/${r.data.id}/validate`, { ...A, body: { version: r.data.version, lines: r.data.lines.map((l) => ({ lineId: l.id, doneQuantity: 1 })) } }), 'validate');
    const refused = await api('PATCH', `/product-variants/templates/${tpl.data.id}`, { ...A, body: { trackingMethod: 'NONE' } });
    assert.equal(refused.status, 400, msg(refused));
    v = await variants();
    assert.deepEqual([v.S.trackingMethod, v.L.trackingMethod], ['LOT', 'LOT']);
    assert.equal((await prisma.productTemplate.findUnique({ where: { id: tpl.data.id } })).trackingMethod, 'LOT');
  });
});
