import type { CreateCrmLostReasonDto, CrmLostReasonDto, UpdateCrmLostReasonDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../prisma/prisma.service';
import { CommercialActor } from './sales-teams.service';
export declare class CrmLostReasonsService {
    private readonly prisma;
    constructor(prisma: PrismaService);
    ensureDefaults(tenantId: string, companyId: string): Promise<void>;
    list(actor: CommercialActor, includeInactive?: boolean): Promise<CrmLostReasonDto[]>;
    create(actor: CommercialActor, dto: CreateCrmLostReasonDto): Promise<CrmLostReasonDto>;
    update(actor: CommercialActor, id: string, dto: UpdateCrmLostReasonDto): Promise<CrmLostReasonDto>;
    delete(actor: CommercialActor, id: string): Promise<void>;
}
