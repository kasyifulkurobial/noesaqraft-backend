import type { InventoryOverviewDto, LinkedOperationsSummaryDto, PaginatedResult, ProductStockSummaryDto, StockBalanceRowDto, StockMovementDto, StockValuationLayerDto, StockValuationResponseDto, StockMovesAnalysisDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { StockLedgerRepository } from './stock-ledger.repository';
import { StockOperationsRepository } from './stock-operations.repository';
import { InventoryValuationService } from './inventory-valuation.service';
import { QueryMovementsDto, QueryStockDto, QueryValuationDto, QueryValuationLayersDto, QueryMovesAnalysisDto } from './dto/inventory.dto';
export declare class InventoryReportsService {
    private readonly prisma;
    private readonly ledger;
    private readonly operations;
    private readonly valuation;
    constructor(prisma: PrismaService, ledger: StockLedgerRepository, operations: StockOperationsRepository, valuation: InventoryValuationService);
    overview(tenantId: string, companyId: string): Promise<InventoryOverviewDto>;
    stock(companyId: string, q: QueryStockDto): Promise<PaginatedResult<StockBalanceRowDto>>;
    movements(tenantId: string, companyId: string, q: QueryMovementsDto): Promise<PaginatedResult<StockMovementDto>>;
    productSummary(tenantId: string, companyId: string, productId: string): Promise<ProductStockSummaryDto>;
    linkedToSalesOrder(tenantId: string, companyId: string, salesOrderId: string): Promise<LinkedOperationsSummaryDto>;
    linkedToPurchaseOrder(tenantId: string, companyId: string, purchaseOrderId: string): Promise<LinkedOperationsSummaryDto>;
    valuationReport(tenantId: string, companyId: string, q: QueryValuationDto): Promise<StockValuationResponseDto>;
    valuationLayers(tenantId: string, companyId: string, q: QueryValuationLayersDto): Promise<PaginatedResult<StockValuationLayerDto>>;
    movesAnalysis(tenantId: string, companyId: string, q: QueryMovesAnalysisDto): Promise<StockMovesAnalysisDto>;
}
