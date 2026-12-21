// Contacts & Sales audit, remaining backend gaps (docs/audit-contacts-sales.md §10.3):
//   U40  Duplicate re-evaluates rewards; e-Faktur export spreads a reward over the goods lines of its tax code; subscriptions refuse rewards
//   U42+ loyalty program types guard (POS-only types), one calendar-day rule for program dates (Sales and POS admins), status counts (U21),
//   U20  PDF salesperson, C12 English default plans and close reasons.
// Run: DATABASE_URL=...nusa_erp_test API_URL=http://localhost:4117/api/v1 node --test test/sales-backend-gaps.e2e.mjs
// Everything it creates is prefixed "BE-" and removed (or deactivated) at the end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { PrismaClient } from '@prisma/client';

if (!(process.env.DATABASE_URL ?? '').includes('nusa_erp_test')) throw new Error('Refusing to run: DATABASE_URL must point at nusa_erp_test');
const BASE = process.env.API_URL || 'http://localhost:4100/api/v1';
const prisma = new PrismaClient();
const TAG = `${Date.now().toString(36).slice(-5).toUpperCase()}${Math.floor(Math.random() * 90 + 10)}`;
const jakartaDay = (offset = 0) => new Date(Date.now() + 7 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const cents = (v) => Math.round(Number(v) * 100);

test('Sales backend gaps', async (t) => {
  const ctx = { orders: [], products: [], programs: [], customers: [], users: [], invoices: [] };
  let token;
  const api = async (method, path, body, tok = token) => {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : type.includes('pdf') ? Buffer.from(await res.arrayBuffer()) : await res.text();
    return { status: res.status, data };
  };
  const ok = (r, msg) => assert.ok(r.status >= 200 && r.status < 300, `${msg}: HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 400)}`);
  const refuses = (r, status, pattern, msg) => {
    assert.equal(r.status, status, `${msg}: expected ${status}, got ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
    if (pattern) assert.match(JSON.stringify(r.data), pattern, msg);
  };

  let seq = 0;
  const program = async (data = {}) => {
    seq += 1;
    const p = await prisma.loyaltyProgram.create({
      data: { tenantId: ctx.tenantId, companyId: ctx.companyId, name: `BE-${TAG} program ${seq}`, programType: 'COUPON', rewardType: 'PERCENT', rewardValue: 10, minPurchase: 0, promoCode: `BE${TAG}P${seq}`, ...data },
    });
    ctx.programs.push(p.id);
    return p;
  };
  const svc = async (price = 1000000) => {
    const p = await prisma.product.create({
      data: { tenantId: ctx.tenantId, companyId: ctx.companyId, name: `BE svc ${TAG} ${ctx.products.length}`, internalReference: `BE-${TAG}-${ctx.products.length}`, productType: 'SERVICE', baseUomId: ctx.svcUom, salePrice: price, purchasePrice: price * 0.6 },
    });
    ctx.products.push(p.id);
    return p.id;
  };
  const L = (productId, unitPrice, quantity = 1, extra = {}) => ({ productId, quantity, uomId: ctx.svcUom, unitPrice, ...extra });
  const order = async (lines, extra = {}) => {
    const r = await api('POST', '/sales/orders', { customerId: ctx.customer, lines, ...extra });
    ok(r, 'create order');
    ctx.orders.push(r.data.id);
    return r.data;
  };
  const apply = (id, code) => api('POST', `/sales/orders/${id}/promo-code`, { code });
  const rewardLines = (o) => o.lines.filter((l) => l.lineType === 'REWARD');
  const get = async (id) => (await api('GET', `/sales/orders/${id}`)).data;
  const confirm = (id) => api('POST', `/sales/orders/${id}/confirm`, {});
  const duplicate = async (id) => {
    const r = await api('POST', `/sales/orders/${id}/duplicate`);
    ok(r, 'duplicate');
    ctx.orders.push(r.data.id);
    return r.data;
  };

  t.after(async () => {
    try {
      const orders = await prisma.salesOrder.findMany({ where: { OR: [{ id: { in: ctx.orders } }, { customerId: { in: ctx.customers } }] }, select: { id: true } });
      const ids = orders.map((o) => o.id);
      const invoices = await prisma.invoice.findMany({ where: { salesOrderId: { in: ids } }, select: { id: true } });
      const invIds = invoices.map((i) => i.id);
      const entries = await prisma.journalEntry.findMany({ where: { invoiceId: { in: invIds } }, select: { id: true } });
      const entryIds = entries.map((e) => e.id);
      await prisma.journalEntryLine.deleteMany({ where: { entryId: { in: entryIds } } });
      await prisma.journalEntry.deleteMany({ where: { id: { in: entryIds } } });
      await prisma.documentAllocation.deleteMany({ where: { OR: [{ invoiceId: { in: invIds } }, { creditNoteId: { in: invIds } }] } });
      await prisma.invoiceLine.deleteMany({ where: { invoiceId: { in: invIds } } });
      await prisma.invoice.deleteMany({ where: { id: { in: invIds } } });
      await prisma.chatterMessage.deleteMany({ where: { documentId: { in: ids } } });
      await prisma.auditLog.deleteMany({ where: { entityId: { in: [...ids, ...ctx.programs] } } });
      await prisma.salesOrderTag.deleteMany({ where: { salesOrderId: { in: ids } } });
      await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: ids } } });
      await prisma.salesOrder.deleteMany({ where: { id: { in: ids } } });
      await prisma.loyaltyProgram.deleteMany({ where: { OR: [{ id: { in: ctx.programs } }, { name: { startsWith: `BE-${TAG}` } }] } });
      await prisma.product.deleteMany({ where: { id: { in: ctx.products } } });
      await prisma.contact.deleteMany({ where: { id: { in: ctx.customers } } });
      if (ctx.scratchCompany) await prisma.company.delete({ where: { id: ctx.scratchCompany } });
      await prisma.membership.deleteMany({ where: { userId: { in: ctx.users } } });
      await prisma.user.deleteMany({ where: { id: { in: ctx.users } } });
      if (ctx.hadNoCodes) await prisma.taxCode.deleteMany({ where: { companyId: ctx.companyId, invoiceLines: { none: {} }, salesOrderLines: { none: {} }, purchaseOrderLines: { none: {} } } });
      if (ctx.originalProfile) await prisma.company.update({ where: { id: ctx.companyId }, data: ctx.originalProfile });
    } catch (e) {
      console.warn('Cleanup warning:', e?.message);
      await prisma.loyaltyProgram.updateMany({ where: { id: { in: ctx.programs } }, data: { isActive: false } });
    }
    await prisma.$disconnect();
  });

  await t.test('setup', async () => {
    const login = await (await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@nusa.erp', password: 'Admin123!' }) })).json();
    token = login.token;
    ctx.tenantId = login.session.tenant.id;
    ctx.companyId = login.session.activeCompany.id;
    ctx.adminId = login.session.user.id;
    const company = await prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId } });
    ctx.originalProfile = { npwp: company.npwp, nitku: company.nitku, isPkp: company.isPkp };
    ctx.hadNoCodes = (await prisma.taxCode.count({ where: { companyId: ctx.companyId } })) === 0;
    const uoms = await prisma.uom.findMany({ where: { tenantId: ctx.tenantId } });
    ctx.svcUom = uoms.find((u) => u.symbol === 'service').id;
    const mk = async (name, extra = {}) => {
      const c = await prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, type: 'COMPANY', name: `${name} BE ${TAG}`, isCustomer: true, email: `be-${TAG}@example.com`, ...extra } });
      ctx.customers.push(c.id);
      return c.id;
    };
    ctx.customer = await mk('Mitra');
    ctx.product = await svc(1000000);
    ctx.mk = mk;
  });

  await t.test('program types: Sales cannot create loyalty cards, eWallets or point rewards (like PATCH)', async () => {
    const body = (over) => ({ name: `BE-${TAG} type`, programType: 'COUPON', rewardType: 'PERCENT', rewardValue: 5, minPurchase: 0, promoCode: `BET${TAG}`, isActive: false, ...over });
    refuses(await api('POST', '/sales/loyalty-programs', body({ programType: 'LOYALTY_CARD', promoCode: undefined })), 400, /Point of Sale/, 'loyalty card');
    refuses(await api('POST', '/sales/loyalty-programs', body({ programType: 'EWALLET', promoCode: undefined })), 400, /Point of Sale/, 'eWallet');
    refuses(await api('POST', '/sales/loyalty-programs', body({ rewardType: 'POINTS' })), 400, /Point of Sale/, 'points reward');
    assert.equal(await prisma.loyaltyProgram.count({ where: { name: `BE-${TAG} type` } }), 0, 'nothing was created');
    const good = await api('POST', '/sales/loyalty-programs', body({ rewardType: 'FIXED', rewardValue: 1000 }));
    ok(good, 'a voucher is still created');
    ctx.programs.push(good.data.id);
    const promo = await api('POST', '/sales/loyalty-programs', body({ programType: 'PROMOTION', promoCode: undefined, name: `BE-${TAG} promo` }));
    ok(promo, 'a code-less promotion (inactive) is still created');
    ctx.programs.push(promo.data.id);
    const list = await api('GET', `/sales/loyalty-programs?search=BE-${TAG}`);
    ok(list, 'list');
    assert.equal(list.data.length, 2);
  });

  await t.test('program dates: one calendar-day rule for the Sales and the POS admin, boundary instants in company (Jakarta) time', async () => {
    // Sales sends the day; the POS form sends instants (a local midnight, the end of the day): both name the same calendar day
    const sales = await api('POST', '/sales/loyalty-programs', { name: `BE-${TAG} dates sales`, programType: 'COUPON', rewardType: 'PERCENT', rewardValue: 10, minPurchase: 0, promoCode: `BED${TAG}S`, isActive: false, startDate: '2026-12-22', endDate: '2026-12-23' });
    ok(sales, 'create in Sales');
    ctx.programs.push(sales.data.id);
    const pos = await api('POST', '/pos/loyalty/manage', {
      name: `BE-${TAG} dates pos`, programType: 'COUPON', rewardType: 'PERCENT', rewardValue: 10, minPurchase: 0, promoCode: `BED${TAG}P`, isActive: false,
      startDate: '2026-12-21T17:00:00.000Z', // 22 Dec 00:00 Jakarta
      endDate: '2026-12-23T16:59:59.000Z', // 23 Dec 23:59:59 Jakarta
    });
    ok(pos, 'create in the POS');
    ctx.programs.push(pos.data.id);
    for (const [who, id] of [['sales program', sales.data.id], ['pos program', pos.data.id]]) {
      const inSales = (await api('GET', `/sales/loyalty-programs/${id}`)).data;
      assert.equal(inSales.startDate.slice(0, 10), '2026-12-22', `${who}: start day in Sales`);
      assert.equal(inSales.endDate.slice(0, 10), '2026-12-23', `${who}: end day in Sales`);
      const inPos = (await api('GET', `/pos/loyalty/manage/${id}`)).data;
      assert.equal(inPos.startDate.slice(0, 10), '2026-12-22', `${who}: start day in the POS`);
      assert.equal(inPos.endDate.slice(0, 10), '2026-12-23', `${who}: end day in the POS`);
    }
    const listed = (await api('GET', `/sales/loyalty-programs?search=BE-${TAG} dates`)).data;
    assert.ok(listed.every((p) => p.startDate.slice(0, 10) === '2026-12-22' && p.endDate.slice(0, 10) === '2026-12-23'), 'the Sales list reads the same days');

    // A row written by the old POS form (local midnight / closing time) reads as the same days
    const legacy = await program({ startDate: new Date('2026-12-21T17:00:00.000Z'), endDate: new Date('2026-12-23T16:59:59.000Z'), isActive: false });
    const readLegacy = (await api('GET', `/sales/loyalty-programs/${legacy.id}`)).data;
    assert.equal(readLegacy.startDate.slice(0, 10), '2026-12-22');
    assert.equal(readLegacy.endDate.slice(0, 10), '2026-12-23');

    // The program applies on those days in company time, at the boundary instants
    const live = await program({ startDate: new Date('2026-12-22T00:00:00.000Z'), endDate: new Date('2026-12-23T00:00:00.000Z') });
    const at = async (quotationDate) => {
      const o = await order([L(ctx.product, 1000000)], { quotationDate });
      return apply(o.id, live.promoCode);
    };
    refuses(await at('2026-12-21T16:59:00.000Z'), 400, /starts on 2026-12-22/, '23:59 Jakarta on the 21st: not started');
    ok(await at('2026-12-21T17:00:00.000Z'), '00:00 Jakarta on the 22nd: started');
    ok(await at('2026-12-23T16:59:00.000Z'), '23:59 Jakarta on the 23rd: still valid');
    refuses(await at('2026-12-23T17:00:00.000Z'), 400, /expired on 2026-12-23/, '00:00 Jakarta on the 24th: expired');

    // The POS register offers a program from the first instant of its first day in Jakarta, until the last of its last day
    await prisma.loyaltyProgram.update({ where: { id: live.id }, data: { startDate: new Date(`${jakartaDay()}T00:00:00.000Z`), endDate: new Date(`${jakartaDay()}T00:00:00.000Z`), isActive: true } });
    const offered = (await api('GET', '/pos/loyalty/programs')).data;
    const mine = offered.find((p) => p.id === live.id);
    assert.ok(mine, 'a program that runs today is offered by the POS');
    assert.equal(mine.startDate.slice(0, 10), jakartaDay());
    const valid = await api('POST', '/pos/loyalty/validate-coupon', { promoCode: live.promoCode, subtotal: 100000 });
    assert.equal(valid.data.valid, true, JSON.stringify(valid.data));
    await prisma.loyaltyProgram.update({ where: { id: live.id }, data: { startDate: new Date(`${jakartaDay(-3)}T00:00:00.000Z`), endDate: new Date(`${jakartaDay(-1)}T00:00:00.000Z`) } });
    assert.ok(!(await api('GET', '/pos/loyalty/programs')).data.some((p) => p.id === live.id), 'an expired program is not offered');
    const expired = await api('POST', '/pos/loyalty/validate-coupon', { promoCode: live.promoCode, subtotal: 100000 });
    assert.equal(expired.data.valid, false);
    assert.match(expired.data.message, /expired on/);
    await prisma.loyaltyProgram.update({ where: { id: live.id }, data: { isActive: false } });
  });

  await t.test('U40: Duplicate takes the rewards over by re-evaluating the programs, and reports the ones it skipped', async () => {
    const voucher = await program({ rewardValue: 10 });
    const promo = await program({ rewardType: 'FIXED', rewardValue: 50000 });
    const o = await order([L(ctx.product, 1000000)]);
    ok(await apply(o.id, voucher.promoCode), 'apply the voucher');
    ok(await apply(o.id, promo.promoCode), 'apply the second voucher');
    const source = await get(o.id);
    assert.equal(rewardLines(source).length, 2);

    const copy = await duplicate(o.id);
    assert.deepEqual(copy.skippedRewards, []);
    assert.equal(copy.id === o.id, false);
    assert.deepEqual(rewardLines(copy).map((l) => l.loyaltyProgramId).sort(), [promo.id, voucher.id].sort());
    assert.equal(copy.totalAmount, source.totalAmount, 'the same discounts on the same lines');
    assert.equal(copy.status, 'DRAFT');

    // The copy is evaluated for itself: a program that stopped qualifying is skipped by name, not copied as an amount
    await prisma.loyaltyProgram.update({ where: { id: voucher.id }, data: { endDate: new Date(`${jakartaDay(-1)}T00:00:00.000Z`) } });
    const later = await duplicate(o.id);
    assert.deepEqual(later.skippedRewards, [voucher.name]);
    assert.deepEqual(rewardLines(later).map((l) => l.loyaltyProgramId), [promo.id]);
    assert.equal(later.totalAmount, '950000.00', 'only the promotion discounts the copy');

    await prisma.loyaltyProgram.update({ where: { id: promo.id }, data: { isActive: false, minPurchase: 0 } });
    await prisma.loyaltyProgram.update({ where: { id: voucher.id }, data: { endDate: null, minPurchase: 2000000 } });
    const none = await duplicate(o.id);
    assert.deepEqual(none.skippedRewards.sort(), [voucher.name, promo.name].sort(), 'minimum purchase and inactive programs are skipped');
    assert.equal(rewardLines(none).length, 0);
    assert.equal(none.totalAmount, '1000000.00');

    // Usage limits count confirmed orders: the confirmed original used up the only use
    await prisma.loyaltyProgram.update({ where: { id: voucher.id }, data: { minPurchase: 0, usageLimit: 1 } });
    const limited = await order([L(ctx.product, 1000000)]);
    ok(await apply(limited.id, voucher.promoCode), 'apply the limited voucher');
    ok(await confirm(limited.id), 'confirm: takes the only use');
    const used = await duplicate(limited.id);
    assert.deepEqual(used.skippedRewards, [voucher.name]);
    assert.equal(rewardLines(used).length, 0);

    // A document without rewards has nothing to report
    const plain = await order([L(ctx.product, 1000000)]);
    assert.deepEqual((await duplicate(plain.id)).skippedRewards, []);
  });

  await t.test('U40: a subscription order still takes no reward (decision: not small, see audit §10.3)', async () => {
    const p = await program({ rewardValue: 5 });
    const sub = await order([L(ctx.product, 1000000)], { isSubscription: true });
    refuses(await apply(sub.id, p.promoCode), 400, /subscription/, 'a subscription order');
  });

  await t.test('U40: e-Faktur export carries the reward as TotalDiscount on the goods lines of its tax code, adding up to the ledger', async () => {
    await prisma.company.update({ where: { id: ctx.companyId }, data: { npwp: '0012345678901000', isPkp: true } });
    const codes = (await api('GET', '/taxes')).data;
    const ppn = codes.find((c) => c.code === 'PPN12-K').id;
    const buyer = await ctx.mk('Pembeli', { taxIdType: 'NPWP', taxIdNumber: '0098765432109000', nitku: '0098765432109000000123', isPkp: true });
    const goods = [await svc(1000000), await svc(500000), await svc(200000)];

    const sell = async (lines, programData) => {
      const p = await program(programData);
      const o = await order(lines, { customerId: buyer });
      ok(await apply(o.id, p.promoCode), 'apply');
      ok(await confirm(o.id), 'confirm');
      const inv = await api('POST', `/invoicing/integrations/sales-orders/${o.id}/invoice`, { requestKey: randomUUID(), kind: 'REGULAR' });
      ok(inv, 'invoice from the order');
      ctx.invoices.push(inv.data.invoice.id);
      const draft = (await api('GET', `/invoicing/invoices/${inv.data.invoice.id}`)).data;
      ok(await api('POST', `/invoicing/invoices/${draft.id}/post`, { version: draft.version }), 'post');
      return (await api('GET', `/invoicing/invoices/${draft.id}`)).data;
    };
    const today = jakartaDay();
    const exportXml = async (id) => {
      const list = (await api('GET', `/invoicing/efaktur?from=${today}&to=${today}`)).data;
      const row = list.rows.find((r) => r.invoiceId === id);
      assert.ok(row, 'the invoice is listed');
      assert.ok(!row.issues.some((i) => i.level === 'error'), `no blocking issue: ${JSON.stringify(row.issues)}`);
      assert.notEqual(row.state, 'BLOCKED');
      const r = await api('POST', '/invoicing/efaktur/export', { invoiceIds: [id] });
      ok(r, 'export');
      return [...r.data.xml.matchAll(/<GoodService>([\s\S]*?)<\/GoodService>/g)].map(([, g]) => Object.fromEntries(['Name', 'Price', 'Qty', 'TotalDiscount', 'TaxBase', 'OtherTaxBase', 'VAT'].map((k) => [k, (g.match(new RegExp(`<${k}>([^<]*)</${k}>`)) ?? [])[1]])));
    };

    // 10% of 1,700,000 (two taxed lines 2:1, one line without PPN): the taxed lines take 100,000 and 50,000 as discount
    const a = await sell([L(goods[0], 1000000, 1, { taxCodeId: ppn }), L(goods[1], 500000, 1, { taxCodeId: ppn }), L(goods[2], 200000)], { rewardValue: 10 });
    assert.ok(a.lines.some((l) => Number(l.unitPrice) < 0 && l.taxCodeId === ppn), 'the invoice carries the reward as a taxed negative line');
    const linesA = await exportXml(a.id);
    assert.equal(linesA.length, 2, 'the discount line is not a goods line of its own');
    assert.deepEqual(linesA.map((l) => cents(l.TotalDiscount)), [10000000, 5000000]);
    for (const l of linesA) assert.equal(cents(l.Price) * Number(l.Qty) - cents(l.TotalDiscount), cents(l.TaxBase), 'Price x Qty - TotalDiscount = TaxBase');
    assert.equal(linesA.reduce((s, l) => s + cents(l.VAT), 0), cents(a.taxTotal), 'the VAT of the file is the VAT of the ledger');
    assert.equal(linesA.reduce((s, l) => s + cents(l.TaxBase), 0), 135000000, 'taxed untaxed amount: 1,500,000 - 150,000');

    // Rounding: three equal lines and a discount that does not divide by three; the last line takes the rest
    const b = await sell([L(goods[0], 1000, 1, { taxCodeId: ppn }), L(goods[1], 1000, 1, { taxCodeId: ppn }), L(goods[2], 1000, 1, { taxCodeId: ppn })], { rewardType: 'FIXED', rewardValue: 100 });
    const linesB = await exportXml(b.id);
    assert.deepEqual(linesB.map((l) => cents(l.TotalDiscount)), [3333, 3333, 3334]);
    assert.equal(linesB.reduce((s, l) => s + cents(l.TotalDiscount), 0), 10000, 'the pieces add up to the discount');
    assert.equal(linesB.reduce((s, l) => s + cents(l.VAT), 0), cents(b.taxTotal));
    for (const l of linesB) assert.equal(cents(l.Price) * Number(l.Qty) - cents(l.TotalDiscount), cents(l.TaxBase));
  });

  await t.test('U21: status counts cover the whole filtered set, not the loaded page', async () => {
    const customer = await ctx.mk('Counts');
    const o = (extra) => order([L(ctx.product, 100000)], { customerId: customer, ...extra });
    const drafts = [await o(), await o(), await o()];
    const sent = await o();
    ok(await api('POST', `/sales/orders/${sent.id}/mark-sent`), 'mark sent');
    const confirmed = [await o(), await o()];
    for (const c of confirmed) ok(await confirm(c.id), 'confirm');
    const cancelled = await o();
    ok(await confirm(cancelled.id), 'confirm to cancel');
    ok(await api('POST', `/sales/orders/${cancelled.id}/cancel`, { reason: 'test' }), 'cancel');
    assert.equal(drafts.length, 3);

    const q = await api('GET', `/sales/quotations/status-counts?customerId=${customer}`);
    ok(q, 'quotation counts');
    assert.deepEqual(q.data, { total: 4, counts: { DRAFT: 3, SENT: 1, CONFIRMED: 0, CANCELLED: 0 } });
    const ord = await api('GET', `/sales/orders/status-counts?customerId=${customer}`);
    assert.deepEqual(ord.data, { total: 3, counts: { DRAFT: 0, SENT: 0, CONFIRMED: 2, CANCELLED: 1 } });

    const page = await api('GET', `/sales/quotations?customerId=${customer}&limit=1`);
    assert.equal(page.data.data.length, 1);
    assert.equal(page.data.meta.total, q.data.total, 'the counts describe the same set as the list');
    // The status filter itself is left out, the other filters apply
    assert.deepEqual((await api('GET', `/sales/quotations/status-counts?customerId=${customer}&status=SENT`)).data, q.data);
    assert.deepEqual((await api('GET', `/sales/orders/status-counts?customerId=${customer}&search=${encodeURIComponent('nothing like this')}`)).data, { total: 0, counts: { DRAFT: 0, SENT: 0, CONFIRMED: 0, CANCELLED: 0 } });
    const upcoming = (await api('GET', `/sales/orders/status-counts?customerId=${customer}&startDate=${jakartaDay(1)}`)).data;
    assert.equal(upcoming.total, 0, 'the date filter applies');
    refuses(await api('GET', '/sales/orders/status-counts?customerId=not-a-uuid'), 400, null, 'filters are validated');
    const all = (await api('GET', '/sales/orders/status-counts')).data;
    assert.equal(all.total, all.counts.CONFIRMED + all.counts.CANCELLED);
    assert.ok(all.total >= 3);
    const staff = (await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'staff@nusa.erp', password: 'Staff123!' }) })).status;
    assert.equal(staff, 200);
  });

  await t.test('U20: the PDF shows the order salesperson, and the creator only when there is none', async () => {
    const person = await prisma.user.create({ data: { tenantId: ctx.tenantId, email: `be.${TAG}@contoh.test`, fullName: `Wiratama BE${TAG}`, passwordHash: 'x', isActive: true } });
    ctx.users.push(person.id);
    await prisma.membership.create({ data: { tenantId: ctx.tenantId, userId: person.id, companyId: ctx.companyId, isActive: true, isDefault: false } });
    const pdfText = (buf) => {
      const out = [];
      let from = 0;
      for (;;) {
        const start = buf.indexOf('stream\n', from);
        if (start < 0) break;
        const end = buf.indexOf('endstream', start);
        try {
          out.push(inflateSync(buf.subarray(start + 7, end)).toString('latin1'));
        } catch { /* not a Flate stream */ }
        from = end + 9;
      }
      return out.join('\n');
    };
    // The strings of the show-text operators, kerning numbers left out: one text per line
    const plainText = (buf) => [...pdfText(buf).matchAll(/\[([^\]]*)\]\s*TJ/g)].map(([, inner]) => [...inner.matchAll(/<([0-9a-fA-F]*)>/g)].map(([, h]) => Buffer.from(h, 'hex').toString('latin1')).join('')).join('\n');
    const withPerson = await order([L(ctx.product, 1000000)], { salespersonId: person.id });
    const a = await api('GET', `/sales/orders/${withPerson.id}/pdf?type=quotation`);
    assert.equal(a.status, 200);
    const textA = plainText(a.data);
    assert.match(textA, /Petugas/);
    assert.match(textA, new RegExp(`Wiratama BE${TAG}`), 'the salesperson of the order');
    const without = await order([L(ctx.product, 1000000)], { salespersonId: null });
    const b = await api('GET', `/sales/orders/${without.id}/pdf?type=quotation`);
    const textB = plainText(b.data);
    assert.doesNotMatch(textB, new RegExp(`Wiratama BE${TAG}`));
    const creator = (await prisma.user.findUniqueOrThrow({ where: { id: ctx.adminId } })).fullName;
    assert.match(textB, new RegExp(creator.split(' ')[0]), 'falls back to the creator');
  });

  await t.test('C12: Indonesian default plans and close reasons are renamed only while untouched', async () => {
    const path = ['../.dist-be', '../dist'].find((d) => existsSync(new URL(`${d}/common/subscription-defaults.js`, import.meta.url)));
    if (!path) return t.skip('built API not found');
    const { renameLegacySubscriptionDefaults } = await import(`${path}/common/subscription-defaults.js`);
    // A company of its own, so the names that exist in the company under test cannot hide the rename
    const scratch = await prisma.company.create({ data: { tenantId: ctx.tenantId, code: `BE${TAG}`, name: `BE scratch ${TAG}` } });
    ctx.scratchCompany = scratch.id;
    const base = { tenantId: ctx.tenantId, companyId: scratch.id };
    const plan = (name, extra = {}) => prisma.subscriptionPlan.create({ data: { ...base, name, billingPeriodValue: 1, billingPeriodUnit: 'MONTH', autoCloseLimit: 15, sequence: 10, ...extra } });
    const reason = (name, sequence) => prisma.subscriptionCloseReason.create({ data: { ...base, name, sequence } });

    const legacyPlan = await plan('Bulanan (1 Bulan)');
    const editedPlan = await plan('Triwulanan (3 Bulan)', { billingPeriodValue: 4 });
    const legacyReason = await reason('Fitur kurang lengkap', 20);
    const editedReason = await reason('Pindah ke kompetitor', 99);
    await reason('No longer needed', 70);
    const clash = await reason('Tidak lagi dibutuhkan', 50);

    assert.ok((await renameLegacySubscriptionDefaults(prisma)) >= 2);
    const name = async (m, id) => (await prisma[m].findUniqueOrThrow({ where: { id } })).name;
    assert.equal(await name('subscriptionPlan', legacyPlan.id), 'Monthly (1 Month)');
    assert.equal(await name('subscriptionPlan', editedPlan.id), 'Triwulanan (3 Bulan)', 'an edited plan keeps its name');
    assert.equal(await name('subscriptionCloseReason', legacyReason.id), 'Missing features');
    assert.equal(await name('subscriptionCloseReason', editedReason.id), 'Pindah ke kompetitor', 'a reordered reason keeps its name');
    assert.equal(await name('subscriptionCloseReason', clash.id), 'Tidak lagi dibutuhkan', 'a name that is already taken is left alone');
    assert.equal(await renameLegacySubscriptionDefaults(prisma), 0, 'a second run changes nothing');

    const fresh = await api('GET', '/sales/subscriptions/plans');
    ok(fresh, 'plans of the active company');
    assert.ok(!fresh.data.some((p) => /Bulan|Triwulan|Tahun/.test(p.name) && p.name === 'Bulanan (1 Bulan)'), 'no Indonesian default plan is left in the company under test');
  });
});
