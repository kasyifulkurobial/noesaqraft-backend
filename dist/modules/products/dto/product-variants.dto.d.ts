export declare class AttributeValueDto {
    name: string;
    code: string;
    sequence?: number;
    priceExtra?: number;
}
export declare class UpdateAttributeDto {
    name?: string;
    sequence?: number;
}
export declare class UpdateAttributeValueDto {
    name?: string;
    code?: string;
    sequence?: number;
    priceExtra?: number;
}
export declare class AttributeDto {
    name: string;
    sequence?: number;
    values: AttributeValueDto[];
}
export declare class CreateTemplateDto {
    name: string;
    skuPrefix: string;
    productType: 'GOODS' | 'SERVICE';
    categoryId?: string | null;
    baseUomId: string;
    salePrice: number;
    purchasePrice: number;
    purchasePolicy?: 'ORDERED' | 'RECEIVED';
    salesInvoicePolicy?: 'ORDERED' | 'DELIVERED';
    trackingMethod?: 'NONE' | 'LOT' | 'SERIAL';
    attributeIds: string[];
}
export declare class UpdateTemplateDto {
    name?: string;
    skuPrefix?: string;
    categoryId?: string | null;
    salePrice?: number;
    purchasePrice?: number;
    purchasePolicy?: 'ORDERED' | 'RECEIVED';
    salesInvoicePolicy?: 'ORDERED' | 'DELIVERED';
    trackingMethod?: 'NONE' | 'LOT' | 'SERIAL';
    isActive?: boolean;
}
export declare class VariantSelectionDto {
    attributeId: string;
    valueIds: string[];
}
export declare class GenerateVariantsDto {
    selections: VariantSelectionDto[];
}
