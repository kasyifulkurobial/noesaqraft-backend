// Card balances survive deletes; free shipping only discounts delivery lines.
// pnpm build && DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4000/api/v1 node --test test/sales-loyalty-safety.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { Prisma } = createRequire(import.meta.url)('@prisma/client');
const { rewardLinesOf } = createRequire(import.meta.url)('../dist/modules/sales/sales-rewards.service.js');
const BASE_URL = process.env.API_URL || 'http://localhost:4000/api/v1';
const api = async (method, path, token, body) => {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
};

test('free shipping discounts delivery lines only', () => {
  const d = (n) => new Prisma.Decimal(n);
  const line = (productId, amount) => ({ lineType: 'PRODUCT', isOptional: false, productId, quantity: d(1), unitPrice: d(amount), discountPercent: d(0), discountAmount: d(0), subtotal: d(amount), taxAmount: d(0), totalAmount: d(amount), taxCodeId: null });
  const program = { id: 'p', name: 'Ongkir', rewardType: 'PERCENT', rewardValue: d(0), rewards: [{ rewardType: 'free_shipping', discountMaxAmount: d(0) }] };
  const lines = [line('goods', 50000000), line('courier', 20000)];
  const run = (ids) => rewardLinesOf(program, lines, d(0), 2, { deliveryProductIds: new Set(ids) });
  assert.equal(run([]), null, 'no carrier, no discount');
  assert.equal(Number(run(['courier']).untaxed), 20000);
});

test('cards with a balance cannot be deleted, directly or with their program', async () => {
  const login = (await api('POST', '/auth/login', null, { email: 'admin@nusa.erp', password: 'Admin123!' })).data;
  const token = login.accessToken || login.token || login.data?.token;
  const make = async (path, body) => {
    const r = await api('POST', path, token, body);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const program = await make('/loyalty/gift-cards-ewallet', { name: `Safety ${Date.now()}`, programType: 'GIFT_CARD' });
  const [card] = await make(`/loyalty/gift-cards-ewallet/${program.id}/cards/generate`, { mode: 'ANONYMOUS', quantity: 1, points: 50000 });

  assert.equal((await api('DELETE', `/loyalty/gift-cards-ewallet/cards/${card.id}`, token)).status, 400);
  assert.equal((await api('DELETE', `/loyalty/gift-cards-ewallet/${program.id}`, token)).status, 400);
  assert.equal((await api('DELETE', `/loyalty/programs/${program.id}`, token)).status, 400);
  assert.equal(Number((await api('GET', `/loyalty/gift-cards-ewallet/cards/${card.id}`, token)).data.points), 50000);

  const empty = await make('/loyalty/gift-cards-ewallet', { name: `Empty ${Date.now()}`, programType: 'GIFT_CARD' });
  assert.equal((await api('DELETE', `/loyalty/gift-cards-ewallet/${empty.id}`, token)).status, 200);
});
