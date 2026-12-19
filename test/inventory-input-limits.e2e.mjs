// Inventory audit — oversize input, landed-cost validation race and lot of a return.
//
// Runs against an API instance connected to an ISOLATED database:
//   DATABASE_URL=...nusa_erp_test PORT=4101 node dist/main.js
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4101/api/v1 node --test test/inventory-input-limits.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/nusa_erp_test?schema=public';
const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4101/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL)) {
  throw new Error('inventory-input-limits.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
}

const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();
const TODAY = new Date().toISOString().slice(0, 10);

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.includes('application/json') ? await res.json() : await res.text() };
}
const ok = (r, msg) => assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
const msg = (r) => JSON.stringify(r.data?.message ?? r.data?.error?.message ?? r.data);

test('Nusa ERP — Inventory audit: input limits, landed cost race, return lot', async (t) => {
  const fx = { products: [], warehouses: [], ops: [], costs: [], cats: [], scraps: [], rules: [] };
  let A, T, HQ, pcs, wh, stockLoc, product, lotProduct, freight;

  t.after(async () => {
    try {
      const costs = await prisma.landedCost.findMany({
        where: { OR: [{ id: { in: fx.costs } }, { operations: { some: { operationId: { in: fx.ops } } } }] },
        select: { id: true, journalEntryId: true },
      });
      const cids = costs.map((c) => c.id);
      const jes = costs.map((c) => c.journalEntryId).filter(Boolean);
      await prisma.landedCostAdjustment.deleteMany({ where: { costId: { in: cids } } });
      await prisma.landedCostOperation.deleteMany({ where: { costId: { in: cids } } });
      await prisma.landedCostLine.deleteMany({ where: { costId: { in: cids } } });
      await prisma.landedCost.updateMany({ where: { id: { in: cids } }, data: { journalEntryId: null } });
      await prisma.landedCost.deleteMany({ where: { id: { in: cids } } });
      const ops = await prisma.stockOperation.findMany({
        where: { OR: [{ id: { in: fx.ops } }, { lines: { some: { productId: { in: fx.products } } } }] },
        select: { id: true, journalEntryId: true },
      });
      const opIds = ops.map((o) => o.id);
      const allJes = [...jes, ...ops.map((o) => o.journalEntryId).filter(Boolean)];
      await prisma.scrapOrder.deleteMany({ where: { productId: { in: fx.products } } });
      await prisma.reorderingRule.deleteMany({ where: { productId: { in: fx.products } } });
      await prisma.stockValuationLayer.deleteMany({ where: { productId: { in: fx.products } } });
      await prisma.stockMovement.deleteMany({ where: { OR: [{ operationId: { in: opIds } }, { productId: { in: fx.products } }] } });
      await prisma.stockOperationLine.deleteMany({ where: { operationId: { in: opIds } } });
      await prisma.stockOperation.updateMany({ where: { id: { in: opIds } }, data: { journalEntryId: null, returnOfId: null } });
      await prisma.stockOperation.deleteMany({ where: { id: { in: opIds } } });
      if (allJes.length) {
        await prisma.journalEntryLine.deleteMany({ where: { entryId: { in: allJes } } });
        await prisma.journalEntry.deleteMany({ where: { id: { in: allJes } } });
      }
      await prisma.lotSerial.deleteMany({ where: { productId: { in: fx.products } } });
      await prisma.product.deleteMany({ where: { id: { in: fx.products } } });
      await prisma.productCategory.deleteMany({ where: { id: { in: fx.cats } } });
      await prisma.operationTypeConfig.deleteMany({ where: { warehouseId: { in: fx.warehouses } } });
      await prisma.warehouse.updateMany({ where: { id: { in: fx.warehouses } }, data: { stockLocationId: null, inputLocationId: null, qualityLocationId: null, packingLocationId: null, outputLocationId: null } });
      await prisma.stockLocation.updateMany({ where: { warehouseId: { in: fx.warehouses } }, data: { parentId: null } });
      await prisma.stockLocation.deleteMany({ where: { warehouseId: { in: fx.warehouses } } });
      await prisma.warehouse.deleteMany({ where: { id: { in: fx.warehouses } } });
    } catch (e) {
      console.log('cleanup error', e.message);
    }
    await prisma.$disconnect();
  });

  const receive = async (productId, qty, extraLine = {}) => {
    const r = await api('POST', '/inventory/operations', { ...A, body: { type: 'RECEIPT', warehouseId: wh.id, destinationLocationId: stockLoc, lines: [{ productId, uomId: pcs, plannedQuantity: qty, ...extraLine }] } });
    ok(r, 'create receipt');
    fx.ops.push(r.data.id);
    return r.data;
  };
  const validate = (op, lines) => api('POST', `/inventory/operations/${op.id}/validate`, { ...A, body: { version: op.version, lines: lines ?? op.lines.map((l) => ({ lineId: l.id, doneQuantity: Number(l.plannedQuantity) })) } });

  await t.test('setup', async () => {
    const login = await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } });
    ok(login, 'login');
    A = { token: login.data.token };
    T = login.data.session.tenant.id;
    HQ = login.data.session.activeCompany.id;
    pcs = (await prisma.uom.findFirstOrThrow({ where: { tenantId: T, symbol: 'pcs' } })).id;
    const cat = await prisma.productCategory.create({ data: { tenantId: T, companyId: HQ, name: `IL Cat ${TAG}`, costingMethod: 'AVCO', valuationMode: 'AUTOMATED' } });
    fx.cats.push(cat.id);
    const mk = async (sfx, extra = {}) => {
      const p = await prisma.product.create({ data: { tenantId: T, companyId: HQ, name: `IL ${sfx} ${TAG}`, internalReference: `IL${sfx}-${TAG}`, productType: 'GOODS', baseUomId: pcs, categoryId: cat.id, purchasePrice: 1000, salePrice: 5000, ...extra } });
      fx.products.push(p.id);
      return p;
    };
    const w = await api('POST', '/inventory/warehouses', { ...A, body: { name: `IL ${TAG}`, code: `L${TAG}`.slice(0, 8) } });
    ok(w, 'warehouse');
    wh = w.data;
    fx.warehouses.push(wh.id);
    stockLoc = wh.stockLocationId;
    product = await mk('P');
    lotProduct = await mk('L', { trackingMethod: 'LOT' });
    freight = await mk('F', { productType: 'SERVICE', landedCostOk: true, landedCostSplitMethod: 'EQUAL', categoryId: null });
  });

  await t.test('L1 — scrap: oversize quantity, cost, origin and reason are 400, not 500', async () => {
    const base = { productId: product.id, sourceLocationId: stockLoc, uomId: pcs, quantity: 1 };
    const cases = [
      ['quantity 1e12', { quantity: 1e12 }],
      ['quantity 99,999,999,999 (cost overflows Decimal(15,2))', { quantity: 99999999999 }],
      ['origin 5000 chars', { origin: 'x'.repeat(5000) }],
      ['reason 300 chars', { reason: 'x'.repeat(300) }],
    ];
    for (const [label, over] of cases) {
      const r = await api('POST', '/inventory/scraps', { ...A, body: { ...base, ...over } });
      if (r.status < 300) fx.scraps.push(r.data.id);
      assert.equal(r.status, 400, `${label}: HTTP ${r.status} ${msg(r)}`);
    }
    // The limits still allow a normal scrap, with the longest accepted origin and reason
    const fine = await api('POST', '/inventory/scraps', { ...A, body: { ...base, origin: 'o'.repeat(120), reason: 'r'.repeat(255) } });
    ok(fine, 'normal scrap with the longest origin and reason');
    fx.scraps.push(fine.data.id);
  });

  await t.test('L2 — reordering rule: oversize quantities and lead time are 400 on create and update', async () => {
    const base = { productId: product.id, locationId: stockLoc, minQuantity: 1, maxQuantity: 10 };
    for (const [label, over] of [
      ['maxQuantity 1e15', { maxQuantity: 1e15 }],
      ['minQuantity 1e12', { minQuantity: 1e12 }],
      ['multipleQuantity 1e12', { multipleQuantity: 1e12 }],
      ['leadTimeDays 1e10', { leadTimeDays: 1e10 }],
    ]) {
      const r = await api('POST', '/inventory/reordering-rules', { ...A, body: { ...base, ...over } });
      if (r.status < 300) fx.rules.push(r.data.id);
      assert.equal(r.status, 400, `create ${label}: HTTP ${r.status} ${msg(r)}`);
    }
    const rule = await api('POST', '/inventory/reordering-rules', { ...A, body: { ...base, leadTimeDays: 9999, multipleQuantity: 999999999 } });
    ok(rule, 'rule at the limits');
    fx.rules.push(rule.data.id);
    for (const [label, over] of [['maxQuantity 1e15', { maxQuantity: 1e15 }], ['multipleQuantity 1e12', { multipleQuantity: 1e12 }], ['leadTimeDays 1e10', { leadTimeDays: 1e10 }]]) {
      const r = await api('PUT', `/inventory/reordering-rules/${rule.data.id}`, { ...A, body: over });
      assert.equal(r.status, 400, `update ${label}: HTTP ${r.status} ${msg(r)}`);
    }
  });

  await t.test('L3 — a receipt whose value cannot be stored is refused when validated (400) and leaves no stock', async () => {
    const op = await receive(product.id, 99999999999); // 99,999,999,999 pcs at 1000 = 1e14, more than Decimal(15,2)
    const v = await validate(op);
    assert.equal(v.status, 400, `validate: HTTP ${v.status} ${msg(v)}`);
    assert.match(msg(v), /too large/i);
    const after = await prisma.stockOperation.findUniqueOrThrow({ where: { id: op.id }, select: { status: true } });
    assert.notEqual(after.status, 'DONE', 'the receipt must not be validated');
    assert.equal(await prisma.stockValuationLayer.count({ where: { productId: product.id, operationId: op.id } }), 0, 'no valuation layer was written');
    // A normal receipt of the same product still validates
    const good = await receive(product.id, 5);
    ok(await validate(good), 'normal receipt');
  });

  await t.test('L4 — concurrent validation of one landed cost: one wins, the others get 4xx, never 500', async () => {
    const rec = await receive(product.id, 4);
    ok(await validate(rec), 'validate receipt');
    const c = await api('POST', '/inventory/landed-costs', { ...A, body: { date: TODAY, operationIds: [rec.id], lines: [{ productId: freight.id, name: 'Freight', amount: 300, splitMethod: 'EQUAL' }] } });
    ok(c, 'create landed cost');
    fx.costs.push(c.data.id);
    const comp = await api('POST', `/inventory/landed-costs/${c.data.id}/compute`, A);
    ok(comp, 'compute');
    const results = await Promise.all(Array.from({ length: 4 }, () => api('POST', `/inventory/landed-costs/${c.data.id}/validate`, { ...A, body: { version: comp.data.version } })));
    const statuses = results.map((r) => r.status);
    assert.equal(results.filter((r) => r.status === 200 || r.status === 201).length, 1, `exactly one validation wins: ${statuses}`);
    assert.ok(statuses.every((s) => s < 500), `no 5xx: ${statuses}`);
    const applied = await prisma.stockValuationLayer.aggregate({ where: { operationId: rec.id }, _sum: { landedCostAmount: true } });
    assert.equal(Number(applied._sum.landedCostAmount), 300, 'the cost is applied once');
  });

  await t.test('L5 — a return keeps the lot it returns: a free lot number is refused (400)', async () => {
    const rec = await receive(lotProduct.id, 10, { lotNumber: `LA-${TAG}` });
    ok(await validate(rec, [{ lineId: rec.lines[0].id, doneQuantity: 10, lotNumber: `LA-${TAG}` }]), 'receipt with lot');
    const del = await api('POST', '/inventory/operations', { ...A, body: { type: 'DELIVERY', warehouseId: wh.id, sourceLocationId: stockLoc, lines: [{ productId: lotProduct.id, uomId: pcs, plannedQuantity: 4, lotNumber: `LA-${TAG}` }] } });
    ok(del, 'create delivery');
    fx.ops.push(del.data.id);
    ok(await validate(del.data, [{ lineId: del.data.lines[0].id, doneQuantity: 4 }]), 'validate delivery');
    const detail = (await api('GET', `/inventory/operations/${del.data.id}`, A)).data;
    const lineId = detail.lines[0].id;

    const forged = await api('POST', `/inventory/operations/${del.data.id}/return`, { ...A, body: { lines: [{ lineId, quantity: 4, lotNumber: `FORGED-${TAG}` }] } });
    if (forged.status < 300) fx.ops.push(forged.data.id);
    assert.equal(forged.status, 400, `forged lot: HTTP ${forged.status} ${msg(forged)}`);
    assert.match(msg(forged), /original lot/i);

    // The original lot, given or implied, is accepted and the stock goes back into it
    const same = await api('POST', `/inventory/operations/${del.data.id}/return`, { ...A, body: { lines: [{ lineId, quantity: 2, lotNumber: `LA-${TAG}` }] } });
    ok(same, 'return in the original lot');
    fx.ops.push(same.data.id);
    const implied = await api('POST', `/inventory/operations/${del.data.id}/return`, { ...A, body: { lines: [{ lineId, quantity: 2 }] } });
    ok(implied, 'return without a lot number');
    fx.ops.push(implied.data.id);
    const rd = (await api('GET', `/inventory/operations/${same.data.id}`, A)).data;
    ok(await validate(rd, [{ lineId: rd.lines[0].id, doneQuantity: 2 }]), 'validate the return');
    const lots = await prisma.lotSerial.findMany({ where: { productId: lotProduct.id }, select: { lotNumber: true } });
    assert.deepEqual(lots.map((l) => l.lotNumber), [`LA-${TAG}`], 'no other lot was created');
  });

  await t.test('L6 — operation date and landed cost date outside 2000-2100 are 400', async () => {
    for (const date of ['0001-01-01T00:00:00.000Z', '2999-01-01T00:00:00.000Z']) {
      const r = await api('POST', '/inventory/operations', { ...A, body: { type: 'RECEIPT', warehouseId: wh.id, destinationLocationId: stockLoc, scheduledDate: date, lines: [{ productId: product.id, uomId: pcs, plannedQuantity: 1 }] } });
      if (r.status < 300) fx.ops.push(r.data.id);
      assert.equal(r.status, 400, `scheduledDate ${date}: HTTP ${r.status} ${msg(r)}`);
    }
    const op = await receive(product.id, 1);
    const upd = await api('PUT', `/inventory/operations/${op.id}`, { ...A, body: { version: op.version, scheduledDate: '2999-01-01T00:00:00.000Z' } });
    assert.equal(upd.status, 400, `update scheduledDate: HTTP ${upd.status} ${msg(upd)}`);
    const okDate = await api('POST', '/inventory/operations', { ...A, body: { type: 'RECEIPT', warehouseId: wh.id, destinationLocationId: stockLoc, scheduledDate: '2030-06-15T00:00:00.000Z', lines: [{ productId: product.id, uomId: pcs, plannedQuantity: 1 }] } });
    ok(okDate, 'a date in range is accepted');
    fx.ops.push(okDate.data.id);

    const done = await receive(product.id, 2);
    ok(await validate(done), 'validate receipt');
    for (const date of ['0001-01-01', '2999-01-01']) {
      const c = await api('POST', '/inventory/landed-costs', { ...A, body: { date, operationIds: [done.id], lines: [{ productId: freight.id, name: 'Freight', amount: 10, splitMethod: 'EQUAL' }] } });
      if (c.status < 300) fx.costs.push(c.data.id);
      assert.equal(c.status, 400, `landed cost date ${date}: HTTP ${c.status} ${msg(c)}`);
    }
  });

  await t.test('L7 — lists page on request, the overview caps its cards, plain calls still return everything', async () => {
    // Several operation types and warehouses to page through
    const extra = [];
    for (let i = 0; i < 3; i++) {
      const w = await api('POST', '/inventory/warehouses', { ...A, body: { name: `IL pg ${i} ${TAG}`, code: `P${i}${TAG}`.slice(0, 8) } });
      ok(w, 'extra warehouse');
      fx.warehouses.push(w.data.id);
      extra.push(w.data);
    }
    // warehouses
    const all = await api('GET', '/inventory/warehouses', A);
    assert.ok(Array.isArray(all.data), 'without page or limit: the plain array');
    const p1 = await api('GET', `/inventory/warehouses?search=${encodeURIComponent(`IL pg`)}&page=1&limit=2`, A);
    ok(p1, 'warehouses page 1');
    assert.equal(p1.data.items.length, 2);
    assert.equal(p1.data.total, 3);
    assert.equal(p1.data.totalPages, 2);
    const p2 = await api('GET', `/inventory/warehouses?search=${encodeURIComponent(`IL pg`)}&page=2&limit=2`, A);
    assert.equal(p2.data.items.length, 1);
    assert.equal(new Set([...p1.data.items, ...p2.data.items].map((w) => w.id)).size, 3, 'pages do not overlap');
    assert.equal((await api('GET', '/inventory/warehouses?limit=201', A)).status, 400, 'limit is capped at 200');
    // locations: virtual and own
    const own = await api('GET', `/inventory/locations?warehouseId=${extra[0].id}&system=false&page=1&limit=50`, A);
    ok(own, 'locations page');
    assert.ok(own.data.items.length >= 1 && own.data.items.every((l) => !l.isSystem && l.warehouseId === extra[0].id));
    const virt = await api('GET', '/inventory/locations?system=true&page=1&limit=50', A);
    assert.ok(virt.data.items.length >= 1 && virt.data.items.every((l) => l.isSystem));
    assert.ok(Array.isArray((await api('GET', `/inventory/locations?warehouseId=${extra[0].id}`, A)).data), 'plain locations call is an array');
    // operation types
    const types = await api('GET', `/inventory/operation-types?warehouseId=${extra[0].id}&page=1&limit=2`, A);
    ok(types, 'operation types page');
    assert.ok(types.data.total >= 3 && types.data.items.length === 2);
    assert.ok(Array.isArray((await api('GET', `/inventory/operation-types?warehouseId=${extra[0].id}`, A)).data));
    // overview: the cards of a warehouse, capped, with the total
    const full = (await api('GET', `/inventory/overview?warehouseId=${extra[0].id}&limit=500`, A)).data;
    assert.ok(full.operationCardsTotal >= 3 && full.operationCards.length === full.operationCardsTotal);
    assert.ok(full.operationCards.every((c) => c.warehouseId === extra[0].id || c.warehouseId === null), 'only that warehouse (and company-wide) cards');
    const capped = (await api('GET', `/inventory/overview?warehouseId=${extra[0].id}&limit=2`, A)).data;
    assert.equal(capped.operationCards.length, 2);
    assert.equal(capped.operationCardsTotal, full.operationCardsTotal, 'the total does not depend on the limit');
    assert.equal(capped.pendingReceipts, full.pendingReceipts, 'tile counts cover everything');
    const defaults = (await api('GET', '/inventory/overview', A)).data;
    assert.ok(defaults.operationCards.length <= 60, `default cap: ${defaults.operationCards.length}`);
    assert.equal(defaults.operationCardsTotal >= defaults.operationCards.length, true);
    assert.equal((await api('GET', '/inventory/overview?limit=501', A)).status, 400);
  });

  await t.test('L8 — revaluation newValue overflow and query search >100 chars are 400, not 500', async () => {
    const rev = await api('POST', '/inventory/valuation/revaluations', {
      ...A,
      body: { productId: product.id, newValue: 1e15, reason: 'Over decimal column limit' },
    });
    assert.equal(rev.status, 400, `revaluation 1e15: HTTP ${rev.status} ${msg(rev)}`);

    const longSearch = 'a'.repeat(120);
    for (const path of ['/inventory/locations', '/inventory/lots', '/inventory/reordering-rules', '/inventory/scraps', '/inventory/operation-types']) {
      const r = await api('GET', `${path}?search=${longSearch}`, A);
      assert.equal(r.status, 400, `${path} long search: HTTP ${r.status} ${msg(r)}`);
    }
  });

  await t.test('L9 — deterministic scrap race (3x3 against stock 4 + concurrent autoValidate sequences)', async () => {
    const rp = await prisma.product.create({
      data: {
        tenantId: T,
        companyId: HQ,
        name: `RaceScrap ${TAG}`,
        internalReference: `RSCR-${TAG}`,
        productType: 'GOODS',
        baseUomId: pcs,
        purchasePrice: 1000,
        salePrice: 2000,
      },
    });
    fx.products.push(rp.id);
    const rec = await receive(rp.id, 4);
    ok(await validate(rec), 'seed 4 units for scrap race');

    const scraps = await Promise.all(
      [1, 2, 3].map((i) =>
        api('POST', '/inventory/scraps', {
          ...A,
          body: { productId: rp.id, sourceLocationId: stockLoc, uomId: pcs, quantity: 3, autoValidate: true, origin: `Race ${i}` },
        }),
      ),
    );
    const okCount = scraps.filter((r) => r.status >= 200 && r.status < 300).length;
    const err400 = scraps.filter((r) => r.status === 400).length;
    const err500 = scraps.filter((r) => r.status >= 500).length;
    assert.equal(err500, 0, `no 500s allowed on concurrent scrap: ${JSON.stringify(scraps.map((r) => ({ s: r.status, m: msg(r) })))}`);
    assert.equal(okCount, 1, `exactly 1 scrap of qty 3 should succeed against stock 4, got ${okCount}`);
    assert.equal(err400, 2, `remaining 2 scraps should fail with 400 Insufficient stock`);

    const bal = await api('GET', `/inventory/stock?productId=${rp.id}`, A);
    ok(bal, 'stock check after scrap race');
    assert.equal(Number(bal.data.items[0].onHand), 1, 'remaining stock must be exactly 1');
  });

  await t.test('L10 — concurrent StockLocation parent updates (A under B vs B under A) cannot create a cycle', async () => {
    const mkLoc = (code) =>
      api('POST', '/inventory/locations', {
        ...A,
        body: { name: `Cyc ${code} ${TAG}`, code, type: 'INTERNAL', warehouseId: wh.id, parentId: stockLoc },
      });
    const locA = await mkLoc(`CA${TAG}`.slice(0, 10));
    const locB = await mkLoc(`CB${TAG}`.slice(0, 10));
    ok(locA, 'locA');
    ok(locB, 'locB');

    const [u1, u2] = await Promise.all([
      api('PUT', `/inventory/locations/${locA.data.id}`, { ...A, body: { parentId: locB.data.id } }),
      api('PUT', `/inventory/locations/${locB.data.id}`, { ...A, body: { parentId: locA.data.id } }),
    ]);
    const wins = [u1, u2].filter((r) => r.status >= 200 && r.status < 300).length;
    assert.equal(wins, 1, `exactly 1 parent update must win, got ${u1.status}/${u2.status}`);
    const rows = await prisma.stockLocation.findMany({
      where: { id: { in: [locA.data.id, locB.data.id] } },
      select: { id: true, parentId: true },
    });
    assert.ok(!(rows[0].parentId === rows[1].id && rows[1].parentId === rows[0].id), 'no cycle in database');
  });
});
