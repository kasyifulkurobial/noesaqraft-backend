import type { PaginatedResult, ReorderingRuleDto, ReplenishmentSuggestionDto, RunReplenishmentResultDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { StockLedgerRepository } from './stock-ledger.repository';
import { PurchaseService } from '../purchase/purchase.service';
import type { InventoryActor } from './inventory-access';
import { CreateReorderingRuleDto, QueryReorderingRulesDto, RunReplenishmentDto, UpdateReorderingRuleDto } from './dto/inventory.dto';
export declare class ReorderingRulesService {
    private readonly prisma;
    private readonly audit;
    private readonly ledger;
    private readonly purchaseService;
    constructor(prisma: PrismaService, audit: AuditService, ledger: StockLedgerRepository, purchaseService: PurchaseService);
    findAll(actor: InventoryActor, q: QueryReorderingRulesDto): Promise<PaginatedResult<ReorderingRuleDto>>;
    findById(actor: InventoryActor, id: string): Promise<ReorderingRuleDto>;
    create(actor: InventoryActor, dto: CreateReorderingRuleDto): Promise<ReorderingRuleDto>;
    update(actor: InventoryActor, id: string, dto: UpdateReorderingRuleDto): Promise<ReorderingRuleDto>;
    remove(actor: InventoryActor, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
    getReplenishmentSuggestions(actor: InventoryActor): Promise<ReplenishmentSuggestionDto[]>;
    runReplenishment(actor: InventoryActor, dto: RunReplenishmentDto): Promise<RunReplenishmentResultDto>;
    private calculateStockMetrics;
    private calculateStockMetricsBatch;
    private mapRuleDto;
    private mapRuleDtoWithMetrics;
}
