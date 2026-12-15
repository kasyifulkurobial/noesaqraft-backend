import { PrismaService } from '../prisma/prisma.service';
export declare class RolesService {
    private readonly prisma;
    constructor(prisma: PrismaService);
    findAllRoles(tenantId: string): Promise<{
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
    findAllPermissions(tenantId: string): Promise<{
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
