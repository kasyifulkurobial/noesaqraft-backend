// Proof of delivery: the signature of who received the goods, and the delivery slip emailed to the customer (Odoo stock.picking).
//
// Needs test/_smtp-sink.mjs (MAIL_SINK_FILE) and an API that sends to it:
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/delivery-proof.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PrismaClient } from '@prisma/client';
import sharp from 'sharp';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
const SINK = process.env.MAIL_SINK_FILE;
if (!/nusa_erp\w*_test/.test(process.env.DATABASE_URL || '')) throw new Error('delivery-proof.e2e.mjs refuses to run: DATABASE_URL must point to an isolated test database.');
if (!SINK) throw new Error('delivery-proof.e2e.mjs needs MAIL_SINK_FILE, the file of test/_smtp-sink.mjs.');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, type, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const refused = (r, status, pattern, msg) => { assert.equal(r.status, status, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); assert.match(JSON.stringify(r.data), pattern, msg); };
async function until(read, msg) {
  for (let i = 0; i < 80; i++) { const v = await read(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(msg);
}
const mailsTo = (address) => fs.readFileSync(SINK, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.to.includes(address));

test('Proof of delivery', async (t) => {
  t.after(() => prisma.$disconnect());
  const token = ok(await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } }), 'login').token;
  const call = (method, path, body) => api(method, path, { token, body });
  const hq = await prisma.company.findFirstOrThrow({ where: { code: 'HQ' } });
  await prisma.moduleInstallation.upsert({ where: { tenantId_moduleId: { tenantId: hq.tenantId, moduleId: 'inventory' } }, update: { status: 'INSTALLED' }, create: { tenantId: hq.tenantId, moduleId: 'inventory', installedVersion: '1.0.0', status: 'INSTALLED' } });
  const pcs = await prisma.uom.findFirstOrThrow({ where: { tenantId: hq.tenantId, symbol: 'pcs' } });
  const contact = async (name, extra = {}) => ok(await call('POST', '/contacts', { type: 'COMPANY', name: `${name} ${TAG}`, isCustomer: true, ...extra }), name).id;
  const mail = (name) => `${name}.${TAG.toLowerCase()}@buyer.test`;
  const product = ok(await call('POST', '/products', { name: `Mug ${TAG}`, productType: 'GOODS', baseUomId: pcs.id, salePrice: 1000, purchasePrice: 100, canBeSold: true, canBePurchased: true }), 'product').id;
  const operation = async (type, partnerId, quantity = 1) => ok(await call('POST', '/inventory/operations', { type, ...(partnerId ? { partnerId } : {}), lines: [{ productId: product, uomId: pcs.id, plannedQuantity: quantity }] }), type);
  const validate = async (op) => ok(await call('POST', `/inventory/operations/${op.id}/validate`, { version: op.version, lines: op.lines.map((l) => ({ lineId: l.id, doneQuantity: Number(l.plannedQuantity) })) }), 'validate');
  const notes = (id) => prisma.chatterMessage.findMany({ where: { documentType: 'STOCK_OPERATION', documentId: id }, include: { attachments: true } });
  const logs = (id) => prisma.mailLog.findMany({ where: { documentType: 'STOCK_OPERATION', documentId: id } });
  const receipt = await operation('RECEIPT', null, 100);
  await validate(receipt);
  const png = await sharp({ create: { width: 800, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: Buffer.from('<svg width="800" height="300"><path d="M50 200 C 200 20 300 280 700 90" stroke="#111" stroke-width="6" fill="none"/></svg>') }]).png().toBuffer();
  const image = `data:image/png;base64,${png.toString('base64')}`;
  const sign = (id, body = {}) => call('PUT', `/inventory/operations/${id}/signature`, { signerName: 'Budi Penerima', image, ...body });

  const withMail = await contact('With mail', { email: mail('with') });
  let delivery;
  await t.test('validating a delivery emails the slip to the customer', async () => {
    delivery = await operation('DELIVERY', withMail);
    await validate(delivery);
    const [sent] = await until(() => { const m = mailsTo(mail('with')); return m.length && m; }, 'a mail');
    assert.match(sent.data, /Surat Jalan/);
    assert.match(sent.data, /application\/pdf/);
    const [log] = await until(async () => { const l = await logs(delivery.id); return l.length && l; }, 'a mail log');
    assert.equal(log.status, 'SENT');
  });

  await t.test('a receipt and a vendor return email nobody', async () => {
    assert.equal((await logs(receipt.id)).length, 0);
    assert.equal((await notes(receipt.id)).length, 0);
  });

  await t.test('a signature needs a name and a real PNG, and only a delivery has one', async () => {
    refused(await sign(delivery.id, { signerName: '  ' }), 400, /name of who received/, 'no name');
    refused(await sign(delivery.id, { image: `data:image/png;base64,${Buffer.from('<svg/>').toString('base64')}` }), 400, /./, 'not an image');
    refused(await sign(delivery.id, { image: 'https://example.com/a.png' }), 400, /PNG/, 'a link');
    refused(await sign(receipt.id), 400, /Only a delivery/, 'a receipt');
    assert.equal((await call('GET', `/inventory/operations/${delivery.id}/signature`)).status, 404);
  });

  await t.test('signing keeps the image, prints it on the slip and attaches the signed copy', async () => {
    const before = ok(await call('GET', `/inventory/operations/${delivery.id}/pdf?format=delivery`), 'pdf').length;
    const signed = ok(await sign(delivery.id), 'sign');
    assert.equal(signed.signature.signerName, 'Budi Penerima');
    const stored = await call('GET', `/inventory/operations/${delivery.id}/signature`);
    assert.equal(stored.type, 'image/png');
    assert.equal((await sharp(stored.data).metadata()).format, 'png');
    assert.ok(ok(await call('GET', `/inventory/operations/${delivery.id}/pdf?format=delivery`), 'pdf').length > before, 'the slip holds the drawing');
    const [note] = (await notes(delivery.id)).filter((n) => /signed by Budi/.test(n.body));
    assert.match(note.attachments[0].fileName, /-signed\.pdf$/);
    refused(await sign(delivery.id, { signerName: 'Someone else' }), 409, /already signed/, 'twice');
  });

  await t.test('without an address the delivery is done and a note says it was not emailed', async () => {
    const op = await operation('DELIVERY', await contact('No mail'));
    await validate(op);
    const [note] = await until(async () => { const n = await notes(op.id); return n.length && n; }, 'a note');
    assert.match(note.body, /not emailed.*no email address/);
    refused(await call('POST', `/inventory/operations/${op.id}/email`), 400, /no email address/, 'send again');
  });

  await t.test('the address of the company serves a contact without one', async () => {
    const parent = await contact('Parent', { email: mail('parent') });
    const person = ok(await call('POST', '/contacts', { type: 'PERSON', name: `Person ${TAG}`, isCustomer: true, parentContactId: parent }), 'person').id;
    await validate(await operation('DELIVERY', person));
    await until(() => mailsTo(mail('parent')).length, 'a mail to the company');
  });

  await t.test('a refused mail is logged as failed and can be sent again', async () => {
    const buyer = await contact('Refused', { email: `reject@${TAG.toLowerCase()}.test` });
    const op = await operation('DELIVERY', buyer);
    await validate(op);
    const [log] = await until(async () => { const l = await logs(op.id); return l.length && l; }, 'a mail log');
    assert.equal(log.status, 'FAILED');
    await prisma.contact.update({ where: { id: buyer }, data: { email: mail('fixed') } });
    assert.equal(ok(await call('POST', `/inventory/operations/${op.id}/email`), 'send again').recipientEmail, mail('fixed'));
    assert.equal(mailsTo(mail('fixed')).length, 1);
    const messages = ok(await call('GET', `/chatter/feed?documentType=STOCK_OPERATION&documentId=${op.id}`), 'chatter');
    assert.deepEqual(messages.mailLogs.map((m) => m.status).sort(), ['FAILED', 'SENT']);
  });

  await t.test('an open delivery can be signed but not emailed, a cancelled one neither', async () => {
    const open = await operation('DELIVERY', withMail);
    refused(await call('POST', `/inventory/operations/${open.id}/email`), 400, /done/, 'email an open delivery');
    ok(await sign(open.id), 'sign an open delivery');
    const gone = await operation('DELIVERY', withMail);
    ok(await call('POST', `/inventory/operations/${gone.id}/cancel`, { version: gone.version, reason: 'Not needed' }), 'cancel');
    refused(await sign(gone.id), 400, /cancelled/, 'sign a cancelled delivery');
  });
});
