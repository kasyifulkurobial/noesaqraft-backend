import { BadRequestException } from '@nestjs/common';

const CURRENCIES: ReadonlySet<string> = new Set((Intl as unknown as { supportedValuesOf(key: 'currency'): string[] }).supportedValuesOf('currency'));

/** An ISO 4217 currency code in upper case; an unknown code is a 400 (a typo like "IRD" would otherwise start a currency of its own) */
export function currencyOf(code: string | null | undefined, fallback = 'IDR'): string {
  const value = (code?.trim() || fallback).toUpperCase();
  if (!CURRENCIES.has(value)) throw new BadRequestException(`Unknown currency code "${value}"`);
  return value;
}

export { documentDateOf } from '../../common/document-date';

/** A vendor price cannot end before it starts */
export function assertValidityRange(validFrom: Date | null, validTo: Date | null): void {
  if (validFrom && validTo && validFrom.getTime() > validTo.getTime()) {
    throw new BadRequestException('The price cannot be valid-to before it is valid-from');
  }
}
