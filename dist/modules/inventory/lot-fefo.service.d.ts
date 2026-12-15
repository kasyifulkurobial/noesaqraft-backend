import { Prisma, StockOperationType } from '@prisma/client';
import type { AssignFefoResultDto, FefoSuggestionDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { StockLedgerRepository } from './stock-ledger.repository';
import type { InventoryActor } from './inventory-access';
export declare const lotAtKey: (lotId: string, locationId: string) => string;
export declare class LotFefoService {
    private readonly prisma;
    private readonly audit;
    private readonly ledger;
    constructor(prisma: PrismaService, audit: AuditService, ledger: StockLedgerRepository);
    private lotsAt;
    private netOfHoldsAndReservations;
    private freeLotsAt;
    private pick;
    availableLots(actor: InventoryActor, productId: string, locationId: string): Promise<Array<{
        lotId: string;
        lotNumber: string;
        quantity: string;
        expirationDate: string | null;
    }>>;
    autoPick(db: Prisma.TransactionClient, actor: InventoryActor, productId: string, locationId: string, baseQuantity: Prisma.Decimal, serial: boolean, opts?: {
        excludeHold?: {
            type: string;
            id: string;
        };
        excludeOperationId?: string;
        taken?: Map<string, Prisma.Decimal>;
    }): Promise<{
        picks: {
            lotId: string;
            lotNumber: string;
            locationId: string;
            base: Prisma.Decimal;
        }[];
        shortage: Prisma.Decimal;
        skippedExpired: number;
    }>;
    operationType(actor: InventoryActor, operationId: string): Promise<StockOperationType>;
    suggest(actor: InventoryActor, q: {
        productId: string;
        locationId: string;
        quantity: number;
        includeExpired?: boolean;
    }): Promise<FefoSuggestionDto>;
    assign(actor: InventoryActor, operationId: string): Promise<AssignFefoResultDto>;
}
