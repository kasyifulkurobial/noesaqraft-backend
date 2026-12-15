import { CanActivate, ExecutionContext } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
export interface PosActor {
    tenantId: string;
    companyId: string;
    userId: string | null;
    can: (permission: string) => boolean;
}
export declare function posActor(user: AuthenticatedRequestUser): PosActor;
export declare class PosActiveGuard implements CanActivate {
    private readonly prisma;
    constructor(prisma: PrismaService);
    canActivate(context: ExecutionContext): Promise<boolean>;
}
