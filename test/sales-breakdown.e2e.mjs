// Sales reporting breakdown: the four groupings return the same figures, bad input is a 400, a template name is unique (409).
// Run: API_URL=http://localhost:4100/api/v1 DATABASE_URL=...nusa_erp_test... node --test test/sales-breakdown.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.API_URL || 'http://localhost:4100/api/v1';
if (!(process.env.DATABASE_URL ?? '').includes('nusa_erp_test')) throw new Error('Refusing to run: DATABASE_URL must point at nusa_erp_test');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).toUpperCase();
const DAY = '2031-03-15';
const api = async (path, { method = 'GET', token, body } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  return { status: r.status, data: d };
};

test('sales breakdown and template names', async (t) => {
  const orderIds = [], templateIds = [];
  let token, userId, uomId, c1, c2;
  const products = {};

  t.after(async () => {
    try {
      await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: orderIds } } });
      await prisma.salesOrderTag.deleteMany({ where: { salesOrderId: { in: orderIds } } });
      await prisma.stockOperation.deleteMany({ where: { salesOrderId: { in: orderIds } } });
      await prisma.salesOrder.deleteMany({ where: { id: { in: orderIds } } });
      await prisma.quotationTemplate.deleteMany({ where: { id: { in: templateIds } } });
    } catch (e) { console.warn('Cleanup error:', e); }
    await prisma.$disconnect();
  });

  const order = async (customerId, lines, { confirm = false, salespersonId, status } = {}) => {
    const o = await api('/sales/orders', { method: 'POST', token, body: { customerId, quotationDate: `${DAY}T05:00:00.000Z`, salespersonId, lines: lines.map(([name, quantity, unitPrice]) => ({ productId: products[name], uomId, quantity, unitPrice })) } });
    assert.equal(o.status, 201, JSON.stringify(o.data).slice(0, 200));
    orderIds.push(o.data.id);
    if (confirm) assert.ok([200, 201].includes((await api(`/sales/orders/${o.data.id}/confirm`, { method: 'POST', token })).status));
    if (status === 'SENT') await api(`/sales/orders/${o.data.id}/mark-sent`, { method: 'POST', token });
    return o.data;
  };

  await t.test('setup: two customers, four orders on one day', async () => {
    const login = (await api('/auth/login', { method: 'POST', body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data;
    token = login.token; userId = login.session.user.id;
    const contacts = (await api('/contacts?limit=5', { token })).data.data;
    [c1, c2] = [contacts[0], contacts[1]];
    assert.ok(c1 && c2, 'two contacts are needed');
    const u = (await api('/uom', { token })).data;
    uomId = (Array.isArray(u) ? u : u.data)[0].id;
    for (const name of ['PX', 'PY']) {
      products[name] = (await api('/products', { method: 'POST', token, body: { name: `${name}-${TAG}`, productType: 'SERVICE', baseUomId: uomId, salePrice: 100, purchasePrice: 50, canBeSold: true, canBePurchased: false } })).data.id;
    }
    await order(c1.id, [['PX', 2, 1000]], { confirm: true, salespersonId: userId });   // 2000
    await order(c1.id, [['PX', 1, 500], ['PY', 3, 100]], { confirm: true });           // 800
    await order(c2.id, [['PY', 5, 100]]);                                              // draft
    await order(c2.id, [['PY', 1, 100]], { status: 'SENT' });                          // sent
  });

  const range = `startDate=${DAY}&endDate=${DAY}`;

  await t.test('sales: one month, 2 quotations, 2 orders, revenue 2800', async () => {
    const r = await api(`/sales/reports/breakdown?groupBy=sales&${range}`, { token });
    assert.equal(r.status, 200);
    assert.equal(r.data.rows.length, 1);
    assert.deepEqual({ ...r.data.rows[0] }, { month: '2031-03', quotationCount: 2, orderCount: 2, revenue: 2800 });
  });

  await t.test('salesperson: the user and "unassigned"', async () => {
    const r = await api(`/sales/reports/breakdown?groupBy=salesperson&${range}`, { token });
    assert.equal(r.status, 200);
    const byId = Object.fromEntries(r.data.rows.map((x) => [x.id, x]));
    assert.equal(r.data.rows.length, 2);
    assert.equal(byId[userId].orderCount, 1);
    assert.equal(byId[userId].totalRevenue, 2000);
    assert.equal(byId[userId].avgDealSize, 2000);
    assert.ok(byId[userId].name && byId[userId].email !== '-');
    assert.equal(byId.unassigned.orderCount, 1);
    assert.equal(byId.unassigned.totalRevenue, 800);
    assert.equal(byId.unassigned.name, 'Unassigned');
    assert.equal(r.data.rows[0].id, userId, 'sorted by revenue, highest first');
  });

  await t.test('product: units, revenue and distinct orders per product (drafts are left out)', async () => {
    const r = await api(`/sales/reports/breakdown?groupBy=product&${range}`, { token });
    assert.equal(r.status, 200);
    const byName = Object.fromEntries(r.data.rows.map((x) => [x.name, x]));
    assert.equal(r.data.rows.length, 2);
    assert.deepEqual([byName[`PX-${TAG}`].unitsSold, byName[`PX-${TAG}`].totalRevenue, byName[`PX-${TAG}`].ordersCount], [3, 2500, 2]);
    assert.deepEqual([byName[`PY-${TAG}`].unitsSold, byName[`PY-${TAG}`].totalRevenue, byName[`PY-${TAG}`].ordersCount], [3, 300, 1]);
    assert.equal(r.data.rows[0].name, `PX-${TAG}`);
  });

  await t.test('customer: quotation count, order count, revenue, last date', async () => {
    const r = await api(`/sales/reports/breakdown?groupBy=customer&${range}`, { token });
    assert.equal(r.status, 200);
    const byId = Object.fromEntries(r.data.rows.map((x) => [x.id, x]));
    assert.equal(r.data.rows.length, 2);
    assert.deepEqual([byId[c1.id].quotationCount, byId[c1.id].orderCount, byId[c1.id].totalRevenue], [0, 2, 2800]);
    assert.deepEqual([byId[c2.id].quotationCount, byId[c2.id].orderCount, byId[c2.id].totalRevenue], [2, 0, 0]);
    assert.equal(byId[c1.id].name, c1.name);
    assert.ok(byId[c2.id].lastOrderDate.startsWith(DAY));
    assert.equal(r.data.rows[0].id, c1.id, 'sorted by revenue, highest first');
  });

  await t.test('a day with no orders gives no rows', async () => {
    for (const g of ['sales', 'salesperson', 'product', 'customer']) {
      const r = await api(`/sales/reports/breakdown?groupBy=${g}&startDate=2031-03-16&endDate=2031-03-16`, { token });
      assert.equal(r.status, 200);
      assert.equal(r.data.rows.length, 0, g);
    }
  });

  await t.test('bad groupBy or dates are a 400, not a 500', async () => {
    assert.equal((await api('/sales/reports/breakdown?groupBy=banana', { token })).status, 400);
    assert.equal((await api('/sales/reports/breakdown?startDate=abc', { token })).status, 400);
    assert.equal((await api('/sales/reports/breakdown?endDate=2031-13-45', { token })).status, 400);
    assert.equal((await api('/sales/reports/breakdown', { token })).status, 200, 'no filter still works');
  });

  await t.test('a template name is unique per company: 409, on create and on rename', async () => {
    const name = `Tpl ${TAG}`;
    const a = await api('/sales/quotation-templates', { method: 'POST', token, body: { name, validityDays: 10, lines: [] } });
    assert.equal(a.status, 201, JSON.stringify(a.data).slice(0, 150));
    templateIds.push(a.data.id);
    const dup = await api('/sales/quotation-templates', { method: 'POST', token, body: { name, validityDays: 10, lines: [] } });
    assert.equal(dup.status, 409, `duplicate create -> ${dup.status}`);
    assert.match(JSON.stringify(dup.data), /already exists/);
    const b = await api('/sales/quotation-templates', { method: 'POST', token, body: { name: `${name} B`, lines: [] } });
    templateIds.push(b.data.id);
    const rename = await api(`/sales/quotation-templates/${b.data.id}`, { method: 'PUT', token, body: { name } });
    assert.equal(rename.status, 409, `rename onto an existing name -> ${rename.status}`);
    const same = await api(`/sales/quotation-templates/${a.data.id}`, { method: 'PUT', token, body: { name, notes: 'still fine' } });
    assert.equal(same.status, 200, 'saving a template under its own name is fine');
  });
});
