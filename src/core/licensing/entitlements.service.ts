import { ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { type LicenseEdition, type ModuleManifest, type UsageLimitKey } from '@nusa-erp/core-manifest';
import { BUNDLED_MANIFESTS } from '../modules/manifests';
import { LicensingService } from './licensing.service';

const MANIFESTS = new Map(BUNDLED_MANIFESTS.map((m) => [m.id, m]));

export interface ModuleEntitlement {
  entitled: boolean;
  reason?: string;
}

/** Licensing restrictions removed: all bundled modules, features, users, and companies are unlocked. */
@Injectable()
export class EntitlementsService {
  constructor(_licensing: LicensingService) {}

  async getEffectiveEdition(): Promise<LicenseEdition> {
    return 'ENTERPRISE';
  }

  async moduleEntitlement(_manifest: Pick<ModuleManifest, 'id' | 'name' | 'edition'>): Promise<ModuleEntitlement> {
    return { entitled: true };
  }

  async moduleEntitlementResolver(): Promise<(manifest: Pick<ModuleManifest, 'id' | 'name' | 'edition'>) => ModuleEntitlement> {
    return () => ({ entitled: true });
  }

  async hasModuleEntitlement(moduleId: string): Promise<boolean> {
    return MANIFESTS.has(moduleId);
  }

  async hasFeatureEntitlement(_feature: string): Promise<boolean> {
    return true;
  }

  async getUsageLimit(_key: UsageLimitKey): Promise<number | null> {
    return null;
  }

  async assertModuleEntitlement(moduleId: string): Promise<void> {
    if (!MANIFESTS.has(moduleId)) {
      throw new ForbiddenException({ message: `Unknown module "${moduleId}".`, error: 'UNKNOWN_MODULE' });
    }
  }

  async assertFeatureEntitlement(_feature: string): Promise<void> {
    return;
  }

  async assertWithinUsageLimit(_tx: Prisma.TransactionClient, _key: UsageLimitKey, _additional = 1): Promise<void> {
    return;
  }
}
