import { FinancialAccountType } from '@prisma/client';
export declare const ACCOUNTING_MODULE_ID = "accounting";
export declare const REPORT_GROUPS: Record<FinancialAccountType, string[]>;
export declare const DEFAULT_GROUP: Record<FinancialAccountType, string>;
export declare const GROUP_LABELS: Record<string, string>;
export declare const STARTER_CHART: Array<{
    code: string;
    name: string;
    type: FinancialAccountType;
    group: string;
    reconcilable?: boolean;
}>;
export declare const DEBIT_NATURE: FinancialAccountType[];
export { utcTimestamp } from '../../common/sql/utc-timestamp';
