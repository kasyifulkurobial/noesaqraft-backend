import type { Prisma } from '@prisma/client';
export declare const TX: {
    timeout: number;
    maxWait: number;
};
export declare const BUSINESS_TZ = "Asia/Jakarta";
export declare function localDay(at?: Date): string;
export declare function ledgerDate(at?: Date): Date;
export declare function localDayStart(day: string): Date;
export declare function addDays(day: string, days: number): string;
export declare function requestHash(value: unknown): string;
export declare const CONCURRENCY = "The data was changed by another process. Reload and try again.";
export declare function nextDocumentNumber(tx: Prisma.TransactionClient, tenantId: string, companyId: string, type: string, prefix: string): Promise<string>;
