// Journal settings (Odoo): payment reference, credit note sequence, self billing, "Send Copy To" and the incoming mail alias.
// Outgoing mail goes to test/_smtp-sink.mjs. The incoming part needs a throwaway IMAP server and is skipped without one:
//   API env:  SMTP_HOST=127.0.0.1 SMTP_PORT=2525 IMAP_HOST=127.0.0.1 IMAP_PORT=1143 IMAP_SECURE=false IMAP_USER=testuser
//             IMAP_PASS=testpass MAIL_ALIAS_DOMAIN=mail.test IMAP_POLL_MINUTES=1
//   test env: the same IMAP_* and MAIL_ALIAS_DOMAIN, plus DATABASE_URL (*_test) and API_URL
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { ImapFlow } from 'imapflow';

const BASE = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
const SINK = process.env.MAIL_SINK_FILE || path.join(os.tmpdir(), 'nusa-mail-sink.jsonl');
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) throw new Error('journal-settings.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5);

const api = async (method, p, { token, body } = {}) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
};
const ok = (r, what) => {
  assert.ok(r.status < 300, `${what}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
};
const until = async (what, fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 500))) {
    const value = await fn();
    if (value) return value;
  }
  assert.fail(`timed out: ${what}`);
};
const sunk = (to) => (fs.existsSync(SINK) ? fs.readFileSync(SINK, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.to.includes(to)) : []);

test('journal settings', async (t) => {
  const ctx = {};
  t.after(() => prisma.$disconnect());
  const A = (body) => ({ token: ctx.token, body });
  const put = (journal, body) => api('PUT', `/accounting/journals/${journal.id}`, A(body));
  const contact = async (name, extra) => ok(await api('POST', '/contacts', A({ name: `${name} ${TAG}`, type: 'COMPANY', ...extra })), name);
  const posted = async (documentType, partnerId) => {
    const draft = ok(await api('POST', '/invoicing/invoices', A({ documentType, partnerId, lines: [{ description: 'Jasa', quantity: 1, unitPrice: 100000 }] })), 'draft');
    return ok(await api('POST', `/invoicing/invoices/${draft.id}/post`, A({ version: draft.version })), 'post');
  };
  const credit = async (original) => {
    const cn = ok(await api('POST', `/invoicing/invoices/${original.id}/credit-note`, A()), 'credit note').invoice;
    const draft = ok(await api('GET', `/invoicing/invoices/${cn.id}`, A()), 'credit note draft');
    return ok(await api('POST', `/invoicing/invoices/${cn.id}/post`, A({ version: draft.version })), 'post credit note');
  };

  await t.test('setup', async () => {
    const login = ok(await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } }), 'login');
    ctx.token = login.token;
    ctx.company = login.session.activeCompany.id;
    const journals = ok(await api('GET', '/accounting/journals', A()), 'journals');
    ctx.sales = journals.find((j) => j.code === 'INV');
    ctx.purchase = journals.find((j) => j.code === 'BILL');
    ctx.bank = journals.find((j) => j.type === 'BANK');
    assert.deepEqual([ctx.sales.refundSequence, ctx.sales.selfBilling, ctx.sales.referenceType, ctx.sales.referenceModel], [true, false, 'INVOICE', 'FULL']);
    ctx.customer = await contact('Pelanggan', { isCustomer: true });
    ctx.vendor = await contact('Vendor', { isVendor: true, email: `vendor.${TAG}@supplier.test` });
    ctx.vendor2 = await contact('Vendor dua', { isVendor: true });
  });

  await t.test('each setting only fits its own kind of journal, and is validated', async () => {
    for (const [journal, body] of [
      [ctx.sales, { aliasName: 'x' }], [ctx.purchase, { referenceModel: 'NUMBER' }], [ctx.bank, { copyTo: 'a@b.test' }], [ctx.sales, { paymentSequence: true }], [ctx.bank, { inboundMethods: ['A', 'a'] }], [ctx.bank, { outboundMethods: [' '] }],
      [ctx.purchase, { aliasName: 'two words' }], [ctx.purchase, { copyTo: 'not-an-address' }],
    ]) assert.equal((await put(journal, body)).status, 400, JSON.stringify(body));
    ok(await put(ctx.purchase, { aliasName: `Bills-${TAG}`, copyTo: 'Finance@example.test, finance@example.test;audit@example.test' }), 'purchase settings');
    const stored = await prisma.financialJournal.findUniqueOrThrow({ where: { id: ctx.purchase.id } });
    assert.equal(stored.aliasName, `bills-${TAG}`);
    assert.equal(stored.copyTo, 'finance@example.test; audit@example.test');
    assert.ok(stored.aliasOwnerId);
  });

  await t.test('the payment reference follows the communication type and standard', async () => {
    const full = await posted('CUSTOMER_INVOICE', ctx.customer.id);
    assert.equal(full.paymentReference, full.documentNumber);
    ok(await put(ctx.sales, { referenceModel: 'NUMBER' }), 'number');
    const number = await posted('CUSTOMER_INVOICE', ctx.customer.id);
    assert.equal(number.paymentReference, number.documentNumber.replace(/\D/g, ''));
    ok(await put(ctx.sales, { referenceModel: 'EUROPEAN' }), 'european');
    const rf = (await posted('CUSTOMER_INVOICE', ctx.customer.id)).paymentReference;
    assert.match(rf, /^RF\d\dINV\d+$/);
    // ISO 11649: with the first four characters moved to the end, letters as numbers, the value is 1 modulo 97
    const moved = (rf.slice(4) + rf.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
    assert.equal(BigInt(moved) % 97n, 1n);
    ok(await put(ctx.sales, { referenceType: 'PARTNER', referenceModel: 'FULL' }), 'partner');
    const partner = await posted('CUSTOMER_INVOICE', ctx.customer.id);
    assert.equal(partner.paymentReference, `CUST/${ctx.customer.id.slice(0, 8).toUpperCase()}`);
    ok(await put(ctx.sales, { referenceType: 'INVOICE' }), 'reset');
    ctx.invoice = partner;
  });

  await t.test('credit notes share the invoice numbering when the dedicated sequence is off', async () => {
    const own = await credit(await posted('CUSTOMER_INVOICE', ctx.customer.id));
    assert.match(own.documentNumber, /^RINV\//);
    ok(await put(ctx.sales, { refundSequence: false }), 'off');
    const original = await posted('CUSTOMER_INVOICE', ctx.customer.id);
    const shared = await credit(original);
    const seq = (n) => Number(n.split('/').pop());
    assert.match(shared.documentNumber, /^INV\//);
    assert.equal(seq(shared.documentNumber), seq(original.documentNumber) + 1);
    ok(await put(ctx.sales, { refundSequence: true }), 'on');
  });

  await t.test('self billing numbers vendor bills per vendor', async () => {
    ok(await put(ctx.purchase, { selfBilling: true }), 'on');
    const one = await posted('VENDOR_BILL', ctx.vendor.id);
    const two = await posted('VENDOR_BILL', ctx.vendor.id);
    const other = await posted('VENDOR_BILL', ctx.vendor2.id);
    const prefix = (v) => `BILL${v.id.slice(0, 8).toUpperCase()}/`;
    assert.ok(one.documentNumber.startsWith(prefix(ctx.vendor)) && one.documentNumber.endsWith('000001'), one.documentNumber);
    assert.ok(two.documentNumber.endsWith('000002'), two.documentNumber);
    assert.ok(other.documentNumber.startsWith(prefix(ctx.vendor2)) && other.documentNumber.endsWith('000001'), other.documentNumber);
    ok(await put(ctx.purchase, { selfBilling: false }), 'off');
  });

  await t.test('self billing numbers invoices per customer, on a counter of its own', async () => {
    ok(await put(ctx.sales, { selfBilling: true }), 'on');
    const one = await posted('CUSTOMER_INVOICE', ctx.customer.id);
    const two = await posted('CUSTOMER_INVOICE', ctx.customer.id);
    assert.ok(one.documentNumber.startsWith(`INV${ctx.customer.id.slice(0, 8).toUpperCase()}/`) && one.documentNumber.endsWith('000001'), one.documentNumber);
    assert.ok(two.documentNumber.endsWith('000002'), two.documentNumber);
    ok(await put(ctx.sales, { selfBilling: false }), 'off');
  });

  await t.test('a miscellaneous journal needs no account code', async () => {
    const code = `M${Date.now().toString(36).slice(-6)}`.toUpperCase();
    const list = ok(await api('POST', '/invoicing/journals', A({ code, name: `Misc ${code}`, type: 'GENERAL' })), 'create');
    assert.equal(list.find((j) => j.code === code).defaultAccountId, null);
  });

  await t.test('a credit card journal pays a bill with its own method and numbering', async () => {
    const code = `C${Date.now().toString(36).slice(-6)}`.toUpperCase();
    const list = ok(await api('POST', '/invoicing/journals', A({ code, name: `Card ${code}`, type: 'CREDIT', accountCode: `29${String(Date.now()).slice(-6)}` })), 'create');
    const card = list.find((j) => j.code === code);
    assert.deepEqual([card.type, card.paymentSequence, card.inboundMethods, card.outboundMethods], ['CREDIT', true, ['Manual Payment'], ['Manual Payment']]);
    ok(await put(card, { outboundMethods: ['Visa', 'Master'], bankFeeds: 'MANUAL' }), 'methods');
    const bill = await posted('VENDOR_BILL', ctx.vendor.id);
    const pay = (extra) => api('POST', '/invoicing/payments', A({ idempotencyKey: `jrn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, journalId: card.id, method: 'OTHER', allocations: [{ invoiceId: bill.id, amount: 1000 }], ...extra }));
    assert.equal((await pay({ methodLine: 'Cheque' })).status, 400);
    const first = ok(await pay({}), 'pay');
    const second = ok(await pay({ methodLine: 'Master' }), 'pay with a method');
    assert.deepEqual([first.methodLine, second.methodLine], ['Visa', 'Master']);
    assert.ok(first.paymentNumber.startsWith(`P${code}/`) && first.paymentNumber.endsWith('000001') && second.paymentNumber.endsWith('000002'), second.paymentNumber);
    ok(await put(card, { outboundMethods: [] }), 'none');
    assert.equal((await pay({})).status, 400);
  });

  await t.test('a copy of a posted miscellaneous entry is sent', async () => {
    const journals = ok(await api('GET', '/accounting/journals', A()), 'journals');
    const misc = journals.find((j) => j.code === 'MISC');
    const to = `misc.${TAG}@example.test`;
    ok(await put(misc, { copyTo: to }), 'copy to');
    const accounts = ok(await api('GET', '/accounting/accounts', A()), 'accounts');
    const expense = (accounts.items ?? accounts).filter((a) => a.type === 'EXPENSE' && a.isActive);
    const draft = ok(await api('POST', '/accounting/entries', A({ journalId: misc.id, date: new Date().toISOString().slice(0, 10), reference: `Copy ${TAG}`, lines: [{ accountId: expense[0].id, label: 'a', debit: 500, credit: 0 }, { accountId: expense[1].id, label: 'b', debit: 0, credit: 500 }] })), 'draft');
    ok(await api('POST', `/accounting/entries/${draft.id}/post`, A({ version: draft.version })), 'post');
    const mail = await until('entry copy in the sink', () => sunk(to)[0]);
    assert.ok(mail.data.includes(`Copy ${TAG}`), 'reference in the mail');
    ok(await put(misc, { copyTo: '' }), 'clear');
  });

  await t.test('a copy of a posted invoice goes to every address, with the PDF', async () => {
    const to = `copy.${TAG}@example.test`;
    ok(await put(ctx.sales, { copyTo: to }), 'copy to');
    const inv = await posted('CUSTOMER_INVOICE', ctx.customer.id);
    const mail = await until('copy in the sink', () => sunk(to)[0]);
    assert.ok(mail.data.includes(inv.documentNumber), 'number in the mail');
    assert.ok(mail.data.includes('application/pdf'), 'PDF attached');
    ok(await put(ctx.sales, { copyTo: '' }), 'clear');
  });

  await t.test('mail to the alias from a vendor becomes one draft bill with the file', { skip: !process.env.IMAP_HOST && 'no test IMAP server', timeout: 120_000 }, async () => {
    const imap = new ImapFlow({ host: process.env.IMAP_HOST, port: Number(process.env.IMAP_PORT), secure: false, auth: { user: process.env.IMAP_USER, pass: process.env.IMAP_PASS }, logger: false });
    await imap.connect();
    const to = `bills-${TAG}@${process.env.MAIL_ALIAS_DOMAIN}`;
    const mime = (from, id) =>
      [`From: ${from}`, `To: ${to}`, `Subject: Tagihan ${id}`, `Message-ID: <${id}.${TAG}@supplier.test>`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=b', '', '--b', 'Content-Type: text/plain', '', 'Terlampir.', '--b', 'Content-Type: application/pdf; name=tagihan.pdf', 'Content-Disposition: attachment; filename=tagihan.pdf', 'Content-Transfer-Encoding: base64', '', Buffer.from('%PDF-1.4 test').toString('base64'), '--b--', ''].join('\r\n');
    await imap.append('INBOX', mime(`vendor.${TAG}@supplier.test`, 'a'));
    // the same message delivered twice must not make a second bill
    await imap.append('INBOX', mime(`vendor.${TAG}@supplier.test`, 'a'));
    await imap.append('INBOX', mime(`stranger.${TAG}@evil.test`, 'b'));

    const bills = () => prisma.invoice.findMany({ where: { companyId: ctx.company, partnerId: ctx.vendor.id, documentType: 'VENDOR_BILL', status: 'DRAFT' }, include: { lines: true } });
    const [bill] = await until('draft bill', async () => (await bills()).length && bills(), 90_000);
    assert.equal(bill.lines.length, 0);
    assert.match(bill.notes, /Tagihan a/);
    const files = await until('attachment', async () => {
      const rows = await prisma.chatterAttachment.findMany({ where: { documentType: 'VENDOR_BILL', documentId: bill.id } });
      return rows.length && rows;
    });
    assert.deepEqual(files.map((f) => f.fileName), ['tagihan.pdf']);
    await until('copy of the received bill', () => sunk('finance@example.test').find((m) => m.data.includes('was received from')));
    const lock = await imap.getMailboxLock('INBOX');
    const unread = await until('vendor mail marked read', async () => {
      await imap.noop();
      const rows = await imap.search({ seen: false }, { uid: true });
      return rows.length === 1 && rows;
    });
    lock.release();
    assert.equal(unread.length, 1, 'only the stranger stays unread');
    assert.equal((await bills()).length, 1);
    assert.equal(await prisma.invoice.count({ where: { companyId: ctx.company, notes: { contains: 'evil.test' } } }), 0);
    await imap.logout();
    ok(await put(ctx.purchase, { aliasName: '', copyTo: '' }), 'clear');
  });
});
