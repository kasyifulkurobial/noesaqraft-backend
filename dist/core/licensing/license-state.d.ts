import { type LicensePayload, type LicenseState } from '@nusa-erp/core-manifest';
export interface LicenseTimeline {
    state: Extract<LicenseState, 'ACTIVE' | 'EXPIRING' | 'GRACE_PERIOD' | 'EXPIRED' | 'INVALID'>;
    graceEndsAt: number;
    daysRemaining: number;
    graceDaysRemaining: number | null;
}
export declare function resolveTimeline(payload: LicensePayload, now: number): LicenseTimeline;
