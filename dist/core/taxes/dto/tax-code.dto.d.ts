export declare class CreateTaxCodeDto {
    code: string;
    name: string;
    scope: 'SALE' | 'PURCHASE';
    rate: number;
    dppNumerator: number;
    dppDenominator: number;
    priceIncluded: boolean;
}
export declare class UpdateTaxCodeDto {
    name?: string;
    isActive?: boolean;
    scope?: 'SALE' | 'PURCHASE';
    rate?: number;
    dppNumerator?: number;
    dppDenominator?: number;
    priceIncluded?: boolean;
}
export declare class QueryTaxCodesDto {
    scope?: 'SALE' | 'PURCHASE';
    includeInactive?: boolean;
}
export declare class CreateWithholdingTaxCodeDto {
    code: string;
    name: string;
    taxType: 'PPH_23' | 'PPH_4_2' | 'PPH_21' | 'PPH_22';
    taxObjectCode: string;
    scope: 'SALE' | 'PURCHASE';
    rate: number;
}
export declare class UpdateWithholdingTaxCodeDto {
    name?: string;
    isActive?: boolean;
    taxType?: 'PPH_23' | 'PPH_4_2' | 'PPH_21' | 'PPH_22';
    taxObjectCode?: string;
    scope?: 'SALE' | 'PURCHASE';
    rate?: number;
}
