import { User } from '@prisma/client';
import { QuotationTemplatesService } from './quotation-templates.service';
import { CreateQuotationTemplateDto, UpdateQuotationTemplateDto } from './dto/sales.dto';
export declare const QuotationTemplatesActiveGuard: import("@nestjs/common").Type<import("@nestjs/common").CanActivate>;
export declare class QuotationTemplatesController {
    private readonly service;
    constructor(service: QuotationTemplatesService);
    list(user: User): Promise<import("@nusa-erp/core-manifest").QuotationTemplateDto[]>;
    getById(user: User, id: string): Promise<import("@nusa-erp/core-manifest").QuotationTemplateDto>;
    create(user: User, dto: CreateQuotationTemplateDto): Promise<import("@nusa-erp/core-manifest").QuotationTemplateDto>;
    update(user: User, id: string, dto: UpdateQuotationTemplateDto): Promise<import("@nusa-erp/core-manifest").QuotationTemplateDto>;
    delete(user: User, id: string): Promise<{
        success: boolean;
        id: string;
    }>;
}
