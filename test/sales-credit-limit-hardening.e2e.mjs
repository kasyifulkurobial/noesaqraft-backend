// Credit limit hardening (second audit of Contacts & Sales): the limit holds for edits of confirmed orders, for parallel confirmations
// and for draft invoices; the confirmation does not exhaust the connection pool; the limit is only shown with contacts.financial;
// a child contact is not restored under an archived parent.
// Run: API_URL=http://localhost:4100/api/v1 DATABASE_URL=...nusa_erp_test... node --test test/sales-credit-limit-hardening.e2e.mjs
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

test('credit limit hardening', async (t) => {
  const made = { roles: [], users: [], orders: [], contacts: [] };
  let admin, tenantId, companyId, uomId, productId;

  t.after(async () => {
    try {
      const inv = await prisma.invoice.findMany({ where: { salesOrderId: { in: made.orders } }, select: { id: true } });
      const invIds = inv.map((i) => i.id);
      await prisma.invoiceLine.deleteMany({ where: { invoiceId: { in: invIds } } });
      await prisma.invoice.deleteMany({ where: { id: { in: invIds } } });
      await prisma.auditLog.deleteMany({ where: { entityId: { in: [...made.orders, ...invIds] } } });
      await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: made.orders } } });
      await prisma.salesOrderTag.deleteMany({ where: { salesOrderId: { in: made.orders } } });
      await prisma.stockOperation.deleteMany({ where: { salesOrderId: { in: made.orders } } });
      await prisma.salesOrder.deleteMany({ where: { id: { in: made.orders } } });
      await prisma.contact.updateMany({ where: { id: { in: made.contacts } }, data: { parentContactId: null } });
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
    const role = await prisma.role.create({ data: { tenantId, code: `clh${label}${TAG}`.toLowerCase(), name: `CLH ${label} ${TAG}` } });
    made.roles.push(role.id);
    for (const p of perms) await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
    const user = await prisma.user.create({ data: { tenantId, email: `clh.${label}.${TAG}@contoh.test`, fullName: `CLH ${label}`, passwordHash: 'x', isActive: true } });
    made.users.push(user.id);
    const m = await prisma.membership.create({ data: { tenantId, userId: user.id, companyId, isActive: true, isDefault: true } });
    await prisma.membershipRole.create({ data: { membershipId: m.id, roleId: role.id } });
    const token = randomBytes(32).toString('hex');
    await prisma.session.create({ data: { tenantId, userId: user.id, activeCompanyId: companyId, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 86_400_000) } });
    return token;
  };
  const customer = async (creditLimit) => {
    const r = await api('/contacts', { method: 'POST', token: admin, body: { name: `CLH ${TAG} ${made.contacts.length}`, type: 'COMPANY', isCustomer: true, ...(creditLimit ? { creditLimit } : {}) } });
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
  const confirm = (id, token = admin, body) => api(`/sales/orders/${id}/confirm`, { method: 'POST', token, body });
  const totalOf = async (id) => Number((await prisma.salesOrder.findUniqueOrThrow({ where: { id } })).totalAmount);
  const editPrice = async (id, unitPrice, token = admin, extra = {}) => {
    const line = (await api(`/sales/orders/${id}`, { token: admin })).data.lines[0];
    return api(`/sales/orders/${id}`, { method: 'PATCH', token, body: { lines: [{ id: line.id, productId, uomId, quantity: 1, unitPrice }], ...extra } });
  };

  await t.test('setup', async () => {
    const login = (await api('/auth/login', { method: 'POST', body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data;
    admin = login.token; tenantId = login.session.tenant.id; companyId = login.session.activeCompany.id;
    const u = (await api('/uom', { token: admin })).data; uomId = (Array.isArray(u) ? u : u.data)[0].id;
    productId = (await api('/products', { method: 'POST', token: admin, body: { name: `credit ${Date.now()}`, productType: 'SERVICE', baseUomId: uomId, salePrice: 100, purchasePrice: 50, canBeSold: true, canBePurchased: false } })).data.id;
  });

  await t.test('1. raising a confirmed order over the limit is refused; lowering, or staying within the limit, is allowed', async () => {
    const c = await customer(1000);
    const o = await order(c, 500);
    assert.ok(ok(await confirm(o)));
    const refused = await editPrice(o, 5_000_000);
    assert.equal(refused.status, 400, JSON.stringify(refused.data).slice(0, 200));
    assert.match(JSON.stringify(refused.data), /Credit limit exceeded/);
    assert.equal(await totalOf(o), 500, 'the refused edit changed nothing');
    assert.ok(ok(await editPrice(o, 900)), 'within the limit');
    assert.equal(await totalOf(o), 900);
    // an order that is over the limit can still be corrected downwards
    await prisma.contact.update({ where: { id: c }, data: { creditLimit: 100 } });
    assert.ok(ok(await editPrice(o, 400)), 'lowering is never refused');
    assert.equal((await editPrice(o, 450)).status, 400, 'raising again over the limit is');
  });

  await t.test('2. overriding on an edit needs sales.credit.override and is audited', async () => {
    const c = await customer(1000);
    const o = await order(c, 500);
    assert.ok(ok(await confirm(o)));
    const plain = await mkUser('plain', ['sales.read', 'sales.update']);
    const denied = await editPrice(o, 3000, plain, { overrideCreditLimit: true });
    assert.equal(denied.status, 403, 'a user without the permission cannot ask for the override');
    const boss = await mkUser('boss', ['sales.read', 'sales.update', 'sales.credit.override']);
    const done = await editPrice(o, 3000, boss, { overrideCreditLimit: true });
    assert.ok(ok(done), JSON.stringify(done.data).slice(0, 200));
    assert.equal(await totalOf(o), 3000);
    const audit = await prisma.auditLog.findFirst({ where: { entityId: o, action: 'sales.order.credit_limit_overridden' } });
    assert.ok(audit, 'the override of the edit is in the audit log');
  });

  await t.test('3. parallel confirmations of one customer never go over the limit (and none fails with a 500)', async () => {
    for (let round = 0; round < 3; round++) {
      const c = await customer(1000);
      const ids = [];
      for (let i = 0; i < 8; i++) ids.push(await order(c, 300));
      const res = await Promise.all(ids.map((id) => confirm(id)));
      const confirmed = res.filter(ok).length;
      assert.ok(confirmed <= 3, `round ${round}: ${confirmed} of 8 orders of 300 were confirmed against a limit of 1000`);
      assert.equal(confirmed, 3, `round ${round}: exactly three fit`);
      assert.ok(res.every((r) => ok(r) || r.status === 400), `round ${round}: ${res.map((r) => r.status)}`);
    }
  });

  await t.test('4. a burst of confirmations on a customer with a limit does not exhaust the connection pool', async () => {
    const c = await customer(1_000_000_000);
    const ids = [];
    for (let i = 0; i < 30; i++) ids.push(await order(c, 1));
    const res = await Promise.all(ids.map((id) => confirm(id)));
    assert.deepEqual([...new Set(res.map((r) => r.status))], [201], res.filter((r) => !ok(r)).slice(0, 1).map((r) => JSON.stringify(r.data).slice(0, 200)).join());
  });

  await t.test('5. a draft invoice counts towards the limit', async () => {
    const c = await customer(1000);
    const a = await order(c, 800);
    assert.ok(ok(await confirm(a)));
    const inv = await api(`/invoicing/integrations/sales-orders/${a}/invoice`, { method: 'POST', token: admin, body: { kind: 'REGULAR', basis: 'ORDERED', requestKey: `clh-${TAG}-1` } });
    assert.ok(ok(inv), JSON.stringify(inv.data).slice(0, 200));
    const b = await order(c, 500);
    const r = await confirm(b);
    assert.equal(r.status, 400, 'the 800 in draft plus 500 is over 1000');
    assert.match(r.data.message, /draft invoices/);
    const small = await order(c, 150);
    assert.ok(ok(await confirm(small)), '800 + 150 fits');
  });

  await t.test('6. the credit limit of the contact summary needs contacts.financial', async () => {
    const c = await customer(7_777_000);
    const reader = await mkUser('invread', ['invoicing.read']);
    const r = await api(`/invoicing/integrations/contacts/${c}`, { token: reader });
    assert.equal(r.status, 200);
    assert.equal(r.data.creditLimit, '0.00');
    assert.equal(r.data.availableCredit, '0.00');
    assert.equal(typeof r.data.creditExceeded, 'boolean');
    const fin = await mkUser('invfin', ['invoicing.read', 'contacts.financial']);
    const f = await api(`/invoicing/integrations/contacts/${c}`, { token: fin });
    assert.equal(f.data.creditLimit, '7777000.00');
    assert.equal((await api(`/invoicing/integrations/contacts/${c}`, { token: admin })).data.creditLimit, '7777000.00', 'the system administrator sees it');
  });

  await t.test('7. a child contact is not restored under an archived parent', async () => {
    const parent = await customer(0);
    const child = await api('/contacts', { method: 'POST', token: admin, body: { name: `CLH child ${TAG}`, type: 'PERSON', parentContactId: parent } });
    assert.equal(child.status, 201);
    made.contacts.push(child.data.id);
    assert.ok(ok(await api(`/contacts/${child.data.id}/archive`, { method: 'POST', token: admin })));
    assert.ok(ok(await api(`/contacts/${parent}/archive`, { method: 'POST', token: admin })));
    const refused = await api(`/contacts/${child.data.id}/restore`, { method: 'POST', token: admin });
    assert.equal(refused.status, 400, JSON.stringify(refused.data).slice(0, 200));
    assert.equal((await prisma.contact.findUniqueOrThrow({ where: { id: child.data.id } })).isActive, false);
    assert.ok(ok(await api(`/contacts/${parent}/restore`, { method: 'POST', token: admin })));
    assert.ok(ok(await api(`/contacts/${child.data.id}/restore`, { method: 'POST', token: admin })), 'after the parent is back, the child can be too');
  });
});
