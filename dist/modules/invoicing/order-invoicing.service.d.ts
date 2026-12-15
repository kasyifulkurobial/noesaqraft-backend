import type { ContactInvoicingSummaryDto, GeneratedInvoiceResult, OrderInvoicingSummaryDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { InvoicingRepository } from './invoicing.repository';
import { LedgerService } from './ledger.service';
import { InvoicesService, InvoicingActor } from './invoices.service';
import { OrderKind, OrderQuantitiesService } from './order-quantities.service';
import { CreateFromPurchaseOrderDto, CreateFromSalesOrderDto } from './dto/invoicing.dto';
export declare class OrderInvoicingService {
    private readonly prisma;
    private readonly repo;
    private readonly ledger;
    private readonly invoices;
    private readonly quantities;
    constructor(prisma: PrismaService, repo: InvoicingRepository, ledger: LedgerService, invoices: InvoicesService, quantities: OrderQuantitiesService);
    fromSalesOrder(actor: InvoicingActor, salesOrderId: string, dto: CreateFromSalesOrderDto): Promise<GeneratedInvoiceResult>;
    recurringFromSalesOrder(actor: InvoicingActor, salesOrderId: string, periodKey: string): Promise<GeneratedInvoiceResult>;
    fromPurchaseOrder(actor: InvoicingActor, purchaseOrderId: string, dto: CreateFromPurchaseOrderDto): Promise<GeneratedInvoiceResult>;
    orderSummary(actor: InvoicingActor, kind: OrderKind, orderId: string): Promise<OrderInvoicingSummaryDto>;
    contactSummary(actor: InvoicingActor, contactId: string): Promise<ContactInvoicingSummaryDto>;
    private invoiceableLines;
    private downPaymentTax;
    private downPaymentDeductions;
    private createDraft;
    private lockConfirmed;
    private byRequestKey;
    private replayOnRace;
    private afterGenerate;
    private required;
}
