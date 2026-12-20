// Follow-up audit of Invoicing & Accounting §8: hard lock date race (L1), account tree (A2, A3, A4).
//
// Runs against an API instance connected to an ISOLATED database:
//   DATABASE_URL=...nusa_erp_test PORT=4101 node test/start-test-api.mjs
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4101/api/v1 node --test test/accounting-tree-lockdates.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/nusa_erp_test?schema=public';
const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4101/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL)) {
  throw new Error('accounting-tree-lockdates.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
}

const prisma = new PrismaClient();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.includes('application/json') ? await res.json() : await res.text() };
}
const ok = (r, what) => assert.ok(r.status >= 200 && r.status < 300, `${what}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
const msg = (r) => JSON.stringify(r.data?.message ?? r.data?.error?.message ?? r.data);

test('Accounting: account tree and hard lock date', async (t) => {
  const made = [];
  let A, HQ, T, original;
  let seq = Math.floor(Math.random() * 900000);
  const mk = async (type, parentId, reportGroup = type === 'EXPENSE' ? 'OPERATING_EXPENSE' : undefined) => {
    const r = await api('POST', '/accounting/accounts', { ...A, body: { code: `95${String(++seq).padStart(6, '0')}`, name: `Tree ${seq}`, type, parentId, reportGroup } });
    if (r.data?.id) made.push(r.data.id);
    return r;
  };
  const put = (id, body) => api('PUT', `/accounting/accounts/${id}`, { ...A, body });

  t.after(async () => {
    try {
      // the hard lock date only moves forward through the API: the test puts the company's original value back directly
      if (original) {
        await prisma.accountingLockDates.update({ where: { companyId: HQ }, data: { fiscalLockDate: original.fiscalLockDate, taxLockDate: original.taxLockDate, saleLockDate: original.saleLockDate, purchaseLockDate: original.purchaseLockDate, hardLockDate: original.hardLockDate } });
      } else if (HQ) {
        await prisma.accountingLockDates.deleteMany({ where: { companyId: HQ } });
      }
      await prisma.financialAccount.updateMany({ where: { id: { in: made } }, data: { parentId: null } });
      await prisma.financialAccount.deleteMany({ where: { id: { in: made } } });
    } catch (e) {
      console.log('cleanup error', e.message);
    }
    await prisma.$disconnect();
  });

  await t.test('setup', async () => {
    const login = await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } });
    ok(login, 'login');
    A = { token: login.data.token };
    HQ = login.data.session.activeCompany.id;
    T = login.data.session.tenant.id;
    original = await prisma.accountingLockDates.findUnique({ where: { companyId: HQ } });
  });

  await t.test('L1 — two hard lock dates sent together never move the lock backward', async (st) => {
    const before = original?.hardLockDate ? original.hardLockDate.toISOString().slice(0, 10) : null;
    if (before && before > '2000-01-31') return st.skip(`the company already has a later hard lock date (${before})`);
    for (let round = 0; round < 8; round++) {
      await prisma.accountingLockDates.upsert({
        where: { companyId: HQ },
        create: { tenantId: T, companyId: HQ, hardLockDate: new Date('2000-01-31T00:00:00Z') },
        update: { hardLockDate: new Date('2000-01-31T00:00:00Z') },
      });
      const rs = await Promise.all(['2000-06-30', '2000-03-31'].map((d) => api('PUT', '/accounting/lock-dates', { ...A, body: { hardLockDate: d } })));
      const final = (await prisma.accountingLockDates.findUnique({ where: { companyId: HQ } })).hardLockDate.toISOString().slice(0, 10);
      // whichever ran first, 30 June is the final date: 31 March after it is refused, 31 March before it is moved past
      assert.equal(final, '2000-06-30', `round ${round}: ${rs.map((r) => `${r.status} ${msg(r)}`).join(' | ')}`);
      assert.ok(rs.every((r) => r.status === 200 || r.status === 400), rs.map((r) => r.status).join(','));
    }
    const back = await api('PUT', '/accounting/lock-dates', { ...A, body: { hardLockDate: '2000-03-31' } });
    assert.equal(back.status, 400, msg(back));
    const away = await api('PUT', '/accounting/lock-dates', { ...A, body: { hardLockDate: null } });
    assert.equal(away.status, 400, msg(away));
  });

  await t.test('A2 — no sub-account under an archived parent', async () => {
    const P = await mk('EXPENSE');
    ok(P, 'parent');
    ok(await put(P.data.id, { isActive: false }), 'archive parent');
    const child = await mk('EXPENSE', P.data.id);
    assert.equal(child.status, 400, msg(child));
    assert.match(msg(child), /archived/);
    // moving an existing account under it is refused too
    const other = await mk('EXPENSE');
    ok(other, 'other');
    const move = await put(other.data.id, { parentId: P.data.id });
    assert.equal(move.status, 400, msg(move));
    ok(await put(P.data.id, { isActive: true }), 'restore parent');
    ok(await mk('EXPENSE', P.data.id), 'sub-account under the active parent');
  });

  await t.test('A3 — an account is restored only under an active parent', async () => {
    const P = await mk('EXPENSE');
    const C = await mk('EXPENSE', P.data.id);
    ok(C, 'child');
    ok(await put(C.data.id, { isActive: false }), 'archive child');
    ok(await put(P.data.id, { isActive: false }), 'archive parent');
    const r = await put(C.data.id, { isActive: true });
    assert.equal(r.status, 400, msg(r));
    assert.match(msg(r), /parent account .* is archived/);
    assert.equal((await prisma.financialAccount.findUnique({ where: { id: C.data.id } })).isActive, false);
    // restored together with leaving the parent: accepted
    ok(await put(C.data.id, { isActive: true, parentId: null }), 'restore without the archived parent');
    const after = await prisma.financialAccount.findUnique({ where: { id: C.data.id } });
    assert.deepEqual([after.isActive, after.parentId], [true, null]);
  });

  await t.test('A4 — a cycle through a chain deeper than 20 accounts is refused', async () => {
    const chain = [await mk('EXPENSE')];
    for (let i = 1; i < 24; i++) {
      const next = await mk('EXPENSE', chain[i - 1].data.id);
      ok(next, `chain ${i}`);
      chain.push(next);
    }
    const r = await put(chain[0].data.id, { parentId: chain[23].data.id });
    assert.equal(r.status, 400, msg(r));
    assert.match(msg(r), /Circular/);
    assert.equal((await prisma.financialAccount.findUnique({ where: { id: chain[0].data.id } })).parentId, null);
    // a legitimate move inside the chain still works
    ok(await put(chain[23].data.id, { parentId: chain[0].data.id }), 'leaf moved under the root');
  });

  await t.test('A2 — archiving a parent and creating a sub-account at once never leaves an active child under it', async () => {
    for (let round = 0; round < 5; round++) {
      const P = await mk('EXPENSE');
      const [arch, child] = await Promise.all([put(P.data.id, { isActive: false }), mk('EXPENSE', P.data.id)]);
      const parent = await prisma.financialAccount.findUnique({ where: { id: P.data.id } });
      const activeKids = await prisma.financialAccount.count({ where: { parentId: P.data.id, isActive: true } });
      assert.ok(!(parent.isActive === false && activeKids > 0), `round ${round}: archive ${arch.status}, child ${child.status}`);
    }
  });
});
