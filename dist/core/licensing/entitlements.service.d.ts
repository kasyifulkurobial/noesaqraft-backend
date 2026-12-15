import type { Prisma } from '@prisma/client';
import { type LicenseEdition, type ModuleManifest, type UsageLimitKey } from '@nusa-erp/core-manifest';
import { LicensingService } from './licensing.service';
export interface ModuleEntitlement {
    entitled: boolean;
    reason?: string;
}
export declare class EntitlementsService {
    private readonly licensing;
    constructor(licensing: LicensingService);
    getEffectiveEdition(): Promise<LicenseEdition>;
    moduleEntitlement(manifest: Pick<ModuleManifest, 'id' | 'name' | 'edition'>): Promise<ModuleEntitlement>;
    moduleEntitlementResolver(): Promise<(manifest: Pick<ModuleManifest, 'id' | 'name' | 'edition'>) => ModuleEntitlement>;
    hasModuleEntitlement(moduleId: string): Promise<boolean>;
    hasFeatureEntitlement(feature: string): Promise<boolean>;
    getUsageLimit(key: UsageLimitKey): Promise<number | null>;
    assertModuleEntitlement(moduleId: string): Promise<void>;
    assertFeatureEntitlement(feature: string): Promise<void>;
    assertWithinUsageLimit(tx: Prisma.TransactionClient, key: UsageLimitKey, additional?: number): Promise<void>;
}
