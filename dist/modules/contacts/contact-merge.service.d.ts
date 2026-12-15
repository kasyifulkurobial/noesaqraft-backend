import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
export interface ContactDuplicateDto {
    id: string;
    name: string;
    type: 'PERSON' | 'COMPANY';
    email: string | null;
    taxIdNumber: string | null;
    reasons: Array<'EMAIL' | 'TAX_ID' | 'NAME'>;
}
export interface ContactMergeResultDto {
    targetId: string;
    mergedContacts: number;
    moved: Record<string, number>;
}
export declare class ContactMergeService {
    private readonly prisma;
    private readonly audit;
    constructor(prisma: PrismaService, audit: AuditService);
    findDuplicates(tenantId: string, companyId: string, q: {
        email?: string;
        taxIdNumber?: string;
        name?: string;
        excludeId?: string;
    }): Promise<ContactDuplicateDto[]>;
    merge(tenantId: string, companyId: string, userId: string, targetId: string, sourceIds: string[]): Promise<ContactMergeResultDto>;
}
