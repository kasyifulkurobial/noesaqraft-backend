import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EntitlementsService } from '../licensing/entitlements.service';
import { LoginDto } from './dto/login.dto';
import { AuthSessionResponse } from '@nusa-erp/core-manifest';
export declare class AuthService {
    private readonly prisma;
    private readonly auditService;
    private readonly entitlements;
    private readonly logger;
    private readonly rateLimits;
    private static readonly MAX_ATTEMPTS;
    private static readonly BLOCK_DURATION_MS;
    private static readonly ACCOUNT_MAX_FAILURES;
    private static readonly ACCOUNT_MAX_FAILURES_ANY_SOURCE;
    private static readonly ACCOUNT_WINDOW_MS;
    private static dummyPasswordHash;
    private static dummyHash;
    constructor(prisma: PrismaService, auditService: AuditService, entitlements: EntitlementsService);
    private checkRateLimit;
    private registerFailedAttempt;
    private clearRateLimit;
    login(dto: LoginDto, meta: {
        ipAddress?: string;
        userAgent?: string;
    }): Promise<{
        token: string;
        session: AuthSessionResponse;
    }>;
    logout(sessionToken: string, userId?: string, tenantId?: string): Promise<void>;
    getMe(userId: string, activeCompanyId?: string): Promise<AuthSessionResponse>;
    switchCompany(userId: string, sessionId: string, targetCompanyId: string): Promise<AuthSessionResponse>;
}
