declare const TYPES: readonly ["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"];
declare const GROUPS: readonly ["CURRENT_ASSET", "FIXED_ASSET", "OTHER_ASSET", "CURRENT_LIABILITY", "LONG_TERM_LIABILITY", "EQUITY", "RETAINED_EARNINGS", "OPERATING_REVENUE", "OTHER_INCOME", "COST_OF_SALES", "OPERATING_EXPENSE", "OTHER_EXPENSE"];
export declare class CreateAccountDto {
    code: string;
    name: string;
    type: (typeof TYPES)[number];
    reportGroup?: (typeof GROUPS)[number] | null;
    parentId?: string | null;
    reconcilable?: boolean;
    cashFlowActivity?: 'OPERATING' | 'INVESTING' | 'FINANCING' | null;
}
export declare class UpdateAccountDto {
    code?: string;
    name?: string;
    type?: (typeof TYPES)[number];
    reportGroup?: (typeof GROUPS)[number] | null;
    parentId?: string | null;
    reconcilable?: boolean;
    cashFlowActivity?: 'OPERATING' | 'INVESTING' | 'FINANCING' | null;
    isActive?: boolean;
}
export declare class QueryAccountsDto {
    type?: (typeof TYPES)[number];
    search?: string;
    includeArchived?: boolean;
}
export declare class UpdateJournalDto {
    name?: string;
    defaultAccountId?: string | null;
    isActive?: boolean;
}
export declare class ManualEntryLineDto {
    accountId: string;
    partnerId?: string | null;
    label: string;
    debit: number;
    credit: number;
    analyticDistribution?: Record<string, number> | null;
}
export declare class CreateManualEntryDto {
    journalId: string;
    date: string;
    reference: string;
    lines: ManualEntryLineDto[];
}
export declare class UpdateManualEntryDto {
    version: number;
    journalId?: string;
    date?: string;
    reference?: string;
    lines?: ManualEntryLineDto[];
}
export declare class VersionDto {
    version: number;
}
export declare class OptionalVersionDto {
    version?: number;
}
export declare class ReasonDto extends VersionDto {
    reason: string;
}
export declare class ReverseEntryDto extends ReasonDto {
    date?: string;
}
export declare class QueryEntriesDto {
    status?: 'DRAFT' | 'POSTED' | 'REVERSED' | 'CANCELLED';
    search?: string;
    page?: number;
    limit?: number;
}
export declare class QueryLedgerDto {
    accountId: string;
    journalId?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
}
export declare class QueryRangeDto {
    dateFrom?: string;
    dateTo?: string;
    compare?: boolean;
}
export declare class QueryAsOfDto {
    asOf?: string;
}
export declare class CreatePeriodDto {
    name: string;
    startDate: string;
    endDate: string;
}
export declare class UnlockPeriodDto {
    reason: string;
}
export declare class StatementLineDto {
    transactionDate: string;
    description: string;
    reference?: string | null;
    externalId?: string | null;
    amount: number;
}
export declare class CreateStatementLinesDto {
    journalId: string;
    lines: StatementLineDto[];
}
export declare class QueryStatementLinesDto {
    journalId?: string;
    status?: 'UNRECONCILED' | 'PARTIAL' | 'RECONCILED';
    page?: number;
    limit?: number;
}
export declare class CreateMatchDto {
    statementLineId: string;
    entryLineId: string;
    amount: number;
}
export declare class ImportBankCsvDto {
    journalId: string;
    csvText: string;
    preset?: 'AUTO' | 'BCA' | 'MANDIRI' | 'BRI' | 'GENERIC';
    yearHint?: number;
    dryRun?: boolean;
}
export declare class UpdateMatchPolicyDto {
    quantityTolerancePercent: number;
    priceTolerancePercent: number;
    blockPosting: boolean;
    requirePurchaseOrder: boolean;
}
export declare class ApproveMatchDto {
    invoiceLineId: string;
    reason: string;
}
export declare class QueryMatchingBillsDto {
    status?: 'DRAFT' | 'POSTED';
    page?: number;
    limit?: number;
}
export {};
