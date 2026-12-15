export declare class CreatePurchaseOrderLineDto {
    id?: string;
    sequence?: number;
    productId?: string | null;
    description?: string | null;
    quantity: number;
    uomId: string;
    unitPrice: number;
    discountPercent?: number;
    leadTimeDays?: number;
    taxCodeId?: string | null;
    withholdingTaxCodeId?: string | null;
    analyticDistribution?: Record<string, number> | null;
}
export declare class CreatePurchaseOrderDto {
    vendorId: string;
    vendorReference?: string | null;
    orderDate?: string;
    expectedArrivalDate?: string | null;
    warehouseId?: string | null;
    paymentTermId?: string | null;
    currencyCode?: string;
    notes?: string | null;
    termsAndConditions?: string | null;
    alternativeGroupId?: string;
    lines: CreatePurchaseOrderLineDto[];
}
export declare class UpdatePurchaseOrderDto {
    version?: number;
    vendorId?: string;
    vendorReference?: string | null;
    orderDate?: string;
    expectedArrivalDate?: string | null;
    warehouseId?: string | null;
    paymentTermId?: string | null;
    currencyCode?: string;
    notes?: string | null;
    termsAndConditions?: string | null;
    lines?: CreatePurchaseOrderLineDto[];
}
export declare class ConfirmPurchaseOrderDto {
    version?: number;
    cancelAlternatives?: boolean;
}
export declare class CancelPurchaseOrderDto {
    reason: string;
}
export declare class CreateAlternativeRfqDto {
    sourceRfqId: string;
    targetVendorId: string;
    notes?: string;
}
export declare class CreateVendorProductPriceDto {
    vendorId: string;
    productId: string;
    minQuantity?: number;
    uomId: string;
    currencyCode?: string;
    unitPrice: number;
    leadTimeDays?: number;
    validFrom?: string | null;
    validTo?: string | null;
    isActive?: boolean;
}
export declare class UpdateVendorProductPriceDto {
    minQuantity?: number;
    uomId?: string;
    currencyCode?: string;
    unitPrice?: number;
    leadTimeDays?: number;
    validFrom?: string | null;
    validTo?: string | null;
    isActive?: boolean;
}
export declare class PurchaseSettingsDto {
    doubleValidation: boolean;
    doubleValidationAmount: number;
    lockConfirmedOrders?: boolean;
}
export declare class PurchaseBulkActionDto {
    ids: string[];
    reason?: string;
}
