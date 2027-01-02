import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4000/api/v1';
const prisma = new PrismaClient();

test('Nusa ERP Core — Purchase Agreements (Blanket Orders & Templates) E2E', async (t) => {
  let adminHeaders = {};
  let tenantId = '';
  let companyId = '';
  let vendorId = '';
  let productId = '';
  let uomId = '';

  const createdOrderIds = [];
  const createdAgreementIds = [];

  t.after(async () => {
    try {
      for (const orderId of createdOrderIds) {
        await prisma.purchaseOrderLine.deleteMany({ where: { purchaseOrderId: orderId } });
        await prisma.purchaseOrder.deleteMany({ where: { id: orderId } });
      }
      if (createdAgreementIds.length > 0) {
        const docs = await prisma.purchaseAgreement.findMany({
          where: { id: { in: createdAgreementIds } },
          select: { documentNumber: true },
        });
        const refs = docs.map((d) => d.documentNumber);
        if (refs.length > 0) {
          await prisma.vendorProductPrice.deleteMany({
            where: { tenantId, companyId, agreementReference: { in: refs } },
          });
        }
        await prisma.purchaseAgreementLine.deleteMany({ where: { agreementId: { in: createdAgreementIds } } });
        await prisma.purchaseAgreement.deleteMany({ where: { id: { in: createdAgreementIds } } });
      }
    } catch {}
    await prisma.$disconnect();
  });

  await t.test('1. Reject unauthenticated access to Purchase Agreements endpoints', async () => {
    const res = await fetch(`${BASE_URL}/purchase/agreements`);
    assert.strictEqual(res.status, 401);
  });

  await t.test('2. Authenticate Admin and resolve vendor + purchasable product', async () => {
    const loginRes = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@nusa.erp', password: 'Admin123!' }),
    });
    assert.strictEqual(loginRes.status, 200);
    const loginData = await loginRes.json();
    const token = loginData.token;
    tenantId = loginData.session.tenant.id;
    companyId = loginData.session.activeCompany.id;
    adminHeaders = {
      Authorization: `Bearer ${token}`,
      Cookie: `nusa_session=${token}`,
      'Content-Type': 'application/json',
    };

    const vendor = await prisma.contact.findFirst({
      where: { tenantId, companyId, isVendor: true, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    assert.ok(vendor, 'Expected at least one active vendor in seed data');
    vendorId = vendor.id;

    const product = await prisma.product.findFirst({
      where: { tenantId, companyId, canBePurchased: true, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    assert.ok(product, 'Expected at least one purchasable product in seed data');
    productId = product.id;
    uomId = product.purchaseUomId || product.uomId;
    assert.ok(uomId, 'Expected product UoM');
  });

  let blanketOrderId = '';
  let blanketDocNumber = '';
  let generatedPoId = '';

  await t.test('3. Create and confirm Blanket Order (syncs VendorProductPrice)', async () => {
    const createRes = await fetch(`${BASE_URL}/purchase/agreements`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        agreementType: 'BLANKET_ORDER',
        vendorId,
        reference: 'E2E-BO-REF',
        currencyCode: 'IDR',
        dateStart: '2026-01-01',
        dateEnd: '2026-12-31',
        lines: [{ productId, quantity: 10, uomId, unitPrice: 55000 }],
      }),
    });
    assert.strictEqual(createRes.status, 201, await createRes.clone().text());
    const created = await createRes.json();
    blanketOrderId = created.id;
    blanketDocNumber = created.documentNumber;
    createdAgreementIds.push(blanketOrderId);
    assert.match(blanketDocNumber, /^BO\//);
    assert.strictEqual(created.status, 'DRAFT');
    assert.strictEqual(created.lines.length, 1);

    const confirmRes = await fetch(`${BASE_URL}/purchase/agreements/${blanketOrderId}/confirm`, {
      method: 'POST',
      headers: adminHeaders,
    });
    assert.strictEqual(confirmRes.status, 201, await confirmRes.clone().text());
    const confirmed = await confirmRes.json();
    assert.strictEqual(confirmed.status, 'CONFIRMED');

    const syncedPrice = await prisma.vendorProductPrice.findFirst({
      where: { tenantId, companyId, vendorId, productId, agreementReference: blanketDocNumber },
    });
    assert.ok(syncedPrice, 'Expected VendorProductPrice synced on confirm');
    assert.strictEqual(Number(syncedPrice.unitPrice), 55000);
  });

  await t.test('4. Create RFQ from Blanket Order, confirm PO, and verify qtyOrdered', async () => {
    const quoteRes = await fetch(`${BASE_URL}/purchase/agreements/${blanketOrderId}/quotations`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ vendorId }),
    });
    assert.strictEqual(quoteRes.status, 201, await quoteRes.clone().text());
    const quote = await quoteRes.json();
    generatedPoId = quote.id;
    createdOrderIds.push(generatedPoId);
    assert.strictEqual(quote.agreementId, blanketOrderId);
    assert.strictEqual(quote.status, 'DRAFT');

    const poDetailRes = await fetch(`${BASE_URL}/purchase/orders/${generatedPoId}`, { headers: adminHeaders });
    assert.strictEqual(poDetailRes.status, 200);
    const poDetail = await poDetailRes.json();
    assert.strictEqual(poDetail.agreementId, blanketOrderId);
    assert.strictEqual(poDetail.agreementNumber, blanketDocNumber);
    assert.strictEqual(poDetail.lines.length, 1);
    assert.strictEqual(Number(poDetail.lines[0].unitPrice), 55000);

    // Confirm PO so qtyOrdered increments and no open RFQ blocks closing the agreement
    const confirmPoRes = await fetch(`${BASE_URL}/purchase/orders/${generatedPoId}/confirm`, {
      method: 'POST',
      headers: adminHeaders,
    });
    assert.strictEqual(confirmPoRes.status, 201, await confirmPoRes.clone().text());

    const afterRes = await fetch(`${BASE_URL}/purchase/agreements/${blanketOrderId}`, { headers: adminHeaders });
    assert.strictEqual(afterRes.status, 200);
    const afterAgreement = await afterRes.json();
    assert.ok(afterAgreement.orderCount >= 1);
    assert.strictEqual(Number(afterAgreement.lines[0].qtyOrdered), 10);

    // Verify orders filter by agreementId
    const ordersListRes = await fetch(`${BASE_URL}/purchase/orders?agreementId=${blanketOrderId}`, { headers: adminHeaders });
    assert.strictEqual(ordersListRes.status, 200);
    const ordersList = await ordersListRes.json();
    assert.ok(ordersList.items.some((o) => o.id === generatedPoId));
  });

  await t.test('5. Close Blanket Order and clean up synced VendorProductPrice', async () => {
    const closeRes = await fetch(`${BASE_URL}/purchase/agreements/${blanketOrderId}/close`, {
      method: 'POST',
      headers: adminHeaders,
    });
    assert.strictEqual(closeRes.status, 201, await closeRes.clone().text());
    const closed = await closeRes.json();
    assert.strictEqual(closed.status, 'DONE');

    const syncedAfterClose = await prisma.vendorProductPrice.findFirst({
      where: { tenantId, companyId, vendorId, productId, agreementReference: blanketDocNumber },
    });
    assert.strictEqual(syncedAfterClose, null, 'Expected synced VendorProductPrice removed on close');
  });

  await t.test('6. Purchase Template: create -> cancel -> reset-to-draft -> delete', async () => {
    const createRes = await fetch(`${BASE_URL}/purchase/agreements`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        agreementType: 'PURCHASE_TEMPLATE',
        reference: 'E2E-PT-REF',
        currencyCode: 'IDR',
        lines: [{ productId, quantity: 4, uomId, unitPrice: 12000 }],
      }),
    });
    assert.strictEqual(createRes.status, 201, await createRes.clone().text());
    const tpl = await createRes.json();
    createdAgreementIds.push(tpl.id);
    assert.match(tpl.documentNumber, /^PT\//);

    const cancelRes = await fetch(`${BASE_URL}/purchase/agreements/${tpl.id}/cancel`, {
      method: 'POST',
      headers: adminHeaders,
    });
    assert.strictEqual(cancelRes.status, 201);
    assert.strictEqual((await cancelRes.json()).status, 'CANCELLED');

    const resetRes = await fetch(`${BASE_URL}/purchase/agreements/${tpl.id}/reset-to-draft`, {
      method: 'POST',
      headers: adminHeaders,
    });
    assert.strictEqual(resetRes.status, 201);
    assert.strictEqual((await resetRes.json()).status, 'DRAFT');

    const delRes = await fetch(`${BASE_URL}/purchase/agreements/${tpl.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    assert.strictEqual(delRes.status, 200);
  });
});
