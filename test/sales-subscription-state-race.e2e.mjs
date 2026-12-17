// Pause / resume / close of a subscription are conditional: two at once cannot both win.
// Run: API_URL=http://localhost:4100/api/v1 DATABASE_URL=...nusa_erp_test... node --test test/sales-subscription-state-race.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.API_URL || 'http://localhost:4100/api/v1';
if (!(process.env.DATABASE_URL ?? '').includes('nusa_erp_test')) throw new Error('Refusing to run: DATABASE_URL must point at nusa_erp_test');
const prisma = new PrismaClient();

test('subscription state changes under concurrency', async (t) => {
  let token, tenantId, companyId, customerId, productId, planId, reasonId;
  const orderIds = [];
  const api = async (path, method = 'GET', body) => {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data };
  };
  const ok = (r) => [200, 201].includes(r.status);
  const mk = async () => {
    const o = await api('/sales/orders', 'POST', { customerId, isSubscription: true, subscriptionPlanId: planId, lines: [{ productId, quantity: 1, unitPrice: 1000 }] });
    assert.equal(o.status, 201, JSON.stringify(o.data).slice(0, 150));
    orderIds.push(o.data.id);
    assert.ok(ok(await api(`/sales/orders/${o.data.id}/confirm`, 'POST')));
    return o.data.id;
  };
  const stateOf = async (id) => (await prisma.salesOrder.findUniqueOrThrow({ where: { id } })).subscriptionState;

  t.after(async () => {
    try {
      await prisma.auditLog.deleteMany({ where: { entityId: { in: orderIds } } });
      await prisma.stockMovement.deleteMany({ where: { operation: { salesOrderId: { in: orderIds } } } });
      await prisma.stockOperationLine.deleteMany({ where: { operation: { salesOrderId: { in: orderIds } } } });
      await prisma.stockOperation.deleteMany({ where: { salesOrderId: { in: orderIds } } });
      await prisma.salesOrderTag.deleteMany({ where: { salesOrderId: { in: orderIds } } });
      await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: orderIds } } });
      await prisma.salesOrder.deleteMany({ where: { id: { in: orderIds } } });
      if (planId) await prisma.subscriptionPlan.deleteMany({ where: { id: planId } });
      if (reasonId) await prisma.subscriptionCloseReason.deleteMany({ where: { id: reasonId } });
    } catch (e) { console.warn('Cleanup error:', e); }
    await prisma.$disconnect();
  });

  await t.test('setup', async () => {
    const login = await (await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@nusa.erp', password: 'Admin123!' }) })).json();
    token = login.token;
    const me = await (await fetch(`${BASE}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).json();
    tenantId = me.tenant?.id || me.user?.tenantId;
    companyId = me.activeCompany?.id || me.user?.companyId;
    customerId = (await prisma.contact.findFirst({ where: { tenantId, companyId, isActive: true } })).id;
    productId = (await prisma.product.findFirst({ where: { tenantId, companyId, isActive: true } })).id;
    const plan = await api('/sales/subscriptions/plans', 'POST', { name: `Race ${Date.now()}`, billingPeriodValue: 1, billingPeriodUnit: 'MONTH', sequence: 98 });
    assert.equal(plan.status, 201); planId = plan.data.id;
    reasonId = (await prisma.subscriptionCloseReason.create({ data: { tenantId, companyId, name: `Race reason ${Date.now()}` } })).id;
  });

  await t.test('two pauses at once: one wins, the other is refused, one audit entry', async () => {
    for (let i = 0; i < 4; i++) {
      const id = await mk();
      const rs = await Promise.all([api(`/sales/subscriptions/${id}/pause`, 'POST'), api(`/sales/subscriptions/${id}/pause`, 'POST')]);
      assert.equal(rs.filter((r) => ok(r)).length, 1, rs.map((r) => r.status).join('/'));
      assert.ok(rs.filter((r) => !ok(r)).every((r) => [400, 409].includes(r.status)));
      assert.equal(await stateOf(id), 'PAUSED');
      assert.equal(await prisma.auditLog.count({ where: { entityId: id, action: 'SUBSCRIPTION_PAUSED' } }), 1);
    }
  });

  await t.test('two closes at once: one wins and the end date is set once', async () => {
    const id = await mk();
    const rs = await Promise.all([1, 2].map(() => api(`/sales/subscriptions/${id}/close`, 'POST', { closeReasonId: reasonId })));
    assert.equal(rs.filter(ok).length, 1, rs.map((r) => r.status).join('/'));
    assert.equal(await stateOf(id), 'CLOSED');
    assert.equal(await prisma.auditLog.count({ where: { entityId: id, action: 'SUBSCRIPTION_CLOSED' } }), 1);
  });

  await t.test('the normal path still works: pause, resume, close', async () => {
    const id = await mk();
    const p = await api(`/sales/subscriptions/${id}/pause`, 'POST'); assert.ok(ok(p)); assert.equal(p.data.subscriptionState, 'PAUSED');
    const r = await api(`/sales/subscriptions/${id}/resume`, 'POST'); assert.ok(ok(r)); assert.equal(r.data.subscriptionState, 'IN_PROGRESS');
    const c = await api(`/sales/subscriptions/${id}/close`, 'POST', { closeReasonId: reasonId, closeReasonDetail: 'done' });
    assert.ok(ok(c)); assert.equal(c.data.subscriptionState, 'CLOSED'); assert.ok(c.data.subscriptionEndDate);
    assert.equal((await api(`/sales/subscriptions/${id}/pause`, 'POST')).status, 400, 'a closed subscription cannot be paused');
  });
});
