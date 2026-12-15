import { OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { DomainEventsService } from '../../core/events/domain-events.service';
import { RestaurantService } from './restaurant.service';
export declare class RestaurantIntegrationListener implements OnModuleInit {
    private readonly prisma;
    private readonly events;
    private readonly restaurant;
    private readonly logger;
    constructor(prisma: PrismaService, events: DomainEventsService, restaurant: RestaurantService);
    onModuleInit(): void;
    private settle;
}
