import { FinancialAccountType, Prisma } from '@prisma/client';
import type { AccountingOverviewDto, BalanceSheetDto, GeneralLedgerDto, ProfitLossDto, TrialBalanceDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AccountingActor } from './accounts.service';
import { QueryLedgerDto } from './dto/accounting.dto';
interface AccountBalanceRow {
    id: string;
    code: string;
    name: string;
    type: FinancialAccountType;
    isActive: boolean;
    reportGroup: string | null;
    role: string | null;
    opening: Prisma.Decimal;
    periodDebit: Prisma.Decimal;
    periodCredit: Prisma.Decimal;
}
export declare class ReportsService {
    private readonly prisma;
    constructor(prisma: PrismaService);
    balances(companyId: string, from: Date, to: Date): Promise<AccountBalanceRow[]>;
    generalLedger(actor: AccountingActor, q: QueryLedgerDto): Promise<GeneralLedgerDto>;
    trialBalance(actor: AccountingActor, dateFrom?: string, dateTo?: string): Promise<TrialBalanceDto>;
    profitLoss(actor: AccountingActor, dateFrom?: string, dateTo?: string, compare?: boolean): Promise<ProfitLossDto>;
    balanceSheet(actor: AccountingActor, asOf?: string): Promise<BalanceSheetDto>;
    overview(actor: AccountingActor, billsNeedingReview: number): Promise<AccountingOverviewDto>;
}
export {};
