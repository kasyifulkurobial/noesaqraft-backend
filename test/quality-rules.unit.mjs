// When a control point asks for a check, and what a measure means. Runs without a server: node --test test/quality-rules.unit.mjs (after a build)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Prisma } = require('@prisma/client');
const { covers, subjectsOf, drawn, periodStart, quantityToTest, withinTolerance, spread } = require('../dist/modules/inventory/quality-rules.js');
const D = (v) => new Prisma.Decimal(v);
const line = (id, productId, quantity, categoryId = null) => ({ id, productId, categoryId, quantity: D(quantity), uomSymbol: 'box', baseQuantity: D(quantity * 10), baseSymbol: 'pcs' });
const point = (extra = {}) => ({ id: 'P', controlPer: 'PRODUCT', productIds: [], categoryIds: [], ...extra });

test('a point without products covers everything; a product or its category is enough', () => {
  assert.ok(covers(point(), { productId: 'a', categoryId: null }));
  assert.ok(covers(point({ productIds: ['b'], categoryIds: ['c'] }), { productId: 'a', categoryId: 'c' }));
  assert.ok(covers(point({ productIds: ['a'], categoryIds: ['c'] }), { productId: 'a', categoryId: null }));
  assert.ok(!covers(point({ productIds: ['b'] }), { productId: 'a', categoryId: null }));
});

test('one check per document, per product (in base units) or per line', () => {
  const lines = [line('1', 'a', 2), line('2', 'a', 3), line('3', 'b', 1), line('4', 'b', 0)];
  assert.equal(subjectsOf(point({ controlPer: 'OPERATION' }), 'D', lines).length, 1);
  assert.deepEqual(subjectsOf(point(), 'D', lines).map((s) => [s.productId, s.quantity.toString(), s.uomSymbol]), [['a', '50', 'pcs'], ['b', '10', 'pcs']]);
  assert.deepEqual(subjectsOf(point({ controlPer: 'QUANTITY' }), 'D', lines).map((s) => [s.operationLineId, s.quantity.toString(), s.uomSymbol]), [['1', '2', 'box'], ['2', '3', 'box'], ['3', '1', 'box']]);
  assert.equal(subjectsOf(point({ productIds: ['z'], controlPer: 'OPERATION' }), 'D', lines).length, 0);
});

test('randomly: the same check always draws the same, and about the percentage is drawn', () => {
  const keys = Array.from({ length: 4000 }, (_, i) => `P:${i}:`);
  const hits = keys.filter((k) => drawn(25, k));
  assert.deepEqual(keys.filter((k) => drawn(25, k)), hits);
  assert.ok(hits.length > 850 && hits.length < 1150, `${hits.length} of 4000`);
  assert.ok(keys.every((k) => drawn(100, k)) && !keys.some((k) => drawn(0, k)));
});

test('a month before the 31st is the last day of the month before', () => {
  assert.equal(periodStart(1, 'MONTH', new Date('2027-03-31T05:00:00Z')).toISOString().slice(0, 10), '2027-02-28');
  assert.equal(periodStart(2, 'WEEK', new Date('2027-03-31T05:00:00Z')).toISOString().slice(0, 10), '2027-03-17');
  assert.equal(periodStart(1, 'DAY', new Date('2027-01-01T05:00:00Z')).toISOString(), '2026-12-31T05:00:00.000Z');
});

test('part of a lot: whole pieces, never more than there are', () => {
  assert.equal(quantityToTest(D(25), D(10)).toString(), '3');
  assert.equal(quantityToTest(D('0.5'), D(50)).toString(), '0.5');
  assert.equal(quantityToTest(D('2.5'), D(100)).toString(), '2.5');
});

test('the limits themselves are good, and a missing limit does not limit', () => {
  assert.ok(withinTolerance(D(9), D(9), D(11)) && withinTolerance(D(11), D(9), D(11)));
  assert.ok(!withinTolerance(D('8.9999'), D(9), D(11)) && !withinTolerance(D('11.0001'), D(9), D(11)));
  assert.ok(withinTolerance(D(-500), null, D(11)) && withinTolerance(D(0), D(0), null) && !withinTolerance(D(-1), D(0), null));
});

test('average and sample deviation', () => {
  assert.deepEqual(spread([]), { average: null, deviation: null });
  assert.deepEqual(spread([4]), { average: 4, deviation: null });
  const { average, deviation } = spread([2, 4, 4, 4, 5, 5, 7, 9]);
  assert.equal(average, 5);
  assert.ok(Math.abs(deviation - 2.13809) < 1e-4);
});
