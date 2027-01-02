import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../core/prisma/prisma.service';

/**
 * Alternative requests ask several vendors for the same goods, of which one will deliver. This is true for the lines `l` of request
 * `o` to count: nothing of the product is confirmed in the group, and the request is the oldest one that asks for it.
 */
export const isCountedRfq = Prisma.sql`NOT EXISTS (
  SELECT 1 FROM mod_purchase_orders a JOIN mod_purchase_order_lines al ON al."purchaseOrderId" = a.id AND al."productId" = l."productId"
  WHERE a."companyId" = o."companyId" AND a."alternativeGroupId" = o."alternativeGroupId" AND a.id <> o.id
    AND (a.status = 'CONFIRMED' OR (a.status IN ('DRAFT', 'RFQ_SENT', 'TO_APPROVE') AND (a."createdAt", a.id) < (o."createdAt", o.id))))`;

/** The open request lines of these products that would count goods a second time */
export async function duplicateRfqLines(db: Prisma.TransactionClient | PrismaService, companyId: string, productIds: string[]): Promise<string[]> {
  if (productIds.length === 0) return [];
  const rows = await db.$queryRaw<Array<{ id: string }>>`
    SELECT l.id FROM mod_purchase_order_lines l JOIN mod_purchase_orders o ON o.id = l."purchaseOrderId"
    WHERE o."companyId" = ${companyId} AND o."alternativeGroupId" IS NOT NULL AND o.status IN ('DRAFT', 'RFQ_SENT', 'TO_APPROVE')
      AND l."productId" IN (${Prisma.join(productIds)}) AND NOT (${isCountedRfq})`;
  return rows.map((r) => r.id);
}
