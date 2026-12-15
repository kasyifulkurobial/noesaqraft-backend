export declare class CreateUomCategoryDto {
    name: string;
}
export declare class CreateUomDto {
    categoryId: string;
    name: string;
    symbol: string;
    conversionFactor: number | string;
    roundingPrecision?: number | string;
    isBaseUnit?: boolean;
    coretaxUnitCode?: string | null;
}
export declare class UpdateUomDto {
    name?: string;
    symbol?: string;
    conversionFactor?: number | string;
    roundingPrecision?: number | string;
    isActive?: boolean;
    coretaxUnitCode?: string | null;
}
export declare class ConvertUomDto {
    fromUomId: string;
    toUomId: string;
    quantity: number | string;
}
