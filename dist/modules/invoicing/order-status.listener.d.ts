import { OnApplicationBootstrap, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { DomainEventsService } from '../../core/events/domain-events.service';
import { OrderQuantitiesService } from './order-quantities.service';
export declare class OrderStatusListener implements OnModuleInit, OnApplicationBootstrap {
    private readonly prisma;
    private readonly events;
    private readonly quantities;
    private readonly logger;
    constructor(prisma: PrismaService, events: DomainEventsService, quantities: OrderQuantitiesService);
    onModuleInit(): void;
    onApplicationBootstrap(): Promise<void>;
    private onSalesConfirmed;
    private onPurchaseChanged;
    private onOperationValidated;
}
