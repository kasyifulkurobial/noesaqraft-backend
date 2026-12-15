import { ProductType } from '@prisma/client';
export declare class QueryProductsDto {
    search?: string;
    categoryId?: string;
    productType?: ProductType;
    isActive?: boolean;
    canBeSold?: boolean;
    canBePurchased?: boolean;
    landedCostOk?: boolean;
    sortBy?: 'name' | 'createdAt' | 'salePrice' | 'internalReference';
    sortOrder?: 'asc' | 'desc';
    page?: number;
    limit?: number;
}
