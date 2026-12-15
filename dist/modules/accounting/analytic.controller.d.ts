import type { Response } from 'express';
import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { AnalyticService } from './analytic.service';
import { FollowUpsService } from './follow-ups.service';
import { CreateAnalyticAccountDto, CreateAnalyticPlanDto, QueryAnalyticAccountsDto, QueryAnalyticReportDto, SendFollowUpDto, QueryFollowUpLetterDto, QueryFollowUpLogDto, QueryFollowUpsDto, UpdateAnalyticAccountDto, UpdateAnalyticPlanDto, UpdateDunningLevelDto } from './dto/analytic.dto';
export declare class AnalyticController {
    private readonly analytic;
    private readonly followUps;
    constructor(analytic: AnalyticService, followUps: FollowUpsService);
    plans(user: AuthenticatedRequestUser, includeArchived?: string): Promise<import("@nusa-erp/core-manifest").AnalyticPlanDto[]>;
    createPlan(user: AuthenticatedRequestUser, dto: CreateAnalyticPlanDto): Promise<import("@nusa-erp/core-manifest").AnalyticPlanDto>;
    updatePlan(user: AuthenticatedRequestUser, id: string, dto: UpdateAnalyticPlanDto): Promise<import("@nusa-erp/core-manifest").AnalyticPlanDto>;
    accounts(user: AuthenticatedRequestUser, q: QueryAnalyticAccountsDto): Promise<import("@nusa-erp/core-manifest").AnalyticAccountDto[]>;
    createAccount(user: AuthenticatedRequestUser, dto: CreateAnalyticAccountDto): Promise<import("@nusa-erp/core-manifest").AnalyticAccountDto>;
    updateAccount(user: AuthenticatedRequestUser, id: string, dto: UpdateAnalyticAccountDto): Promise<import("@nusa-erp/core-manifest").AnalyticAccountDto>;
    report(user: AuthenticatedRequestUser, q: QueryAnalyticReportDto): Promise<import("@nusa-erp/core-manifest").AnalyticReportDto>;
    followUpList(user: AuthenticatedRequestUser, q: QueryFollowUpsDto): Promise<import("@nusa-erp/core-manifest").FollowUpPartnerDto[]>;
    levels(user: AuthenticatedRequestUser): Promise<import("@nusa-erp/core-manifest").DunningLevelDto[]>;
    updateLevel(user: AuthenticatedRequestUser, id: string, dto: UpdateDunningLevelDto): Promise<import("@nusa-erp/core-manifest").DunningLevelDto>;
    letter(user: AuthenticatedRequestUser, partnerId: string, q: QueryFollowUpLetterDto, res: Response): Promise<void>;
    logs(user: AuthenticatedRequestUser, q: QueryFollowUpLogDto): Promise<import("@nusa-erp/core-manifest").FollowUpLogDto[]>;
    send(user: AuthenticatedRequestUser, partnerId: string, dto: SendFollowUpDto): Promise<import("@nusa-erp/core-manifest").FollowUpLogDto>;
}
