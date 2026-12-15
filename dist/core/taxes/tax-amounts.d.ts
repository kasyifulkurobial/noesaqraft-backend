import { Prisma, TaxCode, WithholdingTaxCode, WithholdingTaxType } from '@prisma/client';
import { type TaxRule, type TaxedDocumentFields, type TaxedLineFields, type WithholdingTaxRule } from '@nusa-erp/core-manifest';
export declare function taxedLineAmounts(quantity: Prisma.Decimal.Value, unitPrice: Prisma.Decimal.Value, discountPercent: Prisma.Decimal.Value, tax?: TaxRule | null, withholdingTax?: WithholdingTaxRule | null): {
    subtotal: Prisma.Decimal;
    discountAmount: Prisma.Decimal;
    totalAmount: Prisma.Decimal;
    taxBase: Prisma.Decimal;
    taxAmount: Prisma.Decimal;
    withholdingTaxAmount: Prisma.Decimal;
};
export declare function lineUntaxed(line: {
    totalAmount: Prisma.Decimal;
    taxAmount?: Prisma.Decimal | null;
    taxPriceIncluded?: boolean | null;
}): Prisma.Decimal;
type Amount = Prisma.Decimal | Prisma.DecimalJsLike | string | number;
export declare function documentTotals(lines: Array<{
    subtotal?: Amount;
    discountAmount?: Amount;
    totalAmount?: Amount;
    taxAmount?: Amount;
    taxPriceIncluded?: boolean | null;
    withholdingTaxAmount?: Amount;
}>): {
    subtotal: Prisma.Decimal;
    discountTotal: Prisma.Decimal;
    taxTotal: Prisma.Decimal;
    withholdingTaxTotal: Prisma.Decimal;
    totalAmount: Prisma.Decimal;
};
export declare function taxedLine(quantity: Prisma.Decimal.Value, unitPrice: Prisma.Decimal.Value, discountPercent: Prisma.Decimal.Value, code: TaxCode | null, withholdingCode?: WithholdingTaxCode | null): {
    subtotal: Prisma.Decimal;
    discountAmount: Prisma.Decimal;
    totalAmount: Prisma.Decimal;
    taxBase: Prisma.Decimal;
    taxAmount: Prisma.Decimal;
    withholdingTaxAmount: Prisma.Decimal;
    taxCodeId: string | null;
    taxNameSnapshot: string | null;
    taxRate: Prisma.Decimal;
    taxDppNumerator: number;
    taxDppDenominator: number;
    taxPriceIncluded: boolean;
    withholdingTaxCodeId: string | null;
    withholdingTaxNameSnapshot: string | null;
    withholdingTaxType: WithholdingTaxType | null;
    withholdingTaxObjectCode: string | null;
    withholdingTaxRate: Prisma.Decimal;
};
export interface TaxSnapshot {
    taxCodeId: string | null;
    taxNameSnapshot: string | null;
    taxRate: Prisma.Decimal;
    taxDppNumerator: number;
    taxDppDenominator: number;
    taxPriceIncluded: boolean;
    withholdingTaxCodeId: string | null;
    withholdingTaxNameSnapshot: string | null;
    withholdingTaxType: WithholdingTaxType | null;
    withholdingTaxObjectCode: string | null;
    withholdingTaxRate: Prisma.Decimal;
}
export declare function taxSnapshotOf(code: TaxCode | null, withholdingCode?: WithholdingTaxCode | null): TaxSnapshot;
export declare function snapshotOfLine(line: Omit<TaxSnapshot, 'withholdingTaxCodeId' | 'withholdingTaxNameSnapshot' | 'withholdingTaxType' | 'withholdingTaxObjectCode' | 'withholdingTaxRate'> & {
    withholdingTaxCodeId?: string | null;
    withholdingTaxNameSnapshot?: string | null;
    withholdingTaxType?: WithholdingTaxType | null;
    withholdingTaxObjectCode?: string | null;
    withholdingTaxRate?: Prisma.Decimal;
}): TaxSnapshot;
export declare function taxRuleOfLine(line: {
    taxCodeId: string | null;
    taxRate: Prisma.Decimal;
    taxDppNumerator: number;
    taxDppDenominator: number;
    taxPriceIncluded: boolean;
}): TaxRule | null;
export declare function withholdingRuleOfLine(line: {
    withholdingTaxCodeId?: string | null;
    withholdingTaxRate?: Prisma.Decimal;
}): WithholdingTaxRule | null;
type StoredTaxLine = Omit<TaxSnapshot, 'withholdingTaxCodeId' | 'withholdingTaxNameSnapshot' | 'withholdingTaxType' | 'withholdingTaxObjectCode' | 'withholdingTaxRate'> & {
    totalAmount: Prisma.Decimal;
    taxBase: Prisma.Decimal;
    taxAmount: Prisma.Decimal;
    withholdingTaxCodeId?: string | null;
    withholdingTaxNameSnapshot?: string | null;
    withholdingTaxType?: WithholdingTaxType | null;
    withholdingTaxObjectCode?: string | null;
    withholdingTaxRate?: Prisma.Decimal;
    withholdingTaxAmount?: Prisma.Decimal;
};
export declare function taxFieldsOf(line: Omit<TaxSnapshot, 'withholdingTaxCodeId' | 'withholdingTaxNameSnapshot' | 'withholdingTaxType' | 'withholdingTaxObjectCode' | 'withholdingTaxRate'> & {
    taxBase: Prisma.Decimal;
    taxAmount: Prisma.Decimal;
    withholdingTaxCodeId?: string | null;
    withholdingTaxNameSnapshot?: string | null;
    withholdingTaxType?: WithholdingTaxType | null;
    withholdingTaxObjectCode?: string | null;
    withholdingTaxRate?: Prisma.Decimal;
    withholdingTaxAmount?: Prisma.Decimal;
}): {
    taxBase: Prisma.Decimal;
    taxAmount: Prisma.Decimal;
    withholdingTaxAmount: Prisma.Decimal;
    taxCodeId: string | null;
    taxNameSnapshot: string | null;
    taxRate: Prisma.Decimal;
    taxDppNumerator: number;
    taxDppDenominator: number;
    taxPriceIncluded: boolean;
    withholdingTaxCodeId: string | null;
    withholdingTaxNameSnapshot: string | null;
    withholdingTaxType: WithholdingTaxType | null;
    withholdingTaxObjectCode: string | null;
    withholdingTaxRate: Prisma.Decimal;
};
export declare function taxedLineDto(line: StoredTaxLine): TaxedLineFields;
export declare function taxedDocumentDto(doc: {
    totalAmount: Prisma.Decimal;
    taxTotal: Prisma.Decimal;
    withholdingTaxTotal?: Prisma.Decimal;
}): TaxedDocumentFields;
export {};
