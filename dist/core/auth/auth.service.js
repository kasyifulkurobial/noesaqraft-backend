"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var AuthService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthService = void 0;
const common_1 = require("@nestjs/common");
const crypto_1 = require("crypto");
const prisma_service_1 = require("../prisma/prisma.service");
const audit_service_1 = require("../audit/audit.service");
const entitlements_service_1 = require("../licensing/entitlements.service");
const password_util_1 = require("./utils/password.util");
let AuthService = class AuthService {
    static { AuthService_1 = this; }
    prisma;
    auditService;
    entitlements;
    logger = new common_1.Logger(AuthService_1.name);
    rateLimits = new Map();
    static MAX_ATTEMPTS = 5;
    static BLOCK_DURATION_MS = 60_000;
    static ACCOUNT_MAX_FAILURES = 10;
    static ACCOUNT_MAX_FAILURES_ANY_SOURCE = 50;
    static ACCOUNT_WINDOW_MS = 15 * 60_000;
    static dummyPasswordHash = null;
    static dummyHash() {
        return (AuthService_1.dummyPasswordHash ??= password_util_1.PasswordUtil.hash('not-a-real-password'));
    }
    constructor(prisma, auditService, entitlements) {
        this.prisma = prisma;
        this.auditService = auditService;
        this.entitlements = entitlements;
    }
    checkRateLimit(key) {
        const now = Date.now();
        const record = this.rateLimits.get(key);
        if (record) {
            if (record.blockedUntil && record.blockedUntil > now) {
                const remainingSec = Math.ceil((record.blockedUntil - now) / 1000);
                throw new common_1.BadRequestException(`Too many failed attempts. Try again in ${remainingSec} seconds.`);
            }
            if (record.blockedUntil && record.blockedUntil <= now) {
                this.rateLimits.delete(key);
            }
        }
    }
    registerFailedAttempt(key) {
        if (this.rateLimits.size > 1000) {
            const now = Date.now();
            for (const [k, r] of this.rateLimits)
                if (!r.blockedUntil || r.blockedUntil <= now)
                    this.rateLimits.delete(k);
        }
        const record = this.rateLimits.get(key) || { attempts: 0 };
        record.attempts += 1;
        if (record.attempts >= AuthService_1.MAX_ATTEMPTS) {
            record.blockedUntil = Date.now() + AuthService_1.BLOCK_DURATION_MS;
        }
        this.rateLimits.set(key, record);
    }
    clearRateLimit(key) {
        this.rateLimits.delete(key);
    }
    async login(dto, meta) {
        const rateLimitKey = `${meta.ipAddress || 'unknown'}:${dto.email.toLowerCase()}`;
        this.checkRateLimit(rateLimitKey);
        const user = await this.prisma.user.findFirst({
            where: { email: dto.email.toLowerCase() },
            include: {
                tenant: true,
                memberships: {
                    where: { isActive: true, company: { isActive: true } },
                    include: {
                        company: true,
                        roles: {
                            include: {
                                role: {
                                    include: {
                                        permissions: {
                                            include: {
                                                permission: true,
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        });
        let passwordOk = false;
        if (user) {
            const outcome = await this.prisma.$transaction(async (tx) => {
                await tx.$executeRaw `SELECT pg_advisory_xact_lock(hashtext(${'login:' + user.id}))`;
                const windowStart = new Date(Math.max(Date.now() - AuthService_1.ACCOUNT_WINDOW_MS, user.lastLoginAt?.getTime() ?? 0));
                const base = { tenantId: user.tenantId, action: 'AUTH_LOGIN_FAILED', entityId: user.id, timestamp: { gt: windowStart } };
                const [fromHere, anywhere] = await Promise.all([
                    tx.auditLog.count({ where: { ...base, OR: [{ ipAddress: meta.ipAddress ?? null }, { ipAddress: null }] } }),
                    tx.auditLog.count({ where: base }),
                ]);
                if (fromHere >= AuthService_1.ACCOUNT_MAX_FAILURES || anywhere >= AuthService_1.ACCOUNT_MAX_FAILURES_ANY_SOURCE)
                    return 'LOCKED';
                const ok = password_util_1.PasswordUtil.verify(dto.password, user.passwordHash);
                if (!ok) {
                    await tx.auditLog.create({
                        data: {
                            tenantId: user.tenantId,
                            userId: user.id,
                            action: 'AUTH_LOGIN_FAILED',
                            entity: 'User',
                            entityId: user.id,
                            payload: { email: dto.email, reason: 'Invalid password' },
                            ipAddress: meta.ipAddress,
                            userAgent: meta.userAgent,
                        },
                    });
                }
                return ok ? 'OK' : 'BAD';
            }, { timeout: 20000 });
            if (outcome === 'LOCKED')
                throw new common_1.BadRequestException('Too many failed attempts for this account. Try again in a few minutes.');
            passwordOk = outcome === 'OK';
        }
        else {
            password_util_1.PasswordUtil.verify(dto.password, AuthService_1.dummyHash());
        }
        if (!user || !passwordOk) {
            this.registerFailedAttempt(rateLimitKey);
            throw new common_1.UnauthorizedException('Incorrect email or password');
        }
        if (!user.isActive) {
            throw new common_1.UnauthorizedException('Your account has been deactivated. Contact your administrator.');
        }
        if (!user.tenant.isActive) {
            throw new common_1.UnauthorizedException('This tenant is currently deactivated');
        }
        if (user.memberships.length === 0) {
            throw new common_1.UnauthorizedException('The user has no access to any company');
        }
        this.clearRateLimit(rateLimitKey);
        const defaultMembership = user.memberships.find((m) => m.isDefault) || user.memberships[0];
        const activeCompanyId = defaultMembership.companyId;
        const rawToken = (0, crypto_1.randomBytes)(32).toString('hex');
        const tokenHash = (0, crypto_1.createHash)('sha256').update(rawToken).digest('hex');
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        await this.prisma.session.create({
            data: {
                tenantId: user.tenantId,
                userId: user.id,
                activeCompanyId,
                tokenHash,
                ipAddress: meta.ipAddress || null,
                userAgent: meta.userAgent || null,
                expiresAt,
            },
        });
        await this.prisma.user.update({
            where: { id: user.id },
            data: { lastLoginAt: new Date() },
        });
        await this.auditService.log({
            tenantId: user.tenantId,
            companyId: activeCompanyId,
            userId: user.id,
            action: 'AUTH_LOGIN_SUCCESS',
            entity: 'Session',
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
        });
        const sessionData = await this.getMe(user.id, activeCompanyId);
        return { token: rawToken, session: sessionData };
    }
    async logout(sessionToken, userId, tenantId) {
        if (!sessionToken)
            return;
        try {
            const tokenHash = (0, crypto_1.createHash)('sha256').update(sessionToken).digest('hex');
            const session = await this.prisma.session.findUnique({
                where: { tokenHash },
            });
            if (session) {
                await this.prisma.session.delete({ where: { id: session.id } });
                await this.auditService.log({
                    tenantId: session.tenantId,
                    companyId: session.activeCompanyId,
                    userId: session.userId,
                    action: 'AUTH_LOGOUT',
                    entity: 'Session',
                    entityId: session.id,
                });
            }
        }
        catch (err) {
            this.logger.warn(`Error during logout: ${err.message}`);
        }
    }
    async getMe(userId, activeCompanyId) {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            include: {
                tenant: true,
                memberships: {
                    where: { isActive: true, company: { isActive: true } },
                    include: {
                        company: true,
                        roles: {
                            include: {
                                role: {
                                    include: {
                                        permissions: {
                                            include: {
                                                permission: true,
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        });
        if (!user || !user.isActive) {
            throw new common_1.UnauthorizedException('User not found or inactive');
        }
        if (user.memberships.length === 0) {
            throw new common_1.ForbiddenException('The user has no active company membership');
        }
        let targetCompanyId = activeCompanyId;
        let targetMembership = user.memberships.find((m) => m.companyId === targetCompanyId);
        if (!targetMembership) {
            targetMembership = user.memberships.find((m) => m.isDefault) || user.memberships[0];
            targetCompanyId = targetMembership.companyId;
        }
        const activeRoles = new Set();
        const activePermissions = new Set();
        for (const mr of targetMembership.roles) {
            activeRoles.add(mr.role.code);
            for (const rp of mr.role.permissions) {
                activePermissions.add(rp.permission.code);
            }
        }
        return {
            user: {
                id: user.id,
                email: user.email,
                fullName: user.fullName,
                avatarUrl: user.avatarUrl,
                isActive: user.isActive,
                tenantId: user.tenantId,
                lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
            },
            tenant: {
                id: user.tenant.id,
                slug: user.tenant.slug,
                name: user.tenant.name,
                isActive: user.tenant.isActive,
                edition: (await this.entitlements.getEffectiveEdition()) === 'ENTERPRISE' ? 'enterprise' : 'community',
            },
            activeCompany: {
                id: targetMembership.company.id,
                tenantId: targetMembership.company.tenantId,
                code: targetMembership.company.code,
                name: targetMembership.company.name,
                currency: targetMembership.company.currency,
                country: targetMembership.company.country,
                isDefault: targetMembership.company.isDefault,
            },
            companies: user.memberships.map((m) => ({
                id: m.id,
                companyId: m.company.id,
                companyName: m.company.name,
                companyCode: m.company.code,
                currency: m.company.currency,
                country: m.company.country,
                isDefault: m.isDefault,
                roles: m.roles.map((r) => ({
                    id: r.role.id,
                    code: r.role.code,
                    name: r.role.name,
                })),
            })),
            roles: Array.from(activeRoles),
            permissions: Array.from(activePermissions),
        };
    }
    async switchCompany(userId, sessionId, targetCompanyId) {
        const membership = await this.prisma.membership.findFirst({
            where: {
                userId,
                companyId: targetCompanyId,
                isActive: true,
                company: { isActive: true },
            },
            include: {
                company: true,
            },
        });
        if (!membership) {
            throw new common_1.ForbiddenException('You have no permission or membership in this company');
        }
        await this.prisma.session.update({
            where: { id: sessionId },
            data: { activeCompanyId: targetCompanyId },
        });
        await this.auditService.log({
            tenantId: membership.tenantId,
            companyId: targetCompanyId,
            userId,
            action: 'COMPANY_SWITCHED',
            entity: 'Company',
            entityId: targetCompanyId,
            payload: { companyCode: membership.company.code, companyName: membership.company.name },
        });
        return this.getMe(userId, targetCompanyId);
    }
};
exports.AuthService = AuthService;
exports.AuthService = AuthService = AuthService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        entitlements_service_1.EntitlementsService])
], AuthService);
//# sourceMappingURL=auth.service.js.map