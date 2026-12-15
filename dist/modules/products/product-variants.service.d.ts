import { Prisma } from '@prisma/client';
import type { GenerateVariantsResult, ProductAttributeDto, ProductTemplateDetailDto, ProductTemplateListItemDto, ProductVariantInfoDto, VariantDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import type { ModuleActor } from '../../core/modules/module-active.guard';
import { ProductsService } from './products.service';
import { AttributeDto, AttributeValueDto, CreateTemplateDto, GenerateVariantsDto, UpdateAttributeDto, UpdateAttributeValueDto, UpdateTemplateDto } from './dto/product-variants.dto';
export declare const MAX_VARIANTS_PER_REQUEST = 100;
export declare const MAX_VARIANTS_PER_TEMPLATE = 500;
declare const variantInclude: {
    variantValues: {
        include: {
            attributeValue: {
                include: {
                    attribute: {
                        select: {
                            id: true;
                            name: true;
                            sequence: true;
                        };
                    };
                };
            };
        };
    };
};
type VariantRow = Prisma.ProductGetPayload<{
    include: typeof variantInclude;
}>;
export declare function variantValues(p: VariantRow): {
    attributeId: string;
    attributeName: string;
    valueId: string;
    valueName: string;
}[];
export declare function toVariantDto(p: VariantRow, onHand?: string | null): VariantDto;
export declare class ProductVariantsService {
    private readonly prisma;
    private readonly audit;
    private readonly products;
    constructor(prisma: PrismaService, audit: AuditService, products: ProductsService);
    attributes(actor: ModuleActor): Promise<ProductAttributeDto[]>;
    createAttribute(actor: ModuleActor, dto: AttributeDto): Promise<ProductAttributeDto[]>;
    updateAttribute(actor: ModuleActor, attributeId: string, dto: UpdateAttributeDto): Promise<ProductAttributeDto[]>;
    deleteAttribute(actor: ModuleActor, attributeId: string): Promise<ProductAttributeDto[]>;
    addValue(actor: ModuleActor, attributeId: string, dto: AttributeValueDto): Promise<ProductAttributeDto[]>;
    updateValue(actor: ModuleActor, attributeId: string, valueId: string, dto: UpdateAttributeValueDto): Promise<ProductAttributeDto[]>;
    deleteValue(actor: ModuleActor, attributeId: string, valueId: string): Promise<ProductAttributeDto[]>;
    private assertUniqueValues;
    templates(actor: ModuleActor, search?: string): Promise<ProductTemplateListItemDto[]>;
    template(actor: ModuleActor, id: string): Promise<ProductTemplateDetailDto>;
    createTemplate(actor: ModuleActor, dto: CreateTemplateDto): Promise<ProductTemplateDetailDto>;
    updateTemplate(actor: ModuleActor, id: string, dto: UpdateTemplateDto): Promise<ProductTemplateDetailDto>;
    deleteTemplate(actor: ModuleActor, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
    generateVariants(actor: ModuleActor, templateId: string, dto: GenerateVariantsDto): Promise<GenerateVariantsResult>;
    variantInfo(actor: ModuleActor, productId: string): Promise<ProductVariantInfoDto>;
    private log;
}
export {};
