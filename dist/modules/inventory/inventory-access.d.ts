import { CanActivate, ExecutionContext } from '@nestjs/common';
import { StockOperationType } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { OperationAction } from './inventory.constants';
import type { InventoryActor } from './stock-operations.service';
export type { InventoryActor };
export declare class InventoryActiveGuard implements CanActivate {
    private readonly prisma;
    constructor(prisma: PrismaService);
    canActivate(context: ExecutionContext): Promise<boolean>;
}
export declare function toActor(user: AuthenticatedRequestUser): InventoryActor;
export declare function assertOperationPermission(user: AuthenticatedRequestUser, type: StockOperationType, action: OperationAction): void;
export { CostVisibilityInterceptor, CostVisibility, canSeeInventoryCosts } from '../../common/cost-visibility.interceptor';
