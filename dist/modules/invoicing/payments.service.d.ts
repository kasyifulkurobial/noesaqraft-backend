import type { PaginatedResult, PaymentDetailDto, PaymentListItemDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { InvoicingRepository } from './invoicing.repository';
import { LedgerService } from './ledger.service';
import { InvoicesService, InvoicingActor } from './invoices.service';
import { AuditService } from '../../core/audit/audit.service';
import { CancelDto, QueryPaymentsDto, RefundPaymentDto, RegisterPaymentDto } from './dto/invoicing.dto';
export declare class PaymentsService {
    private readonly prisma;
    private readonly repo;
    private readonly ledger;
    private readonly invoices;
    private readonly audit;
    constructor(prisma: PrismaService, repo: InvoicingRepository, ledger: LedgerService, invoices: InvoicesService, audit: AuditService);
    get(actor: InvoicingActor, id: string): Promise<PaymentDetailDto>;
    list(actor: InvoicingActor, q: QueryPaymentsDto): Promise<PaginatedResult<PaymentListItemDto>>;
    register(actor: InvoicingActor, dto: RegisterPaymentDto): Promise<PaymentDetailDto>;
    refund(actor: InvoicingActor, sourceId: string, dto: RefundPaymentDto): Promise<PaymentDetailDto>;
    cancel(actor: InvoicingActor, id: string, dto: CancelDto): Promise<PaymentDetailDto>;
    private byKey;
    private logIn;
}
