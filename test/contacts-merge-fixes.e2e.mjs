// Contacts audit fixes: merge keeps loyalty points, an archived contact cannot be merged, merge waits for a record being
// posted for a merged contact, and a credit limit beyond the column is a 400.
// Run against an isolated API: API_URL=http://127.0.0.1:4100/api/v1 DATABASE_URL=...nusa_erp_test node --test test/contacts-merge-fixes.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://localhost:4000/api/v1';
const prisma = new PrismaClient();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

test('Contacts: merge and credit limit fixes', async (t) => {
  const tag = `MF-${Date.now()}`;
  let token = '';
  const ids = [];
  const make = async (name, extra = {}) => {
    const r = await api('POST', '/contacts', { token, body: { name: `${tag} ${name}`, type: 'COMPANY', isCustomer: true, ...extra } });
    assert.equal(r.status, 201, `create ${name}: ${JSON.stringify(r.data)}`);
    ids.push(r.data.id);
    return r.data;
  };

  t.after(async () => {
    try {
      await prisma.contact.updateMany({ where: { id: { in: ids } }, data: { parentContactId: null } });
      await prisma.contact.deleteMany({ where: { id: { in: ids } } });
    } catch {}
    await prisma.$disconnect();
  });

  await t.test('0. Setup', async () => {
    const r = await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } });
    assert.equal(r.status, 200);
    token = r.data.token;
  });

  await t.test('1. Merging adds the loyalty points of the merged contact to the kept one', async () => {
    const target = await make('points target');
    const source = await make('points source');
    await prisma.contact.update({ where: { id: target.id }, data: { loyaltyPoints: 20 } });
    await prisma.contact.update({ where: { id: source.id }, data: { loyaltyPoints: 500 } });

    const r = await api('POST', `/contacts/${target.id}/merge`, { token, body: { sourceIds: [source.id] } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.moved['loyalty points'], 500);

    const [t2, s2] = await Promise.all([
      prisma.contact.findUnique({ where: { id: target.id }, select: { loyaltyPoints: true } }),
      prisma.contact.findUnique({ where: { id: source.id }, select: { loyaltyPoints: true, isActive: true } }),
    ]);
    assert.equal(t2.loyaltyPoints, 520, 'kept contact has its own points plus the merged ones');
    assert.equal(s2.loyaltyPoints, 0, 'the merged contact keeps none, so nothing is counted twice');
    assert.equal(s2.isActive, false);
  });

  await t.test('2. A contact that is already archived (merged before) is refused', async () => {
    const target = await make('again target');
    const source = await make('again source');
    const first = await api('POST', `/contacts/${target.id}/merge`, { token, body: { sourceIds: [source.id] } });
    assert.equal(first.status, 200);
    const noteBefore = (await prisma.contact.findUnique({ where: { id: source.id }, select: { notes: true } })).notes;

    const other = await make('again other target');
    const second = await api('POST', `/contacts/${other.id}/merge`, { token, body: { sourceIds: [source.id] } });
    assert.equal(second.status, 400, JSON.stringify(second.data));
    assert.match(JSON.stringify(second.data), /Archived contacts cannot be merged/);

    const noteAfter = (await prisma.contact.findUnique({ where: { id: source.id }, select: { notes: true } })).notes;
    assert.equal(noteAfter, noteBefore, 'the note that says where the contact went is not rewritten');
  });

  await t.test('3. A merge waits for a record being posted for a merged contact and then carries it over', async () => {
    const target = await make('lock target');
    const source = await make('lock source');
    const row = await prisma.contact.findUnique({ where: { id: source.id }, select: { tenantId: true, companyId: true } });

    const HOLD_MS = 1500;
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    // A transaction that has inserted a record for the source (it holds a share lock on the source row through the foreign key) but not committed yet
    const writer = prisma.$transaction(
      async (tx) => {
        await tx.contactBankAccount.create({
          data: { tenantId: row.tenantId, companyId: row.companyId, contactId: source.id, bankName: 'BCA', accountNumber: `${Date.now()}`.slice(-10), accountHolder: 'Late Holder', isPrimary: true },
        });
        await gate;
      },
      { timeout: 20_000 },
    );
    await new Promise((r) => setTimeout(r, 300)); // the insert is in place

    const started = Date.now();
    const merge = api('POST', `/contacts/${target.id}/merge`, { token, body: { sourceIds: [source.id] } });
    setTimeout(() => release(), HOLD_MS);
    const [res] = await Promise.all([merge, writer]);
    const elapsed = Date.now() - started;

    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.ok(elapsed >= HOLD_MS - 200, `the merge should have waited for the open transaction (took ${elapsed} ms)`);
    const accounts = await prisma.contactBankAccount.findMany({ where: { contactId: target.id } });
    assert.equal(accounts.length, 1, 'the record posted while the merge waited moved to the kept contact');
    assert.equal(await prisma.contactBankAccount.count({ where: { contactId: source.id } }), 0, 'nothing stays behind on the archived contact');
  });

  await t.test('4. A credit limit beyond the column is a 400, not a server error', async () => {
    const create = await api('POST', '/contacts', { token, body: { name: `${tag} huge`, type: 'COMPANY', isCustomer: true, creditLimit: 1e15 } });
    assert.equal(create.status, 400, JSON.stringify(create.data));
    assert.match(JSON.stringify(create.data), /Credit limit cannot exceed/);

    const c = await make('limit holder', { creditLimit: 5_000_000 });
    const update = await api('PATCH', `/contacts/${c.id}`, { token, body: { creditLimit: 1e15 } });
    assert.equal(update.status, 400, JSON.stringify(update.data));

    const edge = await api('PATCH', `/contacts/${c.id}`, { token, body: { creditLimit: 9_999_999_999_999.99 } });
    assert.equal(edge.status, 200, JSON.stringify(edge.data));
    assert.equal(edge.data.creditLimit, '9999999999999.99');
  });
});
