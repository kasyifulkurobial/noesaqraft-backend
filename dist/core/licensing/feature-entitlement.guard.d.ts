import { CanActivate, Type } from '@nestjs/common';
import type { LicensedFeatureKey } from '@nusa-erp/core-manifest';
export declare function FeatureEntitlementGuard(feature: LicensedFeatureKey): Type<CanActivate>;
