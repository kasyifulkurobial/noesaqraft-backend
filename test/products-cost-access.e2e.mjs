// Products audit — product costs are hidden from pure readers (T6), the Products app guard covers every controller, the packaging list
// of a foreign product is a 404, and the product search has bounded, validated inputs (T7).
//
// Runs against an API instance connected to an ISOLATED database:
//   DATABASE_URL=...nusa_erp_test PORT=4101 node dist/main.js
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4101/api/v1 node --test test/products-cost-access.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/nusa_erp_test?schema=public';
const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4101/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL)) {
  throw new Error('products-cost-access.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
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
const ok = (r, m) => assert.ok(r.status >= 200 && r.status < 300, `${m}: HTTP ${r.status} ${JSON.stringify(r.data)}`);

test('Nusa ERP — Products audit: cost visibility, module guard, packaging 404, search limits', async (t) => {
  const fx = { products: [], templates: [], attrs: [], users: [], roles: [], companies: [] };
  let A, T, HQ, pcs, product, barcode;
  const U = {};

  t.after(async () => {
    try {
      await prisma.productPackaging.deleteMany({ where: { productId: { in: fx.products } } });
      await prisma.product.deleteMany({ where: { OR: [{ id: { in: fx.products } }, { templateId: { in: fx.templates } }] } });
      await prisma.productTemplate.deleteMany({ where: { id: { in: fx.templates } } });
      await prisma.productAttribute.deleteMany({ where: { id: { in: fx.attrs } } });
      await prisma.session.deleteMany({ where: { userId: { in: fx.users } } });
      await prisma.membershipRole.deleteMany({ where: { roleId: { in: fx.roles } } });
      await prisma.membership.deleteMany({ where: { userId: { in: fx.users } } });
      await prisma.user.deleteMany({ where: { id: { in: fx.users } } });
      await prisma.rolePermission.deleteMany({ where: { roleId: { in: fx.roles } } });
      await prisma.role.deleteMany({ where: { id: { in: fx.roles } } });
      await prisma.company.deleteMany({ where: { id: { in: fx.companies } } });
    } catch (e) {
      console.error('cleanup failed', e.message);
    } finally {
      await prisma.$disconnect();
    }
  });

  async function mkUser(key, codes) {
    const staff = await prisma.user.findFirstOrThrow({ where: { tenantId: T, email: 'staff@nusa.erp' } });
    const role = await prisma.role.create({ data: { tenantId: T, code: `pc-${key}-${TAG}`.toLowerCase(), name: `pc ${key} ${TAG}` } });
    fx.roles.push(role.id);
    const perms = await prisma.permission.findMany({ where: { tenantId: T, code: { in: codes } } });
    assert.equal(perms.length, codes.length, `permissions of ${key}`);
    for (const p of perms) await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
    const email = `pc-${key}-${TAG}@nusa.test`.toLowerCase();
    const user = await prisma.user.create({ data: { tenantId: T, email, passwordHash: staff.passwordHash, fullName: `Pc ${key}` } });
    fx.users.push(user.id);
    const m = await prisma.membership.create({ data: { tenantId: T, userId: user.id, companyId: HQ, isDefault: true } });
    await prisma.membershipRole.create({ data: { membershipId: m.id, roleId: role.id } });
    const login = await api('POST', '/auth/login', { body: { email, password: 'Staff123!' } });
    ok(login, `${key} login`);
    U[key] = { token: login.data.token };
  }

  await t.test('setup: admin, a product with cost and a packaging barcode, users of different permission sets', async () => {
    const login = await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } });
    ok(login, 'login');
    A = { token: login.data.token };
    T = login.data.session.tenant.id;
    HQ = login.data.session.activeCompany.id;
    pcs = (await prisma.uom.findFirstOrThrow({ where: { tenantId: T, symbol: 'pcs' } })).id;
    barcode = `PC${TAG}${Date.now() % 100000}`;
    const created = await api('POST', '/products', {
      token: A.token,
      body: { name: `Pc Costly ${TAG}`, internalReference: `PC-${TAG}`, baseUomId: pcs, salePrice: 150000, purchasePrice: 95000 },
    });
    ok(created, 'create product');
    product = created.data;
    fx.products.push(product.id);
    const pk = await api('POST', `/products/${product.id}/packagings`, { token: A.token, body: { name: 'Box of 6', quantity: 6, barcode } });
    ok(pk, 'create packaging');

    await mkUser('reader', ['products.read']);
    await mkUser('purchase', ['products.read', 'purchase.read']);
    await mkUser('sales', ['products.read', 'sales.read']);
    await mkUser('updater', ['products.read', 'products.update']);
    await mkUser('invreports', ['products.read', 'inventory.reports.read']);
  });

  await t.test('T6a: a pure products.read user gets null purchasePrice/averageCost on list, detail and barcode lookup', async () => {
    const list = await api('GET', `/products?search=${encodeURIComponent(`Pc Costly ${TAG}`)}`, { token: U.reader.token });
    ok(list, 'list');
    const row = list.data.data.find((p) => p.id === product.id);
    assert.ok(row, 'product listed');
    assert.equal(row.purchasePrice, null);
    assert.equal(row.salePrice, '150000.00', 'sale price stays visible');
    const detail = await api('GET', `/products/${product.id}`, { token: U.reader.token });
    ok(detail, 'detail');
    assert.equal(detail.data.purchasePrice, null);
    assert.equal(detail.data.averageCost, null);
    assert.equal(detail.data.salePrice, '150000.00');
    const lookup = await api('GET', `/products/lookup-barcode/${barcode}`, { token: U.reader.token });
    ok(lookup, 'lookup');
    assert.equal(lookup.data.purchasePrice, null);
    assert.equal(lookup.data.salePrice, '150000.00');
    const packs = await api('GET', `/products/${product.id}/packagings`, { token: U.reader.token });
    ok(packs, 'packagings');
    assert.equal(packs.data.length, 1);
  });

  await t.test('T6b: admin and the cost-working permission sets still see the costs', async () => {
    for (const [who, token] of [['admin', A.token], ['purchase', U.purchase.token], ['sales', U.sales.token], ['updater', U.updater.token], ['invreports', U.invreports.token]]) {
      const detail = await api('GET', `/products/${product.id}`, { token });
      ok(detail, `${who} detail`);
      assert.equal(detail.data.purchasePrice, '95000.00', `${who} sees the purchase price`);
      assert.notEqual(detail.data.averageCost, null, `${who} sees the average cost`);
      const lookup = await api('GET', `/products/lookup-barcode/${barcode}`, { token });
      ok(lookup, `${who} lookup`);
      assert.equal(lookup.data.purchasePrice, '95000.00', `${who} sees the price on lookup`);
    }
  });

  await t.test('T6c: the variant template endpoints mask the cost for a pure reader too', async () => {
    const attr = await api('POST', '/product-variants/attributes', { token: A.token, body: { name: `PcAttr ${TAG}`, values: [{ name: 'S', code: 'S' }, { name: 'L', code: 'L' }] } });
    ok(attr, 'create attribute');
    const attrRow = attr.data.find((a) => a.name === `PcAttr ${TAG}`);
    fx.attrs.push(attrRow.id);
    const tmpl = await api('POST', '/product-variants/templates', {
      token: A.token,
      body: { name: `Pc Tmpl ${TAG}`, skuPrefix: `PCT${TAG}`, productType: 'GOODS', baseUomId: pcs, salePrice: 1000, purchasePrice: 700, attributeIds: [attrRow.id] },
    });
    ok(tmpl, 'create template');
    try {
      const asReader = await api('GET', `/product-variants/templates/${tmpl.data.id}`, { token: U.reader.token });
      ok(asReader, 'reader template');
      assert.equal(asReader.data.purchasePrice, null);
      const asAdmin = await api('GET', `/product-variants/templates/${tmpl.data.id}`, { token: A.token });
      assert.equal(asAdmin.data.purchasePrice, '700.00');
    } finally {
      fx.templates.push(tmpl.data.id);
    }
  });

  await t.test('T7a: the packaging list of a product of another company is a 404, not an empty 200', async () => {
    const other = await prisma.company.create({ data: { tenantId: T, name: `Pc Other ${TAG}`, code: `PCO${TAG}`.slice(0, 10) } });
    fx.companies.push(other.id);
    const foreign = await prisma.product.create({
      data: { tenantId: T, companyId: other.id, name: `Pc Foreign ${TAG}`, internalReference: `PCF-${TAG}`, baseUomId: pcs },
    });
    fx.products.push(foreign.id);
    const r = await api('GET', `/products/${foreign.id}/packagings`, { token: A.token });
    assert.equal(r.status, 404, JSON.stringify(r.data));
    const own = await api('GET', `/products/${product.id}/packagings`, { token: A.token });
    ok(own, 'own packagings');
  });

  await t.test('T7b: the search is bounded to 100 characters and categoryId must be a UUID', async () => {
    const long = await api('GET', `/products?search=${'a'.repeat(101)}`, { token: A.token });
    assert.equal(long.status, 400, JSON.stringify(long.data));
    const edge = await api('GET', `/products?search=${'a'.repeat(100)}`, { token: A.token });
    ok(edge, '100 chars are fine');
    const bad = await api('GET', '/products?categoryId=not-a-uuid', { token: A.token });
    assert.equal(bad.status, 400, JSON.stringify(bad.data));
  });

  await t.test('T7c: the trigram indexes of the product search exist', async () => {
    const rows = await prisma.$queryRaw`select indexname from pg_indexes where tablename = 'mod_products' and indexname like '%trgm%'`;
    const names = rows.map((r) => r.indexname).sort();
    assert.deepEqual(names, ['mod_products_barcode_trgm_idx', 'mod_products_desc_trgm_idx', 'mod_products_name_trgm_idx', 'mod_products_ref_trgm_idx']);
  });

  await t.test('T7d: while the Products app is disabled every Products controller answers 403', async () => {
    await prisma.moduleInstallation.update({ where: { tenantId_moduleId: { tenantId: T, moduleId: 'products' } }, data: { status: 'DISABLED' } });
    try {
      const paths = [
        '/products',
        '/product-categories',
        '/uom',
        '/product-variants/templates',
        '/product-variants/attributes',
        `/products/${product.id}/packagings`,
      ];
      for (const p of paths) {
        const r = await api('GET', p, { token: A.token });
        assert.equal(r.status, 403, `${p}: ${r.status} ${JSON.stringify(r.data)}`);
      }
    } finally {
      await prisma.moduleInstallation.update({ where: { tenantId_moduleId: { tenantId: T, moduleId: 'products' } }, data: { status: 'INSTALLED' } });
    }
    const back = await api('GET', '/products', { token: A.token });
    ok(back, 'enabled again');
  });
});
