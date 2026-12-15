import { CostingMethod, ValuationMode } from '@nusa-erp/core-manifest';
export declare class CreateProductCategoryDto {
    name: string;
    code?: string;
    parentId?: string | null;
    costingMethod?: CostingMethod;
    valuationMode?: ValuationMode;
}
export declare class UpdateProductCategoryDto {
    name?: string;
    code?: string | null;
    parentId?: string | null;
    isActive?: boolean;
    costingMethod?: CostingMethod;
    valuationMode?: ValuationMode;
}
