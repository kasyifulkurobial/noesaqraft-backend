import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { StockReportGroupBy } from '@nusa-erp/core-manifest';
type Db = Prisma.TransactionClient | PrismaService;
export interface StockReportFilters {
    warehouseId?: string;
    locationId?: string;
    productId?: string;
    search?: string;
    page: number;
    limit: number;
}
export interface StockReportRow {
    productId: string | null;
    productName: string | null;
    productSku: string | null;
    baseUomSymbol: string | null;
    warehouseId: string | null;
    warehouseCode: string | null;
    warehouseName: string | null;
    locationId: string | null;
    locationCode: string | null;
    onHand: Prisma.Decimal;
    reserved: Prisma.Decimal;
    incoming: Prisma.Decimal;
    outgoing: Prisma.Decimal;
}
export declare class StockLedgerRepository {
    private readonly prisma;
    constructor(prisma: PrismaService);
    lockProducts(tx: Prisma.TransactionClient, companyId: string, productIds: string[]): Promise<void>;
    lockOperation(tx: Prisma.TransactionClient, tenantId: string, companyId: string, id: string): Promise<boolean>;
    lockSalesOrder(tx: Prisma.TransactionClient, tenantId: string, companyId: string, id: string): Promise<{
        status: string;
    } | null>;
    lockPurchaseOrder(tx: Prisma.TransactionClient, tenantId: string, companyId: string, id: string): Promise<{
        status: string;
    } | null>;
    subtreeIds(db: Db, companyId: string, locationId: string): Promise<string[]>;
    freePieces(db: Db, companyId: string, sourceLocationId: string, productId: string, lotId: string | null, base: Prisma.Decimal, excludeOperationId: string | undefined, taken: Map<string, Prisma.Decimal>): Promise<Array<{
        locationId: string;
        base: Prisma.Decimal;
    }>>;
    withAncestors(db: Db, companyId: string, locationIds: string[]): Promise<string[]>;
    private scope;
    onHandAtLocation(db: Db, companyId: string, locationId: string, productIds: string[], opts?: {
        exact?: boolean;
    }): Promise<Map<string, Prisma.Decimal>>;
    onHandOfLots(db: Db, companyId: string, locationId: string, lotIds: string[], opts?: {
        exact?: boolean;
    }): Promise<Map<string, Prisma.Decimal>>;
    onHandTotals(db: Db, companyId: string, productIds: string[]): Promise<Map<string, Prisma.Decimal>>;
    reservedAtLocation(db: Db, companyId: string, locationId: string, productIds: string[], excludeOperationId?: string, excludeHold?: {
        type: string;
        id: string;
    }, opts?: {
        exact?: boolean;
    }): Promise<Map<string, Prisma.Decimal>>;
    heldOnLots(db: Db, companyId: string, locationId: string, lotIds: string[], excludeHold?: {
        type: string;
        id: string;
    }, opts?: {
        exact?: boolean;
    }): Promise<Map<string, Prisma.Decimal>>;
    reservedOnLots(db: Db, companyId: string, locationId: string, lotIds: string[], excludeOperationId?: string, opts?: {
        exact?: boolean;
    }): Promise<Map<string, Prisma.Decimal>>;
    postedForOrderLines(db: Db, column: 'salesOrderLineId' | 'purchaseOrderLineId', orderLineIds: string[]): Promise<Map<string, Prisma.Decimal>>;
    productTotals(db: Db, companyId: string, productId: string): Promise<{
        onHand: Prisma.Decimal;
        reserved: Prisma.Decimal;
    }>;
    hasStockOrReservations(db: Db, companyId: string, locationIds: string[]): Promise<boolean>;
    countStockedProducts(db: Db, companyId: string): Promise<number>;
    stockReport(companyId: string, groupBy: StockReportGroupBy, f: StockReportFilters): Promise<{
        rows: StockReportRow[];
        total: number;
    }>;
}
export {};
