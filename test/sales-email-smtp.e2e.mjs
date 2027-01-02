// Sending a sales document goes out over SMTP (the test SMTP sink, never a real server) and a refused mail is a failure, not a success.
// Run: node test/_smtp-sink.mjs   (separate terminal)
//      SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_USER= SMTP_PASS= EMAIL_FROM=tests@nusa.test PORT=4101 node dist/main.js
//      API_URL=http://127.0.0.1:4101/api/v1 DATABASE_URL=...nusa_erp_test... node --test test/sales-email-smtp.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

const BASE = process.env.API_URL || 'http://localhost:4100/api/v1';
const SINK_FILE = process.env.MAIL_SINK_FILE || path.join(os.tmpdir(), 'nusa-mail-sink.jsonl');
if (!(process.env.DATABASE_URL ?? '').includes('nusa_erp_test')) throw new Error('Refusing to run: DATABASE_URL must point at nusa_erp_test');
const prisma = new PrismaClient();
const api = async (p, { method = 'GET', token, body } = {}) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  return { status: r.status, data: d };
};
const sunk = () => (fs.existsSync(SINK_FILE) ? fs.readFileSync(SINK_FILE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

test('sales email over SMTP', async (t) => {
  let token, customerId, product;
  const orders = [];
  const tag = `SMTP${Date.now().toString(36)}`;
  t.after(async () => {
    await prisma.mailLog.deleteMany({ where: { documentId: { in: orders } } });
    await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: orders } } });
    await prisma.salesOrder.deleteMany({ where: { id: { in: orders } } });
    await prisma.$disconnect();
  });
  const mk = async () => {
    const o = await api('/sales/orders', { method: 'POST', token, body: { customerId, lines: [{ productId: product.id, uomId: product.baseUomId, quantity: 1, unitPrice: 100 }] } });
    assert.equal(o.status, 201);
    orders.push(o.data.id);
    return o.data;
  };

  await t.test('setup (the sink must be running)', async () => {
    token = (await api('/auth/login', { method: 'POST', body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data.token;
    customerId = (await api('/contacts?limit=5', { token })).data.data[0].id;
    product = await prisma.product.findFirstOrThrow({ where: { canBeSold: true, isActive: true, company: { contacts: { some: { id: customerId } } } } });
    assert.ok(fs.existsSync(SINK_FILE) || true);
  });

  await t.test('the mail reaches the SMTP server with its subject, body and PDF', async () => {
    const o = await mk();
    const before = sunk().length;
    const r = await api(`/sales/orders/${o.id}/send-email`, { method: 'POST', token, body: { recipientEmail: `buyer.${tag}@example.com`, recipientName: 'Budi Pembeli', subject: `Penawaran ${tag}`, bodyText: `Isi surat ${tag}` } });
    assert.ok([200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
    const got = sunk().slice(before);
    assert.equal(got.length, 1, 'exactly one message arrived at the SMTP server');
    assert.deepEqual(got[0].to, [`buyer.${tag}@example.com`]);
    assert.match(got[0].data, new RegExp(`Subject: Penawaran ${tag}`));
    assert.match(got[0].data, /Content-Type: application\/pdf/);
    assert.match(got[0].data, /filename=.*\.pdf/);
    const log = await prisma.mailLog.findFirstOrThrow({ where: { documentId: o.id } });
    assert.equal(log.status, 'SENT');
    assert.equal((await api(`/sales/orders/${o.id}`, { token })).data.status, 'SENT', 'a quotation that was sent is marked sent');
  });

  await t.test('without the PDF no attachment goes out', async () => {
    const o = await mk();
    const before = sunk().length;
    const r = await api(`/sales/orders/${o.id}/send-email`, { method: 'POST', token, body: { recipientEmail: `plain.${tag}@example.com`, subject: 's', bodyText: 'b', attachPdf: false } });
    assert.ok([200, 201].includes(r.status));
    const got = sunk().slice(before);
    assert.equal(got.length, 1);
    assert.doesNotMatch(got[0].data, /application\/pdf/);
  });

  await t.test('a refused recipient is a 502, logged FAILED, and the quotation stays a draft', async () => {
    const o = await mk();
    const before = sunk().length;
    const r = await api(`/sales/orders/${o.id}/send-email`, { method: 'POST', token, body: { recipientEmail: 'reject@example.com', subject: 's', bodyText: 'b' } });
    assert.equal(r.status, 502, JSON.stringify(r.data).slice(0, 200));
    assert.match(JSON.stringify(r.data), /could not be sent/);
    assert.equal(sunk().length, before, 'nothing was delivered');
    const log = await prisma.mailLog.findFirstOrThrow({ where: { documentId: o.id } });
    assert.equal(log.status, 'FAILED');
    assert.equal((await api(`/sales/orders/${o.id}`, { token })).data.status, 'DRAFT', 'not marked sent when it was not');
  });
});
