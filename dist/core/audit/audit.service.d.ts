import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
export interface AuditLogInput {
    tenantId: string;
    companyId?: string | null;
    userId?: string | null;
    action: string;
    entity: string;
    entityId?: string | null;
    payload?: Record<string, any> | null;
    ipAddress?: string | null;
    userAgent?: string | null;
}
export declare class AuditService {
    private readonly prisma;
    private readonly logger;
    constructor(prisma: PrismaService);
    private sanitizePayload;
    logIn(tx: Prisma.TransactionClient, event: AuditLogInput): Promise<void>;
    log(event: AuditLogInput): Promise<void>;
}
export declare function providedFields(dto: object): string[];
export declare function changesOf(before: Record<string, unknown>, after: Record<string, unknown>, keys: string[]): {
    before: Record<string, unknown>;
    after: Record<string, unknown>;
};
