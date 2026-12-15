import { OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { DomainEventsService } from '../../core/events/domain-events.service';
import { ProductionsService } from './productions.service';
export declare class ManufacturingIntegrationListener implements OnModuleInit {
    private readonly prisma;
    private readonly events;
    private readonly productions;
    private readonly logger;
    constructor(prisma: PrismaService, events: DomainEventsService, productions: ProductionsService);
    onModuleInit(): void;
    private actor;
    private installed;
    private onConfirmed;
    private onCancelled;
}
