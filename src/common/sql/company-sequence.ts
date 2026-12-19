import type { Prisma } from '@prisma/client';
import { jakartaDay } from '../date-range';

/**
 * Atomically increments and returns the company's document sequence number for `(companyId, type, year)`.
 *
 * Prisma's `upsert()` performs a SELECT followed by an INSERT/UPDATE, which throws `P2002` when two concurrent
 * transactions initialize a new `(companyId, type, year)` row at the same time. PostgreSQL `INSERT ... ON CONFLICT`
 * avoids that race cleanly in a single round-trip.
 */
export async function nextCompanySequence(
  tx: Prisma.TransactionClient,
  tenantId: string,
  companyId: string,
  type: string,
  year: number = jakartaDay().getUTCFullYear(),
): Promise<number> {
  const rows = await tx.$queryRaw<Array<{ lastNumber: number }>>`
    INSERT INTO core_document_sequences (id, "tenantId", "companyId", type, year, "lastNumber", "createdAt", "updatedAt")
    VALUES (gen_random_uuid()::text, ${tenantId}, ${companyId}, ${type}, ${year}, 1, now(), now())
    ON CONFLICT ("companyId", type, year) DO UPDATE
      SET "lastNumber" = core_document_sequences."lastNumber" + 1, "updatedAt" = now()
    RETURNING "lastNumber"`;
  return rows[0]!.lastNumber;
}
