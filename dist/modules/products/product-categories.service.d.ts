import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import { CreateProductCategoryDto, UpdateProductCategoryDto } from './dto/category.dto';
import { ProductCategoryDto } from '@nusa-erp/core-manifest';
export declare class ProductCategoriesService {
    private readonly prisma;
    private readonly audit;
    private readonly hooks;
    private readonly logger;
    constructor(prisma: PrismaService, audit: AuditService, hooks: PostingHooksService);
    assertModuleActive(tenantId: string): Promise<void>;
    private computeHierarchyMeta;
    findAll(tenantId: string, companyId: string): Promise<ProductCategoryDto[]>;
    findById(tenantId: string, companyId: string, id: string): Promise<ProductCategoryDto>;
    private validateParentCategory;
    create(tenantId: string, companyId: string, userId: string, dto: CreateProductCategoryDto): Promise<ProductCategoryDto>;
    update(tenantId: string, companyId: string, userId: string, id: string, dto: UpdateProductCategoryDto): Promise<ProductCategoryDto>;
    delete(tenantId: string, companyId: string, userId: string, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
}
