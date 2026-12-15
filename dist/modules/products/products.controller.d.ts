import { TenantContext } from '@nusa-erp/core-manifest';
import { ProductsService } from './products.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { QueryProductsDto } from './dto/query-products.dto';
export declare class ProductsController {
    private readonly productsService;
    constructor(productsService: ProductsService);
    private getActiveCompanyId;
    findAll(user: TenantContext, query: QueryProductsDto): Promise<import("@nusa-erp/core-manifest").PaginatedProductsResponse>;
    findById(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").ProductDetailDto>;
    create(user: TenantContext, dto: CreateProductDto): Promise<import("@nusa-erp/core-manifest").ProductDetailDto>;
    update(user: TenantContext, id: string, dto: UpdateProductDto): Promise<import("@nusa-erp/core-manifest").ProductDetailDto>;
    archive(user: TenantContext, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
    restore(user: TenantContext, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
    duplicate(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").ProductDetailDto>;
    remove(user: TenantContext, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
}
