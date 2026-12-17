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
