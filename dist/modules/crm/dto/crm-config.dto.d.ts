import { CrmPlanDelayFrom, CrmPlanDelayUnit, CrmPlanResponsibleType } from '@prisma/client';
export declare class QueryCrmPlansDto {
    search?: string;
    isActive?: boolean;
    page?: number;
    limit?: number;
}
export declare class CreateRecurringPlanDto {
    name: string;
    numberOfMonths: number;
    sequence?: number;
    isActive?: boolean;
}
export declare class UpdateRecurringPlanDto {
    name?: string;
    numberOfMonths?: number;
    sequence?: number;
    isActive?: boolean;
}
export declare class ActivityPlanTemplateDto {
    sequence?: number;
    activityTypeId: string;
    summary?: string | null;
    note?: string | null;
    responsibleType?: CrmPlanResponsibleType;
    responsibleUserId?: string | null;
    delayCount?: number;
    delayUnit?: CrmPlanDelayUnit;
    delayFrom?: CrmPlanDelayFrom;
}
export declare class CreateActivityPlanDto {
    name: string;
    isActive?: boolean;
    templates?: ActivityPlanTemplateDto[];
}
export declare class UpdateActivityPlanDto {
    name?: string;
    isActive?: boolean;
    templates?: ActivityPlanTemplateDto[];
}
export declare class LaunchActivityPlanDto {
    planId: string;
    date?: string;
}
export declare class UpdateCrmSettingsBodyDto {
    scheduledAssignmentEnabled?: boolean;
    assignmentWindowDays?: number;
}
