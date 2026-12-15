import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import { CreateUomCategoryDto, CreateUomDto, UpdateUomDto, ConvertUomDto } from './dto/uom.dto';
import { UomCategoryDto, UomDto, UomConversionResultDto } from '@nusa-erp/core-manifest';
export declare class UomService {
    private readonly prisma;
    private readonly audit;
    private readonly hooks;
    private readonly logger;
    constructor(prisma: PrismaService, audit: AuditService, hooks: PostingHooksService);
    assertModuleActive(tenantId: string): Promise<void>;
    getCategories(tenantId: string): Promise<UomCategoryDto[]>;
    createCategory(tenantId: string, userId: string, dto: CreateUomCategoryDto): Promise<UomCategoryDto>;
    getUoms(tenantId: string, categoryId?: string, activeOnly?: boolean): Promise<UomDto[]>;
    findUomById(tenantId: string, id: string): Promise<UomDto>;
    createUom(tenantId: string, userId: string, dto: CreateUomDto): Promise<UomDto>;
    updateUom(tenantId: string, userId: string, id: string, dto: UpdateUomDto): Promise<UomDto>;
    deleteUom(tenantId: string, userId: string, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
    convert(tenantId: string, dto: ConvertUomDto): Promise<UomConversionResultDto>;
}
