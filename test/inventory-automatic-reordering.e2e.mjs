// Automatic reordering rules (Odoo stock.warehouse.orderpoint trigger "auto"), snooze, and one draft request for quotation per vendor.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/inventory-automatic-reordering.e2e.mjs
// The scheduler itself is checked when the API (and this process) run with a short REORDERING_INTERVAL_MINUTES, such as 0.02.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/nusa_erp\w*_test/.test(process.env.DATABASE_URL || '')) throw new Error('inventory-automatic-reordering.e2e.mjs refuses to run: DATABASE_URL must point to an isolated test database.');
const SCHEDULED = Number(process.env.REORDERING_INTERVAL_MINUTES) > 0 && Number(process.env.REORDERING_INTERVAL_MINUTES) < 1;
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const refused = (r, status, pattern, msg) => { assert.equal(r.status, status, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); assert.match(JSON.stringify(r.data), pattern, msg); };
const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('Automatic reordering', async (t) => {
  t.after(() => prisma.$disconnect());
  const token = ok(await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } }), 'login').token;
  const call = (method, path, body) => api(method, path, { token, body });
  const hq = await prisma.company.findFirstOrThrow({ where: { code: 'HQ' } });
  const scope = { tenantId: hq.tenantId, companyId: hq.id };
  for (const moduleId of ['inventory', 'purchase']) {
    await prisma.moduleInstallation.upsert({ where: { tenantId_moduleId: { tenantId: hq.tenantId, moduleId } }, update: { status: 'INSTALLED' }, create: { tenantId: hq.tenantId, moduleId, installedVersion: '1.0.0', status: 'INSTALLED' } });
  }
  const pcs = await prisma.uom.findFirstOrThrow({ where: { tenantId: hq.tenantId, symbol: 'pcs' } });
  const warehouse = await prisma.warehouse.findFirstOrThrow({ where: { ...scope, isActive: true, stockLocationId: { not: null } }, orderBy: { createdAt: 'asc' } });
  const vendor = async (name) => ok(await call('POST', '/contacts', { type: 'COMPANY', name: `${name} ${TAG}`, isVendor: true }), 'vendor').id;
  const [alpha, beta] = [await vendor('Alpha'), await vendor('Beta')];
  const product = async (name) => ok(await call('POST', '/products', { name: `${name} ${TAG}`, productType: 'GOODS', baseUomId: pcs.id, salePrice: 1000, purchasePrice: 100, canBeSold: true, canBePurchased: true }), name).id;
  const rule = (productId, extra = {}) => call('POST', '/inventory/reordering-rules', { productId, locationId: warehouse.stockLocationId, warehouseId: warehouse.id, minQuantity: 10, maxQuantity: 50, ...extra });
  const change = (id, body) => call('PUT', `/inventory/reordering-rules/${id}`, body);
  const run = async () => ok(await call('POST', '/inventory/replenishment/run-automatic'), 'run automatic rules');
  const suggestion = async (ruleId) => ok(await call('GET', '/inventory/replenishment'), 'suggestions').find((s) => s.ruleId === ruleId);
  const orders = (vendorId) => prisma.purchaseOrder.findMany({ where: { ...scope, vendorId }, include: { lines: { orderBy: { sequence: 'asc' } } }, orderBy: { createdAt: 'asc' } });
  const row = (id) => prisma.reorderingRule.findUniqueOrThrow({ where: { id } });
  const [beans, cups, lids, sugar] = [await product('Beans'), await product('Cups'), await product('Lids'), await product('Sugar')];

  let beansRule;
  await t.test('a rule is manual unless asked, and the run leaves it alone', async () => {
    beansRule = ok(await rule(beans, { vendorId: alpha }), 'rule');
    assert.equal(beansRule.trigger, 'MANUAL');
    await run();
    assert.equal((await orders(alpha)).length, 0);
    assert.equal((await suggestion(beansRule.id)).lastRun, null);
  });

  await t.test('a snoozed rule says until when, and a day that came shows it again', async () => {
    assert.equal(ok(await change(beansRule.id, { snoozedUntil: day(7) }), 'snooze').snoozedUntil, day(7));
    assert.equal((await suggestion(beansRule.id)).snoozedUntil, day(7));
    assert.equal(ok(await change(beansRule.id, { snoozedUntil: day(0) }), 'today').snoozedUntil, null);
    ok(await change(beansRule.id, { snoozedUntil: day(7) }), 'snooze');
    assert.equal(ok(await change(beansRule.id, { snoozedUntil: null }), 'wake').snoozedUntil, null);
    refused(await change(beansRule.id, { snoozedUntil: '2027-02-31' }), 400, /snooze date/, 'a day that does not exist');
  });

  await t.test('switched to automatic it orders once, also when two runs meet', async () => {
    ok(await change(beansRule.id, { snoozedUntil: day(7) }), 'snooze');
    const automatic = ok(await change(beansRule.id, { trigger: 'AUTOMATIC' }), 'automatic');
    assert.deepEqual([automatic.trigger, automatic.snoozedUntil], ['AUTOMATIC', null]);
    await Promise.all([run(), run(), run()]);
    const found = await orders(alpha);
    assert.equal(found.length, 1);
    assert.deepEqual(found[0].lines.map((l) => [l.productId, Number(l.quantity)]), [[beans, 50]]);
    assert.equal(found[0].status, 'DRAFT');
    const after = await row(beansRule.id);
    assert.equal(after.lastRunFailed, false);
    assert.match(after.lastRunMessage, new RegExp(`Ordered 50 pcs with ${found[0].documentNumber}`));
    assert.equal(await suggestion(beansRule.id), undefined, 'the draft counts as on its way');
    refused(await change(beansRule.id, { snoozedUntil: day(3) }), 400, /cannot be snoozed/, 'snooze an automatic rule');
  });

  await t.test('more goods join the draft of the vendor, and what was typed on it stays', async () => {
    const [draft] = await orders(alpha);
    await prisma.purchaseOrderLine.update({ where: { id: draft.lines[0].id }, data: { description: 'Dark roast', discountPercent: 10, unitPrice: 90 } });
    ok(await rule(cups, { vendorId: alpha, trigger: 'AUTOMATIC' }), 'cups rule');
    ok(await change(beansRule.id, { minQuantity: 60, maxQuantity: 80 }), 'raise');
    await run();
    const found = await orders(alpha);
    assert.equal(found.length, 1, 'no second request for quotation');
    const line = (id) => found[0].lines.find((l) => l.productId === id);
    assert.equal(found[0].lines.length, 2);
    assert.deepEqual([Number(line(beans).quantity), line(beans).description, Number(line(beans).discountPercent), Number(line(beans).unitPrice)], [80, 'Dark roast', 10, 90]);
    assert.equal(Number(line(cups).quantity), 50);
    assert.deepEqual([Number(found[0].subtotal), Number(found[0].discountTotal)], [80 * 90 + 50 * 100, 720]);
  });

  await t.test('once the order is sent a new one is started', async () => {
    const [sent] = await orders(alpha);
    await prisma.purchaseOrder.update({ where: { id: sent.id }, data: { status: 'RFQ_SENT' } });
    ok(await change(beansRule.id, { minQuantity: 100, maxQuantity: 100 }), 'raise');
    await run();
    const found = await orders(alpha);
    assert.equal(found.length, 2);
    assert.deepEqual(found[1].lines.map((l) => [l.productId, Number(l.quantity)]), [[beans, 20]]);
  });

  let lidsRule;
  await t.test('a product without vendor keeps the reason and does not stop the others', async () => {
    lidsRule = ok(await rule(lids, { trigger: 'AUTOMATIC' }), 'lids rule');
    const sugarRule = ok(await rule(sugar, { vendorId: beta, trigger: 'AUTOMATIC' }), 'sugar rule');
    await run();
    const lidsRow = await row(lidsRule.id);
    assert.equal(lidsRow.lastRunFailed, true);
    assert.match(lidsRow.lastRunMessage, /No vendor/);
    assert.equal((await suggestion(lidsRule.id)).lastRun.failed, true);
    assert.equal((await row(sugarRule.id)).lastRunFailed, false);
    assert.equal((await orders(beta)).length, 1);
  });

  await t.test('the first vendor of the price list is used when the rule names none', async () => {
    await prisma.vendorProductPrice.create({ data: { ...scope, productId: lids, vendorId: beta, uomId: pcs.id, unitPrice: 42, minQuantity: 1, leadTimeDays: 4 } });
    assert.equal((await suggestion(lidsRule.id))?.vendorId ?? beta, beta);
    await run();
    const found = await orders(beta);
    assert.equal(found.length, 1);
    assert.equal(Number(found[0].lines.find((l) => l.productId === lids).unitPrice), 42);
    assert.equal((await row(lidsRule.id)).lastRunFailed, false);
  });

  await t.test('a rule where purchases do not arrive cannot buy by itself', async () => {
    const shelf = await prisma.stockLocation.create({ data: { ...scope, warehouseId: warehouse.id, parentId: warehouse.stockLocationId, code: `SHELF-${TAG}`, name: `Shelf ${TAG}`, type: 'INTERNAL' } });
    const at = (extra) => rule(sugar, { locationId: shelf.id, vendorId: beta, ...extra });
    refused(await at({ trigger: 'AUTOMATIC' }), 400, /stock location of warehouse/, 'automatic on a shelf');
    const manual = ok(await at({}), 'manual on a shelf');
    refused(await change(manual.id, { trigger: 'AUTOMATIC' }), 400, /stock location of warehouse/, 'switch on a shelf');
  });

  await t.test('only who may create purchase orders makes a rule automatic', async () => {
    const needed = await prisma.permission.findMany({ where: { code: { in: ['inventory.read', 'inventory.warehouses.manage'] } } });
    const staff = await prisma.user.findFirstOrThrow({ where: { email: 'staff@nusa.erp' } });
    const role = await prisma.role.create({ data: { tenantId: hq.tenantId, code: `stock-${TAG}`.toLowerCase(), name: `Stock ${TAG}`, permissions: { create: needed.map((p) => ({ permissionId: p.id })) } } });
    const membership = await prisma.membership.findFirstOrThrow({ where: { userId: staff.id } });
    await prisma.membership.update({ where: { id: membership.id }, data: { companyId: hq.id, isDefault: true } });
    await prisma.membershipRole.deleteMany({ where: { membershipId: membership.id } });
    await prisma.membershipRole.create({ data: { membershipId: membership.id, roleId: role.id } });
    const theirs = ok(await api('POST', '/auth/login', { body: { email: 'staff@nusa.erp', password: 'Staff123!' } }), 'staff login').token;
    const asStaff = (method, path, body) => api(method, path, { token: theirs, body });
    const extra = await product('Spoons');
    const body = { productId: extra, locationId: warehouse.stockLocationId, warehouseId: warehouse.id, minQuantity: 1, maxQuantity: 2 };
    refused(await asStaff('POST', '/inventory/reordering-rules', { ...body, trigger: 'AUTOMATIC' }), 403, /purchase\.create/, 'create automatic');
    const manual = ok(await asStaff('POST', '/inventory/reordering-rules', body), 'create manual');
    refused(await asStaff('PUT', `/inventory/reordering-rules/${manual.id}`, { trigger: 'AUTOMATIC' }), 403, /purchase\.create/, 'switch');
    refused(await asStaff('PUT', `/inventory/reordering-rules/${beansRule.id}`, { maxQuantity: 9999 }), 403, /purchase\.create/, 'raise an automatic rule');
    ok(await asStaff('PUT', `/inventory/reordering-rules/${lidsRule.id}`, { trigger: 'MANUAL' }), 'switch off');
    assert.equal((await asStaff('POST', '/inventory/replenishment/run-automatic')).status, 403);
  });

  await t.test('the scheduler orders without anyone asking', { skip: SCHEDULED ? false : 'the API runs without a short REORDERING_INTERVAL_MINUTES' }, async () => {
    const tea = await product('Tea');
    const gamma = await vendor('Gamma');
    const r = ok(await rule(tea, { vendorId: gamma, trigger: 'AUTOMATIC' }), 'tea rule');
    for (let i = 0; i < 100 && !(await row(r.id)).lastRunAt; i++) await new Promise((res) => setTimeout(res, 100));
    await new Promise((res) => setTimeout(res, 3000));
    const found = await orders(gamma);
    assert.equal(found.length, 1);
    assert.equal(Number(found[0].lines[0].quantity), 50, 'later runs add nothing');
  });
});
