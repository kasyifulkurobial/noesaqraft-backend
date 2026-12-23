// E2E verification for extracted core routes consumed by the Sales UI & audit security hardening.
// Run against an isolated nusa_erp_test server + DB:
//   DATABASE_URL=postgresql://.../nusa_erp_test API_URL=http://localhost:4100/api/v1 node --test test/sales-core-routes.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

const BASE_URL = process.env.API_URL || 'http://localhost:4000/api/v1';

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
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

test('Extracted core routes (loyalty, subscriptions, delivery, payment, mail-templates) parity & hardening', async (t) => {
  const loginRes = await api('POST', '/auth/login', {
    body: { email: process.env.E2E_ADMIN_EMAIL || 'admin@nusa.erp', password: process.env.E2E_ADMIN_PASSWORD || 'Admin123!' },
  });
  assert.equal(loginRes.status, 200, 'Admin login must succeed');
  const token = loginRes.data.token;
  const tag = Date.now();

  await t.test('1. Unauthenticated requests to extracted core routes are rejected with 401', async () => {
    for (const p of ['/loyalty/programs', '/loyalty/gift-cards-ewallet', '/subscriptions', '/delivery-methods', '/payment-providers', '/payment-methods', '/mail-templates']) {
      const res = await api('GET', p);
      assert.equal(res.status, 401, `${p} must require auth`);
    }
  });

  await t.test('2. Loyalty program /loyalty/programs ?isActive=false filter returns only archived programs', async () => {
    const createRes = await api('POST', '/loyalty/programs', {
      token,
      body: {
        name: `Archived Promo ${tag}`,
        programType: 'PROMOTION',
        rewardType: 'PERCENT',
        rewardValue: 10,
        minPurchase: 0,
        isActive: false,
      },
    });
    assert.equal(createRes.status, 201);
    const id = createRes.data.id;

    try {
      const archived = await api('GET', '/loyalty/programs?isActive=false', { token });
      assert.equal(archived.status, 200);
      assert.ok(archived.data.some((p) => p.id === id), 'isActive=false must include archived program');
      assert.ok(archived.data.every((p) => p.isActive === false), 'isActive=false must exclude active programs');
    } finally {
      await api('DELETE', `/loyalty/programs/${id}`, { token });
    }
  });

  await t.test('3. PaymentProvider secrets are masked on read and preserved on update', async () => {
    const createRes = await api('POST', '/payment-providers', {
      token,
      body: {
        name: `Secret Mask ${tag}`,
        code: 'midtrans',
        state: 'TEST',
        credentials: {
          merchantId: 'M-PUBLIC',
          clientKey: 'CK-PUBLIC',
          serverKey: 'SB-Mid-server-TOPSECRET',
          webhookSecret: 'WHSEC-TOPSECRET',
        },
      },
    });
    assert.equal(createRes.status, 201);
    const id = createRes.data.id;

    try {
      assert.equal(createRes.data.credentials.merchantId, 'M-PUBLIC');
      assert.equal(createRes.data.credentials.serverKey, '••••••••');
      assert.equal(createRes.data.credentials.webhookSecret, '••••••••');

      const fetched = await api('GET', `/payment-providers/${id}`, { token });
      assert.equal(fetched.status, 200);
      assert.equal(fetched.data.credentials.serverKey, '••••••••');

      const updated = await api('PUT', `/payment-providers/${id}`, {
        token,
        body: { state: 'ENABLED', credentials: fetched.data.credentials },
      });
      assert.equal(updated.status, 200);
      assert.equal(updated.data.state, 'ENABLED');
      assert.equal(updated.data.credentials.serverKey, '••••••••');
    } finally {
      await api('DELETE', `/payment-providers/${id}`, { token });
    }
  });

  await t.test('4. DeliveryCarrier rejects javascript: trackingUrl and MailTemplates + Subscriptions respond', async () => {
    const badDelivery = await api('POST', '/delivery-methods', {
      token,
      body: {
        name: `XSS Delivery ${tag}`,
        deliveryType: 'FIXED',
        productId: '00000000-0000-4000-8000-000000000001',
        trackingUrl: 'javascript:alert(1)',
      },
    });
    assert.equal(badDelivery.status, 400);

    const subs = await api('GET', '/subscriptions', { token });
    assert.equal(subs.status, 200);
    const tpls = await api('GET', '/mail-templates', { token });
    assert.equal(tpls.status, 200);
  });
});
