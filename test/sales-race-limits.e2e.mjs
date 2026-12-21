// Sales: send-email/confirm race and numeric limits (400 instead of 500).
// Run: API_URL=http://localhost:4100/api/v1 node --test test/sales-race-limits.e2e.mjs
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

test('Sales race and limits', async (t) => {
  let token, customerId, uomId, productId;
  const mk = (line = {}) => api('/sales/orders', { method: 'POST', token, body: { customerId, lines: [{ lineType: 'PRODUCT', productId, uomId, quantity: 1, unitPrice: 100, ...line }] } });

  await t.test('setup', async () => {
    token = (await api('/auth/login', { method: 'POST', body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data.token;
    customerId = (await api('/contacts?limit=5', { token })).data.data[0].id;
    const u = (await api('/uom', { token })).data;
    uomId = (Array.isArray(u) ? u : u.data)[0].id;
    productId = (await api('/products', { method: 'POST', token: token, body: { name: `race ${Date.now()}`, productType: 'SERVICE', baseUomId: uomId, salePrice: 100, purchasePrice: 50, canBeSold: true, canBePurchased: false } })).data.id;
  });

  await t.test('too-large numbers are refused with 400, not 500', async () => {
    for (const line of [
      { quantity: 1e9, unitPrice: 1e9 },
      { quantity: 1e12 },
      { unitPrice: 1e14 },
      { costPrice: 1e14 },
      { sequence: 3_000_000_000 },
    ]) {
      const r = await mk(line);
      assert.equal(r.status, 400, `${JSON.stringify(line)} -> ${r.status} ${JSON.stringify(r.data).slice(0, 150)}`);
    }
    // within the field limits but the total overflows: refused by the service
    const big = await mk({ quantity: 99_999_999, unitPrice: 99_999_999 });
    assert.equal(big.status, 400);
    assert.match(JSON.stringify(big.data), /too large/);
    assert.equal((await mk({ quantity: 2, unitPrice: 100 })).status, 201);
  });

  await t.test('update is refused too', async () => {
    const o = await mk();
    const r = await api(`/sales/orders/${o.data.id}`, { method: 'PATCH', token, body: { lines: [{ lineType: 'PRODUCT', productId, uomId, quantity: 1e9, unitPrice: 1e9 }] } });
    assert.equal(r.status, 400);
  });

  await t.test('send-email never moves a confirmed order back to SENT', async () => {
    for (let i = 0; i < 16; i++) {
      const o = await mk();
      const id = o.data.id;
      const email = api(`/sales/orders/${id}/send-email`, { method: 'POST', token, body: { recipientEmail: 'a@example.com', subject: 's', bodyText: 'b' } });
      await new Promise((r) => setTimeout(r, 5 + (i % 8) * 8));
      const conf = api(`/sales/orders/${id}/confirm`, { method: 'POST', token });
      const [e, c] = await Promise.all([email, conf]);
      const final = (await api(`/sales/orders/${id}`, { token })).data;
      assert.ok([200, 201].includes(e.status), `email ${e.status}`);
      if (c.status === 200 || c.status === 201) {
        assert.equal(final.status, 'CONFIRMED', `order ${i}: confirmed, but final status ${final.status}`);
      }
    }
  });

  await t.test('mark-sent, lock and unlock still work and refuse wrong states', async () => {
    const o = await mk();
    const id = o.data.id;
    assert.equal((await api(`/sales/orders/${id}/mark-sent`, { method: 'POST', token })).data.status, 'SENT');
    assert.equal((await api(`/sales/orders/${id}/mark-sent`, { method: 'POST', token })).status, 400);
    assert.equal((await api(`/sales/orders/${id}/lock`, { method: 'POST', token })).status, 400);
    await api(`/sales/orders/${id}/confirm`, { method: 'POST', token });
    assert.equal((await api(`/sales/orders/${id}/lock`, { method: 'POST', token })).data.isLocked, true);
    assert.equal((await api(`/sales/orders/${id}/unlock`, { method: 'POST', token })).data.isLocked, false);
  });
});
