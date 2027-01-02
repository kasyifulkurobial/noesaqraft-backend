// The walk over routing rules: where goods come from (pull) and where they go on to (push).
//
//   pnpm build && node --test test/stock-route-engine.unit.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import engine from '../dist/modules/inventory/route-engine.js';

const { planSupply, pushRuleFrom, stepRules, systemRules } = engine;
const standard = [{ type: 'DELIVERY', from: 'stock', to: 'customer', label: '' }];
const parents = new Map([['stock', null], ['shelf', 'stock'], ['back', null], ['shop', 'stock']]);
const pull = (from, to, supply = 'STOCK', extra = {}) => ({ routeId: 'r', action: 'PULL', from, to, supply, ...extra });
const buy = (to) => ({ routeId: 'r', action: 'BUY', from: null, to, supply: 'STOCK' });
const push = (from, to, extra = {}) => ({ routeId: 'r', action: 'PUSH', from, to, supply: 'STOCK', ...extra });
const plan = (...sources) => planSupply({ customer: 'customer', warehouseId: 'w', sources: [...sources, stepRules(standard)], standard, parents });

test('without rules of its own a product takes the standard steps', () => {
  assert.deepEqual([plan().key, plan().action], [null, null]);
});

test('an order rule goes on to where the goods come from, a stock rule stops', () => {
  const ordered = plan([pull('stock', 'customer', 'ORDER'), buy('stock')]);
  assert.deepEqual([ordered.action, ordered.waits, ordered.key], ['BUY', true, null], 'the same documents, but bought');
  const longer = plan([pull('stock', 'customer', 'ORDER'), pull('back', 'stock')]);
  assert.deepEqual(longer.steps.map((s) => [s.type, s.from, s.to]), [['INTERNAL_TRANSFER', 'back', 'stock'], ['DELIVERY', 'stock', 'customer']]);
  assert.ok(longer.key);
  assert.equal(plan([pull('stock', 'customer', 'STOCK_ELSE_ORDER'), buy('stock')]).waits, false);
});

test('the rules of the more important source win, and a rule of another warehouse does not count', () => {
  const sale = [pull('back', 'customer')];
  const product = [pull('stock', 'customer', 'ORDER'), buy('stock')];
  assert.equal(plan(sale, product).steps[0].from, 'back');
  assert.equal(plan([pull('back', 'customer', 'STOCK', { warehouseId: 'other' })]).key, null);
});

test('what cannot be supplied says why', () => {
  assert.match(plan([pull('stock', 'customer', 'ORDER')]).error, /no rule brings it to stock/);
  assert.match(plan([pull('stock', 'customer', 'ORDER'), pull('back', 'stock', 'ORDER'), pull('stock', 'back', 'ORDER')]).error, /circle/);
});

test('push rules look from a shelf up, and never send goods where they already are', () => {
  assert.equal(pushRuleFrom('shelf', [[push('stock', 'back')]], parents, 'w')?.to, 'back');
  assert.equal(pushRuleFrom('shop', [[push('stock', 'shop')]], parents, 'w'), null);
  assert.equal(pushRuleFrom('shelf', [[push('shelf', 'stock')]], parents, 'w')?.to, 'stock');
});

test('a warehouse without input and output cross-docks through its stock', () => {
  const wh = { id: 'w', code: 'W', stockLocationId: 'stock', inputLocationId: null, qualityLocationId: null, packingLocationId: null, outputLocationId: null, receptionSteps: 'one_step', deliverySteps: 'ship_only', resupplyFromIds: [] };
  const rules = systemRules({ id: 'x', systemKey: 'CROSS_DOCK' }, wh, { customer: 'customer', transit: 't', stockOf: new Map() });
  assert.deepEqual(rules.map((r) => [r.action, r.from, r.to]), [['PULL', 'stock', 'customer'], ['BUY', null, 'stock']]);
});
