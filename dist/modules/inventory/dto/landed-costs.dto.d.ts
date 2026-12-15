declare const SPLIT_METHODS: readonly ["EQUAL", "BY_QUANTITY", "BY_CURRENT_COST", "BY_WEIGHT", "BY_VOLUME"];
type Split = (typeof SPLIT_METHODS)[number];
export declare class LandedCostLineDto {
    productId?: string | null;
    name: string;
    accountId?: string | null;
    amount: number;
    splitMethod: Split;
}
export declare class CreateLandedCostDto {
    date?: string;
    description?: string | null;
    operationIds: string[];
    lines: LandedCostLineDto[];
}
export declare class UpdateLandedCostDto {
    version: number;
    date?: string;
    description?: string | null;
    operationIds?: string[];
    lines?: LandedCostLineDto[];
}
export declare class LandedCostVersionDto {
    version: number;
}
export declare class QueryLandedCostsDto {
    status?: 'DRAFT' | 'POSTED' | 'CANCELLED';
    search?: string;
    vendorBillId?: string;
    page?: number;
    limit?: number;
}
export declare class QueryEligibleOperationsDto {
    search?: string;
}
export {};
