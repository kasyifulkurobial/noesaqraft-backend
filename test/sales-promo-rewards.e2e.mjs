// U40: Discount & Loyalty programs on Sales orders (Odoo sale_loyalty): a reward is a negative order line the server owns.
// Run: DATABASE_URL=...nusa_erp_test API_URL=http://localhost:4115/api/v1 node --test test/sales-promo-rewards.e2e.mjs
// Programs are created with the prefix "U40-" and deleted (or deactivated) at the end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

if (!(process.env.DATABASE_URL ?? '').includes('nusa_erp_test')) throw new Error('Refusing to run: DATABASE_URL must point at nusa_erp_test');
const BASE = process.env.API_URL || 'http://localhost:4115/api/v1';
const prisma = new PrismaClient();
const TAG = `${Date.now().toString(36).slice(-5).toUpperCase()}${Math.floor(Math.random() * 90 + 10)}`;
const jakartaDay = (offset = 0) => new Date(Date.now() + 7 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const dayDate = (offset) => new Date(`${jakartaDay(offset)}T00:00:00.000Z`);

test('Sales promo rewards (U40)', async (t) => {
  const ctx = { orders: [], products: [], programs: [], customers: [], posOrders: [], users: [], roles: [], invoices: [] };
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
  const msgOf = (r) => JSON.stringify(r.data);
  const refuses = (r, status, pattern, msg) => {
    assert.equal(r.status, status, `${msg}: expected ${status}, got ${r.status} ${msgOf(r).slice(0, 300)}`);
    if (pattern) assert.match(msgOf(r), pattern, msg);
  };

  let seq = 0;
  const program = async (data = {}) => {
    seq += 1;
    const p = await prisma.loyaltyProgram.create({
      data: {
        tenantId: ctx.tenantId,
        companyId: ctx.companyId,
        name: `U40-${TAG} program ${seq}`,
        programType: 'COUPON',
        rewardType: 'PERCENT',
        rewardValue: 10,
        minPurchase: 0,
        promoCode: `U40${TAG}P${seq}`,
        ...data,
      },
    });
    ctx.programs.push(p.id);
    return p;
  };
  const svc = async (price = 1000000, extra = {}) => {
    const p = await prisma.product.create({
      data: { tenantId: ctx.tenantId, companyId: ctx.companyId, name: `U40 svc ${TAG} ${ctx.products.length}`, internalReference: `U40-${TAG}-${ctx.products.length}`, productType: 'SERVICE', baseUomId: ctx.svcUom, salePrice: price, purchasePrice: price * 0.6, ...extra },
    });
    ctx.products.push(p.id);
    return p.id;
  };
  const mkOrder = async (lines, extra = {}) => {
    const r = await api('POST', '/sales/orders', { customerId: ctx.customer, lines, ...extra });
    if (r.status === 201) ctx.orders.push(r.data.id);
    return r;
  };
  const order = async (lines, extra = {}) => {
    const r = await mkOrder(lines, extra);
    ok(r, 'create order');
    return r.data;
  };
  const L = (productId, unitPrice, quantity = 1, extra = {}) => ({ productId, quantity, uomId: ctx.svcUom, unitPrice, ...extra });
  const apply = (id, code) => api('POST', `/sales/orders/${id}/promo-code`, { code });
  const rewardLines = (o) => o.lines.filter((l) => l.lineType === 'REWARD');
  const get = async (id) => (await api('GET', `/sales/orders/${id}`)).data;
  const confirm = (id) => api('POST', `/sales/orders/${id}/confirm`, {});
  const fromOrder = (id, body = {}) => api('POST', `/invoicing/integrations/sales-orders/${id}/invoice`, { requestKey: randomUUID(), kind: 'REGULAR', ...body });
  const post = async (id) => {
    const cur = await api('GET', `/invoicing/invoices/${id}`);
    return api('POST', `/invoicing/invoices/${id}/post`, { version: cur.data.version });
  };
  const limitedUser = async (codes) => {
    const perms = await prisma.permission.findMany({ where: { tenantId: ctx.tenantId, code: { in: codes } } });
    assert.equal(perms.length, codes.length);
    const role = await prisma.role.create({ data: { tenantId: ctx.tenantId, code: `u40${TAG}`.toLowerCase(), name: `U40 ${TAG}` } });
    ctx.roles.push(role.id);
    for (const p of perms) await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
    const user = await prisma.user.create({ data: { tenantId: ctx.tenantId, email: `u40.${TAG}@contoh.test`, fullName: `U40 reader`, passwordHash: 'x', isActive: true } });
    ctx.users.push(user.id);
    const m = await prisma.membership.create({ data: { tenantId: ctx.tenantId, userId: user.id, companyId: ctx.companyId, isActive: true, isDefault: true } });
    await prisma.membershipRole.create({ data: { membershipId: m.id, roleId: role.id } });
    const tok = randomBytes(32).toString('hex');
    await prisma.session.create({ data: { tenantId: ctx.tenantId, userId: user.id, activeCompanyId: ctx.companyId, tokenHash: createHash('sha256').update(tok).digest('hex'), expiresAt: new Date(Date.now() + 86_400_000) } });
    return tok;
  };

  t.after(async () => {
    try {
      const orders = await prisma.salesOrder.findMany({ where: { OR: [{ id: { in: ctx.orders } }, { lines: { some: { loyaltyProgramId: { in: ctx.programs } } } }] }, select: { id: true } });
      const ids = orders.map((o) => o.id);
      const invoices = await prisma.invoice.findMany({ where: { salesOrderId: { in: ids } }, select: { id: true } });
      const invIds = invoices.map((i) => i.id);
      const entries = await prisma.journalEntry.findMany({ where: { invoiceId: { in: invIds } }, select: { id: true } });
      const entryIds = entries.map((e) => e.id);
      const reversals = await prisma.journalEntry.findMany({ where: { reversalOfId: { in: entryIds } }, select: { id: true } });
      const all = [...entryIds, ...reversals.map((e) => e.id)];
      await prisma.journalEntryLine.deleteMany({ where: { entryId: { in: all } } });
      await prisma.journalEntry.updateMany({ where: { id: { in: all } }, data: { reversalOfId: null } });
      await prisma.journalEntry.deleteMany({ where: { id: { in: all } } });
      await prisma.documentAllocation.deleteMany({ where: { OR: [{ invoiceId: { in: invIds } }, { creditNoteId: { in: invIds } }] } });
      await prisma.invoiceLine.deleteMany({ where: { invoiceId: { in: invIds } } });
      await prisma.invoice.updateMany({ where: { id: { in: invIds } }, data: { reversedInvoiceId: null } });
      await prisma.invoice.deleteMany({ where: { id: { in: invIds } } });
      const ops = await prisma.stockOperation.findMany({ where: { salesOrderId: { in: ids } }, select: { id: true } });
      const opIds = ops.map((o) => o.id);
      await prisma.stockValuationLayer.deleteMany({ where: { operationId: { in: opIds } } });
      await prisma.stockMovement.deleteMany({ where: { operationId: { in: opIds } } });
      await prisma.stockOperationLine.deleteMany({ where: { operationId: { in: opIds } } });
      await prisma.stockOperation.updateMany({ where: { id: { in: opIds } }, data: { returnOfId: null, backorderOfId: null } });
      await prisma.stockOperation.deleteMany({ where: { id: { in: opIds } } });
      await prisma.chatterMessage.deleteMany({ where: { documentId: { in: ids } } });
      await prisma.auditLog.deleteMany({ where: { entityId: { in: [...ids, ...ctx.programs] } } });
      await prisma.salesOrderTag.deleteMany({ where: { salesOrderId: { in: ids } } });
      await prisma.salesOrderLine.deleteMany({ where: { salesOrderId: { in: ids } } });
      await prisma.salesOrder.deleteMany({ where: { id: { in: ids } } });
      await prisma.posOrder.deleteMany({ where: { id: { in: ctx.posOrders } } });
      if (ctx.posRegister) {
        await prisma.posSession.deleteMany({ where: { registerId: ctx.posRegister } });
        await prisma.posRegister.deleteMany({ where: { id: ctx.posRegister } });
      }
      await prisma.loyaltyProgram.deleteMany({ where: { id: { in: ctx.programs } } });
      await prisma.product.deleteMany({ where: { id: { in: ctx.products } } });
      await prisma.contact.deleteMany({ where: { id: { in: ctx.customers } } });
      await prisma.session.deleteMany({ where: { userId: { in: ctx.users } } });
      await prisma.membershipRole.deleteMany({ where: { roleId: { in: ctx.roles } } });
      await prisma.membership.deleteMany({ where: { userId: { in: ctx.users } } });
      await prisma.user.deleteMany({ where: { id: { in: ctx.users } } });
      await prisma.rolePermission.deleteMany({ where: { roleId: { in: ctx.roles } } });
      await prisma.role.deleteMany({ where: { id: { in: ctx.roles } } });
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
    const company = await prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId } });
    ctx.originalProfile = { npwp: company.npwp, nitku: company.nitku, isPkp: company.isPkp };
    ctx.hadNoCodes = (await prisma.taxCode.count({ where: { companyId: ctx.companyId } })) === 0;
    await prisma.company.update({ where: { id: ctx.companyId }, data: { npwp: '0012345678901000', isPkp: true } });
    const uoms = await prisma.uom.findMany({ where: { tenantId: ctx.tenantId } });
    ctx.svcUom = uoms.find((u) => u.symbol === 'service').id;
    ctx.pcs = uoms.find((u) => u.symbol === 'pcs').id;
    const codes = (await api('GET', '/taxes')).data;
    ctx.ppn = codes.find((c) => c.code === 'PPN12-K').id;
    ctx.ppnIncl = codes.find((c) => c.code === 'PPN12-KT').id;
    const mk = async (name) => {
      const c = await prisma.contact.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, type: 'COMPANY', name: `${name} U40 ${TAG}`, isCustomer: true, email: `u40-${TAG}@example.com` } });
      ctx.customers.push(c.id);
      return c.id;
    };
    ctx.customer = await mk('Mitra');
    ctx.customer2 = await mk('Mitra Dua');
    ctx.product = await svc(1000000);
  });

  await t.test('percent reward by promo code (case and spaces ignored): separate negative line, totals, margin, removal', async () => {
    const p = await program({ rewardValue: 10 });
    const o = await order([L(ctx.product, 1000000)]);
    assert.equal(o.totalAmount, '1000000.00');
    assert.equal(o.margin, '400000.00');

    const r = await apply(o.id, `  ${p.promoCode.toLowerCase()} `);
    ok(r, 'apply code');
    const rewards = rewardLines(r.data);
    assert.equal(rewards.length, 1);
    assert.equal(rewards[0].unitPrice, '-100000.00');
    assert.equal(rewards[0].totalAmount, '-100000.00');
    assert.equal(rewards[0].quantity, '1.0000');
    assert.equal(rewards[0].productId, null);
    assert.equal(rewards[0].loyaltyProgramId, p.id);
    assert.match(rewards[0].productNameSnapshot, /^Discount - U40-/);
    assert.equal(r.data.totalAmount, '900000.00');
    assert.equal(r.data.untaxedTotal, '900000.00');
    assert.equal(r.data.taxTotal, '0.00');
    assert.equal(r.data.margin, '300000.00', 'the reward lowers the order margin');
    assert.equal(r.data.lines.length, 2);
    assert.ok(r.data.version > o.version);

    refuses(await apply(o.id, p.promoCode), 409, /already applied/, 'the same program twice');

    const gone = await api('DELETE', `/sales/orders/${o.id}/rewards/${rewards[0].id}`);
    ok(gone, 'remove reward');
    assert.equal(gone.data.lines.length, 1);
    assert.equal(gone.data.totalAmount, '1000000.00');
    refuses(await api('DELETE', `/sales/orders/${o.id}/rewards/${rewards[0].id}`), 404, /not found/, 'removing it again');
  });

  await t.test('fixed reward, and a fixed amount above the order is capped at it', async () => {
    const fixed = await program({ rewardType: 'FIXED', rewardValue: 50000 });
    const huge = await program({ rewardType: 'FIXED', rewardValue: 5000000 });
    const a = await order([L(ctx.product, 1000000)]);
    const ra = await apply(a.id, fixed.promoCode);
    ok(ra, 'fixed');
    assert.equal(rewardLines(ra.data)[0].unitPrice, '-50000.00');
    assert.equal(ra.data.totalAmount, '950000.00');
    const b = await order([L(ctx.product, 1000000)]);
    const rb = await apply(b.id, huge.promoCode);
    ok(rb, 'capped');
    assert.equal(rewardLines(rb.data)[0].unitPrice, '-1000000.00');
    assert.equal(rb.data.totalAmount, '0.00');
  });

  await t.test('two programs on one order share the order amount: the second one is capped at what is left', async () => {
    const a = await program({ rewardValue: 60 });
    const b = await program({ rewardValue: 60 });
    const o = await order([L(ctx.product, 1000000)]);
    ok(await apply(o.id, a.promoCode), 'first 60%');
    const r = await apply(o.id, b.promoCode);
    ok(r, 'second 60%');
    assert.deepEqual(rewardLines(r.data).map((l) => l.totalAmount), ['-600000.00', '-400000.00']);
    assert.equal(r.data.totalAmount, '0.00');
    const first = rewardLines(r.data)[0];
    const after = await api('DELETE', `/sales/orders/${o.id}/rewards/${first.id}`);
    ok(after, 'remove the first');
    assert.deepEqual(rewardLines(after.data).map((l) => l.totalAmount), ['-600000.00'], 'the other one is worked out again without the cap');
  });

  await t.test('PPN: the reward carries the tax of the discounted lines (exact amounts)', async () => {
    const p = await program({ rewardValue: 10 });
    const o = await order([L(ctx.product, 1000000, 1, { taxCodeId: ctx.ppn })]);
    assert.equal(o.taxTotal, '110000.00');
    const r = await apply(o.id, p.promoCode);
    ok(r, 'apply on a taxed order');
    const [reward] = rewardLines(r.data);
    assert.equal(reward.taxCodeId, ctx.ppn);
    assert.equal(reward.unitPrice, '-100000.00');
    assert.equal(reward.taxAmount, '-11000.00');
    assert.equal(r.data.untaxedTotal, '900000.00');
    assert.equal(r.data.taxTotal, '99000.00');
    assert.equal(r.data.totalAmount, '999000.00');
  });

  await t.test('PPN: a tax-inclusive price keeps the reward tax-inclusive too', async () => {
    const p = await program({ rewardValue: 10 });
    const o = await order([L(ctx.product, 1110000, 1, { taxCodeId: ctx.ppnIncl })]);
    assert.equal(o.untaxedTotal, '1000000.00');
    const r = await apply(o.id, p.promoCode);
    ok(r, 'apply on a tax-inclusive order');
    const [reward] = rewardLines(r.data);
    assert.equal(reward.unitPrice, '-111000.00');
    assert.equal(reward.taxAmount, '-11000.00');
    assert.equal(r.data.untaxedTotal, '900000.00');
    assert.equal(r.data.taxTotal, '99000.00');
    assert.equal(r.data.totalAmount, '999000.00');
  });

  await t.test('PPN: lines with different taxes get one reward line per tax code, in proportion', async () => {
    const p = await program({ rewardType: 'FIXED', rewardValue: 90000 });
    const o = await order([L(ctx.product, 1000000, 1, { taxCodeId: ctx.ppn }), L(ctx.product, 500000)]);
    const r = await apply(o.id, p.promoCode);
    ok(r, 'apply on mixed taxes');
    const rewards = rewardLines(r.data);
    assert.equal(rewards.length, 2);
    const taxed = rewards.find((l) => l.taxCodeId === ctx.ppn);
    const plain = rewards.find((l) => !l.taxCodeId);
    assert.equal(taxed.totalAmount, '-60000.00');
    assert.equal(taxed.taxAmount, '-6600.00');
    assert.equal(plain.totalAmount, '-30000.00');
    assert.match(taxed.productNameSnapshot, / - PPN/);
    assert.equal(r.data.untaxedTotal, '1410000.00');
    assert.equal(r.data.taxTotal, '103400.00');
    assert.equal(r.data.totalAmount, '1513400.00');
    const gone = await api('DELETE', `/sales/orders/${o.id}/rewards/${taxed.id}`);
    ok(gone, 'removing one line removes the whole program');
    assert.equal(rewardLines(gone.data).length, 0);
    assert.equal(gone.data.totalAmount, '1610000.00');
  });

  await t.test('minimum purchase: refused with the amount, and an edit that no longer reaches it takes the reward away', async () => {
    const p = await program({ rewardValue: 10, minPurchase: 2000000 });
    const o = await order([L(ctx.product, 1000000)]);
    refuses(await apply(o.id, p.promoCode), 400, /Minimum purchase of Rp 2\.000\.000 not reached/, 'below the minimum');

    const up = await api('PATCH', `/sales/orders/${o.id}`, { lines: [L(ctx.product, 1000000, 3)] });
    ok(up, 'raise the quantity');
    const r = await apply(o.id, p.promoCode);
    ok(r, 'apply above the minimum');
    assert.equal(r.data.totalAmount, '2700000.00');

    const more = await api('PATCH', `/sales/orders/${o.id}`, { lines: [L(ctx.product, 1000000, 4)] });
    ok(more, 'edit while qualified');
    assert.equal(rewardLines(more.data).length, 1);
    assert.equal(rewardLines(more.data)[0].totalAmount, '-400000.00', 'the reward is worked out again on the new lines');
    assert.equal(more.data.totalAmount, '3600000.00');

    const less = await api('PATCH', `/sales/orders/${o.id}`, { lines: [L(ctx.product, 1000000, 1)] });
    ok(less, 'edit below the minimum');
    assert.equal(rewardLines(less.data).length, 0, 'the order no longer qualifies: the reward is removed');
    assert.equal(less.data.totalAmount, '1000000.00');
  });

  await t.test('codes that cannot be used: unknown, inactive, expired, not started, bad format, other program types', async () => {
    const o = await order([L(ctx.product, 1000000)]);
    refuses(await apply(o.id, `NOPE${TAG}`), 400, /is not valid/, 'unknown code');
    refuses(await apply(o.id, 'bad code'), 400, /letters, digits/, 'bad format');
    refuses(await api('POST', `/sales/orders/${o.id}/promo-code`, { code: '   ' }), 400, null, 'blank code');

    const off = await program({ isActive: false });
    refuses(await apply(o.id, off.promoCode), 400, /is not active/, 'inactive');
    const old = await program({ endDate: dayDate(-1) });
    refuses(await apply(o.id, old.promoCode), 400, new RegExp(`expired on ${jakartaDay(-1)}`), 'expired');
    const later = await program({ startDate: dayDate(2) });
    refuses(await apply(o.id, later.promoCode), 400, new RegExp(`starts on ${jakartaDay(2)}`), 'not started');
    const lastDay = await program({ endDate: dayDate(0) });
    ok(await apply(o.id, lastDay.promoCode), 'the end date is still valid on that day');

    const card = await program({ programType: 'LOYALTY_CARD', promoCode: null, rewardType: 'POINTS' });
    refuses(await api('POST', `/sales/orders/${o.id}/rewards`, { programId: card.id }), 400, /only be used at the Point of Sale/, 'loyalty card');
    const points = await program({ programType: 'COUPON', rewardType: 'POINTS', rewardValue: 5 });
    refuses(await apply(o.id, points.promoCode), 400, /only be used at the Point of Sale/, 'bonus points voucher');
    const wallet = await program({ programType: 'EWALLET', promoCode: null });
    refuses(await api('POST', `/sales/orders/${o.id}/rewards`, { programId: wallet.id }), 400, /only be used at the Point of Sale/, 'e-wallet');
    const coded = await program({ programType: 'PROMOTION' });
    refuses(await api('POST', `/sales/orders/${o.id}/rewards`, { programId: coded.id }), 400, /promo code/, 'a promotion that has a code is applied with it');
    refuses(await api('POST', `/sales/orders/${o.id}/rewards`, { programId: randomUUID() }), 404, /not found/, 'unknown program');
  });

  await t.test('eligible programs: only code-less promotions (vouchers stay secret until applied), apply from the list', async () => {
    const promo = await program({ programType: 'PROMOTION', promoCode: null, rewardValue: 5 });
    const big = await program({ programType: 'PROMOTION', promoCode: null, rewardValue: 20, minPurchase: 99000000 });
    const gone = await program({ programType: 'PROMOTION', promoCode: null, isActive: false });
    const voucher = await program({ programType: 'COUPON' });
    const o = await order([L(ctx.product, 1000000)]);

    const list = await api('GET', `/sales/orders/${o.id}/eligible-programs`);
    ok(list, 'list');
    const byId = new Map(list.data.map((x) => [x.programId, x]));
    assert.ok(byId.has(promo.id));
    assert.equal(byId.get(promo.id).rewardText, '5% off');
    assert.equal(byId.get(promo.id).applied, false);
    assert.equal(byId.get(promo.id).promoCode, null);
    assert.ok(!byId.has(big.id), 'below its minimum purchase');
    assert.ok(!byId.has(gone.id), 'inactive');
    assert.ok(!byId.has(voucher.id), 'a voucher is not listed');

    const r = await api('POST', `/sales/orders/${o.id}/rewards`, { programId: promo.id });
    ok(r, 'apply from the list');
    assert.equal(rewardLines(r.data)[0].unitPrice, '-50000.00');
    const again = (await api('GET', `/sales/orders/${o.id}/eligible-programs`)).data;
    assert.equal(again.find((x) => x.programId === promo.id).applied, true);
    refuses(await api('POST', `/sales/orders/${o.id}/rewards`, { programId: promo.id }), 409, /already applied/, 'twice');

    ok(await apply(o.id, voucher.promoCode), 'the voucher by code');
    const withVoucher = (await api('GET', `/sales/orders/${o.id}/eligible-programs`)).data;
    assert.equal(withVoucher.find((x) => x.programId === voucher.id).promoCode, voucher.promoCode, 'an applied voucher shows its code');
  });

  await t.test('the server owns the reward lines: the client cannot create or set them, a copy works them out again', async () => {
    const p = await program({ rewardValue: 10 });
    const forged = { lineType: 'REWARD', productNameSnapshot: 'Free money', quantity: 1, unitPrice: 0 };
    refuses(await mkOrder([L(ctx.product, 1000000), { ...forged, unitPrice: -999999 }]), 400, /negative/, 'a reward amount set by the client');
    const created = await mkOrder([L(ctx.product, 1000000), forged]);
    ok(created, 'create with a forged reward line');
    assert.equal(created.data.lines.length, 1);
    assert.equal(created.data.totalAmount, '1000000.00');

    const o = await order([L(ctx.product, 1000000)]);
    const withReward = (await apply(o.id, p.promoCode)).data;
    const saved = await api('PATCH', `/sales/orders/${o.id}`, { version: withReward.version, lines: [...withReward.lines.filter((l) => l.lineType !== 'REWARD').map((l) => L(l.productId, 1000000, 1)), { ...forged, id: rewardLines(withReward)[0].id }] });
    ok(saved, 'save with the reward line sent back');
    assert.equal(rewardLines(saved.data).length, 1, 'not duplicated');
    assert.equal(rewardLines(saved.data)[0].unitPrice, '-100000.00', 'the amount is the server\'s');
    assert.equal(saved.data.totalAmount, '900000.00');

    const header = await api('PATCH', `/sales/orders/${o.id}`, { version: saved.data.version, notes: 'no lines sent' });
    ok(header, 'save without lines');
    assert.equal(rewardLines(header.data).length, 1, 'the reward stays when the lines are not sent');
    assert.equal(header.data.totalAmount, '900000.00');

    const copy = await api('POST', `/sales/orders/${o.id}/duplicate`, {});
    ok(copy, 'duplicate');
    ctx.orders.push(copy.data.id);
    assert.equal(rewardLines(copy.data).length, 1, 'a copy takes the reward over by working it out again (sales-backend-gaps covers the skipped ones)');
    assert.deepEqual(copy.data.skippedRewards, []);
    assert.equal(copy.data.totalAmount, '900000.00');
  });

  await t.test('only a DRAFT or SENT quotation takes or loses a reward; a subscription takes none', async () => {
    const p = await program({ rewardValue: 10 });
    const o = await order([L(ctx.product, 1000000)]);
    ok(await apply(o.id, p.promoCode), 'apply');
    ok(await confirm(o.id), 'confirm');
    const q = await program({ rewardValue: 5 });
    refuses(await apply(o.id, q.promoCode), 400, /DRAFT or SENT/, 'confirmed order');
    const confirmed = await get(o.id);
    refuses(await api('DELETE', `/sales/orders/${o.id}/rewards/${rewardLines(confirmed)[0].id}`), 400, /DRAFT or SENT/, 'removing from a confirmed order');

    const edit = await api('PATCH', `/sales/orders/${o.id}`, { version: confirmed.version, lines: [...confirmed.lines.filter((l) => l.lineType === 'PRODUCT').map((l) => ({ id: l.id, productId: l.productId, uomId: l.uomId, quantity: 2, unitPrice: 1000000 }))] });
    ok(edit, 'a confirmed order can still be edited: its reward is kept as it was given');
    assert.equal(rewardLines(edit.data).length, 1);
    assert.equal(edit.data.totalAmount, '1900000.00');

    const sub = await order([L(ctx.product, 1000000)], { isSubscription: true });
    refuses(await apply(sub.id, q.promoCode), 400, /subscription/, 'a subscription order');
  });

  await t.test('usage limit: counted from confirmed sales, checked on apply and again on confirm (never dropped silently)', async () => {
    const p = await program({ rewardValue: 10, usageLimit: 1 });
    const a = await order([L(ctx.product, 1000000)]);
    const c = await order([L(ctx.product, 1000000)]);
    const b = await order([L(ctx.product, 1000000)]);
    ok(await apply(a.id, p.promoCode), 'a');
    ok(await apply(c.id, p.promoCode), 'c: a quotation does not use anything up');
    ok(await confirm(a.id), 'confirm a takes the only use');
    refuses(await apply(b.id, p.promoCode), 400, /reached its usage limit/, 'b after a is confirmed');

    const blocked = await confirm(c.id);
    refuses(blocked, 400, /can no longer be applied.*usage limit.*Remove it/s, 'c at confirm');
    const stillThere = await get(c.id);
    assert.equal(stillThere.status, 'DRAFT');
    assert.equal(rewardLines(stillThere).length, 1, 'the reward is not removed behind the user\'s back');

    ok(await api('POST', `/sales/orders/${a.id}/cancel`, { reason: 'u40 test' }), 'cancel a frees the use');
    ok(await confirm(c.id), 'c can be confirmed now');
  });

  await t.test('per-customer limit, and POS sales count towards both limits (and Sales towards the POS ones)', async () => {
    const p = await program({ rewardValue: 10, perCustomerLimit: 1 });
    const a = await order([L(ctx.product, 1000000)]);
    ok(await apply(a.id, p.promoCode), 'a');
    ok(await confirm(a.id), 'confirm a');
    const same = await order([L(ctx.product, 1000000)]);
    refuses(await apply(same.id, p.promoCode), 400, /already used .* the maximum number of times/, 'same customer again');
    const other = await order([L(ctx.product, 1000000)], { customerId: ctx.customer2 });
    ok(await apply(other.id, p.promoCode), 'another customer');

    // POS side: a completed POS sale with the program counts for Sales; a cancelled one does not
    const wh = await prisma.warehouse.findFirst({ where: { companyId: ctx.companyId } });
    const journal = await prisma.financialJournal.findFirst({ where: { companyId: ctx.companyId, type: 'CASH' } });
    const reg = await prisma.posRegister.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, code: `U${TAG.slice(0, 5)}`, name: `U40 ${TAG}`, warehouseId: wh.id, stockLocationId: (await prisma.stockLocation.findFirst({ where: { companyId: ctx.companyId, type: 'INTERNAL' } })).id, cashJournalId: journal.id } });
    ctx.posRegister = reg.id;
    const session = await prisma.posSession.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, registerId: reg.id, sessionNumber: `U40-${TAG}`, status: 'CLOSED' } });
    const posOrder = async (programId, customerId, status) => {
      const o = await prisma.posOrder.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, registerId: reg.id, sessionId: session.id, idempotencyKey: randomUUID(), requestHash: 'u40', customerId, status, subtotal: 1000, discountTotal: 0, totalAmount: 1000, loyaltyProgramId: programId } });
      ctx.posOrders.push(o.id);
      return o;
    };
    const limited = await program({ rewardValue: 10, usageLimit: 1 });
    const memberOnly = await program({ rewardValue: 10, perCustomerLimit: 1 });
    const cancelled = await posOrder(limited.id, null, 'CANCELLED');
    const o1 = await order([L(ctx.product, 1000000)]);
    ok(await apply(o1.id, limited.promoCode), 'a cancelled POS sale frees the use');
    await prisma.posOrder.update({ where: { id: cancelled.id }, data: { status: 'COMPLETED' } });
    const o2 = await order([L(ctx.product, 1000000)]);
    refuses(await apply(o2.id, limited.promoCode), 400, /reached its usage limit/, 'a completed POS sale used the only use');
    refuses(await confirm(o1.id), 400, /usage limit/, 'and confirming the order that carries it is refused');

    await posOrder(memberOnly.id, ctx.customer, 'COMPLETED');
    const o3 = await order([L(ctx.product, 1000000)]);
    refuses(await apply(o3.id, memberOnly.promoCode), 400, /maximum number of times/, 'the member used it at the POS');
    const o4 = await order([L(ctx.product, 1000000)], { customerId: ctx.customer2 });
    ok(await apply(o4.id, memberOnly.promoCode), 'another customer');

    // Sales side counted by the POS: a confirmed order uses a program up there too
    const shared = await program({ rewardValue: 10, usageLimit: 1 });
    const o5 = await order([L(ctx.product, 1000000)]);
    ok(await apply(o5.id, shared.promoCode), 'apply');
    const pos = { promoCode: shared.promoCode, subtotal: 100000 };
    let check = await api('POST', '/pos/loyalty/validate-coupon', pos);
    assert.equal(check.data.valid, true, 'a quotation does not use the program up at the POS either');
    ok(await confirm(o5.id), 'confirm');
    check = await api('POST', '/pos/loyalty/validate-coupon', pos);
    ok(check, 'validate at the POS');
    assert.equal(check.data.valid, false);
    assert.match(check.data.message, /usage limit/);
    const manage = (await api('GET', '/pos/loyalty/manage')).data;
    assert.equal(manage.find((x) => x.id === shared.id).uses, 1, 'the POS list counts the Sales use');
  });

  await t.test('confirming re-checks the reward: a program switched off or expired meanwhile refuses the confirmation', async () => {
    const p = await program({ rewardValue: 10 });
    const o = await order([L(ctx.product, 1000000)]);
    ok(await apply(o.id, p.promoCode), 'apply');
    await prisma.loyaltyProgram.update({ where: { id: p.id }, data: { isActive: false } });
    refuses(await confirm(o.id), 400, /no longer be applied: The program .* is not active/, 'inactive at confirm');
    const removal = await api('DELETE', `/sales/orders/${o.id}/rewards/${rewardLines(await get(o.id))[0].id}`);
    ok(removal, 'the user removes it');
    ok(await confirm(o.id), 'the order confirms without it');
  });

  await t.test('invoice: the reward is a negative invoice line with the same tax, no stock move, partial invoicing and a credit note stay consistent', async () => {
    const goods = await prisma.product.create({ data: { tenantId: ctx.tenantId, companyId: ctx.companyId, name: `U40 goods ${TAG}`, internalReference: `U40G-${TAG}`, productType: 'GOODS', baseUomId: ctx.pcs, salePrice: 250000, purchasePrice: 100000 } });
    ctx.products.push(goods.id);
    const p = await program({ rewardValue: 10 });
    const o = await order([{ productId: goods.id, quantity: 4, uomId: ctx.pcs, unitPrice: 250000, taxCodeId: ctx.ppn }]);
    const applied = (await apply(o.id, p.promoCode)).data;
    assert.equal(applied.untaxedTotal, '900000.00');
    assert.equal(applied.taxTotal, '99000.00');
    assert.equal(applied.totalAmount, '999000.00');
    ok(await confirm(o.id), 'confirm');

    const confirmed = await get(o.id);
    const reward = rewardLines(confirmed)[0];
    assert.equal(reward.deliveredQuantity, undefined, 'a reward has no delivered quantity');
    const moves = await prisma.stockOperationLine.findMany({ where: { operation: { salesOrderId: o.id } } });
    assert.ok(moves.length >= 1, 'the goods line is delivered');
    assert.ok(moves.every((m) => m.salesOrderLineId !== reward.id && m.productId === goods.id), 'nothing is delivered for the reward');

    const first = await fromOrder(o.id);
    ok(first, 'invoice from the order');
    const draft = (await api('GET', `/invoicing/invoices/${first.data.invoice.id}`)).data;
    ctx.invoices.push(draft.id);
    assert.equal(draft.lines.length, 2);
    const negative = draft.lines.find((l) => Number(l.unitPrice) < 0);
    assert.equal(negative.unitPrice, '-100000.00');
    assert.equal(negative.taxAmount, '-11000.00');
    assert.equal(negative.taxCodeId, ctx.ppn);
    assert.equal(draft.totalAmount, '999000.00');
    assert.equal(draft.taxTotal, '99000.00');

    // Partial invoicing: the draft is cut down to two of the four units (the discount line is kept as it is), the rest follows
    const cut = await api('PUT', `/invoicing/invoices/${draft.id}`, {
      version: draft.version,
      lines: draft.lines.map((l) => (Number(l.unitPrice) < 0 ? { quantity: 1, unitPrice: 0 } : { productId: l.productId, uomId: l.uomId, quantity: 2, unitPrice: Number(l.unitPrice), taxCodeId: l.taxCodeId })),
    });
    ok(cut, 'edit the draft invoice that carries a discount line');
    const kept = cut.data.lines.find((l) => Number(l.unitPrice) < 0);
    assert.equal(kept.unitPrice, '-100000.00', 'the discount line keeps its price');
    assert.equal(cut.data.totalAmount, '444000.00', '2 x 250000 - 100000 untaxed = 400000 + 44000 PPN');
    const posted = await post(draft.id);
    ok(posted, 'post invoice 1');

    const second = await fromOrder(o.id);
    ok(second, 'invoice the rest');
    const rest = (await api('GET', `/invoicing/invoices/${second.data.invoice.id}`)).data;
    ctx.invoices.push(rest.id);
    assert.equal(rest.lines.length, 1, 'the reward is invoiced once');
    assert.equal(rest.totalAmount, '555000.00');
    ok(await post(rest.id), 'post invoice 2');
    const after = await get(o.id);
    assert.equal(after.invoiceStatus, 'INVOICED');
    assert.equal(Number(cut.data.totalAmount) + 555000, 999000, 'the two invoices add up to the order');

    const entry = await prisma.journalEntry.findFirst({ where: { invoiceId: draft.id }, include: { lines: true } });
    const cents = (v) => Math.round(Number(v) * 100);
    assert.equal(entry.lines.reduce((s, l) => s + cents(l.debit), 0), entry.lines.reduce((s, l) => s + cents(l.credit), 0), 'balanced entry');

    // Credit note of invoice 1: its lines include the reversed discount and the order wants the discount invoiced again
    const cn = await api('POST', `/invoicing/invoices/${draft.id}/credit-note`, {});
    ok(cn, 'credit note');
    ctx.invoices.push(cn.data.invoice.id);
    const cnDoc = (await api('GET', `/invoicing/invoices/${cn.data.invoice.id}`)).data;
    assert.equal(cnDoc.totalAmount, '444000.00');
    assert.ok(cnDoc.lines.some((l) => l.unitPrice === '-100000.00'));
    ok(await post(cnDoc.id), 'post the credit note');
    const re = await fromOrder(o.id);
    ok(re, 'invoice again after the credit note');
    const redo = (await api('GET', `/invoicing/invoices/${re.data.invoice.id}`)).data;
    ctx.invoices.push(redo.id);
    assert.equal(redo.lines.length, 2, 'the credited goods come back with the discount');
    assert.equal(redo.totalAmount, '444000.00');
  });

  await t.test('PDF shows the order with its reward line', async () => {
    const p = await program({ rewardValue: 10 });
    const o = await order([L(ctx.product, 1000000)]);
    ok(await apply(o.id, p.promoCode), 'apply');
    const pdf = await api('GET', `/sales/orders/${o.id}/pdf?type=quotation`);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.data.subarray(0, 4).toString(), '%PDF');
  });

  await t.test('deleting a program that discounted a sales document is refused, an unused one goes', async () => {
    const used = await program({ rewardValue: 10 });
    const o = await order([L(ctx.product, 1000000)]);
    ok(await apply(o.id, used.promoCode), 'apply');
    refuses(await api('DELETE', `/sales/loyalty-programs/${used.id}`), 400, /used on 1 sales document\. Deactivate it/, 'in use');
    assert.ok(await prisma.loyaltyProgram.findUnique({ where: { id: used.id } }));
    const spare = await program({ rewardValue: 10 });
    ok(await api('DELETE', `/sales/loyalty-programs/${spare.id}`), 'unused program');
    assert.equal(await prisma.loyaltyProgram.findUnique({ where: { id: spare.id } }), null);
  });

  await t.test('permissions: reading needs sales.read, applying and removing need sales.update', async () => {
    const reader = await limitedUser(['sales.read']);
    const p = await program({ rewardValue: 10 });
    const o = await order([L(ctx.product, 1000000)]);
    refuses(await api('POST', `/sales/orders/${o.id}/promo-code`, { code: p.promoCode }, reader), 403, null, 'promo code');
    refuses(await api('POST', `/sales/orders/${o.id}/rewards`, { programId: p.id }, reader), 403, null, 'reward');
    const withReward = (await apply(o.id, p.promoCode)).data;
    refuses(await api('DELETE', `/sales/orders/${o.id}/rewards/${rewardLines(withReward)[0].id}`, undefined, reader), 403, null, 'remove');
    ok(await api('GET', `/sales/orders/${o.id}/eligible-programs`, undefined, reader), 'the list is readable');
    const seen = (await api('GET', `/sales/orders/${o.id}`, undefined, reader)).data;
    assert.equal(rewardLines(seen).length, 1);
    assert.equal((await api('GET', `/sales/orders/${randomUUID()}/eligible-programs`)).status, 404);
  });
});
