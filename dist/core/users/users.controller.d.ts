import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { AssignMembershipDto } from './dto/assign-membership.dto';
import { AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
export declare class UsersController {
    private readonly usersService;
    constructor(usersService: UsersService);
    findAll(user: AuthenticatedRequestUser): Promise<{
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
    create(dto: CreateUserDto, user: AuthenticatedRequestUser): Promise<{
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
    findById(id: string, user: AuthenticatedRequestUser): Promise<{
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
    update(id: string, dto: UpdateUserDto, user: AuthenticatedRequestUser): Promise<{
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
    assignMembership(id: string, dto: AssignMembershipDto, user: AuthenticatedRequestUser): Promise<{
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
