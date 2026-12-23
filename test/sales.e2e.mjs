import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

const BASE_URL = process.env.API_URL || 'http://localhost:4000/api/v1';
const prisma = new PrismaClient();

test('Nusa ERP Core — Sales Module E2E Test Suite (Phase 8)', async (t) => {
  let adminToken = '';
  let staffToken = '';
  let adminHeaders = {};
  let staffHeaders = {};
  let tenantId = '';
  let hqCompanyId = '';
  let jktCompanyId = '';

  let customerContactId = '';
  let sellableProductId = '';
  let nonSellableProductId = '';
  let baseUomId = '';
  let incompatibleUomId = '';
  let testOpportunityId = '';

  let testQuotationId = '';
  let testConfirmedOrderId = '';

  t.after(async () => {
    // Idempotent test cleanup
    try {
      if (testQuotationId) {
        await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: testQuotationId } });
        await prisma.salesOrder.deleteMany({ where: { id: testQuotationId } });
      }
      if (testConfirmedOrderId) {
        await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: testConfirmedOrderId } });
        await prisma.salesOrder.deleteMany({ where: { id: testConfirmedOrderId } });
      }
      if (nonSellableProductId) {
        await prisma.product.deleteMany({ where: { id: nonSellableProductId } });
      }
      // Re-enable Sales module if disabled in test
      if (tenantId) {
        await prisma.moduleInstallation.upsert({
          where: { tenantId_moduleId: { tenantId, moduleId: 'sales' } },
          update: { status: 'INSTALLED' },
          create: { tenantId, moduleId: 'sales', installedVersion: '1.0.0', status: 'INSTALLED' },
        });
      }
    } catch {}
    await prisma.$disconnect();
  });

  await t.test('1. Reject unauthenticated access to Sales endpoints', async () => {
    const endpoints = [
      `${BASE_URL}/sales/quotations`,
      `${BASE_URL}/sales/orders`,
      `${BASE_URL}/sales/dashboard`,
    ];

    for (const ep of endpoints) {
      const res = await fetch(ep);
      assert.equal(res.status, 401, `Unauthenticated request to ${ep} must return 401`);
    }
  });

  await t.test('2. Authenticate admin and staff, resolve master test fixtures', async () => {
    // Admin login
    const adminRes = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@nusa.erp', password: 'Admin123!' }),
    });
    assert.equal(adminRes.status, 200, 'Admin login should succeed');
    const adminData = await adminRes.json();
    adminToken = adminData.token;
    tenantId = adminData.session.tenant.id;
    hqCompanyId = adminData.session.activeCompany.id;

    adminHeaders = {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    };

    // Staff login
    const staffRes = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'staff@nusa.erp', password: 'Staff123!' }),
    });
    assert.equal(staffRes.status, 200, 'Staff login should succeed');
    const staffData = await staffRes.json();
    staffToken = staffData.token;
    jktCompanyId = staffData.session.activeCompany.id;

    staffHeaders = {
      Authorization: `Bearer ${staffToken}`,
      'Content-Type': 'application/json',
    };

    assert.notEqual(hqCompanyId, jktCompanyId, 'Admin (HQ) and Staff (JKT01) must have different companies');

    // Ensure Sales module is active for the test suite
    await prisma.moduleInstallation.upsert({
      where: { tenantId_moduleId: { tenantId, moduleId: 'sales' } },
      update: { status: 'INSTALLED' },
      create: { tenantId, moduleId: 'sales', installedVersion: '1.0.0', status: 'INSTALLED' },
    });

    // Resolve test customer contact
    const contact = await prisma.contact.findFirst({
      where: { tenantId, companyId: hqCompanyId, isCustomer: true, isActive: true },
    });
    assert.ok(contact, 'HQ customer contact must exist in database');
    customerContactId = contact.id;

    // Resolve sellable product
    const prod = await prisma.product.findFirst({
      where: { tenantId, companyId: hqCompanyId, canBeSold: true, isActive: true },
      include: { baseUom: true },
    });
    assert.ok(prod, 'HQ sellable product must exist');
    sellableProductId = prod.id;
    baseUomId = prod.baseUomId;

    // Resolve an incompatible UoM (different category than product's base UoM)
    const otherUom = await prisma.uom.findFirst({
      where: { tenantId, categoryId: { not: prod.baseUom.categoryId }, isActive: true },
    });
    if (otherUom) {
      incompatibleUomId = otherUom.id;
    }

    // Create a non-sellable product fixture
    const nonSellable = await prisma.product.create({
      data: {
        tenantId,
        companyId: hqCompanyId,
        name: 'Internal Raw Material Test',
        canBeSold: false,
        canBePurchased: true,
        baseUomId: prod.baseUomId,
        salePrice: 100000,
      },
    });
    nonSellableProductId = nonSellable.id;

    // Resolve an opportunity
    const opp = await prisma.crmRecord.findFirst({
      where: { tenantId, companyId: hqCompanyId, recordType: 'OPPORTUNITY' },
    });
    if (opp) {
      testOpportunityId = opp.id;
    }
  });

  await t.test('3. Rejection of invalid payload and non-sellable products', async () => {
    // Empty lines
    const emptyLinesRes = await fetch(`${BASE_URL}/sales/orders`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        customerId: customerContactId,
        lines: [],
      }),
    });
    assert.equal(emptyLinesRes.status, 400);

    // Non-sellable product
    const nonSellableRes = await fetch(`${BASE_URL}/sales/orders`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        customerId: customerContactId,
        lines: [
          {
            productId: nonSellableProductId,
            quantity: 1,
            uomId: baseUomId,
            unitPrice: 50000,
          },
        ],
      }),
    });
    assert.equal(nonSellableRes.status, 400);
    const nonSellableData = await nonSellableRes.json();
    assert.match(nonSellableData.message, /canBeSold/i);

    // Incompatible UoM
    if (incompatibleUomId) {
      const incompRes = await fetch(`${BASE_URL}/sales/orders`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          customerId: customerContactId,
          lines: [
            {
              productId: sellableProductId,
              quantity: 1,
              uomId: incompatibleUomId,
              unitPrice: 50000,
            },
          ],
        }),
      });
      assert.equal(incompRes.status, 400);
      const incompData = await incompRes.json();
      assert.match(incompData.message, /not compatible/i);
    }
  });

  await t.test('4. Create draft quotation with lines, arithmetic verification, and snapshotting', async () => {
    const qty = 5;
    const price = 250000;
    const discPercent = 10; // 10%

    // Expected line calculations:
    // Subtotal = 5 * 250000 = 1250000.00
    // Discount = 1250000 * 0.10 = 125000.00
    // Line Total = 1125000.00
    const res = await fetch(`${BASE_URL}/sales/orders`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        customerId: customerContactId,
        opportunityId: testOpportunityId || undefined,
        quotationDate: new Date().toISOString(),
        notes: 'Penawaran pengadaan tahap 1',
        termsAndConditions: 'Net 30',
        lines: [
          {
            productId: sellableProductId,
            description: 'Item lisensi sistem komersial',
            quantity: qty,
            uomId: baseUomId,
            unitPrice: price,
            discountPercent: discPercent,
          },
        ],
      }),
    });

    assert.equal(res.status, 201);
    const data = await res.json();
    assert.ok(data.id);
    assert.equal(data.status, 'DRAFT');
    assert.match(data.documentNumber, /^SO\/\d{4}\/\d{6}$/);
    assert.equal(data.subtotal, '1250000.00');
    assert.equal(data.discountTotal, '125000.00');
    assert.equal(data.totalAmount, '1125000.00');
    assert.equal(data.lines.length, 1);

    const line = data.lines[0];
    assert.equal(line.quantity, '5.0000');
    assert.equal(line.unitPrice, '250000.00');
    assert.equal(line.discountPercent, '10.00');
    assert.equal(line.subtotal, '1250000.00');
    assert.equal(line.discountAmount, '125000.00');
    assert.equal(line.totalAmount, '1125000.00');
    assert.ok(line.productNameSnapshot);
    assert.ok(line.uomNameSnapshot);

    testQuotationId = data.id;
  });

  await t.test('5. Fetch Quotation detail by ID', async () => {
    const res = await fetch(`${BASE_URL}/sales/orders/${testQuotationId}`, {
      headers: adminHeaders,
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.id, testQuotationId);
    assert.equal(data.status, 'DRAFT');
    assert.ok(data.customerName);
  });

  await t.test('6. Update Quotation lines and recompute totals', async () => {
    // Change quantity to 10 and discount to 5%
    // Subtotal = 10 * 250000 = 2500000.00
    // Discount = 2500000 * 0.05 = 125000.00
    // Net Total = 2375000.00
    const res = await fetch(`${BASE_URL}/sales/orders/${testQuotationId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        notes: 'Penawaran diperbarui sesuai permintaan klien',
        lines: [
          {
            productId: sellableProductId,
            description: 'Item lisensi sistem komersial (revisi kuantitas)',
            quantity: 10,
            uomId: baseUomId,
            unitPrice: 250000,
            discountPercent: 5,
          },
        ],
      }),
    });

    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.subtotal, '2500000.00');
    assert.equal(data.discountTotal, '125000.00');
    assert.equal(data.totalAmount, '2375000.00');
    assert.equal(data.notes, 'Penawaran diperbarui sesuai permintaan klien');
    assert.equal(data.version, 2);
  });

  await t.test('7. Transition Quotation from DRAFT to SENT', async () => {
    const res = await fetch(`${BASE_URL}/sales/orders/${testQuotationId}/mark-sent`, {
      method: 'POST',
      headers: adminHeaders,
    });
    assert.ok(res.status === 200 || res.status === 201, `Status should be 200 or 201, got ${res.status}`);
    const data = await res.json();
    assert.equal(data.status, 'SENT');
    assert.equal(data.version, 3);
  });

  await t.test('8. Rejection of marking SENT document as SENT again', async () => {
    const res = await fetch(`${BASE_URL}/sales/orders/${testQuotationId}/mark-sent`, {
      method: 'POST',
      headers: adminHeaders,
    });
    assert.equal(res.status, 400);
    const data = await res.json();
    assert.match(data.message, /Only DRAFT documents/i);
  });

  await t.test('9. Confirm Quotation into active Sales Order', async () => {
    const res = await fetch(`${BASE_URL}/sales/orders/${testQuotationId}/confirm`, {
      method: 'POST',
      headers: adminHeaders,
    });
    assert.ok(res.status === 200 || res.status === 201, `Status should be 200 or 201, got ${res.status}`);
    const data = await res.json();
    assert.equal(data.status, 'CONFIRMED');
    assert.ok(data.confirmedAt);
    assert.equal(data.version, 4);

    testConfirmedOrderId = testQuotationId;
    testQuotationId = ''; // Transfer pointer
  });

  await t.test('10. A CONFIRMED order keeps its customer; its notes can still change', async () => {
    const res = await fetch(`${BASE_URL}/sales/orders/${testConfirmedOrderId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ customerId: '00000000-0000-4000-8000-000000000000' }),
    });
    assert.equal(res.status, 400);
    const data = await res.json();
    assert.match(data.message, /customer cannot be changed once the order is confirmed/i);
    const notes = await fetch(`${BASE_URL}/sales/orders/${testConfirmedOrderId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ notes: 'Catatan setelah konfirmasi' }),
    });
    assert.equal(notes.status, 200);
  });

  await t.test('11. Cancel confirmed Sales Order with mandatory reason', async () => {
    // Missing reason
    const badRes = await fetch(`${BASE_URL}/sales/orders/${testConfirmedOrderId}/cancel`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(badRes.status, 400);

    // Valid cancellation
    const cancelRes = await fetch(`${BASE_URL}/sales/orders/${testConfirmedOrderId}/cancel`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        reason: 'Klien menunda implementasi hingga kuartal berikutnya',
      }),
    });
    assert.ok(cancelRes.status === 200 || cancelRes.status === 201, `Status should be 200 or 201, got ${cancelRes.status}`);
    const data = await cancelRes.json();
    assert.equal(data.status, 'CANCELLED');
    assert.ok(data.cancelledAt);
    assert.equal(data.cancelReason, 'Klien menunda implementasi hingga kuartal berikutnya');
  });

  await t.test('12. Rejection of invalid transitions on CANCELLED order', async () => {
    // Try to confirm a cancelled order
    const confirmRes = await fetch(`${BASE_URL}/sales/orders/${testConfirmedOrderId}/confirm`, {
      method: 'POST',
      headers: adminHeaders,
    });
    assert.equal(confirmRes.status, 400);

    // Try to cancel already cancelled order
    const cancelAgainRes = await fetch(`${BASE_URL}/sales/orders/${testConfirmedOrderId}/cancel`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ reason: 'Batalkan lagi' }),
    });
    assert.equal(cancelAgainRes.status, 400);
    const data = await cancelAgainRes.json();
    assert.match(data.message, /already cancelled/i);
  });

  await t.test('13. Cross-company access denial (multi-company isolation)', async () => {
    // Staff in JKT01 tries to access HQ company order
    const res = await fetch(`${BASE_URL}/sales/orders/${testConfirmedOrderId}`, {
      headers: staffHeaders,
    });
    assert.equal(res.status, 404, 'Branch company must not find HQ sales order');
  });

  await t.test('14. Staff operational role RBAC enforcement', async () => {
    // Create a new draft in HQ using admin
    const createRes = await fetch(`${BASE_URL}/sales/orders`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        customerId: customerContactId,
        lines: [
          {
            productId: sellableProductId,
            quantity: 1,
            uomId: baseUomId,
            unitPrice: 100000,
          },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const newDoc = await createRes.json();

    // Staff lacks `sales.confirm` or `sales.cancel` (only has sales.read, sales.create, sales.update)
    const staffConfirmRes = await fetch(`${BASE_URL}/sales/orders/${newDoc.id}/confirm`, {
      method: 'POST',
      headers: staffHeaders,
    });
    assert.equal(staffConfirmRes.status, 403, 'Staff lacking sales.confirm must be rejected with 403');

    const staffCancelRes = await fetch(`${BASE_URL}/sales/orders/${newDoc.id}/cancel`, {
      method: 'POST',
      headers: staffHeaders,
      body: JSON.stringify({ reason: 'Staf mencoba membatalkan' }),
    });
    assert.equal(staffCancelRes.status, 403, 'Staff lacking sales.cancel must be rejected with 403');

    // Clean up
    await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: newDoc.id } });
    await prisma.salesOrder.deleteMany({ where: { id: newDoc.id } });
  });

  await t.test('15. Disabled module access rejection (ModuleActiveGuard)', async () => {
    // Temporarily disable Sales module
    await prisma.moduleInstallation.update({
      where: { tenantId_moduleId: { tenantId, moduleId: 'sales' } },
      data: { status: 'DISABLED' },
    });

    const res = await fetch(`${BASE_URL}/sales/quotations`, {
      headers: adminHeaders,
    });
    assert.equal(res.status, 403, 'Disabled module access must return 403 Forbidden');
    const data = await res.json();
    assert.match(data.message, /not installed or is disabled/i);

    // Re-enable Sales module
    await prisma.moduleInstallation.update({
      where: { tenantId_moduleId: { tenantId, moduleId: 'sales' } },
      data: { status: 'INSTALLED' },
    });

    const recoveredRes = await fetch(`${BASE_URL}/sales/quotations`, {
      headers: adminHeaders,
    });
    assert.equal(recoveredRes.status, 200, 'Re-enabled module must be accessible');
  });

  await t.test('16. Concurrency-safe atomic document numbering test', async () => {
    // Launch 5 parallel requests creating draft quotations to ensure no duplicate document numbers
    const promises = Array.from({ length: 5 }).map((_, i) =>
      fetch(`${BASE_URL}/sales/orders`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          customerId: customerContactId,
          notes: `Parallel concurrency test ${i}`,
          lines: [
            {
              productId: sellableProductId,
              quantity: 1,
              uomId: baseUomId,
              unitPrice: 10000,
            },
          ],
        }),
      }).then((r) => r.json()),
    );

    const results = await Promise.all(promises);
    const docNumbers = results.map((r) => r.documentNumber);
    const uniqueNumbers = new Set(docNumbers);

    assert.equal(
      uniqueNumbers.size,
      docNumbers.length,
      `All concurrent document numbers must be distinct: ${docNumbers.join(', ')}`,
    );

    // Clean up concurrent test documents
    for (const doc of results) {
      if (doc?.id) {
        await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: doc.id } });
        await prisma.salesOrder.deleteMany({ where: { id: doc.id } });
      }
    }
  });

  await t.test('17. Query Quotations and Orders lists with pagination and filters', async () => {
    const qRes = await fetch(`${BASE_URL}/sales/quotations?page=1&limit=10`, {
      headers: adminHeaders,
    });
    assert.equal(qRes.status, 200);
    const qData = await qRes.json();
    assert.ok(Array.isArray(qData.data));
    assert.ok(qData.meta);

    const oRes = await fetch(`${BASE_URL}/sales/orders?page=1&limit=10`, {
      headers: adminHeaders,
    });
    assert.equal(oRes.status, 200);
    const oData = await oRes.json();
    assert.ok(Array.isArray(oData.data));
    assert.ok(oData.meta);
  });

  await t.test('18. Sales Dashboard KPI aggregation', async () => {
    const res = await fetch(`${BASE_URL}/sales/dashboard`, {
      headers: adminHeaders,
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(typeof data.totalDraftQuotations === 'number');
    assert.ok(typeof data.totalSentQuotations === 'number');
    assert.ok(typeof data.totalConfirmedOrders === 'number');
    assert.ok(typeof data.totalCancelledOrders === 'number');
    assert.ok(typeof data.totalConfirmedAmount === 'string');
    assert.ok(typeof data.totalSentQuotationsAmount === 'string');
    assert.ok(Array.isArray(data.recentOrders));
  });

  await t.test('19. Online Payments CRUD & M2M parity (Payment Methods & Payment Providers)', async () => {
    const suffix = Date.now();
    // Create primary payment method
    const createPrimaryRes = await fetch(`${BASE_URL}/sales/payment-methods`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: `E-Wallet E2E ${suffix}`,
        code: `ewallet_e2e_${suffix}`,
        sequence: 50,
        isActive: true,
        supportTokenization: true,
        supportExpressCheckout: true,
        supportManualCapture: 'FULL_ONLY',
        supportRefund: 'PARTIAL',
        countryCodes: ['id'],
        currencyCodes: ['idr'],
      }),
    });
    assert.equal(createPrimaryRes.status, 201);
    const primaryMethod = await createPrimaryRes.json();
    assert.deepEqual(primaryMethod.countryCodes, ['ID']);
    assert.deepEqual(primaryMethod.currencyCodes, ['IDR']);

    // Create child brand method linked to primary
    const createBrandRes = await fetch(`${BASE_URL}/sales/payment-methods`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: `OVO E2E ${suffix}`,
        code: `ovo_e2e_${suffix}`,
        sequence: 51,
        primaryMethodId: primaryMethod.id,
      }),
    });
    assert.equal(createBrandRes.status, 201);
    const brandMethod = await createBrandRes.json();
    assert.equal(brandMethod.primaryMethodId, primaryMethod.id);

    // Reject staff (sales.read only) from mutating payment provider
    const forbiddenRes = await fetch(`${BASE_URL}/sales/payment-providers`, {
      method: 'POST',
      headers: staffHeaders,
      body: JSON.stringify({ name: `Blocked ${suffix}`, code: 'custom' }),
    });
    assert.equal(forbiddenRes.status, 403);

    // Create payment provider linked to primaryMethod
    const createProviderRes = await fetch(`${BASE_URL}/sales/payment-providers`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: `Gateway E2E ${suffix}`,
        code: 'midtrans',
        state: 'TEST',
        isPublished: true,
        allowTokenization: true,
        maximumAmount: 25000000,
        countryCodes: ['id', 'sg'],
        currencyCodes: ['idr'],
        credentials: { merchantId: 'M-E2E-1', clientKey: 'CK-E2E' },
        paymentMethodIds: [primaryMethod.id],
      }),
    });
    assert.equal(createProviderRes.status, 201);
    const provider = await createProviderRes.json();
    assert.equal(provider.state, 'TEST');
    assert.equal(provider.isPublished, true);
    assert.deepEqual(provider.paymentMethodIds, [primaryMethod.id]);
    assert.equal(provider.credentials.merchantId, 'M-E2E-1');

    // Duplicate name rejected (409)
    const dupRes = await fetch(`${BASE_URL}/sales/payment-providers`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: `gateway e2e ${suffix}`, code: 'midtrans' }),
    });
    assert.equal(dupRes.status, 409);

    // Update provider state to ENABLED
    const updateRes = await fetch(`${BASE_URL}/sales/payment-providers/${provider.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ state: 'ENABLED' }),
    });
    assert.equal(updateRes.status, 200);
    const updatedProvider = await updateRes.json();
    assert.equal(updatedProvider.state, 'ENABLED');

    // Verify GET method shows linked provider & brand
    const getMethodRes = await fetch(`${BASE_URL}/sales/payment-methods/${primaryMethod.id}`, {
      headers: adminHeaders,
    });
    assert.equal(getMethodRes.status, 200);
    const fetchedMethod = await getMethodRes.json();
    assert.ok(fetchedMethod.providerIds.includes(provider.id));
    assert.ok(fetchedMethod.brandMethods.some((b) => b.id === brandMethod.id));

    // Clean up test records via API DELETE
    const delProvider = await fetch(`${BASE_URL}/sales/payment-providers/${provider.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    assert.equal(delProvider.status, 200);

    const delBrand = await fetch(`${BASE_URL}/sales/payment-methods/${brandMethod.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    assert.equal(delBrand.status, 200);

    const delPrimary = await fetch(`${BASE_URL}/sales/payment-methods/${primaryMethod.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    assert.equal(delPrimary.status, 200);
  });

  await t.test('20. Sales Config Odoo parity (Mail Templates, Quote Calculator, Avatax Categories, Attributes, Activity Types & Plans)', async () => {
    const suffix = Date.now();
    // 1. Reusable Mail Template + Quotation Template Quote Calculator
    const mailRes = await fetch(`${BASE_URL}/sales/mail-templates`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: `Confirm E2E ${suffix}`,
        model: 'sales.order',
        subject: 'Order Confirmation E2E',
        body: 'Thank you for your order!',
      }),
    });
    assert.equal(mailRes.status, 201);
    const mailTpl = await mailRes.json();

    const qtRes = await fetch(`${BASE_URL}/sales/quotation-templates`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: `QT Calc E2E ${suffix}`,
        validityDays: 21,
        quoteCalculator: 'Shipping & Assembly costs',
        mailTemplateId: mailTpl.id,
        lines: [],
      }),
    });
    assert.equal(qtRes.status, 201);
    const qt = await qtRes.json();
    assert.equal(qt.quoteCalculator, 'Shipping & Assembly costs');
    assert.equal(qt.mailTemplateId, mailTpl.id);

    // 2. Avatax Category + Product Category
    const avaRes = await fetch(`${BASE_URL}/product-categories/avatax-categories`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ code: `AV${String(suffix).slice(-6)}`, description: 'E2E Tax Category' }),
    });
    assert.equal(avaRes.status, 201);
    const ava = await avaRes.json();

    const catRes = await fetch(`${BASE_URL}/product-categories`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: `Cat E2E ${suffix}`, avataxCategoryId: ava.id }),
    });
    assert.equal(catRes.status, 201);
    const cat = await catRes.json();
    assert.equal(cat.avataxCategoryId, ava.id);
    assert.equal(cat.avataxCategory.code, ava.code);

    // 3. Product Attribute with DisplayType + CreateVariant + isCustom + htmlColor
    const attrCreateRes = await fetch(`${BASE_URL}/product-variants/attributes`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: `Shade E2E ${suffix}`,
        displayType: 'COLOR',
        createVariant: 'DYNAMIC',
        values: [{ name: 'Navy', code: `NV${String(suffix).slice(-4)}`, isCustom: true, htmlColor: '#001F3F', priceExtra: 5000 }],
      }),
    });
    assert.equal(attrCreateRes.status, 201);
    const attrsList = await attrCreateRes.json();
    const createdAttr = attrsList.find((a) => a.name === `Shade E2E ${suffix}`);
    assert.ok(createdAttr);
    assert.equal(createdAttr.displayType, 'COLOR');
    assert.equal(createdAttr.createVariant, 'DYNAMIC');
    assert.equal(createdAttr.values[0].isCustom, true);
    assert.equal(createdAttr.values[0].htmlColor, '#001F3F');

    // 4. Activity Type + Activity Plan
    const actRes = await fetch(`${BASE_URL}/activities/types`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: `Followup E2E ${suffix}`,
        category: 'PHONECALL',
        decorationType: 'WARNING',
        defaultDelayDays: 2,
        delayUnit: 'WEEKS',
        delayFrom: 'CURRENT_DATE',
        chainingType: 'SUGGEST',
        defaultNote: 'Discuss offer details',
      }),
    });
    assert.equal(actRes.status, 201);
    const actType = await actRes.json();
    assert.equal(actType.category, 'PHONECALL');
    assert.equal(actType.delayUnit, 'WEEKS');

    const planRes = await fetch(`${BASE_URL}/crm/activity-plans`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: `Sales Plan E2E ${suffix}`,
        resModel: 'SALES_ORDER',
        isActive: true,
        templates: [
          {
            sequence: 10,
            activityTypeId: actType.id,
            summary: 'Check order readiness',
            responsibleType: 'ON_DEMAND',
            delayCount: 3,
            delayUnit: 'DAYS',
            delayFrom: 'BEFORE_PLAN_DATE',
            nextActivityIds: [actType.id],
          },
        ],
      }),
    });
    assert.equal(planRes.status, 201);
    const plan = await planRes.json();
    assert.equal(plan.resModel, 'SALES_ORDER');
    assert.equal(plan.templates[0].responsibleType, 'ON_DEMAND');
    assert.equal(plan.templates[0].delayFrom, 'BEFORE_PLAN_DATE');

    // Cleanup
    await fetch(`${BASE_URL}/crm/activity-plans/${plan.id}`, { method: 'DELETE', headers: adminHeaders });
    await fetch(`${BASE_URL}/activities/types/${actType.id}`, { method: 'DELETE', headers: adminHeaders });
    await fetch(`${BASE_URL}/product-variants/attributes/${createdAttr.id}`, { method: 'DELETE', headers: adminHeaders });
    await fetch(`${BASE_URL}/product-categories/${cat.id}`, { method: 'DELETE', headers: adminHeaders });
    await fetch(`${BASE_URL}/sales/quotation-templates/${qt.id}`, { method: 'DELETE', headers: adminHeaders });
    await fetch(`${BASE_URL}/sales/mail-templates/${mailTpl.id}`, { method: 'DELETE', headers: adminHeaders });
  });

  await t.test('21. Gift Cards & eWallet program lifecycle + balance history', async () => {
    const suffix = Date.now();
    const progRes = await fetch(`${BASE_URL}/sales/gift-cards-ewallet`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: `Gift E2E ${suffix}`,
        programType: 'GIFT_CARD',
        portalPointName: 'Rp',
        isActive: true,
      }),
    });
    assert.equal(progRes.status, 201);
    const prog = await progRes.json();
    assert.equal(prog.programType, 'GIFT_CARD');

    const genRes = await fetch(`${BASE_URL}/sales/gift-cards-ewallet/${prog.id}/cards/generate`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        mode: 'ANONYMOUS',
        quantity: 2,
        points: 250000,
        description: 'E2E Issued',
      }),
    });
    assert.equal(genRes.status, 201);
    const cards = await genRes.json();
    assert.equal(cards.length, 2);
    assert.equal(cards[0].points, 250000);

    const adjRes = await fetch(`${BASE_URL}/sales/gift-cards-ewallet/cards/${cards[0].id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ delta: 50000, description: 'E2E Top-up' }),
    });
    assert.equal(adjRes.status, 200);
    const adjCard = await adjRes.json();
    assert.equal(adjCard.points, 300000);
    assert.equal(adjCard.histories.length, 2);

    const delRes = await fetch(`${BASE_URL}/sales/gift-cards-ewallet/${prog.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    assert.equal(delRes.status, 400, 'a program whose cards hold money is kept');
  });

  await t.test('22. Commissions plan lifecycle, adjustments & periodic report calculation', async () => {
    const suffix = Date.now();
    const meRes = await fetch(`${BASE_URL}/auth/me`, { headers: adminHeaders });
    assert.equal(meRes.status, 200);
    const meData = await meRes.json();
    const adminUserId = meData.user?.id || meData.id;
    assert.ok(adminUserId);

    const createRes = await fetch(`${BASE_URL}/sales/commissions/plans`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: `Commission E2E ${suffix}`,
        planType: 'TARGET',
        userType: 'PERSON',
        commissionAmount: 4000000,
        dateFrom: '2026-01-01',
        dateTo: '2026-03-31',
        periodicity: 'MONTH',
        levels: [
          { sequence: 10, targetRate: 0, amount: 0, amountRate: 0 },
          { sequence: 20, targetRate: 100, amount: 4000000, amountRate: 100 },
        ],
        achievements: [{ achievementType: 'AMOUNT_INVOICED', rate: 100 }],
        users: [{ userId: adminUserId }],
      }),
    });
    assert.equal(createRes.status, 201);
    const plan = await createRes.json();
    assert.equal(plan.state, 'DRAFT');
    assert.equal(plan.targets.length, 3);

    const updatedTargets = plan.targets.map((trg) => ({
      name: trg.name,
      dateFrom: trg.dateFrom.slice(0, 10),
      dateTo: trg.dateTo.slice(0, 10),
      paymentDate: trg.paymentDate.slice(0, 10),
      amount: 10000000,
      paymentAmount: 0,
    }));
    const putRes = await fetch(`${BASE_URL}/sales/commissions/plans/${plan.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ targets: updatedTargets }),
    });
    assert.equal(putRes.status, 200);

    const appRes = await fetch(`${BASE_URL}/sales/commissions/plans/${plan.id}/approve`, {
      method: 'POST',
      headers: adminHeaders,
    });
    assert.equal(appRes.status, 201);

    const adjRes = await fetch(`${BASE_URL}/sales/commissions/adjustments`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        planId: plan.id,
        userId: adminUserId,
        date: '2026-01-15',
        achieved: 10000000,
        note: 'E2E Jan bonus',
      }),
    });
    assert.equal(adjRes.status, 201);
    const adj = await adjRes.json();

    const achRes = await fetch(`${BASE_URL}/sales/commissions/achievements?planId=${plan.id}`, {
      headers: adminHeaders,
    });
    assert.equal(achRes.status, 200);
    const achRows = await achRes.json();
    const adjRow = achRows.find((r) => r.id === adj.id && r.achieved === 10000000);
    assert.ok(adjRow);
    assert.equal(adjRow.targetName, 'Jan 2026');
    assert.equal(adjRow.targetAmount, 10000000);
    assert.equal(adjRow.achievedRate, 100);

    const repRes = await fetch(`${BASE_URL}/sales/commissions/report?planId=${plan.id}`, {
      headers: adminHeaders,
    });
    assert.equal(repRes.status, 200);
    const repRows = await repRes.json();
    const janRow = repRows.find((r) => r.targetName === 'Jan 2026');
    assert.ok(janRow);
    assert.ok(janRow.achieved >= 10000000);
    assert.ok(janRow.achievedRate >= 100);
    assert.ok(janRow.commission >= 4000000);

    await fetch(`${BASE_URL}/sales/commissions/adjustments/${adj.id}`, { method: 'DELETE', headers: adminHeaders });
    await fetch(`${BASE_URL}/sales/commissions/plans/${plan.id}`, { method: 'DELETE', headers: adminHeaders });
  });
});
