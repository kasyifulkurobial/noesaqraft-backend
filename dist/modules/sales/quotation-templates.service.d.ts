import { PrismaService } from '../../core/prisma/prisma.service';
import type { CreateQuotationTemplateInput, QuotationTemplateDto, UpdateQuotationTemplateInput } from '@nusa-erp/core-manifest';
export interface SalesActor {
    tenantId: string;
    companyId: string;
    userId: string;
}
export declare class QuotationTemplatesService {
    private readonly prisma;
    constructor(prisma: PrismaService);
    list(actor: SalesActor): Promise<QuotationTemplateDto[]>;
    getById(actor: SalesActor, id: string): Promise<QuotationTemplateDto>;
    private assertUoms;
    create(actor: SalesActor, dto: CreateQuotationTemplateInput): Promise<QuotationTemplateDto>;
    update(actor: SalesActor, id: string, dto: UpdateQuotationTemplateInput): Promise<QuotationTemplateDto>;
    delete(actor: SalesActor, id: string): Promise<{
        success: boolean;
        id: string;
    }>;
}
