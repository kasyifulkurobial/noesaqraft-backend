import { PrismaService } from '../../core/prisma/prisma.service';
import { SystemHealthResponse } from '@nusa-erp/core-manifest';
export declare class HealthService {
    private readonly prisma;
    private readonly startTime;
    constructor(prisma: PrismaService);
    getHealth(): Promise<SystemHealthResponse>;
}
