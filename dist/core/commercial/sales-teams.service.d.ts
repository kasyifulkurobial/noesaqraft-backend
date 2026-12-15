import type { CreateSalesTeamDto, SalesTeamDto, UpdateSalesTeamDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
export interface CommercialActor {
    tenantId: string;
    companyId: string;
    userId: string;
}
export declare class SalesTeamsService {
    private readonly prisma;
    private readonly audit;
    constructor(prisma: PrismaService, audit: AuditService);
    ensureDefaults(tenantId: string, companyId: string): Promise<void>;
    getCompanyUsers(actor: CommercialActor): Promise<Array<{
        id: string;
        fullName: string;
    }>>;
    list(actor: CommercialActor, includeInactive?: boolean): Promise<SalesTeamDto[]>;
    get(actor: CommercialActor, id: string): Promise<SalesTeamDto>;
    create(actor: CommercialActor, dto: CreateSalesTeamDto): Promise<SalesTeamDto>;
    update(actor: CommercialActor, id: string, dto: UpdateSalesTeamDto): Promise<SalesTeamDto>;
    delete(actor: CommercialActor, id: string): Promise<void>;
}
