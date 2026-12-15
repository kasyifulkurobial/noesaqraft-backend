import type { CrmActivityPlanDto, CrmRecurringPlanDto, CrmSettingsDto, RecordActivityDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { CrmService } from './crm.service';
import { CreateActivityPlanDto, CreateRecurringPlanDto, QueryCrmPlansDto, UpdateActivityPlanDto, UpdateCrmSettingsBodyDto, UpdateRecurringPlanDto } from './dto/crm-config.dto';
type Page<T> = {
    data: T[];
    meta: {
        total: number;
        page: number;
        limit: number;
        totalPages: number;
    };
};
export declare function addDelay(base: Date, count: number, unit: 'DAYS' | 'WEEKS' | 'MONTHS'): Date;
export declare class CrmConfigService {
    private readonly prisma;
    private readonly audit;
    private readonly crm;
    constructor(prisma: PrismaService, audit: AuditService, crm: CrmService);
    private paging;
    private assertUniqueName;
    private toRecurringDto;
    listRecurringPlans(tenantId: string, companyId: string, q: QueryCrmPlansDto): Promise<Page<CrmRecurringPlanDto>>;
    createRecurringPlan(tenantId: string, companyId: string, userId: string, dto: CreateRecurringPlanDto): Promise<CrmRecurringPlanDto>;
    updateRecurringPlan(tenantId: string, companyId: string, userId: string, id: string, dto: UpdateRecurringPlanDto): Promise<CrmRecurringPlanDto>;
    deleteRecurringPlan(tenantId: string, companyId: string, userId: string, id: string): Promise<{
        success: boolean;
    }>;
    private toPlanDto;
    listActivityPlans(tenantId: string, companyId: string, q: QueryCrmPlansDto): Promise<Page<CrmActivityPlanDto>>;
    getActivityPlan(tenantId: string, companyId: string, id: string): Promise<CrmActivityPlanDto>;
    private validateTemplates;
    private templateRows;
    createActivityPlan(tenantId: string, companyId: string, userId: string, dto: CreateActivityPlanDto): Promise<CrmActivityPlanDto>;
    updateActivityPlan(tenantId: string, companyId: string, userId: string, id: string, dto: UpdateActivityPlanDto): Promise<CrmActivityPlanDto>;
    deleteActivityPlan(tenantId: string, companyId: string, userId: string, id: string): Promise<{
        success: boolean;
    }>;
    launchPlan(tenantId: string, companyId: string, userId: string, recordType: 'LEAD' | 'OPPORTUNITY', recordId: string, planId: string, date?: string): Promise<RecordActivityDto[]>;
    getSettings(tenantId: string, companyId: string): Promise<CrmSettingsDto>;
    updateSettings(tenantId: string, companyId: string, userId: string, dto: UpdateCrmSettingsBodyDto): Promise<CrmSettingsDto>;
    private toSettingsDto;
}
export {};
