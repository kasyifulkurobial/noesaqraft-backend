// Uploads: 5 MB at most, pictures encoded again, documents zipped without changing a byte. Runs on an isolated *_test database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { PrismaClient } from '@prisma/client';
import sharp from 'sharp';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) throw new Error('uploads.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
const { isSafeLogoImage } = createRequire(import.meta.url)('../dist/common/pdf/safe-logo.js');
const MB = 1024 * 1024;

test('Uploads', async (t) => {
  const prisma = new PrismaClient();
  t.after(() => prisma.$disconnect());
  const send = (method, path, body, type = 'application/json') => fetch(`${BASE_URL}${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': type } : {}) }, body: body && type === 'application/json' ? JSON.stringify(body) : body });
  let token;
  const login = await (await send('POST', '/auth/login', { email: 'admin@nusa.erp', password: 'Admin123!' })).json();
  token = login.token;
  const ok = async (res) => { const data = await res.json(); assert.ok(res.ok, JSON.stringify(data)); return data; };
  const uri = (type, data) => `data:${type};base64,${data.toString('base64')}`;
  const documentId = randomUUID();
  const attach = (fileName, mimeType, data) => send('POST', '/chatter/attachments', { documentType: 'VENDOR_BILL', documentId, fileName, fileSize: 1, mimeType, fileData: uri(mimeType, data) });
  const read = async (id) => { const f = await ok(await send('GET', `/chatter/attachments/${id}`)); return { ...f, data: Buffer.from(f.fileData.split(',')[1], 'base64') }; };
  const row = (id) => prisma.chatterAttachment.findUnique({ where: { id } });
  // Soft noise compresses like a photo does
  const photo = (width, height) => sharp({ create: { width, height, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 12 }, background: '#888' } }).blur(1.2);

  await t.test('a large phone photo becomes a small upright picture without its location', async () => {
    const big = await photo(3000, 2000).withExif({ IFD0: { Copyright: 'secret-place' } }).withMetadata({ orientation: 6 }).jpeg({ quality: 97 }).toBuffer();
    assert.ok(big.length > MB && big.length < 5 * MB, `${big.length}`);
    const contact = await ok(await send('POST', '/contacts', { name: `Upload ${Date.now()}`, type: 'COMPANY', isVendor: true }));
    await ok(await send('PUT', `/contacts/${contact.id}/image`, big, 'image/jpeg'));
    const stored = Buffer.from(await (await send('GET', `/contacts/${contact.id}/image`)).arrayBuffer());
    const meta = await sharp(stored).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height, meta.exif, meta.orientation], ['jpeg', 800, 1200, undefined, undefined]);
    assert.ok(stored.length < big.length / 5, `${big.length} -> ${stored.length}`);
    const over = await send('PUT', `/contacts/${contact.id}/image`, Buffer.concat([big, Buffer.alloc(5 * MB - big.length + 1)]), 'image/jpeg');
    assert.equal(over.status, 400);
    assert.match(JSON.stringify(await over.json()), /5 MB/);
  });

  await t.test('a logo stays readable for the PDF, whatever kind of PNG it was', async () => {
    const path = `/companies/${login.session.activeCompany.id}/logo`;
    const circle = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2600" height="2600"><circle cx="1300" cy="1300" r="1200" fill="#1664C0"/></svg>');
    for (const png of [sharp(circle).png(), sharp(circle).png({ progressive: true }), sharp(circle).png({ palette: true }), sharp(circle).toColourspace('rgb16').png()]) {
      await ok(await send('PUT', path, await png.toBuffer(), 'image/png'));
      const stored = Buffer.from(await (await send('GET', path)).arrayBuffer());
      const meta = await sharp(stored).metadata();
      assert.deepEqual([meta.format, meta.width, meta.hasAlpha, isSafeLogoImage(stored)], ['png', 1200, true, true]);
    }
    await send('DELETE', path);
  });

  await t.test('a scan is encoded again, a document keeps every byte', async () => {
    const scan = await photo(2600, 1300).png().toBuffer();
    assert.ok(scan.length < 5 * MB, `${scan.length}`);
    const image = await ok(await attach('scan.PNG', 'image/png', scan));
    assert.deepEqual([image.fileName, image.mimeType], ['scan.jpg', 'image/jpeg']);
    const back = await read(image.id);
    assert.deepEqual([(await sharp(back.data).metadata()).width, back.data.length, back.fileSize], [2500, image.fileSize, image.fileSize]);
    assert.ok(back.data.length < scan.length / 3, `${scan.length} -> ${back.data.length}`);

    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from('BT /F1 12 Tf (Tagihan) Tj ET\n'.repeat(30_000)), randomBytes(1000)]);
    const doc = await ok(await attach('bill.pdf', 'application/pdf', pdf));
    assert.deepEqual([doc.fileName, doc.mimeType, doc.fileSize], ['bill.pdf', 'application/pdf', pdf.length]);
    assert.ok((await read(doc.id)).data.equals(pdf), 'a signed PDF stays valid');
    const kept = await row(doc.id);
    assert.equal(kept.fileData, null);
    assert.ok(kept.content.length < pdf.length / 10, `${pdf.length} -> ${kept.content.length}`);
  });

  await t.test('a small, animated or broken image is kept as it came', async () => {
    const small = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } }).webp().toBuffer();
    const frames = await sharp([small, small].map((input) => input), { join: { animated: true } }).webp({ loop: 0, delay: [100, 100] }).toBuffer();
    const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('not a picture')]);
    for (const [name, type, data] of [['a.webp', 'image/webp', frames], ['b.jpg', 'image/jpeg', broken]]) {
      assert.ok((await read((await ok(await attach(name, type, data))).id)).data.equals(data), name);
    }
  });

  await t.test('5 MB is accepted, one byte more is not', async () => {
    const pdf = (size) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(size - 9, 65)]);
    await ok(await attach('five.pdf', 'application/pdf', pdf(5 * MB)));
    const over = await attach('more.pdf', 'application/pdf', pdf(5 * MB + 1));
    assert.equal(over.status, 400);
    assert.match(JSON.stringify(await over.json()), /5 MB/);
    const header = await ok(await send('POST', '/sales/headers-footers', { name: `Header ${Date.now()}`, documentType: 'HEADER', fileName: 'h.pdf', mimeType: 'application/pdf', fileDataBase64: uri('application/pdf', pdf(2 * MB)) }));
    assert.equal(header.hasPdf, true);
    const saved = await prisma.quotationDocument.findUnique({ where: { id: header.id } });
    assert.ok(saved.fileDataBase64 === null && saved.fileContent.length < MB);
  });

  await t.test('a file from before compression still opens', async () => {
    const me = await prisma.user.findFirst({ where: { email: 'admin@nusa.erp' } });
    const old = await prisma.chatterAttachment.create({ data: { tenantId: login.session.tenant.id, companyId: login.session.activeCompany.id, documentType: 'VENDOR_BILL', documentId, fileName: 'old.pdf', fileSize: 9, mimeType: 'application/pdf', fileData: uri('application/pdf', Buffer.from('%PDF-old\n')), uploadedById: me.id } });
    assert.equal((await read(old.id)).data.toString(), '%PDF-old\n');
  });
});
