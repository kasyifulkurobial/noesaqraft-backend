import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsInt, IsNumber, Max, Min } from 'class-validator';

/** Largest values the Decimal(15,4) quantity columns, the Decimal(15,2) money columns and the Int columns hold */
export const QUANTITY_MAX = 99_999_999_999.9999;
export const AMOUNT_MAX = 9_999_999_999_999.99;
export const INT_MAX = 2_147_483_647;

const DECIMAL_TEXT = /^-?\d+(\.\d+)?$/;

/**
 * Strict numeric coercion for DTO properties (query strings and JSON bodies). Numbers pass; a plain decimal string ("5", "5.25")
 * becomes a number; everything else ('', ' ', 'abc', '1e5', 'NaN', [], true, {}) stays as it is so the validator rejects it
 * (`@Type(() => Number)` would turn '', [] and true into 0 or 1). null and undefined are left to `@IsOptional()`.
 */
export const toNumber = (value: unknown): unknown => (typeof value === 'string' && DECIMAL_TEXT.test(value.trim()) ? Number(value.trim()) : value);

export const ToNumber = () => Transform(({ value }: { value: unknown }) => toNumber(value));

/** `@Transform` for optional query numbers: absent or empty stays undefined, the rest goes through {@link toNumber} */
export const toInt = ({ value }: { value: unknown }) => (value === undefined || value === '' ? undefined : toNumber(value));

export interface NumericOptions {
  /** Lowest allowed value; null = no lower bound */
  min?: number | null;
  max?: number;
  /** Whole numbers only */
  int?: boolean;
  /** Most decimals accepted */
  decimals?: number;
}

/**
 * One validation for every number a client sends: a real number (never NaN or Infinity), whole when `int`, within `min`/`max`
 * (the column range) and with readable messages ("Quantity must be a number", "Quantity is too large (at most 99999999999.9999)").
 */
export function NumericField(label: string, options: NumericOptions = {}) {
  const { min = null, max = AMOUNT_MAX, int = false, decimals } = options;
  const decorators = [ToNumber()];
  if (int) decorators.push(IsInt({ message: `${label} must be a whole number` }));
  else
    decorators.push(
      IsNumber(
        { allowNaN: false, allowInfinity: false, ...(decimals !== undefined ? { maxDecimalPlaces: decimals } : {}) },
        {
          message: ({ value }) =>
            decimals !== undefined && typeof value === 'number' && Number.isFinite(value) ? `${label} can have at most ${decimals} decimals` : `${label} must be a number`,
        },
      ),
    );
  if (min !== null) decorators.push(Min(min, { message: min === 0 ? `${label} cannot be negative` : `${label} must be at least ${min}` }));
  decorators.push(Max(max, { message: `${label} is too large (at most ${max})` }));
  return applyDecorators(...decorators);
}

/** A quantity (Decimal(15,4)): zero or more, up to 4 decimals */
export const IsQuantity = (label = 'Quantity', options: NumericOptions = {}) => NumericField(label, { min: 0, max: QUANTITY_MAX, decimals: 4, ...options });

/** A money amount (Decimal(15,2)): zero or more */
export const IsMoney = (label: string, options: NumericOptions = {}) => NumericField(label, { min: 0, max: AMOUNT_MAX, ...options });

/** A percentage between 0 and 100 */
export const IsPercent = (label: string, options: NumericOptions = {}) => NumericField(label, { min: 0, max: 100, ...options });

/** A whole number (days, sequence, counts): zero or more */
export const IsWholeNumber = (label: string, options: NumericOptions = {}) => NumericField(label, { int: true, min: 0, max: INT_MAX, ...options });
