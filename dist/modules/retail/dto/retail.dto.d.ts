export declare class PriceListItemInputDto {
    productId?: string | null;
    templateId?: string | null;
    minQuantity?: number | null;
    fixedPrice?: number | null;
    discountPercent?: number | null;
}
export declare class PriceListDto {
    name: string;
    registerId?: string | null;
    priority: number;
    startDate?: string | null;
    endDate?: string | null;
    isActive: boolean;
    version?: number;
    items: PriceListItemInputDto[];
}
export declare class RetailCatalogQueryDto {
    search?: string;
    templateId?: string;
    registerId?: string;
}
