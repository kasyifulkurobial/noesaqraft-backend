// Sales breakdown report input validation and quotation template name uniqueness (400/409 instead of 500).
// Run: API_URL=http://localhost:4100/api/v1 DATABASE_URL=...nusa_erp_test... node --test test/sales-report-templates.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.API_URL || 'http://localhost:4100/api/v1';
const api = async (path, { method = 'GET', token, body } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  return { status: r.status, data: d };
};

test('Sales report validation and template names', async (t) => {
  let token;
  const tag = `RT${Date.now().toString(36)}`;
  const made = [];
  t.after(async () => { for (const id of made) await api(`/sales/quotation-templates/${id}`, { method: 'DELETE', token }); });

  await t.test('setup', async () => {
    token = (await api('/auth/login', { method: 'POST', body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data.token;
  });

  await t.test('breakdown: bad groupBy or dates are 400, good ones work', async () => {
    const get = (qs) => api(`/sales/reports/breakdown?${qs}`, { token });
    assert.equal((await get('groupBy=hack')).status, 400);
    assert.equal((await get('startDate=abc')).status, 400);
    assert.equal((await get('endDate=2026-13-45')).status, 400);
    assert.equal((await get('startDate=2026-12-31&endDate=2026-01-01')).status, 400, 'start after end');
    for (const g of ['sales', 'salesperson', 'product', 'customer']) {
      const r = await get(`groupBy=${g}&startDate=2026-01-01&endDate=2026-12-31`);
      assert.equal(r.status, 200, `${g}: ${JSON.stringify(r.data).slice(0, 120)}`);
    }
    assert.equal((await get('')).status, 200, 'no filters');
  });

  await t.test('template names are unique per company: 409, not 500', async () => {
    const a = await api('/sales/quotation-templates', { method: 'POST', token, body: { name: `${tag} A`, lines: [] } });
    assert.equal(a.status, 201);
    made.push(a.data.id);
    assert.equal((await api('/sales/quotation-templates', { method: 'POST', token, body: { name: `${tag} A` } })).status, 409);
    assert.equal((await api('/sales/quotation-templates', { method: 'POST', token, body: { name: `  ${tag} A  ` } })).status, 409, 'trimmed');
    const b = await api('/sales/quotation-templates', { method: 'POST', token, body: { name: `${tag} B` } });
    assert.equal(b.status, 201);
    made.push(b.data.id);
    assert.equal((await api(`/sales/quotation-templates/${b.data.id}`, { method: 'PUT', token, body: { name: `${tag} A` } })).status, 409, 'rename onto another');
    assert.equal((await api(`/sales/quotation-templates/${b.data.id}`, { method: 'PUT', token, body: { name: `${tag} B` , notes: 'same name, own row'} })).status, 200, 'keeping its own name is fine');
    assert.equal((await api(`/sales/quotation-templates/${b.data.id}`, { method: 'PUT', token, body: { name: '   ' } })).status, 400);
  });

  await t.test('two creations of one name at once: one wins, the other is 409', async () => {
    const name = `${tag} RACE`;
    const rs = await Promise.all([1, 2, 3, 4].map(() => api('/sales/quotation-templates', { method: 'POST', token, body: { name } })));
    for (const r of rs) if (r.status === 201) made.push(r.data.id);
    assert.equal(rs.filter((r) => r.status === 201).length, 1);
    assert.ok(rs.every((r) => r.status === 201 || r.status === 409), rs.map((r) => r.status).join(','));
  });
});
