import { Prisma, StockOperationType } from '@prisma/client';
import type { LinkedOperationsSummaryDto, PaginatedResult, StockMovementDto, StockOperationDetailDto, StockOperationListItemDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { QueryMovementsDto, QueryOperationsDto } from './dto/inventory.dto';
type Db = Prisma.TransactionClient | PrismaService;
export declare class StockOperationsRepository {
    private readonly prisma;
    constructor(prisma: PrismaService);
    generateDocumentNumber(tx: Prisma.TransactionClient, tenantId: string, companyId: string, type: StockOperationType, customPrefix?: string | null): Promise<string>;
    findDetail(db: Db, tenantId: string, companyId: string, id: string): Promise<StockOperationDetailDto | null>;
    findMany(tenantId: string, companyId: string, q: QueryOperationsDto): Promise<PaginatedResult<StockOperationListItemDto>>;
    linkedSummary(tenantId: string, companyId: string, link: {
        salesOrderId?: string;
        purchaseOrderId?: string;
    }): Promise<LinkedOperationsSummaryDto>;
    findMovements(tenantId: string, companyId: string, q: QueryMovementsDto): Promise<PaginatedResult<StockMovementDto>>;
    recentMovements(tenantId: string, companyId: string, take: number): Promise<StockMovementDto[]>;
    private toListDto;
    private toDetailDto;
}
export {};
