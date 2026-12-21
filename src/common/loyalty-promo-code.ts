import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { sameName } from './unique-name';

export const PROMO_CODE_MAX = 50;
export const PROMO_CODE_PATTERN = /^[A-Za-z0-9_-]+$/;

/** The code of a promotion as it is stored: trimmed, upper case, letters/digits/-/_ only; a voucher needs one and a loyalty card has none */
export function normalizePromoCode(raw: string | null | undefined, programType: string): string | null {
  const code = raw?.trim().toUpperCase() || null;
  if (programType === 'COUPON' && !code) throw new BadRequestException('A voucher needs a code');
  if (programType === 'LOYALTY_CARD' && code) throw new BadRequestException('A loyalty card has no code');
  if (code && code.length > PROMO_CODE_MAX) throw new BadRequestException(`The code must be at most ${PROMO_CODE_MAX} characters`);
  if (code && !PROMO_CODE_PATTERN.test(code)) throw new BadRequestException('The code may only contain letters, digits, - and _ (no spaces or "/")');
  return code;
}

/** A code identifies one program of the company, whatever the letter case: a second program with it is refused */
export async function assertPromoCodeFree(
  db: Pick<Prisma.TransactionClient, 'loyaltyProgram'>,
  tenantId: string,
  companyId: string,
  code: string,
  exceptId?: string,
): Promise<void> {
  const dup = await db.loyaltyProgram.findFirst({
    where: { tenantId, companyId, promoCode: sameName(code), ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (dup) throw new ConflictException(`The code ${code} is already used by another program`);
}
