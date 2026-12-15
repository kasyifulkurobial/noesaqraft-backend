import type { CompanyUserDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../prisma/prisma.service';
export declare function companyUsers(prisma: PrismaService, tenantId: string, companyId: string): Promise<CompanyUserDto[]>;
export declare function assertCompanyUser(prisma: PrismaService, tenantId: string, companyId: string, userId: string | null | undefined, label?: string): Promise<void>;
