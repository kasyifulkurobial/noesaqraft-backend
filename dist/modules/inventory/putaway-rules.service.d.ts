import { Prisma } from '@prisma/client';
import type { PaginatedResult, PutawayRuleDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { StockLedgerRepository } from './stock-ledger.repository';
import type { InventoryActor } from './stock-operations.service';
import { CreatePutawayRuleDto, QueryPutawayRulesDto, UpdatePutawayRuleDto } from './dto/putaway.dto';
type Db = Prisma.TransactionClient | PrismaService;
export declare class PutawayRulesService {
    private readonly prisma;
    private readonly audit;
    private readonly ledger;
    constructor(prisma: PrismaService, audit: AuditService, ledger: StockLedgerRepository);
    list(actor: InventoryActor, q: QueryPutawayRulesDto): Promise<PaginatedResult<PutawayRuleDto>>;
    get(actor: InventoryActor, id: string): Promise<PutawayRuleDto>;
    create(actor: InventoryActor, dto: CreatePutawayRuleDto): Promise<PutawayRuleDto>;
    update(actor: InventoryActor, id: string, dto: UpdatePutawayRuleDto): Promise<PutawayRuleDto>;
    remove(actor: InventoryActor, id: string): Promise<{
        deleted: true;
    }>;
    resolve(db: Db, companyId: string, locationId: string, product: {
        id: string;
        categoryId: string | null;
    }, quantity?: Prisma.Decimal, pending?: Map<string, Map<string, Prisma.Decimal>>): Promise<string | null>;
    private fits;
    private stockAt;
    private ancestry;
    private validate;
    private toDtos;
}
export {};
