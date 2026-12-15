import { AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import { UtmService } from './utm.service';
import type { CreateUtmDto } from '@nusa-erp/core-manifest';
export declare class UtmController {
    private readonly service;
    constructor(service: UtmService);
    listCampaigns(user: AuthenticatedRequestUser, inc?: string): Promise<import("@nusa-erp/core-manifest").UtmCampaignDto[]>;
    createCampaign(user: AuthenticatedRequestUser, dto: CreateUtmDto): Promise<import("@nusa-erp/core-manifest").UtmCampaignDto>;
    listMediums(user: AuthenticatedRequestUser, inc?: string): Promise<import("@nusa-erp/core-manifest").UtmMediumDto[]>;
    createMedium(user: AuthenticatedRequestUser, dto: CreateUtmDto): Promise<import("@nusa-erp/core-manifest").UtmMediumDto>;
    listSources(user: AuthenticatedRequestUser, inc?: string): Promise<import("@nusa-erp/core-manifest").UtmSourceDto[]>;
    createSource(user: AuthenticatedRequestUser, dto: CreateUtmDto): Promise<import("@nusa-erp/core-manifest").UtmSourceDto>;
}
