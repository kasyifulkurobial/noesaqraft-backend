import { Prisma } from '@prisma/client';
import { StockLedgerRepository } from './stock-ledger.repository';
import { LotFefoService } from './lot-fefo.service';
import type { InventoryActor } from './inventory-access';
export interface StockHoldWant {
    productId: string;
    uomId: string;
    quantity: Prisma.Decimal;
}
export declare class StockHoldService {
    private readonly ledger;
    private readonly fefo;
    constructor(ledger: StockLedgerRepository, fefo: LotFefoService);
    reserve(tx: Prisma.TransactionClient, actor: InventoryActor, req: {
        sourceType: string;
        sourceId: string;
        locationId: string;
        wants: StockHoldWant[];
    }): Promise<Map<string, Prisma.Decimal>>;
    release(tx: Prisma.TransactionClient, actor: InventoryActor, sourceType: string, sourceId: string): Promise<void>;
}
