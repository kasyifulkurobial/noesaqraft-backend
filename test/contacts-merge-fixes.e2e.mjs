// Contacts audit fixes: merge keeps loyalty points, an archived contact cannot be merged, merge waits for a record being
// posted for a merged contact, a credit limit beyond the column is a 400, an archived contact cannot become a parent,
// validation messages are English, the search text has a length limit, and bank accounts and the credit limit are for
// contacts.financial.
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

  await t.test('5. An archived contact cannot be chosen as a parent (create and edit); an unchanged one does not block edits', async () => {
    const parent = await make('archived parent');
    const other = await make('active parent');
    const child = await make('child', { type: 'PERSON', parentContactId: parent.id });
    assert.equal((await api('POST', `/contacts/${parent.id}/archive`, { token })).status, 200);

    const create = await api('POST', '/contacts', { token, body: { name: `${tag} orphan`, type: 'PERSON', parentContactId: parent.id } });
    assert.equal(create.status, 400, JSON.stringify(create.data));
    assert.match(JSON.stringify(create.data), /parent contact is archived/);

    const reassign = await api('PATCH', `/contacts/${other.id}`, { token, body: { parentContactId: parent.id } });
    assert.equal(reassign.status, 400, JSON.stringify(reassign.data));

    // The child already sits under the (now archived) parent: editing it without touching the parent still works
    const rename = await api('PATCH', `/contacts/${child.id}`, { token, body: { notes: 'still editable', parentContactId: parent.id } });
    assert.equal(rename.status, 200, JSON.stringify(rename.data));

    // Restored, it can be chosen again
    assert.equal((await api('POST', `/contacts/${parent.id}/restore`, { token })).status, 200);
    const again = await api('PATCH', `/contacts/${other.id}`, { token, body: { parentContactId: parent.id } });
    assert.equal(again.status, 200, JSON.stringify(again.data));
  });

  await t.test('6. Tax identity validation messages are English', async () => {
    const digits = await api('POST', '/contacts', { token, body: { name: `${tag} npwp`, type: 'COMPANY', taxIdType: 'NPWP', taxIdNumber: 'abc-def' } });
    assert.equal(digits.status, 400);
    assert.match(JSON.stringify(digits.data), /NPWP must contain digits only/);
    const noType = await api('POST', '/contacts', { token, body: { name: `${tag} notype`, type: 'COMPANY', taxIdNumber: '0123456789012345' } });
    assert.equal(noType.status, 400);
    assert.match(JSON.stringify(noType.data), /Choose the tax identity type/);
    assert.doesNotMatch(JSON.stringify([digits.data, noType.data]), /hanya|Pilih|Terjadi/);
  });

  await t.test('7. The search text has a length limit (400 beyond it); the limit itself is accepted', async () => {
    const ok100 = await api('GET', `/contacts?search=${'a'.repeat(100)}`, { token });
    assert.equal(ok100.status, 200, JSON.stringify(ok100.data));
    const tooLong = await api('GET', `/contacts?search=${'a'.repeat(101)}`, { token });
    assert.equal(tooLong.status, 400, JSON.stringify(tooLong.data));
    assert.match(JSON.stringify(tooLong.data), /Search text must be at most 100 characters/);
    // The customers and vendors lists share the limit
    assert.equal((await api('GET', `/contacts/customers?search=${'a'.repeat(101)}`, { token })).status, 400);
    assert.equal((await api('GET', `/contacts/vendors?search=${'a'.repeat(101)}`, { token })).status, 400);
  });

  await t.test('8. Searching still finds contacts by name, email, phone and tax number', async () => {
    const c = await make('Searchable Sejahtera', { email: `find.${Date.now()}@example.test`, phone: '0215550199', taxIdType: 'NPWP', taxIdNumber: '0123456789012399' });
    for (const q of ['searchable sejahtera', c.email.toUpperCase(), '5550199', '0123.4567.8901.2399']) {
      const r = await api('GET', `/contacts?search=${encodeURIComponent(q)}`, { token });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.ok(r.data.data.some((x) => x.id === c.id), `search "${q}" finds the contact`);
    }
  });

  // ---- contacts.financial: bank accounts and the credit limit ---------------------------------------------------------
  const staff = { token: '', companyId: '', tenantId: '' };
  const staffMake = async (body) => api('POST', '/contacts', { token: staff.token, body: { type: 'COMPANY', ...body } });

  await t.test('9. Without contacts.financial a reply leaves out bank accounts and the credit limit; the list never carries them', async () => {
    const login = await api('POST', '/auth/login', { body: { email: 'staff@nusa.erp', password: 'Staff123!' } });
    assert.equal(login.status, 200);
    staff.token = login.data.token;
    staff.companyId = login.data.session.activeCompany.id;
    staff.tenantId = (await prisma.company.findUniqueOrThrow({ where: { id: staff.companyId }, select: { tenantId: true } })).tenantId;

    // The administrator sees both in the detail
    const full = await make('financial admin', { creditLimit: 7_500_000, bankAccounts: [{ bankName: 'BCA', accountNumber: '4455667788', accountHolder: 'Fin Holder', isPrimary: true }] });
    assert.equal(full.creditLimit, '7500000.00');
    assert.equal(full.bankAccounts.length, 1);
    // ...but not in the list, for anyone
    const adminList = await api('GET', `/contacts?search=${encodeURIComponent(tag + ' financial admin')}`, { token });
    const row = adminList.data.data.find((x) => x.id === full.id);
    assert.ok(row, 'the contact is listed');
    assert.equal('bankAccounts' in row, false);
    assert.equal('creditLimit' in row, false);

    // A contact of the staff member's company, with both set
    const own = await prisma.contact.create({
      data: {
        tenantId: staff.tenantId, companyId: staff.companyId, type: 'COMPANY', name: `${tag} financial staff`, isCustomer: true, creditLimit: 9_000_000, taxIdType: 'NPWP', taxIdNumber: '0123456789012311',
        bankAccounts: { create: [{ tenantId: staff.tenantId, companyId: staff.companyId, bankName: 'BCA', accountNumber: '1234567890', accountHolder: 'Secret Holder', isPrimary: true }] },
      },
    });
    ids.push(own.id);
    staff.contactId = own.id;

    const detail = await api('GET', `/contacts/${own.id}`, { token: staff.token });
    assert.equal(detail.status, 200, JSON.stringify(detail.data));
    assert.equal(detail.data.name, `${tag} financial staff`);
    assert.equal('creditLimit' in detail.data, false, 'no credit limit for the staff member');
    assert.equal('bankAccounts' in detail.data, false, 'no bank accounts for the staff member');
    assert.equal(detail.data.taxIdNumber, '0123456789012311', 'the tax identity stays visible (invoices need it)');
    assert.doesNotMatch(JSON.stringify(detail.data), /Secret Holder|1234567890\b/);

    const list = await api('GET', `/contacts?search=${encodeURIComponent(tag + ' financial staff')}`, { token: staff.token });
    const staffRow = list.data.data.find((x) => x.id === own.id);
    assert.ok(staffRow);
    assert.doesNotMatch(JSON.stringify(staffRow), /Secret Holder|1234567890\b|creditLimit|bankAccounts/);
  });

  await t.test('10. Without contacts.financial a request that sets them is 403; leaving them out works and keeps what is stored', async () => {
    const withLimit = await staffMake({ name: `${tag} staff limit`, creditLimit: 1000 });
    assert.equal(withLimit.status, 403, JSON.stringify(withLimit.data));
    assert.match(JSON.stringify(withLimit.data), /contacts\.financial/);
    const withBank = await staffMake({ name: `${tag} staff bank`, bankAccounts: [{ bankName: 'BCA', accountNumber: '1', accountHolder: 'X' }] });
    assert.equal(withBank.status, 403, JSON.stringify(withBank.data));

    const plain = await staffMake({ name: `${tag} staff plain`, isCustomer: true });
    assert.equal(plain.status, 201, JSON.stringify(plain.data));
    ids.push(plain.data.id);

    assert.equal((await api('PATCH', `/contacts/${staff.contactId}`, { token: staff.token, body: { creditLimit: 0 } })).status, 403);
    assert.equal((await api('PATCH', `/contacts/${staff.contactId}`, { token: staff.token, body: { bankAccounts: [] } })).status, 403, 'an empty list would erase the accounts');
    const rename = await api('PATCH', `/contacts/${staff.contactId}`, { token: staff.token, body: { notes: 'edited by staff' } });
    assert.equal(rename.status, 200, JSON.stringify(rename.data));

    const stored = await prisma.contact.findUniqueOrThrow({ where: { id: staff.contactId }, include: { bankAccounts: true } });
    assert.equal(stored.bankAccounts.length, 1, 'the bank account is still there');
    assert.equal(stored.creditLimit.toFixed(2), '9000000.00', 'so is the credit limit');
  });

  await t.test('11. contacts.financial is held by the company administrator and not by an employee', async () => {
    const holders = async (code) => prisma.rolePermission.count({ where: { role: { code }, permission: { code: 'contacts.financial' } } });
    assert.ok((await holders('company-admin')) >= 1, 'company-admin has it');
    assert.equal(await holders('employee'), 0, 'employee does not');
  });
});
