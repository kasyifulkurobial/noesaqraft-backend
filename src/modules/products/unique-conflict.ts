import { Prisma } from '@prisma/client';

/** A unique index refused the write: a concurrent request got in between the duplicate check and the insert */
export function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

/** The columns of the unique index a P2002 error names, as one string ("companyId,internalReference") */
export function uniqueTarget(err: unknown): string {
  return err instanceof Prisma.PrismaClientKnownRequestError ? String(err.meta?.target ?? '') : '';
}

/**
 * Serialises the writers of a barcode per company. Product and packaging barcodes share one namespace (the scanner looks both up) but
 * live in two tables, so no unique index can cover them: the check and the write run under this lock instead. Must run inside a
 * transaction (released at its end). Taken after the stock lock where both are needed.
 */
export async function lockBarcode(tx: Prisma.TransactionClient, companyId: string, barcode: string): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`barcode:${companyId}:${barcode}`}, 0))::text AS locked`;
}
