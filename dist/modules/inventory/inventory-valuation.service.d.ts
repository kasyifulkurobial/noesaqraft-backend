import { Prisma } from '@prisma/client';
import type { PaginatedResult, StockValuationLayerDto, StockValuationResponseDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { LedgerService } from '../invoicing/ledger.service';
import { QueryValuationDto, QueryValuationLayersDto } from './dto/inventory.dto';
import type { InventoryActor } from './stock-operations.service';
export declare class InventoryValuationService {
    private readonly prisma;
    private readonly ledgerService;
    constructor(prisma: PrismaService, ledgerService: LedgerService);
    recordOperationValuation(tx: Prisma.TransactionClient, actor: InventoryActor, operationId: string): Promise<void>;
    private onHandBeforeOperation;
    private refreshFifoAverageCost;
    addValueToReceiptLine(tx: Prisma.TransactionClient, actor: InventoryActor, req: {
        operationId: string;
        operationLineId: string;
        amount: Prisma.Decimal;
        consumeOperationId: string;
        reference: string;
    }): Promise<{
        serviceValue: Prisma.Decimal;
    }>;
    postProductionLabor(tx: Prisma.TransactionClient, actor: InventoryActor, operationId: string, reference: string, amount: Prisma.Decimal): Promise<string | null>;
    getValuationReport(tenantId: string, companyId: string, q: QueryValuationDto): Promise<StockValuationResponseDto>;
    getValuationLayers(tenantId: string, companyId: string, q: QueryValuationLayersDto): Promise<PaginatedResult<StockValuationLayerDto>>;
    private currentOwnedOnHand;
    private openFifoValueByProduct;
}
