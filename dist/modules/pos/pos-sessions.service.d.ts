import { Prisma } from '@prisma/client';
import type { PageResult, PosSessionDto, PosSessionSummaryDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { LedgerService } from '../invoicing/ledger.service';
import { PosActor } from './pos-access';
import { PosConfigService } from './pos-config.service';
import { CloseSessionDto, OpenSessionDto, QuerySessionsDto } from './dto/pos.dto';
type Db = Prisma.TransactionClient | PrismaService;
export declare const SETTLED_STATUSES: readonly ["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED"];
export declare class PosSessionsService {
    private readonly prisma;
    private readonly ledger;
    private readonly config;
    constructor(prisma: PrismaService, ledger: LedgerService, config: PosConfigService);
    list(actor: PosActor, q: QuerySessionsDto): Promise<PageResult<PosSessionDto>>;
    summary(actor: PosActor, id: string): Promise<PosSessionSummaryDto>;
    open(actor: PosActor, dto: OpenSessionDto): Promise<PosSessionSummaryDto>;
    setClosing(actor: PosActor, id: string, version: number, closing: boolean): Promise<PosSessionSummaryDto>;
    close(actor: PosActor, id: string, dto: CloseSessionDto): Promise<PosSessionSummaryDto>;
    lock(tx: Prisma.TransactionClient, actor: PosActor, id: string): Promise<{
        status: import("@prisma/client").$Enums.PosSessionStatus;
        id: string;
        tenantId: string;
        companyId: string;
        version: number;
        registerId: string;
        openingCash: Prisma.Decimal;
        countedCash: Prisma.Decimal | null;
        differenceReason: string | null;
        sessionNumber: string;
        activeRegisterKey: string | null;
        expectedCash: Prisma.Decimal | null;
        cashDifference: Prisma.Decimal | null;
        differenceEntryId: string | null;
        openedById: string | null;
        closedById: string | null;
        openedAt: Date;
        closingStartedAt: Date | null;
        closedAt: Date | null;
    }>;
    assertOwner(actor: PosActor, s: {
        openedById: string | null;
    }): void;
    cashFigures(db: Db, sessionId: string): Promise<{
        cashIn: Prisma.Decimal;
        cashRefunds: Prisma.Decimal;
    }>;
    private load;
}
export {};
