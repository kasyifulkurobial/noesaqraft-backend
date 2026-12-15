import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EntitlementsService } from '../licensing/entitlements.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { AssignMembershipDto } from './dto/assign-membership.dto';
export declare class UsersService {
    private readonly prisma;
    private readonly auditService;
    private readonly entitlements;
    constructor(prisma: PrismaService, auditService: AuditService, entitlements: EntitlementsService);
    private assertMayGrantRoles;
    private assertMayModifyUser;
    private administeredCompanyIds;
    private assertMayManageCompanies;
    private assertMayReachUser;
    private assertMayChangeAccount;
    private memberCompanyIds;
    findAll(tenantId: string, viewer?: {
        actorId: string;
        isSystemAdmin: boolean;
    }): Promise<{
        memberships: {
            id: string;
            companyId: string;
            companyCode: string;
            companyName: string;
            isDefault: boolean;
            isActive: boolean;
            roles: {
                id: string;
                name: string;
                code: string;
            }[];
        }[];
        id: string;
        createdAt: Date;
        email: string;
        fullName: string;
        avatarUrl: string | null;
        isActive: boolean;
        lastLoginAt: Date | null;
    }[]>;
    findById(tenantId: string, id: string, viewer?: {
        actorId: string;
        isSystemAdmin: boolean;
    }): Promise<{
        memberships: {
            id: string;
            companyId: string;
            companyCode: string;
            companyName: string;
            isDefault: boolean;
            isActive: boolean;
            roles: {
                id: string;
                name: string;
                code: string;
            }[];
        }[];
        id: string;
        createdAt: Date;
        email: string;
        fullName: string;
        avatarUrl: string | null;
        isActive: boolean;
        lastLoginAt: Date | null;
    }>;
    create(tenantId: string, dto: CreateUserDto, actorId: string, actorIsSystemAdmin?: boolean): Promise<{
        memberships: {
            id: string;
            companyId: string;
            companyCode: string;
            companyName: string;
            isDefault: boolean;
            isActive: boolean;
            roles: {
                id: string;
                name: string;
                code: string;
            }[];
        }[];
        id: string;
        createdAt: Date;
        email: string;
        fullName: string;
        avatarUrl: string | null;
        isActive: boolean;
        lastLoginAt: Date | null;
    }>;
    update(tenantId: string, id: string, dto: UpdateUserDto, actorId: string, actorIsSystemAdmin?: boolean): Promise<{
        memberships: {
            id: string;
            companyId: string;
            companyCode: string;
            companyName: string;
            isDefault: boolean;
            isActive: boolean;
            roles: {
                id: string;
                name: string;
                code: string;
            }[];
        }[];
        id: string;
        createdAt: Date;
        email: string;
        fullName: string;
        avatarUrl: string | null;
        isActive: boolean;
        lastLoginAt: Date | null;
    }>;
    assignMembership(tenantId: string, userId: string, dto: AssignMembershipDto, actorId: string, actorIsSystemAdmin?: boolean): Promise<{
        memberships: {
            id: string;
            companyId: string;
            companyCode: string;
            companyName: string;
            isDefault: boolean;
            isActive: boolean;
            roles: {
                id: string;
                name: string;
                code: string;
            }[];
        }[];
        id: string;
        createdAt: Date;
        email: string;
        fullName: string;
        avatarUrl: string | null;
        isActive: boolean;
        lastLoginAt: Date | null;
    }>;
}
