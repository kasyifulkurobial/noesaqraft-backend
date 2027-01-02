// PPN at the POS (tax-inclusive and exclusive prices), cash rounding, refunds and reports E2E suite.
//
//   DATABASE_URL=...nusa_erp_test PORT=4100 node dist/main.js
//   DATABASE_URL=...nusa_erp_test API_URL=http://127.0.0.1:4100/api/v1 node --test test/vat-pos.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import manifest from '@nusa-erp/core-manifest';

const { cashRoundingOf } = manifest;
const BASE_URL = process.env.API_URL || 'http://127.0.0.1:4100/api/v1';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL || '')) {
  throw new Error('vat-pos.e2e.mjs refuses to run: DATABASE_URL must point to an isolated *_test database.');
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
  const data = type.includes('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, type };
}
const ok = (r, msg) => assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
const byCode = (entry, code) => entry.lines.filter((l) => l.accountCode === code).reduce((a, l) => a + Number(l.debit) - Number(l.credit), 0);

test('Cash rounding helper (core-manifest)', () => {
  assert.equal(cashRoundingOf('49445.00', 100), '-45.00');
  assert.equal(cashRoundingOf('49450.00', 100), '50.00', 'ties round up');
  assert.equal(cashRoundingOf('13445.00', 500), '55.00');
  assert.equal(cashRoundingOf('12345.67', 0), '0.00', 'no step, no rounding');
  assert.equal(cashRoundingOf('1000.00', 1000), '0.00');
});

test('Nusa ERP — PPN at the POS and cash rounding E2E (Phase 17.2c)', async (t) => {
  const ctx = {};

  t.after(async () => {
    if (ctx.hq && ctx.originalProfile) await prisma.company.update({ where: { id: ctx.hq }, data: ctx.originalProfile });
    if (ctx.register) await prisma.posRegister.update({ where: { id: ctx.register }, data: { isActive: false } });
    await prisma.$disconnect();
  });

  const A = () => ({ token: ctx.admin });
  const code = (c) => ctx.codes.find((x) => x.code === c).id;
  const checkout = (lines, payments) => api('POST', '/pos/orders', { ...A(), body: { idempotencyKey: randomUUID(), sessionId: ctx.session, lines, payments } });
  const entryOf = (order) => order.journalEntries[0];
  const cart = () => [
    { productId: ctx.kopi, quantity: 2 },
    { productId: ctx.jasa, quantity: 1 },
    { productId: ctx.kemasan, quantity: 1 },
  ];

  await t.test('setup: PKP company, register with cash rounding, products with sale taxes', async () => {
    const admin = (await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data;
    ctx.admin = admin.token;
    ctx.tenantId = admin.session.tenant.id;
    ctx.hq = admin.session.activeCompany.id;
    const hq = await prisma.company.findUniqueOrThrow({ where: { id: ctx.hq } });
    ctx.originalProfile = { npwp: hq.npwp, nitku: hq.nitku, isPkp: hq.isPkp };
    await prisma.company.update({ where: { id: ctx.hq }, data: { npwp: '0012345678901000', isPkp: true } });
    for (const moduleId of ['products', 'inventory', 'invoicing', 'accounting', 'pos']) {
      await prisma.moduleInstallation.updateMany({ where: { tenantId: ctx.tenantId, moduleId }, data: { status: 'INSTALLED' } });
    }
    ctx.codes = (await api('GET', '/taxes', A())).data;

    const wh = await api('POST', '/inventory/warehouses', { ...A(), body: { name: `Toko PPN ${TAG}`, code: `V${TAG}` } });
    ok(wh, 'warehouse');
    const journals = (await api('GET', '/accounting/journals', A())).data;
    const cashJournal = journals.find((j) => j.code === 'CSH');
    const reg = await api('POST', '/pos/registers', {
      ...A(),
      body: { code: `V${TAG}`, name: `Kasir PPN ${TAG}`, warehouseId: wh.data.id, stockLocationId: wh.data.stockLocationId, cashJournalId: cashJournal.id, maxDiscountPercent: 10, cashRoundingStep: 100 },
    });
    ok(reg, 'register with cash rounding');
    assert.equal(reg.data.cashRoundingStep, 100);
    ctx.register = reg.data.id;
    assert.equal((await api('POST', '/pos/registers', { ...A(), body: { code: `W${TAG}`, name: 'x', warehouseId: wh.data.id, stockLocationId: wh.data.stockLocationId, cashJournalId: cashJournal.id, maxDiscountPercent: 0, cashRoundingStep: 300 } })).status, 400, 'unsupported step');

    const svc = (await prisma.uom.findFirst({ where: { tenantId: ctx.tenantId, symbol: 'service' } })).id;
    const product = (name, salePrice, saleTaxCodeId) =>
      prisma.product.create({ data: { tenantId: ctx.tenantId, companyId: ctx.hq, name: `${name} ${TAG}`, internalReference: `VP-${TAG}-${name.slice(0, 3).toUpperCase()}`, productType: 'SERVICE', baseUomId: svc, salePrice, purchasePrice: 0, saleTaxCodeId } });
    ctx.kopi = (await product('Kopi', 18000, code('PPN12-KT'))).id; // shelf price includes PPN
    ctx.jasa = (await product('Jasa', 10000, code('PPN12-K'))).id; // PPN added on top
    ctx.kemasan = (await product('Kemasan', 2345, null)).id; // untaxed

    const methods = (await api('GET', '/pos/payment-methods', A())).data;
    ctx.cash = methods.find((m) => m.type === 'CASH' && m.isActive).id;
    ctx.transfer = methods.find((m) => m.type === 'BANK_TRANSFER' && m.isActive).id;
    const open = await api('POST', '/pos/sessions', { ...A(), body: { registerId: ctx.register, openingCash: 100000 } });
    ok(open, 'open session');
    ctx.session = open.data.id;
  });

  await t.test('catalog shows the PPN the checkout will apply', async () => {
    const cat = await api('GET', `/pos/registers/${ctx.register}/catalog?search=${TAG}`, A());
    ok(cat, 'catalog');
    const kopi = cat.data.items.find((i) => i.id === ctx.kopi);
    assert.equal(kopi.tax.rule.priceIncluded, true);
    assert.equal(cat.data.items.find((i) => i.id === ctx.jasa).tax.rule.priceIncluded, false);
    assert.equal(cat.data.items.find((i) => i.id === ctx.kemasan).tax, null);
  });

  await t.test('all-cash sale: PPN split, cash rounding, balanced ledger', async () => {
    const r = await checkout(cart(), [{ paymentMethodId: ctx.cash, amount: 50000 }]);
    ok(r, 'checkout');
    const o = r.data;
    ctx.sale = o;
    const [kopi, jasa, kemasan] = o.lines;
    assert.deepEqual([kopi.totalAmount, kopi.untaxedAmount, kopi.taxAmount], ['36000.00', '32432.00', '3568.00'], 'tax inside the shelf price');
    assert.deepEqual([jasa.totalAmount, jasa.taxBase, jasa.taxAmount], ['10000.00', '9167.00', '1100.00'], 'tax on top');
    assert.equal(kemasan.taxAmount, '0.00');
    assert.equal(o.untaxedTotal, '44777.00');
    assert.equal(o.taxTotal, '4668.00');
    assert.equal(o.totalAmount, '49445.00');
    assert.equal(o.roundingAmount, '-45.00', 'rounded to Rp100');
    assert.equal(o.paidAmount, '49400.00');
    assert.equal(o.changeAmount, '600.00');
    const e = entryOf(o);
    assert.equal(byCode(e, '4100'), -44777, 'revenue without PPN');
    assert.equal(byCode(e, '2310'), -4668, 'PPN Keluaran');
    assert.equal(byCode(e, '4910'), 45, 'rounding down is a debit');
    const pdf = await api('GET', `/pos/orders/${o.id}/pdf`, A());
    assert.equal(pdf.status, 200);
  });

  await t.test('non-cash payment pays the exact amount (no rounding)', async () => {
    const r = await checkout(cart(), [{ paymentMethodId: ctx.transfer, amount: 49445, reference: `TRF-${TAG}`, verified: true }]);
    ok(r, 'transfer checkout');
    assert.equal(r.data.roundingAmount, '0.00');
    assert.equal(r.data.paidAmount, '49445.00');
    const short = await checkout(cart(), [{ paymentMethodId: ctx.transfer, amount: 49400, reference: `TRF2-${TAG}`, verified: true }]);
    assert.equal(short.status, 400, 'transfers cannot use the cash-rounded amount');
  });

  await t.test('refunds return PPN with the goods and round the cash payout', async () => {
    const [kopi, jasa, kemasan] = ctx.sale.lines;
    const body = (lines) => ({ idempotencyKey: randomUUID(), paymentMethodId: ctx.cash, sessionId: ctx.session, reason: 'Retur pelanggan', confirmed: true, lines });
    const r1 = await api('POST', `/pos/orders/${ctx.sale.id}/refunds`, { ...A(), body: body([{ orderLineId: kopi.id, quantity: 1, restock: false }]) });
    ok(r1, 'refund one coffee');
    const ref1 = r1.data.refunds[0];
    assert.deepEqual([ref1.amount, ref1.taxAmount, ref1.roundingAmount], ['18000.00', '1784.00', '0.00']);

    const r2 = await api('POST', `/pos/orders/${ctx.sale.id}/refunds`, { ...A(), body: body([{ orderLineId: jasa.id, quantity: 1, restock: false }, { orderLineId: kemasan.id, quantity: 1, restock: false }]) });
    ok(r2, 'refund service and packaging');
    const ref2 = r2.data.refunds[1];
    assert.equal(ref2.amount, '13445.00', '11.100 (10.000 + PPN) + 2.345');
    assert.equal(ref2.taxAmount, '1100.00');
    assert.equal(ref2.roundingAmount, '-45.00', 'payout Rp13.400');
    const e = ref2.journalEntries[0];
    assert.equal(byCode(e, '4100'), 12345, 'revenue reversed without PPN');
    assert.equal(byCode(e, '2310'), 1100, 'PPN reversed');
    assert.equal(byCode(e, '4910'), -45);

    // Last coffee: the remaining PPN exactly (1.784 + 1.784 = 3.568)
    const r3 = await api('POST', `/pos/orders/${ctx.sale.id}/refunds`, { ...A(), body: body([{ orderLineId: kopi.id, quantity: 1, restock: false }]) });
    ok(r3, 'refund last coffee');
    assert.equal(r3.data.refunds[2].taxAmount, '1784.00');
    assert.equal(r3.data.status, 'REFUNDED');

    // Expected cash: opening 100.000 + sale 49.400 − payouts 18.000 − 13.400 − 18.000
    const s = await api('GET', `/pos/sessions/${ctx.session}`, A());
    assert.equal(s.data.currentExpectedCash, '100000.00');
  });

  await t.test('reports exclude PPN from net sales and show it separately', async () => {
    const rep = await api('GET', `/pos/reports/summary?registerId=${ctx.register}`, A());
    ok(rep, 'report');
    assert.equal(rep.data.totals.netSales, '89554.00', 'two sales, 44.777 each without PPN');
    assert.equal(rep.data.totals.taxes, String((4668 * 2 - 1784 - 1100 - 1784).toFixed(2)), 'PPN net of refunds');
    assert.equal(rep.data.totals.refunds, '44777.00', 'refunds without PPN');
  });

  await t.test('tax distribution splits the PPN journal of sales, refunds, invoices and credit notes', async () => {
    const accounts = (await api('GET', '/invoicing/accounts', A())).data;
    const [x, y] = accounts.filter((a) => a.type === 'EXPENSE' && a.isActive);
    const receivable = accounts.find((a) => a.role === 'RECEIVABLE');
    const k = code('PPN12-K');
    const save = (body) => api('PATCH', `/taxes/${k}`, { ...A(), body });
    const split = (inv, ref) => ({ invoice: [{ percent: 60, accountId: null }, { percent: 40, accountId: inv }], refund: [{ percent: 60, accountId: null }, { percent: 40, accountId: ref }] });

    assert.equal((await save({ distribution: { invoice: [{ percent: 90 }], refund: [{ percent: 90 }] } })).status, 400, 'must add up to 100%');
    assert.equal((await save({ distribution: { invoice: [{ percent: 100 }], refund: [{ percent: 50 }, { percent: 50 }] } })).status, 400, 'both sides alike');
    assert.equal((await save({ distribution: split(receivable.id, y.id) })).status, 400, 'no receivable account');
    ok(await save({ distribution: split(x.id, y.id), supplyScope: 'SERVICE' }), 'a used tax still takes settings');
    try {
      const sale = await checkout([{ productId: ctx.jasa, quantity: 1 }], [{ paymentMethodId: ctx.cash, amount: 11100 }]);
      ok(sale, 'sale with split tax');
      const e = entryOf(sale.data);
      assert.deepEqual([byCode(e, '2310'), byCode(e, x.code)], [-660, -440]);
      const back = await api('POST', `/pos/orders/${sale.data.id}/refunds`, { ...A(), body: { idempotencyKey: randomUUID(), paymentMethodId: ctx.cash, sessionId: ctx.session, reason: 'Retur', confirmed: true, lines: [{ orderLineId: sale.data.lines[0].id, quantity: 1, restock: false }] } });
      ok(back, 'refund with split tax');
      const r = back.data.refunds[0].journalEntries[0];
      assert.deepEqual([byCode(r, '2310'), byCode(r, y.code)], [660, 440]);

      const partner = await api('POST', '/contacts', { ...A(), body: { name: `Split ${TAG}`, type: 'COMPANY', isCustomer: true } });
      ok(partner, 'partner');
      const inv = await api('POST', '/invoicing/invoices', { ...A(), body: { documentType: 'CUSTOMER_INVOICE', partnerId: partner.data.id, lines: [{ description: 'Jasa', quantity: 1, unitPrice: 1000000, taxCodeId: k }] } });
      ok(inv, 'invoice');
      const posted = await api('POST', `/invoicing/invoices/${inv.data.id}/post`, { ...A(), body: { version: inv.data.version } });
      ok(posted, 'post invoice');
      const ie = posted.data.journalEntries[0];
      assert.deepEqual([byCode(ie, '2310'), byCode(ie, x.code)], [-66000, -44000]);
      const cn = await api('POST', `/invoicing/invoices/${inv.data.id}/credit-note`, A());
      ok(cn, 'credit note');
      const cnPosted = await api('POST', `/invoicing/invoices/${cn.data.invoice.id}/post`, { ...A(), body: { version: (await api('GET', `/invoicing/invoices/${cn.data.invoice.id}`, A())).data.version } });
      ok(cnPosted, 'post credit note');
      const ce = cnPosted.data.journalEntries[0];
      assert.deepEqual([byCode(ce, '2310'), byCode(ce, y.code)], [66000, 44000]);
    } finally {
      ok(await save({ distribution: { invoice: [{ percent: 100 }], refund: [{ percent: 100 }] }, supplyScope: null }), 'reset');
    }
  });

  await t.test('a tax due on payment waits on the transition account and follows the payments', async () => {
    const accounts = (await api('GET', '/invoicing/accounts', A())).data;
    const x = accounts.find((a) => a.type === 'EXPENSE' && a.isActive);
    const k = code('PPN12-K');
    const save = (body) => api('PATCH', `/taxes/${k}`, { ...A(), body });
    assert.equal((await save({ exigibility: 'ON_PAYMENT' })).status, 400, 'needs a transition account');
    ok(await save({ exigibility: 'ON_PAYMENT', cashBasisAccountId: x.id, invoiceLabel: 'PPN kas' }), 'cash basis');
    try {
      const partner = await api('POST', '/contacts', { ...A(), body: { name: `Kas ${TAG}`, type: 'COMPANY', isCustomer: true } });
      const inv = await api('POST', '/invoicing/invoices', { ...A(), body: { documentType: 'CUSTOMER_INVOICE', partnerId: partner.data.id, lines: [{ description: 'Jasa', quantity: 1, unitPrice: 1000000, taxCodeId: k }] } });
      ok(inv, 'invoice');
      assert.equal(inv.data.lines[0].taxName, 'PPN kas', 'label on invoices');
      const posted = await api('POST', `/invoicing/invoices/${inv.data.id}/post`, { ...A(), body: { version: inv.data.version } });
      ok(posted, 'post');
      const entry = posted.data.journalEntries[0];
      assert.deepEqual([byCode(entry, '2310'), byCode(entry, x.code)], [0, -110000], 'PPN waits');

      const balance = async (accountCode) => {
        const rows = await prisma.journalEntryLine.findMany({ where: { entry: { invoiceId: inv.data.id }, account: { code: accountCode, companyId: ctx.hq } } });
        return Math.round(rows.reduce((a, l) => a + Number(l.debit) - Number(l.credit), 0) * 100) / 100 + 0; // float sum depends on row order, and can round to -0
      };
      const bank = (await api('GET', '/accounting/journals', A())).data.find((j) => j.code === 'BNK');
      const pay = (amount) => api('POST', '/invoicing/payments', { ...A(), body: { idempotencyKey: randomUUID(), journalId: bank.id, method: 'BANK_TRANSFER', allocations: [{ invoiceId: inv.data.id, amount }] } });
      const first = await pay(370000);
      ok(first, 'part payment');
      assert.deepEqual([await balance('2310'), await balance(x.code)], [-36666.67, -73333.33], 'a third of the PPN moved');
      const rest = await pay(740000);
      ok(rest, 'final payment');
      assert.deepEqual([await balance('2310'), await balance(x.code)], [-110000, 0], 'all of it moved, no rounding left');
      ok(await api('POST', `/invoicing/payments/${rest.data.id}/cancel`, { ...A(), body: { reason: 'Salah input', version: rest.data.version } }), 'cancel a payment');
      assert.deepEqual([await balance('2310'), await balance(x.code)], [-36666.67, -73333.33]);
      ok(await api('POST', `/invoicing/payments/${first.data.id}/cancel`, { ...A(), body: { reason: 'Salah input', version: first.data.version } }), 'cancel the other');
      assert.deepEqual([await balance('2310'), await balance(x.code)], [0, -110000]);
      // A credit note settles the unpaid invoice: both move their PPN and net to zero
      const cn = await api('POST', `/invoicing/invoices/${inv.data.id}/credit-note`, A());
      ok(cn, 'credit note');
      const draft = (await api('GET', `/invoicing/invoices/${cn.data.invoice.id}`, A())).data;
      ok(await api('POST', `/invoicing/invoices/${draft.id}/post`, { ...A(), body: { version: draft.version } }), 'post credit note');
      const both = async (accountCode) => {
        const rows = await prisma.journalEntryLine.findMany({ where: { entry: { invoiceId: { in: [inv.data.id, draft.id] } }, account: { code: accountCode, companyId: ctx.hq } } });
        return Math.round(rows.reduce((a, l) => a + Number(l.debit) - Number(l.credit), 0) * 100) / 100 + 0; // float sum depends on row order, and can round to -0
      };
      assert.deepEqual([await both('2310'), await both(x.code)], [0, 0], 'credit note cancels the PPN');
      const posted2 = (await api('GET', `/invoicing/invoices/${draft.id}`, A())).data;
      ok(await api('POST', `/invoicing/invoices/${draft.id}/cancel`, { ...A(), body: { reason: 'Batal', version: posted2.version } }), 'cancel the credit note');
      assert.deepEqual([await both('2310'), await both(x.code)], [0, -110000], 'the invoice waits again');
      const fresh = await api('GET', `/invoicing/invoices/${inv.data.id}`, A());
      ok(await api('POST', `/invoicing/invoices/${inv.data.id}/cancel`, { ...A(), body: { reason: 'Batal', version: fresh.data.version } }), 'cancel the invoice');
      assert.deepEqual([await balance('2310'), await balance(x.code), await balance('1100')], [0, 0, 0], 'nothing left over');
    } finally {
      ok(await save({ exigibility: 'ON_INVOICE', cashBasisAccountId: null, invoiceLabel: '' }), 'reset');
    }
  });

  await t.test('fiscal position swaps or removes the default tax, by hand or detected', async () => {
    const k = code('PPN12-K');
    const position = async (body) => {
      const r = await api('POST', '/taxes/fiscal-positions', { ...A(), body });
      ok(r, 'fiscal position');
      return r.data.id;
    };
    const contact = async (body) => {
      const r = await api('POST', '/contacts', { ...A(), body: { type: 'COMPANY', isCustomer: true, ...body } });
      ok(r, 'contact');
      return r.data.id;
    };
    const map = async (partnerId) => (await api('GET', `/taxes/fiscal-map/${partnerId}`, A())).data;
    const swap = await position({ name: `Bebas ${TAG}`, sequence: 1 });
    const none = await position({ name: `Tanpa pajak ${TAG}`, sequence: 2 });
    const auto = await position({ name: `Otomatis ${TAG}`, sequence: 3, autoApply: true, countryCode: 'ID' });
    try {
      const zero = await api('POST', '/taxes', { ...A(), body: { code: `Z-${TAG}`, name: 'PPN 0%', scope: 'SALE', rate: 0, dppNumerator: 1, dppDenominator: 1, priceIncluded: false, fiscalPositionIds: [swap], originalTaxIds: [k] } });
      ok(zero, 'replacement tax');
      assert.deepEqual([zero.data.fiscalPositionIds, zero.data.originalTaxIds], [[swap], [k]]);
      const partner = await contact({ name: `FP ${TAG}`, fiscalPositionId: swap });
      assert.equal((await map(partner)).taxes[k].id, zero.data.id);
      const sale = await api('POST', '/pos/orders', { ...A(), body: { idempotencyKey: randomUUID(), sessionId: ctx.session, customerId: partner, lines: [{ productId: ctx.jasa, quantity: 1 }], payments: [{ paymentMethodId: ctx.cash, amount: 10000 }] } });
      ok(sale, 'sale with swapped tax');
      assert.deepEqual([sale.data.taxTotal, sale.data.totalAmount, sale.data.lines[0].taxCodeId ?? zero.data.id], ['0.00', '10000.00', zero.data.id]);

      const stripped = await contact({ name: `FP none ${TAG}`, fiscalPositionId: none });
      assert.equal((await map(stripped)).taxes[k], null, 'a position without taxes removes unlinked taxes');

      assert.equal((await map(await contact({ name: `No address ${TAG}` }))).fiscalPositionId, null);
      const located = await contact({ name: `Alamat ${TAG}`, address: { label: 'Kantor', street: 'Jl. A', city: 'Jakarta' } });
      assert.equal((await map(located)).fiscalPositionId, auto, 'detected from the address country');
    } finally {
      for (const [id, name] of [[swap, `Bebas ${TAG}`], [none, `Tanpa pajak ${TAG}`], [auto, `Otomatis ${TAG}`]]) {
        ok(await api('PATCH', `/taxes/fiscal-positions/${id}`, { ...A(), body: { name, isActive: false } }), 'archive position');
      }
    }
  });

  await t.test('archived default tax stops the sale; non-PKP companies sell without PPN', async () => {
    ok(await api('PATCH', `/taxes/${code('PPN12-K')}`, { ...A(), body: { isActive: false } }), 'archive');
    const blocked = await checkout([{ productId: ctx.jasa, quantity: 1 }], [{ paymentMethodId: ctx.cash, amount: 20000 }]);
    assert.equal(blocked.status, 400);
    assert.match(JSON.stringify(blocked.data), /inactive/);
    ok(await api('PATCH', `/taxes/${code('PPN12-K')}`, { ...A(), body: { isActive: true } }), 'restore');

    await prisma.company.update({ where: { id: ctx.hq }, data: { isPkp: false } });
    const r = await checkout([{ productId: ctx.kopi, quantity: 2 }], [{ paymentMethodId: ctx.cash, amount: 40000 }]);
    ok(r, 'non-PKP sale');
    assert.equal(r.data.taxTotal, '0.00');
    assert.equal(r.data.totalAmount, '36000.00');
    assert.equal(byCode(entryOf(r.data), '4100'), -36000, 'all revenue');
  });

  await t.test('Z3: cash refund rounding is cumulative and only for orders paid entirely in cash', async () => {
    const svc = (await prisma.uom.findFirst({ where: { tenantId: ctx.tenantId, symbol: 'service' } })).id;
    const papan = await prisma.product.create({ data: { tenantId: ctx.tenantId, companyId: ctx.hq, name: `Papan ${TAG}`, internalReference: `VP-${TAG}-PPN`, productType: 'SERVICE', baseUomId: svc, salePrice: 2350, purchasePrice: 0 } });
    const refund = (orderId, lineId, quantity, method = ctx.cash) =>
      api('POST', `/pos/orders/${orderId}/refunds`, { ...A(), body: { idempotencyKey: randomUUID(), paymentMethodId: method, sessionId: ctx.session, reason: 'Retur bertahap', confirmed: true, lines: [{ orderLineId: lineId, quantity, restock: false }] } });
    try {
      // 10 x 2.350 paid in cash. Each unit alone rounds UP to 2.400 (step 100 = +50): ten refunds used to pay out 24.000 for 23.500 of goods
      const sale = await checkout([{ productId: papan.id, quantity: 10 }], [{ paymentMethodId: ctx.cash, amount: 23500 }]);
      ok(sale, 'cash sale');
      const lineId = sale.data.lines[0].id;
      let goods = 0;
      let payout = 0;
      for (let i = 0; i < 10; i++) {
        const r = await refund(sale.data.id, lineId, 1);
        ok(r, `refund ${i + 1}`);
        const last = r.data.refunds[r.data.refunds.length - 1];
        goods += Number(last.amount);
        payout += Number(last.amount) + Number(last.roundingAmount);
      }
      assert.equal(goods, 23500);
      assert.equal(payout, 23500, 'the payouts add up to what was paid, not more');

      // paid by transfer: a cash refund is not rounded (the sale was not)
      const transferSale = await checkout([{ productId: papan.id, quantity: 1 }], [{ paymentMethodId: ctx.transfer, amount: 2350, reference: `TRF-Z3-${TAG}`, verified: true }]);
      ok(transferSale, 'transfer sale');
      const rt = await refund(transferSale.data.id, transferSale.data.lines[0].id, 1);
      ok(rt, 'cash refund of a transfer sale');
      const lastT = rt.data.refunds[rt.data.refunds.length - 1];
      assert.equal(lastT.amount, '2350.00');
      assert.equal(lastT.roundingAmount, '0.00', 'no cash rounding on an order that was not paid in cash');
    } finally {
      await prisma.product.update({ where: { id: papan.id }, data: { isActive: false } }).catch(() => {});
    }
  });
});
