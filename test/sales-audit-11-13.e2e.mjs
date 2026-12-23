// POS leaves narrow programs to Sales; dropping an attribute value keeps used variants whole; no price in another currency.
// DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4000/api/v1 node --test test/sales-audit-11-13.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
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

test('audit points 11-13', async (t) => {
  const login = await make('/auth/login', { email: 'admin@nusa.erp', password: 'Admin123!' });
  token = login.accessToken || login.token || login.data?.token;
  const me = (await api('GET', '/auth/me')).data;
  const tenantId = me.tenant?.id || me.user.tenantId;
  const companyId = me.activeCompany?.id || me.user.companyId;
  const tag = Date.now().toString(36).slice(-6).toUpperCase();
  const pcs = await prisma.uom.findFirstOrThrow({ where: { tenantId, symbol: 'pcs' } });
  const product = await prisma.product.create({ data: { tenantId, companyId, name: `A13 ${tag}`, baseUomId: pcs.id, purchasePrice: 0, salePrice: 100000 } });
  const customer = await prisma.contact.create({ data: { tenantId, companyId, type: 'PERSON', name: `A13 ${tag}`, isCustomer: true } });
  const cleanup = [];
  t.after(async () => {
    // Active programs and price lists would change the totals of later tests
    for (const undo of cleanup) await undo();
    await prisma.$disconnect();
  });

  await t.test('11. POS does not apply a program with a cap or a product list', async () => {
    const coupon = async (code, reward) => {
      const program = await make('/sales/loyalty-programs', { name: code, programType: 'COUPON', promoCode: code, rewards: [{ rewardType: 'discount', discountMode: 'percent', ...reward }] });
      cleanup.push(() => prisma.loyaltyProgram.update({ where: { id: program.id }, data: { isActive: false } }));
      return (await make('/pos/loyalty/calculate-rewards', { subtotal: 1000000, promoCode: code }));
    };
    for (const [code, reward] of [[`CAP${tag}`, { discount: 50, discountMaxAmount: 20000 }], [`ONE${tag}`, { discount: 50, discountApplicability: 'specific', discountProductIds: [product.id] }]]) {
      const result = await coupon(code, reward);
      assert.equal(result.appliedCoupon, null, code);
      assert.match(result.couponMessage, /Point of Sale/);
    }
    assert.equal((await coupon(`ALL${tag}`, { discount: 10 })).appliedCoupon.discountAmount, 100000, 'a plain voucher still works');
  });

  await t.test('12. a used variant is archived with its values, an unused one is deleted', async () => {
    const name = `A12 ${tag}`;
    const attribute = (await make('/product-variants/attributes', { name, values: [{ name: 'S', code: 'S' }, { name: 'M', code: 'M' }, { name: 'L', code: 'L' }] })).find((a) => a.name === name);
    const value = Object.fromEntries(attribute.values.map((v) => [v.name, v.id]));
    const tpl = await make('/product-variants/templates', { name, skuPrefix: `A12${tag}`, productType: 'GOODS', baseUomId: pcs.id, salePrice: 100, purchasePrice: 50, attributeIds: [attribute.id] });
    await make(`/product-variants/templates/${tpl.id}/variants`, { selections: [{ attributeId: attribute.id, valueIds: Object.values(value) }] });
    const variantOf = (id) => prisma.product.findFirst({ where: { templateId: tpl.id, variantValues: { some: { attributeValueId: id } } } });
    const used = await variantOf(value.S);
    const unused = await variantOf(value.M);
    const order = await make('/sales/orders', { customerId: customer.id, lines: [{ productId: used.id, quantity: 1 }] });

    const patched = await api('PATCH', `/product-variants/templates/${tpl.id}/attributes/${attribute.id}`, { valueIds: [value.L] });
    assert.equal(patched.status, 200, JSON.stringify(patched.data));
    const kept = await prisma.product.findUnique({ where: { id: used.id }, include: { variantValues: true } });
    assert.equal(kept?.isActive, false);
    assert.equal(kept.variantValues.length, 1);
    assert.equal((await prisma.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: order.id } })).productId, used.id);
    assert.equal(await prisma.product.findUnique({ where: { id: unused.id } }), null);
  });

  await t.test('13. a USD price list does not price an IDR quotation', async () => {
    const list = await make('/product-price-lists', { name: `USD ${tag}`, currencyCode: 'USD', priority: 1 + Math.floor(Math.random() * 900), isActive: true, items: [{ applyOn: 'PRODUCT', productId: product.id, computePrice: 'FIXED', fixedPrice: 10 }] });
    cleanup.push(() => prisma.priceList.update({ where: { id: list.id }, data: { isActive: false } }));
    const line = { customerId: customer.id, lines: [{ productId: product.id, quantity: 1 }] };
    const refused = await api('POST', '/sales/orders', { ...line, priceListId: list.id });
    assert.equal(refused.status, 400, JSON.stringify(refused.data));
    assert.match(refused.data.message, /USD/);
    assert.equal((await api('POST', '/sales/price-lines', { priceListId: list.id, lines: line.lines })).data[0].unitPrice, 100000);
    // Report amounts are Rupiah: confirming a USD order must not move them
    const totals = async () => {
      const get = async (path) => (await api('GET', path)).data;
      const sum = (rows) => rows.reduce((acc, r) => acc + (r.totalRevenue ?? r.revenue ?? 0), 0);
      return {
        dashboard: (await get('/sales/dashboard')).totalConfirmedAmount,
        ...Object.fromEntries(await Promise.all(['sales', 'salesperson', 'product', 'customer'].map(async (g) => [g, sum((await get(`/sales/reports/breakdown?groupBy=${g}`)).rows)]))),
      };
    };
    const before = await totals();
    const usd = await make('/sales/orders', { ...line, priceListId: list.id, currencyCode: 'USD' });
    assert.equal(Number(usd.lines[0].unitPrice), 10);
    await make(`/sales/orders/${usd.id}/confirm`, {});
    assert.deepEqual(await totals(), before);

    // The automatic price of POS and Retail must not take it either, even with the higher priority
    const idr = await make('/product-price-lists', { name: `IDR ${tag}`, priority: 0, isActive: true, items: [{ applyOn: 'PRODUCT', productId: product.id, computePrice: 'FIXED', fixedPrice: 90000 }] });
    cleanup.push(() => prisma.priceList.update({ where: { id: idr.id }, data: { isActive: false } }));
    const { ProductPriceListsService } = createRequire(import.meta.url)('../dist/modules/products/product-price-lists.service.js');
    const auto = await ProductPriceListsService.prototype.resolve(prisma, { tenantId, companyId, productIds: [product.id], at: new Date() });
    assert.equal(auto.get(product.id)?.priceListId, idr.id);
  });
});
