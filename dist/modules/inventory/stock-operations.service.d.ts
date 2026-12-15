import { Prisma, StockOperationType } from '@prisma/client';
import type { LinkedOperationRef, PaginatedResult, StockOperationDetailDto, StockOperationListItemDto, ValidateStockOperationResult } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import { DomainEventsService } from '../../core/events/domain-events.service';
import { AuditService } from '../../core/audit/audit.service';
import { StockLedgerRepository } from './stock-ledger.repository';
import { StockOperationsRepository } from './stock-operations.repository';
import { WarehousesService } from './warehouses.service';
import { InventoryValuationService } from './inventory-valuation.service';
import { LotFefoService } from './lot-fefo.service';
import { PutawayRulesService } from './putaway-rules.service';
import { CancelStockOperationDto, CreateReturnOperationDto, CreateStockOperationDto, QueryOperationsDto, UpdateStockOperationDto, ValidateStockOperationDto } from './dto/inventory.dto';
export interface InventoryActor {
    tenantId: string;
    companyId: string;
    userId: string | null;
}
export type OrderKind = 'sales' | 'purchase';
export interface ImmediateStockRequest {
    type: 'DELIVERY' | 'RECEIPT';
    locationId: string;
    partnerId?: string | null;
    notes: string;
    lines: Array<{
        productId: string;
        uomId: string;
        quantity: Prisma.Decimal;
        lotId?: string | null;
    }>;
}
export interface ImmediateStockResult {
    operationId: string;
    documentNumber: string;
    lineIds: string[];
}
export interface ProductionStockRequest {
    componentLocationId: string;
    finishedLocationId: string;
    reference: string;
    consume: Array<{
        productId: string;
        uomId: string;
        quantity: Prisma.Decimal;
        lotId?: string | null;
    }>;
    produce: {
        productId: string;
        uomId: string;
        quantity: Prisma.Decimal;
        lots?: Array<{
            lotNumber: string;
            quantity: Prisma.Decimal;
        }>;
    };
    byProducts?: Array<{
        productId: string;
        uomId: string;
        quantity: Prisma.Decimal;
        costShare: Prisma.Decimal;
        lots?: Array<{
            lotNumber: string;
            quantity: Prisma.Decimal;
        }>;
    }>;
    holdSource?: {
        type: string;
        id: string;
    };
    laborCost: Prisma.Decimal;
}
export interface ProductionStockResult {
    consumeOperationId: string;
    produceOperationId: string;
    laborEntryId: string | null;
    materialCost: Prisma.Decimal;
    totalCost: Prisma.Decimal;
    unitCost: Prisma.Decimal;
    components: Array<{
        productId: string;
        totalValue: Prisma.Decimal;
        unitCost: Prisma.Decimal;
    }>;
    byProducts: Array<{
        productId: string;
        totalValue: Prisma.Decimal;
        unitCost: Prisma.Decimal;
    }>;
    producedLots: Array<{
        productId: string;
        lotId: string;
        lotNumber: string;
        quantity: Prisma.Decimal;
    }>;
}
export declare function reservationDue(config: {
    reservationMethod: string;
    reservationDaysBefore: number;
} | null, scheduledDate: Date, now: Date): boolean;
export declare class StockOperationsService {
    private readonly prisma;
    private readonly audit;
    private readonly repo;
    private readonly ledger;
    private readonly warehouses;
    private readonly valuation;
    private readonly hooks;
    private readonly fefo;
    private readonly events;
    private readonly putaway;
    private readonly logger;
    constructor(prisma: PrismaService, audit: AuditService, repo: StockOperationsRepository, ledger: StockLedgerRepository, warehouses: WarehousesService, valuation: InventoryValuationService, hooks: PostingHooksService, fefo: LotFefoService, events: DomainEventsService, putaway: PutawayRulesService);
    getOperation(actor: InventoryActor, id: string): Promise<StockOperationDetailDto>;
    getOperationType(actor: InventoryActor, id: string): Promise<StockOperationType>;
    listOperations(actor: InventoryActor, q: QueryOperationsDto): Promise<PaginatedResult<StockOperationListItemDto>>;
    create(actor: InventoryActor, dto: CreateStockOperationDto): Promise<StockOperationDetailDto>;
    update(actor: InventoryActor, id: string, dto: UpdateStockOperationDto): Promise<StockOperationDetailDto>;
    markReady(actor: InventoryActor, id: string, version: number): Promise<StockOperationDetailDto>;
    unreserve(actor: InventoryActor, id: string, version: number): Promise<StockOperationDetailDto>;
    private reserveLines;
    assignWaiting(actor: InventoryActor, locationIds: string[], productIds: string[]): Promise<void>;
    validate(actor: InventoryActor, id: string, dto: ValidateStockOperationDto): Promise<ValidateStockOperationResult>;
    postImmediate(tx: Prisma.TransactionClient, actor: InventoryActor, req: ImmediateStockRequest): Promise<ImmediateStockResult>;
    postProduction(tx: Prisma.TransactionClient, actor: InventoryActor, req: ProductionStockRequest): Promise<ProductionStockResult>;
    private prepareLines;
    private assertLotBalances;
    private postPlain;
    postTransfer(tx: Prisma.TransactionClient, actor: InventoryActor, req: {
        fromLocationId: string;
        toLocationId: string;
        notes: string;
        lines: Array<{
            productId: string;
            uomId: string;
            quantity: Prisma.Decimal;
            lotId?: string | null;
        }>;
    }): Promise<{
        operationId: string;
        documentNumber: string;
    }>;
    postSubcontractConsumption(tx: Prisma.TransactionClient, actor: InventoryActor, req: {
        locationId: string;
        reference: string;
        lines: Array<{
            productId: string;
            uomId: string;
            quantity: Prisma.Decimal;
            lotId?: string | null;
        }>;
    }): Promise<{
        operationId: string;
        documentNumber: string;
        materialCost: Prisma.Decimal;
        components: Array<{
            productId: string;
            totalValue: Prisma.Decimal;
        }>;
    }>;
    cancel(actor: InventoryActor, id: string, dto: CancelStockOperationDto): Promise<StockOperationDetailDto>;
    remove(actor: InventoryActor, id: string): Promise<void>;
    ensureOperationForOrder(actor: InventoryActor, kind: OrderKind, orderId: string, only?: Map<string, Prisma.Decimal>): Promise<{
        operation: LinkedOperationRef | null;
        created: boolean;
    }>;
    syncOpenOperationsWithOrder(actor: InventoryActor, kind: OrderKind, orderId: string, lineIds?: string[], allowNew?: boolean): Promise<void>;
    cancelOpenOperationsForOrder(actor: InventoryActor, kind: OrderKind, orderId: string): Promise<number>;
    private lockAndLoad;
    private bumpStatus;
    private cancelLocked;
    private piecesFromLocations;
    private spreadSource;
    private reservesAutomatically;
    reserveDueOperations(scope?: {
        tenantId: string;
        companyId: string;
    }): Promise<number>;
    private reserveFor;
    private releaseReservations;
    private assertAvailable;
    private assertWithinOrder;
    private resolvePartner;
    private buildLines;
    createReturn(actor: InventoryActor, id: string, dto: CreateReturnOperationDto): Promise<StockOperationDetailDto>;
    private log;
}
