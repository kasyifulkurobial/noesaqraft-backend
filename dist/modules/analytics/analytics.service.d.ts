import { type AnalyticsForecastDto, type AnalyticsOverviewDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { EntitlementsService } from '../../core/licensing/entitlements.service';
import type { ModuleActor } from '../../core/modules/module-active.guard';
export declare class AnalyticsService {
    private readonly prisma;
    private readonly entitlements;
    constructor(prisma: PrismaService, entitlements: EntitlementsService);
    private monthly;
    overview(actor: ModuleActor): Promise<AnalyticsOverviewDto>;
    forecast(actor: ModuleActor): Promise<AnalyticsForecastDto>;
}
