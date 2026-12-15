import { type EfakturExportResult, type EfakturListDto, type EfakturRowDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import type { InvoicingActor } from './invoices.service';
import type { UpdateEfakturDto } from './dto/invoicing.dto';
export declare class EfakturService {
    private readonly prisma;
    private readonly audit;
    constructor(prisma: PrismaService, audit: AuditService);
    list(actor: InvoicingActor, from?: string, to?: string): Promise<EfakturListDto>;
    exportXml(actor: InvoicingActor, invoiceIds: string[]): Promise<EfakturExportResult>;
    update(actor: InvoicingActor, id: string, dto: UpdateEfakturDto): Promise<EfakturRowDto>;
    private scope;
    private seller;
    private range;
    private transactionCode;
    private row;
    private issues;
    private toCoretax;
    private toGoodService;
}
