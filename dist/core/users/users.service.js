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
exports.UsersService = void 0;
const audit_service_1 = require("../audit/audit.service");
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../prisma/prisma.service");
const audit_service_2 = require("../audit/audit.service");
const entitlements_service_1 = require("../licensing/entitlements.service");
const password_util_1 = require("../auth/utils/password.util");
let UsersService = class UsersService {
    prisma;
    auditService;
    entitlements;
    constructor(prisma, auditService, entitlements) {
        this.prisma = prisma;
        this.auditService = auditService;
        this.entitlements = entitlements;
    }
    assertMayGrantRoles(roleCodes, actorIsSystemAdmin) {
        if (!actorIsSystemAdmin && roleCodes?.includes('system-admin')) {
            throw new common_1.ForbiddenException('Only a system administrator can grant the system-admin role');
        }
    }
    async assertMayModifyUser(tenantId, userId, actorIsSystemAdmin) {
        if (actorIsSystemAdmin)
            return;
        const holdsAdminRole = await this.prisma.membershipRole.findFirst({
            where: { role: { tenantId, code: 'system-admin' }, membership: { tenantId, userId } },
            select: { membershipId: true },
        });
        if (holdsAdminRole) {
            throw new common_1.ForbiddenException('Only a system administrator can change a system administrator');
        }
    }
    async administeredCompanyIds(tenantId, actorId) {
        const rows = await this.prisma.membership.findMany({
            where: {
                tenantId,
                userId: actorId,
                isActive: true,
                roles: { some: { role: { permissions: { some: { permission: { code: 'users.manage' } } } } } },
            },
            select: { companyId: true },
        });
        return new Set(rows.map((r) => r.companyId));
    }
    async assertMayManageCompanies(tenantId, actorId, companyIds, actorIsSystemAdmin) {
        if (actorIsSystemAdmin)
            return;
        const mine = await this.administeredCompanyIds(tenantId, actorId);
        if (companyIds.some((id) => !mine.has(id)))
            throw new common_1.ForbiddenException('You can only manage users of the companies you administer');
    }
    async assertMayReachUser(tenantId, actorId, userId, actorIsSystemAdmin) {
        if (actorIsSystemAdmin || actorId === userId)
            return;
        const mine = await this.administeredCompanyIds(tenantId, actorId);
        const shared = await this.prisma.membership.findFirst({ where: { tenantId, userId, isActive: true, companyId: { in: Array.from(mine) } }, select: { id: true } });
        if (!shared)
            throw new common_1.ForbiddenException('You can only manage users of the companies you administer');
    }
    async assertMayChangeAccount(tenantId, actorId, userId, actorIsSystemAdmin) {
        if (actorIsSystemAdmin)
            return;
        const mine = await this.administeredCompanyIds(tenantId, actorId);
        const memberships = await this.prisma.membership.findMany({ where: { tenantId, userId, isActive: true }, select: { companyId: true } });
        if (memberships.some((m) => !mine.has(m.companyId))) {
            throw new common_1.ForbiddenException('This user also works in a company you do not administer: only a system administrator can change their password or deactivate them');
        }
    }
    async memberCompanyIds(tenantId, actorId) {
        const rows = await this.prisma.membership.findMany({ where: { tenantId, userId: actorId, isActive: true }, select: { companyId: true } });
        return rows.map((r) => r.companyId);
    }
    async findAll(tenantId, viewer) {
        const visible = viewer && !viewer.isSystemAdmin ? await this.memberCompanyIds(tenantId, viewer.actorId) : null;
        const users = await this.prisma.user.findMany({
            where: { tenantId, ...(visible ? { memberships: { some: { companyId: { in: visible } } } } : {}) },
            select: {
                id: true,
                email: true,
                fullName: true,
                avatarUrl: true,
                isActive: true,
                lastLoginAt: true,
                createdAt: true,
                memberships: {
                    ...(visible ? { where: { companyId: { in: visible } } } : {}),
                    select: {
                        id: true,
                        isDefault: true,
                        isActive: true,
                        company: {
                            select: {
                                id: true,
                                code: true,
                                name: true,
                            },
                        },
                        roles: {
                            select: {
                                role: {
                                    select: {
                                        id: true,
                                        code: true,
                                        name: true,
                                    },
                                },
                            },
                        },
                    },
                },
            },
            orderBy: { createdAt: 'desc' },
        });
        return users.map((u) => ({
            ...u,
            memberships: u.memberships.map((m) => ({
                id: m.id,
                companyId: m.company.id,
                companyCode: m.company.code,
                companyName: m.company.name,
                isDefault: m.isDefault,
                isActive: m.isActive,
                roles: m.roles.map((r) => r.role),
            })),
        }));
    }
    async findById(tenantId, id, viewer) {
        const visible = viewer && !viewer.isSystemAdmin ? await this.memberCompanyIds(tenantId, viewer.actorId) : null;
        const user = await this.prisma.user.findFirst({
            where: { id, tenantId, ...(visible ? { memberships: { some: { companyId: { in: visible } } } } : {}) },
            select: {
                id: true,
                email: true,
                fullName: true,
                avatarUrl: true,
                isActive: true,
                lastLoginAt: true,
                createdAt: true,
                memberships: {
                    ...(visible ? { where: { companyId: { in: visible } } } : {}),
                    select: {
                        id: true,
                        isDefault: true,
                        isActive: true,
                        company: {
                            select: {
                                id: true,
                                code: true,
                                name: true,
                            },
                        },
                        roles: {
                            select: {
                                role: {
                                    select: {
                                        id: true,
                                        code: true,
                                        name: true,
                                    },
                                },
                            },
                        },
                    },
                },
            },
        });
        if (!user) {
            throw new common_1.NotFoundException('User not found');
        }
        return {
            ...user,
            memberships: user.memberships.map((m) => ({
                id: m.id,
                companyId: m.company.id,
                companyCode: m.company.code,
                companyName: m.company.name,
                isDefault: m.isDefault,
                isActive: m.isActive,
                roles: m.roles.map((r) => r.role),
            })),
        };
    }
    async create(tenantId, dto, actorId, actorIsSystemAdmin = false) {
        this.assertMayGrantRoles(dto.roleCodes, actorIsSystemAdmin);
        await this.assertMayManageCompanies(tenantId, actorId, dto.companyIds, actorIsSystemAdmin);
        const emailLower = dto.email.trim().toLowerCase();
        const existing = await this.prisma.user.findUnique({
            where: {
                tenantId_email: { tenantId, email: emailLower },
            },
        });
        if (existing) {
            throw new common_1.ConflictException('A user with this email already exists');
        }
        const companies = await this.prisma.company.findMany({
            where: {
                tenantId,
                id: { in: dto.companyIds },
            },
        });
        if (companies.length === 0) {
            throw new common_1.BadRequestException('Select at least one valid company');
        }
        const roles = await this.prisma.role.findMany({
            where: {
                tenantId,
                code: { in: dto.roleCodes },
            },
        });
        if (roles.length === 0) {
            throw new common_1.BadRequestException('Select at least one valid role');
        }
        const passwordHash = password_util_1.PasswordUtil.hash(dto.password);
        const newUser = await this.prisma.$transaction(async (tx) => {
            await this.entitlements.assertWithinUsageLimit(tx, 'maxActiveUsers');
            const user = await tx.user.create({
                data: {
                    tenantId,
                    email: emailLower,
                    fullName: dto.fullName.trim(),
                    passwordHash,
                    avatarUrl: dto.avatarUrl || null,
                    isActive: true,
                },
            });
            for (let i = 0; i < companies.length; i++) {
                const comp = companies[i];
                const membership = await tx.membership.create({
                    data: {
                        tenantId,
                        userId: user.id,
                        companyId: comp.id,
                        isDefault: i === 0,
                        isActive: true,
                    },
                });
                for (const role of roles) {
                    await tx.membershipRole.create({
                        data: {
                            membershipId: membership.id,
                            roleId: role.id,
                        },
                    });
                }
            }
            return user;
        });
        await this.auditService.log({
            tenantId,
            userId: actorId,
            action: 'USER_CREATED',
            entity: 'User',
            entityId: newUser.id,
            payload: {
                email: newUser.email,
                fullName: newUser.fullName,
                companyIds: dto.companyIds,
                roleCodes: dto.roleCodes,
            },
        });
        return this.findById(tenantId, newUser.id);
    }
    async update(tenantId, id, dto, actorId, actorIsSystemAdmin = false) {
        const user = await this.prisma.user.findFirst({
            where: { id, tenantId },
        });
        if (!user) {
            throw new common_1.NotFoundException('User not found');
        }
        await this.assertMayModifyUser(tenantId, id, actorIsSystemAdmin);
        await this.assertMayReachUser(tenantId, actorId, id, actorIsSystemAdmin);
        if (dto.password || typeof dto.isActive === 'boolean')
            await this.assertMayChangeAccount(tenantId, actorId, id, actorIsSystemAdmin);
        const updateData = {};
        if (dto.fullName)
            updateData.fullName = dto.fullName.trim();
        if (typeof dto.isActive === 'boolean')
            updateData.isActive = dto.isActive;
        if (dto.avatarUrl !== undefined)
            updateData.avatarUrl = dto.avatarUrl;
        if (dto.password) {
            updateData.passwordHash = password_util_1.PasswordUtil.hash(dto.password);
        }
        const reactivating = dto.isActive === true && !user.isActive;
        const updated = await this.prisma.$transaction(async (tx) => {
            if (reactivating)
                await this.entitlements.assertWithinUsageLimit(tx, 'maxActiveUsers');
            const saved = await tx.user.update({ where: { id }, data: updateData });
            if (dto.password || dto.isActive === false)
                await tx.session.deleteMany({ where: { tenantId, userId: id } });
            await this.auditService.logIn(tx, {
                tenantId,
                userId: actorId,
                action: 'USER_UPDATED',
                entity: 'User',
                entityId: id,
                payload: {
                    ...(0, audit_service_1.changesOf)({ fullName: user.fullName, isActive: user.isActive }, { fullName: updateData.fullName, isActive: updateData.isActive }, ['fullName', 'isActive']),
                    passwordChanged: Boolean(dto.password),
                },
            });
            return saved;
        });
        return this.findById(tenantId, updated.id);
    }
    async assignMembership(tenantId, userId, dto, actorId, actorIsSystemAdmin = false) {
        this.assertMayGrantRoles(dto.roleCodes, actorIsSystemAdmin);
        const user = await this.prisma.user.findFirst({
            where: { id: userId, tenantId },
        });
        if (!user) {
            throw new common_1.NotFoundException('User not found');
        }
        await this.assertMayModifyUser(tenantId, userId, actorIsSystemAdmin);
        await this.assertMayManageCompanies(tenantId, actorId, [dto.companyId], actorIsSystemAdmin);
        await this.assertMayReachUser(tenantId, actorId, userId, actorIsSystemAdmin);
        const company = await this.prisma.company.findFirst({
            where: { id: dto.companyId, tenantId },
        });
        if (!company) {
            throw new common_1.NotFoundException('Company not found');
        }
        const roles = await this.prisma.role.findMany({
            where: {
                tenantId,
                code: { in: dto.roleCodes },
            },
        });
        await this.prisma.$transaction(async (tx) => {
            let membership = await tx.membership.findUnique({
                where: {
                    userId_companyId: { userId, companyId: dto.companyId },
                },
            });
            if (!membership) {
                membership = await tx.membership.create({
                    data: {
                        tenantId,
                        userId,
                        companyId: dto.companyId,
                        isDefault: false,
                        isActive: true,
                    },
                });
            }
            const previousRoleCodes = (await tx.membershipRole.findMany({ where: { membershipId: membership.id }, select: { role: { select: { code: true } } } })).map((r) => r.role.code).sort();
            await tx.membershipRole.deleteMany({
                where: { membershipId: membership.id },
            });
            for (const role of roles) {
                await tx.membershipRole.create({
                    data: {
                        membershipId: membership.id,
                        roleId: role.id,
                    },
                });
            }
            await this.auditService.logIn(tx, {
                tenantId,
                companyId: dto.companyId,
                userId: actorId,
                action: 'ROLE_ASSIGNED',
                entity: 'Membership',
                entityId: userId,
                payload: { companyId: dto.companyId, roleCodes: dto.roleCodes, previousRoleCodes },
            });
        });
        return this.findById(tenantId, userId);
    }
};
exports.UsersService = UsersService;
exports.UsersService = UsersService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_2.AuditService,
        entitlements_service_1.EntitlementsService])
], UsersService);
//# sourceMappingURL=users.service.js.map