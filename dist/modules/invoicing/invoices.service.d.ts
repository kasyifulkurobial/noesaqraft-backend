import { Prisma, TaxIdType } from '@prisma/client';
import type { InvoiceDetailDto, InvoiceListItemDto, InvoiceRef, OutstandingCreditDto, PaginatedResult } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { InvoicingRepository } from './invoicing.repository';
import { LedgerService } from './ledger.service';
import { TaxesService } from '../../core/taxes/taxes.service';
import { documentTotals } from '../../core/taxes/tax-amounts';
import { ApplyCreditDto, CancelDto, CreateInvoiceDto, QueryInvoicesDto, UpdateInvoiceDto } from './dto/invoicing.dto';
import { OrderQuantitiesService } from './order-quantities.service';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
export interface InvoicingActor {
    tenantId: string;
    companyId: string;
    userId: string | null;
}
export type LineCreate = Omit<Prisma.InvoiceLineUncheckedCreateInput, 'invoiceId'>;
export declare const CONCURRENCY_MESSAGE = "Concurrency conflict: the document was changed by another user. Reload the data and try again.";
export declare const TX_OPTIONS: {
    timeout: number;
    maxWait: number;
};
export declare function paymentStateFor(total: Prisma.Decimal, paid: Prisma.Decimal): 'NOT_PAID' | 'PARTIAL' | 'PAID';
export declare const totalsOf: typeof documentTotals;
export declare class InvoicesService {
    private readonly prisma;
    private readonly audit;
    private readonly repo;
    private readonly ledger;
    private readonly quantities;
    private readonly hooks;
    private readonly taxes;
    constructor(prisma: PrismaService, audit: AuditService, repo: InvoicingRepository, ledger: LedgerService, quantities: OrderQuantitiesService, hooks: PostingHooksService, taxes: TaxesService);
    get(actor: InvoicingActor, id: string): Promise<InvoiceDetailDto>;
    list(actor: InvoicingActor, q: QueryInvoicesDto): Promise<PaginatedResult<InvoiceListItemDto>>;
    create(actor: InvoicingActor, dto: CreateInvoiceDto): Promise<InvoiceDetailDto>;
    update(actor: InvoicingActor, id: string, dto: UpdateInvoiceDto): Promise<InvoiceDetailDto>;
    deleteDraft(actor: InvoicingActor, id: string): Promise<{
        id: string;
        deleted: true;
    }>;
    duplicate(actor: InvoicingActor, id: string): Promise<InvoiceDetailDto>;
    resetToDraft(actor: InvoicingActor, id: string, version?: number): Promise<InvoiceDetailDto>;
    post(actor: InvoicingActor, id: string, version: number): Promise<InvoiceDetailDto>;
    cancel(actor: InvoicingActor, id: string, dto: CancelDto): Promise<InvoiceDetailDto>;
    createCreditNote(actor: InvoicingActor, originalId: string): Promise<{
        invoice: InvoiceRef;
        created: boolean;
    }>;
    resolvePartner(actor: InvoicingActor, partnerId: string, side: 'CUSTOMER' | 'VENDOR'): Promise<InvoicePartner>;
    private assertUniqueVendorReference;
    private resolveLineTaxes;
    private buildManualLines;
    private applyLinkedLineEdits;
    private standardPriceDifferences;
    private buildEntryLines;
    private generateWithholdingCertificates;
    private refreshOrderStatus;
    private assertCreditNoteWithinOriginal;
    private assertCreditNoteLinesWithinOriginal;
    private applyCreditNote;
    reapplyCreditNotes(tx: Prisma.TransactionClient, actor: InvoicingActor, invoiceIds: string[]): Promise<void>;
    outstandingCredits(actor: InvoicingActor, invoiceId: string): Promise<OutstandingCreditDto[]>;
    applyCredit(actor: InvoicingActor, invoiceId: string, dto: ApplyCreditDto): Promise<InvoiceDetailDto>;
    removeCredit(actor: InvoicingActor, invoiceId: string, allocationId: string): Promise<InvoiceDetailDto>;
    reverseAllocation(tx: Prisma.TransactionClient, allocationId: string, invoiceId: string, creditNoteId: string | null, amount: Prisma.Decimal): Promise<void>;
    adjustPaid(tx: Prisma.TransactionClient, invoiceId: string, delta: Prisma.Decimal): Promise<void>;
    log(actor: InvoicingActor, action: string, entityId: string, payload: Record<string, unknown>): Promise<void>;
    private logIn;
}
export interface InvoicePartner {
    id: string;
    name: string;
    address: string | null;
    taxIdType: TaxIdType | null;
    taxIdNumber: string | null;
    nitku: string | null;
}
export declare const partnerSnapshot: (p: InvoicePartner) => {
    partnerTaxIdTypeSnapshot: import("@prisma/client").$Enums.TaxIdType | null;
    partnerTaxIdSnapshot: string | null;
    partnerNitkuSnapshot: string | null;
    partnerId: string;
    partnerNameSnapshot: string;
    partnerAddressSnapshot: string | null;
};
