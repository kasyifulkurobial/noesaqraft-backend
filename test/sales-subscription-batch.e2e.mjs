// Recurring invoicing reads the due subscriptions in batches of 100: more than one batch must all be invoiced exactly once.
// Run: API_URL=http://localhost:4100/api/v1 DATABASE_URL=...nusa_erp_test... node --test test/sales-subscription-batch.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.API_URL || 'http://localhost:4100/api/v1';
if (!(process.env.DATABASE_URL ?? '').includes('nusa_erp_test')) throw new Error('Refusing to run: DATABASE_URL must point at nusa_erp_test');
const prisma = new PrismaClient();
const COUNT = 105;

test('process-recurring handles more than one batch', async (t) => {
  let headers, tenantId, companyId, customerId, productId, planId;
  const orderIds = [];

  t.after(async () => {
    try {
      const invoices = await prisma.invoice.findMany({ where: { salesOrderId: { in: orderIds } }, select: { id: true } });
      const invIds = invoices.map((i) => i.id);
      const entries = await prisma.journalEntry.findMany({ where: { invoiceId: { in: invIds } }, select: { id: true } });
      const ids = entries.map((e) => e.id);
      await prisma.journalEntryLine.deleteMany({ where: { entryId: { in: ids } } });
      await prisma.journalEntry.deleteMany({ where: { id: { in: ids } } });
      await prisma.invoiceLine.deleteMany({ where: { invoiceId: { in: invIds } } });
      await prisma.invoice.deleteMany({ where: { id: { in: invIds } } });
      await prisma.stockMovement.deleteMany({ where: { operation: { salesOrderId: { in: orderIds } } } });
      await prisma.stockOperationLine.deleteMany({ where: { operation: { salesOrderId: { in: orderIds } } } });
      await prisma.stockOperation.deleteMany({ where: { salesOrderId: { in: orderIds } } });
      await prisma.salesOrderTag.deleteMany({ where: { salesOrderId: { in: orderIds } } });
      await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: orderIds } } });
      await prisma.salesOrder.deleteMany({ where: { id: { in: orderIds } } });
      if (planId) await prisma.subscriptionPlan.deleteMany({ where: { id: planId } });
    } catch (e) {
      console.warn('Cleanup error:', e);
    }
    await prisma.$disconnect();
  });

  const api = async (path, method = 'GET', body) => {
    const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data };
  };

  await t.test('setup: login, plan, 105 confirmed subscriptions made due', async () => {
    const login = await (await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@nusa.erp', password: 'Admin123!' }) })).json();
    const me = await (await fetch(`${BASE}/auth/me`, { headers: { Authorization: `Bearer ${login.token}` } })).json();
    tenantId = me.tenant?.id || me.user?.tenantId;
    companyId = me.activeCompany?.id || me.user?.companyId;
    headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${login.token}`, 'X-Company-Id': companyId };
    customerId = (await prisma.contact.findFirst({ where: { tenantId, companyId, isActive: true } })).id;
    productId = (await prisma.product.findFirst({ where: { tenantId, companyId, isActive: true } })).id;
    const plan = await api('/sales/subscriptions/plans', 'POST', { name: `Batch ${Date.now()}`, billingPeriodValue: 1, billingPeriodUnit: 'MONTH', sequence: 99 });
    assert.equal(plan.status, 201);
    planId = plan.data.id;

    for (let i = 0; i < COUNT; i++) {
      const o = await api('/sales/orders', 'POST', { customerId, isSubscription: true, subscriptionPlanId: planId, lines: [{ productId, quantity: 1, unitPrice: 1000 }] });
      assert.equal(o.status, 201, JSON.stringify(o.data).slice(0, 150));
      orderIds.push(o.data.id);
      const c = await api(`/sales/orders/${o.data.id}/confirm`, 'POST');
      assert.ok([200, 201].includes(c.status), `confirm ${c.status} ${JSON.stringify(c.data).slice(0, 200)}`);
    }
    await prisma.salesOrder.updateMany({ where: { id: { in: orderIds } }, data: { nextInvoiceDate: new Date(Date.now() - 3 * 86400000) } });
  });

  await t.test('one run invoices all of them, each exactly once', async () => {
    const run = await api('/sales/subscriptions/process-recurring', 'POST');
    assert.ok([200, 201].includes(run.status));
    assert.ok(run.data.processedCount >= COUNT, `processed ${run.data.processedCount}, skipped ${run.data.skippedCount}`);
    const grouped = await prisma.invoice.groupBy({ by: ['salesOrderId'], where: { salesOrderId: { in: orderIds } }, _count: true });
    assert.equal(grouped.length, COUNT, 'every subscription got an invoice');
    assert.ok(grouped.every((g) => g._count === 1), 'none invoiced twice');
    const still = await prisma.salesOrder.count({ where: { id: { in: orderIds }, nextInvoiceDate: { lte: new Date() } } });
    assert.equal(still, 0, 'every next invoice date moved forward');
  });

  await t.test('a second run bills nothing again', async () => {
    const before = await prisma.invoice.count({ where: { salesOrderId: { in: orderIds } } });
    await api('/sales/subscriptions/process-recurring', 'POST');
    assert.equal(await prisma.invoice.count({ where: { salesOrderId: { in: orderIds } } }), before);
  });
});
