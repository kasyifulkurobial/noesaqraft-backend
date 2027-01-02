// Master production schedule E2E: the plan, indirect demand, typed quantities, replenishment, permissions and company isolation.
//
// Runs against an API connected to an ISOLATED database:
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/mps.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) throw new Error('mps.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const ok = (r, m) => (assert.ok(r.status >= 200 && r.status < 300, `${m}: HTTP ${r.status} ${JSON.stringify(r.data)}`), r.data);

test('The periods and the arithmetic of the plan', () => {
  const { periodsOf, computePlan } = createRequire(import.meta.url)('../dist/modules/manufacturing/mps-plan.js');
  assert.deepEqual(periodsOf('WEEK', '2027-01-01')[0], { start: '2026-12-28', end: '2027-01-03' });
  assert.deepEqual(periodsOf('MONTH', '2028-01-31')[1], { start: '2028-02-01', end: '2028-02-29' });
  assert.deepEqual(periodsOf('YEAR', '2027-06-01').map((p) => p.start), ['2027-01-01', '2028-01-01', '2029-01-01']);
  assert.equal(periodsOf('DAY', '2028-02-29', 1)[0].start, '2027-02-28');
  assert.equal(periodsOf('DAY', '2027-01-01').length, 30);

  const zeros = () => new Array(30).fill(0);
  const none = { demand: zeros(), demandDone: zeros(), indirect: zeros(), indirectDone: zeros(), incoming: zeros(), incomingDone: zeros(), lastYear: zeros(), twoYearsAgo: zeros() };
  const base = { productId: 'p', warehouseId: 'w', safetyStock: 0, minToReplenish: 0, trigger: 'MANUAL', leadDays: 0, prepareDays: 0, isKit: false, precision: 1, onHand: 0, forecasts: [], children: [] };
  const days = periodsOf('DAY', '2027-01-01');
  // Listed component first on purpose: its demand is only known after the finished product was planned
  const plan = computePlan(
    [
      { ...base, id: 'part', minToReplenish: 50 },
      { ...base, id: 'made', leadDays: 3, children: [{ id: 'part', ratio: 0.3 }], forecasts: [{ day: '2027-01-10', forecast: 5, replenish: null, launched: false }, { day: '2027-01-02', forecast: 1, replenish: null, launched: false }] },
    ],
    () => none,
    days,
    '2027-01-01',
  );
  const part = plan.get('part');
  assert.equal(part[6].indirectDemand, 2, '5 x 0.3 = 1.5 is counted in whole units, three days before the 10th');
  assert.equal(part[0].indirectDemand, 1, 'what should have started yesterday is needed today');
  assert.equal(part[0].toReplenish, 50, 'the minimum quantity');
  assert.equal(part[6].toReplenish, 0, 'the minimum of the first day still covers it');
  assert.equal(part[6].forecastedStock, 47);
  assert.equal(plan.get('made')[1].isDue, true, 'inside the lead time');
  assert.equal(plan.get('made')[9].isDue, false);

  // 5 days to make it after 3 days of waiting for components: they are needed 5 days before, the order is due 8 days before
  const timed = computePlan(
    [
      { ...base, id: 'made', leadDays: 8, prepareDays: 3, children: [{ id: 'part', ratio: 1 }], forecasts: [{ day: '2027-01-20', forecast: 4, replenish: null, launched: false }] },
      { ...base, id: 'kit', isKit: true, children: [{ id: 'part', ratio: 2 }], forecasts: [{ day: '2027-01-02', forecast: 3, replenish: null, launched: false }] },
      { ...base, id: 'part' },
    ],
    () => none,
    days,
    '2027-01-01',
  );
  assert.deepEqual(timed.get('part').flatMap((c, i) => (c.indirectDemand ? [[i, c.indirectDemand]] : [])), [[1, 6], [14, 4]]);
  assert.equal(timed.get('kit').some((c) => c.isDue || c.isNext), false, 'a kit is never ordered');
});

test('Nusa ERP — Master production schedule', async (t) => {
  const ctx = {};
  t.after(() => prisma.$disconnect());
  const A = () => ({ token: ctx.admin });
  const plan = async (query = '') => ok(await api('GET', `/manufacturing/mps?scale=MONTH&search=${TAG}&limit=100${query}`, A()), 'plan');
  const of = (p, productId) => p.items.find((i) => i.productId === productId);
  const cells = (id, list) => api('PUT', `/manufacturing/mps/${id}/cells`, { ...A(), body: { scale: 'MONTH', cells: list } });
  const settings = { safetyStock: 0, minToReplenish: 0, trigger: 'MANUAL' };
  const schedule = async (productId, extra = {}) => ok(await api('POST', '/manufacturing/mps', { ...A(), body: { productId, warehouseId: ctx.wh, ...settings, ...extra } }), 'schedule');

  await t.test('01. Fixtures', async () => {
    const login = (await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data;
    ctx.admin = login.token;
    ctx.tenantId = login.session.tenant.id;
    ctx.companyId = login.session.activeCompany.id;
    for (const moduleId of ['contacts', 'products', 'inventory', 'invoicing', 'accounting', 'purchase', 'manufacturing']) {
      await prisma.moduleInstallation.upsert({ where: { tenantId_moduleId: { tenantId: ctx.tenantId, moduleId } }, update: { status: 'INSTALLED' }, create: { tenantId: ctx.tenantId, moduleId, installedVersion: '1.0.0', status: 'INSTALLED' } });
    }
    ctx.pcs = (await prisma.uom.findFirst({ where: { tenantId: ctx.tenantId, symbol: 'pcs' } })).id;
    const product = async (name, extra = {}) => (await prisma.product.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, name: `${name} ${TAG}`, internalReference: `MPS-${name}-${TAG}`, baseUomId: ctx.pcs, purchasePrice: 1000, ...extra } })).id;
    [ctx.table, ctx.top, ctx.leg, ctx.wood, ctx.kit, ctx.orphan] = await Promise.all(['Table', 'Top', 'Leg', 'Wood', 'Kit', 'Orphan'].map((n) => product(n)));
    ctx.service = await product('Service', { productType: 'SERVICE' });
    const wh = ok(await api('POST', '/inventory/warehouses', { ...A(), body: { name: `Plant ${TAG}`, code: `P${TAG}` } }), 'warehouse');
    ctx.wh = wh.id;
    ctx.loc = wh.stockLocationId;
    const scope = { tenantId: ctx.tenantId, companyId: ctx.companyId };
    ctx.vendor = (await prisma.contact.create({ data: { ...scope, name: `Supplier ${TAG}`, type: 'COMPANY', isVendor: true } })).id;
    await prisma.vendorProductPrice.createMany({ data: [ctx.leg, ctx.wood].map((productId) => ({ ...scope, vendorId: ctx.vendor, productId, uomId: ctx.pcs, unitPrice: 2500, leadTimeDays: 4 })) });
    const bom = async (code, productId, lines, extra = {}) => ok(await api('POST', '/manufacturing/boms', { ...A(), body: { code: `${code}-${TAG}`, productId, quantity: 1, uomId: ctx.pcs, lines: lines.map(([componentId, quantity]) => ({ componentId, quantity, uomId: ctx.pcs })), ...extra } }), `bom ${code}`).id;
    await bom('TOP', ctx.top, [[ctx.wood, 6]], { quantity: 2 });
    ctx.bom = await bom('TBL', ctx.table, [[ctx.top, 1], [ctx.leg, 4]]);
    await bom('KIT', ctx.kit, [[ctx.leg, 1]], { type: 'PHANTOM' });
  });

  await t.test('02. What may be scheduled', async () => {
    const add = (productId, extra = {}) => api('POST', '/manufacturing/mps', { ...A(), body: { productId, warehouseId: ctx.wh, ...settings, ...extra } });
    assert.equal((await add(ctx.service)).status, 400, 'a service');
    assert.equal((await add(ctx.leg, { bomId: ctx.bom })).status, 400, 'the recipe of another product');
    assert.equal((await add(ctx.leg, { safetyStock: -1 })).status, 400);
    ctx.tableId = (await schedule(ctx.table, { bomId: ctx.bom })).id;
    assert.equal((await add(ctx.table)).status, 409, 'twice in one warehouse');
    const p = await plan();
    assert.deepEqual(p.items.map((i) => i.productId).sort(), [ctx.table, ctx.top, ctx.leg].sort(), 'the components of the chosen recipe came along');
    assert.equal(of(p, ctx.table).method, 'MANUFACTURE');
    assert.equal(of(p, ctx.leg).method, 'BUY');
    assert.equal(of(p, ctx.leg).effectiveLeadDays, 4);
    assert.equal(of(p, ctx.leg).isComponent, true);
    assert.equal(p.counts.COMPONENTS, 2);
    ctx.legId = of(p, ctx.leg).id;
    // Not scheduled any more: the table looks through it to the wood
    assert.equal((await api('DELETE', `/manufacturing/mps/${of(p, ctx.top).id}`, A())).status, 204);
    ctx.woodId = (await schedule(ctx.wood)).id;
    ctx.periods = p.periods;
  });

  await t.test('03. Forecast, safety stock and the demand it makes for components', async () => {
    const [, m1, m2] = ctx.periods;
    const legs = ok(await api('PUT', `/manufacturing/mps/${ctx.legId}`, { ...A(), body: { ...settings, minToReplenish: 100, version: 1 } }), 'minimum');
    assert.equal((await api('PUT', `/manufacturing/mps/${ctx.legId}`, { ...A(), body: { ...settings, version: 1 } })).status, 409, 'an old version');
    assert.equal(legs.minToReplenish, 100);
    const saved = ok(await cells(ctx.tableId, [{ start: m1.start, forecast: 20 }, { start: m2.start, forecast: 10 }]), 'forecast');
    assert.deepEqual(saved.cells.slice(0, 3).map((c) => c.toReplenish), [0, 20, 10]);
    assert.equal(saved.cells[1].isNext, true);
    assert.equal(saved.cells[2].isNext, false);
    const p = await plan();
    const leg = of(p, ctx.leg).cells;
    assert.deepEqual(leg.slice(1, 3).map((c) => [c.indirectDemand, c.toReplenish, c.forecastedStock]), [[80, 100, 20], [40, 100, 80]], '4 per table, at least 100 at a time');
    assert.deepEqual(of(p, ctx.wood).cells.slice(1, 3).map((c) => c.indirectDemand), [60, 30], 'three per table, through the top that is not scheduled');

    // The same number in another scale, and less of it
    const year = ok(await api('GET', `/manufacturing/mps?scale=YEAR&search=${TAG}`, A()), 'year');
    assert.equal(of(year, ctx.table).cells.reduce((a, c) => a + c.forecast, 0), 30);
    assert.equal(ok(await cells(ctx.tableId, [{ start: m1.start, forecast: 15 }]), 'less').cells[1].forecast, 15);
    assert.equal(ok(await cells(ctx.tableId, [{ start: m1.start, forecast: 20 }]), 'more').cells[1].forecast, 20);
    assert.equal((await cells(ctx.tableId, [{ start: '2001-01-01', forecast: 1 }])).status, 400, 'a period that is over');
    assert.equal((await cells(ctx.tableId, [{ start: m1.start, forecast: -1 }])).status, 400);
  });

  await t.test('04. Two people typing at once do not add up', async () => {
    const at = ctx.periods[5].start;
    await Promise.all(Array.from({ length: 6 }, () => cells(ctx.tableId, [{ start: at, forecast: 7 }])));
    assert.equal(of(await plan(), ctx.table).cells[5].forecast, 7);
    ok(await cells(ctx.tableId, [{ start: at, forecast: 0 }]), 'cleared');
  });

  await t.test('05. A typed quantity replaces the computed one until it is reset', async () => {
    const at = ctx.periods[1].start;
    const typed = ok(await cells(ctx.tableId, [{ start: at, replenish: 50 }]), 'typed').cells;
    assert.deepEqual([typed[1].toReplenish, typed[1].isManual, typed[1].forecastedStock, typed[2].toReplenish], [50, true, 30, 0]);
    assert.equal(of(await plan(), ctx.leg).cells[1].indirectDemand, 200, 'the components follow');
    const zero = ok(await cells(ctx.tableId, [{ start: at, replenish: 0 }]), 'zero').cells;
    assert.deepEqual([zero[1].toReplenish, zero[1].isManual, zero[1].forecastedStock], [0, true, -20], 'zero is a choice too');
    const reset = ok(await cells(ctx.tableId, [{ start: at, replenish: null }]), 'reset').cells;
    assert.deepEqual([reset[1].toReplenish, reset[1].isManual, reset[1].forecast], [20, false, 20]);
  });

  await t.test('06. Replenishing makes a manufacturing order, and never twice', async () => {
    const run = () => api('POST', '/manufacturing/mps/replenish', { ...A(), body: { scale: 'MONTH', mode: 'NEXT', scheduleIds: [ctx.tableId] } });
    // Pressed twice at the same time: the second one sees the order of the first and goes on to the next month
    const results = (await Promise.all([run(), run()])).map((r) => ok(r, 'replenish'));
    const orders = await prisma.mrpProduction.findMany({ where: { productId: ctx.table }, orderBy: { scheduledDate: 'asc' } });
    assert.deepEqual(orders.map((o) => Number(o.quantity)), [20, 10]);
    assert.equal(results.flatMap((r) => r.documents).length, 2);
    assert.equal(orders[0].status, 'DRAFT');
    assert.equal(orders[0].origin, 'MPS');
    assert.equal(ok(await run(), 'nothing left').documents.length, 0);
    const p = await plan();
    const table = of(p, ctx.table).cells;
    assert.deepEqual([table[1].incoming, table[1].state, table[1].isNext], [20, 'LAUNCHED', false]);
    assert.equal(of(p, ctx.leg).cells[1].indirectActual, 80, 'what the order will use');
    const docs = ok(await api('GET', `/manufacturing/mps/${ctx.legId}/documents?scale=MONTH&start=${ctx.periods[1].start}&flow=INDIRECT`, A()), 'documents');
    assert.deepEqual(docs.map((d) => [d.kind, d.number, d.quantity]), [['MANUFACTURING_ORDER', orders[0].number, 80]]);
    // More is asked for afterwards: only the difference is ordered
    const more = ok(await cells(ctx.tableId, [{ start: ctx.periods[1].start, forecast: 25 }]), 'more').cells[1];
    assert.deepEqual([more.toReplenish, more.state], [25, 'TO_RELAUNCH']);
    assert.equal((await plan('&view=TOO_LOW')).total, 1);
    ok(await run(), 'the rest');
    assert.equal(Number((await prisma.mrpProduction.findFirst({ where: { productId: ctx.table }, orderBy: { createdAt: 'desc' } })).quantity), 5);
  });

  await t.test('07. Bought products share one request for quotation; a product without a source is reported', async () => {
    ctx.orphanId = (await schedule(ctx.orphan)).id;
    ok(await cells(ctx.orphanId, [{ start: ctx.periods[1].start, forecast: 3 }]), 'orphan forecast');
    const done = ok(await api('POST', '/manufacturing/mps/replenish', { ...A(), body: { scale: 'MONTH', mode: 'NEXT', scheduleIds: [ctx.legId, ctx.woodId, ctx.orphanId] } }), 'replenish');
    assert.deepEqual(done.documents.map((d) => d.kind), ['PURCHASE_ORDER']);
    assert.match(done.skipped[0].reason, /bill of materials, a vendor/);
    const po = await prisma.purchaseOrder.findUnique({ where: { id: done.documents[0].id }, include: { lines: true } });
    assert.equal(po.status, 'DRAFT');
    assert.equal(po.warehouseId, ctx.wh);
    assert.equal(po.expectedArrivalDate.toISOString().slice(0, 7), ctx.periods[1].start.slice(0, 7));
    assert.deepEqual(po.lines.map((l) => [l.productId, Number(l.quantity), Number(l.unitPrice)]).sort(), [[ctx.leg, 100, 2500], [ctx.wood, 75, 2500]].sort());
    let leg = of(await plan(), ctx.leg).cells[1];
    assert.deepEqual([leg.incoming, leg.state], [100, 'LAUNCHED']);
    // Confirmed, its receipt takes over from the request: counted once
    const detail = ok(await api('GET', `/purchase/orders/${po.id}`, A()), 'order');
    ok(await api('POST', `/purchase/orders/${po.id}/confirm`, { ...A(), body: { version: detail.version } }), 'confirm');
    for (let i = 0; i < 20 && !(await prisma.stockOperation.count({ where: { purchaseOrderId: po.id } })); i++) await new Promise((r) => setTimeout(r, 250));
    leg = of(await plan(), ctx.leg).cells[1];
    assert.equal(leg.incoming, 100);
    assert.equal(ok(await api('GET', `/manufacturing/mps/${ctx.legId}/documents?scale=MONTH&start=${ctx.periods[1].start}&flow=REPLENISHMENT`, A()), 'documents')[0].kind, 'TRANSFER');
  });

  await t.test('08. Stock, done and late moves of the current period', async () => {
    const op = async (type, quantity, validate, extra = {}) => {
      const o = ok(await api('POST', '/inventory/operations', { ...A(), body: { type, ...(type === 'RECEIPT' ? { destinationLocationId: ctx.loc } : { sourceLocationId: ctx.loc }), lines: [{ productId: ctx.orphan, uomId: ctx.pcs, plannedQuantity: quantity, doneQuantity: quantity }], ...extra } }), type);
      if (validate) ok(await api('POST', `/inventory/operations/${o.id}/validate`, { ...A(), body: { version: o.version } }), `validate ${type}`);
      return o;
    };
    await op('RECEIPT', 40, true);
    await op('DELIVERY', 12, true);
    const late = await op('DELIVERY', 5, false);
    await prisma.stockOperation.update({ where: { id: late.id }, data: { scheduledDate: new Date(Date.now() - 90 * 86_400_000) } });
    const count = ok(await api('POST', '/inventory/operations', { ...A(), body: { type: 'ADJUSTMENT', destinationLocationId: ctx.loc, adjustmentReason: 'COUNT_CORRECTION', lines: [{ productId: ctx.orphan, uomId: ctx.pcs, plannedQuantity: 0, countedQuantity: 30 }] } }), 'count');
    ok(await api('POST', `/inventory/operations/${count.id}/validate`, { ...A(), body: { version: count.version } }), 'validate count');
    const c = of(await plan(), ctx.orphan).cells[0];
    // 30 on hand, less the 40 received, plus the 12 delivered: what was there on the first day once the count is corrected
    assert.deepEqual([c.startingStock, c.incoming, c.actualDemand, c.availableToPromise], [2, 40, 17, 25]);
    assert.equal(c.state, 'TO_CORRECT');
    const docs = ok(await api('GET', `/manufacturing/mps/${ctx.orphanId}/documents?scale=MONTH&start=${ctx.periods[0].start}&flow=DEMAND`, A()), 'documents');
    assert.deepEqual(docs.map((d) => [d.quantity, d.isDone]).sort(), [[12, true], [5, false]].sort());
    assert.ok((await plan('&view=LOW_FORECAST')).items.some((i) => i.productId === ctx.orphan));

    await prisma.stockMovement.updateMany({ where: { productId: ctx.orphan, operation: { type: 'DELIVERY' } }, data: { effectiveAt: new Date(new Date(`${ctx.periods[0].start}T05:00:00Z`).setUTCFullYear(Number(ctx.periods[0].start.slice(0, 4)) - 1)) } });
    assert.equal(of(await plan(), ctx.orphan).cells[0].lastYear, 12);
  });

  await t.test('09. A transfer from the warehouse that restocks this one', async () => {
    const from = ok(await api('POST', '/inventory/warehouses', { ...A(), body: { name: `Hub ${TAG}`, code: `H${TAG}` } }), 'hub');
    await prisma.warehouse.update({ where: { id: ctx.wh }, data: { resupplyFromIds: [from.id] } });
    ok(await cells(ctx.orphanId, [{ start: ctx.periods[1].start, forecast: 90 }]), 'forecast');
    const done = ok(await api('POST', '/manufacturing/mps/replenish', { ...A(), body: { scale: 'MONTH', mode: 'NEXT', scheduleIds: [ctx.orphanId] } }), 'replenish');
    assert.deepEqual([done.documents.map((d) => d.kind), done.skipped], [['TRANSFER'], []]);
    const c = of(await plan(), ctx.orphan).cells[1];
    assert.deepEqual([c.incoming, c.toReplenish, c.state], [c.toReplenish, c.toReplenish, 'LAUNCHED'], 'arrives in the month it was planned for');
  });

  await t.test('10. Only planned, or ordered by the scheduler', async () => {
    const wood = of(await plan(), ctx.wood);
    const never = ok(await api('PUT', `/manufacturing/mps/${ctx.woodId}`, { ...A(), body: { ...settings, trigger: 'NEVER', safetyStock: 500, version: wood.version } }), 'never');
    assert.equal(never.cells.some((c) => c.isDue || c.isNext), false);
    assert.equal(ok(await api('POST', '/manufacturing/mps/replenish', { ...A(), body: { scale: 'MONTH', mode: 'DUE', scheduleIds: [ctx.woodId] } }), 'replenish').documents.length, 0);
    assert.equal((await plan('&trigger=NEVER')).total, 1);
    // The API of this suite runs the scheduler every few seconds (MPS_REPLENISH_INTERVAL_MINUTES)
    if (!process.env.MPS_REPLENISH_INTERVAL_MINUTES) return;
    const before = await prisma.purchaseOrderLine.count({ where: { productId: ctx.wood } });
    ok(await api('PUT', `/manufacturing/mps/${ctx.woodId}`, { ...A(), body: { ...settings, trigger: 'AUTOMATIC', safetyStock: 500, version: never.version } }), 'automatic');
    await new Promise((r) => setTimeout(r, 9000));
    assert.equal((await prisma.purchaseOrderLine.count({ where: { productId: ctx.wood } })) - before, 1, 'ordered once over several runs');
  });

  await t.test('10a. A kit is planned through its components', async () => {
    const wh = ok(await api('POST', '/inventory/warehouses', { ...A(), body: { name: `Kits ${TAG}`, code: `K${TAG}` } }), 'warehouse').id;
    ctx.wh2 = wh;
    const here = async () => plan(`&warehouseId=${wh}`);
    const kit = await schedule(ctx.kit, { warehouseId: wh });
    let p = await here();
    assert.deepEqual(p.items.map((i) => i.productId).sort(), [ctx.kit, ctx.leg].sort(), 'its components came along');
    assert.deepEqual([kit.method, kit.effectiveLeadDays], ['KIT', 0]);
    ok(await cells(kit.id, [{ start: ctx.periods[2].start, forecast: 12 }]), 'forecast');
    const leg = of(await here(), ctx.leg);
    assert.equal(leg.cells[2].indirectDemand, 12);
    const r = ok(await api('POST', '/manufacturing/mps/replenish', { ...A(), body: { scale: 'MONTH', mode: 'NEXT', scheduleIds: [kit.id] } }), 'replenish');
    assert.deepEqual(r, { documents: [], skipped: [] }, 'nothing to order for the kit itself');
    const refused = await api('DELETE', `/manufacturing/mps/${leg.id}`, A());
    assert.equal(refused.status, 400);
    assert.match(refused.data.message, /part of the scheduled kit/);
    assert.equal((await api('DELETE', `/manufacturing/mps/${kit.id}`, A())).status, 204);
    ctx.leg2 = leg.id;
  });

  await t.test('10b. The lead times of the recipe', async () => {
    const product = (await prisma.product.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, name: `Cabinet ${TAG}`, internalReference: `MPS-Cab-${TAG}`, baseUomId: ctx.pcs, purchasePrice: 1000 } })).id;
    const body = (extra) => ({ code: `CAB-${TAG}`, productId: product, quantity: 1, uomId: ctx.pcs, lines: [{ componentId: ctx.leg, quantity: 2, uomId: ctx.pcs }], ...extra });
    assert.equal((await api('POST', '/manufacturing/boms', { ...A(), body: body({ type: 'PHANTOM', produceDays: 5 }) })).status, 400, 'a kit is not produced');
    assert.equal(ok(await api('GET', `/manufacturing/boms/preparation-days?componentIds=${ctx.leg},${ctx.top}`, A()), 'days').days, 4, 'the slowest component');
    const bom = ok(await api('POST', '/manufacturing/boms', { ...A(), body: body({ produceDays: 5, prepareDays: 4 }) }), 'bom');
    assert.deepEqual([bom.produceDays, bom.prepareDays], [5, 4]);
    const s = await schedule(product, { warehouseId: ctx.wh2, bomId: bom.id });
    assert.equal(s.effectiveLeadDays, 9);
    const byDay = async (productId) => of(ok(await api('GET', `/manufacturing/mps?scale=DAY&search=${TAG}&limit=100&warehouseId=${ctx.wh2}`, A()), 'by day'), productId).cells;
    assert.equal((await byDay(product)).length, 30);
    const day = (n) => new Date(Date.now() + 7 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
    ok(await api('PUT', `/manufacturing/mps/${s.id}/cells`, { ...A(), body: { scale: 'DAY', cells: [{ start: day(20), forecast: 3 }] } }), 'forecast');
    assert.deepEqual((await byDay(ctx.leg)).flatMap((c, i) => (c.indirectDemand ? [[i, c.indirectDemand]] : [])), [[15, 6]], 'needed when the production starts');
  });

  await t.test('10c. Alternative requests for quotation are counted once', async () => {
    const vendor2 = (await prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, name: `Second ${TAG}`, type: 'COMPANY', isVendor: true } })).id;
    const expected = ctx.periods[1].start;
    const rfq = ok(await api('POST', '/purchase/orders', { ...A(), body: { vendorId: ctx.vendor, warehouseId: ctx.wh2, expectedArrivalDate: expected, lines: [{ productId: ctx.leg, description: 'Leg', quantity: 50, uomId: ctx.pcs, unitPrice: 10 }] } }), 'rfq');
    const other = ok(await api('POST', '/purchase/alternatives', { ...A(), body: { sourceRfqId: rfq.id, targetVendorId: vendor2 } }), 'alternative');
    const incoming = async () => of(await plan(`&warehouseId=${ctx.wh2}`), ctx.leg).cells[1].incoming;
    assert.equal(await incoming(), 50, 'one of the two vendors will deliver');
    ok(await api('POST', `/purchase/orders/${other.id}/confirm`, { ...A(), body: { version: other.version } }), 'confirm the second');
    for (let i = 0; i < 40 && !(await prisma.stockOperation.count({ where: { purchaseOrderId: other.id } })); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(await incoming(), 50, 'the receipt counts, the other request does not');
  });

  await t.test('11. Permissions and other companies', async () => {
    assert.equal((await api('GET', '/manufacturing/mps')).status, 401);
    const { passwordHash } = await prisma.user.findFirstOrThrow({ where: { email: 'staff@nusa.erp' } });
    const userWith = async (name, codes) => {
      const email = `${name}-${TAG}@nusa.erp`.toLowerCase();
      const user = await prisma.user.create({ data: { tenantId: ctx.tenantId, email, passwordHash, fullName: name } });
      const role = await prisma.role.create({ data: { tenantId: ctx.tenantId, code: `${name}_${TAG}`, name } });
      const permissions = await prisma.permission.findMany({ where: { tenantId: ctx.tenantId, code: { in: codes } } });
      assert.equal(permissions.length, codes.length);
      await prisma.rolePermission.createMany({ data: permissions.map((p) => ({ roleId: role.id, permissionId: p.id })) });
      const membership = await prisma.membership.create({ data: { tenantId: ctx.tenantId, userId: user.id, companyId: ctx.companyId, isDefault: true } });
      await prisma.membershipRole.create({ data: { membershipId: membership.id, roleId: role.id } });
      return { token: ok(await api('POST', '/auth/login', { body: { email, password: 'Staff123!' } }), 'login').token };
    };
    const [viewer, planner] = [await userWith('viewer', ['manufacturing.read']), await userWith('planner', ['manufacturing.read', 'manufacturing.orders.manage'])];
    const typing = { scale: 'MONTH', cells: [{ start: ctx.periods[4].start, forecast: 11 }] };
    const order = { scale: 'MONTH', mode: 'NEXT', scheduleIds: [ctx.legId] };
    ok(await api('GET', '/manufacturing/mps', viewer), 'a viewer reads the plan');
    assert.equal((await api('PUT', `/manufacturing/mps/${ctx.tableId}/cells`, { ...viewer, body: typing })).status, 403);
    assert.equal((await api('POST', '/manufacturing/mps/replenish', { ...viewer, body: order })).status, 403);
    ok(await api('PUT', `/manufacturing/mps/${ctx.tableId}/cells`, { ...planner, body: typing }), 'a planner plans');
    const refused = ok(await api('POST', '/manufacturing/mps/replenish', { ...planner, body: order }), 'replenish');
    assert.deepEqual(refused.documents, []);
    assert.match(refused.skipped[0].reason, /purchase/, 'buying needs the purchase permission');
    const other = await prisma.company.create({ data: { tenantId: ctx.tenantId, name: `Other ${TAG}`, code: `O${TAG}` } });
    const scope = { tenantId: ctx.tenantId, companyId: other.id };
    const product = await prisma.product.create({ data: { ...scope, name: `Foreign ${TAG}`, baseUomId: ctx.pcs } });
    const warehouse = await prisma.warehouse.create({ data: { ...scope, name: 'Foreign', code: 'FW' } });
    const foreign = await prisma.mpsSchedule.create({ data: { ...scope, productId: product.id, warehouseId: warehouse.id } });
    assert.ok(!(await plan()).items.some((i) => i.id === foreign.id));
    assert.equal((await api('GET', `/manufacturing/mps/${foreign.id}`, A())).status, 404);
    assert.equal((await api('DELETE', `/manufacturing/mps/${foreign.id}`, A())).status, 404);
    assert.equal((await cells(foreign.id, [{ start: ctx.periods[1].start, forecast: 1 }])).status, 404);
    assert.equal((await api('POST', '/manufacturing/mps', { ...A(), body: { productId: product.id, warehouseId: ctx.wh, ...settings } })).status, 404);
    assert.equal((await api('POST', '/manufacturing/mps', { ...A(), body: { productId: ctx.wood, warehouseId: warehouse.id, ...settings } })).status, 400);
  });
});
