export declare class CreatePutawayRuleDto {
    locationInId: string;
    productId?: string | null;
    categoryId?: string | null;
    locationOutId: string;
    sequence?: number;
    isActive?: boolean;
}
export declare class UpdatePutawayRuleDto {
    locationInId?: string;
    productId?: string | null;
    categoryId?: string | null;
    locationOutId?: string;
    sequence?: number;
    isActive?: boolean;
}
export declare class QueryPutawayRulesDto {
    search?: string;
    locationInId?: string;
    productId?: string;
    includeInactive?: boolean;
    page?: number;
    limit?: number;
}
export declare class CreateRevaluationDto {
    productId: string;
    newValue: number;
    reason: string;
}
