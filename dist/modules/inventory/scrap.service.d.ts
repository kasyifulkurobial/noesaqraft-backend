import type { PaginatedResult, ScrapOrderDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { StockLedgerRepository } from './stock-ledger.repository';
import { WarehousesService } from './warehouses.service';
import { InventoryValuationService } from './inventory-valuation.service';
import { CreateScrapOrderDto, QueryScrapOrdersDto, ValidateScrapOrderDto } from './dto/inventory.dto';
import type { InventoryActor } from './stock-operations.service';
export declare class ScrapService {
    private readonly prisma;
    private readonly audit;
    private readonly ledger;
    private readonly warehouses;
    private readonly valuation;
    private readonly logger;
    constructor(prisma: PrismaService, audit: AuditService, ledger: StockLedgerRepository, warehouses: WarehousesService, valuation: InventoryValuationService);
    findAll(actor: InventoryActor, q: QueryScrapOrdersDto): Promise<PaginatedResult<ScrapOrderDto>>;
    findById(actor: InventoryActor, id: string): Promise<ScrapOrderDto>;
    create(actor: InventoryActor, dto: CreateScrapOrderDto): Promise<ScrapOrderDto>;
    validate(actor: InventoryActor, id: string, dto: ValidateScrapOrderDto): Promise<ScrapOrderDto>;
    cancel(actor: InventoryActor, id: string): Promise<ScrapOrderDto>;
    remove(actor: InventoryActor, id: string): Promise<void>;
    private generateScrapNumber;
    private toScrapDto;
}
