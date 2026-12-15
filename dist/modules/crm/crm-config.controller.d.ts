import { TenantContext } from '@nusa-erp/core-manifest';
import { CrmConfigService } from './crm-config.service';
import { CreateActivityPlanDto, CreateRecurringPlanDto, LaunchActivityPlanDto, QueryCrmPlansDto, UpdateActivityPlanDto, UpdateCrmSettingsBodyDto, UpdateRecurringPlanDto } from './dto/crm-config.dto';
export declare class CrmConfigController {
    private readonly config;
    constructor(config: CrmConfigService);
    private companyOf;
    listRecurring(user: TenantContext, q: QueryCrmPlansDto): Promise<{
        data: import("@nusa-erp/core-manifest").CrmRecurringPlanDto[];
        meta: {
            total: number;
            page: number;
            limit: number;
            totalPages: number;
        };
    }>;
    createRecurring(user: TenantContext, dto: CreateRecurringPlanDto): Promise<import("@nusa-erp/core-manifest").CrmRecurringPlanDto>;
    updateRecurring(user: TenantContext, id: string, dto: UpdateRecurringPlanDto): Promise<import("@nusa-erp/core-manifest").CrmRecurringPlanDto>;
    deleteRecurring(user: TenantContext, id: string): Promise<{
        success: boolean;
    }>;
    listPlans(user: TenantContext, q: QueryCrmPlansDto): Promise<{
        data: import("@nusa-erp/core-manifest").CrmActivityPlanDto[];
        meta: {
            total: number;
            page: number;
            limit: number;
            totalPages: number;
        };
    }>;
    createPlan(user: TenantContext, dto: CreateActivityPlanDto): Promise<import("@nusa-erp/core-manifest").CrmActivityPlanDto>;
    getPlan(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").CrmActivityPlanDto>;
    updatePlan(user: TenantContext, id: string, dto: UpdateActivityPlanDto): Promise<import("@nusa-erp/core-manifest").CrmActivityPlanDto>;
    deletePlan(user: TenantContext, id: string): Promise<{
        success: boolean;
    }>;
    launchOnLead(user: TenantContext, id: string, dto: LaunchActivityPlanDto): Promise<import("@nusa-erp/core-manifest").RecordActivityDto[]>;
    launchOnOpportunity(user: TenantContext, id: string, dto: LaunchActivityPlanDto): Promise<import("@nusa-erp/core-manifest").RecordActivityDto[]>;
    getSettings(user: TenantContext): Promise<import("@nusa-erp/core-manifest").CrmSettingsDto>;
    updateSettings(user: TenantContext, dto: UpdateCrmSettingsBodyDto): Promise<import("@nusa-erp/core-manifest").CrmSettingsDto>;
}
