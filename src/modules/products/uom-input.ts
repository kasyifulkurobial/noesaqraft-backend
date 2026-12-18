import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

function decimalOf(value: unknown, label: string): Prisma.Decimal {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') throw new BadRequestException(`Invalid ${label}.`);
  try {
    const decimal = new Prisma.Decimal(value as Prisma.Decimal.Value);
    if (!decimal.isFinite()) throw new Error('not finite');
    return decimal;
  } catch {
    throw new BadRequestException(`Invalid ${label}.`);
  }
}

/**
 * The conversion factor to the base unit is a Decimal(16,6). A value the column would round (0.0000004 became 0) or overflow (1e12 was
 * a 500) is refused instead: a unit whose factor is 0 would turn every quantity in it into 0 of the base unit.
 */
export function conversionFactorOf(value: unknown): Prisma.Decimal {
  const factor = decimalOf(value, 'conversion factor');
  if (factor.lte(0)) throw new BadRequestException('The conversion factor must be a positive number greater than zero.');
  if (factor.decimalPlaces() > 6) throw new BadRequestException('The conversion factor can have at most 6 decimal places.');
  if (factor.gte(10_000_000_000)) throw new BadRequestException('The conversion factor must be less than 10,000,000,000.');
  return factor;
}

/** The rounding precision is a Decimal(10,4): greater than zero, at most 4 decimal places, below 1,000,000 */
export function roundingPrecisionOf(value: unknown): Prisma.Decimal {
  const precision = decimalOf(value, 'rounding precision');
  if (precision.lte(0)) throw new BadRequestException('The rounding precision must be greater than zero.');
  if (precision.decimalPlaces() > 4) throw new BadRequestException('The rounding precision can have at most 4 decimal places.');
  if (precision.gte(1_000_000)) throw new BadRequestException('The rounding precision must be less than 1,000,000.');
  return precision;
}
