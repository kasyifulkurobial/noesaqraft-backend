// Run after `npx nest build`: node --test test/inventory-count-schedule.unit.mjs  (no API or database needed)
import test from 'node:test';
import assert from 'node:assert/strict';
import schedule from '../dist/modules/inventory/count-schedule.js';

const d = (s) => s && new Date(`${s}T00:00:00.000Z`);
const next = (own, today, month = 12, day = 31) => schedule.nextCountDate(d(own), d(today), { month, day })?.toISOString().slice(0, 10) ?? null;

test('the next count is the earliest of the frequency of the location and the annual count', () => {
  assert.equal(next(null, '2026-05-01'), '2026-12-31');
  assert.equal(next(null, '2026-12-31'), '2027-12-31', 'the day itself rolls over, as in Odoo');
  assert.equal(next('2026-07-31', '2026-05-01'), '2026-07-31');
  assert.equal(next('2026-04-01', '2026-05-01'), '2026-04-01', 'a missed count stays due');
  assert.equal(next('2027-03-01', '2026-05-01'), '2026-12-31');
});

test('the annual count is on the day of the company, or not at all', () => {
  assert.equal(next(null, '2026-05-01', 6, 15), '2026-06-15');
  assert.equal(next(null, '2026-07-01', 6, 15), '2027-06-15');
  assert.equal(next(null, '2026-01-10', 2, 31), '2026-02-28', 'the last day of a short month');
  assert.equal(next(null, '2028-01-10', 2, 31), '2028-02-29');
  assert.equal(next(null, '2026-05-01', null), null);
  assert.equal(next('2026-07-31', '2026-05-01', null), '2026-07-31');
});
