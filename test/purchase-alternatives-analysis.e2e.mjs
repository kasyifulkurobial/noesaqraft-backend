// Purchase audit fixes: alternatives made at the same moment share one group; the analysis buckets months by the Jakarta day
// and is added up by the database. Runs against an isolated *_test database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) {
  throw new Error('purchase-alternatives-analysis.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
}

const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, data: ct.includes('json') ? await res.json() : await res.text() };
}

test('Purchase: alternative groups and analysis', async (t) => {
  const ctx = { token: '', tenantId: '', companyId: '', pcsId: '', vendors: [], product: '', taxId: '', orders: [], prevIsPkp: false };
  const A = () => ({ token: ctx.token });

  t.after(async () => {
    try {
      if (ctx.companyId) {
        await prisma.company.update({ where: { id: ctx.companyId }, data: { isPkp: ctx.prevIsPkp } });
      }
      const all = await prisma.purchaseOrder.findMany({ where: { vendorId: { in: ctx.vendors } }, select: { id: true } });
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
      await prisma.vendorProductPrice.deleteMany({ where: { productId: ctx.product } });
      await prisma.product.deleteMany({ where: { id: ctx.product } });
      await prisma.taxCode.deleteMany({ where: { id: ctx.taxId } });
      await prisma.contact.deleteMany({ where: { id: { in: ctx.vendors } } });
    } catch (e) {
      console.warn('Cleanup error:', e);
    }
    await prisma.$disconnect();
  });

  const line = (over = {}) => ({ productId: ctx.product, quantity: 2, uomId: ctx.pcsId, unitPrice: 1000, ...over });
  const mk = async (over = {}) => {
    const r = await api('POST', '/purchase/orders', { ...A(), body: { vendorId: ctx.vendors[0], orderDate: new Date().toISOString(), lines: [line()], ...over } });
    assert.equal(r.status, 201, JSON.stringify(r.data?.message));
    return r.data;
  };

  await t.test('0. Fixtures', async () => {
    const login = (await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data;
    ctx.token = login.token;
    ctx.tenantId = login.session.tenant.id;
    ctx.companyId = login.session.activeCompany.id;
    const co = await prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId }, select: { isPkp: true } });
    ctx.prevIsPkp = co.isPkp;
    if (!co.isPkp) await prisma.company.update({ where: { id: ctx.companyId }, data: { isPkp: true } });
    ctx.pcsId = (await prisma.uom.findFirstOrThrow({ where: { tenantId: ctx.tenantId, symbol: 'pcs' } })).id;
    for (const n of ['A', 'B', 'C', 'D']) {
      ctx.vendors.push((await prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, type: 'COMPANY', name: `AltVendor ${n} ${TAG}`, isVendor: true } })).id);
    }
    ctx.product = (await prisma.product.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, name: `AltProd ${TAG}`, internalReference: `ALT-${TAG}`, productType: 'GOODS', baseUomId: ctx.pcsId, salePrice: 20000, purchasePrice: 10000, canBePurchased: true } })).id;
    ctx.taxId = (await prisma.taxCode.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, code: `ALT-INC-${TAG}`, name: `PPN 11% included ${TAG}`, scope: 'PURCHASE', rate: 11, dppNumerator: 1, dppDenominator: 1, priceIncluded: true, isActive: true } })).id;
  });

  await t.test('1. alternatives made at the same moment join one group', async () => {
    const source = await mk();
    assert.equal(source.alternativeGroupId, null);
    const made = await Promise.all([1, 2, 3].map((i) => api('POST', '/purchase/alternatives', { ...A(), body: { sourceRfqId: source.id, targetVendorId: ctx.vendors[i] } })));
    assert.deepEqual(made.map((r) => r.status), [201, 201, 201]);
    const groups = new Set(made.map((r) => r.data.alternativeGroupId));
    assert.equal(groups.size, 1, 'one group for all three alternatives');
    const sourceNow = await api('GET', `/purchase/orders/${source.id}`, A());
    assert.equal(sourceNow.data.alternativeGroupId, [...groups][0], 'the source is in that group too');
    const cmp = await api('GET', `/purchase/comparison/${[...groups][0]}`, A());
    assert.equal(cmp.status, 200);
    assert.equal(cmp.data.totalRfqs, 4, 'the source and its three alternatives are compared together');
    // an alternative of an alternative keeps the group
    const more = await api('POST', '/purchase/alternatives', { ...A(), body: { sourceRfqId: made[0].data.id, targetVendorId: ctx.vendors[0] } });
    assert.equal(more.status, 201);
    assert.equal(more.data.alternativeGroupId, [...groups][0]);
  });

  await t.test('2. the month of the analysis is the Jakarta month, the same day the date filter uses', async () => {
    // 2036-12-31 20:00 UTC is 03:00 on 1 January 2037 in Jakarta; 2037-01-31 16:59 UTC is still 31 January there, 17:00 UTC is 1 February
    const jan1 = await mk({ orderDate: '2036-12-31T20:00:00.000Z' });
    const jan31 = await mk({ orderDate: '2037-01-31T16:59:59.000Z' });
    const feb1 = await mk({ orderDate: '2037-01-31T17:00:00.000Z' });
    for (const o of [jan1, jan31, feb1]) assert.equal((await api('POST', `/purchase/orders/${o.id}/confirm`, A())).status, 201);

    const january = await api('GET', '/purchase/reports/analysis?groupBy=purchase&startDate=2037-01-01&endDate=2037-01-31', A());
    assert.equal(january.status, 200);
    assert.deepEqual(january.data.rows.map((r) => r.id), ['2037-01'], 'every order of the filter is in the month of the filter');
    assert.equal(january.data.rows[0].orderCount, 2);
    assert.equal(january.data.totals.orderCount, 2);
    assert.equal(january.data.totals.untaxedTotal, 4000);

    const wide = await api('GET', '/purchase/reports/analysis?groupBy=purchase&startDate=2036-12-01&endDate=2037-02-28', A());
    assert.deepEqual(wide.data.rows.map((r) => [r.id, r.orderCount]), [['2037-01', 2], ['2037-02', 1]]);
  });

  await t.test('3. vendor, product and buyer figures keep the untaxed rules (PPN included in the price)', async () => {
    const order = await mk({ vendorId: ctx.vendors[3], orderDate: '2038-05-10T05:00:00.000Z', lines: [line({ quantity: 3, unitPrice: 37000, taxCodeId: ctx.taxId })] });
    // 3 x 37,000 = 111,000 with PPN 11% inside: untaxed 100,000, PPN 11,000
    assert.equal((await api('POST', `/purchase/orders/${order.id}/confirm`, A())).status, 201);
    const q = '&startDate=2038-05-01&endDate=2038-05-31';
    const byVendor = (await api('GET', `/purchase/reports/analysis?groupBy=vendor${q}`, A())).data;
    assert.equal(byVendor.rows.length, 1);
    assert.equal(byVendor.rows[0].id, ctx.vendors[3]);
    assert.equal(byVendor.rows[0].name, `AltVendor D ${TAG}`);
    assert.equal(byVendor.rows[0].untaxedTotal, 100000);
    assert.equal(byVendor.rows[0].total, 111000);
    assert.equal(byVendor.rows[0].avgOrderValue, 100000);
    const byProduct = (await api('GET', `/purchase/reports/analysis?groupBy=product${q}`, A())).data;
    assert.equal(byProduct.rows.length, 1);
    assert.equal(byProduct.rows[0].id, ctx.product);
    assert.equal(byProduct.rows[0].quantity, 3);
    assert.equal(byProduct.rows[0].untaxedTotal, 100000);
    assert.equal(byProduct.rows[0].total, 111000);
    assert.equal(byProduct.rows[0].subtitle, `ALT-${TAG}`);
    const byBuyer = (await api('GET', `/purchase/reports/analysis?groupBy=buyer${q}`, A())).data;
    assert.equal(byBuyer.rows.length, 1);
    assert.ok(byBuyer.rows[0].name && byBuyer.rows[0].name !== 'Unassigned');
    assert.ok(byBuyer.rows[0].subtitle.includes('@'));
    assert.deepEqual(byBuyer.totals, { orderCount: 1, untaxedTotal: 100000, total: 111000, avgOrderValue: 100000 });
    // nothing in the range: empty, not an error
    const none = (await api('GET', '/purchase/reports/analysis?groupBy=product&startDate=2999-01-01', A())).data;
    assert.deepEqual(none, { groupBy: 'product', totals: { orderCount: 0, untaxedTotal: 0, total: 0, avgOrderValue: 0 }, rows: [] });
  });
});
