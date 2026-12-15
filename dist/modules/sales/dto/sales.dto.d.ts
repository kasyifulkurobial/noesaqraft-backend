import { SalesOrderStatus } from '@prisma/client';
export declare class CreateSalesOrderLineDto {
    id?: string;
    sequence?: number;
    lineType?: 'PRODUCT' | 'SECTION' | 'NOTE';
    isOptional?: boolean;
    productId?: string | null;
    productNameSnapshot?: string;
    description?: string | null;
    quantity?: number;
    uomId?: string | null;
    unitPrice?: number;
    costPrice?: number;
    discountPercent?: number;
    taxCodeId?: string | null;
    analyticDistribution?: Record<string, number> | null;
}
export declare class CreateSalesOrderDto {
    customerId: string;
    opportunityId?: string | null;
    templateId?: string | null;
    salespersonId?: string | null;
    teamId?: string | null;
    customerReference?: string | null;
    invoiceAddressSnapshot?: string | null;
    deliveryAddressSnapshot?: string | null;
    paymentTermId?: string | null;
    priceListId?: string | null;
    warehouseId?: string | null;
    deliveryDate?: string | null;
    sourceDocument?: string | null;
    utmCampaignId?: string | null;
    utmMediumId?: string | null;
    utmSourceId?: string | null;
    tagIds?: string[];
    quotationDate?: string;
    expirationDate?: string | null;
    currencyCode?: string;
    notes?: string | null;
    termsAndConditions?: string | null;
    isSubscription?: boolean;
    subscriptionPlanId?: string | null;
    lines: CreateSalesOrderLineDto[];
}
export declare class UpdateSalesOrderDto {
    version?: number;
    customerId?: string;
    opportunityId?: string | null;
    templateId?: string | null;
    salespersonId?: string | null;
    teamId?: string | null;
    customerReference?: string | null;
    invoiceAddressSnapshot?: string | null;
    deliveryAddressSnapshot?: string | null;
    paymentTermId?: string | null;
    priceListId?: string | null;
    warehouseId?: string | null;
    deliveryDate?: string | null;
    sourceDocument?: string | null;
    utmCampaignId?: string | null;
    utmMediumId?: string | null;
    utmSourceId?: string | null;
    tagIds?: string[];
    quotationDate?: string;
    expirationDate?: string | null;
    currencyCode?: string;
    notes?: string | null;
    termsAndConditions?: string | null;
    isSubscription?: boolean;
    subscriptionPlanId?: string | null;
    lines?: CreateSalesOrderLineDto[];
}
export declare class CancelSalesOrderDto {
    reason: string;
}
export declare class QuerySalesOrderDto {
    status?: SalesOrderStatus;
    customerId?: string;
    opportunityId?: string;
    fromOpportunity?: boolean;
    salespersonId?: string;
    teamId?: string;
    search?: string;
    startDate?: string;
    endDate?: string;
    page?: number;
    limit?: number;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
    invoiceStatus?: 'NOTHING' | 'TO_INVOICE' | 'INVOICED' | 'UPSELLING';
}
export declare class CreateQuotationTemplateLineDto {
    sequence?: number;
    lineType?: 'PRODUCT' | 'SECTION' | 'NOTE';
    productId?: string | null;
    name: string;
    quantity?: number;
    uomId?: string | null;
    unitPrice?: number | null;
    discountPercent?: number;
    isOptional?: boolean;
}
export declare class CreateQuotationTemplateDto {
    name: string;
    validityDays?: number;
    notes?: string | null;
    termsAndConditions?: string | null;
    isActive?: boolean;
    sequence?: number;
    lines?: CreateQuotationTemplateLineDto[];
}
export declare class UpdateQuotationTemplateDto {
    name?: string;
    validityDays?: number;
    notes?: string | null;
    termsAndConditions?: string | null;
    isActive?: boolean;
    sequence?: number;
    lines?: CreateQuotationTemplateLineDto[];
}
export declare class SendOrderEmailDto {
    recipientEmail: string;
    recipientName?: string;
    subject: string;
    bodyText: string;
    attachPdf?: boolean;
}
