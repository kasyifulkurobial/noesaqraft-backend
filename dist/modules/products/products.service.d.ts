import { TaxesService } from '../../core/taxes/taxes.service';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { ProductsRepository } from './products.repository';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { QueryProductsDto } from './dto/query-products.dto';
import { ProductDetailDto, PaginatedProductsResponse } from '@nusa-erp/core-manifest';
export declare class ProductsService {
    private readonly prisma;
    private readonly productsRepo;
    private readonly audit;
    private readonly taxes;
    private readonly hooks;
    private readonly logger;
    constructor(prisma: PrismaService, productsRepo: ProductsRepository, audit: AuditService, taxes: TaxesService, hooks: PostingHooksService);
    private assertBarcodeNotOnPackaging;
    assertModuleActive(tenantId: string): Promise<void>;
    findAll(tenantId: string, companyId: string, query: QueryProductsDto): Promise<PaginatedProductsResponse>;
    private resolveCategorySubtreeIds;
    private buildCategoryBreadcrumb;
    findById(tenantId: string, companyId: string, id: string): Promise<ProductDetailDto>;
    create(tenantId: string, companyId: string, userId: string, dto: CreateProductDto): Promise<ProductDetailDto>;
    update(tenantId: string, companyId: string, userId: string, id: string, dto: UpdateProductDto): Promise<ProductDetailDto>;
    archive(tenantId: string, companyId: string, userId: string, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
    restore(tenantId: string, companyId: string, userId: string, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
    duplicate(tenantId: string, companyId: string, userId: string, id: string): Promise<ProductDetailDto>;
    remove(tenantId: string, companyId: string, userId: string, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
}
