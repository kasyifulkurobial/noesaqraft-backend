import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { ZERO } from './inventory.constants';

/** When a control point asks for a check, and what a measured value means. Nothing here reads the database. */

export type ControlPer = 'OPERATION' | 'PRODUCT' | 'QUANTITY';

export interface PointScope {
  id: string;
  controlPer: ControlPer;
  productIds: string[];
  /** With the categories below them */
  categoryIds: string[];
}

export interface CheckLine {
  id: string;
  productId: string;
  categoryId: string | null;
  /** In the unit of the line */
  quantity: Prisma.Decimal;
  uomSymbol: string;
  baseQuantity: Prisma.Decimal;
  baseSymbol: string;
}

/** What one check is about: the whole document, one product on it, or one line of it */
export interface CheckSubject {
  key: string;
  productId: string | null;
  operationLineId: string | null;
  quantity: Prisma.Decimal | null;
  uomSymbol: string | null;
}

export function covers(point: Pick<PointScope, 'productIds' | 'categoryIds'>, product: { productId: string; categoryId: string | null }): boolean {
  if (point.productIds.length === 0 && point.categoryIds.length === 0) return true;
  return point.productIds.includes(product.productId) || (product.categoryId !== null && point.categoryIds.includes(product.categoryId));
}

/** The checks a point asks for on a document with these lines, each with the key that keeps it from being made twice */
export function subjectsOf(point: PointScope, documentId: string, lines: CheckLine[]): CheckSubject[] {
  const mine = lines.filter((l) => covers(point, l));
  if (mine.length === 0) return [];
  const key = (ref: string) => `${point.id}:${documentId}:${ref}`;
  if (point.controlPer === 'OPERATION') return [{ key: key(''), productId: null, operationLineId: null, quantity: null, uomSymbol: null }];
  if (point.controlPer === 'QUANTITY') {
    return mine.filter((l) => l.quantity.gt(0)).map((l) => ({ key: key(l.id), productId: l.productId, operationLineId: l.id, quantity: l.quantity, uomSymbol: l.uomSymbol }));
  }
  const perProduct = new Map<string, CheckSubject>();
  for (const l of mine) {
    const same = perProduct.get(l.productId);
    perProduct.set(l.productId, { key: key(l.productId), productId: l.productId, operationLineId: null, quantity: (same?.quantity ?? ZERO).add(l.baseQuantity), uomSymbol: l.baseSymbol });
  }
  return [...perProduct.values()];
}

/** "Randomly": the same check always draws the same number, so looking at a transfer twice never changes whether it is checked */
export function drawn(percent: number, key: string): boolean {
  return (createHash('sha256').update(key).digest().readUInt32BE(0) / 2 ** 32) * 100 < percent;
}

/** "Periodically": a check made after this moment is recent enough */
export function periodStart(value: number, unit: string, now: Date): Date {
  const start = new Date(now);
  if (unit === 'MONTH') {
    const day = start.getUTCDate();
    start.setUTCMonth(start.getUTCMonth() - value);
    // One month before 31 March is the last day of February, not 3 March
    if (start.getUTCDate() !== day) start.setUTCDate(0);
    return start;
  }
  start.setUTCDate(start.getUTCDate() - value * (unit === 'WEEK' ? 7 : 1));
  return start;
}

/** How many of `quantity` have to be tested: a part of a piece counts as a whole one */
export function quantityToTest(quantity: Prisma.Decimal, percent: Prisma.Decimal): Prisma.Decimal {
  if (percent.gte(100)) return quantity;
  return Prisma.Decimal.min(quantity, quantity.mul(percent).div(100).ceil());
}

/** A limit that is not set does not limit */
export function withinTolerance(measure: Prisma.Decimal, min: Prisma.Decimal | null, max: Prisma.Decimal | null): boolean {
  return (!min || measure.gte(min)) && (!max || measure.lte(max));
}

/** Average and sample standard deviation; no deviation for fewer than two values */
export function spread(values: number[]): { average: number | null; deviation: number | null } {
  if (values.length === 0) return { average: null, deviation: null };
  const average = values.reduce((a, v) => a + v, 0) / values.length;
  if (values.length < 2) return { average, deviation: null };
  return { average, deviation: Math.sqrt(values.reduce((a, v) => a + (v - average) ** 2, 0) / (values.length - 1)) };
}
