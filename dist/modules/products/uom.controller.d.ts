import { TenantContext } from '@nusa-erp/core-manifest';
import { UomService } from './uom.service';
import { CreateUomCategoryDto, CreateUomDto, UpdateUomDto, ConvertUomDto } from './dto/uom.dto';
export declare class UomController {
    private readonly uomService;
    constructor(uomService: UomService);
    getCategories(user: TenantContext): Promise<import("@nusa-erp/core-manifest").UomCategoryDto[]>;
    createCategory(user: TenantContext, dto: CreateUomCategoryDto): Promise<import("@nusa-erp/core-manifest").UomCategoryDto>;
    getUoms(user: TenantContext, categoryId?: string, activeOnly?: string): Promise<import("@nusa-erp/core-manifest").UomDto[]>;
    createUom(user: TenantContext, dto: CreateUomDto): Promise<import("@nusa-erp/core-manifest").UomDto>;
    updateUom(user: TenantContext, id: string, dto: UpdateUomDto): Promise<import("@nusa-erp/core-manifest").UomDto>;
    deleteUom(user: TenantContext, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
    convert(user: TenantContext, dto: ConvertUomDto): Promise<import("@nusa-erp/core-manifest").UomConversionResultDto>;
}
