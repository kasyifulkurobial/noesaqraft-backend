import { BadRequestException } from '@nestjs/common';

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

/** A document date, refused outside the years a business document can have (1900 and 9999 are typos, not dates) */
export function documentDateOf(value: string | Date, label: string): Date {
  const date = value instanceof Date ? value : new Date(value);
  const year = date.getUTCFullYear();
  if (Number.isNaN(date.getTime()) || year < MIN_YEAR || year > MAX_YEAR) {
    throw new BadRequestException(`The ${label} must be between ${MIN_YEAR} and ${MAX_YEAR}`);
  }
  return date;
}

/**
 * A date given as a list or report filter. Any date the database can store is accepted, but not a year outside 1-9999:
 * `Date.parse` reads "99999" or "+010000-01-01" as valid dates that PostgreSQL then refuses (a 500 instead of a 400).
 */
export function assertFilterDate(value: string | undefined, label: string): void {
  if (value === undefined || value === '') return;
  const time = Date.parse(value);
  const year = Number.isNaN(time) ? NaN : new Date(time).getUTCFullYear();
  if (!(year >= 1 && year <= 9999)) throw new BadRequestException(`Invalid ${label}`);
}
