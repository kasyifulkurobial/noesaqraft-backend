import { TenantContext } from '@nusa-erp/core-manifest';
import { ProductCategoriesService } from './product-categories.service';
import { CreateProductCategoryDto, UpdateProductCategoryDto } from './dto/category.dto';
export declare class ProductCategoriesController {
    private readonly categoriesService;
    constructor(categoriesService: ProductCategoriesService);
    private getActiveCompanyId;
    findAll(user: TenantContext): Promise<import("@nusa-erp/core-manifest").ProductCategoryDto[]>;
    findById(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").ProductCategoryDto>;
    create(user: TenantContext, dto: CreateProductCategoryDto): Promise<import("@nusa-erp/core-manifest").ProductCategoryDto>;
    update(user: TenantContext, id: string, dto: UpdateProductCategoryDto): Promise<import("@nusa-erp/core-manifest").ProductCategoryDto>;
    delete(user: TenantContext, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
}
