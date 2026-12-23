// The form asks the server for line prices: they must equal what saving a line without a price gives.
// DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4000/api/v1 node --test test/sales-price-lines.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://localhost:4000/api/v1';
const prisma = new PrismaClient();

test('price-lines prices a line the way saving it does', async (t) => {
    let token;
  const call = async (path, body) => {
    const res = await fetch(`${BASE_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    assert.ok(res.ok, `${path}: ${res.status} ${JSON.stringify(data)}`);
    return data;
  };
  const login = await call('/auth/login', { email: 'admin@nusa.erp', password: 'Admin123!' });
  token = login.accessToken || login.token || login.data?.token;
  const me = await (await fetch(`${BASE_URL}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const tenantId = me.tenant?.id || me.user.tenantId;
  const companyId = me.activeCompany?.id || me.user.companyId;
  const tag = Date.now().toString(36);
  const uoms = await prisma.uom.findMany({ where: { tenantId } });
  const pcs = uoms.find((u) => u.symbol === 'pcs');
  const dozen = uoms.find((u) => u.categoryId === pcs.categoryId && Number(u.conversionFactor) / Number(pcs.conversionFactor) === 12);
  const category = await prisma.productCategory.create({ data: { tenantId, companyId, name: `Price ${tag}` } });
  const product = (name, data) => prisma.product.create({ data: { tenantId, companyId, name: `${name} ${tag}`, baseUomId: pcs.id, purchasePrice: 40000, salePrice: 100000, ...data } });
  const inCategory = await product('In category', { categoryId: category.id });
  const other = await product('Other', {});
  const customer = await prisma.contact.create({ data: { tenantId, companyId, type: 'PERSON', name: `Price ${tag}`, isCustomer: true } });
  const list = await call('/product-price-lists', {
    name: `Price ${tag}`,
    priority: 100 + Math.floor(Math.random() * 800),
    isActive: true,
    items: [
      { applyOn: 'ALL', computePrice: 'DISCOUNT', discountPercent: 10 },
      { applyOn: 'ALL', computePrice: 'DISCOUNT', discountPercent: 25, minQuantity: 10 },
      { applyOn: 'CATEGORY', categoryId: category.id, computePrice: 'FORMULA', base: 'STANDARD_PRICE', priceSurcharge: 5000 },
    ],
  });

  // An "all products" rule left active would discount every later test
  t.after(() => prisma.priceList.update({ where: { id: list.id }, data: { isActive: false } }).finally(() => prisma.$disconnect()));

  const lines = [
    { productId: other.id, quantity: 1 },
    { productId: other.id, quantity: 10 },
    { productId: inCategory.id, quantity: 1 },
    ...(dozen ? [{ productId: other.id, quantity: 1, uomId: dozen.id }] : []),
  ];
  const priced = await call('/sales/price-lines', { priceListId: list.id, lines });
  assert.deepEqual(priced.slice(0, 3), [
    { unitPrice: 100000, discountPercent: 10 },
    { unitPrice: 100000, discountPercent: 25 },
    { unitPrice: 45000, discountPercent: null },
  ]);
  if (dozen) assert.deepEqual(priced[3], { unitPrice: 1200000, discountPercent: 25 }, 'a dozen is 12 units: the tier of 10 applies');

  const order = await call('/sales/orders', { customerId: customer.id, priceListId: list.id, lines });
  assert.deepEqual(
    [...order.lines].sort((a, b) => a.sequence - b.sequence).map((l) => [Number(l.unitPrice), Number(l.discountPercent)]),
    priced.map((p) => [p.unitPrice, p.discountPercent ?? 0]),
  );
});
