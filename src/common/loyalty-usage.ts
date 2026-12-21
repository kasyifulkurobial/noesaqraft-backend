import type { Prisma } from '@prisma/client';

type Db = Pick<Prisma.TransactionClient, 'posOrder' | 'salesOrder' | '$queryRaw' | '$executeRaw'>;

/**
 * How often a Discount & Loyalty program was used: POS orders that are not cancelled plus confirmed Sales orders that carry a
 * reward of it (a cancelled sale frees the use again, a quotation has not used anything yet). Counted per customer when given.
 * `exceptSalesOrderId` leaves out the order being confirmed.
 */
export async function countProgramUses(db: Db, programId: string, customerId?: string | null, exceptSalesOrderId?: string): Promise<number> {
  const [pos, sales] = await Promise.all([
    db.posOrder.count({ where: { loyaltyProgramId: programId, status: { not: 'CANCELLED' }, ...(customerId ? { customerId } : {}) } }),
    db.salesOrder.count({
      where: {
        status: 'CONFIRMED',
        lines: { some: { loyaltyProgramId: programId } },
        ...(customerId ? { customerId } : {}),
        ...(exceptSalesOrderId ? { id: { not: exceptSalesOrderId } } : {}),
      },
    }),
  ]);
  return pos + sales;
}

/** Confirmed Sales orders per program of the company, for the lists that show how often a program was used */
export async function salesUsesByProgram(db: Pick<Prisma.TransactionClient, '$queryRaw'>, tenantId: string, companyId: string): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<Array<{ programId: string; uses: bigint }>>`
    SELECT l."loyaltyProgramId" AS "programId", COUNT(DISTINCT l."salesOrderId") AS uses
    FROM mod_sales_order_lines l
    JOIN mod_sales_orders o ON o.id = l."salesOrderId"
    WHERE o."tenantId" = ${tenantId} AND o."companyId" = ${companyId} AND o.status = 'CONFIRMED' AND l."loyaltyProgramId" IS NOT NULL
    GROUP BY l."loyaltyProgramId"`;
  return new Map(rows.map((r) => [r.programId, Number(r.uses)]));
}

/** One use of a program at a time: the check of a limit and the sale that takes the last use cannot interleave (POS checkout and Sales confirm share it) */
export async function lockProgramUsage(db: Pick<Prisma.TransactionClient, '$executeRaw'>, programId: string): Promise<void> {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${programId}))`;
}
