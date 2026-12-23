// A user with sales and contact rights in one company, without system-admin and without contacts.financial.
// DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4000/api/v1 node --test test/sales-access-rights.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://localhost:4000/api/v1';
const prisma = new PrismaClient();
const api = async (method, path, token, body) => {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const login = async (email, password) => {
  const { data } = await api('POST', '/auth/login', null, { email, password });
  return data.accessToken || data.token || data.data?.token;
};

test('sales access rights', async (t) => {
  t.after(() => prisma.$disconnect());
  const admin = await login('admin@nusa.erp', 'Admin123!');
  const me = (await api('GET', '/auth/me', admin)).data;
  const tenantId = me.tenant?.id || me.user.tenantId;
  const companyId = me.activeCompany?.id || me.user.companyId;
  const tag = Date.now().toString(36);

  const codes = ['sales.read', 'sales.manage', 'contacts.read', 'contacts.update', 'products.read', 'products.update'];
  const permissions = await prisma.permission.findMany({ where: { tenantId, code: { in: codes } } });
  assert.equal(permissions.length, codes.length, 'all permissions exist');
  await prisma.role.create({ data: { tenantId, code: `clerk-${tag}`, name: `Clerk ${tag}`, permissions: { create: permissions.map((p) => ({ permissionId: p.id })) } } });
  const email = `clerk-${tag}@nusa.erp`;
  const created = await api('POST', '/users', admin, { email, fullName: 'Clerk', password: 'Clerk123!', companyIds: [companyId], roleCodes: [`clerk-${tag}`] });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const clerk = await login(email, 'Clerk123!');

  const product = await prisma.product.findFirstOrThrow({ where: { tenantId, companyId, isActive: true, canBeSold: true, productType: 'GOODS' } });
  const combo = (extra) => ({ name: `Combo ${tag} ${Math.random()}`, items: [{ productId: product.id }], ...extra });

  await t.test('combos: tenant-wide ones belong to the system administrator', async () => {
    assert.equal((await api('POST', '/product-combos', clerk, combo({ companyId: null }))).status, 400);
    const shared = await api('POST', '/product-combos', admin, combo({ companyId: null }));
    assert.equal(shared.status, 201, JSON.stringify(shared.data));
    assert.equal((await api('PUT', `/product-combos/${shared.data.id}`, clerk, { name: `Changed ${tag}` })).status, 400);
    assert.equal((await api('DELETE', `/product-combos/${shared.data.id}`, clerk)).status, 400);
    assert.equal((await api('POST', '/product-combos', clerk, combo())).status, 201, 'their own company still works');
    assert.equal((await api('DELETE', `/product-combos/${shared.data.id}`, admin)).status, 200);
  });

  await t.test('contacts: a credit limit cannot be dropped without contacts.financial', async () => {
    const contact = await prisma.contact.create({ data: { tenantId, companyId, type: 'PERSON', name: `Limit ${tag}`, isCustomer: true, creditLimit: 10000000 } });
    assert.equal((await api('PATCH', `/contacts/${contact.id}`, clerk, { isCustomer: false, isVendor: true })).status, 403);
    assert.equal(Number((await prisma.contact.findUniqueOrThrow({ where: { id: contact.id } })).creditLimit), 10000000);
    assert.equal((await api('PATCH', `/contacts/${contact.id}`, clerk, { name: `Renamed ${tag}` })).status, 200, 'other edits still work');
  });

  await t.test('payment methods: shared by every company, changed only by the system administrator', async () => {
    const body = (n) => ({ name: `Method ${tag} ${n}`, code: `m_${tag}_${n}` });
    const own = await api('POST', '/sales/payment-methods', admin, body(1));
    assert.equal(own.status, 201, JSON.stringify(own.data));
    for (const base of ['/sales/payment-methods', '/payment-methods']) {
      assert.equal((await api('POST', base, clerk, body(2))).status, 403, base);
      assert.equal((await api('PUT', `${base}/${own.data.id}`, clerk, { isActive: false })).status, 403, base);
      assert.equal((await api('DELETE', `${base}/${own.data.id}`, clerk)).status, 403, base);
    }
    assert.equal((await api('GET', '/sales/payment-methods', clerk)).status, 200, 'reading stays allowed');
    assert.equal((await api('DELETE', `/sales/payment-methods/${own.data.id}`, admin)).status, 200);
  });
});
