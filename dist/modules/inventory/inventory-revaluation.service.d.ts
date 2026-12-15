import { OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PaginatedResult, StockRevaluationDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import { LedgerService } from '../invoicing/ledger.service';
import { QueryValuationLayersDto } from './dto/inventory.dto';
import type { InventoryActor } from './stock-operations.service';
export declare class InventoryRevaluationService implements OnModuleInit {
    private readonly prisma;
    private readonly ledgerService;
    private readonly hooks;
    constructor(prisma: PrismaService, ledgerService: LedgerService, hooks: PostingHooksService);
    onModuleInit(): void;
    bookValue(db: Prisma.TransactionClient, companyId: string, productId: string): Promise<Prisma.Decimal>;
    private ownedOnHand;
    private rebase;
    private assertMayChangeValuation;
    private userMayRevalue;
    private record;
    private post;
    revalueManually(actor: InventoryActor, dto: {
        productId: string;
        newValue: number;
        reason: string;
    }): Promise<StockRevaluationDto>;
    list(actor: InventoryActor, q: QueryValuationLayersDto): Promise<PaginatedResult<StockRevaluationDto>>;
}
