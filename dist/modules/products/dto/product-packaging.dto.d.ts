export declare class CreateProductPackagingDto {
    name: string;
    quantity: number;
    barcode?: string | null;
    isDefaultSales?: boolean;
    isDefaultPurchase?: boolean;
    sequence?: number;
}
export declare class UpdateProductPackagingDto {
    name?: string;
    quantity?: number;
    barcode?: string | null;
    isDefaultSales?: boolean;
    isDefaultPurchase?: boolean;
    sequence?: number;
}
