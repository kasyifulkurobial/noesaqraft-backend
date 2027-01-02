// Shipping on a sales order and couriers on deliveries (Odoo delivery, stock_delivery). Biteship itself is never called: see _biteship-mock.mjs.
//
//   start the API with BITESHIP_BASE_URL=http://127.0.0.1:4599 SHIPMENT_TRACKING_INTERVAL_MINUTES=0.02, then
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/couriers.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { LIVE_KEY, TEST_KEY, startBiteship } from './_biteship-mock.mjs';

const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/nusa_erp\w*_test/.test(process.env.DATABASE_URL || '')) throw new Error('couriers.e2e.mjs refuses to run: DATABASE_URL must point to an isolated test database.');
const prisma = new PrismaClient();
const TAG = Date.now().toString(36).slice(-5).toUpperCase();

async function api(method, path, { token, body, raw } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (raw) return { status: res.status, type: res.headers.get('content-type'), data: Buffer.from(await res.arrayBuffer()) };
  return { status: res.status, data: (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text() };
}
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const refused = (r, pattern, msg, status = 400) => { assert.equal(r.status, status, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`); assert.match(JSON.stringify(r.data), pattern, msg); };
async function until(read, msg) {
  for (let i = 0; i < 60; i++) { const v = await read(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
  assert.fail(msg);
}

test('Shipping costs and couriers', async (t) => {
  const biteship = await startBiteship();
  t.after(async () => { await prisma.$disconnect(); await biteship.close(); });
  const token = ok(await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } }), 'login').token;
  const call = (method, path, body) => api(method, path, { token, body });
  const hq = await prisma.company.findFirstOrThrow({ where: { code: 'HQ' } });
  for (const moduleId of ['products', 'inventory', 'sales', 'invoicing']) {
    await prisma.moduleInstallation.upsert({ where: { tenantId_moduleId: { tenantId: hq.tenantId, moduleId } }, update: { status: 'INSTALLED' }, create: { tenantId: hq.tenantId, moduleId, installedVersion: '1.0.0', status: 'INSTALLED' } });
  }
  // Those of an earlier run on the same database would be asked for a price too
  await prisma.deliveryCarrier.updateMany({ where: { tenantId: hq.tenantId }, data: { isActive: false } });
  const wh = ok(await call('POST', '/inventory/warehouses', { name: `Gudang ${TAG}`, code: `C${TAG}`, address: 'Jl. Industri 5, Bekasi', postalCode: '17530', phone: '0215550001' }), 'warehouse');
  const pcs = await prisma.uom.findFirstOrThrow({ where: { tenantId: hq.tenantId, symbol: 'pcs' } });
  const contact = async (name, postalCode, extra = {}) => {
    const { id } = ok(await call('POST', '/contacts', { type: 'COMPANY', name: `${name} ${TAG}`, isCustomer: true, phone: '0225550002', ...extra }), name);
    await prisma.contactAddress.create({ data: { contactId: id, tenantId: hq.tenantId, type: 'DELIVERY', label: 'Gudang', street: 'Jl. Melati 8', city: 'Bandung', province: 'Jawa Barat', postalCode, isPrimary: true } });
    return id;
  };
  const customer = await contact('Pembeli', '40115');
  const product = async (name, extra = {}) => ok(await call('POST', '/products', { name: `${name} ${TAG}`, productType: 'GOODS', baseUomId: pcs.id, salePrice: 100000, purchasePrice: 50000, canBeSold: true, canBePurchased: true, ...extra }), name).id;
  const chair = await product('Kursi', { weight: 1.5 });
  const feather = await product('Bulu');
  const fee = await product('Ongkos kirim', { productType: 'SERVICE' });
  const stock = ok(await call('POST', '/inventory/operations', { type: 'RECEIPT', warehouseId: wh.id, lines: [chair, feather].map((productId) => ({ productId, uomId: pcs.id, plannedQuantity: 100 })) }), 'receipt');
  const validate = (op, qty) => call('POST', `/inventory/operations/${op.id}/validate`, { version: op.version, createBackorder: true, lines: op.lines.map((l) => ({ lineId: l.id, doneQuantity: qty ?? Number(l.plannedQuantity) })) });
  ok(await validate(stock), 'stock');

  const method = async (name, extra) => ok(await call('POST', '/delivery-methods', { name: `${name} ${TAG}`, productId: fee, ...extra }), name);
  const order = async (quantity = 2, extra = {}) => ok(await call('POST', '/sales/orders', { customerId: customer, warehouseId: wh.id, lines: [{ productId: chair, quantity, uomId: pcs.id, unitPrice: 100000, description: 'Kursi' }], ...extra }), 'order');
  const read = async (id) => ok(await call('GET', `/sales/orders/${id}`), 'order');
  const options = async (id, weight) => ok(await call('GET', `/sales/orders/${id}/shipping-options${weight ? `?weight=${weight}` : ''}`), 'options');
  const choose = async (id, carrierId, service, extra = {}) => call('POST', `/sales/orders/${id}/shipping`, { carrierId, service, version: (await read(id)).version, ...extra });
  const shippingLine = (o) => o.lines.find((l) => l.productId === fee);
  const get = async (id) => ok(await call('GET', `/inventory/operations/${id}`), 'operation');
  const delivery = async (salesOrderId) => get((await until(() => prisma.stockOperation.findFirst({ where: { salesOrderId, type: 'DELIVERY', returnOfId: null, status: { in: ['DRAFT', 'READY'] } } }), 'a delivery')).id);
  const notes = async (id) => (await prisma.chatterMessage.findMany({ where: { documentId: id }, orderBy: { createdAt: 'asc' } })).map((m) => m.body).join('\n');

  let own;
  let rules;
  await t.test('own prices: fixed, by weight, with margins and free above an amount', async () => {
    own = await method('Kurir toko', { deliveryType: 'FIXED', fixedPrice: 25000, freeOver: true, amount: 500000 });
    rules = await method('Per kilo', { deliveryType: 'BASE_ON_RULE', margin: 10, fixedMargin: 1000, priceRules: [{ variable: 'WEIGHT', operator: 'LTE', maxValue: 2, listBasePrice: 9000, listPrice: 0, variableFactor: 'WEIGHT' }, { variable: 'WEIGHT', operator: 'GT', maxValue: 2, listBasePrice: 10000, listPrice: 2000, variableFactor: 'WEIGHT' }] });
    const price = (o, m) => Number(o.options.find((x) => x.carrierId === m.id)?.price);
    const small = await options((await order(2)).id);
    assert.equal(small.weight, '3');
    assert.equal(price(small, own), 25000);
    assert.equal(price(small, rules), 18600, '(10000 + 2000 x 3 kg) + 10% + 1000');
    assert.equal(price(await options((await order(1)).id), rules), 10900, 'the first rule');
    const large = await options((await order(5)).id);
    assert.equal(price(large, own), 0, 'free from 500000');
    assert.equal(large.options.find((x) => x.carrierId === own.id).isFree, true);
  });

  let courier;
  await t.test('the key is checked when it is saved, and never given back', async () => {
    const body = { deliveryType: 'BITESHIP', courierCodes: ['jne', 'sicepat'], insurancePercent: 100 };
    refused(await call('POST', '/delivery-methods', { name: `Salah ${TAG}`, productId: fee, ...body, apiKey: 'wrong' }), /does not accept the API key/, 'a wrong key');
    courier = await method('Kurir', { ...body, apiKey: TEST_KEY });
    assert.deepEqual([courier.hasApiKey, courier.isTestKey, courier.courierCodes], [true, true, ['jne', 'sicepat']]);
    const listed = ok(await call('GET', '/delivery-methods'), 'list');
    assert.doesNotMatch(JSON.stringify([courier, listed]), /biteship_(test|live)/);
    assert.match(courier.webhookPath, /^\/shipping-updates\/[\w-]{36}$/);
  });

  await t.test('couriers give a price per service; what cannot be priced says why', async () => {
    const so = await order(2);
    const o = await options(so.id);
    const live = o.options.filter((x) => x.carrierId === courier.id);
    assert.deepEqual(live.map((x) => [x.service, Number(x.price)]), [['sicepat/reg', 27400], ['jne/reg', 30400], ['jne/yes', 60400]], 'cheapest first, 200000 insured');
    assert.ok(live[0].isTest);
    assert.equal(Number((await options(so.id, 4.2)).options.find((x) => x.service === 'jne/reg').price), 50400, 'a typed weight counts');
    const sent = biteship.requests.findLast((r) => r.path === '/v1/rates/couriers').body;
    assert.deepEqual([sent.origin_postal_code, sent.destination_postal_code, sent.couriers], [17530, 40115, 'jne,sicepat']);

    const problem = async (extra, pattern) => {
      const r = await options((await order(1, extra)).id);
      assert.match(r.problems.find((p) => p.carrierId === courier.id)?.message ?? JSON.stringify(r), pattern);
    };
    await problem({ customerId: await contact('Tanpa kode pos', '') }, /no postcode/);
    await problem({ customerId: await contact('Tanpa telepon', '40115', { phone: null }) }, /no phone number/);
    await problem({ customerId: await contact('Salah kode pos', '99999') }, /Destination postal code is not found/);
    await problem({ lines: [{ productId: feather, quantity: 1, uomId: pcs.id, unitPrice: 5000, description: 'Bulu' }] }, /weight is 0/);
    biteship.mode = 'down';
    await problem({}, /Biteship has a problem/);
    biteship.mode = null;
  });

  await t.test('a method only shows up where it delivers', async () => {
    const java = await method('Khusus 40', { deliveryType: 'FIXED', fixedPrice: 1000, zipPrefixes: ['40'], maxWeight: 2 });
    const shows = async (o) => (await options(o.id)).options.some((x) => x.carrierId === java.id);
    assert.equal(await shows(await order(1)), true);
    assert.equal(await shows(await order(2)), false, 'too heavy');
    assert.equal(await shows(await order(1, { customerId: await contact('Surabaya', '60111') })), false, 'another postcode');
    ok(await call('DELETE', `/delivery-methods/${java.id}`), 'delete');
  });

  await t.test('choosing a method charges it on one line, which another choice replaces', async () => {
    const so = await order(2);
    let saved = ok(await choose(so.id, own.id), 'own');
    assert.equal(Number(shippingLine(saved).unitPrice), 25000);
    saved = ok(await choose(so.id, courier.id, 'jne/reg'), 'jne');
    assert.equal(saved.lines.length, 2);
    assert.equal(Number(shippingLine(saved).unitPrice), 30400, 'the shipping itself is not insured or counted');
    assert.match(shippingLine(saved).description, /JNE Reguler\nEstimasi 2 - 3 hari/);
    assert.deepEqual([saved.carrier.id, saved.courierServiceName], [courier.id, 'JNE Reguler']);
    refused(await choose(so.id, courier.id, 'jne/oke'), /does not deliver this order/, 'a service that is not offered');

    const copy = ok(await call('POST', `/sales/orders/${so.id}/duplicate`, {}), 'copy');
    assert.equal((await read(copy.id)).carrier?.id, courier.id, 'a copy keeps it');
    const keep = saved.lines.filter((l) => l.productId === chair).map((l) => ({ id: l.id, productId: l.productId, description: l.description, quantity: Number(l.quantity), uomId: l.uomId, unitPrice: Number(l.unitPrice) }));
    saved = ok(await call('PATCH', `/sales/orders/${so.id}`, { version: saved.version, lines: keep }), 'remove the line');
    assert.deepEqual([saved.carrier, saved.courierServiceName], [null, null], 'no line, no method');
  });

  let sent;
  let sold;
  await t.test('validating the delivery books the courier, and the tracking number is on it', async () => {
    const so = await order(4);
    ok(await choose(so.id, courier.id, 'jne/reg'), 'choose');
    ok(await call('POST', `/sales/orders/${so.id}/confirm`, {}), 'confirm');
    sold = so.id;
    const op = await delivery(so.id);
    assert.deepEqual([op.carrierId, op.courierServiceName, op.shipment, op.canBookCourier], [courier.id, 'JNE Reguler', null, false]);
    ok(await validate(op, 2), 'validate');
    sent = await get(op.id);
    const booked = [...biteship.orders.values()].at(-1);
    assert.deepEqual([sent.shipment.status, sent.trackingReference, sent.trackingUrl], ['CONFIRMED', booked.courier.waybill_id, booked.courier.link]);
    assert.deepEqual([Number(sent.shipment.price), Number(sent.shipment.weight), sent.shipment.isTest, sent.canBookCourier], [30400, 3, true, false]);
    const body = biteship.requests.findLast((r) => r.path === '/v1/orders').body;
    assert.deepEqual([body.origin_contact_phone, body.origin_postal_code, body.destination_contact_name, body.destination_postal_code, body.courier_insurance, body.order_note], ['0215550001', 17530, `Pembeli ${TAG}`, 40115, 200000, sent.documentNumber]);
    assert.match(body.destination_address, /Jl. Melati 8/);
    assert.match(await notes(sent.id), /JNE Reguler booked, tracking number WYB-/);
    assert.equal((await delivery(so.id)).carrierId, courier.id, 'the backorder goes the same way');
    assert.equal(Number(shippingLine(await read(so.id)).unitPrice), 60800, 'the price of the quotation stays');
  });

  await t.test('a booked courier cannot be booked twice or changed underneath', async () => {
    refused(await call('POST', `/inventory/operations/${sent.id}/shipment`, { carrierId: courier.id, service: 'jne/reg' }), /booked for this already/, 'twice', 409);
    refused(await call('PUT', `/inventory/operations/${sent.id}/info`, { version: sent.version, trackingReference: 'X' }), /Cancel the booking first/, 'tracking number');
    ok(await call('PUT', `/inventory/operations/${sent.id}/info`, { version: sent.version, carrierId: courier.id, trackingReference: sent.trackingReference, notes: 'Hati-hati' }), 'other fields');
  });

  await t.test('labels come from the provider, or are made here', async () => {
    const label = () => api('GET', `/inventory/operations/${sent.id}/shipment/label`, { token, raw: true });
    assert.match((await label()).data.toString(), /official label/);
    biteship.mode = 'no-label';
    const made = await label();
    biteship.mode = null;
    assert.deepEqual([made.status, made.type, made.data.subarray(0, 5).toString()], [200, 'application/pdf', '%PDF-']);
    assert.ok(made.data.length > 1500);
  });

  await t.test('news of the provider is read with our key, whatever the message says', async () => {
    const externalId = (await prisma.stockShipment.findFirstOrThrow({ where: { operationId: sent.id } })).externalId;
    const hook = (body, path = courier.webhookPath) => api('POST', path, { body });
    ok(await hook(undefined), 'the empty call when it is set up');
    assert.equal((await hook({ order_id: externalId }, '/shipping-updates/00000000-0000-4000-8000-000000000000')).status, 404);
    ok(await hook({ event: 'order.status', order_id: externalId, status: 'delivered' }), 'a lie');
    assert.equal((await get(sent.id)).shipment.status, 'CONFIRMED');
    biteship.news(externalId, 'picked', 'Paket sudah diambil kurir');
    ok(await hook({ event: 'order.status', order_id: externalId, status: 'picked' }), 'picked up');
    const now = (await get(sent.id)).shipment;
    assert.deepEqual([now.status, now.history.at(-1).note], ['PICKED', 'Paket sudah diambil kurir']);
    refused(await call('POST', `/inventory/operations/${sent.id}/shipment/cancel`, { code: 'others', reason: 'x' }), /cannot be cancelled any more/, 'too late');
    biteship.news(externalId, 'delivered', 'Diterima oleh Budi');
    assert.equal(ok(await call('POST', `/inventory/operations/${sent.id}/shipment/refresh`), 'refresh').shipment.status, 'DELIVERED');
    assert.match(await notes(sent.id), /JNE Reguler: Delivered. Diterima oleh Budi/);
  });

  await t.test('no answer: the second try finds the booking of the first', async () => {
    biteship.mode = 'lose-answer';
    const before = biteship.orders.size;
    let op = await delivery(sold);
    ok(await validate(op), 'the delivery is done either way');
    op = await get(op.id);
    assert.deepEqual([op.status, op.shipment.status, op.canBookCourier, op.trackingReference], ['DONE', 'BOOKING', true, null]);
    assert.match(op.shipment.problem, /does not answer/);
    assert.match(await notes(op.id), /The courier was not booked. Biteship does not answer/);
    refused(await call('POST', `/inventory/operations/${op.id}/shipment/cancel`, { code: 'others', reason: 'x' }), /not known whether/, 'cancel');
    // A key that is refused in between must not make it forget the first try: that would book two couriers
    biteship.mode = 'locked';
    refused(await call('POST', `/inventory/operations/${op.id}/shipment`, { carrierId: courier.id, service: 'jne/reg' }), /does not accept the API key/, 'key refused');
    biteship.mode = null;
    assert.equal((await get(op.id)).shipment.status, 'BOOKING');
    // Another service is asked for, but what was tried first comes back
    op = ok(await call('POST', `/inventory/operations/${op.id}/shipment`, { carrierId: courier.id, service: 'sicepat/reg' }), 'again');
    assert.deepEqual([op.shipment.status, op.shipment.serviceName, biteship.orders.size], ['CONFIRMED', 'JNE Reguler', before + 1]);

    op = ok(await call('POST', `/inventory/operations/${op.id}/shipment/cancel`, { code: 'change_courier', reason: 'Ganti kurir' }), 'cancel');
    assert.deepEqual([op.shipment.status, op.trackingReference, op.canBookCourier], ['CANCELLED', null, true]);
    const choices = ok(await call('GET', `/inventory/operations/${op.id}/shipment/options`), 'options');
    assert.deepEqual(new Set(choices.options.map((x) => x.carrierId)), new Set([courier.id]), 'couriers only');
    op = ok(await call('POST', `/inventory/operations/${op.id}/shipment`, { carrierId: courier.id, service: 'sicepat/reg' }), 'another courier');
    assert.deepEqual([op.courierServiceName, op.shipment.status], ['SiCepat Reguler', 'CONFIRMED']);
  });

  await t.test('the real cost: billed once the courier is booked, and again when it weighs the parcel', async () => {
    const real = await method('Sesuai biaya', { deliveryType: 'BITESHIP', courierCodes: ['jne'], apiKey: LIVE_KEY, invoicePolicy: 'REAL', margin: 10 });
    const so = await order(2);
    const option = (await options(so.id)).options.find((x) => x.carrierId === real.id);
    assert.deepEqual([option.isEstimate, option.isTest, Number(option.price)], [true, false, 33000]);
    let saved = ok(await choose(so.id, real.id, 'jne/reg'), 'choose');
    assert.equal(Number(shippingLine(saved).unitPrice), 0);
    assert.match(shippingLine(saved).description, /Perkiraan biaya Rp\s33.000, ditagih sesuai biaya kurir/);
    ok(await call('POST', `/sales/orders/${so.id}/confirm`, {}), 'confirm');
    const op = await delivery(so.id);
    ok(await validate(op), 'validate');
    assert.equal(Number(shippingLine(await read(so.id)).unitPrice), 33000);
    const { externalId } = await prisma.stockShipment.findFirstOrThrow({ where: { operationId: op.id } });
    biteship.news(externalId, 'picked', 'Berat 5 kg', { price: 50000 });
    ok(await call('POST', `/inventory/operations/${op.id}/shipment/refresh`), 'refresh');
    saved = await read(so.id);
    assert.equal(Number(shippingLine(saved).unitPrice), 55000);
    assert.equal(saved.lines.length, 2);
  });

  await t.test('another method on a confirmed order moves its open delivery along', async () => {
    const so = await order(2);
    ok(await call('POST', `/sales/orders/${so.id}/confirm`, {}), 'confirm');
    assert.equal((await delivery(so.id)).carrierId, null);
    ok(await choose(so.id, courier.id, 'jne/yes'), 'choose');
    const op = await delivery(so.id);
    assert.deepEqual([op.carrierId, op.courierServiceName], [courier.id, 'JNE Yakin Esok Sampai']);
  });

  await t.test('packages are the parcels, and the status is followed without anyone asking', async () => {
    const box = ok(await call('POST', '/inventory/package-types', { name: `Dus ${TAG}`, length: 400, width: 305, height: 250, baseWeight: 0.5, maxWeight: 0 }), 'box').find((x) => x.name === `Dus ${TAG}`);
    const so = await order(3);
    ok(await choose(so.id, courier.id, 'jne/reg'), 'choose');
    ok(await call('POST', `/sales/orders/${so.id}/confirm`, {}), 'confirm');
    let op = await delivery(so.id);
    op = ok(await call('POST', `/inventory/operations/${op.id}/pack`, { version: op.version, packageTypeId: box.id, lines: [{ lineId: op.lines[0].id, quantity: 2 }] }), 'pack');
    op = op.operation ?? op;
    ok(await validate(op), 'validate');
    const { items } = biteship.requests.findLast((r) => r.path === '/v1/orders').body;
    assert.deepEqual(items.map((i) => [i.weight, i.length, i.width, i.height, i.value]), [[3500, 40, 31, 25, 200000], [1500, undefined, undefined, undefined, 100000]]);
    const shipment = () => prisma.stockShipment.findFirstOrThrow({ where: { operationId: op.id } });
    const { externalId } = await shipment();
    biteship.news(externalId, 'dropping_off', 'Kurir menuju alamat');
    await until(async () => (await shipment()).status === 'DROPPING_OFF', 'the scheduler reads the news');
  });

  await t.test('a method with parcels on their way stays', async () => {
    refused(await call('DELETE', `/delivery-methods/${courier.id}`), /still on their way/, 'delete');
  });

  await t.test('a courier fetches a return at the customer', async () => {
    const source = await get(sent.id);
    const back = ok(await call('POST', `/inventory/operations/${sent.id}/return`, { lines: [{ lineId: source.lines[0].id, quantity: 1 }] }), 'return');
    const id = back.id ?? back.operation?.id;
    assert.equal((await get(id)).canBookCourier, true);
    const op = ok(await call('POST', `/inventory/operations/${id}/shipment`, { carrierId: courier.id, service: 'jne/reg' }), 'book');
    const body = biteship.requests.findLast((r) => r.path === '/v1/orders').body;
    assert.deepEqual([body.origin_postal_code, body.destination_postal_code], [40115, 17530]);
    refused(await call('POST', `/inventory/operations/${id}/cancel`, { version: op.version, reason: 'Batal' }), /Cancel the booking first/, 'the courier would come for nothing');
  });
});
