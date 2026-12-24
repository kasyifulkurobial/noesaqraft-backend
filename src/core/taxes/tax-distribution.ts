import { Prisma, TaxCode } from '@prisma/client';
import type { TaxDistribution } from '@nusa-erp/core-manifest';

const ZERO = new Prisma.Decimal(0);

export function distributionOf(code: Pick<TaxCode, 'distribution'> | undefined): TaxDistribution {
  const stored = code?.distribution as unknown as TaxDistribution | null | undefined;
  return stored ?? { invoice: [{ percent: 100, accountId: null }], refund: [{ percent: 100, accountId: null }] };
}

/**
 * Splits the PPN of document lines over the accounts of each tax code's distribution. The last line of a tax takes the
 * rounding remainder, so the parts always add up. accountId null = the company's PPN account. transitionAccountId is set
 * for a tax due on payment (cash basis); a sale paid at once (POS) ignores it.
 */
export async function taxPostings(
  db: Prisma.TransactionClient,
  companyId: string,
  lines: Array<{ taxCodeId: string | null; taxAmount: Prisma.Decimal }>,
  document: keyof TaxDistribution,
): Promise<Array<{ accountId: string | null; transitionAccountId: string | null; amount: Prisma.Decimal }>> {
  const perTax = new Map<string | null, Prisma.Decimal>();
  for (const l of lines) perTax.set(l.taxCodeId, (perTax.get(l.taxCodeId) ?? ZERO).add(l.taxAmount));
  const ids = [...perTax.keys()].filter((v): v is string => Boolean(v));
  const codes = ids.length
    ? await db.taxCode.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, distribution: true, exigibility: true, cashBasisAccountId: true } })
    : [];
  const result = new Map<string, { accountId: string | null; transitionAccountId: string | null; amount: Prisma.Decimal }>();
  for (const [taxCodeId, total] of perTax) {
    if (total.isZero()) continue;
    const code = codes.find((c) => c.id === taxCodeId);
    const transitionAccountId = code?.exigibility === 'ON_PAYMENT' ? code.cashBasisAccountId : null;
    const parts = distributionOf(code)[document];
    let left = total;
    parts.forEach((part, i) => {
      const amount = i === parts.length - 1 ? left : total.mul(part.percent).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      left = left.sub(amount);
      const key = `${part.accountId}|${transitionAccountId}`;
      result.set(key, { accountId: part.accountId, transitionAccountId, amount: (result.get(key)?.amount ?? ZERO).add(amount) });
    });
  }
  return [...result.values()];
}
