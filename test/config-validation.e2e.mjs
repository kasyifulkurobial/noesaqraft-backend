// Sales > Configuration and price lists: oversized or malformed input is a 4xx with a clear message (never a 500),
// quotation templates and payment terms cannot be saved incomplete, price lists take quantity tiers, promo codes are unique.
//   API_URL=http://localhost:4111/api/v1 node --test test/config-validation.e2e.mjs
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
const bad = (r, m, pattern) => {
  assert.equal(r.status, 400, `${m}: expected 400, got ${r.status} ${JSON.stringify(r.data)}`);
  if (pattern) assert.match(msg(r), pattern, `${m}: message "${msg(r)}"`);
};

test('Configuration and price list validation', async (t) => {
  const TAG = Date.now().toString(36).slice(-6).toUpperCase();
  const ctx = { cleanup: [], lists: [], retailInstalledHere: false };
  const A = () => ({ token: ctx.admin });
  const track = (path, r) => { if (r.status === 201 || r.status === 200) ctx.cleanup.push(`${path}/${r.data.id}`); return r; };

  t.after(async () => {
    for (const path of ctx.cleanup.reverse()) await api('DELETE', path, A());
    for (const id of ctx.lists) {
      const l = await api('GET', `/retail/price-lists/${id}`, A());
      if (l.status === 200) {
        await api('PUT', `/retail/price-lists/${id}`, { ...A(), body: { name: l.data.name, priority: l.data.priority, startDate: l.data.startDate, endDate: l.data.endDate, isActive: false, version: l.data.version, items: [] } });
      }
    }
    if (ctx.product) await api('DELETE', `/products/${ctx.product.id}`, A());
    if (ctx.retailInstalledHere) await api('POST', '/modules/retail/disable', { ...A(), body: {} });
  });

  await t.test('setup', async () => {
    ctx.admin = (await api('POST', '/auth/login', { body: { email: 'admin@nusa.erp', password: 'Admin123!' } })).data.token;
    // The price list tests need Retail: installed for this run only, like the umkm suite
    ctx.retailInstalledHere = (await api('POST', '/modules/retail/install', { ...A(), body: {} })).status < 300;
    ctx.staff = (await api('POST', '/auth/login', { body: { email: 'staff@nusa.erp', password: 'Staff123!' } })).data.token;
    const uoms = (await api('GET', '/uom', A())).data;
    ctx.pcs = uoms.find((u) => u.symbol === 'pcs');
    ctx.hour = uoms.find((u) => u.symbol === 'hour');
    const product = await api('POST', '/products', { ...A(), body: { name: `Config Product ${TAG}`, internalReference: `CFG-${TAG}`, productType: 'GOODS', baseUomId: ctx.pcs.id, salePrice: 1000, purchasePrice: 500 } });
    ok(product, 'product');
    ctx.product = product.data;
    ctx.customerId = (await api('GET', '/contacts?limit=5', A())).data.data[0].id;
  });

  await t.test('C1. Sales teams: long name, bad target and bad sequence are 400', async () => {
    bad(await api('POST', '/sales-teams', { ...A(), body: { name: 'a'.repeat(121) } }), 'name 121', /at most 120/);
    bad(await api('POST', '/sales-teams', { ...A(), body: { name: '   ' } }), 'blank name', /required/);
    bad(await api('POST', '/sales-teams', { ...A(), body: { name: `T-${TAG}`, invoicingTarget: -5 } }), 'negative target', /negative/);
    bad(await api('POST', '/sales-teams', { ...A(), body: { name: `T-${TAG}`, invoicingTarget: 99999999999999999 } }), 'target beyond the column', /too large/);
    bad(await api('POST', '/sales-teams', { ...A(), body: { name: `T-${TAG}`, invoicingTarget: 'abc' } }), 'target not a number');
    bad(await api('POST', '/sales-teams', { ...A(), body: { name: `T-${TAG}`, sequence: -1 } }), 'negative sequence', /negative/);
    bad(await api('POST', '/sales-teams', { ...A(), body: { name: `T-${TAG}`, sequence: 3_000_000_000 } }), 'sequence beyond Int');
    bad(await api('POST', '/sales-teams', { ...A(), body: { name: `T-${TAG}`, leaderId: 'not-a-uuid' } }), 'bad leader id');
    const long = track('/sales-teams', await api('POST', '/sales-teams', { ...A(), body: { name: `${TAG}${'b'.repeat(114)}`, invoicingTarget: 9_999_999_999_999.99, sequence: 0 } }));
    ok(long, 'a 120 character name and the largest target are accepted');
    const team = track('/sales-teams', await api('POST', '/sales-teams', { ...A(), body: { name: `  Tim ${TAG}  `, invoicingTarget: '2500000.50', sequence: 5 } }));
    ok(team, 'a normal team (numeric string target)');
    assert.equal(team.data.name, `Tim ${TAG}`, 'the name is trimmed');
    assert.equal(team.data.invoicingTarget, '2500000.50');
    bad(await api('PATCH', `/sales-teams/${team.data.id}`, { ...A(), body: { name: 'a'.repeat(121) } }), 'update name 121');
    bad(await api('PATCH', `/sales-teams/${team.data.id}`, { ...A(), body: { invoicingTarget: -1 } }), 'update negative target');
    bad(await api('PATCH', `/sales-teams/${team.data.id}`, { ...A(), body: { invoicingTarget: 1e17 } }), 'update huge target');
    bad(await api('PATCH', `/sales-teams/${team.data.id}`, { ...A(), body: { sequence: -3 } }), 'update negative sequence');
    ok(await api('PATCH', `/sales-teams/${team.data.id}`, { ...A(), body: { invoicingTarget: 0, sequence: 7 } }), 'a valid update');
    assert.equal((await api('POST', '/sales-teams', { ...A(), body: { name: `Tim ${TAG}` } })).status, 409, 'a duplicate name is still a 409');
  });

  await t.test('C1. Tags: name length and colour format', async () => {
    bad(await api('POST', '/tags', { ...A(), body: { name: 'a'.repeat(51) } }), 'name 51 (column is 50)', /at most 50/);
    bad(await api('POST', '/tags', { ...A(), body: { name: 'a'.repeat(300) } }), 'name 300');
    bad(await api('POST', '/tags', { ...A(), body: { name: `Tag ${TAG}`, colorHex: 'red' } }), 'colour name', /hex/);
    bad(await api('POST', '/tags', { ...A(), body: { name: `Tag ${TAG}`, colorHex: '#fff;background:url(x)' } }), 'colour injection');
    bad(await api('POST', '/tags', { ...A(), body: { name: `Tag ${TAG}`, colorHex: '#12345' } }), 'short hex');
    bad(await api('POST', '/tags', { ...A(), body: { name: `Tag ${TAG}`, colorHex: '#1664C0FF' } }), 'hex with alpha');
    bad(await api('POST', '/tags', { ...A(), body: { name: '  ' } }), 'blank name');
    const withColor = track('/tags', await api('POST', '/tags', { ...A(), body: { name: `Tag ${TAG}`, colorHex: '#1664C0' } }));
    ok(withColor, 'valid colour');
    const noColor = track('/tags', await api('POST', '/tags', { ...A(), body: { name: `Tag2 ${TAG}`, colorHex: null } }));
    ok(noColor, 'null colour is allowed');
    assert.equal(noColor.data.colorHex, null);
    const maxName = track('/tags', await api('POST', '/tags', { ...A(), body: { name: `${TAG}${'c'.repeat(44)}` } }));
    ok(maxName, 'a 50 character name');
    bad(await api('PATCH', `/tags/${withColor.data.id}`, { ...A(), body: { colorHex: 'red' } }), 'update colour');
    bad(await api('PATCH', `/tags/${withColor.data.id}`, { ...A(), body: { name: 'x'.repeat(51) } }), 'update name');
    ok(await api('PATCH', `/tags/${withColor.data.id}`, { ...A(), body: { colorHex: '#00aa11' } }), 'update to a valid colour');
    assert.equal((await api('POST', '/tags', { ...A(), body: { name: `Tag ${TAG}` } })).status, 409);
  });

  await t.test('C1/C2. Quotation templates: limits, validity and no blank lines', async () => {
    const tpl = (over = {}) => ({ name: `Tpl ${TAG}`, ...over });
    const line = (over = {}) => ({ lineType: 'PRODUCT', productId: ctx.product.id, name: 'Config Product', quantity: 1, ...over });
    bad(await api('POST', '/sales/quotation-templates', { ...A(), body: tpl({ name: 'a'.repeat(151) }) }), 'name 151', /at most 150/);
    bad(await api('POST', '/sales/quotation-templates', { ...A(), body: tpl({ name: '   ' }) }), 'blank name');
    for (const days of [0, -1, 3651, 99999999999, 1.5]) bad(await api('POST', '/sales/quotation-templates', { ...A(), body: tpl({ validityDays: days }) }), `validity ${days}`);
    bad(await api('POST', '/sales/quotation-templates', { ...A(), body: tpl({ validityDays: 99999999999 }) }), 'validity 99999999999', /at most 3650/);
    bad(await api('POST', '/sales/quotation-templates', { ...A(), body: tpl({ lines: [line({ name: 'n'.repeat(256) })] }) }), 'line name 256');
    bad(await api('POST', '/sales/quotation-templates', { ...A(), body: tpl({ lines: [line({ quantity: 1e15 })] }) }), 'line quantity beyond the column');
    bad(await api('POST', '/sales/quotation-templates', { ...A(), body: tpl({ lines: [line({ discountPercent: 101 })] }) }), 'line discount 101');

    // C2: blank lines
    bad(await api('POST', '/sales/quotation-templates', { ...A(), body: tpl({ lines: [line(), { lineType: 'PRODUCT', name: 'No product' }] }) }), 'product line without a product', /Choose a product for line 2/);
    bad(await api('POST', '/sales/quotation-templates', { ...A(), body: tpl({ lines: [{ name: 'No type no product' }] }) }), 'a line without type defaults to PRODUCT and needs a product', /Choose a product for line 1/);
    bad(await api('POST', '/sales/quotation-templates', { ...A(), body: tpl({ lines: [{ lineType: 'SECTION', name: '' }] }) }), 'empty section', /needs a description/);
    bad(await api('POST', '/sales/quotation-templates', { ...A(), body: tpl({ lines: [{ lineType: 'SECTION', name: '   ' }] }) }), 'blank section', /needs a description/);
    bad(await api('POST', '/sales/quotation-templates', { ...A(), body: tpl({ lines: [{ lineType: 'NOTE' }] }) }), 'note without text');
    bad(await api('POST', '/sales/quotation-templates', { ...A(), body: tpl({ lines: [line({ name: ' ' })] }) }), 'product line with a blank description', /needs a description/);
    bad(await api('POST', '/sales/quotation-templates', { ...A(), body: tpl({ lines: [line({ uomId: ctx.hour.id })] }) }), 'a unit of another category than the product', /unit category/);

    // positive: sections and notes with text, product lines take the product's unit (not Hour)
    const created = track('/sales/quotation-templates', await api('POST', '/sales/quotation-templates', {
      ...A(),
      body: tpl({ validityDays: 3650, lines: [{ lineType: 'SECTION', name: 'Hardware' }, line(), { lineType: 'NOTE', name: 'Delivery within a week' }] }),
    }));
    ok(created, 'a complete template');
    const full = (await api('GET', `/sales/quotation-templates/${created.data.id}`, A())).data;
    assert.equal(full.validityDays, 3650);
    assert.equal(full.lines.length, 3);
    const productLine = full.lines.find((l) => l.lineType === 'PRODUCT');
    assert.equal(productLine.uomId, ctx.pcs.id, 'the unit comes from the product');
    assert.notEqual(productLine.uomName, 'Hour');

    bad(await api('PUT', `/sales/quotation-templates/${created.data.id}`, { ...A(), body: { lines: [{ lineType: 'PRODUCT', name: 'Blank product' }] } }), 'update with a product line without a product', /Choose a product for line 1/);
    bad(await api('PUT', `/sales/quotation-templates/${created.data.id}`, { ...A(), body: { lines: [{ lineType: 'SECTION', name: ' ' }] } }), 'update with a blank section');
    bad(await api('PUT', `/sales/quotation-templates/${created.data.id}`, { ...A(), body: { validityDays: 0 } }), 'update validity 0');
    assert.equal((await api('GET', `/sales/quotation-templates/${created.data.id}`, A())).data.lines.length, 3, 'a refused update leaves the lines alone');
    ok(await api('PUT', `/sales/quotation-templates/${created.data.id}`, { ...A(), body: { validityDays: 15, lines: [line({ productId: ctx.product.id })] } }), 'a valid update');
    assert.equal((await api('GET', `/sales/quotation-templates/${created.data.id}`, A())).data.lines[0].uomId, ctx.pcs.id);
  });

  await t.test('C1. Payment terms: name and note limits', async () => {
    const lines = [{ valueType: 'BALANCE', value: 100, days: 5 }];
    bad(await api('POST', '/payment-terms', { ...A(), body: { name: 'n'.repeat(121), lines } }), 'name 121');
    bad(await api('POST', '/payment-terms', { ...A(), body: { name: `PT ${TAG}`, note: 'n'.repeat(1001), lines } }), 'note 1001');
    bad(await api('POST', '/payment-terms', { ...A(), body: { name: '   ', lines } }), 'blank name');
    bad(await api('POST', '/payment-terms', { ...A(), body: { name: `PT ${TAG}`, lines: [{ valueType: 'BALANCE', value: 100, days: 99999 }] } }), 'days beyond 3650');
    const max = track('/payment-terms', await api('POST', '/payment-terms', { ...A(), body: { name: `${TAG}${'p'.repeat(114)}`, note: 'n'.repeat(1000), lines } }));
    ok(max, 'a 120 character name and a 1000 character note');
  });

  await t.test('C3. Payment terms: percentages and the Balance line (Odoo _check_lines)', async () => {
    let n = 0;
    const create = (lines) => api('POST', '/payment-terms', { ...A(), body: { name: `PT-${TAG}-${++n}`, lines } });
    const P = (value, days = 0) => ({ valueType: 'PERCENT', value, days });
    const B = (days = 30) => ({ valueType: 'BALANCE', value: 0, days });
    const F = (value) => ({ valueType: 'FIXED', value, days: 0 });

    bad(await create([P(100), P(50)]), '100% + 50%', /150%.*more than 100%/);
    bad(await create([P(40)]), '40% without a Balance line', /40%.*100%/);
    bad(await create([B(0), P(50)]), 'Balance not last', /last line/);
    bad(await create([P(30), B(), B(60)]), 'two Balance lines', /only one Balance/);
    bad(await create([P(101)]), '101%', /between 0 and 100/);
    bad(await create([P(-1), B()]), 'negative percentage');
    bad(await create([P(60), P(41), B()]), 'percentages above 100 with a Balance line', /101%/);
    bad(await create([F(500)]), 'fixed amount without a Balance line', /Balance/);
    bad(await create([P(100), B()]), '100% and a Balance line', /remove the Balance/);
    bad(await create([P(33.33), P(33.33), P(33.33)]), '99.99%', /99.99%/);

    for (const [label, lines] of [
      ['one 100% line', [P(100, 15)]],
      ['two halves', [P(50), P(50, 30)]],
      ['30% + Balance', [P(30), B(45)]],
      ['Balance only', [B(30)]],
      ['fixed + Balance', [F(250000), B()]],
      ['three thirds with Balance', [P(33.33), P(33.33), B(60)]],
    ]) {
      const r = track('/payment-terms', await create(lines));
      ok(r, label);
    }

    const term = track('/payment-terms', await create([P(50), B(30)]));
    ok(term, 'term to update');
    bad(await api('PATCH', `/payment-terms/${term.data.id}`, { ...A(), body: { lines: [P(100), P(50)] } }), 'update to 150%', /more than 100%/);
    bad(await api('PATCH', `/payment-terms/${term.data.id}`, { ...A(), body: { lines: [P(40)] } }), 'update to an incomplete 40%');
    bad(await api('PATCH', `/payment-terms/${term.data.id}`, { ...A(), body: { lines: [B(), P(50)] } }), 'update with Balance first');
    assert.equal((await api('GET', `/payment-terms/${term.data.id}`, A())).data.lines.length, 2, 'a refused update leaves the lines alone');
    ok(await api('PATCH', `/payment-terms/${term.data.id}`, { ...A(), body: { name: `PT-${TAG}-renamed` } }), 'a rename keeps the lines without re-checking them');
    ok(await api('PATCH', `/payment-terms/${term.data.id}`, { ...A(), body: { lines: [P(25), P(25, 10), B(60)] } }), 'a valid update');

    const all = (await api('GET', '/payment-terms?includeInactive=true', A())).data;
    const seeded = all.filter((p) => ['Immediate Payment', '15 Days', '30 Days', 'End of Following Month', '50% Advance, 50% on Delivery'].includes(p.name));
    assert.ok(seeded.length >= 1, 'the seeded terms exist');
    for (const s of seeded) {
      ok(await api('PATCH', `/payment-terms/${s.id}`, { ...A(), body: { lines: s.lines.map((l) => ({ valueType: l.valueType, value: Number(l.value), days: l.days, endOfMonth: l.endOfMonth, sequence: l.sequence })) } }), `the seeded term "${s.name}" is valid as it is`);
    }
  });

  await t.test('C1. Subscription plans and close reasons: limits, trimming, duplicates', async () => {
    const plan = (over = {}) => ({ name: `Plan ${TAG}`, ...over });
    bad(await api('POST', '/sales/subscriptions/plans', { ...A(), body: plan({ name: 'a'.repeat(121) }) }), 'plan name 121', /at most 120/);
    bad(await api('POST', '/sales/subscriptions/plans', { ...A(), body: plan({ name: '   ' }) }), 'blank plan name');
    for (const v of [0, -1, 121, 99999, 1.5]) bad(await api('POST', '/sales/subscriptions/plans', { ...A(), body: plan({ billingPeriodValue: v }) }), `billing period ${v}`);
    bad(await api('POST', '/sales/subscriptions/plans', { ...A(), body: plan({ billingPeriodValue: 99999 }) }), 'billing period 99999', /at most 120/);
    bad(await api('POST', '/sales/subscriptions/plans', { ...A(), body: plan({ billingPeriodUnit: 'DECADE' }) }), 'bad unit');
    bad(await api('POST', '/sales/subscriptions/plans', { ...A(), body: plan({ autoCloseLimit: -1 }) }), 'negative auto-close limit');
    bad(await api('POST', '/sales/subscriptions/plans', { ...A(), body: plan({ sequence: -1 }) }), 'negative sequence');
    const created = track('/sales/subscriptions/plans', await api('POST', '/sales/subscriptions/plans', { ...A(), body: plan({ name: `  Plan ${TAG}  `, billingPeriodValue: 120, billingPeriodUnit: 'MONTH' }) }));
    ok(created, 'a valid plan (period 120)');
    assert.equal(created.data.name, `Plan ${TAG}`, 'the name is trimmed');
    assert.equal((await api('POST', '/sales/subscriptions/plans', { ...A(), body: plan() })).status, 409, 'duplicate plan');
    const other = track('/sales/subscriptions/plans', await api('POST', '/sales/subscriptions/plans', { ...A(), body: plan({ name: `Plan2 ${TAG}` }) }));
    ok(other, 'second plan');
    assert.equal((await api('PATCH', `/sales/subscriptions/plans/${other.data.id}`, { ...A(), body: { name: `Plan ${TAG}` } })).status, 409, 'renaming onto an existing plan is a 409, not a 500');
    bad(await api('PATCH', `/sales/subscriptions/plans/${other.data.id}`, { ...A(), body: { billingPeriodValue: 500 } }), 'update billing period');
    bad(await api('PATCH', `/sales/subscriptions/plans/${other.data.id}`, { ...A(), body: { name: 'z'.repeat(121) } }), 'update name');
    ok(await api('PATCH', `/sales/subscriptions/plans/${other.data.id}`, { ...A(), body: { billingPeriodValue: 3, billingPeriodUnit: 'YEAR' } }), 'valid update');

    const reason = (over = {}) => ({ name: `Reason ${TAG}`, ...over });
    bad(await api('POST', '/sales/subscriptions/close-reasons', { ...A(), body: reason({ name: 'r'.repeat(151) }) }), 'reason 151', /at most 150/);
    bad(await api('POST', '/sales/subscriptions/close-reasons', { ...A(), body: reason({ name: '  ' }) }), 'blank reason');
    bad(await api('POST', '/sales/subscriptions/close-reasons', { ...A(), body: reason({ sequence: -1 }) }), 'negative sequence');
    const r1 = track('/sales/subscriptions/close-reasons', await api('POST', '/sales/subscriptions/close-reasons', { ...A(), body: reason({ name: `  Reason ${TAG}` }) }));
    ok(r1, 'a valid reason');
    assert.equal(r1.data.name, `Reason ${TAG}`);
    assert.equal((await api('POST', '/sales/subscriptions/close-reasons', { ...A(), body: reason() })).status, 409, 'duplicate reason');
    const r2 = track('/sales/subscriptions/close-reasons', await api('POST', '/sales/subscriptions/close-reasons', { ...A(), body: reason({ name: `Reason2 ${TAG}` }) }));
    ok(r2, 'second reason');
    assert.equal((await api('PATCH', `/sales/subscriptions/close-reasons/${r2.data.id}`, { ...A(), body: { name: `Reason ${TAG}` } })).status, 409, 'renaming onto an existing reason is a 409');
    bad(await api('PATCH', `/sales/subscriptions/close-reasons/${r2.data.id}`, { ...A(), body: { name: 'r'.repeat(151) } }), 'update name 151');
  });

  await t.test('U37. A duplicate price list name is a 409 on create and on update', async () => {
    const priorities = new Set((await api('GET', '/retail/price-lists', A())).data.filter((l) => l.isActive).map((l) => l.priority));
    let priority = 700;
    const nextPriority = () => { while (priorities.has(priority)) priority += 1; priorities.add(priority); return priority; };
    ctx.nextPriority = nextPriority;
    const create = (body) => api('POST', '/retail/price-lists', { ...A(), body: { isActive: false, priority: 1, items: [], ...body } });
    const first = await create({ name: `PL ${TAG}` });
    ok(first, 'first list');
    ctx.lists.push(first.data.id);
    const dup = await create({ name: `PL ${TAG}` });
    assert.equal(dup.status, 409, `duplicate: ${JSON.stringify(dup.data)}`);
    assert.match(msg(dup), new RegExp(`Price list "PL ${TAG}" already exists`));
    assert.equal((await create({ name: `pl ${TAG.toLowerCase()}` })).status, 409, 'the name is compared without letter case');
    assert.equal((await create({ name: `  PL ${TAG}  ` })).status, 409, 'and without the surrounding spaces');
    const second = await create({ name: `PL2 ${TAG}` });
    ok(second, 'second list');
    ctx.lists.push(second.data.id);
    const rename = await api('PUT', `/retail/price-lists/${second.data.id}`, { ...A(), body: { name: `PL ${TAG}`, priority: 1, isActive: false, version: second.data.version, items: [] } });
    assert.equal(rename.status, 409, `rename onto another list: ${JSON.stringify(rename.data)}`);
    const keep = await api('PUT', `/retail/price-lists/${second.data.id}`, { ...A(), body: { name: `PL2 ${TAG}`, priority: 1, isActive: false, version: second.data.version, items: [] } });
    ok(keep, 'saving a list under its own name is not a duplicate');
    bad(await create({ name: 'n'.repeat(121) }), 'name 121');
    bad(await create({ name: ' a ' }), 'name of one character after trimming');
  });

  await t.test('U36. A product can have several quantity tiers; the same (product, minimum quantity) is a 400', async () => {
    const priority = ctx.nextPriority();
    const tiers = [
      { productId: ctx.product.id, minQuantity: 1, fixedPrice: 900 },
      { productId: ctx.product.id, minQuantity: 10, fixedPrice: 800 },
      { productId: ctx.product.id, minQuantity: 50, fixedPrice: 600 },
    ];
    const body = (items, over = {}) => ({ name: `Tier ${TAG} ${Math.random().toString(36).slice(2, 6)}`, priority, isActive: false, items, ...over });
    bad(await api('POST', '/retail/price-lists', { ...A(), body: body([...tiers, { productId: ctx.product.id, minQuantity: 10, discountPercent: 5 }]) }), 'same product and minimum quantity', /same minimum quantity/);
    bad(await api('POST', '/retail/price-lists', { ...A(), body: body([{ productId: ctx.product.id, fixedPrice: 1 }, { productId: ctx.product.id, minQuantity: 1, fixedPrice: 2 }]) }), 'a missing minimum quantity counts as 1', /same minimum quantity/);
    bad(await api('POST', '/retail/price-lists', { ...A(), body: body([{ productId: ctx.product.id, minQuantity: 0, fixedPrice: 1 }]) }), 'minimum quantity 0');
    bad(await api('POST', '/retail/price-lists', { ...A(), body: body([{ productId: ctx.product.id, minQuantity: 1e12, fixedPrice: 1 }]) }), 'minimum quantity beyond the column');
    bad(await api('POST', '/retail/price-lists', { ...A(), body: body([{ productId: ctx.product.id, minQuantity: 1, fixedPrice: 1e15 }]) }), 'fixed price beyond the column');
    bad(await api('POST', '/retail/price-lists', { ...A(), body: body([{ minQuantity: 1, fixedPrice: 1 }]) }), 'a line without a product', /one product or one template/);

    const active = await api('POST', '/retail/price-lists', { ...A(), body: body(tiers, { name: `Tier ${TAG}`, isActive: true }) });
    ok(active, 'three tiers of one product');
    ctx.lists.push(active.data.id);
    const read = (await api('GET', `/retail/price-lists/${active.data.id}`, A())).data;
    assert.deepEqual(read.items.map((i) => [i.minQuantity, i.fixedPrice]).sort((a, b) => a[0] - b[0]), [[1, '900.00'], [10, '800.00'], [50, '600.00']]);

    const update = await api('PUT', `/retail/price-lists/${active.data.id}`, { ...A(), body: { name: `Tier ${TAG}`, priority, isActive: true, version: read.version, items: [...tiers, { productId: ctx.product.id, minQuantity: 200, discountPercent: 50 }] } });
    ok(update, 'a fourth tier by update');
    assert.equal(update.data.items.length, 4);
    bad(await api('PUT', `/retail/price-lists/${active.data.id}`, { ...A(), body: { name: `Tier ${TAG}`, priority, isActive: true, version: update.data.version, items: [tiers[0], tiers[0]] } }), 'duplicate tier on update', /same minimum quantity/);

    // Sales picks the tier the ordered quantity reaches
    const price = async (quantity) => {
      const order = await api('POST', '/sales/orders', { ...A(), body: { customerId: ctx.customerId, priceListId: active.data.id, lines: [{ lineType: 'PRODUCT', productId: ctx.product.id, uomId: ctx.pcs.id, quantity }] } });
      ok(order, `quotation of ${quantity}`);
      return Number(order.data.lines[0].unitPrice);
    };
    assert.equal(await price(1), 900);
    assert.equal(await price(9), 900);
    assert.equal(await price(10), 800);
    assert.equal(await price(49), 800);
    assert.equal(await price(50), 600);
  });

  await t.test('U42/U41. Discount & Loyalty: promo code rules', async () => {
    const code = `CFG${TAG}`;
    const program = (over = {}) => ({ name: `Promo ${TAG}`, programType: 'COUPON', rewardType: 'PERCENT', rewardValue: 10, minPurchase: 0, promoCode: code, ...over });
    const make = async (body) => {
      const r = await api('POST', '/sales/loyalty-programs', { ...A(), body });
      if (r.status === 201) ctx.cleanup.push(`/sales/loyalty-programs/${r.data.id}`);
      return r;
    };
    bad(await make(program({ promoCode: undefined })), 'a voucher without a code', /needs a code/);
    bad(await make(program({ promoCode: '   ' })), 'a voucher with a blank code', /needs a code/);
    bad(await make(program({ promoCode: 'WITH SPACE' })), 'code with a space', /letters, digits/);
    bad(await make(program({ promoCode: 'A/B' })), 'code with a slash', /letters, digits/);
    bad(await make(program({ promoCode: 'x'.repeat(51) })), 'code of 51 characters');
    bad(await make(program({ promoCode: 'CODE_OK', programType: 'LOYALTY_CARD' })), 'a loyalty card has no code', /no code/);
    bad(await make(program({ promoCode: `NEG${TAG}`, rewardValue: 150 })), 'a 150% reward', /more than 100/);
    bad(await make(program({ promoCode: `NEG${TAG}`, rewardValue: -1 })), 'a negative reward');
    bad(await make(program({ promoCode: `NEG${TAG}`, rewardValue: 1e14, rewardType: 'FIXED' })), 'a reward beyond the column');
    bad(await make(program({ promoCode: `NEG${TAG}`, name: 'n'.repeat(201) })), 'name 201');
    bad(await make(program({ promoCode: `NEG${TAG}`, name: '  ' })), 'blank name');
    bad(await make(program({ promoCode: `NEG${TAG}`, startDate: '2026-12-31', endDate: '2026-01-01' })), 'end before start');

    const created = await make(program({ promoCode: `  ${code.toLowerCase()}  ` }));
    ok(created, 'a valid voucher (trimmed and stored in upper case)');
    assert.equal(created.data.promoCode, code);
    const same = await make(program());
    assert.equal(same.status, 409, `same code: ${JSON.stringify(same.data)}`);
    assert.match(msg(same), /already used/);
    assert.equal((await make(program({ promoCode: code.toLowerCase(), name: 'Another name' }))).status, 409, 'the code is compared without letter case');
    assert.equal((await make(program({ programType: 'PROMOTION', promoCode: code }))).status, 409, 'a promotion cannot take the code of a voucher either');
    const hundred = await make(program({ promoCode: `H${code}`, rewardValue: 100 }));
    ok(hundred, '100% is allowed');
    const promo = await make({ name: `Plain ${TAG}`, programType: 'PROMOTION', rewardType: 'FIXED', rewardValue: 5000, minPurchase: 0 });
    ok(promo, 'a promotion needs no code');
    assert.equal(promo.data.promoCode, null);

    // a concurrent pair of the same new code creates only one program
    const racing = `RACE${TAG}`;
    const rs = await Promise.all([1, 2, 3, 4].map(() => make(program({ promoCode: racing }))));
    assert.equal(rs.filter((r) => r.status === 201).length, 1, `exactly one of four parallel creates wins: ${rs.map((r) => r.status)}`);
    assert.ok(rs.every((r) => r.status === 201 || r.status === 409));

    assert.equal((await api('POST', '/sales/loyalty-programs', { token: ctx.staff, body: program({ promoCode: `STAFF${TAG}` }) })).status, 403, 'an employee cannot create programs');
  });
});
