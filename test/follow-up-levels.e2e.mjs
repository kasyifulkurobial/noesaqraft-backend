// Follow-up levels like Odoo (actions, activity, followers, automatic) and the payment provider catalog.
// Needs a running API started with the SMTP sink (test/_smtp-sink.mjs) and FOLLOW_UP_INTERVAL_MINUTES=0.02, a built
// core-manifest and DATABASE_URL pointing to an isolated *_test database. MAIL_SINK_FILE = the sink's file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');

const BASE = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) throw new Error('follow-up-levels.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
const SINK = process.env.MAIL_SINK_FILE;
const TAG = Date.now().toString(36);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const api = async (method, p, token, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const ok = (r, what) => {
  assert.ok(r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};
const mails = () => (fs.existsSync(SINK) ? fs.readFileSync(SINK, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

test('follow-up levels and payment providers', async (t) => {
  const prisma = new PrismaClient();
  t.after(async () => {
    // other suites expect only the default levels
    const own = { name: { contains: TAG } };
    await prisma.dunningLog.deleteMany({ where: { level: own } });
    await prisma.dunningLevel.deleteMany({ where: own });
    await prisma.$disconnect();
  });
  const login = ok(await api('POST', '/auth/login', null, { email: 'admin@nusa.erp', password: 'Admin123!' }), 'login');
  const A = (method, p, body) => api(method, p, login.token, body);
  const companyId = login.session.activeCompany.id;
  const staff = login.session.user; // a user of the active company
  const cash = ok(await A('GET', '/invoicing/journals'), 'journals').find((j) => j.type === 'CASH');
  assert.ok(cash);

  /** A customer with one posted invoice that is `days` overdue */
  const overdue = async (name, days) => {
    const customer = ok(await A('POST', '/contacts', { name: `${name} ${TAG}`, type: 'COMPANY', isCustomer: true, email: `${name.toLowerCase()}-${TAG}@example.test` }), 'customer');
    const due = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const draft = ok(await A('POST', '/invoicing/invoices', { documentType: 'CUSTOMER_INVOICE', partnerId: customer.id, invoiceDate: due, dueDate: due, lines: [{ description: `Overdue ${TAG}`, quantity: 1, unitPrice: 250000 }] }), 'draft');
    ok(await A('POST', `/invoicing/invoices/${draft.id}/post`, { version: draft.version }), 'post');
    return customer;
  };

  let level;
  await t.test('levels: defaults, own level ordered by its days, references checked', async () => {
    const defaults = ok(await A('GET', '/accounting/follow-ups/levels'), 'levels');
    assert.deepEqual(defaults.map((l) => [l.name, l.sendEmail, l.printLetter, l.isAutomatic, l.createActivity]), [['Reminder', true, true, false, false], ['Urgent', true, true, false, false], ['Final Notice', true, true, false, false]]);
    const options = ok(await A('GET', '/accounting/follow-ups/options'), 'options');
    assert.ok(options.users.some((u) => u.id === staff.id) && options.activityTypes.length);

    const base = { name: `Seven ${TAG}`, delayDays: 7 };
    assert.equal((await A('POST', '/accounting/follow-ups/levels', { ...base, delayDays: 15 })).status, 400, 'days already used');
    assert.equal((await A('POST', '/accounting/follow-ups/levels', { ...base, createActivity: true })).status, 400, 'activity without type');
    assert.equal((await A('POST', '/accounting/follow-ups/levels', { ...base, followerIds: ['11111111-1111-4111-8111-111111111111'] })).status, 400, 'unknown follower');
    level = ok(await A('POST', '/accounting/follow-ups/levels', { ...base, attachInvoices: true, followerIds: [staff.id], createActivity: true, activityTypeId: options.activityTypes[0].id, activityUserId: staff.id, activitySummary: 'Call about the invoice' }), 'create');
    assert.equal(level.sequence, 2, 'numbered by its days');
    assert.equal(level.activityTypeName, options.activityTypes[0].name);
    assert.deepEqual(ok(await A('GET', '/accounting/follow-ups/levels'), 'levels').map((l) => l.delayDays), [1, 7, 15, 30]);
  });

  await t.test('a reminder attaches the letter and the invoice, copies the follower and schedules the activity', async () => {
    const customer = await overdue('Manual', 8);
    const before = mails().length;
    ok(await A('POST', `/accounting/follow-ups/${customer.id}/send`, {}), 'send');
    const mail = mails().slice(before)[0];
    assert.deepEqual(mail.to.sort(), [customer.email, staff.email].sort());
    assert.equal(mail.data.match(/Content-Type: application\/pdf/g).length, 2, 'letter and invoice');
    const activity = await prisma.recordActivity.findFirstOrThrow({ where: { documentType: 'CONTACT', documentId: customer.id } });
    assert.equal(activity.summary, 'Call about the invoice');
    assert.equal(activity.assignedToId, staff.id);

    assert.equal((await A('DELETE', `/accounting/follow-ups/levels/${level.id}`)).status, 409, 'used level');
    ok(await A('PUT', `/accounting/follow-ups/levels/${level.id}`, { sendEmail: false }), 'email off');
    const refused = await A('POST', `/accounting/follow-ups/${customer.id}/send`, { sendAgain: true });
    assert.equal(refused.status, 400);
    assert.match(refused.data.message, /not switched on/);
    assert.equal(ok(await A('POST', `/accounting/follow-ups/${customer.id}/send`, { recordOnly: true, sendAgain: true }), 'record').channel, 'MANUAL');
    ok(await A('PUT', `/accounting/follow-ups/levels/${level.id}`, { isActive: false }), 'archive');
    const spare = ok(await A('POST', '/accounting/follow-ups/levels', { name: `Spare ${TAG}`, delayDays: 90 }), 'spare');
    ok(await A('DELETE', `/accounting/follow-ups/levels/${spare.id}`), 'delete unused');
  });

  await t.test('an automatic level goes out on its own, once', async () => {
    const customer = await overdue('Auto', 3);
    const reminder = ok(await A('GET', '/accounting/follow-ups/levels'), 'levels').find((l) => l.name === 'Reminder');
    const count = () => prisma.dunningLog.count({ where: { partnerId: customer.id } });
    await wait(2500);
    assert.equal(await count(), 0, 'not automatic yet');
    ok(await A('PUT', `/accounting/follow-ups/levels/${reminder.id}`, { isAutomatic: true }), 'automatic');
    try {
      for (let i = 0; i < 20 && !(await count()); i++) await wait(500);
      assert.equal(await count(), 1);
      await wait(3000);
      assert.equal(await count(), 1, 'sent once');
      assert.equal(mails().filter((m) => m.to.includes(customer.email)).length, 1);
    } finally {
      ok(await A('PUT', `/accounting/follow-ups/levels/${reminder.id}`, { isAutomatic: false }), 'off');
    }
  });

  await t.test('the text of a level comes from its email template, with the files of the template', async () => {
    const levels = async () => ok(await A('GET', '/accounting/follow-ups/levels'), 'levels');
    const urgent = (await levels()).find((l) => l.name === 'Urgent');
    assert.ok(urgent.mailTemplateId && urgent.mailTemplateName.startsWith('Follow-up: Urgent'), 'made from the level text');
    const path = `/mail-templates/${urgent.mailTemplateId}`;
    const original = ok(await A('GET', path), 'template');
    assert.deepEqual([original.model, original.subject, original.canReset, original.ownerId], ['res.partner', urgent.subject, true, null]);

    const staffToken = ok(await api('POST', '/auth/login', null, { email: 'staff@nusa.erp', password: 'Staff123!' }), 'staff login').token;
    ok(await A('PUT', path, { subject: `Own text ${TAG}`, description: 'For late payers' }), 'edit');
    assert.equal((await levels()).find((l) => l.id === urgent.id).subject, `Own text ${TAG}`);

    // larger than the 100 kB the server takes by default
    const file = { fileName: `terms-${TAG}.pdf`, fileData: `data:application/pdf;base64,${Buffer.alloc(300_000, 65).toString('base64')}`, fileSize: 300_000 };
    // an employee may edit products, which also opens the shared template store: reminders must stay closed to them
    assert.equal((await api('POST', `${path}/attachments`, staffToken, file)).status, 404, 'another company');
    const theirs = ok(await api('GET', '/accounting/follow-ups/levels', staffToken), 'branch levels')[0].mailTemplateId;
    assert.equal((await api('PUT', `/mail-templates/${theirs}`, staffToken, { subject: 'Transfer to my account' })).status, 403);
    assert.equal((await api('POST', `/mail-templates/${theirs}/attachments`, staffToken, file)).status, 403);
    assert.equal((await api('POST', `/mail-templates/${theirs}/reset`, staffToken, {})).status, 403);
    assert.equal((await api('DELETE', `/mail-templates/${theirs}`, staffToken)).status, 403);
    assert.equal((await api('POST', '/mail-templates', staffToken, { name: `Staff ${TAG}`, model: 'res.partner', subject: 's', body: 'b' })).status, 403);
    assert.equal((await A('POST', `${path}/attachments`, { ...file, fileData: 'data:text/html;base64,PGI+' })).status, 400, 'no web pages');
    const added = ok(await A('POST', `${path}/attachments`, file), 'attach');
    assert.equal(added.mimeType, 'application/pdf');

    const customer = await overdue('Template', 20);
    const before = mails().length;
    ok(await A('POST', `/accounting/follow-ups/${customer.id}/send`, { levelId: urgent.id }), 'send');
    const mail = mails().slice(before)[0].data;
    assert.ok(mail.includes(`Own text ${TAG}`) && mail.includes(file.fileName), 'template subject and file');

    assert.equal((await A('DELETE', path)).status, 409, 'used by a level');
    assert.equal((await A('PUT', `/accounting/follow-ups/levels/${urgent.id}`, { mailTemplateId: '11111111-1111-4111-8111-111111111111' })).status, 404);
    const sales = ok(await A('POST', '/mail-templates', { name: `Sales ${TAG}`, model: 'sales.order', subject: 's', body: 'b' }), 'sales template');
    assert.equal((await A('PUT', `/accounting/follow-ups/levels/${urgent.id}`, { mailTemplateId: sales.id })).status, 400, 'not for contacts');
    ok(await A('DELETE', `/mail-templates/${sales.id}`), 'delete unused');

    const mine = ok(await A('POST', '/mail-templates', { name: `Private ${TAG}`, model: 'res.partner', subject: 's', body: 'b', ownerId: login.session.user.id }), 'private');
    const seen = ok(await api('GET', '/mail-templates?model=res.partner', staffToken), 'staff list');
    assert.ok(seen.length && !seen.some((m) => m.id === mine.id), 'another owner is not listed');
    ok(await A('DELETE', `/mail-templates/${mine.id}`), 'delete private');

    ok(await A('DELETE', `${path}/attachments/${added.id}`), 'remove file');
    assert.deepEqual(ok(await A('GET', `${path}/attachments`), 'files'), []);
    assert.equal(ok(await A('POST', `${path}/reset`, {}), 'reset').subject, original.subject);
  });

  await t.test('works with only Invoicing installed; staff cannot change levels', async () => {
    const staffToken = ok(await api('POST', '/auth/login', null, { email: 'staff@nusa.erp', password: 'Staff123!' }), 'staff login').token;
    assert.equal((await api('POST', '/accounting/follow-ups/levels', staffToken, { name: `Staff ${TAG}`, delayDays: 77 })).status, 403);
    const customer = await overdue('Alone', 3);
    // accounting and everything built on it, the modules that depend first
    const chain = ['retail', 'restaurant', 'pos', 'accounting'];
    for (const m of chain) ok(await A('POST', `/modules/${m}/disable`), `disable ${m}`);
    try {
      assert.equal((await A('GET', '/accounting/analytic/plans')).status, 403, 'accounting itself stays closed');
      ok(await A('GET', '/accounting/follow-ups/levels'), 'levels');
      assert.ok(ok(await A('GET', `/accounting/follow-ups?search=${encodeURIComponent(customer.name)}`), 'list').some((r) => r.partnerId === customer.id));
      ok(await A('POST', `/accounting/follow-ups/${customer.id}/send`, { recordOnly: true }), 'record');
      const menu = JSON.stringify(ok(await A('GET', '/modules/navigation'), 'menu'));
      assert.ok(menu.includes('/invoicing/follow-up-levels') && menu.includes('/invoicing/follow-ups') && !menu.includes('/accounting/follow-ups'));
    } finally {
      for (const m of [...chain].reverse()) ok(await A('POST', `/modules/${m}/enable`), `enable ${m}`);
    }
  });

  await t.test('payment providers: catalog once, built-ins stay, communication is stored', async () => {
    const first = ok(await A('GET', '/payment-providers'), 'providers');
    const wire = first.find((p) => p.code === 'wire_transfer' && p.companyId === companyId);
    assert.ok(wire && first.some((p) => p.code === 'cash_on_delivery') && first.some((p) => p.code === 'xendit'));
    assert.equal(wire.state, 'DISABLED');
    assert.equal(wire.communication, 'DOCUMENT');
    assert.equal(ok(await A('GET', '/payment-providers'), 'again').length, first.length);
    assert.equal((await A('DELETE', `/payment-providers/${wire.id}`)).status, 400, 'built-in');
    // the whole record is sent on save, its own name included
    const saved = ok(await A('PUT', `/payment-providers/${wire.id}`, { name: wire.name, state: 'ENABLED', communication: 'CUSTOMER' }), 'update');
    assert.deepEqual([saved.state, saved.communication], ['ENABLED', 'CUSTOMER']);
    assert.equal((await A('POST', '/payment-providers', { name: 'Wire Transfer' })).status, 409, 'name used');
  });
});
