import { TenantContext } from '@nusa-erp/core-manifest';
import { CrmReportsService } from './crm-reports.service';
import { CrmActivitiesAnalysisQueryDto, CrmAnalysisQueryDto } from './dto/crm-reports.dto';
export declare class CrmReportsController {
    private readonly reports;
    constructor(reports: CrmReportsService);
    private companyOf;
    analysis(user: TenantContext, query: CrmAnalysisQueryDto): Promise<import("@nusa-erp/core-manifest").CrmAnalysisReportDto>;
    activitiesAnalysis(user: TenantContext, query: CrmActivitiesAnalysisQueryDto): Promise<import("@nusa-erp/core-manifest").CrmActivitiesAnalysisReportDto>;
}
