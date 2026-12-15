import type { Response } from 'express';
import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { WarehousesService } from './warehouses.service';
import { StockOperationsService } from './stock-operations.service';
import { InventoryReportsService } from './inventory-reports.service';
import { CreateRevaluationDto } from './dto/putaway.dto';
import { InventoryRevaluationService } from './inventory-revaluation.service';
import { InventoryPdfService } from './inventory-pdf.service';
import { CancelStockOperationDto, CreateReturnOperationDto, CreateStockLocationDto, CreateStockOperationDto, CreateWarehouseDto, OperationVersionDto, QueryLocationsDto, QueryMovementsDto, QueryMovesAnalysisDto, QueryOperationsDto, QueryStockDto, QueryValuationDto, QueryValuationLayersDto, UpdateStockLocationDto, UpdateStockOperationDto, UpdateWarehouseDto, ValidateStockOperationDto } from './dto/inventory.dto';
export declare class InventoryController {
    private readonly warehouses;
    private readonly operations;
    private readonly reports;
    private readonly revaluation;
    private readonly pdf;
    constructor(warehouses: WarehousesService, operations: StockOperationsService, reports: InventoryReportsService, revaluation: InventoryRevaluationService, pdf: InventoryPdfService);
    overview(user: AuthenticatedRequestUser): Promise<import("@nusa-erp/core-manifest").InventoryOverviewDto>;
    stock(user: AuthenticatedRequestUser, q: QueryStockDto): Promise<import("@nusa-erp/core-manifest").PaginatedResult<import("@nusa-erp/core-manifest").StockBalanceRowDto>>;
    valuation(user: AuthenticatedRequestUser, q: QueryValuationDto): Promise<import("@nusa-erp/core-manifest").StockValuationResponseDto>;
    revaluations(user: AuthenticatedRequestUser, q: QueryValuationLayersDto): Promise<import("@nusa-erp/core-manifest").PaginatedResult<import("@nusa-erp/core-manifest").StockRevaluationDto>>;
    revalue(user: AuthenticatedRequestUser, dto: CreateRevaluationDto): Promise<import("@nusa-erp/core-manifest").StockRevaluationDto>;
    valuationLayers(user: AuthenticatedRequestUser, q: QueryValuationLayersDto): Promise<import("@nusa-erp/core-manifest").PaginatedResult<import("@nusa-erp/core-manifest").StockValuationLayerDto>>;
    movements(user: AuthenticatedRequestUser, q: QueryMovementsDto): Promise<import("@nusa-erp/core-manifest").PaginatedResult<import("@nusa-erp/core-manifest").StockMovementDto>>;
    movesAnalysis(user: AuthenticatedRequestUser, q: QueryMovesAnalysisDto): Promise<import("@nusa-erp/core-manifest").StockMovesAnalysisDto>;
    productSummary(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").ProductStockSummaryDto>;
    listWarehouses(user: AuthenticatedRequestUser, includeInactive?: string): Promise<import("@nusa-erp/core-manifest").WarehouseDto[]>;
    getWarehouse(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").WarehouseDto>;
    createWarehouse(user: AuthenticatedRequestUser, dto: CreateWarehouseDto): Promise<import("@nusa-erp/core-manifest").WarehouseDto>;
    updateWarehouse(user: AuthenticatedRequestUser, id: string, dto: UpdateWarehouseDto): Promise<import("@nusa-erp/core-manifest").WarehouseDto>;
    listLocations(user: AuthenticatedRequestUser, q: QueryLocationsDto): Promise<import("@nusa-erp/core-manifest").StockLocationDto[]>;
    getLocation(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").StockLocationDto>;
    createLocation(user: AuthenticatedRequestUser, dto: CreateStockLocationDto): Promise<import("@nusa-erp/core-manifest").StockLocationDto>;
    updateLocation(user: AuthenticatedRequestUser, id: string, dto: UpdateStockLocationDto): Promise<import("@nusa-erp/core-manifest").StockLocationDto>;
    listOperations(user: AuthenticatedRequestUser, q: QueryOperationsDto): Promise<import("@nusa-erp/core-manifest").PaginatedResult<import("@nusa-erp/core-manifest").StockOperationListItemDto>>;
    reserveDue(user: AuthenticatedRequestUser): Promise<{
        reserved: number;
    }>;
    getOperation(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").StockOperationDetailDto>;
    operationPdf(user: AuthenticatedRequestUser, id: string, format: string | undefined, res: Response): Promise<void>;
    deleteOperation(user: AuthenticatedRequestUser, id: string): Promise<void>;
    createOperation(user: AuthenticatedRequestUser, dto: CreateStockOperationDto): Promise<import("@nusa-erp/core-manifest").StockOperationDetailDto>;
    updateOperation(user: AuthenticatedRequestUser, id: string, dto: UpdateStockOperationDto): Promise<import("@nusa-erp/core-manifest").StockOperationDetailDto>;
    markReady(user: AuthenticatedRequestUser, id: string, dto: OperationVersionDto): Promise<import("@nusa-erp/core-manifest").StockOperationDetailDto>;
    unreserve(user: AuthenticatedRequestUser, id: string, dto: OperationVersionDto): Promise<import("@nusa-erp/core-manifest").StockOperationDetailDto>;
    validate(user: AuthenticatedRequestUser, id: string, dto: ValidateStockOperationDto): Promise<import("@nusa-erp/core-manifest").ValidateStockOperationResult>;
    cancel(user: AuthenticatedRequestUser, id: string, dto: CancelStockOperationDto): Promise<import("@nusa-erp/core-manifest").StockOperationDetailDto>;
    createReturn(user: AuthenticatedRequestUser, id: string, dto: CreateReturnOperationDto): Promise<import("@nusa-erp/core-manifest").StockOperationDetailDto>;
    salesOrderSummary(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").LinkedOperationsSummaryDto>;
    purchaseOrderSummary(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").LinkedOperationsSummaryDto>;
    createDeliveryForOrder(user: AuthenticatedRequestUser, id: string): Promise<{
        operation: import("@nusa-erp/core-manifest").LinkedOperationRef | null;
        created: boolean;
    }>;
    createReceiptForOrder(user: AuthenticatedRequestUser, id: string): Promise<{
        operation: import("@nusa-erp/core-manifest").LinkedOperationRef | null;
        created: boolean;
    }>;
}
