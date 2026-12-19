// Purchase audit fixes: mass actions follow the single-order permissions, and oversized or malformed input is a 4xx, never a 500.
// Runs against an isolated *_test database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) {
  throw new Error('purchase-authz-validation.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
}

const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, path, { token, body, raw } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, data: ct.includes('json') ? await res.json() : await res.text() };
}

test('Purchase: mass-action permissions and input limits', async (t) => {
  const ctx = { admin: null, mgr: null, conf: null, tenantId: '', companyId: '', pcsId: '', vendor: '', product: '', orders: [], prices: [], users: [], roles: [], prevSettings: null };

  t.after(async () => {
    try {
      const all = await prisma.purchaseOrder.findMany({ where: { vendorId: ctx.vendor }, select: { id: true } });
      const ids = all.map((o) => o.id);
      const ops = await prisma.stockOperation.findMany({ where: { purchaseOrderId: { in: ids } }, select: { id: true } });
      const opIds = ops.map((o) => o.id);
      if (opIds.length) {
        await prisma.stockReservation.deleteMany({ where: { operationLine: { operationId: { in: opIds } } } });
        await prisma.stockMovement.deleteMany({ where: { operationId: { in: opIds } } });
        await prisma.stockOperationLine.deleteMany({ where: { operationId: { in: opIds } } });
        await prisma.stockOperation.deleteMany({ where: { id: { in: opIds } } });
      }
      await prisma.purchaseOrderLine.deleteMany({ where: { purchaseOrderId: { in: ids } } });
      await prisma.purchaseOrder.deleteMany({ where: { id: { in: ids } } });
      await prisma.vendorProductPrice.deleteMany({ where: { vendorId: ctx.vendor } });
      await prisma.product.deleteMany({ where: { id: ctx.product } });
      await prisma.contact.deleteMany({ where: { id: ctx.vendor } });
      await prisma.session.deleteMany({ where: { userId: { in: ctx.users } } });
      await prisma.membershipRole.deleteMany({ where: { roleId: { in: ctx.roles } } });
      await prisma.membership.deleteMany({ where: { userId: { in: ctx.users } } });
      await prisma.user.deleteMany({ where: { id: { in: ctx.users } } });
      await prisma.rolePermission.deleteMany({ where: { roleId: { in: ctx.roles } } });
      await prisma.role.deleteMany({ where: { id: { in: ctx.roles } } });
      if (ctx.prevSettings) {
        await prisma.purchaseSettings.update({ where: { companyId: ctx.companyId }, data: { doubleValidation: ctx.prevSettings.doubleValidation, doubleValidationAmount: ctx.prevSettings.doubleValidationAmount, lockConfirmedOrders: ctx.prevSettings.lockConfirmedOrders } });
      }
    } catch (e) {
      console.warn('Cleanup error:', e);
    }
    await prisma.$disconnect();
  });

  const login = async (email, password) => {
    const r = await api('POST', '/auth/login', { body: { email, password } });
    assert.equal(r.status, 200, `login ${email}`);
    return { token: r.data.token, tenantId: r.data.session.tenant.id, companyId: r.data.session.activeCompany.id };
  };
  const line = (over = {}) => ({ productId: ctx.product, quantity: 2, uomId: ctx.pcsId, unitPrice: 1000, ...over });
  const mk = async (who = ctx.admin, over = {}) => {
    const r = await api('POST', '/purchase/orders', { token: who.token, body: { vendorId: ctx.vendor, orderDate: new Date().toISOString(), lines: [line()], ...over } });
    return r;
  };
  const statusOf = async (id) => (await prisma.purchaseOrder.findUnique({ where: { id }, select: { status: true } })).status;

  await t.test('0. Fixtures', async () => {
    ctx.admin = await login('admin@nusa.erp', 'Admin123!');
    ctx.tenantId = ctx.admin.tenantId;
    ctx.companyId = ctx.admin.companyId;
    ctx.pcsId = (await prisma.uom.findFirstOrThrow({ where: { tenantId: ctx.tenantId, symbol: 'pcs' } })).id;
    ctx.vendor = (await prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, type: 'COMPANY', name: `AuthzVendor ${TAG}`, isVendor: true } })).id;
    ctx.product = (await prisma.product.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, name: `AuthzProd ${TAG}`, internalReference: `AZ-${TAG}`, productType: 'GOODS', baseUomId: ctx.pcsId, salePrice: 20000, purchasePrice: 10000, canBePurchased: true } })).id;
    ctx.prevSettings = await prisma.purchaseSettings.findUnique({ where: { companyId: ctx.companyId } });
    await api('PUT', '/purchase/settings', { token: ctx.admin.token, body: { doubleValidation: false, doubleValidationAmount: 20000000, lockConfirmedOrders: false } });

    const staff = await prisma.user.findFirstOrThrow({ where: { tenantId: ctx.tenantId, email: 'staff@nusa.erp' } });
    const mkUser = async (label, permCodes) => {
      const role = await prisma.role.create({ data: { tenantId: ctx.tenantId, code: `az-${label}-${TAG}`.toLowerCase(), name: `az ${label} ${TAG}` } });
      ctx.roles.push(role.id);
      const perms = await prisma.permission.findMany({ where: { tenantId: ctx.tenantId, code: { in: permCodes } } });
      assert.equal(perms.length, permCodes.length, 'permissions exist');
      for (const p of perms) await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
      const email = `az-${label}-${TAG}@nusa.test`.toLowerCase();
      const u = await prisma.user.create({ data: { tenantId: ctx.tenantId, email, passwordHash: staff.passwordHash, fullName: `Authz ${label}` } });
      ctx.users.push(u.id);
      const m = await prisma.membership.create({ data: { tenantId: ctx.tenantId, userId: u.id, companyId: ctx.companyId, isDefault: true } });
      await prisma.membershipRole.create({ data: { membershipId: m.id, roleId: role.id } });
      return login(email, 'Staff123!');
    };
    ctx.mgr = await mkUser('mgr', ['purchase.read', 'purchase.manage']);
    ctx.conf = await mkUser('conf', ['purchase.read', 'purchase.create', 'purchase.update', 'purchase.confirm', 'purchase.cancel']);
  });

  await t.test('1. purchase.manage alone no longer unlocks the mass actions the single routes refuse', async () => {
    const a = (await mk()).data.id;
    const singleSend = await api('POST', `/purchase/orders/${a}/send`, { token: ctx.mgr.token });
    assert.equal(singleSend.status, 403);
    const bulkSend = await api('POST', '/purchase/orders-bulk/send', { token: ctx.mgr.token, body: { ids: [a] } });
    assert.equal(bulkSend.status, 403, 'mass send needs purchase.update like the single route');
    const bulkConfirm = await api('POST', '/purchase/orders-bulk/confirm', { token: ctx.mgr.token, body: { ids: [a] } });
    assert.equal(bulkConfirm.status, 403);
    const bulkCancel = await api('POST', '/purchase/orders-bulk/cancel', { token: ctx.mgr.token, body: { ids: [a], reason: 'not allowed' } });
    assert.equal(bulkCancel.status, 403);
    assert.equal(await statusOf(a), 'DRAFT', 'the order did not move');
    const bulkApprove = await api('POST', '/purchase/orders-bulk/approve', { token: ctx.mgr.token, body: { ids: [a] } });
    assert.equal(bulkApprove.status, 403);
  });

  await t.test('2. the exact permissions (and the system administrator) still run the mass actions', async () => {
    const a = (await mk()).data.id;
    const b = (await mk()).data.id;
    const sent = await api('POST', '/purchase/orders-bulk/send', { token: ctx.conf.token, body: { ids: [a] } });
    assert.equal(sent.status, 201);
    assert.equal(sent.data.succeeded[0].status, 'RFQ_SENT');
    const confirmed = await api('POST', '/purchase/orders-bulk/confirm', { token: ctx.conf.token, body: { ids: [a] } });
    assert.equal(confirmed.data.succeeded[0].status, 'CONFIRMED');
    const cancelled = await api('POST', '/purchase/orders-bulk/cancel', { token: ctx.admin.token, body: { ids: [b], reason: 'admin cancels' } });
    assert.equal(cancelled.data.succeeded[0].status, 'CANCELLED');
    // approving stays a permission of its own
    const approve = await api('POST', '/purchase/orders-bulk/approve', { token: ctx.conf.token, body: { ids: [a] } });
    assert.equal(approve.status, 403);
  });

  await t.test('3. order input beyond the columns is a 400, not a 500', async () => {
    const cases = [
      ['quantity too large', { lines: [line({ quantity: 1e12 })] }],
      ['unit price too large', { lines: [line({ unitPrice: 1e14 })] }],
      ['lead time too large', { lines: [line({ leadTimeDays: 3e9 })] }],
      ['sequence too large', { lines: [line({ sequence: 3e9 })] }],
      ['vendor reference over 100', { vendorReference: 'x'.repeat(101) }],
      ['currency over 10', { currencyCode: 'X'.repeat(11) }],
      ['currency not letters', { currencyCode: '<b>' }],
      ['notes over 20,000', { notes: 'n'.repeat(20001) }],
      ['terms over 20,000', { termsAndConditions: 't'.repeat(20001) }],
      ['line description over 10,000', { lines: [line({ description: 'd'.repeat(10001) })] }],
      ['line amount over the column', { lines: [line({ quantity: 999999999, unitPrice: 9999999999999 })] }],
      ['document total over the column', { lines: Array.from({ length: 5 }, () => line({ quantity: 1, unitPrice: 9000000000000 })) }],
    ];
    for (const [name, over] of cases) {
      const r = await mk(ctx.admin, over);
      assert.equal(r.status, 400, `${name}: HTTP ${r.status} ${JSON.stringify(r.data?.message)}`);
    }
    const ok = await mk(ctx.admin, { currencyCode: 'usd', vendorReference: 'x'.repeat(100), lines: [line({ quantity: 5, unitPrice: 100000 })] });
    assert.equal(ok.status, 201, `a valid order is still accepted: ${JSON.stringify(ok.data?.message)}`);
    assert.equal(ok.data.totalAmount, '500000');
    // the same limits apply to an edit
    const edit = await api('PUT', `/purchase/orders/${ok.data.id}`, { token: ctx.admin.token, body: { lines: [line({ unitPrice: 1e14 })] } });
    assert.equal(edit.status, 400);
    const longReason = await api('POST', `/purchase/orders/${ok.data.id}/cancel`, { token: ctx.admin.token, body: { reason: 'r'.repeat(256) } });
    assert.equal(longReason.status, 400);
    const bulkLong = await api('POST', '/purchase/orders-bulk/cancel', { token: ctx.admin.token, body: { ids: [ok.data.id], reason: 'r'.repeat(256) } });
    assert.equal(bulkLong.status, 400);
  });

  await t.test('4. vendor prices: out-of-range values and null updates are a 400', async () => {
    // a tier of its own: confirming an order of this vendor adds a one-piece price by itself
    const base = { vendorId: ctx.vendor, productId: ctx.product, uomId: ctx.pcsId, unitPrice: 800, minQuantity: 5 };
    for (const [name, over] of [
      ['min quantity', { minQuantity: 1e12 }],
      ['price', { unitPrice: 1e14 }],
      ['lead time', { leadTimeDays: 3e9 }],
      ['currency', { currencyCode: 'X'.repeat(11) }],
    ]) {
      const r = await api('POST', '/purchase/pricelists', { token: ctx.admin.token, body: { ...base, ...over } });
      assert.equal(r.status, 400, `${name}: HTTP ${r.status}`);
    }
    const created = await api('POST', '/purchase/pricelists', { token: ctx.admin.token, body: base });
    assert.equal(created.status, 201);
    for (const body of [{ unitPrice: null }, { minQuantity: null }, { leadTimeDays: null }, { currencyCode: null }, { uomId: null }, { isActive: null }]) {
      const r = await api('PUT', `/purchase/pricelists/${created.data.id}`, { token: ctx.admin.token, body });
      assert.equal(r.status, 400, `${JSON.stringify(body)}: HTTP ${r.status}`);
    }
    const ok = await api('PUT', `/purchase/pricelists/${created.data.id}`, { token: ctx.admin.token, body: { unitPrice: 750, validFrom: null } });
    assert.equal(ok.status, 200);
    assert.equal(Number(ok.data.unitPrice), 750);
  });

  await t.test('5. settings, analysis filters and request bodies', async () => {
    const huge = await api('PUT', '/purchase/settings', { token: ctx.admin.token, body: { doubleValidation: true, doubleValidationAmount: 1e20 } });
    assert.equal(huge.status, 400);
    assert.equal((await api('GET', '/purchase/reports/analysis?startDate=abc', { token: ctx.admin.token })).status, 400);
    assert.equal((await api('GET', '/purchase/reports/analysis?endDate=abc', { token: ctx.admin.token })).status, 400);
    assert.equal((await api('GET', '/purchase/reports/analysis?groupBy=zzz', { token: ctx.admin.token })).status, 400);
    for (const g of ['purchase', 'vendor', 'product', 'buyer']) {
      assert.equal((await api('GET', `/purchase/reports/analysis?groupBy=${g}&startDate=2026-01-01&endDate=2026-12-31`, { token: ctx.admin.token })).status, 200, g);
    }
    // a body over the parser limit and a broken JSON body are the caller's mistake (413 / 400)
    const big = await api('POST', '/purchase/orders', { token: ctx.admin.token, raw: JSON.stringify({ notes: 'n'.repeat(400000) }) });
    assert.equal(big.status, 413);
    const broken = await api('POST', '/purchase/orders', { token: ctx.admin.token, raw: '{"vendorId": ' });
    assert.equal(broken.status, 400);
  });

  await t.test('6. invalid query UUIDs/PDF types return 400 and confirm checks version', async () => {
    for (const url of [
      '/purchase/orders?vendorId=not-a-uuid',
      '/purchase/pricelists?vendorId=not-a-uuid',
      '/purchase/pricelists?productId=not-a-uuid',
      '/purchase/pricelists/suggest?vendorId=not-a-uuid&productId=also-bad',
    ]) {
      const r = await api('GET', url, { token: ctx.admin.token });
      assert.equal(r.status, 400, `${url}: HTTP ${r.status}`);
    }

    const po = await mk(ctx.admin);
    assert.equal(po.status, 201);
    const badPdf = await api('GET', `/purchase/orders/${po.data.id}/pdf?type=xyz`, { token: ctx.admin.token });
    assert.equal(badPdf.status, 400);

    const edited = await api('PUT', `/purchase/orders/${po.data.id}`, { token: ctx.admin.token, body: { lines: [line({ unitPrice: 1200 })] } });
    assert.equal(edited.status, 200);
    assert.ok(edited.data.version > po.data.version);

    const staleConfirm = await api('POST', `/purchase/orders/${po.data.id}/confirm`, { token: ctx.admin.token, body: { version: po.data.version } });
    assert.equal(staleConfirm.status, 409, `stale confirm must fail 409: HTTP ${staleConfirm.status}`);

    const freshConfirm = await api('POST', `/purchase/orders/${po.data.id}/confirm`, { token: ctx.admin.token, body: { version: edited.data.version } });
    assert.ok(freshConfirm.status >= 200 && freshConfirm.status < 300, `fresh confirm failed: HTTP ${freshConfirm.status}`);
  });

  await t.test('7. parallel PO confirms for the same product do not create duplicate auto-vendor prices', async () => {
    const p2 = await prisma.product.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, name: `AutoPriceRace ${TAG}`, internalReference: `APR-${TAG}`, productType: 'GOODS', baseUomId: ctx.pcsId, salePrice: 20000, purchasePrice: 9000, canBePurchased: true } });
    try {
      const mkRacePo = () => api('POST', '/purchase/orders', { token: ctx.admin.token, body: { vendorId: ctx.vendor, orderDate: new Date().toISOString(), lines: [{ productId: p2.id, quantity: 1, uomId: ctx.pcsId, unitPrice: 9000 }] } });
      const created = await Promise.all([mkRacePo(), mkRacePo(), mkRacePo()]);
      assert.ok(created.every((r) => r.status === 201), created.map((r) => r.status).join(','));
      assert.equal(new Set(created.map((r) => r.data.documentNumber)).size, 3, 'all 3 POs got unique numbers');

      const confirmed = await Promise.all(created.map((r) => api('POST', `/purchase/orders/${r.data.id}/confirm`, { token: ctx.admin.token, body: { version: r.data.version } })));
      assert.ok(confirmed.every((r) => r.status < 500), confirmed.map((r) => r.status).join(','));
      assert.equal(confirmed.filter((r) => r.status >= 200 && r.status < 300).length, 3);
      const count = await prisma.vendorProductPrice.count({ where: { tenantId: ctx.tenantId, companyId: ctx.companyId, vendorId: ctx.vendor, productId: p2.id } });
      assert.equal(count, 1, `concurrent PO confirms created ${count} auto-vendor prices instead of 1`);
    } finally {
      const relOps = await prisma.stockOperation.findMany({ where: { lines: { some: { productId: p2.id } } }, select: { id: true } });
      const opIds = relOps.map((o) => o.id);
      if (opIds.length) {
        await prisma.stockReservation.deleteMany({ where: { operationLine: { operationId: { in: opIds } } } });
        await prisma.stockMovement.deleteMany({ where: { operationId: { in: opIds } } });
        await prisma.stockOperationLine.deleteMany({ where: { operationId: { in: opIds } } });
        await prisma.stockOperation.deleteMany({ where: { id: { in: opIds } } });
      }
      const orders = await prisma.purchaseOrder.findMany({ where: { lines: { some: { productId: p2.id } } }, select: { id: true } });
      const orderIds = orders.map((o) => o.id);
      await prisma.purchaseOrderLine.deleteMany({ where: { purchaseOrderId: { in: orderIds } } });
      await prisma.purchaseOrder.deleteMany({ where: { id: { in: orderIds } } });
      await prisma.vendorProductPrice.deleteMany({ where: { productId: p2.id } });
      await prisma.product.deleteMany({ where: { id: p2.id } });
    }
  });
});
