import type { CrmActivitiesAnalysisReportDto, CrmAnalysisReportDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CrmService } from './crm.service';
import { CrmActivitiesAnalysisQueryDto, CrmAnalysisQueryDto } from './dto/crm-reports.dto';
export declare class CrmReportsService {
    private readonly prisma;
    private readonly crm;
    constructor(prisma: PrismaService, crm: CrmService);
    analysis(tenantId: string, companyId: string, q: CrmAnalysisQueryDto): Promise<CrmAnalysisReportDto>;
    private loadLookups;
    activitiesAnalysis(tenantId: string, companyId: string, q: CrmActivitiesAnalysisQueryDto): Promise<CrmActivitiesAnalysisReportDto>;
}
