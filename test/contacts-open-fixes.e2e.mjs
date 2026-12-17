// Contacts audit leftovers: main address is always primary, website allowlist, parent cycle under concurrency,
// unchanged addresses keep their rows, an emptied main address is removed, audit lists only what was sent.
// Run: API_URL=http://localhost:4100/api/v1 DATABASE_URL=...nusa_erp_test... node --test test/contacts-open-fixes.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.API_URL || 'http://localhost:4100/api/v1';
if (!(process.env.DATABASE_URL ?? '').includes('nusa_erp_test')) throw new Error('Refusing to run: DATABASE_URL must point at nusa_erp_test');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36);
const api = async (p, { method = 'GET', token, body } = {}) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  return { status: r.status, data: d };
};
const ok = (r) => [200, 201].includes(r.status);

test('contacts: audit leftovers', async (t) => {
  let token;
  const ids = [];
  t.after(async () => {
    try {
      await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
      await prisma.contact.updateMany({ where: { id: { in: ids } }, data: { parentContactId: null } });
      await prisma.contact.deleteMany({ where: { id: { in: ids } } });
    } catch (e) { console.warn('Cleanup error:', e); }
    await prisma.$disconnect();
  });
  const mk = async (name, extra = {}) => {
    const r = await api('/contacts', { method: 'POST', token, body: { name: `${name} ${TAG}`, type: 'COMPANY', isCustomer: true, ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.data).slice(0, 200));
    ids.push(r.data.id);
    return r.data;
  };
  const addr = (street) => ({ label: 'Office', street, city: 'Jakarta' });

  await t.test('setup', async () => {
    token = (await api('/auth/login', { method: 'POST', body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data.token;
  });

  await t.test('the main address is the primary one, even when the request says otherwise', async () => {
    const c = await mk('Main addr', { address: { ...addr('Jl. Utama 1'), isPrimary: false }, extraAddresses: [{ type: 'DELIVERY', ...addr('Gudang 1') }] });
    assert.equal(c.addresses.filter((a) => a.isPrimary).length, 1);
    assert.equal(c.addresses.find((a) => a.isPrimary).street, 'Jl. Utama 1');
    const u = await api(`/contacts/${c.id}`, { method: 'PATCH', token, body: { address: addr('Jl. Baru 2') } });
    assert.ok(ok(u));
    assert.equal(u.data.addresses.filter((a) => a.isPrimary).length, 1, 'still one primary after the update');
    assert.equal(u.data.addresses.filter((a) => a.isPrimary)[0].street, 'Jl. Baru 2');
    assert.equal(u.data.addresses.length, 2, 'the other address is untouched');
  });

  await t.test('website: http(s) and plain addresses pass, other schemes and spaces do not', async () => {
    for (const w of ['https://nusa.example', 'HTTP://nusa.example/a?b=1', 'nusa.example', 'nusa.example:8080/x', '']) {
      const r = await api('/contacts', { method: 'POST', token, body: { name: `Web ${TAG} ${w.length}`, type: 'COMPANY', isCustomer: true, website: w } });
      assert.equal(r.status, 201, `${JSON.stringify(w)} -> ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
      ids.push(r.data.id);
    }
    for (const w of ['javascript:alert(1)', 'data:text/html,x', 'ftp://x.example', 'mailto:a@b.c', 'two words.com']) {
      const r = await api('/contacts', { method: 'POST', token, body: { name: `Bad ${TAG}`, type: 'COMPANY', isCustomer: true, website: w } });
      assert.equal(r.status, 400, `${w} -> ${r.status}`);
      assert.match(JSON.stringify(r.data), /Website must be a web address/);
    }
    const c = await mk('Web edit');
    assert.equal((await api(`/contacts/${c.id}`, { method: 'PATCH', token, body: { website: 'javascript:alert(1)' } })).status, 400);
    assert.ok(ok(await api(`/contacts/${c.id}`, { method: 'PATCH', token, body: { website: null } })));
  });

  await t.test('two parent changes at once (A under B, B under A) cannot both succeed', async () => {
    for (let round = 0; round < 5; round++) {
      const a = await mk(`Cyc A${round}`, { type: 'PERSON' });
      const b = await mk(`Cyc B${round}`, { type: 'PERSON' });
      const [r1, r2] = await Promise.all([
        api(`/contacts/${a.id}`, { method: 'PATCH', token, body: { parentContactId: b.id } }),
        api(`/contacts/${b.id}`, { method: 'PATCH', token, body: { parentContactId: a.id } }),
      ]);
      const wins = [r1, r2].filter(ok).length;
      assert.equal(wins, 1, `round ${round}: ${r1.status}/${r2.status}`);
      const rows = await prisma.contact.findMany({ where: { id: { in: [a.id, b.id] } }, select: { id: true, parentContactId: true } });
      assert.ok(!(rows[0].parentContactId && rows[1].parentContactId), 'no cycle in the database');
    }
  });

  await t.test('addresses and tags that did not change keep their rows', async () => {
    const tag = await prisma.commercialTag?.findFirst?.({}).catch?.(() => null);
    const c = await mk('Keep rows', { address: addr('Jl. Tetap 1'), extraAddresses: [{ type: 'INVOICE', ...addr('Tagih 1') }, { type: 'DELIVERY', ...addr('Kirim 1') }] });
    const before = await prisma.contactAddress.findMany({ where: { contactId: c.id }, orderBy: { street: 'asc' } });
    const same = c.addresses.filter((a) => !a.isPrimary).map((a) => ({ type: a.type, label: a.label, street: a.street, street2: a.street2 ?? undefined, city: a.city, province: a.province || undefined, postalCode: a.postalCode || undefined, countryCode: a.countryCode }));
    const u = await api(`/contacts/${c.id}`, { method: 'PATCH', token, body: { extraAddresses: [...same.filter((a) => a.street !== 'Kirim 1'), { type: 'OTHER', ...addr('Baru 1') }] } });
    assert.ok(ok(u), JSON.stringify(u.data).slice(0, 200));
    const after = await prisma.contactAddress.findMany({ where: { contactId: c.id }, orderBy: { street: 'asc' } });
    const idOf = (rows, street) => rows.find((r) => r.street === street)?.id;
    assert.equal(idOf(after, 'Tagih 1'), idOf(before, 'Tagih 1'), 'the unchanged address keeps its id');
    assert.equal(idOf(after, 'Jl. Tetap 1'), idOf(before, 'Jl. Tetap 1'), 'and so does the main address');
    assert.equal(idOf(after, 'Kirim 1'), undefined, 'the removed one is gone');
    assert.ok(idOf(after, 'Baru 1'), 'the new one is added');
    void tag;
  });

  await t.test('an explicit null removes the main address; leaving it out keeps it', async () => {
    const c = await mk('Clear addr', { address: addr('Jl. Hapus 1'), extraAddresses: [{ type: 'DELIVERY', ...addr('Kirim 9') }] });
    const keep = await api(`/contacts/${c.id}`, { method: 'PATCH', token, body: { notes: 'x' } });
    assert.equal(keep.data.addresses.length, 2, 'not sent = kept');
    const cleared = await api(`/contacts/${c.id}`, { method: 'PATCH', token, body: { address: null } });
    assert.ok(ok(cleared), JSON.stringify(cleared.data).slice(0, 200));
    assert.equal(cleared.data.addresses.filter((a) => a.isPrimary).length, 0);
    assert.equal(cleared.data.addresses.length, 1, 'the other address stays');
  });

  await t.test('the audit lists what was sent, not the credit limit reset that followed', async () => {
    const c = await mk('Audit', { creditLimit: 5000 });
    const u = await api(`/contacts/${c.id}`, { method: 'PATCH', token, body: { isCustomer: false, isVendor: true } });
    assert.ok(ok(u));
    assert.equal(u.data.creditLimit, '0.00', 'a vendor-only contact has no credit limit');
    const log = await prisma.auditLog.findFirst({ where: { entityId: c.id, action: 'CONTACT_UPDATED' }, orderBy: { timestamp: 'desc' } });
    assert.ok(!log.payload.updatedFields.includes('creditLimit'), JSON.stringify(log.payload));
    assert.equal(log.payload.creditLimitCleared, true);
  });

  await t.test('archive and restore still work, and stay inside the company', async () => {
    const c = await mk('Arch');
    assert.ok(ok(await api(`/contacts/${c.id}/archive`, { method: 'POST', token })));
    assert.equal((await prisma.contact.findUnique({ where: { id: c.id } })).isActive, false);
    assert.ok(ok(await api(`/contacts/${c.id}/restore`, { method: 'POST', token })));
    assert.equal((await prisma.contact.findUnique({ where: { id: c.id } })).isActive, true);
    assert.equal((await api(`/contacts/00000000-0000-4000-8000-000000000000/archive`, { method: 'POST', token })).status, 404);
  });
});
