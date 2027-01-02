// Inventory Operation Types Configuration E2E suite (Odoo 19 Parity: stock.picking.type)
//
// Runs against an API instance connected to an ISOLATED database:
//   DATABASE_URL=...nusa_erp_test PORT=4100 node dist/main.js
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/inventory-operation-types.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/nusa_erp_test?schema=public';
const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) {
  throw new Error(
    'inventory-operation-types.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.',
  );
}

const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') || '';
  return {
    status: res.status,
    data: type.includes('application/json') ? await res.json() : await res.text(),
  };
}

const ok = (r, msg) =>
  assert.ok(
    r.status >= 200 && r.status < 300,
    `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`,
  );

test('Nusa ERP — Inventory Operation Types Configuration (Odoo 19 Parity)', async (t) => {
  const ctx = {
    products: [],
    operations: [],
    operationTypes: [],
    locations: [],
  };

  t.after(async () => {
    if (ctx.operations.length > 0) {
      await prisma.stockValuationLayer.deleteMany({ where: { operationId: { in: ctx.operations } } });
      await prisma.stockMovement.deleteMany({ where: { operationId: { in: ctx.operations } } });
      await prisma.stockOperationLine.deleteMany({ where: { operationId: { in: ctx.operations } } });
      await prisma.stockOperation.deleteMany({ where: { id: { in: ctx.operations } } });
    }
    if (ctx.operationTypes.length > 0) {
      await prisma.operationTypeConfig.deleteMany({ where: { id: { in: ctx.operationTypes } } });
    }
    if (ctx.products.length > 0) {
      await prisma.stockValuationLayer.deleteMany({ where: { productId: { in: ctx.products } } });
      await prisma.stockMovement.deleteMany({ where: { productId: { in: ctx.products } } });
      await prisma.stockOperationLine.deleteMany({ where: { productId: { in: ctx.products } } });
      await prisma.product.deleteMany({ where: { id: { in: ctx.products } } });
    }
    if (ctx.locations.length > 0) {
      await prisma.stockLocation.deleteMany({ where: { id: { in: ctx.locations } } });
    }
    await prisma.$disconnect();
  });

  let token;
  let user;
  await t.test('Auth Setup', async () => {
    const login = await api('POST', '/auth/login', {
      body: { email: 'admin@nusa.erp', password: 'Admin123!' },
    });
    ok(login, 'Admin login');
    token = login.data.token;
    user = {
      tenantId: login.data.session.tenant.id,
      activeCompanyId: login.data.session.activeCompany.id,
    };
    assert.ok(token, 'Has JWT token');
    assert.ok(user.activeCompanyId, 'Has active company ID');
  });

  let baseUom;
  let warehouse;
  let internalLoc;
  let supplierLoc;
  let customerLoc;
  let testProduct;

  await t.test('Fetch Master Lookups', async () => {
    baseUom = await prisma.uom.findFirst({
      where: { tenantId: user.tenantId, symbol: 'pcs' },
    });
    if (!baseUom) {
      baseUom = await prisma.uom.findFirst({
        where: { tenantId: user.tenantId, isBaseUnit: true },
      });
    }
    assert.ok(baseUom, 'Base UoM found');

    // The default warehouse is the one of the first active receipt type (findFirst without an order follows the physical row order,
    // which any update of a warehouse row changes)
    ok(await api('GET', '/inventory/operation-types', { token }), 'operation types');
    const firstReceiptType = await prisma.operationTypeConfig.findFirstOrThrow({ where: { companyId: user.activeCompanyId, type: 'RECEIPT', isActive: true }, orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] });
    warehouse = await prisma.warehouse.findUniqueOrThrow({ where: { id: firstReceiptType.warehouseId } });
    assert.ok(warehouse, 'Warehouse found');

    internalLoc = await prisma.stockLocation.findUniqueOrThrow({ where: { id: warehouse.stockLocationId } });
    assert.ok(internalLoc, 'Internal location found');

    supplierLoc = await prisma.stockLocation.findFirst({
      where: { companyId: user.activeCompanyId, type: 'SUPPLIER' },
    });
    assert.ok(supplierLoc, 'Supplier location found');

    customerLoc = await prisma.stockLocation.findFirst({
      where: { companyId: user.activeCompanyId, type: 'CUSTOMER' },
    });
    assert.ok(customerLoc, 'Customer location found');

    testProduct = await prisma.product.create({
      data: {
        tenantId: user.tenantId,
        companyId: user.activeCompanyId,
        name: `Test Product Types ${TAG}`,
        internalReference: `PRD-OPT-${TAG}`,
        productType: 'GOODS',
        baseUomId: baseUom.id,
        purchasePrice: 50000,
        salePrice: 75000,
      },
    });
    ctx.products.push(testProduct.id);
  });

  await t.test('The first document of a new warehouse follows the operation type of that warehouse', async () => {
    const code = `N${TAG}`;
    const wh = await api('POST', '/inventory/warehouses', { token, body: { name: `Gudang Baru ${TAG}`, code } });
    ok(wh, 'warehouse');
    const op = await api('POST', '/inventory/operations', { token, body: { type: 'RECEIPT', warehouseId: wh.data.id, destinationLocationId: wh.data.stockLocationId, lines: [{ productId: testProduct.id, uomId: baseUom.id, plannedQuantity: 1 }] } });
    ok(op, 'receipt');
    ctx.operations.push(op.data.id);
    assert.ok(op.data.documentNumber.startsWith(`${code}/IN/`), op.data.documentNumber);
    const { operationType } = await prisma.stockOperation.findUniqueOrThrow({ where: { id: op.data.id }, select: { operationType: { select: { warehouseId: true, type: true } } } });
    assert.deepEqual(operationType, { warehouseId: wh.data.id, type: 'RECEIPT' });

    // Whatever comes first in the list of operation types, a document without a warehouse belongs to the oldest one
    const main = await prisma.warehouse.findFirstOrThrow({ where: { companyId: testProduct.companyId, isActive: true }, orderBy: { createdAt: 'asc' } });
    const own = { where: { warehouseId: wh.data.id, type: 'RECEIPT' } };
    const { sequence } = await prisma.operationTypeConfig.findFirstOrThrow(own);
    await prisma.operationTypeConfig.updateMany({ ...own, data: { sequence: 0 } });
    const loose = await api('POST', '/inventory/operations', { token, body: { type: 'RECEIPT', lines: [{ productId: testProduct.id, uomId: baseUom.id, plannedQuantity: 1 }] } });
    await prisma.operationTypeConfig.updateMany({ ...own, data: { sequence } });
    ok(loose, 'receipt without a warehouse');
    ctx.operations.push(loose.data.id);
    assert.equal((await prisma.stockOperation.findUniqueOrThrow({ where: { id: loose.data.id } })).warehouseId, main.id);
  });

  let defaultReceiptType;
  let defaultDeliveryType;

  await t.test('GET /inventory/operation-types: Auto-seeded defaults', async () => {
    const res = await api('GET', `/inventory/operation-types?warehouseId=${warehouse.id}`, { token });
    ok(res, 'Fetch operation types');
    assert.ok(Array.isArray(res.data), 'Returns an array of operation types');
    assert.ok(res.data.length >= 4, 'Has at least 4 default types (Receipt, Delivery, Transfer, Adjustment)');

    defaultReceiptType = res.data.find((t) => t.type === 'RECEIPT');
    defaultDeliveryType = res.data.find((t) => t.type === 'DELIVERY');
    const transferType = res.data.find((t) => t.type === 'INTERNAL_TRANSFER');
    const adjType = res.data.find((t) => t.type === 'ADJUSTMENT');

    assert.ok(defaultReceiptType, 'Has default Receipt type');
    assert.ok(defaultDeliveryType, 'Has default Delivery type');
    assert.ok(transferType, 'Has default Internal Transfer type');
    assert.ok(adjType, 'Has default Adjustment type');

    assert.equal(defaultReceiptType.sequencePrefix, `${warehouse.code}/IN`);
    assert.equal(defaultDeliveryType.sequencePrefix, `${warehouse.code}/OUT`);
    assert.equal(defaultReceiptType.createBackorder, 'ASK');
    assert.equal(defaultReceiptType.showOnDashboard, true);
  });

  let customReturnsType;
  await t.test('POST /inventory/operation-types: Create custom operation type', async () => {
    const payload = {
      name: `Customer Returns ${TAG}`,
      type: 'RECEIPT',
      warehouseId: warehouse.id,
      sequencePrefix: `RET/${TAG}`,
      defaultSourceLocationId: customerLoc.id,
      defaultDestinationLocationId: internalLoc.id,
      createBackorder: 'NEVER',
      reservationMethod: 'AT_CONFIRM',
      showOnDashboard: true,
      sequence: 5,
      isActive: true,
    };

    const res = await api('POST', '/inventory/operation-types', { token, body: payload });
    ok(res, 'Create custom operation type');
    customReturnsType = res.data;
    ctx.operationTypes.push(customReturnsType.id);

    assert.equal(customReturnsType.name, payload.name);
    assert.equal(customReturnsType.sequencePrefix, `RET/${TAG}`);
    assert.equal(customReturnsType.createBackorder, 'NEVER');
    assert.equal(customReturnsType.defaultSourceLocationId, customerLoc.id);
    assert.equal(customReturnsType.defaultDestinationLocationId, internalLoc.id);
  });

  let createdReturnOp;
  await t.test('Operation creation uses custom type prefix when matched or configured', async () => {
    // When creating a RECEIPT specifying customerLoc -> internalLoc (which matches our customReturnsType default routes)
    const createRes = await api('POST', '/inventory/operations', {
      token,
      body: {
        type: 'RECEIPT',
        warehouseId: warehouse.id,
        sourceLocationId: customerLoc.id,
        destinationLocationId: internalLoc.id,
        scheduledDate: new Date().toISOString(),
        lines: [
          {
            productId: testProduct.id,
            plannedQuantity: 10,
            uomId: baseUom.id,
          },
        ],
      },
    });
    ok(createRes, 'Create receipt operation matching return routes');
    createdReturnOp = createRes.data;
    ctx.operations.push(createdReturnOp.id);

    // Verify document number starts with custom sequence prefix RET/{TAG}
    assert.ok(
      createdReturnOp.documentNumber.startsWith(`RET/${TAG}`),
      `Expected document number to start with RET/${TAG}, got: ${createdReturnOp.documentNumber}`,
    );
  });

  // Backorder Policy: 'NEVER' suppresses backorders on partial validation
  await t.test('BackorderPolicy: NEVER suppresses backorder creation on partial validation', async () => {
    // Validate with 6 done out of 10 and createBackorder: true in the DTO
    // Because the custom type has createBackorder = 'NEVER', no backorder document should be created!
    const lineId = createdReturnOp.lines[0].id;
    const validateRes = await api('POST', `/inventory/operations/${createdReturnOp.id}/validate`, {
      token,
      body: {
        version: createdReturnOp.version,
        lines: [{ lineId, doneQuantity: 6 }],
        createBackorder: true,
      },
    });
    ok(validateRes, 'Validate return operation');
    assert.equal(validateRes.data.operation.status, 'DONE');
    assert.equal(
      validateRes.data.backorder,
      null,
      'Backorder must not be created when policy is NEVER, even if DTO flag was true',
    );
  });

  await t.test('PUT /inventory/operation-types/:id: Update to ALWAYS policy', async () => {
    const updateRes = await api('PUT', `/inventory/operation-types/${customReturnsType.id}`, {
      token,
      body: {
        name: `Customer Returns Always BO ${TAG}`,
        createBackorder: 'ALWAYS',
        showOnDashboard: false,
      },
    });
    ok(updateRes, 'Update operation type');
    assert.equal(updateRes.data.createBackorder, 'ALWAYS');
    assert.equal(updateRes.data.showOnDashboard, false);
    assert.equal(updateRes.data.name, `Customer Returns Always BO ${TAG}`);
  });

  // Backorder Policy: 'ALWAYS' creates backorder even when DTO flag is false
  await t.test('BackorderPolicy: ALWAYS forces backorder creation on partial validation', async () => {
    const createRes = await api('POST', '/inventory/operations', {
      token,
      body: {
        type: 'RECEIPT',
        warehouseId: warehouse.id,
        sourceLocationId: customerLoc.id,
        destinationLocationId: internalLoc.id,
        scheduledDate: new Date().toISOString(),
        lines: [
          {
            productId: testProduct.id,
            plannedQuantity: 8,
            uomId: baseUom.id,
          },
        ],
      },
    });
    ok(createRes, 'Create second return operation');
    const op2 = createRes.data;
    ctx.operations.push(op2.id);

    // Validate with 5 done out of 8 and createBackorder: false in the DTO
    // Because the operation type config is ALWAYS, a backorder MUST be created!
    const lineId = op2.lines[0].id;
    const validateRes = await api('POST', `/inventory/operations/${op2.id}/validate`, {
      token,
      body: {
        version: op2.version,
        lines: [{ lineId, doneQuantity: 5 }],
        createBackorder: false,
      },
    });
    ok(validateRes, 'Validate second return operation');
    assert.equal(validateRes.data.operation.status, 'DONE');
    assert.ok(
      validateRes.data.backorder,
      'Backorder MUST be created when policy is ALWAYS, even when DTO flag was false',
    );
    ctx.operations.push(validateRes.data.backorder.id);
  });

  await t.test('Overview Kanban populates operationTypeId from OperationTypeConfig', async () => {
    const overviewRes = await api('GET', '/inventory/overview', { token });
    ok(overviewRes, 'Fetch inventory overview');
    const cards = overviewRes.data.operationCards;
    assert.ok(cards.length > 0, 'Overview has operation cards');

    for (const card of cards) {
      assert.ok(card.operationTypeId, `Card ${card.title} has populated operationTypeId`);
    }
  });
});
