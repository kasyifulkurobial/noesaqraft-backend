// set-to-quotation of a confirmed order is a cancellation: sales.cancel / sales.manage, or a system administrator (as PermissionsGuard).
// Run: API_URL=http://localhost:4100/api/v1 DATABASE_URL=...nusa_erp_test... node --test test/sales-set-to-quotation-permission.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.API_URL || 'http://localhost:4100/api/v1';
if (!(process.env.DATABASE_URL ?? '').includes('nusa_erp_test')) throw new Error('Refusing to run: DATABASE_URL must point at nusa_erp_test');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36);
const api = async (path, { method = 'GET', token, body } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  return { status: r.status, data: d };
};

test('set-to-quotation permission', async (t) => {
  const cleanup = { roles: [], users: [], orders: [] };
  let admin, tenantId, companyId, customerId, uomId, productId;

  t.after(async () => {
    try {
      await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: cleanup.orders } } });
      await prisma.salesOrderTag.deleteMany({ where: { salesOrderId: { in: cleanup.orders } } });
      await prisma.stockOperation.deleteMany({ where: { salesOrderId: { in: cleanup.orders } } });
      await prisma.salesOrder.deleteMany({ where: { id: { in: cleanup.orders } } });
      await prisma.session.deleteMany({ where: { userId: { in: cleanup.users } } });
      await prisma.membershipRole.deleteMany({ where: { roleId: { in: cleanup.roles } } });
      await prisma.membership.deleteMany({ where: { userId: { in: cleanup.users } } });
      await prisma.user.deleteMany({ where: { id: { in: cleanup.users } } });
      await prisma.rolePermission.deleteMany({ where: { roleId: { in: cleanup.roles } } });
      await prisma.role.deleteMany({ where: { id: { in: cleanup.roles } } });
    } catch (e) { console.warn('Cleanup error:', e); }
    await prisma.$disconnect();
  });

  const mkUser = async (label, codes) => {
    const perms = await prisma.permission.findMany({ where: { tenantId, code: { in: codes } } });
    assert.equal(perms.length, codes.length);
    const role = await prisma.role.create({ data: { tenantId, code: `stq${label}${TAG}`.toLowerCase(), name: `STQ ${label} ${TAG}` } });
    cleanup.roles.push(role.id);
    for (const p of perms) await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
    const user = await prisma.user.create({ data: { tenantId, email: `stq.${label}.${TAG}@contoh.test`, fullName: `STQ ${label}`, passwordHash: 'x', isActive: true } });
    cleanup.users.push(user.id);
    const m = await prisma.membership.create({ data: { tenantId, userId: user.id, companyId, isActive: true, isDefault: true } });
    await prisma.membershipRole.create({ data: { membershipId: m.id, roleId: role.id } });
    const token = randomBytes(32).toString('hex');
    await prisma.session.create({ data: { tenantId, userId: user.id, activeCompanyId: companyId, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 86_400_000) } });
    return token;
  };
  const confirmedOrder = async () => {
    const o = await api('/sales/orders', { method: 'POST', token: admin, body: { customerId, lines: [{ productId, uomId, quantity: 1, unitPrice: 100 }] } });
    assert.equal(o.status, 201);
    cleanup.orders.push(o.data.id);
    assert.ok([200, 201].includes((await api(`/sales/orders/${o.data.id}/confirm`, { method: 'POST', token: admin })).status));
    return o.data.id;
  };

  await t.test('setup', async () => {
    const login = (await api('/auth/login', { method: 'POST', body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data;
    admin = login.token;
    tenantId = login.session.tenant.id;
    companyId = login.session.activeCompany.id;
    customerId = (await api('/contacts?limit=5', { token: admin })).data.data[0].id;
    const u = (await api('/uom', { token: admin })).data;
    uomId = (Array.isArray(u) ? u : u.data)[0].id;
    productId = (await api('/products', { method: 'POST', token: admin, body: { name: `stq ${Date.now()}`, productType: 'SERVICE', baseUomId: uomId, salePrice: 100, purchasePrice: 50, canBeSold: true, canBePurchased: false } })).data.id;
  });

  await t.test('a system administrator may, whatever permissions its role lists', async () => {
    const id = await confirmedOrder();
    const r = await api(`/sales/orders/${id}/set-to-quotation`, { method: 'POST', token: admin });
    assert.ok([200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.data).slice(0, 150)}`);
    assert.equal(r.data.status, 'DRAFT');
  });

  await t.test('a clerk without sales.cancel / sales.manage is refused (403), the order stays confirmed', async () => {
    const id = await confirmedOrder();
    const clerk = await mkUser('clerk', ['sales.read', 'sales.update']);
    const r = await api(`/sales/orders/${id}/set-to-quotation`, { method: 'POST', token: clerk });
    assert.equal(r.status, 403);
    assert.equal((await prisma.salesOrder.findUniqueOrThrow({ where: { id } })).status, 'CONFIRMED');
  });

  await t.test('sales.cancel and sales.manage may', async () => {
    for (const [label, perms] of [['canceller', ['sales.read', 'sales.update', 'sales.cancel']], ['manager', ['sales.read', 'sales.update', 'sales.manage']]]) {
      const id = await confirmedOrder();
      const token = await mkUser(label, perms);
      const r = await api(`/sales/orders/${id}/set-to-quotation`, { method: 'POST', token });
      assert.ok([200, 201].includes(r.status), `${label}: ${r.status}`);
    }
  });
});
