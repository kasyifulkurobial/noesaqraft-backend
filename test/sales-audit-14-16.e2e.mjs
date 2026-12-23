// Set to quotation sees an invoice made at the same moment; "cheapest" discounts one unit; a rule counts only its own products.
// DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4000/api/v1 node --test test/sales-audit-14-16.e2e.mjs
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
const make = async (path, body) => {
  const r = await api('POST', path, body);
  assert.ok(r.status < 300, `${path}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};

test('audit points 14-16', async (t) => {
  const login = await make('/auth/login', { email: 'admin@nusa.erp', password: 'Admin123!' });
  token = login.accessToken || login.token || login.data?.token;
  const me = (await api('GET', '/auth/me')).data;
  const tenantId = me.tenant?.id || me.user.tenantId;
  const companyId = me.activeCompany?.id || me.user.companyId;
  const tag = Date.now().toString(36).slice(-6).toUpperCase();
  const uom = await prisma.uom.findFirstOrThrow({ where: { tenantId, symbol: 'service' } });
  const product = (name, price) => prisma.product.create({ data: { tenantId, companyId, name: `${name} ${tag}`, productType: 'SERVICE', baseUomId: uom.id, purchasePrice: 0, salePrice: price } });
  const cheap = await product('A14 cheap', 1000);
  const dear = await product('A14 dear', 50000);
  const customer = await prisma.contact.create({ data: { tenantId, companyId, type: 'PERSON', name: `A14 ${tag}`, isCustomer: true } });
  const quote = (lines) => make('/sales/orders', { customerId: customer.id, lines: lines.map(([p, quantity]) => ({ productId: p.id, quantity, taxCodeId: null })) });
  const programs = [];
  t.after(async () => {
    await prisma.loyaltyProgram.updateMany({ where: { id: { in: programs } }, data: { isActive: false } });
    await prisma.$disconnect();
  });
  const program = async (name, body) => {
    const p = await make('/sales/loyalty-programs', { name: `${name} ${tag}`, programType: 'PROMOTION', ...body });
    programs.push(p.id);
    return p;
  };

  await t.test('14. an invoice committed while the order goes back to quotation is counted', async () => {
    const order = await quote([[cheap, 1]]);
    await make(`/sales/orders/${order.id}/confirm`, {});
    await make(`/invoicing/integrations/sales-orders/${order.id}/invoice`, { kind: 'REGULAR', requestKey: `a14-${tag}` });
    const invoice = await prisma.invoice.findFirstOrThrow({ where: { salesOrderId: order.id } });
    await prisma.invoice.update({ where: { id: invoice.id }, data: { status: 'CANCELLED' } });

    // Play the invoicing transaction: lock the order, bring the invoice to life, commit while the reset is running
    let reset;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM mod_sales_orders WHERE id = ${order.id} FOR UPDATE`;
      await tx.invoice.update({ where: { id: invoice.id }, data: { status: 'DRAFT' } });
      reset = api('POST', `/sales/orders/${order.id}/set-to-quotation`, {});
      await new Promise((r) => setTimeout(r, 1500));
    }, { timeout: 10000 });
    const result = await reset;
    assert.equal(result.status, 400, JSON.stringify(result.data));
    assert.equal((await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } })).status, 'CONFIRMED');
  });

  const rewardOf = async (orderId, programId) => {
    const line = await prisma.salesOrderLine.findFirst({ where: { salesOrderId: orderId, loyaltyProgramId: programId } });
    return line ? Math.abs(Number(line.subtotal)) : 0;
  };

  await t.test('15. "cheapest product" discounts one unit of it', async () => {
    const p = await program('Cheapest', { rewards: [{ rewardType: 'discount', discountMode: 'percent', discount: 100, discountApplicability: 'cheapest' }] });
    const order = await quote([[cheap, 100], [dear, 1]]);
    await make(`/sales/orders/${order.id}/rewards`, { programId: p.id });
    assert.equal(await rewardOf(order.id, p.id), 1000);
  });

  await t.test('16. a rule that names a product counts only that product', async () => {
    const p = await program('Buy 3 A', { rules: [{ minimumQty: 3, productIds: [dear.id] }], rewards: [{ rewardType: 'discount', discountMode: 'percent', discount: 10 }] });
    const other = await quote([[cheap, 3], [dear, 1]]);
    const refused = await api('POST', `/sales/orders/${other.id}/rewards`, { programId: p.id });
    assert.equal(refused.status, 400, JSON.stringify(refused.data));
    const enough = await quote([[dear, 3]]);
    await make(`/sales/orders/${enough.id}/rewards`, { programId: p.id });
    assert.equal(await rewardOf(enough.id, p.id), 15000);
  });
});
