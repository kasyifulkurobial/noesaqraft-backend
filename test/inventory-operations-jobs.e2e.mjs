// Inventory operations as in Odoo 19 (stock, stock_picking_batch, stock_delivery): urgent transfers and their carrier, shipping policy,
// batches, waves, automatic batches, restocking from another warehouse, ordering scrapped goods again.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/inventory-operations-jobs.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) throw new Error('inventory-operations-jobs.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');

const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-4).toUpperCase();

let token;
async function api(method, path, body) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const ok = async (...args) => {
  const r = await api(...args);
  assert.ok(r.status >= 200 && r.status < 300, `${args[0]} ${args[1]}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};
const refused = async (pattern, ...args) => {
  const r = await api(...args);
  assert.equal(r.status, 400, `${args[0]} ${args[1]}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
  assert.match(JSON.stringify(r.data), pattern);
};

// Leaves its products, warehouses and documents behind: run it on a throw-away database
test('Inventory operations and jobs', async (t) => {
  const ctx = {};
  t.after(() => prisma.$disconnect());
  const product = (suffix, extra = {}) =>
    prisma.product.create({ data: { tenantId: ctx.tenantId, companyId: ctx.hq, name: `Barang Job ${suffix} ${TAG}`, internalReference: `JOB-${TAG}-${suffix}`, productType: 'GOODS', baseUomId: ctx.pcs, salePrice: 2000, purchasePrice: 1000, ...extra } });
  const line = (p, plannedQuantity) => ({ productId: p.id, uomId: ctx.pcs, plannedQuantity });
  const get = (id) => ok('GET', `/inventory/operations/${id}`);
  const validate = (op, body = {}) => ok('POST', `/inventory/operations/${op.id}/validate`, { version: op.version, ...body });
  const receive = async (wh, lines, lots) => {
    const r = await ok('POST', '/inventory/operations', { type: 'RECEIPT', warehouseId: wh.id, destinationLocationId: wh.stockLocationId, lines });
    return validate(r, lots ? { lines: r.lines.map((l, i) => ({ lineId: l.id, doneQuantity: Number(l.plannedQuantity), lotNumber: lots[i] })) } : {});
  };
  const delivery = (lines, extra = {}) => ok('POST', '/inventory/operations', { type: 'DELIVERY', warehouseId: ctx.wh.id, sourceLocationId: ctx.wh.stockLocationId, lines, ...extra });
  const ready = async (op) => ok('POST', `/inventory/operations/${op.id}/ready`, { version: op.version });
  const batch = (body) => ok('POST', '/inventory/batches', body);

  await t.test('0. Setup', async () => {
    const login = await ok('POST', '/auth/login', { email: 'admin@nusa.erp', password: 'Admin123!' });
    token = login.token;
    ctx.tenantId = login.session.tenant.id;
    ctx.userId = login.session.user.id;
    ctx.hq = login.session.activeCompany.id;
    for (const moduleId of ['products', 'contacts', 'sales', 'inventory']) {
      await prisma.moduleInstallation.upsert({ where: { tenantId_moduleId: { tenantId: ctx.tenantId, moduleId } }, create: { tenantId: ctx.tenantId, moduleId, status: 'INSTALLED', installedVersion: '1.0.0' }, update: { status: 'INSTALLED' } });
    }
    ctx.pcs = (await prisma.uom.findFirstOrThrow({ where: { tenantId: ctx.tenantId, symbol: 'pcs' } })).id;
    ctx.main = await ok('POST', '/inventory/warehouses', { name: `Gudang Pusat ${TAG}`, code: `P${TAG}` });
    ctx.wh = await ok('POST', '/inventory/warehouses', { name: `Gudang Cabang ${TAG}`, code: `C${TAG}`, resupplyFromIds: [ctx.main.id] });
    const types = await ok('GET', `/inventory/operation-types?warehouseId=${ctx.wh.id}`);
    ctx.deliveryType = types.find((x) => x.type === 'DELIVERY' && x.warehouseId === ctx.wh.id);
  });

  await t.test('1. Urgent, deadline, responsible, carrier: also after the delivery is done, not once cancelled', async () => {
    const p = await product('INFO');
    await receive(ctx.wh, [line(p, 10)]);
    const carrier = await prisma.deliveryCarrier.create({ data: { tenantId: ctx.tenantId, companyId: ctx.hq, name: `Kurir ${TAG}`, productId: (await product('KURIR', { productType: 'SERVICE' })).id, trackingUrl: 'https://track.example/<shipmenttrackingnumber>' } });
    const op = await delivery([line(p, 2)], { isUrgent: true, responsibleId: ctx.userId, origin: 'PO pelanggan 7' });
    assert.deepEqual([op.isUrgent, op.responsibleId, op.origin], [true, ctx.userId, 'PO pelanggan 7']);
    const listed = (await ok('GET', `/inventory/operations?urgent=true&mine=true&search=${encodeURIComponent('PO pelanggan 7')}&page=1&limit=20`)).items;
    assert.deepEqual(listed.map((o) => o.id), [op.id]);
    const { operation } = await validate(op);
    const done = operation ?? (await get(op.id));
    const info = await ok('PUT', `/inventory/operations/${op.id}/info`, { version: done.version, trackingReference: 'RESI 1/2', shippingWeight: 3.5, carrierId: carrier.id });
    assert.deepEqual([info.status, info.trackingReference, Number(info.shippingWeight)], ['DONE', 'RESI 1/2', 3.5]);
    assert.equal(info.trackingUrl, 'https://track.example/RESI%201%2F2');
    assert.equal((await api('PUT', `/inventory/operations/${op.id}/info`, { version: done.version, isUrgent: false })).status, 409, 'an old version is refused');
    await refused(/.+/, 'PUT', `/inventory/operations/${op.id}/info`, { version: info.version, carrierId: '00000000-0000-4000-8000-000000000000' });
    const other = await delivery([line(p, 1)]);
    const cancelled = await ok('POST', `/inventory/operations/${other.id}/cancel`, { version: other.version, reason: 'batal' });
    await refused(/cancelled/, 'PUT', `/inventory/operations/${other.id}/info`, { version: (cancelled.version ?? (await get(other.id)).version), isUrgent: true });
  });

  await t.test('2. "All at once" refuses a part delivery, the document can overrule its type', async () => {
    const p = await product('ONE');
    await receive(ctx.wh, [line(p, 10)]);
    await ok('PUT', `/inventory/operation-types/${ctx.deliveryType.id}`, { shippingPolicy: 'ONE' });
    const op = await delivery([line(p, 4)]);
    assert.equal(op.effectiveShippingPolicy, 'ONE');
    const part = { lines: [{ lineId: op.lines[0].id, doneQuantity: 1 }], createBackorder: true };
    await refused(/ships everything at once/, 'POST', `/inventory/operations/${op.id}/validate`, { version: op.version, ...part });
    const direct = await ok('PUT', `/inventory/operations/${op.id}/info`, { version: op.version, shippingPolicy: 'DIRECT', isUrgent: true });
    const res = await validate(direct, part);
    const back = await get(res.backorder.id);
    assert.deepEqual([Number(back.lines[0].plannedQuantity), back.isUrgent, back.shippingPolicy], [3, true, 'DIRECT'], 'the backorder takes the choices over');
    await ok('PUT', `/inventory/operation-types/${ctx.deliveryType.id}`, { shippingPolicy: 'DIRECT' });
  });

  await t.test('3. Batch: one that fails does not hold back the others', async () => {
    const [p, none] = [await product('BAT'), await product('NONE')];
    await receive(ctx.wh, [line(p, 10)]);
    const [a, b, c] = [await delivery([line(p, 2)]), await delivery([line(none, 1)]), await delivery([line(p, 3)])];
    const incoming = await ok('POST', '/inventory/operations', { type: 'RECEIPT', warehouseId: ctx.wh.id, destinationLocationId: ctx.wh.stockLocationId, lines: [line(p, 1)] });
    await refused(/same kind/, 'POST', '/inventory/batches', { operationIds: [a.id, incoming.id] });
    const made = await batch({ operationIds: [a.id, b.id], responsibleId: ctx.userId });
    assert.match(made.documentNumber, /^BATCH\/\d{4}\/\d{5}$/);
    assert.deepEqual([made.status, made.transferCount, (await get(a.id)).responsibleId], ['DRAFT', 2, ctx.userId]);
    await refused(/already in BATCH/, 'POST', '/inventory/batches', { operationIds: [a.id] });
    const grown = await ok('POST', `/inventory/batches/${made.id}/transfers`, { operationIds: [c.id] });
    assert.equal(grown.products.find((x) => x.productId === p.id).quantity, '5', 'the same product is picked once');
    await ok('POST', `/inventory/batches/${made.id}/confirm`);
    const { batch: after, results } = await ok('POST', `/inventory/batches/${made.id}/validate`, {});
    assert.deepEqual(Object.fromEntries(results.map((r) => [r.operationId, r.ok])), { [a.id]: true, [b.id]: false, [c.id]: true });
    assert.ok(results.find((r) => !r.ok).message);
    assert.deepEqual([after.status, after.doneCount], ['IN_PROGRESS', 2]);
    const left = await get(b.id);
    await ok('POST', `/inventory/operations/${b.id}/cancel`, { version: left.version, reason: 'tidak ada stok' });
    assert.equal((await ok('GET', `/inventory/batches/${made.id}`)).status, 'DONE', 'closed with its last transfer');
    await refused(/already done/, 'POST', `/inventory/batches/${made.id}/cancel`);
  });

  await t.test('4. Wave: chosen lines leave their transfer together with their reservation', async () => {
    const [p, q] = [await product('WA'), await product('WB')];
    await receive(ctx.wh, [line(p, 10), line(q, 10)]);
    const a = await ready(await delivery([line(p, 2), line(q, 3)]));
    const b = await ready(await delivery([line(p, 4)]));
    const lines = await ok('GET', `/inventory/batches/wave-lines?type=DELIVERY&warehouseId=${ctx.wh.id}&search=JOB-${TAG}-WA`);
    assert.equal(lines.length, 2);
    const wave = await batch({ lineIds: lines.map((l) => l.lineId) });
    assert.match(wave.documentNumber, /^WAVE\//);
    assert.deepEqual([wave.isWave, wave.transferCount, wave.products.length, wave.products[0].quantity], [true, 2, 1, '6']);
    const [rest, whole] = [await get(a.id), await get(b.id)];
    assert.deepEqual([rest.status, rest.lines.length, rest.lines[0].productId, rest.batchId], ['READY', 1, q.id, null]);
    assert.equal(whole.batchId, wave.id, 'a transfer that is taken as a whole is not split');
    const { results } = await ok('POST', `/inventory/batches/${wave.id}/validate`, {});
    assert.ok(results.every((r) => r.ok), JSON.stringify(results));
    await validate(rest);
    const stock = await ok('GET', `/inventory/stock?groupBy=warehouse&warehouseId=${ctx.wh.id}&search=JOB-${TAG}-W&page=1&limit=20`);
    assert.deepEqual(stock.items.map((s) => [Number(s.onHand ?? s.quantityOnHand ?? s.quantity), Number(s.reserved ?? s.quantityReserved ?? 0)]).sort(), [[4, 0], [7, 0]]);
  });

  await t.test('5. Automatic batches: same contact together, no more than the limit', async () => {
    const p = await product('AUTO');
    await receive(ctx.wh, [line(p, 50)]);
    const [x, y] = await Promise.all(['X', 'Y'].map((n) => prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.hq, name: `Pelanggan ${n} ${TAG}`, type: 'COMPANY', isCustomer: true } })));
    await ok('PUT', `/inventory/operation-types/${ctx.deliveryType.id}`, { autoBatch: true, batchGroupBy: ['PARTNER'], batchMaxTransfers: 2 });
    const made = [];
    for (const c of [x, x, y, x]) made.push(await ready(await delivery([line(p, 1)], { partnerId: c.id })));
    const at = [];
    for (const o of made) at.push((await get(o.id)).batchId);
    assert.ok(at.every(Boolean));
    assert.equal(at[0], at[1]);
    assert.equal(new Set(at).size, 3, 'another contact and the one over the limit get their own batch');
    await ok('PUT', `/inventory/operation-types/${ctx.deliveryType.id}`, { autoBatch: false });
  });

  await t.test('6. A rule restocks from another warehouse, lot by lot', async () => {
    const p = await product('SUP', { trackingMethod: 'LOT' });
    await receive(ctx.main, [line(p, 3), line(p, 20)], [`L1-${TAG}`, `L2-${TAG}`]);
    const rule = { productId: p.id, locationId: ctx.wh.stockLocationId, minQuantity: 5, maxQuantity: 10 };
    const third = await ok('POST', '/inventory/warehouses', { name: `Gudang Lain ${TAG}`, code: `L${TAG}` });
    await refused(/Resupply from/, 'POST', '/inventory/reordering-rules', { ...rule, resupplyWarehouseId: third.id });
    await refused(/.+/, 'PUT', `/inventory/warehouses/${ctx.wh.id}`, { resupplyFromIds: [ctx.wh.id] });
    const made = await ok('POST', '/inventory/reordering-rules', { ...rule, resupplyWarehouseId: ctx.main.id });
    await refused(/.+/, 'PUT', `/inventory/warehouses/${ctx.wh.id}`, { resupplyFromIds: [] });
    const need = async () => (await ok('GET', '/inventory/replenishment')).find((s) => s.ruleId === made.id);
    assert.deepEqual([(await need()).resupplyWarehouseCode, Number((await need()).resupplyAvailable), Number((await need()).toOrderQuantity)], [`P${TAG}`, 23, 10]);
    const run = await ok('POST', '/inventory/replenishment/order', { items: [{ ruleId: made.id }] });
    assert.deepEqual([run.generatedRfqs.length, run.generatedTransfers.length], [0, 1]);
    assert.equal(await need(), undefined, 'what is on its way counts');
    const out = await get(run.generatedTransfers[0].operationId);
    assert.equal(out.status, 'READY');
    await validate(out);
    const incoming = await prisma.stockOperation.findFirstOrThrow({ where: { chainedPredecessorId: out.id } });
    const into = await get(incoming.id);
    assert.equal(into.status, 'READY', 'the second step follows by itself');
    assert.equal(into.lines.reduce((n, l) => n + Number(l.plannedQuantity), 0), 10);
    assert.deepEqual(into.lines.map((l) => l.lotNumberSnapshot).sort(), [`L1-${TAG}`, `L2-${TAG}`], 'both lots arrive');
    await validate(into);
    const at = async (wh) => Number((await ok('GET', `/inventory/stock?groupBy=warehouse&warehouseId=${wh.id}&productId=${p.id}&page=1&limit=5`)).items.reduce((n, s) => n + Number(s.onHand ?? s.quantityOnHand ?? s.quantity), 0));
    assert.deepEqual([await at(ctx.main), await at(ctx.wh)], [13, 10]);
  });

  await t.test('7. Scrap orders the goods again through the rule, and says so when there is none', async () => {
    const [p, lone] = [await product('SCR'), await product('SCR2')];
    await receive(ctx.main, [line(p, 20)]);
    await receive(ctx.wh, [line(p, 5), line(lone, 5)]);
    await ok('POST', '/inventory/reordering-rules', { productId: p.id, locationId: ctx.wh.stockLocationId, minQuantity: 1, maxQuantity: 5, resupplyWarehouseId: ctx.main.id });
    const scrap = async (x) => {
      const s = await ok('POST', '/inventory/scraps', { productId: x.id, sourceLocationId: ctx.wh.stockLocationId, quantity: 2, shouldReplenish: true });
      return ok('POST', `/inventory/scraps/${s.id}/validate`, {});
    };
    const done = await scrap(p);
    assert.match(done.replenishment, /^Ordered again with /);
    const number = done.replenishment.replace('Ordered again with ', '');
    const op = await prisma.stockOperation.findFirstOrThrow({ where: { companyId: ctx.hq, documentNumber: number }, include: { lines: true } });
    assert.equal(Number(op.lines[0].plannedQuantity), 2);
    assert.match((await scrap(lone)).replenishment, /no reordering rule/);
  });

  await t.test('8. Quantities for a product list, the batches on the overview card, and who may do what', async () => {
    const template = await prisma.productTemplate.create({ data: { tenantId: ctx.tenantId, companyId: ctx.hq, name: `Induk ${TAG}`, skuPrefix: `IND${TAG}`, baseUomId: ctx.pcs } });
    const [red, blue] = [await product('RED', { templateId: template.id }), await product('BLUE', { templateId: template.id })];
    await receive(ctx.wh, [line(red, 7), line(blue, 2)]);
    await ok('POST', '/inventory/operations', { type: 'RECEIPT', warehouseId: ctx.wh.id, destinationLocationId: ctx.wh.stockLocationId, lines: [line(blue, 4)] });
    const out = await delivery([line(red, 1)]);
    const q = async (grouped) => (await ok('GET', `/inventory/products/quantities?ids=${red.id},${blue.id}&grouped=${grouped}`)).map((r) => [r.productId === red.id ? 'red' : 'blue', Number(r.onHand), Number(r.forecasted)]).sort();
    assert.deepEqual(await q(false), [['blue', 2, 6], ['red', 7, 6]]);
    assert.deepEqual(await q(true), [['blue', 9, 12], ['red', 9, 12]]);
    await batch({ operationIds: [out.id] });
    const card = (await ok('GET', `/inventory/overview?warehouseId=${ctx.wh.id}`)).operationCards.find((c) => c.type === 'DELIVERY');
    assert.ok(card.batchesCount >= 1);
    assert.ok((await ok('GET', '/inventory/users')).some((u) => u.id === ctx.userId));

    const owner = token;
    const member = await prisma.membership.findFirstOrThrow({ where: { user: { email: 'staff@nusa.erp' } }, include: { roles: true } });
    const read = await prisma.permission.findFirstOrThrow({ where: { code: 'inventory.read' } });
    const role = await prisma.role.create({ data: { tenantId: ctx.tenantId, code: `gudang-lihat-${TAG}`, name: `Gudang lihat ${TAG}`, permissions: { create: { permissionId: read.id } } } });
    const seat = await prisma.membership.upsert({ where: { userId_companyId: { userId: member.userId, companyId: ctx.hq } }, create: { tenantId: ctx.tenantId, userId: member.userId, companyId: ctx.hq, roles: { create: { roleId: role.id } } }, update: { roles: { deleteMany: {}, create: { roleId: role.id } } } });
    assert.ok(seat.id);
    const login = await ok('POST', '/auth/login', { email: 'staff@nusa.erp', password: 'Staff123!' });
    token = login.token;
    if (login.session.activeCompany.id !== ctx.hq) token = (await ok('POST', '/auth/switch-company', { companyId: ctx.hq })).token ?? token;
    const list = await ok('GET', '/inventory/batches?page=1&limit=5');
    assert.ok(list.total >= 1, 'reading is allowed');
    for (const [method, path, body] of [['POST', '/inventory/batches', { operationIds: [out.id] }], ['POST', `/inventory/batches/${list.items[0].id}/validate`, {}], ['PUT', `/inventory/operations/${out.id}/info`, { version: 1, isUrgent: true }]]) {
      assert.equal((await api(method, path, body)).status, 403, `${method} ${path}`);
    }
    token = owner;
  });

  await t.test('9. A draft scrap can be corrected, a validated one cannot', async () => {
    const p = await product('SCU');
    await receive(ctx.wh, [line(p, 5)]);
    const body = { productId: p.id, sourceLocationId: ctx.wh.stockLocationId, quantity: 2 };
    const made = await ok('POST', '/inventory/scraps', body);
    const changed = await ok('PUT', `/inventory/scraps/${made.id}`, { ...body, quantity: 3, reason: 'Pecah' });
    assert.deepEqual([changed.scrapNumber, Number(changed.quantity), changed.reason, changed.status], [made.scrapNumber, 3, 'Pecah', 'DRAFT']);
    await ok('POST', `/inventory/scraps/${made.id}/validate`, {});
    assert.ok([400, 409].includes((await api('PUT', `/inventory/scraps/${made.id}`, { ...body, quantity: 1 })).status));
    const [stock] = await ok('GET', `/inventory/products/quantities?ids=${p.id}`);
    assert.equal(Number(stock.onHand), 2);
  });

  await t.test('10. Product: lead time plans the delivery, instructions reach the transfer and its slip', async () => {
    const made = await ok('POST', '/products', { name: `Barang Lead ${TAG}`, productType: 'GOODS', baseUomId: ctx.pcs, salePrice: 1000, responsibleId: ctx.userId, customerLeadDays: 6, deliveryNote: 'Jangan dibalik', receiptNote: 'Cek segel' });
    const read = await ok('GET', `/products/${made.id}`);
    assert.deepEqual([read.responsibleId, read.customerLeadDays, read.deliveryNote, read.transferNote], [ctx.userId, 6, 'Jangan dibalik', null]);
    assert.ok(read.responsibleName);
    await refused(/active user/, 'PATCH', `/products/${made.id}`, { responsibleId: '00000000-0000-4000-8000-000000000000' });

    const customer = await prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.hq, name: `Pelanggan ${TAG}`, isCustomer: true } });
    const deliveryOf = async (extra) => {
      const so = await ok('POST', '/sales/orders', { customerId: customer.id, warehouseId: ctx.wh.id, lines: [{ productId: made.id, quantity: 1, uomId: ctx.pcs, unitPrice: 1000 }], ...extra });
      await ok('POST', `/sales/orders/${so.id}/confirm`);
      return get((await ok('GET', `/inventory/integrations/sales-orders/${so.id}`)).operations[0].id);
    };
    const planned = await deliveryOf({});
    assert.equal(Math.round((new Date(planned.scheduledDate) - Date.now()) / 86_400_000), 6);
    assert.equal(planned.lines[0].productNote, 'Jangan dibalik');
    const promised = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    assert.equal((await deliveryOf({ deliveryDate: promised })).scheduledDate.slice(0, 10), promised, 'a promised date goes before the lead time');
    const slip = await fetch(`${BASE_URL}/inventory/operations/${planned.id}/pdf`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(slip.status, 200);
  });

  await t.test('11. Lot: dates from the product, a new number follows into the open transfers', async () => {
    const p = await product('LOT', { trackingMethod: 'LOT', useExpirationDate: true, expirationTimeDays: 30, removalTimeDays: 5 });
    const made = await ok('POST', '/inventory/lots', { productId: p.id, lotNumber: `L1-${TAG}`, reference: 'VENDOR-9' });
    const days = (a, b) => Math.round((new Date(a) - new Date(b)) / 86_400_000);
    assert.deepEqual([made.reference, days(made.expirationDate, Date.now()), days(made.expirationDate, made.removalDate), made.alertDate], ['VENDOR-9', 30, 5, null]);
    assert.deepEqual((await ok('GET', '/inventory/lots?search=VENDOR-9')).items.map((l) => l.id), [made.id]);
    await receive(ctx.wh, [line(p, 4)], [`L1-${TAG}`]);
    const op = await delivery([{ ...line(p, 1), lotId: made.id, lotNumber: `L1-${TAG}` }]);
    await ok('POST', '/inventory/lots', { productId: p.id, lotNumber: `L2-${TAG}`, expirationDate: null });
    assert.equal((await api('PATCH', `/inventory/lots/${made.id}`, { lotNumber: `L2-${TAG}` })).status, 409, 'a number already used');
    await ok('PATCH', `/inventory/lots/${made.id}`, { lotNumber: `L9-${TAG}` });
    const open = await get(op.id);
    assert.equal(open.lines[0].lotNumberSnapshot, `L9-${TAG}`);
    await validate(open);
    assert.equal(Number((await ok('GET', `/inventory/lots/${made.id}`)).onHandQuantity), 3, 'the delivery took the same lot');
    assert.equal(await prisma.lotSerial.count({ where: { productId: p.id } }), 2, 'no lot was made under the old number');
  });
});
