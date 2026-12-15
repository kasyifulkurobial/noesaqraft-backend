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
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthGuard = exports.SESSION_COOKIE_NAME = void 0;
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const crypto_1 = require("crypto");
const prisma_service_1 = require("../../prisma/prisma.service");
const public_decorator_1 = require("../decorators/public.decorator");
exports.SESSION_COOKIE_NAME = 'nusa_session';
let AuthGuard = class AuthGuard {
    reflector;
    prisma;
    constructor(reflector, prisma) {
        this.reflector = reflector;
        this.prisma = prisma;
    }
    async canActivate(context) {
        const isPublic = this.reflector.getAllAndOverride(public_decorator_1.IS_PUBLIC_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (isPublic) {
            return true;
        }
        const request = context.switchToHttp().getRequest();
        let token = request.cookies?.[exports.SESSION_COOKIE_NAME];
        if (!token && request.headers.authorization) {
            const parts = request.headers.authorization.split(' ');
            if (parts.length === 2 && /^Bearer$/i.test(parts[0])) {
                token = parts[1];
            }
        }
        if (!token) {
            throw new common_1.UnauthorizedException('Session not found or expired');
        }
        const tokenHash = (0, crypto_1.createHash)('sha256').update(token).digest('hex');
        const session = await this.prisma.session.findUnique({
            where: { tokenHash },
            include: {
                user: {
                    include: {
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
                },
                tenant: true,
            },
        });
        if (!session || !session.user || !session.user.isActive || !session.tenant.isActive) {
            throw new common_1.UnauthorizedException('Invalid session');
        }
        if (session.expiresAt <= new Date()) {
            try {
                await this.prisma.session.delete({ where: { id: session.id } });
            }
            catch { }
            throw new common_1.UnauthorizedException('Your session has expired, please sign in again');
        }
        const user = session.user;
        let activeCompanyId = session.activeCompanyId;
        let activeMembership = user.memberships.find((m) => m.companyId === activeCompanyId);
        if (!activeMembership && user.memberships.length > 0) {
            activeMembership = user.memberships.find((m) => m.isDefault) || user.memberships[0];
            activeCompanyId = activeMembership.companyId;
            await this.prisma.session.update({
                where: { id: session.id },
                data: { activeCompanyId },
            });
        }
        const roleCodes = new Set();
        const permissionCodes = new Set();
        if (activeMembership) {
            for (const mr of activeMembership.roles) {
                roleCodes.add(mr.role.code);
                for (const rp of mr.role.permissions) {
                    permissionCodes.add(rp.permission.code);
                }
            }
        }
        request.user = {
            id: user.id,
            userId: user.id,
            email: user.email,
            fullName: user.fullName,
            avatarUrl: user.avatarUrl,
            isActive: user.isActive,
            tenantId: user.tenantId,
            activeCompanyId: activeCompanyId || '',
            roles: Array.from(roleCodes),
            permissions: Array.from(permissionCodes),
        };
        request.tenantId = user.tenantId;
        request.companyId = activeCompanyId;
        request.sessionToken = token;
        request.sessionId = session.id;
        return true;
    }
};
exports.AuthGuard = AuthGuard;
exports.AuthGuard = AuthGuard = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [core_1.Reflector,
        prisma_service_1.PrismaService])
], AuthGuard);
//# sourceMappingURL=auth.guard.js.map