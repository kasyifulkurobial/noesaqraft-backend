// Products audit — archiving a template needs products.archive and archives its variants like a product (T4),
// and a product cannot be pointed at an archived unit or category (T5).
//
// Runs against an API instance connected to an ISOLATED database:
//   DATABASE_URL=...nusa_erp_test PORT=4101 node dist/main.js
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4101/api/v1 node --test test/products-archive-refs.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/nusa_erp_test?schema=public';
const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4101/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL)) {
  throw new Error('products-archive-refs.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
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

test('Nusa ERP — Products audit: template archive permission and hook, archived references', async (t) => {
  const fx = { products: [], cats: [], uoms: [], uomCats: [], templates: [], attrs: [], rules: [], users: [], roles: [] };
  let A, T, HQ, pcs, location, manager;

  t.after(async () => {
    try {
      await prisma.reorderingRule.deleteMany({ where: { id: { in: fx.rules } } });
      await prisma.product.deleteMany({ where: { id: { in: fx.products } } });
      await prisma.productTemplate.deleteMany({ where: { id: { in: fx.templates } } });
      await prisma.productAttribute.deleteMany({ where: { id: { in: fx.attrs } } });
      await prisma.uom.deleteMany({ where: { OR: [{ id: { in: fx.uoms } }, { name: { contains: TAG } }] } });
      await prisma.uomCategory.deleteMany({ where: { OR: [{ id: { in: fx.uomCats } }, { name: { contains: TAG } }] } });
      await prisma.productCategory.deleteMany({ where: { OR: [{ id: { in: fx.cats } }, { name: { contains: TAG } }] } });
      await prisma.session.deleteMany({ where: { userId: { in: fx.users } } });
      await prisma.membershipRole.deleteMany({ where: { roleId: { in: fx.roles } } });
      await prisma.membership.deleteMany({ where: { userId: { in: fx.users } } });
      await prisma.user.deleteMany({ where: { id: { in: fx.users } } });
      await prisma.rolePermission.deleteMany({ where: { roleId: { in: fx.roles } } });
      await prisma.role.deleteMany({ where: { id: { in: fx.roles } } });
    } catch (e) {
      console.error('cleanup failed', e.message);
    } finally {
      await prisma.$disconnect();
    }
  });

  await t.test('setup: admin, a manager without products.archive, one template with two variants and a reordering rule', async () => {
    const login = await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } });
    ok(login, 'login');
    A = { token: login.data.token };
    T = login.data.session.tenant.id;
    HQ = login.data.session.activeCompany.id;
    pcs = (await prisma.uom.findFirstOrThrow({ where: { tenantId: T, symbol: 'pcs' } })).id;
    location = await prisma.stockLocation.findFirstOrThrow({ where: { tenantId: T, companyId: HQ } });

    const staff = await prisma.user.findFirstOrThrow({ where: { tenantId: T, email: 'staff@nusa.erp' } });
    const role = await prisma.role.create({ data: { tenantId: T, code: `pa-mgr-${TAG}`.toLowerCase(), name: `pa mgr ${TAG}` } });
    fx.roles.push(role.id);
    const perms = await prisma.permission.findMany({ where: { tenantId: T, code: { in: ['products.read', 'products.create', 'products.update'] } } });
    assert.equal(perms.length, 3);
    for (const p of perms) await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
    const email = `pa-mgr-${TAG}@nusa.test`.toLowerCase();
    const user = await prisma.user.create({ data: { tenantId: T, email, passwordHash: staff.passwordHash, fullName: 'Pa Manager' } });
    fx.users.push(user.id);
    const m = await prisma.membership.create({ data: { tenantId: T, userId: user.id, companyId: HQ, isDefault: true } });
    await prisma.membershipRole.create({ data: { membershipId: m.id, roleId: role.id } });
    const ml = await api('POST', '/auth/login', { body: { email, password: 'Staff123!' } });
    ok(ml, 'manager login');
    manager = { token: ml.data.token };
  });

  let template, variantIds, ruleId;
  const mkTemplate = async (suffix) => {
    const attr = await api('POST', '/product-variants/attributes', { ...A, body: { name: `PaAttr${suffix} ${TAG}`, values: [{ name: 'S', code: 'S' }, { name: 'L', code: 'L' }] } });
    ok(attr, 'attribute');
    const row = attr.data.find((a) => a.name === `PaAttr${suffix} ${TAG}`);
    fx.attrs.push(row.id);
    const tpl = await api('POST', '/product-variants/templates', { ...A, body: { name: `PaTpl${suffix} ${TAG}`, skuPrefix: `PA${suffix}${TAG}`, productType: 'GOODS', baseUomId: pcs, salePrice: 100, purchasePrice: 50, attributeIds: [row.id] } });
    ok(tpl, 'template');
    fx.templates.push(tpl.data.id);
    const gen = await api('POST', `/product-variants/templates/${tpl.data.id}/variants`, { ...A, body: { selections: [{ attributeId: row.id, valueIds: row.values.map((v) => v.id) }] } });
    ok(gen, 'variants');
    const ids = gen.data.template.variants.map((v) => v.productId);
    fx.products.push(...ids);
    return { tpl: tpl.data, ids };
  };

  await t.test('T4a. without products.archive the template cannot be archived or restored; other edits still work', async () => {
    ({ tpl: template, ids: variantIds } = await mkTemplate('A'));
    const rule = await prisma.reorderingRule.create({ data: { tenantId: T, companyId: HQ, productId: variantIds[0], locationId: location.id, minQuantity: 1, maxQuantity: 5 } });
    ruleId = rule.id;
    fx.rules.push(ruleId);

    const denied = await api('PATCH', `/product-variants/templates/${template.id}`, { ...manager, body: { isActive: false } });
    assert.equal(denied.status, 403, msg(denied));
    assert.match(msg(denied), /products\.archive/);
    assert.equal((await prisma.product.findMany({ where: { id: { in: variantIds } } })).filter((p) => p.isActive).length, 2, 'the variants stay active');
    assert.equal((await prisma.reorderingRule.findUnique({ where: { id: ruleId } })).isActive, true);

    const rename = await api('PATCH', `/product-variants/templates/${template.id}`, { ...manager, body: { name: `PaTplA renamed ${TAG}` } });
    ok(rename, 'an edit that does not archive needs products.update only');
    const noop = await api('PATCH', `/product-variants/templates/${template.id}`, { ...manager, body: { isActive: true } });
    assert.equal(noop.status, 403, 'even setting the flag to its current value is the archive permission');
  });

  await t.test('T4b. archiving a template runs the archive hook of each variant (reordering rules go inactive)', async () => {
    const archived = await api('PATCH', `/product-variants/templates/${template.id}`, { ...A, body: { isActive: false } });
    ok(archived, 'admin archives');
    assert.equal(archived.data.isActive, false);
    assert.ok((await prisma.product.findMany({ where: { id: { in: variantIds } } })).every((p) => !p.isActive), 'variants archived');
    assert.equal((await prisma.reorderingRule.findUnique({ where: { id: ruleId } })).isActive, false, 'the rule of an archived variant is deactivated');

    const denied = await api('PATCH', `/product-variants/templates/${template.id}`, { ...manager, body: { isActive: true } });
    assert.equal(denied.status, 403, 'restoring needs the permission too');
    const restored = await api('PATCH', `/product-variants/templates/${template.id}`, { ...A, body: { isActive: true } });
    ok(restored, 'admin restores');
    assert.equal(restored.data.isActive, true);
    assert.ok((await prisma.product.findMany({ where: { id: { in: variantIds } } })).every((p) => !p.isActive), 'restoring the template does not restore its variants (Odoo)');
  });

  await t.test('T5. a product cannot be created or moved to an archived unit or category; what it already has stays editable', async () => {
    const uc = await api('POST', '/uom/categories', { ...A, body: { name: `Pa Uc ${TAG}` } });
    ok(uc, 'uom category');
    fx.uomCats.push(uc.data.id);
    const base = await api('POST', '/uom', { ...A, body: { categoryId: uc.data.id, name: `Pa Base ${TAG}`, symbol: `pb${TAG}`, conversionFactor: 1, isBaseUnit: true } });
    ok(base, 'base uom');
    fx.uoms.push(base.data.id);
    const box = await api('POST', '/uom', { ...A, body: { categoryId: uc.data.id, name: `Pa Box ${TAG}`, symbol: `bx${TAG}`, conversionFactor: 10 } });
    ok(box, 'box uom');
    fx.uoms.push(box.data.id);
    const cat = await api('POST', '/product-categories', { ...A, body: { name: `Pa Cat ${TAG}` } });
    ok(cat, 'category');
    fx.cats.push(cat.data.id);

    // an existing product that uses the category, then the category is archived
    const old = await api('POST', '/products', { ...A, body: { name: `Pa Old ${TAG}`, internalReference: `PAOLD-${TAG}`, productType: 'GOODS', baseUomId: pcs, categoryId: cat.data.id } });
    ok(old, 'product with an active category');
    fx.products.push(old.data.id);
    ok(await api('PATCH', `/product-categories/${cat.data.id}`, { ...A, body: { isActive: false } }), 'archive category');
    await prisma.uom.update({ where: { id: box.data.id }, data: { isActive: false } });

    const mk = (suffix, extra) => api('POST', '/products', { ...A, body: { name: `Pa ${suffix} ${TAG}`, internalReference: `PA${suffix}-${TAG}`, productType: 'GOODS', baseUomId: base.data.id, ...extra } });
    const byCategory = await mk('C1', { categoryId: cat.data.id });
    assert.equal(byCategory.status, 400, msg(byCategory));
    assert.match(msg(byCategory), /archived/);
    const byPurchaseUom = await mk('C2', { purchaseUomId: box.data.id });
    assert.equal(byPurchaseUom.status, 400, msg(byPurchaseUom));
    await prisma.uom.update({ where: { id: base.data.id }, data: { isActive: false } });
    const byBaseUom = await mk('C3', {});
    assert.equal(byBaseUom.status, 400, msg(byBaseUom));
    await prisma.uom.update({ where: { id: base.data.id }, data: { isActive: true } });

    const other = await mk('O', {});
    ok(other, 'a product with active references');
    fx.products.push(other.data.id);
    const moveCat = await api('PATCH', `/products/${other.data.id}`, { ...A, body: { categoryId: cat.data.id } });
    assert.equal(moveCat.status, 400, msg(moveCat));
    const moveUom = await api('PATCH', `/products/${other.data.id}`, { ...A, body: { purchaseUomId: box.data.id } });
    assert.equal(moveUom.status, 400, msg(moveUom));

    // the product that already has the archived category keeps working, and may be sent back with the same value
    const rename = await api('PATCH', `/products/${old.data.id}`, { ...A, body: { name: `Pa Old renamed ${TAG}`, categoryId: cat.data.id } });
    ok(rename, 'editing a product that already has the archived category');
    const clear = await api('PATCH', `/products/${old.data.id}`, { ...A, body: { categoryId: null } });
    ok(clear, 'the category can be removed');

    // an active unit and category are accepted
    await prisma.uom.update({ where: { id: box.data.id }, data: { isActive: true } });
    ok(await api('PATCH', `/product-categories/${cat.data.id}`, { ...A, body: { isActive: true } }), 'restore category');
    const good = await api('PATCH', `/products/${other.data.id}`, { ...A, body: { categoryId: cat.data.id, purchaseUomId: box.data.id } });
    ok(good, 'active references are accepted');
  });
});
