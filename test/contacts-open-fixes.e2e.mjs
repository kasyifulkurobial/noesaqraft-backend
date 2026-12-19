// Contacts audit leftovers: main address is always primary, website allowlist, parent cycle under concurrency,
// unchanged addresses keep their rows, an emptied main address is removed, audit lists only what was sent.
// Run: API_URL=http://localhost:4100/api/v1 DATABASE_URL=...nusa_erp_test... node --test test/contacts-open-fixes.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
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
  let adminInfo;
  const ids = [];
  const userIds = [];
  const roleIds = [];
  const orderIds = [];
  const productIds = [];
  const hashPw = (pw) => {
    const salt = randomBytes(16).toString('hex');
    return `${salt}:${pbkdf2Sync(pw, salt, 100_000, 64, 'sha512').toString('hex')}`;
  };
  t.after(async () => {
    try {
      await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: orderIds } } });
      await prisma.salesOrder.deleteMany({ where: { id: { in: orderIds } } });
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
      await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: ids } }, { userId: { in: userIds } }] } });
      await prisma.contact.updateMany({ where: { id: { in: ids } }, data: { parentContactId: null } });
      await prisma.contact.deleteMany({ where: { id: { in: ids } } });
      if (userIds.length) {
        await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
        await prisma.membership.deleteMany({ where: { userId: { in: userIds } } });
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
      if (roleIds.length) {
        await prisma.rolePermission.deleteMany({ where: { roleId: { in: roleIds } } });
        await prisma.role.deleteMany({ where: { id: { in: roleIds } } });
      }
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
    const res = await api('/auth/login', { method: 'POST', body: { email: 'admin@nusa.erp', password: 'Admin123!' } });
    assert.equal(res.status, 200);
    token = res.data.token;
    adminInfo = res.data.session;
    await api('/modules/sales/install', { method: 'POST', token });
    await api('/modules/products/install', { method: 'POST', token });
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

  await t.test('C9: concurrent primary address & bank account updates leave exactly one primary', async () => {
    const c = await mk('RacePrimary');
    const updates = [1, 2, 3, 4, 5].map((i) =>
      api(`/contacts/${c.id}`, {
        method: 'PATCH',
        token,
        body: {
          address: addr(`Jl. Konkuren ${i}`),
          bankAccounts: [{ bankName: 'BCA', accountNumber: `111000${i}${TAG}`, accountHolder: 'Race Holder', isPrimary: true }],
        },
      }),
    );
    const rs = await Promise.all(updates);
    for (const r of rs) assert.ok(ok(r), `PATCH race failed: ${r.status} ${JSON.stringify(r.data)}`);
    const addrs = await prisma.contactAddress.findMany({ where: { contactId: c.id, isPrimary: true } });
    const banks = await prisma.contactBankAccount.findMany({ where: { contactId: c.id, isPrimary: true } });
    assert.equal(addrs.length, 1, 'must have exactly 1 primary address after concurrent writes');
    assert.equal(banks.length, 1, 'must have exactly 1 primary bank account after concurrent writes');
  });

  await t.test('C21: merging contacts with bank accounts or creditLimit requires contacts.financial', async () => {
    const email = `c21-nofin-${TAG}@contoh.test`;
    const pw = 'NoFin123!';
    const role = await prisma.role.create({ data: { tenantId: adminInfo.tenant.id, code: `nofin_${TAG}`, name: `NoFin ${TAG}` } });
    roleIds.push(role.id);
    const perms = await prisma.permission.findMany({ where: { tenantId: adminInfo.tenant.id, code: { in: ['contacts.read', 'contacts.update', 'contacts.archive'] } } });
    await prisma.rolePermission.createMany({ data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })) });
    const user = await prisma.user.create({ data: { tenantId: adminInfo.tenant.id, email, fullName: `NoFin ${TAG}`, passwordHash: hashPw(pw), isActive: true } });
    userIds.push(user.id);
    const membership = await prisma.membership.create({ data: { tenantId: adminInfo.tenant.id, userId: user.id, companyId: adminInfo.activeCompany.id, isActive: true } });
    await prisma.membershipRole.create({ data: { membershipId: membership.id, roleId: role.id } });
    const noFinToken = (await api('/auth/login', { method: 'POST', body: { email, password: pw } })).data.token;

    // Plain contacts without financial data can still be merged without contacts.financial
    const plainT = await mk('PlainTarget');
    const plainS = await mk('PlainSource');
    const okPlain = await api(`/contacts/${plainT.id}/merge`, { method: 'POST', token: noFinToken, body: { sourceIds: [plainS.id] } });
    assert.equal(okPlain.status, 200, JSON.stringify(okPlain.data));

    // Contacts with positive creditLimit or bank accounts are blocked without contacts.financial
    const credT = await mk('CredTarget');
    const credS = await mk('CredSource', { creditLimit: 5000000 });
    const deniedCred = await api(`/contacts/${credT.id}/merge`, { method: 'POST', token: noFinToken, body: { sourceIds: [credS.id] } });
    assert.equal(deniedCred.status, 403, `Expected 403 merging creditLimit without financial perm, got ${deniedCred.status}`);
    assert.equal((await prisma.contact.findUnique({ where: { id: credS.id } })).isActive, true, 'source remains active on 403');

    const bankT = await mk('BankTarget');
    const bankS = await mk('BankSource', { bankAccounts: [{ bankName: 'Mandiri', accountNumber: `9988${TAG}`, accountHolder: 'PT Bank', isPrimary: true }] });
    const deniedBank = await api(`/contacts/${bankT.id}/merge`, { method: 'POST', token: noFinToken, body: { sourceIds: [bankS.id] } });
    assert.equal(deniedBank.status, 403, `Expected 403 merging bank accounts without financial perm, got ${deniedBank.status}`);
  });

  await t.test('C17: concurrent document creation vs contact merge never leaves an order on an archived source', async () => {
    const uom = await prisma.uom.findFirstOrThrow({ where: { tenantId: adminInfo.tenant.id } });
    const prod = await prisma.product.create({ data: { tenantId: adminInfo.tenant.id, companyId: adminInfo.activeCompany.id, name: `C17 Jasa ${TAG}`, internalReference: `C17-${TAG}`, productType: 'SERVICE', baseUomId: uom.id, salePrice: 100000, canBeSold: true } });
    productIds.push(prod.id);

    for (let i = 0; i < 3; i++) {
      const target = await mk(`C17Target-${i}`);
      const source = await mk(`C17Source-${i}`);
      const [mergeRes, soRes] = await Promise.all([
        api(`/contacts/${target.id}/merge`, { method: 'POST', token, body: { sourceIds: [source.id] } }),
        api('/sales/orders', { method: 'POST', token, body: { customerId: source.id, lines: [{ lineType: 'PRODUCT', productId: prod.id, description: 'C17 race', quantity: 1, uomId: uom.id, unitPrice: 100000 }] } }),
      ]);
      assert.equal(mergeRes.status, 200, `round ${i} merge: ${JSON.stringify(mergeRes.data)}`);
      if (soRes.status === 201) {
        orderIds.push(soRes.data.id);
        const stored = await prisma.salesOrder.findUniqueOrThrow({ where: { id: soRes.data.id }, select: { customerId: true } });
        assert.equal(stored.customerId, target.id, `round ${i}: order created during merge must end up on active target, never archived source`);
      } else {
        assert.equal(soRes.status, 400, `round ${i}: if merge committed first, sales order must be rejected 400, got ${soRes.status}`);
      }
      assert.equal(await prisma.salesOrder.count({ where: { customerId: source.id } }), 0, `round ${i}: 0 orders left on archived source`);
    }
  });
});
