// Credit limit of a customer at the confirmation of a sales order (blocked, unless a user with sales.credit.override asks to override).
// Run: API_URL=http://localhost:4100/api/v1 DATABASE_URL=...nusa_erp_test... node --test test/sales-credit-limit.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.API_URL || 'http://localhost:4100/api/v1';
if (!(process.env.DATABASE_URL ?? '').includes('nusa_erp_test')) throw new Error('Refusing to run: DATABASE_URL must point at nusa_erp_test');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36);
const api = async (p, { method = 'GET', token, body } = {}) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  return { status: r.status, data: d };
};
const ok = (r) => [200, 201].includes(r.status);

test('credit limit on confirmation', async (t) => {
  const made = { roles: [], users: [], orders: [], contacts: [] };
  let admin, tenantId, companyId, uomId, productId;

  t.after(async () => {
    try {
      await prisma.auditLog.deleteMany({ where: { entityId: { in: made.orders } } });
      await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: made.orders } } });
      await prisma.salesOrderTag.deleteMany({ where: { salesOrderId: { in: made.orders } } });
      await prisma.stockOperation.deleteMany({ where: { salesOrderId: { in: made.orders } } });
      await prisma.salesOrder.deleteMany({ where: { id: { in: made.orders } } });
      await prisma.contact.deleteMany({ where: { id: { in: made.contacts } } });
      await prisma.session.deleteMany({ where: { userId: { in: made.users } } });
      await prisma.membershipRole.deleteMany({ where: { roleId: { in: made.roles } } });
      await prisma.membership.deleteMany({ where: { userId: { in: made.users } } });
      await prisma.user.deleteMany({ where: { id: { in: made.users } } });
      await prisma.rolePermission.deleteMany({ where: { roleId: { in: made.roles } } });
      await prisma.role.deleteMany({ where: { id: { in: made.roles } } });
    } catch (e) { console.warn('Cleanup error:', e); }
    await prisma.$disconnect();
  });

  const mkUser = async (label, codes) => {
    const perms = await prisma.permission.findMany({ where: { tenantId, code: { in: codes } } });
    assert.equal(perms.length, codes.length, `permissions exist: ${codes.join(',')}`);
    const role = await prisma.role.create({ data: { tenantId, code: `cl${label}${TAG}`.toLowerCase(), name: `CL ${label} ${TAG}` } });
    made.roles.push(role.id);
    for (const p of perms) await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
    const user = await prisma.user.create({ data: { tenantId, email: `cl.${label}.${TAG}@contoh.test`, fullName: `CL ${label}`, passwordHash: 'x', isActive: true } });
    made.users.push(user.id);
    const m = await prisma.membership.create({ data: { tenantId, userId: user.id, companyId, isActive: true, isDefault: true } });
    await prisma.membershipRole.create({ data: { membershipId: m.id, roleId: role.id } });
    const token = randomBytes(32).toString('hex');
    await prisma.session.create({ data: { tenantId, userId: user.id, activeCompanyId: companyId, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 86_400_000) } });
    return token;
  };
  const customer = async (creditLimit) => {
    const r = await api('/contacts', { method: 'POST', token: admin, body: { name: `CL ${TAG} ${made.contacts.length}`, type: 'COMPANY', isCustomer: true, ...(creditLimit ? { creditLimit } : {}) } });
    assert.equal(r.status, 201, JSON.stringify(r.data).slice(0, 150));
    made.contacts.push(r.data.id);
    return r.data.id;
  };
  const order = async (customerId, amount) => {
    const o = await api('/sales/orders', { method: 'POST', token: admin, body: { customerId, lines: [{ productId, uomId, quantity: 1, unitPrice: amount }] } });
    assert.equal(o.status, 201, JSON.stringify(o.data).slice(0, 150));
    made.orders.push(o.data.id);
    return o.data.id;
  };
  const statusOf = async (id) => (await prisma.salesOrder.findUniqueOrThrow({ where: { id } })).status;

  await t.test('setup', async () => {
    const login = (await api('/auth/login', { method: 'POST', body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data;
    admin = login.token; tenantId = login.session.tenant.id; companyId = login.session.activeCompany.id;
    const u = (await api('/uom', { token: admin })).data; uomId = (Array.isArray(u) ? u : u.data)[0].id;
    productId = (await api('/products', { method: 'POST', token: admin, body: { name: `credit ${Date.now()}`, productType: 'SERVICE', baseUomId: uomId, salePrice: 100, purchasePrice: 50, canBeSold: true, canBePurchased: false } })).data.id;
  });

  await t.test('within the limit it confirms; the next order that goes over is refused and stays a quotation', async () => {
    const c = await customer(1000);
    const first = await order(c, 800);
    assert.ok(ok(await api(`/sales/orders/${first}/confirm`, { method: 'POST', token: admin })), 'the first one fits');
    const second = await order(c, 500);
    const r = await api(`/sales/orders/${second}/confirm`, { method: 'POST', token: admin });
    assert.equal(r.status, 400, JSON.stringify(r.data).slice(0, 200));
    assert.match(r.data.message, /^Credit limit exceeded/);
    assert.equal(await statusOf(second), 'DRAFT', 'nothing was confirmed');
    // exactly at the limit is allowed (800 + 200)
    const third = await order(c, 200);
    assert.ok(ok(await api(`/sales/orders/${third}/confirm`, { method: 'POST', token: admin })));
  });

  await t.test('a customer without a limit is never blocked', async () => {
    const c = await customer(null);
    const o = await order(c, 9_000_000_000);
    assert.ok(ok(await api(`/sales/orders/${o}/confirm`, { method: 'POST', token: admin })));
  });

  await t.test('override: needs sales.credit.override, is recorded, and only with the flag', async () => {
    const c = await customer(1000);
    const big = await order(c, 5000);
    const clerk = await mkUser('clerk', ['sales.read', 'sales.confirm']);
    assert.equal((await api(`/sales/orders/${big}/confirm`, { method: 'POST', token: clerk, body: { overrideCreditLimit: true } })).status, 403, 'the clerk may not ask to override');
    assert.equal((await api(`/sales/orders/${big}/confirm`, { method: 'POST', token: clerk })).status, 400, 'and is refused without it');
    assert.equal(await statusOf(big), 'DRAFT');

    const boss = await mkUser('boss', ['sales.read', 'sales.confirm', 'sales.credit.override']);
    assert.equal((await api(`/sales/orders/${big}/confirm`, { method: 'POST', token: boss })).status, 400, 'holding the permission is not enough: the override is asked for');
    const r = await api(`/sales/orders/${big}/confirm`, { method: 'POST', token: boss, body: { overrideCreditLimit: true } });
    assert.ok(ok(r), JSON.stringify(r.data).slice(0, 200));
    assert.equal(await statusOf(big), 'CONFIRMED');
    const audit = await prisma.auditLog.findFirst({ where: { entityId: big, action: 'sales.order.credit_limit_overridden' } });
    assert.ok(audit, 'the override is in the audit log');
    assert.equal(audit.payload.creditLimit, '1000.00');
  });

  await t.test('a system administrator may override too; the flag changes nothing within the limit', async () => {
    const c = await customer(1000);
    const over = await order(c, 3000);
    assert.ok(ok(await api(`/sales/orders/${over}/confirm`, { method: 'POST', token: admin, body: { overrideCreditLimit: true } })));
    const c2 = await customer(1000);
    const fine = await order(c2, 100);
    assert.ok(ok(await api(`/sales/orders/${fine}/confirm`, { method: 'POST', token: admin, body: { overrideCreditLimit: true } })));
    assert.equal(await prisma.auditLog.count({ where: { entityId: fine, action: 'sales.order.credit_limit_overridden' } }), 0, 'no override was needed, none is recorded');
  });

  await t.test('a bad flag is a 400', async () => {
    const c = await customer(1000);
    const o = await order(c, 10);
    assert.equal((await api(`/sales/orders/${o}/confirm`, { method: 'POST', token: admin, body: { overrideCreditLimit: 'yes' } })).status, 400);
  });
});
