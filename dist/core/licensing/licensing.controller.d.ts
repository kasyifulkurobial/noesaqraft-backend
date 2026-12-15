import type { Request } from 'express';
import { type AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import { LicensingService } from './licensing.service';
import { LicenseArtifactDto, LicenseHistoryQueryDto } from './dto/license.dto';
export declare class LicensingController {
    private readonly licensing;
    constructor(licensing: LicensingService);
    entitlements(): Promise<import("@nusa-erp/core-manifest").LicenseEntitlementsDto>;
    status(user: AuthenticatedRequestUser): Promise<import("@nusa-erp/core-manifest").LicenseStatusDto>;
    deployment(user: AuthenticatedRequestUser): Promise<import("@nusa-erp/core-manifest").LicenseDeploymentDto>;
    usage(): Promise<import("@nusa-erp/core-manifest").LicenseUsageDto>;
    history(user: AuthenticatedRequestUser, q: LicenseHistoryQueryDto): Promise<import("@nusa-erp/core-manifest").LicenseHistoryPageDto>;
    verify(dto: LicenseArtifactDto): Promise<import("@nusa-erp/core-manifest").LicenseVerificationDto>;
    activate(user: AuthenticatedRequestUser, dto: LicenseArtifactDto, req: Request): Promise<import("@nusa-erp/core-manifest").LicenseActivationResultDto>;
    renew(user: AuthenticatedRequestUser, dto: LicenseArtifactDto, req: Request): Promise<import("@nusa-erp/core-manifest").LicenseActivationResultDto>;
}
