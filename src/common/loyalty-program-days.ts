import { jakartaDay } from './date-range';

/**
 * The validity of a Discount & Loyalty program is a pair of calendar days in the company's day (Jakarta), both ends included, whichever
 * admin (Sales or Point of Sale) typed them. A day is stored as the UTC midnight of that day, so the date part of the stored value is the
 * day itself; an instant sent by a client (a local midnight, the end of a day) is first reduced to the Jakarta day it falls on.
 * Rows written before this rule are read the same way, whether they hold a UTC midnight, a local midnight or a closing time.
 */

const DAY_LENGTH = 10;

/** The calendar day (YYYY-MM-DD) a stored or submitted program date names, or null when there is none */
export function programDayOf(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return jakartaDay(new Date(value)).toISOString().slice(0, DAY_LENGTH);
}

/** What is stored for a submitted program date: the UTC midnight of its day */
export function programDateOf(value: string | null | undefined): Date | null {
  const day = programDayOf(value);
  return day ? new Date(`${day}T00:00:00.000Z`) : null;
}

/** The program date as clients read it: always an ISO instant whose date part is the day */
export function programDateIso(value: Date | null): string | null {
  const day = programDayOf(value);
  return day ? `${day}T00:00:00.000Z` : null;
}

/** Why the program does not run on `day` (YYYY-MM-DD, the Jakarta day), or null when it does */
export function programDayProblem(program: { startDate: Date | null; endDate: Date | null }, day: string): { reason: 'upcoming' | 'expired'; on: string } | null {
  const start = programDayOf(program.startDate);
  const end = programDayOf(program.endDate);
  if (start && day < start) return { reason: 'upcoming', on: start };
  if (end && day > end) return { reason: 'expired', on: end };
  return null;
}

/** Today in the company's day */
export const programToday = (now: Date = new Date()): string => programDayOf(now)!;
