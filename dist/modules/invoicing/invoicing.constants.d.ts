import { FinancialAccountType, FinancialJournalType, InvoiceDocumentType, PaymentDirection, Prisma } from '@prisma/client';
export { lineUntaxed, taxedLineAmounts } from '../../core/taxes/tax-amounts';
export declare const INVOICING_MODULE_ID = "invoicing";
export declare const MONEY_DECIMALS = 2;
export declare const ZERO: Prisma.Decimal;
export declare function money(value: Prisma.Decimal.Value): Prisma.Decimal;
export declare function sum(values: Prisma.Decimal[]): Prisma.Decimal;
export declare function formatIdr(value: Prisma.Decimal): string;
export type AccountRole = 'RECEIVABLE' | 'CASH' | 'BANK' | 'STOCK_PURCHASE_CLEARING' | 'LANDED_COST_CLEARING' | 'WIP' | 'PRODUCTION_ABSORBED' | 'PAYABLE' | 'CUSTOMER_DOWN_PAYMENT' | 'SALES_REVENUE' | 'PURCHASE_EXPENSE' | 'PURCHASE_PRICE_DIFFERENCE' | 'VAT_OUTPUT' | 'VAT_INPUT' | 'WITHHOLDING_PAYABLE_23' | 'WITHHOLDING_PAYABLE_4_2' | 'WITHHOLDING_PAYABLE_21' | 'WITHHOLDING_PAYABLE_22' | 'PREPAID_TAX_23' | 'PREPAID_TAX_4_2' | 'PREPAID_TAX_22' | 'INVENTORY_ASSET' | 'COGS' | 'INVENTORY_ADJUSTMENT' | 'INVENTORY_REVALUATION' | 'CASH_ROUNDING';
export declare const DEFAULT_ACCOUNTS: Array<{
    role: AccountRole;
    code: string;
    name: string;
    type: FinancialAccountType;
    reportGroup: string;
    reconcilable: boolean;
}>;
export declare const CONTROL_ACCOUNT_ROLES: AccountRole[];
export declare const DEFAULT_JOURNALS: Array<{
    code: string;
    name: string;
    type: FinancialJournalType;
    accountRole?: AccountRole;
}>;
export interface DocumentTypeMeta {
    side: 'CUSTOMER' | 'VENDOR';
    isCreditNote: boolean;
    settlementDirection: PaymentDirection;
    journalCode: 'INV' | 'BILL';
    sequenceType: string;
    prefix: string;
    label: string;
}
export declare const DOCUMENT_TYPES: Record<InvoiceDocumentType, DocumentTypeMeta>;
export declare function creditNoteTypeFor(type: InvoiceDocumentType): InvoiceDocumentType;
export declare function computeLineAmounts(quantity: Prisma.Decimal, unitPrice: Prisma.Decimal, discountPercent: Prisma.Decimal): {
    subtotal: Prisma.Decimal;
    discountAmount: Prisma.Decimal;
    totalAmount: Prisma.Decimal;
};
export declare function isControlRole(role: string | null | undefined): boolean;
