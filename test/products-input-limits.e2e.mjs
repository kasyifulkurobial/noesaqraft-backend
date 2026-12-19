// Products audit — oversize input (T1), UoM factor rounding to zero (T2) and races on unique keys (T3).
//
// Runs against an API instance connected to an ISOLATED database:
//   DATABASE_URL=...nusa_erp_test PORT=4101 node dist/main.js
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4101/api/v1 node --test test/products-input-limits.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/nusa_erp_test?schema=public';
const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4101/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL)) {
  throw new Error('products-input-limits.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
}

const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, data: type.includes('application/json') ? await res.json() : await res.text() };
}
const ok = (r, msg) => assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
const msg = (r) => JSON.stringify(r.data?.message ?? r.data?.error?.message ?? r.data);
const rand = (n) => Array.from({ length: n }, () => Math.random().toString(36)[2]).join('');

test('Nusa ERP — Products audit: input limits, UoM factor, races', async (t) => {
  const fx = { products: [], cats: [], uoms: [], uomCats: [], templates: [], attrs: [] };
  let A, T, HQ, pcs, uomCat, baseUom;

  t.after(async () => {
    try {
      await prisma.productVariantValue.deleteMany({ where: { product: { OR: [{ id: { in: fx.products } }, { templateId: { in: fx.templates } }] } } });
      await prisma.productPackaging.deleteMany({ where: { productId: { in: fx.products } } });
      await prisma.product.deleteMany({ where: { OR: [{ id: { in: fx.products } }, { templateId: { in: fx.templates } }] } });
      await prisma.productTemplateAttribute.deleteMany({ where: { templateId: { in: fx.templates } } });
      await prisma.productTemplate.deleteMany({ where: { id: { in: fx.templates } } });
      await prisma.productAttributeValue.deleteMany({ where: { attributeId: { in: fx.attrs } } });
      await prisma.productAttribute.deleteMany({ where: { id: { in: fx.attrs } } });
      await prisma.uom.deleteMany({ where: { OR: [{ id: { in: fx.uoms } }, { name: { contains: TAG } }] } });
      await prisma.uomCategory.deleteMany({ where: { OR: [{ id: { in: fx.uomCats } }, { name: { contains: TAG } }] } });
      await prisma.productCategory.updateMany({ where: { OR: [{ id: { in: fx.cats } }, { name: { contains: TAG } }] }, data: { parentId: null } });
      await prisma.productCategory.deleteMany({ where: { OR: [{ id: { in: fx.cats } }, { name: { contains: TAG } }] } });
    } catch (e) {
      console.error('cleanup failed', e.message);
    } finally {
      await prisma.$disconnect();
    }
  });

  const mkProduct = async (suffix, extra = {}) => {
    const r = await api('POST', '/products', {
      ...A,
      body: { name: `Pil ${suffix} ${TAG}`, internalReference: `PIL${suffix}-${TAG}`, productType: 'GOODS', baseUomId: pcs, ...extra },
    });
    if (r.status < 300) fx.products.push(r.data.id);
    return r;
  };
  const noServerError = (r, label) => assert.ok(r.status < 500, `${label}: got ${r.status} ${msg(r)}`);

  await t.test('setup', async () => {
    const login = await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } });
    ok(login, 'login');
    A = { token: login.data.token };
    T = login.data.session.tenant.id;
    HQ = login.data.session.activeCompany.id;
    pcs = (await prisma.uom.findFirstOrThrow({ where: { tenantId: T, symbol: 'pcs' } })).id;
    const uc = await api('POST', '/uom/categories', { ...A, body: { name: `Pil Uc ${TAG}` } });
    ok(uc, 'uom category');
    uomCat = uc.data.id;
    fx.uomCats.push(uomCat);
    const base = await api('POST', '/uom', { ...A, body: { categoryId: uomCat, name: `Pil Base ${TAG}`, symbol: `pb${TAG}`, conversionFactor: 1, isBaseUnit: true } });
    ok(base, 'base uom');
    baseUom = base.data.id;
    fx.uoms.push(baseUom);
  });

  await t.test('P1. product limits: 400 with a message instead of 500 (create and update)', async () => {
    const bad = [
      ['salePrice 1e13', { salePrice: 1e13 }],
      ['salePrice 1e15', { salePrice: 1e15 }],
      ['purchasePrice 1e15', { purchasePrice: 1e15 }],
      ['weight 1e12', { weight: 1e12 }],
      ['volume 1e12', { volume: 1e12 }],
      ['expirationTimeDays 1e10', { useExpirationDate: true, expirationTimeDays: 1e10 }],
      ['expirationTimeDays 1.5', { useExpirationDate: true, expirationTimeDays: 1.5 }],
      ['alertTimeDays -1', { useExpirationDate: true, alertTimeDays: -1 }],
      ['name 256 chars', { name: 'N'.repeat(256) }],
      ['name random 4000 chars', { name: rand(4000) }],
      ['SKU 101 chars', { internalReference: rand(101) }],
      ['barcode 101 chars', { barcode: rand(101) }],
      ['description 20001 chars', { description: 'd'.repeat(20001) }],
      ['currency free text', { currencyCode: 'ZZZ-INVALID-CURRENCY' }],
      ['currency unknown 3 letters', { currencyCode: 'ZZZ' }],
    ];
    let n = 0;
    for (const [label, extra] of bad) {
      n++;
      const r = await mkProduct(`B${n}`, extra);
      assert.equal(r.status, 400, `create ${label}: got ${r.status} ${msg(r)}`);
    }
    const good = await mkProduct('G', { salePrice: 9999999999999.99, purchasePrice: 9999999999999.99, weight: 99999999999, volume: 99999999999, name: `${'N'.repeat(240)} ${TAG}`.slice(0, 255), currencyCode: 'usd', useExpirationDate: true, expirationTimeDays: 36500 });
    ok(good, 'boundary values are accepted');
    assert.equal(good.data.currencyCode, 'USD', 'currency is stored in upper case');
    assert.equal(good.data.salePrice, '9999999999999.99');

    const target = await mkProduct('U');
    ok(target, 'create target');
    for (const [label, body] of [
      ['salePrice 1e15', { salePrice: 1e15 }],
      ['purchasePrice 1e13', { purchasePrice: 1e13 }],
      ['weight 1e12', { weight: 1e12 }],
      ['expirationTimeDays 1e10', { useExpirationDate: true, expirationTimeDays: 1e10 }],
      ['name random 4000', { name: rand(4000) }],
      ['SKU 101', { internalReference: rand(101) }],
      ['currency free text', { currencyCode: 'ZZZ-INVALID' }],
    ]) {
      const r = await api('PATCH', `/products/${target.data.id}`, { ...A, body });
      assert.equal(r.status, 400, `update ${label}: got ${r.status} ${msg(r)}`);
    }
    const lower = await api('PATCH', `/products/${target.data.id}`, { ...A, body: { currencyCode: 'eur' } });
    ok(lower, 'update currency');
    assert.equal(lower.data.currencyCode, 'EUR');
  });

  await t.test('P2. category, UoM and packaging limits', async () => {
    for (const [label, body] of [
      ['name 256', { name: `${'C'.repeat(256)}` }],
      ['code 51', { name: `Pil Cat ${TAG}`, code: 'C'.repeat(51) }],
    ]) {
      const r = await api('POST', '/product-categories', { ...A, body });
      assert.equal(r.status, 400, `category ${label}: got ${r.status} ${msg(r)}`);
    }
    for (const [label, body] of [
      ['name 101', { name: 'n'.repeat(101), symbol: 'x1', conversionFactor: 2 }],
      ['symbol 21', { name: `Pil U ${TAG}`, symbol: 's'.repeat(21), conversionFactor: 2 }],
      ['factor 1e12', { name: `Pil U ${TAG}`, symbol: 'x2', conversionFactor: 1e12 }],
      ['factor 10^10', { name: `Pil U ${TAG}`, symbol: 'x2', conversionFactor: 10000000000 }],
      ['rounding -1', { name: `Pil U ${TAG}`, symbol: 'x3', conversionFactor: 2, roundingPrecision: -1 }],
      ['rounding 1e9', { name: `Pil U ${TAG}`, symbol: 'x3', conversionFactor: 2, roundingPrecision: 1e9 }],
      ['rounding "x"', { name: `Pil U ${TAG}`, symbol: 'x3', conversionFactor: 2, roundingPrecision: 'x' }],
      ['rounding 0.00001', { name: `Pil U ${TAG}`, symbol: 'x3', conversionFactor: 2, roundingPrecision: 0.00001 }],
    ]) {
      const r = await api('POST', '/uom', { ...A, body: { categoryId: uomCat, ...body } });
      assert.equal(r.status, 400, `uom ${label}: got ${r.status} ${msg(r)}`);
    }
    const bound = await api('POST', '/uom', { ...A, body: { categoryId: uomCat, name: `Pil Bound ${TAG}`, symbol: `bd${TAG}`, conversionFactor: 9999999999.999999, roundingPrecision: 999999.9999 } });
    ok(bound, 'upper boundary of factor and rounding precision');
    fx.uoms.push(bound.data.id);

    const upd = await api('POST', '/uom', { ...A, body: { categoryId: uomCat, name: `Pil Upd ${TAG}`, symbol: `up${TAG}`, conversionFactor: 3 } });
    ok(upd, 'uom to update');
    fx.uoms.push(upd.data.id);
    for (const [label, body] of [
      ['factor 1e12', { conversionFactor: 1e12 }],
      ['factor 0.0000004', { conversionFactor: 0.0000004 }],
      ['rounding 1e9', { roundingPrecision: 1e9 }],
      ['rounding 0.00001', { roundingPrecision: 0.00001 }],
      ['symbol 21', { symbol: 's'.repeat(21) }],
    ]) {
      const r = await api('PATCH', `/uom/${upd.data.id}`, { ...A, body });
      assert.equal(r.status, 400, `uom update ${label}: got ${r.status} ${msg(r)}`);
    }

    const p = await mkProduct('PK');
    ok(p, 'product for packagings');
    for (const [label, body] of [
      ['quantity 1e12', { name: 'big', quantity: 1e12 }],
      ['sequence 1e10', { name: 'seq', quantity: 2, sequence: 1e10 }],
      ['name only spaces', { name: '   ', quantity: 2 }],
    ]) {
      const r = await api('POST', `/products/${p.data.id}/packagings`, { ...A, body });
      assert.equal(r.status, 400, `packaging ${label}: got ${r.status} ${msg(r)}`);
    }
    const blank = await api('POST', `/products/${p.data.id}/packagings`, { ...A, body: { name: ' Box 6 ', quantity: 6, barcode: '   ' } });
    ok(blank, 'a blank barcode means no barcode');
    assert.equal(blank.data.name, 'Box 6');
    assert.equal(blank.data.barcode, null);
  });

  await t.test('P3. a unit whose factor would round to 0 is refused, so no stock line can use it', async () => {
    for (const factor of [0.0000004, 0.0000001, 0.1234567, 0]) {
      const r = await api('POST', '/uom', { ...A, body: { categoryId: uomCat, name: `Pil Z ${TAG}`, symbol: `z${TAG}`, conversionFactor: factor } });
      assert.equal(r.status, 400, `factor ${factor}: got ${r.status} ${msg(r)}`);
    }
    const smallest = await api('POST', '/uom', { ...A, body: { categoryId: uomCat, name: `Pil Small ${TAG}`, symbol: `sm${TAG}`, conversionFactor: 0.000001 } });
    ok(smallest, 'the smallest storable factor is accepted');
    fx.uoms.push(smallest.data.id);
    assert.equal(smallest.data.conversionFactor, '0.000001');
    const none = await api('POST', '/uom', { ...A, body: { categoryId: uomCat, name: `Pil N ${TAG}`, symbol: `nn${TAG}`, conversionFactor: 2 } });
    ok(none, 'no rounding precision means the default');
    fx.uoms.push(none.data.id);
    assert.equal(none.data.roundingPrecision, '0.001');
  });

  const race = async (label, n, fn) => {
    const rs = await Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
    const codes = rs.map((r) => r.status);
    assert.ok(codes.every((c) => c < 500), `${label}: statuses ${codes.join(',')}`);
    return rs;
  };

  await t.test('P4. concurrent creates of one SKU: one wins, the others get the duplicate answer (no 500)', async () => {
    const sku = `RACE-${TAG}`;
    const rs = await race('same SKU', 8, () => api('POST', '/products', { ...A, body: { name: `Pil race ${TAG}`, internalReference: sku, productType: 'GOODS', baseUomId: pcs } }));
    rs.filter((r) => r.status < 300).forEach((r) => fx.products.push(r.data.id));
    assert.equal(rs.filter((r) => r.status === 201).length, 1);
    assert.ok(rs.filter((r) => r.status !== 201).every((r) => r.status === 400 && /already used/.test(msg(r))), rs.map(msg).join(' | '));
  });

  await t.test('P5. concurrent creates of one barcode: exactly one product keeps it', async () => {
    const barcode = `8${Date.now()}`.slice(0, 13);
    const rs = await race('same barcode', 8, (i) => api('POST', '/products', { ...A, body: { name: `Pil rbc${i} ${TAG}`, internalReference: `RB${i}-${TAG}`, barcode, productType: 'GOODS', baseUomId: pcs } }));
    rs.filter((r) => r.status < 300).forEach((r) => fx.products.push(r.data.id));
    assert.equal(rs.filter((r) => r.status === 201).length, 1, rs.map((r) => r.status).join(','));
    assert.equal(await prisma.product.count({ where: { companyId: HQ, barcode } }), 1, 'one product holds the barcode');
  });

  await t.test('P6. a product and a packaging racing for one barcode: one of them gets it', async () => {
    const owner = await mkProduct('PB');
    ok(owner, 'product for the packaging');
    for (let round = 0; round < 3; round++) {
      const barcode = `7${Date.now()}${round}`.slice(0, 13);
      const [prod, pack] = await Promise.all([
        api('POST', '/products', { ...A, body: { name: `Pil pb${round} ${TAG}`, internalReference: `PB${round}-${TAG}`, barcode, productType: 'GOODS', baseUomId: pcs } }),
        api('POST', `/products/${owner.data.id}/packagings`, { ...A, body: { name: `PbPack${round}`, quantity: 3, barcode } }),
      ]);
      if (prod.status < 300) fx.products.push(prod.data.id);
      assert.ok(prod.status < 500 && pack.status < 500, `round ${round}: ${prod.status}/${pack.status}`);
      const holders = (await prisma.product.count({ where: { companyId: HQ, barcode } })) + (await prisma.productPackaging.count({ where: { companyId: HQ, barcode } }));
      assert.equal(holders, 1, `round ${round}: ${holders} holders of barcode ${barcode}`);
    }
  });

  await t.test('P7. two products updated to the same barcode at once: one keeps it', async () => {
    const [a, b] = [await mkProduct('UA'), await mkProduct('UB')];
    ok(a, 'a');
    ok(b, 'b');
    const barcode = `6${Date.now()}`.slice(0, 13);
    const rs = await race('update barcode', 2, (i) => api('PATCH', `/products/${[a, b][i].data.id}`, { ...A, body: { barcode } }));
    assert.equal(rs.filter((r) => r.status === 200).length, 1, rs.map((r) => r.status).join(','));
    assert.equal(await prisma.product.count({ where: { companyId: HQ, barcode } }), 1);
  });

  await t.test('P8. concurrent category, UoM symbol, UoM name and packaging name duplicates', async () => {
    const cats = await race('category name', 6, () => api('POST', '/product-categories', { ...A, body: { name: `Pil RaceCat ${TAG}` } }));
    cats.filter((r) => r.status < 300).forEach((r) => fx.cats.push(r.data.id));
    assert.equal(cats.filter((r) => r.status === 201).length, 1);
    assert.ok(cats.filter((r) => r.status !== 201).every((r) => r.status === 400));

    const uomCats = await race('uom category name', 6, () => api('POST', '/uom/categories', { ...A, body: { name: `Pil RaceUc ${TAG}` } }));
    uomCats.filter((r) => r.status < 300).forEach((r) => fx.uomCats.push(r.data.id));
    assert.equal(uomCats.filter((r) => r.status === 201).length, 1);

    const bySymbol = await race('uom symbol', 6, (i) => api('POST', '/uom', { ...A, body: { categoryId: uomCat, name: `Pil RS${i} ${TAG}`, symbol: `rs${TAG}`, conversionFactor: 3 } }));
    bySymbol.filter((r) => r.status < 300).forEach((r) => fx.uoms.push(r.data.id));
    assert.equal(bySymbol.filter((r) => r.status === 201).length, 1);
    assert.ok(bySymbol.filter((r) => r.status !== 201).every((r) => r.status === 400 && /symbol/.test(msg(r))), bySymbol.map(msg).join(' | '));

    const byName = await race('uom name', 6, (i) => api('POST', '/uom', { ...A, body: { categoryId: uomCat, name: `Pil RN ${TAG}`, symbol: `rn${i}${TAG}`, conversionFactor: 4 } }));
    byName.filter((r) => r.status < 300).forEach((r) => fx.uoms.push(r.data.id));
    assert.equal(byName.filter((r) => r.status === 201).length, 1);
    assert.ok(byName.filter((r) => r.status !== 201).every((r) => r.status === 400 && /name/.test(msg(r))), byName.map(msg).join(' | '));

    const owner = await mkProduct('PN');
    ok(owner, 'owner');
    const packs = await race('packaging name', 6, () => api('POST', `/products/${owner.data.id}/packagings`, { ...A, body: { name: `RacePack ${TAG}`, quantity: 4 } }));
    assert.equal(packs.filter((r) => r.status === 201).length, 1);
    assert.ok(packs.filter((r) => r.status !== 201).every((r) => r.status === 409), packs.map((r) => r.status).join(','));
  });

  await t.test('P9. duplicate 255-char name, variant bounds/overflow, and archived category on updateTemplate', async () => {
    const longSrc = await mkProduct('L255', { name: `${'A'.repeat(250)} ${TAG}`.slice(0, 255) });
    ok(longSrc, 'create 255-char product');
    assert.equal(longSrc.data.name.length, 255);
    const dup = await api('POST', `/products/${longSrc.data.id}/duplicate`, A);
    assert.equal(dup.status, 201, `duplicate 255-char failed: ${msg(dup)}`);
    fx.products.push(dup.data.id);
    assert.ok(dup.data.name.length <= 255 && dup.data.name.endsWith('(Copy)'));

    const badAttr = await api('POST', '/product-variants/attributes', { ...A, body: { name: `BadSeq ${TAG}`, sequence: 1e12, values: [{ name: 'V1', code: 'V1', priceExtra: 0 }] } });
    assert.equal(badAttr.status, 400);
    const badExtra = await api('POST', '/product-variants/attributes', { ...A, body: { name: `BadNeg ${TAG}`, values: [{ name: 'V1', code: 'V1', priceExtra: -1e20 }] } });
    assert.equal(badExtra.status, 400);

    const attr = await api('POST', '/product-variants/attributes', { ...A, body: { name: `LongAttr ${TAG}`, values: [{ name: 'V'.repeat(60), code: 'VAL60', priceExtra: 100 }] } });
    assert.equal(attr.status, 201, msg(attr));
    const createdAttr = attr.data.find((a) => a.name === `LongAttr ${TAG}`);
    fx.attrs.push(createdAttr.id);

    const tpl = await api('POST', '/product-variants/templates', {
      ...A,
      body: {
        name: `T${TAG}${'X'.repeat(190)}`.slice(0, 200),
        skuPrefix: `LT${TAG}`.slice(0, 20),
        productType: 'GOODS',
        baseUomId: pcs,
        salePrice: 9999999999999.99,
        purchasePrice: 1000,
        attributeIds: [createdAttr.id],
      },
    });
    assert.equal(tpl.status, 201, msg(tpl));
    fx.templates.push(tpl.data.id);

    const overPrice = await api('POST', `/product-variants/templates/${tpl.data.id}/variants`, {
      ...A,
      body: { selections: [{ attributeId: createdAttr.id, valueIds: [createdAttr.values[0].id] }] },
    });
    assert.equal(overPrice.status, 400, `price overflow should be 400: ${overPrice.status} ${msg(overPrice)}`);

    const archCat = await api('POST', '/product-categories', { ...A, body: { name: `ArchCat ${TAG}` } });
    ok(archCat, 'create cat');
    fx.cats.push(archCat.data.id);
    await api('PATCH', `/product-categories/${archCat.data.id}`, { ...A, body: { isActive: false } });
    const badTplCat = await api('PATCH', `/product-variants/templates/${tpl.data.id}`, { ...A, body: { categoryId: archCat.data.id, salePrice: 10000 } });
    assert.equal(badTplCat.status, 400, 'archived category rejected on updateTemplate');

    const lowered = await api('PATCH', `/product-variants/templates/${tpl.data.id}`, { ...A, body: { salePrice: 10000 } });
    assert.equal(lowered.status, 200);
    const genOk = await api('POST', `/product-variants/templates/${tpl.data.id}/variants`, {
      ...A,
      body: { selections: [{ attributeId: createdAttr.id, valueIds: [createdAttr.values[0].id] }] },
    });
    assert.equal(genOk.status, 201, `variant 200+60 name failed: ${msg(genOk)}`);
    assert.ok(genOk.data.template.variants[0].name.length <= 255);
  });

  await t.test('P10. concurrent category parent cycle A <-> B is rejected without 500 or cycle', async () => {
    const c1 = await api('POST', '/product-categories', { ...A, body: { name: `Cyc1 ${TAG}` } });
    const c2 = await api('POST', '/product-categories', { ...A, body: { name: `Cyc2 ${TAG}` } });
    ok(c1, 'c1');
    ok(c2, 'c2');
    fx.cats.push(c1.data.id, c2.data.id);
    const [r1, r2] = await Promise.all([
      api('PATCH', `/product-categories/${c1.data.id}`, { ...A, body: { parentId: c2.data.id } }),
      api('PATCH', `/product-categories/${c2.data.id}`, { ...A, body: { parentId: c1.data.id } }),
    ]);
    assert.ok(r1.status < 500 && r2.status < 500, `got 5xx: ${r1.status}/${r2.status}`);
    assert.ok(r1.status === 400 || r2.status === 400, `both succeeded -> cycle! ${r1.status}/${r2.status}`);
  });

  await t.test('P11. UoM invalid categoryId & extreme convert quantity return 400 instead of 500', async () => {
    const badCat = await api('GET', '/uom?categoryId=not-a-uuid', A);
    assert.equal(badCat.status, 400);
    const alt = await api('POST', '/uom', { ...A, body: { categoryId: uomCat, name: `Pil Alt ${TAG}`, symbol: `pa${TAG}`, conversionFactor: 2 } });
    ok(alt, 'alt uom');
    fx.uoms.push(alt.data.id);
    const badConv = await api('POST', '/uom/convert', { ...A, body: { fromUomId: baseUom, toUomId: alt.data.id, quantity: '1e500' } });
    assert.equal(badConv.status, 400);
  });
});
