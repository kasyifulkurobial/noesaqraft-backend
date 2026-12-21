// Sales: search length limit, text/email/currency validation (400 instead of 500), trigram search still works.
// Run: API_URL=http://localhost:4100/api/v1 node --test test/sales-input-limits.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.API_URL || 'http://localhost:4100/api/v1';
const api = async (path, { method = 'GET', token, body } = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
};

test('Sales input limits', async (t) => {
  let token, customerId, uomId, productId, order;
  const tag = `LIM${Date.now().toString().slice(-6)}`;
  const line = (over = {}) => ({ lineType: 'PRODUCT', productId, uomId, quantity: 1, unitPrice: 100, ...over });
  const create = (over = {}, lineOver = {}) => api('/sales/orders', { method: 'POST', token, body: { customerId, lines: [line(lineOver)], ...over } });

  await t.test('setup', async () => {
    token = (await api('/auth/login', { method: 'POST', body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data.token;
    customerId = (await api('/contacts?limit=5', { token })).data.data[0].id;
    const u = (await api('/uom', { token })).data;
    uomId = (Array.isArray(u) ? u : u.data)[0].id;
    productId = (await api('/products', { method: 'POST', token: token, body: { name: `limits ${Date.now()}`, productType: 'SERVICE', baseUomId: uomId, salePrice: 100, purchasePrice: 50, canBeSold: true, canBePurchased: false } })).data.id;
    order = (await create({ customerReference: tag, sourceDocument: `SRC-${tag}` })).data;
    assert.ok(order?.id);
  });

  await t.test('search longer than 100 is refused, 100 works, on every list', async () => {
    const long = 'a'.repeat(101);
    const ok = 'a'.repeat(100);
    for (const path of ['/sales/quotations', '/sales/orders', '/sales/customers', '/sales/subscriptions', '/sales/loyalty-programs']) {
      assert.equal((await api(`${path}?search=${long}`, { token })).status, 400, `${path} with 101 chars`);
      assert.equal((await api(`${path}?search=${ok}`, { token })).status, 200, `${path} with 100 chars`);
    }
  });

  await t.test('search still finds documents by number, reference, source and customer', async () => {
    const byRef = await api(`/sales/quotations?search=${tag.toLowerCase()}`, { token });
    assert.equal(byRef.status, 200);
    assert.ok(byRef.data.data.some((o) => o.id === order.id), 'by customer reference (case-insensitive)');
    const bySrc = await api(`/sales/quotations?search=SRC-${tag}`, { token });
    assert.ok(bySrc.data.data.some((o) => o.id === order.id), 'by source document');
    const byNum = await api(`/sales/quotations?search=${encodeURIComponent(order.documentNumber.slice(3))}`, { token });
    assert.ok(byNum.data.data.some((o) => o.id === order.id), 'by part of the number');
  });

  await t.test('customers list: paging is clamped, a bad flag is a 400, normal use works', async () => {
    const big = await api('/sales/customers?limit=1000&hasOrdersOnly=false', { token });
    assert.equal(big.status, 200, 'an oversized limit is clamped, not refused');
    assert.ok(big.data.data.length <= 100);
    assert.equal((await api('/sales/customers?page=0&hasOrdersOnly=false', { token })).status, 200);
    assert.equal((await api('/sales/customers?hasOrdersOnly=maybe', { token })).status, 400);
    const r = await api('/sales/customers?hasOrdersOnly=false&limit=20&page=1', { token });
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.data.data));
  });

  await t.test('fields over their column size are a 400 (they were a 500)', async () => {
    assert.equal((await create({ customerReference: 'x'.repeat(101) })).status, 400);
    assert.equal((await create({ sourceDocument: 'x'.repeat(101) })).status, 400);
    assert.equal((await create({}, { productNameSnapshot: 'x'.repeat(256) })).status, 400);
    assert.equal((await create({ notes: 'x'.repeat(10_001) })).status, 400);
    assert.equal((await create({ currencyCode: 'idr' })).status, 400);
    assert.equal((await create({ currencyCode: 'RUPIAH-LONG-CODE' })).status, 400);
    assert.equal((await create({ customerReference: 'x'.repeat(100), notes: 'ok', currencyCode: 'IDR' })).status, 201);
  });

  await t.test('cancel reason, email and subscription settings are validated', async () => {
    const r = await api(`/sales/orders/${order.id}/cancel`, { method: 'POST', token, body: { reason: 'x'.repeat(1001) } });
    assert.equal(r.status, 400);
    const mail = (body) => api(`/sales/orders/${order.id}/send-email`, { method: 'POST', token, body });
    assert.equal((await mail({ recipientEmail: 'not-an-email', subject: 's', bodyText: 'b' })).status, 400);
    assert.equal((await mail({ recipientEmail: 'a@example.com', subject: 'line1\r\nBcc: x@evil.test', bodyText: 'b' })).status, 400);
    assert.equal((await mail({ recipientEmail: 'a@example.com', subject: 's'.repeat(256), bodyText: 'b' })).status, 400);
    const fake = '00000000-0000-4000-8000-000000000000';
    const sub = await api(`/sales/subscriptions/${fake}/settings`, { method: 'PATCH', token, body: { nextInvoiceDate: 'abc' } });
    assert.equal(sub.status, 400);
  });

  await t.test('loyalty program: huge reward value is a 400', async () => {
    const r = await api('/sales/loyalty-programs', { method: 'POST', token, body: { name: `${tag} promo`, programType: 'PROMOTION', rewardType: 'FIXED', rewardValue: 1e14, minPurchase: 0 } });
    assert.equal(r.status, 400);
    const r2 = await api('/sales/loyalty-programs', { method: 'POST', token, body: { name: 'x'.repeat(201), programType: 'PROMOTION', rewardType: 'FIXED', rewardValue: 1, minPurchase: 0 } });
    assert.equal(r2.status, 400);
  });
});
