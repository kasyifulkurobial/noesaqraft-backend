/** Widths of the bars and spaces of each Code 128 symbol, by symbol value; 104 starts set B, 105 set C, 106 is the stop */
const SYMBOLS = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112'
).split(' ');
const START_B = 104;
const START_C = 105;
const SWITCH_TO_B = 100;
const STOP = 106;
/** A scanner needs this much white on both sides, in modules */
export const QUIET_ZONE = 10;

/** Whether the text can be a Code 128 barcode at all */
export const isCode128 = (text: string) => /^[\x20-\x7e]+$/.test(text);

/** Code 128 of printable ASCII text: widths in modules, a bar first, then a space, and so on. A number takes set C, two digits per symbol, which makes it a third shorter. */
export function code128(text: string): number[] {
  if (!isCode128(text)) throw new Error('Code 128 set B holds printable ASCII only');
  const setB = (s: string) => Array.from(s, (c) => c.charCodeAt(0) - 32);
  const isNumber = /^\d{4,}$/.test(text);
  const pairs = isNumber ? (text.match(/\d\d/g) ?? []).map(Number) : [];
  const values = isNumber ? [...pairs, ...(text.length % 2 ? [SWITCH_TO_B, ...setB(text.slice(-1))] : [])] : setB(text);
  const start = isNumber ? START_C : START_B;
  const check = values.reduce((sum, v, i) => sum + v * (i + 1), start) % 103;
  return [start, ...values, check, STOP].flatMap((v) => Array.from(SYMBOLS[v]!, Number));
}
