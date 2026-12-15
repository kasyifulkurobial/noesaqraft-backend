import { OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { DomainEventsService } from '../../core/events/domain-events.service';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import { StockOperationsService } from './stock-operations.service';
export declare class InventoryIntegrationListener implements OnModuleInit {
    private readonly prisma;
    private readonly events;
    private readonly operations;
    private readonly hooks;
    private readonly logger;
    constructor(prisma: PrismaService, events: DomainEventsService, operations: StockOperationsService, hooks: PostingHooksService);
    onModuleInit(): void;
    private onLinesUpdated;
    private onConfirmed;
    private onCancelled;
    private isInstalled;
}
