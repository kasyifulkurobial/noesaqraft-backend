import { HttpException, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { type LicenseActivationResultDto, type LicenseDeploymentDto, type LicenseEdition, type LicenseEntitlementsDto, type LicenseErrorCode, type LicenseHistoryPageDto, type LicensePayload, type LicenseState, type LicenseStatusDto, type LicenseUsageDto, type LicenseVerificationDto, type UsageLimitKey } from '@nusa-erp/core-manifest';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { LicenseVerificationError, type VerifiedLicense } from './license-verifier';
export declare const ENTERPRISE_MODULES: import("@nusa-erp/core-manifest").ModuleManifest[];
export declare const USAGE_LABELS: Record<UsageLimitKey, string>;
interface StoredLicense {
    activationId: string;
    activatedAt: Date;
    activatedBy: string | null;
    verified: VerifiedLicense | null;
    problem: {
        code: LicenseErrorCode;
        message: string;
    } | null;
}
export interface LicenseEvaluation {
    deploymentId: string;
    state: LicenseState;
    edition: LicenseEdition;
    entitled: boolean;
    modules: Set<string>;
    features: Set<string>;
    limits: Record<UsageLimitKey, number | null>;
    stored: StoredLicense | null;
    payload: LicensePayload | null;
    graceEndsAt: number | null;
    daysRemaining: number | null;
    graceDaysRemaining: number | null;
    unrecognized: string[];
    clockRollback: boolean;
    now: number;
}
export interface LicensingActor {
    userId: string;
    tenantId: string;
    ipAddress?: string | null;
    userAgent?: string | null;
}
export declare function licenseHttpError(e: LicenseVerificationError): HttpException;
export declare class LicensingService implements OnModuleInit {
    private readonly prisma;
    private readonly audit;
    private readonly logger;
    private registry;
    private snapshot;
    private highWater;
    private persistedHighWater;
    constructor(prisma: PrismaService, audit: AuditService);
    onModuleInit(): Promise<void>;
    invalidate(): void;
    private ensureDeployment;
    private load;
    private current;
    private clock;
    private evaluate;
    evaluation(): Promise<LicenseEvaluation>;
    entitlements(): Promise<LicenseEntitlementsDto>;
    private details;
    private counts;
    countUsage(tx: Prisma.TransactionClient, key: UsageLimitKey): Promise<number>;
    status(tenantId: string): Promise<LicenseStatusDto>;
    usage(): Promise<LicenseUsageDto>;
    deployment(tenantId: string): Promise<LicenseDeploymentDto>;
    history(tenantId: string, page: number, pageSize: number, action?: string): Promise<LicenseHistoryPageDto>;
    private assertInstallable;
    private decide;
    verify(input: string): Promise<LicenseVerificationDto>;
    install(actor: LicensingActor, input: string, requested: 'activate' | 'renew'): Promise<LicenseActivationResultDto>;
}
export {};
