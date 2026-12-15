import { AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import { SalesTeamsService } from './sales-teams.service';
import type { CreateSalesTeamDto, UpdateSalesTeamDto } from '@nusa-erp/core-manifest';
export declare class SalesTeamsController {
    private readonly service;
    constructor(service: SalesTeamsService);
    list(user: AuthenticatedRequestUser, includeInactive?: string): Promise<import("@nusa-erp/core-manifest").SalesTeamDto[]>;
    getCompanyUsers(user: AuthenticatedRequestUser): Promise<{
        id: string;
        fullName: string;
    }[]>;
    get(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").SalesTeamDto>;
    create(user: AuthenticatedRequestUser, dto: CreateSalesTeamDto): Promise<import("@nusa-erp/core-manifest").SalesTeamDto>;
    update(user: AuthenticatedRequestUser, id: string, dto: UpdateSalesTeamDto): Promise<import("@nusa-erp/core-manifest").SalesTeamDto>;
    delete(user: AuthenticatedRequestUser, id: string): Promise<void>;
}
