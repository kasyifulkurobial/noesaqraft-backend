import { InvoiceLine, Prisma } from '@prisma/client';
import type { InvoiceDeferralDto } from '@nusa-erp/core-manifest';
import { jakartaDay } from '../../common/date-range';
import { ZERO, lineUntaxed, money } from './invoicing.constants';

export type DeferrableLine = Pick<
  InvoiceLine,
  'accountId' | 'productNameSnapshot' | 'analyticDistribution' | 'deferredStartDate' | 'deferredEndDate' | 'deductiblePercent' | 'totalAmount' | 'taxAmount' | 'taxPriceIncluded'
>;

const DAY = 86_400_000;
const monthOf = (d: Date) => d.toISOString().slice(0, 7);
const monthEnd = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));

/** The part of `amount` (untaxed or tax) of a line that is not a business expense */
export function privatePart(line: { deductiblePercent: Prisma.Decimal }, amount: Prisma.Decimal): Prisma.Decimal {
  return amount.sub(money(amount.mul(line.deductiblePercent).div(100)));
}

/** Months from `start` up to `end` (not included), each counted as 30 days: February weighs as much as March (Odoo) */
function monthsBetween(start: Date, end: Date): number {
  const day = (d: Date) => (d.getTime() === monthEnd(d).getTime() ? 30 : d.getUTCDate());
  const months = end.getUTCMonth() - start.getUTCMonth() + 12 * (end.getUTCFullYear() - start.getUTCFullYear());
  return (months * 30 + day(end) - day(start)) / 30;
}

/** `amount` spread over the months from `start` to `end`, each part dated on the last day it covers; the last takes the rounding */
export function deferralSchedule(start: Date, end: Date, bookingDate: Date, amount: Prisma.Decimal): Array<{ date: Date; amount: Prisma.Decimal }> {
  // All in the month of the booking: there is nothing to move
  if (monthOf(start) === monthOf(end) && monthOf(start) === monthOf(bookingDate)) return [];
  const whole = monthsBetween(start, new Date(end.getTime() + DAY));
  const parts: Array<{ date: Date; amount: Prisma.Decimal }> = [];
  let left = amount;
  for (let from = start; from <= end; ) {
    const date = monthEnd(from) < end ? monthEnd(from) : end;
    const next = new Date(date.getTime() + DAY);
    const part = date.getTime() === end.getTime() || whole <= 0 ? left : money(amount.mul(monthsBetween(from, next)).div(whole));
    left = left.sub(part);
    if (!part.isZero()) parts.push({ date, amount: part });
    if (whole <= 0) break;
    from = next;
  }
  return parts;
}

/** The deferred lines of a document by the month they are booked in */
export function deferralPlan(inv: { invoiceDate: Date; accountingDate: Date | null; lines: DeferrableLine[] }) {
  const bookingDate = jakartaDay(inv.accountingDate ?? inv.invoiceDate);
  const months = new Map<string, { date: Date; parts: Array<{ line: DeferrableLine; amount: Prisma.Decimal }> }>();
  for (const line of inv.lines) {
    if (!line.deferredStartDate || !line.deferredEndDate) continue;
    const untaxed = lineUntaxed(line);
    for (const { date, amount } of deferralSchedule(line.deferredStartDate, line.deferredEndDate, bookingDate, untaxed.sub(privatePart(line, untaxed)))) {
      const month = months.get(monthOf(date)) ?? { date, parts: [] };
      if (date > month.date) month.date = date;
      month.parts.push({ line, amount });
      months.set(monthOf(date), month);
    }
  }
  return [...months].sort(([a], [b]) => a.localeCompare(b)).map(([key, m]) => ({ key, ...m }));
}

export const deferralKey = (invoiceId: string, month: string) => `invoice:${invoiceId}:deferral:${month}`;

/** What a reader of the document sees: every month, its amount and the entry once it is booked */
export function deferralDtos(inv: Parameters<typeof deferralPlan>[0] & { id: string }, entries: Array<{ sourceKey: string; entryNumber: string }>): InvoiceDeferralDto[] {
  return deferralPlan(inv).map((m) => ({
    date: m.date.toISOString(),
    amount: m.parts.reduce((s, p) => s.add(p.amount), ZERO).toFixed(2),
    entryNumber: entries.find((e) => e.sourceKey === deferralKey(inv.id, m.key))?.entryNumber ?? null,
  }));
}
