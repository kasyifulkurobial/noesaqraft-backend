import { Prisma, StockOperationType } from '@prisma/client';
import type { StockLocationDto, WarehouseDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { StockLedgerRepository } from './stock-ledger.repository';
import { CreateStockLocationDto, CreateWarehouseDto, QueryLocationsDto, UpdateStockLocationDto, UpdateWarehouseDto } from './dto/inventory.dto';
type Db = Prisma.TransactionClient | PrismaService;
export interface OperationLocations {
    sourceLocationId: string;
    destinationLocationId: string;
    warehouseId: string | null;
}
export declare const SUBCONTRACT_LOCATION_PREFIX = "SUBCON/";
export declare const subcontractLocationCode: (partnerId: string) => string;
export declare class WarehousesService {
    private readonly prisma;
    private readonly audit;
    private readonly ledger;
    constructor(prisma: PrismaService, audit: AuditService, ledger: StockLedgerRepository);
    listWarehouses(tenantId: string, companyId: string, includeInactive?: boolean): Promise<WarehouseDto[]>;
    getWarehouse(tenantId: string, companyId: string, id: string): Promise<WarehouseDto>;
    createWarehouse(tenantId: string, companyId: string, userId: string | null, dto: CreateWarehouseDto): Promise<WarehouseDto>;
    updateWarehouse(tenantId: string, companyId: string, userId: string | null, id: string, dto: UpdateWarehouseDto): Promise<WarehouseDto>;
    listLocations(tenantId: string, companyId: string, q: QueryLocationsDto): Promise<StockLocationDto[]>;
    getLocation(tenantId: string, companyId: string, id: string): Promise<StockLocationDto>;
    createLocation(tenantId: string, companyId: string, userId: string | null, dto: CreateStockLocationDto): Promise<StockLocationDto>;
    updateLocation(tenantId: string, companyId: string, userId: string | null, id: string, dto: UpdateStockLocationDto): Promise<StockLocationDto>;
    getOrCreateVirtualScrapLocation(db: Db, tenantId: string, companyId: string): Promise<string>;
    ensureSubcontractLocation(db: Db, tenantId: string, companyId: string, partnerId: string): Promise<string>;
    findSubcontractLocation(db: Db, companyId: string, partnerId: string): Promise<string | null>;
    ensureVirtualLocations(db: Db, tenantId: string, companyId: string): Promise<Record<'SUPPLIER' | 'CUSTOMER' | 'INVENTORY_ADJUSTMENT' | 'PRODUCTION', string>>;
    resolveOperationLocations(db: Db, tenantId: string, companyId: string, type: StockOperationType, requested: {
        sourceLocationId?: string;
        destinationLocationId?: string;
        warehouseId?: string | null;
    }): Promise<OperationLocations>;
    private defaultStockLocationId;
    private assertValidParent;
    private assertNoCycle;
    private assertLocationsCanBeArchived;
    private syncWarehouseRoutingLocations;
    private toWarehouseDto;
    private checkedStorageCategory;
    private toLocationDto;
}
export {};
