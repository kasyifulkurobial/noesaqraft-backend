import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
type Db = Prisma.TransactionClient | PrismaService;
export type Distribution = Record<string, number>;
export declare function readDistribution(value: Prisma.JsonValue | null | undefined): Distribution | null;
export declare function validateDistribution(db: Db, tenantId: string, companyId: string, input: Distribution | null | undefined): Promise<Distribution | null>;
export declare function distributionJson(d: Distribution | null): Prisma.InputJsonValue | typeof Prisma.DbNull;
export {};
