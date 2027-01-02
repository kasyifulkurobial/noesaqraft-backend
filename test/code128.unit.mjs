// node --test test/code128.unit.mjs  (after `pnpm build`)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { code128, isCode128 } = createRequire(import.meta.url)('../dist/common/pdf/code128.js');

const modules = (text) => code128(text).reduce((a, b) => a + b, 0);

test('Code 128: every symbol is 11 modules wide and the stop is 13', () => {
  assert.equal(modules('AB'), 11 * 4 + 13); // start, A, B, check
  assert.equal(modules('1234'), 11 * 4 + 13, 'set C: two digits in one symbol');
  assert.equal(modules('12345'), 11 * 6 + 13, 'the odd digit is written in set B');
  assert.equal(modules('123'), 11 * 5 + 13, 'too short for set C');
});

test('the published example: PJJ123C has check symbol 55', () => {
  const widths = code128('PJJ123C');
  // 104 + 48*1 + 42*2 + 42*3 + 17*4 + 18*5 + 19*6 + 35*7 = 879; 879 % 103 = 55
  assert.equal(widths.slice(-13, -7).join(''), '311321');
});

test('text a scanner cannot read is no barcode', () => {
  assert.equal(isCode128('Lot-01 a'), true);
  assert.equal(isCode128('Café'), false);
  assert.equal(isCode128(''), false);
});
