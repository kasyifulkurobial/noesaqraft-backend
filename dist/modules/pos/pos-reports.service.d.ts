import type { PageResult, PosOverviewDto, PosPaymentDto, PosReportDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CompanyProfileService } from '../../core/companies/company-profile.service';
import { PdfService } from '../../common/pdf/pdf.service';
import { PosActor } from './pos-access';
import { PosConfigService } from './pos-config.service';
import { PosOrdersService } from './pos-orders.service';
import { QueryPaymentsDto, QueryReportDto } from './dto/pos.dto';
export declare class PosReportsService {
    private readonly prisma;
    private readonly pdf;
    private readonly config;
    private readonly orders;
    private readonly companyProfile;
    constructor(prisma: PrismaService, pdf: PdfService, config: PosConfigService, orders: PosOrdersService, companyProfile: CompanyProfileService);
    overview(actor: PosActor): Promise<PosOverviewDto>;
    payments(actor: PosActor, q: QueryPaymentsDto): Promise<PageResult<PosPaymentDto>>;
    report(actor: PosActor, q: QueryReportDto): Promise<PosReportDto>;
    relatedCount(actor: PosActor, link: {
        productId?: string;
        customerId?: string;
    }): Promise<{
        count: number;
    }>;
    receiptPdf(actor: PosActor, orderId: string): Promise<{
        buffer: Buffer;
        filename: string;
    }>;
}
