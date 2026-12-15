import { RolesService } from './roles.service';
import { AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
export declare class RolesController {
    private readonly rolesService;
    constructor(rolesService: RolesService);
    findAllRoles(user: AuthenticatedRequestUser): Promise<{
        id: string;
        code: string;
        name: string;
        description: string | null;
        isSystem: boolean;
        permissions: {
            id: string;
            code: string;
            name: string;
            category: string;
        }[];
        memberCount: number;
    }[]>;
    findAllPermissions(user: AuthenticatedRequestUser): Promise<{
        id: string;
        tenantId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        code: string;
        description: string | null;
        category: string;
    }[]>;
}
