declare const DOCUMENT_TYPES: readonly ["CUSTOMER_INVOICE", "CUSTOMER_CREDIT_NOTE", "VENDOR_BILL", "VENDOR_CREDIT_NOTE"];
export declare class InvoiceLineDto {
    productId?: string | null;
    description?: string | null;
    quantity: number;
    uomId?: string | null;
    unitPrice: number;
    discountPercent?: number;
    taxCodeId?: string | null;
    withholdingTaxCodeId?: string | null;
    analyticDistribution?: Record<string, number> | null;
}
export declare class CreateInvoiceDto {
    documentType: 'CUSTOMER_INVOICE' | 'VENDOR_BILL';
    partnerId: string;
    paymentTermId?: string | null;
    invoiceDate?: string;
    dueDate?: string | null;
    vendorReference?: string | null;
    notes?: string | null;
    lines: InvoiceLineDto[];
}
export declare class UpdateInvoiceDto {
    version: number;
    partnerId?: string;
    paymentTermId?: string | null;
    invoiceDate?: string;
    dueDate?: string | null;
    vendorReference?: string | null;
    notes?: string | null;
    lines?: InvoiceLineDto[];
}
export declare class VersionDto {
    version: number;
}
export declare class QueryAgedBalancesDto {
    side?: 'CUSTOMER' | 'VENDOR';
    asOf?: string;
}
export declare class QueryPartnerLedgerDto {
    side?: 'CUSTOMER' | 'VENDOR' | 'ALL';
    partnerId?: string;
    dateFrom?: string;
    dateTo?: string;
}
export declare class OptionalVersionDto {
    version?: number;
}
export declare class CancelDto extends VersionDto {
    reason: string;
}
export declare class CreateFromSalesOrderDto {
    kind: 'REGULAR' | 'DOWN_PAYMENT_PERCENT' | 'DOWN_PAYMENT_FIXED';
    basis?: 'ORDERED' | 'DELIVERED';
    percent?: number;
    amount?: number;
    requestKey: string;
}
export declare class CreateFromPurchaseOrderDto {
    basis?: 'ORDERED' | 'RECEIVED';
    requestKey: string;
}
export declare class PaymentAllocationDto {
    invoiceId: string;
    amount: number;
}
export declare class RegisterPaymentDto {
    idempotencyKey: string;
    journalId: string;
    method: 'CASH' | 'BANK_TRANSFER' | 'OTHER';
    paymentDate?: string;
    reference?: string | null;
    amount?: number;
    partnerId?: string;
    partnerType?: 'CUSTOMER' | 'VENDOR';
    differenceHandling?: 'OPEN' | 'WRITE_OFF';
    writeoffAccountId?: string;
    writeoffLabel?: string;
    allocations?: PaymentAllocationDto[];
}
export declare class RefundPaymentDto {
    idempotencyKey: string;
    journalId: string;
    method: 'CASH' | 'BANK_TRANSFER' | 'OTHER';
    paymentDate?: string;
    reference?: string | null;
    amount?: number;
}
export declare class ApplyCreditDto {
    paymentId?: string;
    creditNoteId?: string;
    amount?: number;
}
export declare class CreatePaymentJournalDto {
    code: string;
    name: string;
    type: 'CASH' | 'BANK';
    accountCode: string;
}
export declare class UpdateAccountDto {
    name: string;
}
export declare class QueryInvoicesDto {
    documentType?: (typeof DOCUMENT_TYPES)[number];
    group?: 'customer' | 'vendor' | 'credit';
    status?: 'DRAFT' | 'POSTED' | 'CANCELLED';
    paymentState?: 'NOT_PAID' | 'PARTIAL' | 'PAID';
    downPayment?: boolean;
    partnerId?: string;
    salesOrderId?: string;
    purchaseOrderId?: string;
    originInvoiceId?: string;
    search?: string;
    page?: number;
    limit?: number;
}
export declare class QueryPaymentsDto {
    direction?: 'INBOUND' | 'OUTBOUND';
    status?: 'POSTED' | 'CANCELLED';
    partnerId?: string;
    invoiceId?: string;
    unallocated?: 'true' | 'false';
    search?: string;
    page?: number;
    limit?: number;
}
export declare class QueryEfakturDto {
    from?: string;
    to?: string;
}
export declare class ExportEfakturDto {
    invoiceIds: string[];
}
export declare class UpdateEfakturDto {
    transactionCode?: '01' | '02' | '03' | '04';
    taxInvoiceNumber?: string | null;
}
export declare class QueryWithholdingCertificatesDto {
    direction?: 'OUTBOUND_VENDOR' | 'INBOUND_CUSTOMER';
    taxType?: 'PPH_23' | 'PPH_4_2' | 'PPH_21' | 'PPH_22';
    status?: 'POSTED' | 'SETTLED' | 'REPORTED' | 'CANCELLED';
    from?: string;
    to?: string;
    reportedPeriod?: string;
    search?: string;
}
export declare class UpdateWithholdingCertificateDto {
    certificateNumber?: string;
    certificateDate?: string;
    ntpn?: string | null;
    settledAt?: string | null;
    reportedPeriod?: string | null;
    status?: 'POSTED' | 'SETTLED' | 'REPORTED';
    notes?: string | null;
}
export {};
