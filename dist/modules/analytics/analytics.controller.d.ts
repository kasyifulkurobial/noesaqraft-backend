import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { AnalyticsService } from './analytics.service';
export declare class AnalyticsController {
    private readonly analytics;
    constructor(analytics: AnalyticsService);
    overview(user: AuthenticatedRequestUser): Promise<import("@nusa-erp/core-manifest").AnalyticsOverviewDto>;
    forecast(user: AuthenticatedRequestUser): Promise<import("@nusa-erp/core-manifest").AnalyticsForecastDto>;
}
