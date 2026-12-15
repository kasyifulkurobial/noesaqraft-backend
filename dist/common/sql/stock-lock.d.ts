import type { Prisma } from '@prisma/client';
export declare function lockStockOfProducts(tx: Prisma.TransactionClient, companyId: string, productIds: string[]): Promise<void>;
