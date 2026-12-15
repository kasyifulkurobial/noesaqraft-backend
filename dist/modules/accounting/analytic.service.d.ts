import type { AnalyticAccountDto, AnalyticPlanDto, AnalyticReportDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import type { AccountingActor } from './accounts.service';
import type { CreateAnalyticAccountDto, CreateAnalyticPlanDto, QueryAnalyticAccountsDto, QueryAnalyticReportDto, UpdateAnalyticAccountDto, UpdateAnalyticPlanDto } from './dto/analytic.dto';
export declare class AnalyticService {
    private readonly prisma;
    private readonly audit;
    constructor(prisma: PrismaService, audit: AuditService);
    listPlans(actor: AccountingActor, includeArchived?: boolean): Promise<AnalyticPlanDto[]>;
    createPlan(actor: AccountingActor, dto: CreateAnalyticPlanDto): Promise<AnalyticPlanDto>;
    updatePlan(actor: AccountingActor, id: string, dto: UpdateAnalyticPlanDto): Promise<AnalyticPlanDto>;
    listAccounts(actor: AccountingActor, q?: QueryAnalyticAccountsDto): Promise<AnalyticAccountDto[]>;
    createAccount(actor: AccountingActor, dto: CreateAnalyticAccountDto): Promise<AnalyticAccountDto>;
    updateAccount(actor: AccountingActor, id: string, dto: UpdateAnalyticAccountDto): Promise<AnalyticAccountDto>;
    report(actor: AccountingActor, q?: QueryAnalyticReportDto): Promise<AnalyticReportDto>;
    private findPlan;
    private assertPartner;
    private uniqueGuard;
    private log;
}
