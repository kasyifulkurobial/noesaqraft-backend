// computeOrderLines reads products and units once for the whole order (was two queries per line).
// Run: API_URL=http://localhost:4100/api/v1 DATABASE_URL=...nusa_erp_test... node --test test/sales-lines-batch.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.API_URL || 'http://localhost:4100/api/v1';
if (!(process.env.DATABASE_URL ?? '').includes('nusa_erp_test')) throw new Error('Refusing to run: DATABASE_URL must point at nusa_erp_test');
const prisma = new PrismaClient();
const api = async (path, { method = 'GET', token, body } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  return { status: r.status, data: d };
};
// every statement outside a transaction is a transaction of its own: the delta of commits counts the round trips
const commits = async () => Number((await prisma.$queryRaw`select xact_commit::int as n from pg_stat_database where datname = current_database()`)[0].n);

test('order lines are priced with a constant number of lookups', async (t) => {
  let token, customerId, product, orderIds = [];
  t.after(async () => {
    await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: orderIds } } });
    await prisma.salesOrderTag.deleteMany({ where: { salesOrderId: { in: orderIds } } });
    await prisma.salesOrder.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.$disconnect();
  });

  await t.test('setup', async () => {
    token = (await api('/auth/login', { method: 'POST', body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data.token;
    customerId = (await api('/contacts?limit=5', { token })).data.data[0].id;
    const me = (await api('/auth/me', { token })).data;
    const tenantId = me.tenant?.id || me.user?.tenantId; const companyId = me.activeCompany?.id || me.user?.companyId;
    product = await prisma.product.findFirst({ where: { tenantId, companyId, isActive: true, canBeSold: true } });
    assert.ok(product, 'a sellable product is needed');
  });

  await t.test('300 product lines: right totals, few queries', async () => {
    const lines = Array.from({ length: 300 }, () => ({ productId: product.id, quantity: 2, unitPrice: 1000 }));
    const before = await commits();
    const r = await api('/sales/orders', { method: 'POST', token, body: { customerId, lines } });
    const used = (await commits()) - before;
    assert.equal(r.status, 201, JSON.stringify(r.data).slice(0, 200));
    orderIds.push(r.data.id);
    assert.equal(Number(r.data.subtotal), 300 * 2 * 1000);
    assert.equal(r.data.lines.length, 300);
    // per-line lookups would be 600+; the order itself needs a few dozen at most
    assert.ok(used < 80, `${used} queries for 300 lines`);
    console.log(`queries for 300 lines: ${used}`);
  });

  await t.test('an unknown product or unit is still a 400', async () => {
    const fake = '00000000-0000-4000-8000-000000000000';
    const a = await api('/sales/orders', { method: 'POST', token, body: { customerId, lines: [{ productId: product.id, quantity: 1 }, { productId: fake, quantity: 1 }] } });
    assert.equal(a.status, 400);
    assert.match(JSON.stringify(a.data), /not found or inactive/);
    const b = await api('/sales/orders', { method: 'POST', token, body: { customerId, lines: [{ productId: product.id, uomId: fake, quantity: 1 }] } });
    assert.equal(b.status, 400);
    const c = await api('/sales/orders', { method: 'POST', token, body: { customerId, lines: [{ productNameSnapshot: 'free', uomId: fake, quantity: 1, unitPrice: 5 }] } });
    assert.equal(c.status, 400);
  });
});
