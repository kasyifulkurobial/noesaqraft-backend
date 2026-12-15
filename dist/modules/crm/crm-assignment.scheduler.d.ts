import { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CrmService } from './crm.service';
export declare class CrmAssignmentScheduler implements OnModuleInit, OnModuleDestroy {
    private readonly prisma;
    private readonly crm;
    private readonly logger;
    private timer?;
    private running;
    constructor(prisma: PrismaService, crm: CrmService);
    onModuleInit(): void;
    onModuleDestroy(): void;
    runOnce(): Promise<number>;
}
