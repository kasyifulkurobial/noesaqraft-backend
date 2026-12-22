// Sales: numbers sent by a client (quantities, prices, percentages, counts) are validated the same way everywhere: letters, empty
// text, NaN/Infinity, arrays, objects, booleans and values beyond the column range are a 400 with a readable message, never a
// 500 or a silent 0; valid decimals (and plain decimal text such as "5.5") still work.
//
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/quantity-validation.e2e.mjs
//
// Garbage requests use made-up ids: the body is validated before anything is looked up, so they need no fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) {
  throw new Error('quantity-validation.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
}
const prisma = new PrismaClient();
const TAG = `QTY-${Date.now().toString(36).slice(-5).toUpperCase()}`;
const FAKE = '00000000-0000-4000-8000-000000000000';
const RAW = (text) => `__RAW__${text}__RAW__`;

async function api(method, path, { token, body } = {}) {
  const json = body === undefined ? undefined : JSON.stringify(body).replace(/"__RAW__(.*?)__RAW__"/g, '$1');
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: json,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}
const messagesOf = (r) => [r.data?.message, ...(r.data?.error?.details ?? [])].flat().filter((m) => typeof m === 'string');
const ok = (r, what) => assert.ok(r.status >= 200 && r.status < 300, `${what}: HTTP ${r.status} ${JSON.stringify(r.data)}`);

/** Values that are not numbers */
const NOT_A_NUMBER = ['abc', '', ' ', '12abc', '1e5', 'NaN', 'Infinity', '-Infinity', '0x10', [], [5], {}, true, false, RAW('1e999'), RAW('-1e999')];
const TOO_LARGE = [1e15, 1e30];

