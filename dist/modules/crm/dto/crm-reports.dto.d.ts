import { CrmRecordStatus } from '@prisma/client';
export declare const CRM_ANALYSIS_DATASETS: readonly ["pipeline", "leads", "forecast"];
export declare const CRM_ANALYSIS_GROUP_BY: readonly ["stage", "salesperson", "team", "source", "campaign", "tag", "lostReason", "month", "quarter", "year", "status", "priority"];
export declare const CRM_ACTIVITY_ANALYSIS_GROUP_BY: readonly ["type", "user", "state", "month"];
export declare class CrmAnalysisQueryDto {
    dataset: (typeof CRM_ANALYSIS_DATASETS)[number];
    rowBy: (typeof CRM_ANALYSIS_GROUP_BY)[number];
    colBy?: (typeof CRM_ANALYSIS_GROUP_BY)[number];
    dateFrom?: string;
    dateTo?: string;
    stageId?: string;
    teamId?: string;
    ownerId?: string;
    status?: CrmRecordStatus;
}
export declare class CrmActivitiesAnalysisQueryDto {
    rowBy: (typeof CRM_ACTIVITY_ANALYSIS_GROUP_BY)[number];
    colBy?: (typeof CRM_ACTIVITY_ANALYSIS_GROUP_BY)[number];
    dateFrom?: string;
    dateTo?: string;
    userId?: string;
    typeId?: string;
}
