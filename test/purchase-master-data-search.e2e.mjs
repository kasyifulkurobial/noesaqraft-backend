// Purchase audit fixes (round 3): vendor price and document input rules, list search, delete guards through the owning modules,
// received/billed quantities through the core registry, tenant-scoped writes and a price comparison that compares like with like.
// Runs against an isolated *_test database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) {
  throw new Error('purchase-master-data-search.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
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

test('Purchase: master data rules, search, delete guards, comparison', async (t) => {
  const ctx = { token: '', tenantId: '', companyId: '', pcsId: '', dozenId: '', vendors: [], product: '', prices: [] };
  const A = () => ({ token: ctx.token });

  t.after(async () => {
    try {
      const all = await prisma.purchaseOrder.findMany({ where: { vendorId: { in: ctx.vendors } }, select: { id: true } });
      const ids = all.map((o) => o.id);
      const invoices = await prisma.invoice.findMany({ where: { purchaseOrderId: { in: ids } }, select: { id: true } });
      const invIds = invoices.map((i) => i.id);
      if (invIds.length) {
        await prisma.invoiceLine.deleteMany({ where: { invoiceId: { in: invIds } } });
        await prisma.invoice.deleteMany({ where: { id: { in: invIds } } });
      }
      const ops = await prisma.stockOperation.findMany({ where: { purchaseOrderId: { in: ids } }, select: { id: true, journalEntryId: true } });
      const opIds = ops.map((o) => o.id);
      const entries = ops.map((o) => o.journalEntryId).filter(Boolean);
      if (opIds.length) {
        await prisma.stockReservation.deleteMany({ where: { operationLine: { operationId: { in: opIds } } } });
        await prisma.stockMovement.deleteMany({ where: { operationId: { in: opIds } } });
        await prisma.stockOperationLine.deleteMany({ where: { operationId: { in: opIds } } });
        await prisma.stockOperation.updateMany({ where: { id: { in: opIds } }, data: { journalEntryId: null, backorderOfId: null, chainedPredecessorId: null } });
        await prisma.stockOperation.deleteMany({ where: { id: { in: opIds } } });
      }
      if (entries.length) {
        await prisma.journalEntryLine.deleteMany({ where: { entryId: { in: entries } } });
        await prisma.journalEntry.updateMany({ where: { id: { in: entries } }, data: { reversalOfId: null } });
        await prisma.journalEntry.deleteMany({ where: { id: { in: entries } } });
      }
      await prisma.purchaseOrderLine.deleteMany({ where: { purchaseOrderId: { in: ids } } });
      await prisma.purchaseOrder.deleteMany({ where: { id: { in: ids } } });
      await prisma.vendorProductPrice.deleteMany({ where: { productId: ctx.product } });
      await prisma.stockValuationLayer.deleteMany({ where: { productId: ctx.product } });
      await prisma.journalEntryLine.deleteMany({ where: { partnerId: { in: ctx.vendors } } });
      await prisma.product.deleteMany({ where: { id: ctx.product } });
      await prisma.contact.deleteMany({ where: { id: { in: ctx.vendors } } });
    } catch (e) {
      console.warn('Cleanup error:', e);
    }
    await prisma.$disconnect();
  });

  const line = (over = {}) => ({ productId: ctx.product, quantity: 2, uomId: ctx.pcsId, unitPrice: 1000, ...over });
  const mk = (over = {}) => api('POST', '/purchase/orders', { ...A(), body: { vendorId: ctx.vendors[0], orderDate: new Date().toISOString(), lines: [line()], ...over } });
  const price = (over = {}) => api('POST', '/purchase/pricelists', { ...A(), body: { vendorId: ctx.vendors[0], productId: ctx.product, uomId: ctx.pcsId, unitPrice: 800, minQuantity: 1, ...over } });

  await t.test('0. Fixtures', async () => {
    const login = (await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data;
    ctx.token = login.token;
    ctx.tenantId = login.session.tenant.id;
    ctx.companyId = login.session.activeCompany.id;
    const pcs = await prisma.uom.findFirstOrThrow({ where: { tenantId: ctx.tenantId, symbol: 'pcs' } });
    ctx.pcsId = pcs.id;
    ctx.dozenId = (await prisma.uom.findFirst({ where: { tenantId: ctx.tenantId, symbol: 'dozen', categoryId: pcs.categoryId } }))?.id ?? '';
    for (const n of ['A', 'B']) {
      ctx.vendors.push((await prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, type: 'COMPANY', name: `MasterVendor ${n} ${TAG}`, isVendor: true } })).id);
    }
    ctx.product = (await prisma.product.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, name: `MasterProd ${TAG}`, internalReference: `MD-${TAG}`, productType: 'GOODS', baseUomId: ctx.pcsId, salePrice: 20000, purchasePrice: 10000, canBePurchased: true } })).id;
  });

  await t.test('1. vendor price: period, duplicates and currency', async () => {
    assert.equal((await price({ validFrom: '2030-01-01', validTo: '2020-01-01' })).status, 400, 'valid-to before valid-from');
    assert.equal((await price({ currencyCode: 'ZZZ' })).status, 400, 'unknown currency');
    assert.equal((await price({ validFrom: '1900-01-01' })).status, 400, 'date out of range');

    const first = await price({ currencyCode: 'idr' });
    assert.equal(first.status, 201);
    assert.equal(first.data.currencyCode, 'IDR', 'the code is kept in upper case, so the price is found for IDR orders');
    ctx.prices.push(first.data.id);
    const dup = await price({ currencyCode: 'IDR' });
    assert.equal(dup.status, 409, 'the same price entered twice');
    // another tier, another period or another currency is another price
    const tier = await price({ minQuantity: 10, unitPrice: 700 });
    const period = await price({ validFrom: '2031-01-01', validTo: '2031-12-31' });
    const usd = await price({ currencyCode: 'USD', unitPrice: 5 });
    assert.deepEqual([tier.status, period.status, usd.status], [201, 201, 201]);

    // edits are judged on the values the price will have
    const endBeforeStart = await api('PUT', `/purchase/pricelists/${period.data.id}`, { ...A(), body: { validTo: '2030-06-01' } });
    assert.equal(endBeforeStart.status, 400, 'the new end is before the stored start');
    const becomesDuplicate = await api('PUT', `/purchase/pricelists/${tier.data.id}`, { ...A(), body: { minQuantity: 1 } });
    assert.equal(becomesDuplicate.status, 409);
    const unchanged = await api('PUT', `/purchase/pricelists/${first.data.id}`, { ...A(), body: { unitPrice: 790, minQuantity: 1 } });
    assert.equal(unchanged.status, 200, 'saving a price over itself is not a duplicate');
    assert.equal((await api('PUT', `/purchase/pricelists/${first.data.id}`, { ...A(), body: { currencyCode: 'ZZZ' } })).status, 400);
    const suggested = await api('GET', `/purchase/pricelists/suggest?vendorId=${ctx.vendors[0]}&productId=${ctx.product}&quantity=1&currencyCode=IDR`, A());
    assert.equal(suggested.status, 200);
    assert.equal(Number(suggested.data.unitPrice), 790);
  });

  await t.test('2. order currency and dates', async () => {
    assert.equal((await mk({ currencyCode: 'ZZZ' })).status, 400);
    assert.equal((await mk({ currencyCode: 'IRD' })).status, 400, 'a typo of IDR is not a currency');
    assert.equal((await mk({ orderDate: '1900-01-01T00:00:00Z' })).status, 400);
    assert.equal((await mk({ orderDate: '9999-12-31T00:00:00Z' })).status, 400);
    assert.equal((await mk({ expectedArrivalDate: '1999-01-01T00:00:00Z' })).status, 400);
    const ok = await mk({ currencyCode: 'usd', expectedArrivalDate: '2026-12-31T00:00:00Z' });
    assert.equal(ok.status, 201);
    assert.equal(ok.data.currencyCode, 'USD');
    const edit = await api('PUT', `/purchase/orders/${ok.data.id}`, { ...A(), body: { currencyCode: 'ZZZ' } });
    assert.equal(edit.status, 400);
    assert.equal((await api('PUT', `/purchase/orders/${ok.data.id}`, { ...A(), body: { orderDate: '1900-01-01T00:00:00Z' } })).status, 400);
    assert.equal((await api('PUT', `/purchase/orders/${ok.data.id}`, { ...A(), body: { currencyCode: 'eur' } })).status, 200);
  });

  await t.test('3. list search: bounded text, still finds by number, vendor and reference', async () => {
    const o = await mk({ vendorReference: `QUOTE-${TAG}-XYZ` });
    assert.equal(o.status, 201);
    const find = async (q) => (await api('GET', `/purchase/orders?search=${encodeURIComponent(q)}&limit=100`, A())).data.items.map((i) => i.id);
    assert.ok((await find(o.data.documentNumber)).includes(o.data.id));
    assert.ok((await find(`ote-${TAG}-x`.toLowerCase())).includes(o.data.id), 'a part of the vendor reference, any case');
    assert.ok((await find(`MasterVendor A ${TAG}`)).includes(o.data.id), 'the vendor name');
    assert.equal((await api('GET', `/purchase/orders?search=${'a'.repeat(100)}`, A())).status, 200);
    assert.equal((await api('GET', `/purchase/orders?search=${'a'.repeat(101)}`, A())).status, 400);
    const idx = await prisma.$queryRaw`SELECT indexname FROM pg_indexes WHERE tablename = 'mod_purchase_orders' AND indexname LIKE '%trgm%'`;
    assert.equal(idx.length, 3, 'one trigram index per searched column');
  });

  await t.test('4. delete: receipts and vendor bills (owned by Inventory and Invoicing) still stop it, a plain draft goes', async () => {
    const plain = (await mk()).data;
    assert.equal((await api('DELETE', `/purchase/orders/${plain.id}`, A())).status, 200);
    assert.equal(await prisma.purchaseOrder.count({ where: { id: plain.id } }), 0);

    const withReceipt = (await mk()).data;
    assert.equal((await api('POST', `/purchase/orders/${withReceipt.id}/confirm`, A())).status, 201);
    assert.equal((await api('POST', `/purchase/orders/${withReceipt.id}/cancel`, { ...A(), body: { reason: 'cancel with receipt' } })).status, 201);
    const refused = await api('DELETE', `/purchase/orders/${withReceipt.id}`, A());
    assert.equal(refused.status, 400);
    assert.match(refused.data.message, /linked receipts or vendor bills/);
    assert.equal(await prisma.purchaseOrder.count({ where: { id: withReceipt.id } }), 1, 'nothing was deleted');

    const withBill = (await mk()).data;
    assert.equal((await api('POST', `/purchase/orders/${withBill.id}/confirm`, A())).status, 201);
    // no receipt document at all, so only the vendor bill can be what stops the delete
    const ownOps = (await prisma.stockOperation.findMany({ where: { purchaseOrderId: withBill.id }, select: { id: true } })).map((o) => o.id);
    await prisma.stockReservation.deleteMany({ where: { operationLine: { operationId: { in: ownOps } } } });
    await prisma.stockOperationLine.deleteMany({ where: { operationId: { in: ownOps } } });
    await prisma.stockOperation.deleteMany({ where: { id: { in: ownOps } } });
    const bill = await api('POST', `/invoicing/integrations/purchase-orders/${withBill.id}/bill`, { ...A(), body: { requestKey: `md-${TAG}` } });
    assert.equal(bill.status, 201, JSON.stringify(bill.data?.message));
    const detail = await api('GET', `/purchase/orders/${withBill.id}`, A());
    assert.equal(detail.data.lines[0].billedQuantity, '2', 'the billed quantity of the line comes through the registry');
    assert.equal((await api('POST', `/purchase/orders/${withBill.id}/cancel`, { ...A(), body: { reason: 'cancel with draft bill' } })).status, 201);
    assert.equal((await api('DELETE', `/purchase/orders/${withBill.id}`, A())).status, 400, 'a vendor bill is linked');
  });

  await t.test('5. received quantity comes through the registry', async () => {
    const order = (await mk({ lines: [line({ quantity: 4 })] })).data;
    assert.equal((await api('POST', `/purchase/orders/${order.id}/confirm`, A())).status, 201);
    const op = await prisma.stockOperation.findFirstOrThrow({ where: { purchaseOrderId: order.id } });
    const validated = await api('POST', `/inventory/operations/${op.id}/validate`, { ...A(), body: { version: op.version } });
    assert.equal(validated.status, 201, JSON.stringify(validated.data?.message));
    const detail = await api('GET', `/purchase/orders/${order.id}`, A());
    assert.equal(detail.data.lines[0].receivedQuantity, '4');
    assert.equal(detail.data.lines[0].billedQuantity, '0');
  });

  await t.test('6. price comparison compares like with like (unit and currency)', async () => {
    if (!ctx.dozenId) return; // the dozen unit is part of the demo data; without it the unit case cannot run
    const source = (await mk({ lines: [line({ quantity: 12, unitPrice: 1000 })] })).data; // 12 pieces at 1,000 each
    const alt = await api('POST', '/purchase/alternatives', { ...A(), body: { sourceRfqId: source.id, targetVendorId: ctx.vendors[1] } });
    assert.equal(alt.status, 201);
    // the alternative quotes one dozen at 11,000: 916.67 a piece, cheaper than 1,000 although the figure per line unit is higher
    const edited = await api('PUT', `/purchase/orders/${alt.data.id}`, { ...A(), body: { lines: [line({ quantity: 1, uomId: ctx.dozenId, unitPrice: 11000 })] } });
    assert.equal(edited.status, 200, JSON.stringify(edited.data?.message));
    const cmp = (await api('GET', `/purchase/comparison/${source.alternativeGroupId ?? alt.data.alternativeGroupId}`, A())).data;
    const bySource = cmp.items.find((i) => i.rfqId === source.id);
    const byAlt = cmp.items.find((i) => i.rfqId === alt.data.id);
    assert.equal(byAlt.isLowestPrice, true, 'one dozen at 11,000 is the lowest price per piece');
    assert.equal(bySource.isLowestPrice, false);

    // a quote in another currency is compared among its own currency, not against rupiah
    const usd = await api('PUT', `/purchase/orders/${alt.data.id}`, { ...A(), body: { currencyCode: 'USD' } });
    assert.equal(usd.status, 200);
    const cmp2 = (await api('GET', `/purchase/comparison/${alt.data.alternativeGroupId}`, A())).data;
    assert.equal(cmp2.items.find((i) => i.rfqId === source.id).isLowestPrice, true, 'alone in IDR, so lowest in IDR');
    assert.equal(cmp2.items.find((i) => i.rfqId === alt.data.id).isLowestPrice, true, 'alone in USD, so lowest in USD');
  });
});
