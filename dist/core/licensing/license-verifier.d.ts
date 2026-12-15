import { type KeyObject } from 'node:crypto';
import { type LicenseErrorCode, type LicensePayload } from '@nusa-erp/core-manifest';
export interface TrustedKey {
    keyId: string;
    publicKey: KeyObject;
    retiredAfter?: number;
}
export interface TrustRegistry {
    keys: ReadonlyMap<string, TrustedKey>;
    revokedLicenseIds: ReadonlySet<string>;
}
export declare class LicenseVerificationError extends Error {
    readonly code: LicenseErrorCode;
    readonly details?: string[] | undefined;
    constructor(code: LicenseErrorCode, message: string, details?: string[] | undefined);
}
export interface VerifiedLicense {
    payload: LicensePayload;
    artifact: string;
    artifactHash: string;
}
export declare function normalizeArtifact(input: string): string;
export declare function verifyLicenseArtifact(input: string, registry: TrustRegistry): VerifiedLicense;
export declare function assertDeployment(payload: LicensePayload, deploymentId: string): void;
export declare function assertUsableNow(payload: LicensePayload, now: number): void;
