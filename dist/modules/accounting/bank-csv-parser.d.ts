import type { BankCsvPreset, ParsedBankCsvLineDto } from '@nusa-erp/core-manifest';
export declare function parseFlexibleDate(raw: string, yearHint: number, rollBackFuture?: boolean): string | null;
export declare function parseFlexibleAmount(raw: string): {
    value: number;
    marker: 'DB' | 'CR' | null;
} | null;
export declare function parseBankStatementCsv(csvText: string, requestedPreset?: BankCsvPreset, yearHint?: number): {
    detectedPreset: BankCsvPreset;
    lines: ParsedBankCsvLineDto[];
};
