// Commission counts promotion lines; a POS promo edit reaches Sales; Jakarta days and month-end billing; no silent overwrite.
// DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4000/api/v1 node --test test/sales-audit-17-20.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://localhost:4000/api/v1';
const prisma = new PrismaClient();
let token;
const api = async (method, path, body) => {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const call = async (method, path, body) => {
  const r = await api(method, path, body);
  assert.ok(r.status < 300, `${method} ${path}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};
const make = (path, body) => call('POST', path, body);

test('audit points 17-20', async (t) => {
  const login = await make('/auth/login', { email: 'admin@nusa.erp', password: 'Admin123!' });
  token = login.accessToken || login.token || login.data?.token;
  const me = (await api('GET', '/auth/me')).data;
  const tenantId = me.tenant?.id || me.user.tenantId;
  const companyId = me.activeCompany?.id || me.user.companyId;
  const userId = me.user?.id || me.id;
  const tag = Date.now().toString(36).slice(-6).toUpperCase();
  const uom = await prisma.uom.findFirstOrThrow({ where: { tenantId, symbol: 'service' } });
  const product = await prisma.product.create({ data: { tenantId, companyId, name: `A17 ${tag}`, productType: 'SERVICE', baseUomId: uom.id, purchasePrice: 700, salePrice: 100000 } });
  const customer = await prisma.contact.create({ data: { tenantId, companyId, type: 'PERSON', name: `A17 ${tag}`, isCustomer: true } });
  const quote = (extra = {}, quantity = 1) => make('/sales/orders', { customerId: customer.id, lines: [{ productId: product.id, quantity, taxCodeId: null }], ...extra });
  const programs = [];
  const lists = [];
  const plans = [];
  t.after(async () => {
    await prisma.loyaltyProgram.updateMany({ where: { id: { in: programs } }, data: { isActive: false } });
    await prisma.priceList.updateMany({ where: { id: { in: lists } }, data: { isActive: false } });
    await prisma.commissionPlan.updateMany({ where: { id: { in: plans } }, data: { isActive: false } });
    // Other suites take any active product: this one must not be among them
    await prisma.product.update({ where: { id: product.id }, data: { isActive: false } });
    await prisma.$disconnect();
  });
  const program = async (name, body) => {
    const p = await make('/sales/loyalty-programs', { name: `${name} ${tag}`, programType: 'PROMOTION', ...body });
    programs.push(p.id);
    return p;
  };

  await t.test('17 + 19. commission is on the price after the promotion, from the first hour of the Jakarta day', async () => {
    const range = { dateFrom: '2031-03-01', dateTo: '2031-03-31' };
    const plan = await make('/sales/commissions/plans', {
      name: `A17 ${tag}`, planType: 'ACHIEVE', ...range, users: [{ userId }],
      achievements: [{ achievementType: 'AMOUNT_SOLD', rate: 100 }, { achievementType: 'QTY_SOLD', rate: 100 }],
      targets: [{ name: 'March', ...range, paymentDate: '2031-04-05', amount: 1000000 }],
    });
    plans.push(plan.id);
    await make(`/sales/commissions/plans/${plan.id}/approve`, {});
    const promo = await program('A17 half', { rewards: [{ rewardType: 'discount', discountMode: 'percent', discount: 50 }] });
    const order = await quote();
    await make(`/sales/orders/${order.id}/rewards`, { programId: promo.id });
    await make(`/sales/orders/${order.id}/confirm`, {});
    // 00:30 on 1 March in Jakarta is still 28 February in UTC
    await prisma.salesOrder.update({ where: { id: order.id }, data: { confirmedAt: new Date('2031-02-28T17:30:00Z') } });
    const rows = await call('GET', `/sales/commissions/report?planId=${plan.id}`);
    // 50.000 sold + 1 unit: the reward line lowers the amount and is not a unit
    assert.equal(rows.find((r) => r.userId === userId).achieved, 50001);
  });

  await t.test('18. a promotion changed in the POS changes what Sales grants', async () => {
    const p = await program('A18', { rules: [{ minimumAmount: 0 }], rewards: [{ rewardType: 'discount', discountMode: 'percent', discount: 10 }] });
    await call('PUT', `/pos/loyalty/manage/${p.id}`, { name: `A18 ${tag}`, programType: 'PROMOTION', rewardType: 'PERCENT', rewardValue: 30, minPurchase: 150000, isActive: true });
    const small = await quote();
    const refused = await api('POST', `/sales/orders/${small.id}/rewards`, { programId: p.id });
    assert.equal(refused.status, 400, JSON.stringify(refused.data));
    const big = await quote({}, 2);
    await make(`/sales/orders/${big.id}/rewards`, { programId: p.id });
    const line = await prisma.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: big.id, loyaltyProgramId: p.id } });
    assert.equal(Math.abs(Number(line.subtotal)), 60000);
  });

  await t.test('19. a price list is valid by the Jakarta day of the order', async () => {
    const list = await make('/product-price-lists', { name: `A19 ${tag}`, priority: 999, isActive: true, startDate: '2031-05-10', items: [{ applyOn: 'PRODUCT', productId: product.id, computePrice: 'FIXED', fixedPrice: 1234, minQuantity: 1 }] });
    lists.push(list.id);
    // 03:00 on 10 May in Jakarta
    const order = await quote({ priceListId: list.id, quotationDate: '2031-05-09T20:00:00.000Z' });
    assert.equal(Number(order.lines[0].unitPrice), 1234);
  });

  await t.test('19. a subscription of the 31st returns to the 31st after February', async () => {
    const plan = await prisma.subscriptionPlan.findFirstOrThrow({ where: { tenantId, companyId, billingPeriodUnit: 'MONTH', billingPeriodValue: 1 } });
    const order = await quote({ isSubscription: true, subscriptionPlanId: plan.id });
    await make(`/sales/orders/${order.id}/confirm`, {});
    await prisma.salesOrder.update({ where: { id: order.id }, data: { subscriptionStartDate: new Date('2026-01-31T00:00:00Z'), nextInvoiceDate: new Date('2026-02-28T00:00:00Z') } });
    const result = await make(`/sales/subscriptions/${order.id}/generate-invoice`, {});
    assert.equal(result.nextInvoiceDate.slice(0, 10), '2026-03-31');
  });

  await t.test('20. two saves of one price list version: one is refused', async () => {
    const body = { name: `A20 ${tag}`, priority: 0, isActive: false, items: [] };
    const list = await make('/product-price-lists', body);
    lists.push(list.id);
    for (let version = list.version; version < list.version + 5; version++) {
      const results = await Promise.all([1, 2].map((n) => api('PUT', `/product-price-lists/${list.id}`, { ...body, priority: n, version })));
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409], JSON.stringify(results.map((r) => r.data)));
    }
  });

  await t.test('20. won and lost at the same moment: only one is written', async () => {
    for (let i = 0; i < 5; i++) {
      const opp = await make('/crm/opportunities', { title: `A20 ${tag} ${i}` });
      const results = await Promise.all([
        api('POST', `/crm/opportunities/${opp.id}/won`, {}),
        api('POST', `/crm/opportunities/${opp.id}/lost`, { lostReason: 'x' }),
      ]);
      assert.equal(results.filter((r) => r.status < 300).length, 1, JSON.stringify(results));
    }
  });

  await t.test('20. a product form opened before another change cannot restore the old cost', async () => {
    const opened = await call('GET', `/products/${product.id}`);
    await prisma.product.update({ where: { id: product.id }, data: { purchasePrice: 900 } });
    const stale = await api('PATCH', `/products/${product.id}`, { purchasePrice: 700, updatedAt: opened.updatedAt });
    assert.equal(stale.status, 409, JSON.stringify(stale.data));
    const fresh = await call('GET', `/products/${product.id}`);
    await call('PATCH', `/products/${product.id}`, { name: `A17 ${tag} renamed`, updatedAt: fresh.updatedAt });
    assert.equal(Number((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).purchasePrice), 900);
  });
});
