export interface CoretaxGoodService {
    opt: 'A' | 'B';
    code: string;
    name: string;
    unit: string;
    price: string;
    qty: string;
    totalDiscount: string;
    taxBase: string;
    otherTaxBase: string;
    vatRate: string;
    vat: string;
}
export interface CoretaxTaxInvoice {
    date: string;
    trxCode: string;
    refDesc: string;
    sellerIdtku: string;
    buyerTin: string;
    buyerDocument: 'TIN' | 'National ID' | 'Passport' | 'Other ID';
    buyerCountry: string;
    buyerDocumentNumber: string;
    buyerName: string;
    buyerAddress: string;
    buyerEmail: string;
    buyerIdtku: string;
    lines: CoretaxGoodService[];
}
export declare function xmlNumber(value: string): string;
export declare function buildTaxInvoiceBulk(sellerTin: string, invoices: CoretaxTaxInvoice[]): string;
