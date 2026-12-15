import { Prisma } from '@prisma/client';
import type { InvoiceDetailDto, InvoiceListItemDto, InvoiceRef, JournalEntryDto, PaginatedResult, PaymentDetailDto, PaymentListItemDto, WithholdingCertificateDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { QueryInvoicesDto, QueryPaymentsDto } from './dto/invoicing.dto';
type Db = Prisma.TransactionClient | PrismaService;
export declare const invoiceRefSelect: {
    id: true;
    documentNumber: true;
    documentType: true;
    isDownPayment: true;
    status: true;
    paymentState: true;
    totalAmount: true;
};
declare const listInclude: {
    partner: {
        select: {
            name: true;
        };
    };
    paymentTerm: {
        select: {
            id: true;
            name: true;
        };
    };
    salesOrder: {
        select: {
            documentNumber: true;
        };
    };
    purchaseOrder: {
        select: {
            documentNumber: true;
        };
    };
    reversedInvoice: {
        select: {
            documentNumber: true;
        };
    };
};
export declare const entryInclude: {
    journal: {
        select: {
            code: true;
        };
    };
    reversedBy: {
        select: {
            id: true;
        };
    };
    lines: {
        orderBy: {
            sequence: "asc";
        };
        include: {
            account: {
                select: {
                    code: true;
                    name: true;
                };
            };
            partner: {
                select: {
                    name: true;
                };
            };
        };
    };
};
export declare class InvoicingRepository {
    private readonly prisma;
    constructor(prisma: PrismaService);
    generateNumber(tx: Prisma.TransactionClient, tenantId: string, companyId: string, sequenceType: string, prefix: string, date: Date): Promise<string>;
    lockInvoices(tx: Prisma.TransactionClient, tenantId: string, companyId: string, ids: string[]): Promise<number>;
    lockOrder(tx: Prisma.TransactionClient, table: 'sales' | 'purchase', tenantId: string, companyId: string, id: string): Promise<{
        status: string;
    } | null>;
    findDetail(db: Db, tenantId: string, companyId: string, id: string): Promise<InvoiceDetailDto | null>;
    findMany(tenantId: string, companyId: string, q: QueryInvoicesDto): Promise<PaginatedResult<InvoiceListItemDto>>;
    findPayment(db: Db, tenantId: string, companyId: string, id: string): Promise<PaymentDetailDto | null>;
    findPayments(tenantId: string, companyId: string, q: QueryPaymentsDto): Promise<PaginatedResult<PaymentListItemDto>>;
    unallocatedPayments(db: Db, tenantId: string, companyId: string, f: {
        partnerId?: string;
        partnerType?: 'CUSTOMER' | 'VENDOR';
        direction?: 'INBOUND' | 'OUTBOUND';
        asOf?: Date;
        paymentId?: string;
    }): Promise<Array<{
        id: string;
        paymentNumber: string;
        paymentDate: Date;
        partnerId: string;
        amount: Prisma.Decimal;
        unallocated: Prisma.Decimal;
    }>>;
    recentPayments(tenantId: string, companyId: string, take: number): Promise<PaymentListItemDto[]>;
    toListDto(inv: Prisma.InvoiceGetPayload<{
        include: typeof listInclude;
    }>): InvoiceListItemDto;
}
export declare function toRef(r: Prisma.InvoiceGetPayload<{
    select: typeof invoiceRefSelect;
}>): InvoiceRef;
export declare function toEntryDto(e: Prisma.JournalEntryGetPayload<{
    include: typeof entryInclude;
}>): JournalEntryDto;
export declare function toWithholdingCertificateDto(c: Prisma.WithholdingCertificateGetPayload<Record<string, never>>, invoiceNumber: string | null, invoiceDocumentType: InvoiceDetailDto['documentType']): WithholdingCertificateDto;
export {};
