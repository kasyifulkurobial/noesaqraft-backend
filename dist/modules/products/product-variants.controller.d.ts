import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { ProductVariantsService } from './product-variants.service';
import { AttributeDto, AttributeValueDto, CreateTemplateDto, GenerateVariantsDto, UpdateAttributeDto, UpdateAttributeValueDto, UpdateTemplateDto } from './dto/product-variants.dto';
export declare class ProductVariantsController {
    private readonly variants;
    constructor(variants: ProductVariantsService);
    attributes(user: AuthenticatedRequestUser): Promise<import("@nusa-erp/core-manifest").ProductAttributeDto[]>;
    createAttribute(user: AuthenticatedRequestUser, dto: AttributeDto): Promise<import("@nusa-erp/core-manifest").ProductAttributeDto[]>;
    updateAttribute(user: AuthenticatedRequestUser, id: string, dto: UpdateAttributeDto): Promise<import("@nusa-erp/core-manifest").ProductAttributeDto[]>;
    deleteAttribute(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").ProductAttributeDto[]>;
    addValue(user: AuthenticatedRequestUser, id: string, dto: AttributeValueDto): Promise<import("@nusa-erp/core-manifest").ProductAttributeDto[]>;
    updateValue(user: AuthenticatedRequestUser, id: string, valueId: string, dto: UpdateAttributeValueDto): Promise<import("@nusa-erp/core-manifest").ProductAttributeDto[]>;
    deleteValue(user: AuthenticatedRequestUser, id: string, valueId: string): Promise<import("@nusa-erp/core-manifest").ProductAttributeDto[]>;
    templates(user: AuthenticatedRequestUser, search?: string): Promise<import("@nusa-erp/core-manifest").ProductTemplateListItemDto[]>;
    template(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").ProductTemplateDetailDto>;
    createTemplate(user: AuthenticatedRequestUser, dto: CreateTemplateDto): Promise<import("@nusa-erp/core-manifest").ProductTemplateDetailDto>;
    updateTemplate(user: AuthenticatedRequestUser, id: string, dto: UpdateTemplateDto): Promise<import("@nusa-erp/core-manifest").ProductTemplateDetailDto>;
    deleteTemplate(user: AuthenticatedRequestUser, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
    generate(user: AuthenticatedRequestUser, id: string, dto: GenerateVariantsDto): Promise<import("@nusa-erp/core-manifest").GenerateVariantsResult>;
    variantInfo(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").ProductVariantInfoDto>;
}
