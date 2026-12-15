import type { CreateUtmDto, UtmCampaignDto, UtmMediumDto, UtmSourceDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../prisma/prisma.service';
import { CommercialActor } from './sales-teams.service';
export declare class UtmService {
    private readonly prisma;
    constructor(prisma: PrismaService);
    ensureDefaults(tenantId: string, companyId: string): Promise<void>;
    listCampaigns(actor: CommercialActor, includeInactive?: boolean): Promise<UtmCampaignDto[]>;
    createCampaign(actor: CommercialActor, dto: CreateUtmDto): Promise<UtmCampaignDto>;
    listMediums(actor: CommercialActor, includeInactive?: boolean): Promise<UtmMediumDto[]>;
    createMedium(actor: CommercialActor, dto: CreateUtmDto): Promise<UtmMediumDto>;
    listSources(actor: CommercialActor, includeInactive?: boolean): Promise<UtmSourceDto[]>;
    createSource(actor: CommercialActor, dto: CreateUtmDto): Promise<UtmSourceDto>;
}
