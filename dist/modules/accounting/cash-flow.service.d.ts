import type { CashFlowReportDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AccountingActor } from './accounts.service';
export declare class CashFlowService {
    private readonly prisma;
    constructor(prisma: PrismaService);
    report(actor: AccountingActor, q: {
        dateFrom?: string;
        dateTo?: string;
        journalIds?: string[];
    }): Promise<CashFlowReportDto>;
    private liquidityAccounts;
    private currentLiabilities;
    private assemble;
    toCsv(report: CashFlowReportDto): string;
}
