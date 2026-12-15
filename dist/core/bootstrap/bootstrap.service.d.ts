import { OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
export declare class BootstrapService implements OnApplicationBootstrap {
    private readonly prisma;
    private readonly logger;
    constructor(prisma: PrismaService);
    onApplicationBootstrap(): Promise<void>;
    bootstrapDevelopmentTenant(): Promise<void>;
    private seedDevelopmentStaff;
    private warnIfDefaultPassword;
}
