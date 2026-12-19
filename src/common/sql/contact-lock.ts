import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/**
 * Acquires a `FOR KEY SHARE` row lock on an active contact inside a write transaction.
 *
 * Because a concurrent contact merge locks the source and target rows `FOR UPDATE` before archiving the sources (`isActive = false`),
 * PostgreSQL waits here until any in-flight merge commits and then re-evaluates `isActive = true` against the committed row —
 * preventing a document that waited on a lock from attaching to a contact that has just been merged and archived. Conversely,
 * a concurrent merge waits on our `KEY SHARE` lock until this transaction finishes and then sees (and moves or blocks on) our document.
 */
export async function assertActiveContactLocked(
  tx: Prisma.TransactionClient,
  tenantId: string,
  companyId: string,
  contactId: string,
  message = 'Contact not found, inactive, or belongs to another company',
): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "mod_contacts"
    WHERE "id" = ${contactId} AND "tenantId" = ${tenantId} AND "companyId" = ${companyId} AND "isActive" = true
    FOR KEY SHARE`;
  if (rows.length === 0) {
    throw new BadRequestException(message);
  }
}
