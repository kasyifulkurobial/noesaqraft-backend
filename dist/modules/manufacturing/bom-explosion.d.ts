import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../core/prisma/prisma.service';
type Db = Prisma.TransactionClient | PrismaService;
export interface RecipeLine {
    componentId: string;
    quantity: Prisma.Decimal;
    uomId: string;
}
export declare const MAX_KIT_EXPANSION = 20000;
export interface KitBudget {
    left: number;
}
export declare function explodeKits(db: Db, tenantId: string, companyId: string, lines: RecipeLine[], depth?: number, budget?: KitBudget): Promise<RecipeLine[]>;
export {};
