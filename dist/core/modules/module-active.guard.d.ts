import { CanActivate, Type } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
export interface ModuleActor {
    tenantId: string;
    companyId: string;
    userId: string | null;
    can: (permission: string) => boolean;
}
export declare function moduleActor(user: AuthenticatedRequestUser): ModuleActor;
export declare function ModuleActiveGuard(moduleId: string, label: string): Type<CanActivate>;
export declare function isModuleInstalled(prisma: {
    moduleInstallation: PrismaService['moduleInstallation'];
}, tenantId: string, moduleId: string): Promise<boolean>;
