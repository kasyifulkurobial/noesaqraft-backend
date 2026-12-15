import { OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { DomainEventsService } from '../../core/events/domain-events.service';
export declare class CrmIntegrationListener implements OnModuleInit {
    private readonly prisma;
    private readonly events;
    private readonly audit;
    private readonly logger;
    constructor(prisma: PrismaService, events: DomainEventsService, audit: AuditService);
    onModuleInit(): void;
    private onOrderConfirmed;
}
