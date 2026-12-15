import { Invoice, InvoiceLine, Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { InvoicingRepository } from './invoicing.repository';
import { TaxSnapshot } from '../../core/taxes/tax-amounts';
type Db = Prisma.TransactionClient | PrismaService;
export type OrderKind = 'sales' | 'purchase';
export interface OrderLineInfo {
    id: string;
    productId: string | null;
    productName: string;
    productSku: string | null;
    productType: string | null;
    purchasePolicy: 'ORDERED' | 'RECEIVED';
    salesInvoicePolicy: 'ORDERED' | 'DELIVERED';
    description: string | null;
    quantity: Prisma.Decimal;
    uomId: string;
    uomName: string;
    unitPrice: Prisma.Decimal;
    discountPercent: Prisma.Decimal;
    uomFactor: Prisma.Decimal;
    baseFactor: Prisma.Decimal | null;
    tax: TaxSnapshot;
    analyticDistribution: Record<string, number> | null;
}
export declare class OrderQuantitiesService {
    private readonly prisma;
    private readonly repo;
    constructor(prisma: PrismaService, repo: InvoicingRepository);
    orderLines(db: Db, kind: OrderKind, orderId: string): Promise<OrderLineInfo[]>;
    refreshSalesInvoiceStatus(tx: Prisma.TransactionClient, salesOrderId: string): Promise<void>;
    refreshPurchaseStatus(db: Db, purchaseOrderId: string): Promise<void>;
    invoicedQuantities(db: Db, kind: OrderKind, lineIds: string[], statuses: readonly ('DRAFT' | 'POSTED')[], excludeInvoiceId?: string): Promise<Map<string, Prisma.Decimal>>;
    shippedQuantities(db: Db, kind: OrderKind, lines: OrderLineInfo[]): Promise<Map<string, Prisma.Decimal>>;
    inventoryInstalled(db: Db, tenantId: string): Promise<boolean>;
    regularInvoicedAmount(db: Db, salesOrderId: string, statuses: readonly ('DRAFT' | 'POSTED')[], excludeInvoiceId?: string): Promise<Prisma.Decimal>;
    creditedAmount(db: Db, invoiceId: string): Promise<Prisma.Decimal>;
    downPaymentAmount(db: Db, salesOrderId: string, statuses: readonly ('DRAFT' | 'POSTED')[], excludeInvoiceId?: string): Promise<Prisma.Decimal>;
    undeductedDownPayments(db: Db, salesOrderId: string, statuses: readonly ('DRAFT' | 'POSTED')[], excludeInvoiceId?: string): Promise<Prisma.Decimal>;
    deductedAmount(db: Db, downPaymentId: string, excludeInvoiceId?: string): Promise<Prisma.Decimal>;
    assertPostable(tx: Prisma.TransactionClient, actor: {
        tenantId: string;
        companyId: string;
    }, inv: Invoice & {
        lines: InvoiceLine[];
    }): Promise<void>;
}
export {};
