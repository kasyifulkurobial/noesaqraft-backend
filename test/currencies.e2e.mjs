// Currencies (Odoo res.currency): ISO list per tenant, rates per company, company currency rules, access.
// Needs a running API and DATABASE_URL pointing to an isolated *_test database.
import test from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) throw new Error('currencies.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');

const api = async (method, p, token, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const login = async (email, password) => (await api('POST', '/auth/login', null, { email, password })).data.token;

test('currencies', async (t) => {
  const admin = await login('admin@nusa.erp', 'Admin123!');
  const staff = await login('staff@nusa.erp', 'Staff123!');
  const list = (await api('GET', '/currencies', admin)).data;
  const by = (code) => list.find((c) => c.code === code);
  const usd = by('USD');
  const idr = by('IDR');

  await t.test('ISO list with the company currency active and on top', () => {
    assert.ok(list.length > 100, `${list.length} currencies`);
    assert.equal(list[0].code, 'IDR');
    assert.deepEqual([idr.isActive, idr.isCompanyCurrency, idr.rate, idr.symbol], [true, true, 1, 'Rp']);
    assert.equal(new Set(list.map((c) => c.code)).size, list.length);
  });

  await t.test('rates: latest up to today is current, future ones wait', async () => {
    const r = await api('PATCH', `/currencies/${usd.id}`, admin, { isActive: true, rates: [{ date: '2020-01-01', rate: 0.00007 }, { date: '2021-01-01', rate: 0.0000625 }, { date: '2999-01-01', rate: 1 }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual([r.data.rate, r.data.lastUpdate, r.data.rates.length, r.data.isActive], [0.0000625, '2021-01-01', 3, true]);
  });

  await t.test('invalid input is refused and changes nothing', async () => {
    for (const body of [
      { rates: [{ date: '2020-01-01', rate: 0 }] },
      { rates: [{ date: '2020-02-30', rate: 1 }] },
      { rates: [{ date: '2020-01-01', rate: 1 }, { date: '2020-01-01', rate: 2 }] },
      { name: null },
      { isActive: null },
      { code: 'XYZ' },
    ]) assert.equal((await api('PATCH', `/currencies/${usd.id}`, admin, body)).status, 400, JSON.stringify(body));
    assert.equal((await api('GET', `/currencies/${usd.id}`, admin)).data.rates.length, 3);
  });

  await t.test('company currency stays active and has no rates', async () => {
    assert.equal((await api('PATCH', `/currencies/${idr.id}`, admin, { isActive: false })).status, 400);
    assert.equal((await api('PATCH', `/currencies/${idr.id}`, admin, { rates: [{ date: '2020-01-01', rate: 2 }] })).status, 400);
  });

  await t.test('create: unique code; staff may read but not write', async () => {
    const body = { code: 'QQQ', name: 'Test coin', symbol: 'Q' };
    assert.equal((await api('POST', '/currencies', staff, body)).status, 403);
    assert.equal((await api('PATCH', `/currencies/${usd.id}`, staff, { name: 'x' })).status, 403);
    assert.equal((await api('GET', '/currencies', staff)).status, 200);
    const created = await api('POST', '/currencies', admin, body);
    assert.ok([201, 409].includes(created.status), JSON.stringify(created.data));
    assert.equal((await api('POST', '/currencies', admin, body)).status, 409);
  });

  await t.test('delete: not for staff or the company currency; an unused one goes for good', async () => {
    const id = (await api('GET', '/currencies', admin)).data.find((c) => c.code === 'QQQ').id;
    assert.equal((await api('DELETE', `/currencies/${id}`, staff)).status, 403);
    assert.equal((await api('DELETE', `/currencies/${idr.id}`, admin)).status, 400);
    assert.equal((await api('DELETE', `/currencies/${id}`, admin)).status, 200);
    assert.equal((await api('GET', `/currencies/${id}`, admin)).status, 404);
    // The ISO list is seeded once, so a deleted code does not come back
    assert.ok(!(await api('GET', '/currencies', admin)).data.some((c) => c.code === 'QQQ'));
  });
});
