import type { PosOrderDetailDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { LedgerService } from '../invoicing/ledger.service';
import { StockOperationsService } from '../inventory/stock-operations.service';
import { PosActor } from './pos-access';
import { PosConfigService } from './pos-config.service';
import { PosOrdersService } from './pos-orders.service';
import { PosSessionsService } from './pos-sessions.service';
import { RefundDto } from './dto/pos.dto';
export declare class PosRefundsService {
    private readonly prisma;
    private readonly ledger;
    private readonly stock;
    private readonly orders;
    private readonly sessions;
    private readonly config;
    constructor(prisma: PrismaService, ledger: LedgerService, stock: StockOperationsService, orders: PosOrdersService, sessions: PosSessionsService, config: PosConfigService);
    refund(actor: PosActor, orderId: string, dto: RefundDto): Promise<PosOrderDetailDto>;
    private replay;
}
