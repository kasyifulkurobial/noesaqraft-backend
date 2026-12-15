import type { TaxPeriodSummaryDto, WithholdingCertificateDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import type { InvoicingActor } from './invoices.service';
import type { QueryWithholdingCertificatesDto, UpdateWithholdingCertificateDto } from './dto/invoicing.dto';
export declare class WithholdingService {
    private readonly prisma;
    private readonly audit;
    constructor(prisma: PrismaService, audit: AuditService);
    list(actor: InvoicingActor, q: QueryWithholdingCertificatesDto): Promise<WithholdingCertificateDto[]>;
    update(actor: InvoicingActor, id: string, dto: UpdateWithholdingCertificateDto): Promise<WithholdingCertificateDto>;
    summary(actor: InvoicingActor, from?: string, to?: string): Promise<TaxPeriodSummaryDto>;
    private dateFilter;
    private range;
}
