export interface CommercialPdfLine {
    sequence: number;
    productName: string;
    sku?: string | null;
    description?: string | null;
    quantity: number;
    uom: string;
    unitPrice: number;
    discountPercent: number;
    totalAmount: number;
}
export interface CommercialPdfDocument {
    documentType: 'QUOTATION' | 'SALES_ORDER' | 'RFQ' | 'PURCHASE_ORDER' | 'CUSTOMER_INVOICE' | 'CUSTOMER_CREDIT_NOTE' | 'VENDOR_BILL' | 'VENDOR_CREDIT_NOTE' | 'PAYMENT_RECEIPT' | 'POS_RECEIPT';
    documentTitle: string;
    documentNumber: string;
    date: string;
    validOrArrivalDateLabel: string;
    validOrArrivalDate?: string | null;
    company: {
        name: string;
        code: string;
        address?: string | null;
        phone?: string | null;
        email?: string | null;
        npwp?: string | null;
        logo?: Buffer | null;
    };
    partner: {
        label: string;
        name: string;
        address?: string | null;
        phone?: string | null;
        email?: string | null;
        reference?: string | null;
        taxId?: string | null;
    };
    creatorName?: string | null;
    currencyCode: string;
    lines: CommercialPdfLine[];
    subtotal: number;
    discountTotal: number;
    totalAmount: number;
    notes?: string | null;
    termsAndConditions?: string | null;
    taxRows?: Array<{
        label: string;
        amount: number;
    }>;
    summaryRows?: Array<{
        label: string;
        amount: number;
        bold?: boolean;
    }>;
    footerNote?: string | null;
}
export declare function taxRowsFor(lines: Array<{
    taxCodeId: string | null;
    taxName: string | null;
    taxBase: string;
    taxAmount: string;
    withholdingTaxCodeId?: string | null;
    withholdingTaxName?: string | null;
    withholdingTaxAmount?: string;
}>, untaxedTotal: string): Array<{
    label: string;
    amount: number;
}>;
export interface ReminderLetterData {
    company: {
        name: string;
        address: string | null;
        phone: string | null;
        email: string | null;
        npwp: string | null;
        logo: Buffer | null;
    };
    recipientName: string;
    dateLabel: string;
    levelName: string;
    subject: string;
    bodyBefore: string;
    bodyAfter: string;
    invoices: Array<{
        number: string;
        dueDate: string;
        daysOverdue: number;
        amountDue: number;
    }>;
    total: number;
}
export declare class PdfService {
    generateReminderLetterPdf(d: ReminderLetterData): Promise<Buffer>;
    generateCommercialDocumentPdf(docData: CommercialPdfDocument): Promise<Buffer>;
}
