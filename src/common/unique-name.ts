import type { Prisma } from '@prisma/client';

/** Matches a stored name equal to `name` whatever the letter case or surrounding spaces; `%` and `_` are literal, not wildcards of the case-insensitive comparison */
export const sameName = (name: string) => ({ equals: name.trim().replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' }) as const;

/** Names of one kind are unique per company: two saves of the same name at once both pass the check, so the check runs under this lock */
export async function lockNames(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, kind: string, companyId: string): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`name:${kind}:${companyId}`}, 0))::text AS locked`;
}
