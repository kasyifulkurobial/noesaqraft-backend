// Fiscal positions (Odoo): automatic detection by country, group, state, zip and order; input rules; access.
// Needs a running API and DATABASE_URL pointing to an isolated *_test database.
import test from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) throw new Error('fiscal-positions.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
const TAG = Date.now().toString(36).slice(-5);

const api = async (method, p, token, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
};
const login = async (email, password) => (await api('POST', '/auth/login', null, { email, password })).data.token;

test('fiscal positions', async (t) => {
  const admin = await login('admin@nusa.erp', 'Admin123!');
  const staff = await login('staff@nusa.erp', 'Staff123!');
  // Positions left over from other runs would win the detection
  for (const p of (await api('GET', '/taxes/fiscal-positions', admin)).data) await api('PATCH', `/taxes/fiscal-positions/${p.id}`, admin, { name: p.name, autoApply: false });
  const position = async (name, extra) => {
    const r = await api('POST', '/taxes/fiscal-positions', admin, { name: `${name} ${TAG}`, autoApply: true, ...extra });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const detected = async (countryCode, province, postalCode) => {
    const c = await api('POST', '/contacts', admin, { name: `P ${countryCode} ${province} ${postalCode} ${TAG}`, type: 'COMPANY', isCustomer: true, address: { label: 'Main', street: 's', city: 'c', province, postalCode, countryCode, isPrimary: true } });
    assert.equal(c.status, 201, JSON.stringify(c.data));
    return (await api('GET', `/taxes/fiscal-map/${c.data.id}`, admin)).data.fiscalPositionName?.replace(` ${TAG}`, '') ?? null;
  };

  const ids = {};
  await t.test('the first match in the list wins: zip, state, country, group', async () => {
    ids.zip = (await position('Zip', { countryCode: 'ID', zipFrom: '10000', zipTo: '19999' })).id;
    ids.state = (await position('Bali', { countryCode: 'ID', stateCodes: ['ID-BA'] })).id;
    ids.country = (await position('Domestic', { countryCode: 'ID' })).id;
    ids.group = (await position('Asean', { countryGroup: 'ASEAN' })).id;
    assert.equal(await detected('ID', 'DKI Jakarta', '12950'), 'Zip');
    assert.equal(await detected('ID', 'bali', '80361'), 'Bali');
    assert.equal(await detected('ID', 'ID-BA', '80361'), 'Bali');
    assert.equal(await detected('ID', 'Jawa Barat', '40111'), 'Domestic');
    assert.equal(await detected('SG', 'Central Singapore', '048619'), 'Asean');
    assert.equal(await detected('US', 'Texas', '12950'), null);
  });

  await t.test('reordering changes which position wins', async () => {
    const all = (await api('GET', '/taxes/fiscal-positions', admin)).data.map((p) => p.id);
    const order = [ids.group, ...all.filter((id) => id !== ids.group)];
    assert.equal((await api('PUT', '/taxes/fiscal-positions/order', admin, { ids: order.slice(1) })).status, 400);
    const r = await api('PUT', '/taxes/fiscal-positions/order', admin, { ids: order });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data[0].id, ids.group);
    assert.equal(await detected('ID', 'Bali', '80361'), 'Asean');
  });

  await t.test('input rules; a zip range is padded', async () => {
    for (const body of [
      { countryCode: 'US', countryGroup: 'ASEAN' },
      { countryCode: 'MY', stateCodes: ['ID-BA'] },
      { countryCode: '', stateCodes: ['ID-BA'] },
      { countryCode: '', foreignVat: 'X1' },
      { zipFrom: '200', zipTo: '' },
      { zipFrom: '20000', zipTo: '10000' },
      { countryGroup: 'NOPE' },
      { stateCodes: ['XX-1'] },
    ]) assert.equal((await api('PATCH', `/taxes/fiscal-positions/${ids.country}`, admin, { name: `Domestic ${TAG}`, ...body })).status, 400, JSON.stringify(body));
    // The form sends '' for a cleared selection
    const blank = await position('Blank', { autoApply: false, countryCode: '', countryGroup: '', foreignVat: '', zipFrom: '', zipTo: '' });
    assert.deepEqual([blank.countryCode, blank.countryGroup, blank.foreignVat, blank.zipFrom], [null, null, null, null]);
    const padded = await position('Pad', { countryCode: 'SG', zipFrom: '999', zipTo: '048619' });
    assert.deepEqual([padded.zipFrom, padded.zipTo], ['000999', '048619']);
    await position('VatA', { countryCode: 'MY', foreignVat: 'MY-1' });
    assert.equal((await api('POST', '/taxes/fiscal-positions', admin, { name: `VatB ${TAG}`, countryCode: 'MY', foreignVat: 'MY-2' })).status, 400);
  });

  await t.test('invoice PDF still renders for a customer with a note and foreign tax ID; staff cannot write', async () => {
    await api('PATCH', `/taxes/fiscal-positions/${ids.group}`, admin, { name: `Asean ${TAG}`, countryCode: 'ID', foreignVat: `ID-${TAG}`, note: 'Catatan legal' });
    const c = (await api('POST', '/contacts', admin, { name: `Pdf ${TAG}`, type: 'COMPANY', isCustomer: true, fiscalPositionId: ids.group })).data;
    const draft = await api('POST', '/invoicing/invoices', admin, { documentType: 'CUSTOMER_INVOICE', partnerId: c.id, lines: [{ description: 'Jasa', quantity: 1, unitPrice: 1000 }] });
    assert.equal(draft.status, 201, JSON.stringify(draft.data));
    const pdf = await api('GET', `/invoicing/invoices/${draft.data.id}/pdf`, admin);
    assert.equal(pdf.status, 200, String(pdf.data).slice(0, 200));
    assert.equal((await api('PUT', '/taxes/fiscal-positions/order', staff, { ids: [ids.group] })).status, 403);
  });
});