test('Sales: quantity and amount validation', async (t) => {
  const created = { orders: [], templates: [], programs: [], plans: [], teams: [], products: [], contacts: [] };
  let token, tenantId, uom, customer, product;
  const A = () => ({ token });

  t.after(async () => {
    for (const id of created.orders) await api('DELETE', `/sales/orders/${id}`, A());
    for (const id of created.templates) await api('DELETE', `/sales/quotation-templates/${id}`, A());
    for (const id of created.programs) await api('DELETE', `/sales/loyalty-programs/${id}`, A());
    for (const id of created.plans) await api('DELETE', `/sales/subscriptions/plans/${id}`, A());
    for (const id of created.teams) await api('DELETE', `/sales-teams/${id}`, A());
    await prisma.product.deleteMany({ where: { id: { in: created.products } } }).catch(() => {});
    await prisma.contact.deleteMany({ where: { id: { in: created.contacts } } }).catch(() => {});
    await prisma.$disconnect();
  });

  /** Every garbage value at the field must give a 400 whose messages name `label` */
  async function refuse(method, path, build, label, values = NOT_A_NUMBER) {
    await Promise.all(
      values.map(async (value) => {
        const r = await api(method, path, { ...A(), body: build(value) });
        const shown = JSON.stringify(value) ?? String(value);
        assert.equal(r.status, 400, `${method} ${path} ${label} = ${shown}: HTTP ${r.status} ${JSON.stringify(r.data)?.slice(0, 300)}`);
        assert.ok(
          messagesOf(r).some((m) => label.test(m)),
          `${method} ${path} ${label} = ${shown}: no readable message about the field in ${JSON.stringify(messagesOf(r))}`,
        );
      }),
    );
  }

  await t.test('setup', async () => {
    const login = (await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data;
    token = login.token;
    tenantId = login.session.tenant.id;
    const companyId = login.session.activeCompany.id;
    uom = await prisma.uom.findFirst({ where: { tenantId, symbol: 'pcs' } });
    assert.ok(uom, 'master data of the test database');
    customer = await prisma.contact.create({ data: { tenantId, companyId, type: 'COMPANY', name: `${TAG} customer`, isCustomer: true } });
    created.contacts.push(customer.id);
    const r = await api('POST', '/products', { ...A(), body: { name: `${TAG} goods`, internalReference: `${TAG}-goods`, productType: 'GOODS', baseUomId: uom.id, salePrice: 100, purchasePrice: 50, canBeSold: true, canBePurchased: false } });
    ok(r, 'product');
    product = r.data;
    created.products.push(product.id);
  });

  await t.test('order and quotation lines: quantity, unit price, cost price, discount, sequence', async () => {
    const soLine = (extra) => ({ customerId: FAKE, lines: [{ lineType: 'PRODUCT', productId: FAKE, uomId: FAKE, quantity: 1, unitPrice: 1, ...extra }] });
    await refuse('POST', '/sales/orders', (v) => soLine({ quantity: v }), /Quantity/);
    await refuse('POST', '/sales/orders', (v) => soLine({ unitPrice: v }), /Unit price/);
    await refuse('POST', '/sales/orders', (v) => soLine({ costPrice: v }), /Cost price/);
    await refuse('POST', '/sales/orders', (v) => soLine({ discountPercent: v }), /Discount/);
    await refuse('POST', '/sales/orders', (v) => soLine({ sequence: v }), /Sequence/);
    await refuse('PATCH', `/sales/orders/${FAKE}`, (v) => ({ lines: soLine({ quantity: v }).lines }), /Quantity/);
    await refuse('PATCH', `/sales/orders/${FAKE}`, (v) => ({ lines: soLine({ unitPrice: v }).lines }), /Unit price/);
    await refuse('PATCH', `/sales/orders/${FAKE}`, (v) => ({ version: v }), /Version/);
    await refuse('POST', '/sales/orders', (v) => soLine({ quantity: v }), /Quantity/, TOO_LARGE);
    await refuse('POST', '/sales/orders', (v) => soLine({ unitPrice: v }), /Unit price/, TOO_LARGE);
    await refuse('POST', '/sales/orders', (v) => soLine({ quantity: v }), /Quantity/, [-1, -0.0001]);
    await refuse('POST', '/sales/orders', (v) => soLine({ quantity: v }), /at most 4 decimals/, [0.00001, 1.123456]);
    await refuse('POST', '/sales/orders', (v) => soLine({ discountPercent: v }), /Discount/, [-1, 100.01]);
  });

  await t.test('lists: page and limit must be numbers', async () => {
    for (const path of ['/sales/orders', '/sales/quotations', '/sales/subscriptions']) {
      for (const q of ['page=abc', 'limit=12abc', 'page=1.5', 'limit=', 'page=1e2']) {
        const r = await api('GET', `${path}?${q}`, A());
        assert.notEqual(r.status, 500, `${path}?${q}`);
        if (q !== 'limit=') assert.equal(r.status, 400, `${path}?${q}: HTTP ${r.status}`);
      }
      assert.equal((await api('GET', `${path}?page=1&limit=10`, A())).status, 200, path);
    }
  });

  await t.test('quotation templates: line quantity, price, discount, validity, sequence', async () => {
    const tpl = (extra) => ({ name: TAG, ...extra });
    const line = (extra) => ({ lineType: 'PRODUCT', productId: FAKE, name: 'Line', quantity: 1, unitPrice: 1, ...extra });
    await refuse('POST', '/sales/quotation-templates', (v) => tpl({ lines: [line({ quantity: v })] }), /Quantity/);
    await refuse('POST', '/sales/quotation-templates', (v) => tpl({ lines: [line({ unitPrice: v })] }), /Unit price/);
    await refuse('POST', '/sales/quotation-templates', (v) => tpl({ lines: [line({ discountPercent: v })] }), /Discount/);
    await refuse('POST', '/sales/quotation-templates', (v) => tpl({ lines: [line({ sequence: v })] }), /Sequence/);
    await refuse('POST', '/sales/quotation-templates', (v) => tpl({ validityDays: v }), /Validity/);
    await refuse('POST', '/sales/quotation-templates', (v) => tpl({ sequence: v }), /Sequence/);
    await refuse('PUT', `/sales/quotation-templates/${FAKE}`, (v) => ({ lines: [line({ quantity: v })] }), /Quantity/);
    await refuse('PUT', `/sales/quotation-templates/${FAKE}`, (v) => ({ validityDays: v }), /Validity/);
    await refuse('POST', '/sales/quotation-templates', (v) => tpl({ lines: [line({ quantity: v })] }), /Quantity/, TOO_LARGE);
  });

  await t.test('loyalty programs and promo rewards: reward value, minimum purchase, usage limits', async () => {
    const prog = (extra) => ({ name: TAG, programType: 'PROMOTION', rewardType: 'FIXED', rewardValue: 1, minPurchase: 0, ...extra });
    await refuse('POST', '/sales/loyalty-programs', (v) => prog({ rewardValue: v }), /Reward value/);
    await refuse('POST', '/sales/loyalty-programs', (v) => prog({ minPurchase: v }), /Minimum purchase/);
    await refuse('POST', '/sales/loyalty-programs', (v) => prog({ usageLimit: v }), /Usage limit/, NOT_A_NUMBER);
    await refuse('POST', '/sales/loyalty-programs', (v) => prog({ perCustomerLimit: v }), /Per-customer limit/);
    await refuse('POST', '/sales/loyalty-programs', (v) => prog({ rewardValue: v }), /Reward value/, TOO_LARGE);
    await refuse('PATCH', `/sales/loyalty-programs/${FAKE}`, (v) => ({ rewardValue: v }), /Reward value/);
    await refuse('PATCH', `/sales/loyalty-programs/${FAKE}`, (v) => ({ minPurchase: v }), /Minimum purchase/);
  });

  await t.test('subscription plans, close reasons and sales teams: counts and targets', async () => {
    const plan = (extra) => ({ name: TAG, ...extra });
    await refuse('POST', '/sales/subscriptions/plans', (v) => plan({ billingPeriodValue: v }), /Billing period/);
    await refuse('POST', '/sales/subscriptions/plans', (v) => plan({ autoCloseLimit: v }), /Auto-close limit/);
    await refuse('POST', '/sales/subscriptions/plans', (v) => plan({ sequence: v }), /Sequence/);
    await refuse('PATCH', `/sales/subscriptions/plans/${FAKE}`, (v) => ({ billingPeriodValue: v }), /Billing period/);
    await refuse('POST', '/sales/subscriptions/close-reasons', (v) => ({ name: TAG, sequence: v }), /Sequence/);
    await refuse('POST', '/sales-teams', (v) => ({ name: TAG, invoicingTarget: v }), /Invoicing target/);
    await refuse('POST', '/sales-teams', (v) => ({ name: TAG, assignmentMax: v }), /Assignment limit/);
    await refuse('PATCH', `/sales-teams/${FAKE}`, (v) => ({ sequence: v }), /Sequence/);
  });

  await t.test('valid decimals still work, also as plain decimal text', async () => {
    const so = await api('POST', '/sales/orders', { ...A(), body: { customerId: customer.id, lines: [{ lineType: 'PRODUCT', productId: product.id, uomId: uom.id, quantity: 2.5, unitPrice: 100.5, discountPercent: 12.5 }] } });
    ok(so, 'sales order with 2.5');
    created.orders.push(so.data.id);
    assert.equal(Number(so.data.lines[0].quantity), 2.5);
    const tiny = await api('POST', '/sales/orders', { ...A(), body: { customerId: customer.id, lines: [{ lineType: 'PRODUCT', productId: product.id, uomId: uom.id, quantity: '0.0001', unitPrice: '10.5' }] } });
    ok(tiny, 'quantity "0.0001" as text');
    created.orders.push(tiny.data.id);
    assert.equal(Number(tiny.data.lines[0].quantity), 0.0001);
    const patch = await api('PATCH', `/sales/orders/${so.data.id}`, { ...A(), body: { version: so.data.version, lines: [{ lineType: 'PRODUCT', productId: product.id, uomId: uom.id, quantity: 3.1415, unitPrice: 99.99 }] } });
    ok(patch, 'edit quantity to 3.1415');
    assert.equal(Number(patch.data.lines[0].quantity), 3.1415);

    const tpl = await api('POST', '/sales/quotation-templates', { ...A(), body: { name: `${TAG} template`, validityDays: 30, lines: [{ lineType: 'PRODUCT', productId: product.id, name: 'Line', quantity: 1.5, unitPrice: 10, discountPercent: 5 }] } });
    ok(tpl, 'quotation template');
    created.templates.push(tpl.data.id);
    const prog = await api('POST', '/sales/loyalty-programs', { ...A(), body: { name: `${TAG} promo`, programType: 'PROMOTION', rewardType: 'FIXED', rewardValue: 1000.5, minPurchase: 0, isActive: false } });
    ok(prog, 'promotion');
    created.programs.push(prog.data.id);
    const plan = await api('POST', '/sales/subscriptions/plans', { ...A(), body: { name: `${TAG} plan`, billingPeriodValue: 2, billingPeriodUnit: 'MONTH', autoCloseLimit: 0 } });
    ok(plan, 'subscription plan');
    created.plans.push(plan.data.id);
    const team = await api('POST', '/sales-teams', { ...A(), body: { name: `${TAG} team`, invoicingTarget: 1000.5, assignmentMax: 10 } });
    ok(team, 'sales team');
    created.teams.push(team.data.id);
  });

  await t.test('the limit of a column is reached exactly, one more is a 400', async () => {
    const line = (quantity) => ({ customerId: customer.id, lines: [{ lineType: 'PRODUCT', productId: product.id, uomId: uom.id, quantity, unitPrice: 1 }] });
    const edge = await api('POST', '/sales/orders', { ...A(), body: line(99999999999.9999) });
    if (edge.status === 201) created.orders.push(edge.data.id);
    assert.notEqual(edge.status, 500, `99999999999.9999: ${JSON.stringify(edge.data)?.slice(0, 200)}`);
    const over = await api('POST', '/sales/orders', { ...A(), body: line(100000000000) });
    assert.equal(over.status, 400);
    assert.ok(messagesOf(over).some((m) => /at most/.test(m)), JSON.stringify(messagesOf(over)));
  });
});
