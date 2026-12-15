export declare class CreateAnalyticPlanDto {
    name: string;
}
export declare class UpdateAnalyticPlanDto {
    name?: string;
    isActive?: boolean;
}
export declare class CreateAnalyticAccountDto {
    planId: string;
    code?: string | null;
    name: string;
    partnerId?: string | null;
}
export declare class UpdateAnalyticAccountDto {
    code?: string | null;
    name?: string;
    partnerId?: string | null;
    isActive?: boolean;
}
export declare class QueryAnalyticAccountsDto {
    planId?: string;
    search?: string;
    includeArchived?: boolean;
}
export declare class QueryAnalyticReportDto {
    dateFrom?: string;
    dateTo?: string;
    planId?: string;
}
export declare class QueryFollowUpLetterDto {
    levelId?: string;
}
export declare class QueryFollowUpLogDto {
    partnerId?: string;
}
export declare class QueryFollowUpsDto {
    search?: string;
}
export declare class UpdateDunningLevelDto {
    name?: string;
    delayDays?: number;
    subject?: string;
    body?: string;
    isActive?: boolean;
}
export declare class SendFollowUpDto {
    levelId?: string;
    recordOnly?: boolean;
    sendAgain?: boolean;
}
export declare class QueryCashFlowDto {
    dateFrom?: string;
    dateTo?: string;
    journalIds?: string;
}
