import { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { StockOperationsService } from './stock-operations.service';
export declare class InventoryReservationScheduler implements OnModuleInit, OnModuleDestroy {
    private readonly operations;
    private readonly logger;
    private timer?;
    private running;
    constructor(operations: StockOperationsService);
    onModuleInit(): void;
    onModuleDestroy(): void;
    runOnce(): Promise<number>;
}
