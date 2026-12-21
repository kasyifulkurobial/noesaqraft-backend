// Audit P2 (U43, C7): Discount & Loyalty programs are read and replaced through the API with the same rules as creation,
// and the names of Sales Teams, Tags, Subscription Plans and Close Reasons, Quotation Templates, Payment Terms and Price Lists
// are unique whatever their letter case or surrounding spaces.
//   API_URL=http://localhost:4116/api/v1 node --test test/sales-config-p2.e2e.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.API_URL || 'http://localhost:4100/api/v1';
const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
};
const msg = (r) => String(r.data?.error?.message ?? r.data?.message ?? '');
const ok = (r, m) => assert.ok(r.status >= 200 && r.status < 300, `${m}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
const refused = (r, status, m, pattern) => {
  assert.equal(r.status, status, `${m}: expected ${status}, got ${r.status} ${JSON.stringify(r.data)}`);
  if (pattern) assert.match(msg(r), pattern, `${m}: message "${msg(r)}"`);
};

test('Audit P2: loyalty program record API and case-insensitive names', async (t) => {
  const TAG = Date.now().toString(36).slice(-6).toUpperCase();
  const ctx = { cleanup: [], deactivate: [] };
  const A = () => ({ token: ctx.admin });
  const track = (path, r) => { if (r.status === 201 || r.status === 200) ctx.cleanup.push(`${path}/${r.data.id}`); return r; };

  t.after(async () => {
    for (const path of ctx.cleanup.reverse()) await api('DELETE', path, A());
    for (const id of ctx.deactivate) {
      const l = await api('GET', `/retail/price-lists/${id}`, A());
      if (l.status === 200) await api('PUT', `/retail/price-lists/${id}`, { ...A(), body: { name: l.data.name, priority: l.data.priority, startDate: l.data.startDate, endDate: l.data.endDate, isActive: false, version: l.data.version, items: [] } });
    }
  });

  await t.test('setup', async () => {
    ctx.admin = (await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data.token;
    ctx.staff = (await api('POST', '/auth/login', { body: { email: 'staff@nusa.erp', password: 'Staff123!' } })).data.token;
  });

  await t.test('U43. Loyalty program: read, replace, validation, duplicate codes, permissions', async () => {
    const code = `P2${TAG}`;
    // Inactive on purpose: an active code-less promotion would discount other suites' sales
    const body = (over = {}) => ({ name: `P2-Program ${TAG}`, programType: 'COUPON', rewardType: 'PERCENT', rewardValue: 10, minPurchase: 0, promoCode: code, isActive: false, ...over });
    const make = async (over) => track('/sales/loyalty-programs', await api('POST', '/sales/loyalty-programs', { ...A(), body: body(over) }));

    const first = await make({ usageLimit: 5, perCustomerLimit: 1, startDate: '2026-01-01', endDate: '2026-12-31' });
    ok(first, 'create with limits and dates');
    assert.equal(first.data.usageLimit, 5);
    assert.equal(first.data.perCustomerLimit, 1);
    assert.equal(typeof first.data.rewardValue, 'number');
    const second = await make({ name: `P2-Other ${TAG}`, promoCode: `${code}B` });
    ok(second, 'a second voucher');

    const got = await api('GET', `/sales/loyalty-programs/${first.data.id}`, A());
    ok(got, 'GET by id');
    assert.equal(got.data.name, `P2-Program ${TAG}`);
    assert.equal(got.data.promoCode, code);
    assert.equal(got.data.startDate.slice(0, 10), '2026-01-01');
    refused(await api('GET', '/sales/loyalty-programs/00000000-0000-4000-8000-000000000000', A()), 404, 'unknown program');
    refused(await api('GET', '/sales/loyalty-programs/not-a-uuid', A()), 400, 'bad id');

    const patch = (id, over, token = ctx.admin) => api('PATCH', `/sales/loyalty-programs/${id}`, { token, body: body(over) });
    const id = first.data.id;

    // a valid replacement: rename, other reward, limits cleared, dates cleared, same code kept (self-exclusion, other letter case)
    const edited = await patch(id, { name: `  P2-Renamed ${TAG}  `, rewardType: 'FIXED', rewardValue: 5000, minPurchase: 20000, promoCode: code.toLowerCase(), usageLimit: null, perCustomerLimit: null, startDate: null, endDate: null });
    ok(edited, 'a valid replacement keeps its own code');
    assert.equal(edited.data.name, `P2-Renamed ${TAG}`, 'trimmed');
    assert.equal(edited.data.promoCode, code, 'stored in upper case');
    assert.equal(edited.data.rewardType, 'FIXED');
    assert.equal(edited.data.usageLimit, null);
    assert.equal(edited.data.startDate, null);

    // toggling Active without sending isActive keeps the stored value; sending it changes it
    const kept = await api('PATCH', `/sales/loyalty-programs/${id}`, { ...A(), body: { ...body(), isActive: undefined } });
    ok(kept, 'isActive omitted');
    assert.equal(kept.data.isActive, false);
    ok(await patch(id, { isActive: true }), 'activate');
    assert.equal((await api('GET', `/sales/loyalty-programs/${id}`, A())).data.isActive, true);
    ok(await patch(id, { isActive: false }), 'deactivate again');

    // validation, same rules as creation
    refused(await patch(id, { name: '   ' }), 400, 'blank name', /required/);
    refused(await patch(id, { name: 'n'.repeat(201) }), 400, 'name 201');
    refused(await patch(id, { rewardValue: 150 }), 400, 'percent 150', /more than 100/);
    refused(await patch(id, { rewardValue: -1 }), 400, 'negative reward');
    refused(await patch(id, { minPurchase: -1 }), 400, 'negative minimum');
    refused(await patch(id, { startDate: '2026-12-31', endDate: '2026-01-01' }), 400, 'end before start', /end date/);
    refused(await patch(id, { startDate: 'tomorrow' }), 400, 'bad date');
    refused(await patch(id, { usageLimit: 0 }), 400, 'usage limit 0');
    refused(await patch(id, { usageLimit: 1.5 }), 400, 'usage limit 1.5');
    refused(await patch(id, { perCustomerLimit: -2 }), 400, 'per-customer limit -2');
    refused(await patch(id, { usageLimit: 1_000_001 }), 400, 'usage limit beyond the cap');
    refused(await patch(id, { promoCode: undefined }), 400, 'a voucher needs a code', /needs a code/);
    refused(await patch(id, { promoCode: 'WITH SPACE' }), 400, 'code with a space');
    refused(await patch(id, { programType: 'LOYALTY_CARD', promoCode: undefined }), 400, 'a card cannot be made here', /Point of Sale/);
    refused(await patch(id, { rewardType: 'POINTS' }), 400, 'points rewards belong to the POS', /Point of Sale/);
    refused(await patch('00000000-0000-4000-8000-000000000000', {}), 404, 'unknown program');

    // codes: unique per company whatever the case, a code of its own program is free, another program's is not
    refused(await patch(second.data.id, { name: `P2-Other ${TAG}`, promoCode: code.toLowerCase() }), 409, 'the code of another program, other letter case', /already used/);
    refused(await patch(second.data.id, { name: `P2-Other ${TAG}`, promoCode: code }), 409, 'the code of another program');
    ok(await patch(second.data.id, { name: `P2-Other ${TAG}`, promoCode: `${code}C` }), 'a free code');
    // "_" is a literal in a code, not a wildcard: P2X_Y does not collide with P2XAY
    ok(await make({ name: `P2-Wild1 ${TAG}`, promoCode: `W${TAG}A_B` }), 'code with an underscore');
    ok(await make({ name: `P2-Wild2 ${TAG}`, promoCode: `W${TAG}AXB` }), 'a code that only matches the underscore as a wildcard');

    // a promotion may have no code; PROMOTION <-> COUPON is allowed
    const promo = await make({ name: `P2-Promo ${TAG}`, programType: 'PROMOTION', promoCode: undefined });
    ok(promo, 'a code-less promotion (inactive)');
    ok(await patch(promo.data.id, { name: `P2-Promo ${TAG}`, programType: 'COUPON', promoCode: `${code}D` }), 'a promotion becomes a voucher');

    // permissions: the employee can neither see nor write; replacing needs the POS configuration permission too
    // the employee works in another company: a program of this one is invisible (404), or the read permission is missing (403)
    assert.ok([403, 404].includes((await api('GET', `/sales/loyalty-programs/${id}`, { token: ctx.staff })).status), 'staff GET');
    refused(await patch(id, {}, ctx.staff), 403, 'staff PATCH');
    refused(await api('DELETE', `/sales/loyalty-programs/${id}`, { token: ctx.staff }), 403, 'staff DELETE');

    // an unused program can be deleted
    const spare = await make({ name: `P2-Spare ${TAG}`, promoCode: `${code}S` });
    ok(await api('DELETE', `/sales/loyalty-programs/${spare.data.id}`, A()), 'an unused program is deleted');
    refused(await api('GET', `/sales/loyalty-programs/${spare.data.id}`, A()), 404, 'deleted program');
  });

  await t.test('U43. A program applied on a sales order stays usable after it is edited', async () => {
    const uoms = (await api('GET', '/uom', A())).data;
    const pcs = uoms.find((u) => u.symbol === 'pcs');
    const product = track('/products', await api('POST', '/products', { ...A(), body: { name: `P2-Product ${TAG}`, internalReference: `P2-${TAG}`, productType: 'GOODS', baseUomId: pcs.id, salePrice: 100000, purchasePrice: 50000 } }));
    ok(product, 'product');
    const customerId = (await api('GET', '/contacts?limit=5', A())).data.data[0].id;
    const code = `P2ORD${TAG}`;
    const program = track('/sales/loyalty-programs', await api('POST', '/sales/loyalty-programs', { ...A(), body: { name: `P2-Order promo ${TAG}`, programType: 'COUPON', rewardType: 'PERCENT', rewardValue: 10, minPurchase: 0, promoCode: code, isActive: true } }));
    ok(program, 'active voucher');
    const order = track('/sales/orders', await api('POST', '/sales/orders', { ...A(), body: { customerId, lines: [{ productId: product.data.id, quantity: 2, uomId: pcs.id, unitPrice: 100000 }] } }));
    ok(order, 'draft quotation');
    const applied = await api('POST', `/sales/orders/${order.data.id}/promo-code`, { ...A(), body: { code } });
    ok(applied, 'apply the code');
    const before = Number(applied.data.totalAmount);
    assert.ok(before < 200000, `the reward discounted the order (${before})`);
    // editing the program changes only what is applied from now on
    ok(await api('PATCH', `/sales/loyalty-programs/${program.data.id}`, { ...A(), body: { name: `P2-Order promo ${TAG}`, programType: 'COUPON', rewardType: 'PERCENT', rewardValue: 50, minPurchase: 0, promoCode: code, isActive: true } }), 'edit the applied program');
    const reread = await api('GET', `/sales/orders/${order.data.id}`, A());
    ok(reread, 'the order still opens');
    assert.equal(Number(reread.data.totalAmount), before, 'the discount already on the order is not recomputed by merely opening it');
    // it is part of the order's history now: deletion is refused with the reason, deactivating is the way out
    const del = await api('DELETE', `/sales/loyalty-programs/${program.data.id}`, A());
    refused(del, 400, 'in use', /Deactivate it instead/);
    ok(await api('PATCH', `/sales/loyalty-programs/${program.data.id}`, { ...A(), body: { name: `P2-Order promo ${TAG}`, programType: 'COUPON', rewardType: 'PERCENT', rewardValue: 50, minPurchase: 0, promoCode: code, isActive: false } }), 'deactivate');
  });

  // C7: one entry per entity: how to create, rename and what the name looks like
  const entities = [
    { label: 'Sales team', path: '/sales-teams', create: (name) => ({ name }), update: 'PATCH', patchBody: (name) => ({ name }) },
    { label: 'Tag', path: '/tags', create: (name) => ({ name }), update: 'PATCH', patchBody: (name) => ({ name }), short: true },
    { label: 'Subscription plan', path: '/sales/subscriptions/plans', create: (name) => ({ name, billingPeriodValue: 1, billingPeriodUnit: 'MONTH' }), update: 'PATCH', patchBody: (name) => ({ name }) },
    { label: 'Close reason', path: '/sales/subscriptions/close-reasons', create: (name) => ({ name }), update: 'PATCH', patchBody: (name) => ({ name }) },
    { label: 'Quotation template', path: '/sales/quotation-templates', create: (name) => ({ name }), update: 'PUT', patchBody: (name) => ({ name }) },
    { label: 'Payment term', path: '/payment-terms', create: (name) => ({ name, lines: [{ valueType: 'BALANCE', value: 100, days: 0 }] }), update: 'PATCH', patchBody: (name) => ({ name }) },
  ];
  for (const e of entities) {
    await t.test(`C7. ${e.label}: a name differing only by letter case or spaces is a duplicate`, async () => {
      const base = e.short ? `P2-${TAG}` : `P2-${e.label} ${TAG}`;
      const make = async (name) => track(e.path, await api('POST', e.path, { ...A(), body: e.create(name) }));
      const rename = (id, name) => api(e.update, `${e.path}/${id}`, { ...A(), body: e.patchBody(name) });

      const one = await make(base);
      ok(one, 'first');
      refused(await make(base), 409, 'exact duplicate', /already exists/);
      refused(await make(base.toLowerCase()), 409, 'lower case', /already exists/);
      refused(await make(base.toUpperCase()), 409, 'upper case', /already exists/);
      refused(await make(`  ${base.toLowerCase()}  `), 409, 'lower case with spaces', /already exists/);

      const two = await make(`${base}-2`);
      ok(two, 'a different name');
      refused(await rename(two.data.id, base.toUpperCase()), 409, 'rename into another one by letter case', /already exists/);
      refused(await rename(two.data.id, `  ${base.toLowerCase()} `), 409, 'rename into another one, trimmed', /already exists/);
      ok(await rename(one.data.id, base.toUpperCase()), 'a record may change the letter case of its own name');
      ok(await rename(one.data.id, base), 'and back');

      // "_" and "%" are literal characters of a name, not wildcards of the comparison
      const under = await make(`${base} a_b`);
      ok(under, 'a name with an underscore');
      ok(await make(`${base} aXb`), 'a name that only matches the underscore as a wildcard');
      refused(await make(`${base} A_B`), 409, 'the underscore name in other case');
      ok(await make(`${base} 100%`), 'a name with a percent sign');
      ok(await make(`${base} 100x`), 'a name that only matches the percent sign as a wildcard');

      // parallel creates of the same name keep exactly one
      const racing = `${base}-race`;
      const rs = await Promise.all([racing, racing.toUpperCase(), racing.toLowerCase(), ` ${racing}`].map((n) => api('POST', e.path, { ...A(), body: e.create(n) })));
      rs.forEach((r) => track(e.path, r));
      assert.equal(rs.filter((r) => r.status === 201).length, 1, `one of four parallel creates wins: ${rs.map((r) => r.status)}`);
      assert.ok(rs.every((r) => r.status === 201 || r.status === 409), `no 500: ${rs.map((r) => r.status)}`);
    });
  }

  await t.test('C7. Price lists: the same rule, with literal wildcards', async () => {
    const create = (name) => api('POST', '/retail/price-lists', { ...A(), body: { name, isActive: false, priority: 1, items: [] } });
    const probe = await create(`P2-PL ${TAG}`);
    if (probe.status === 403 || probe.status === 404) return t.skip('the Retail module is not installed here');
    ok(probe, 'first price list');
    ctx.deactivate.push(probe.data.id);
    refused(await create(`p2-pl ${TAG}`), 409, 'lower case', /already exists/);
    const under = await create(`P2-PL ${TAG} a_b`);
    ok(under, 'underscore');
    ctx.deactivate.push(under.data.id);
    const wild = await create(`P2-PL ${TAG} aXb`);
    ok(wild, 'a name that only matches the underscore as a wildcard');
    ctx.deactivate.push(wild.data.id);
  });
});
