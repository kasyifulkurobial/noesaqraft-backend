import { Company } from '@prisma/client';
import { CompanyProfileDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EntitlementsService } from '../licensing/entitlements.service';
import { CreateCompanyDto } from './dto/create-company.dto';
import { UpdateCompanyDto } from './dto/update-company.dto';
export declare class CompaniesService {
    private readonly prisma;
    private readonly auditService;
    private readonly entitlements;
    constructor(prisma: PrismaService, auditService: AuditService, entitlements: EntitlementsService);
    findAll(tenantId: string, userId: string, hasManagePermission: boolean): Promise<({
        _count: {
            memberships: number;
        };
    } & {
        id: string;
        tenantId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        email: string | null;
        isActive: boolean;
        code: string;
        currency: string;
        country: string;
        isDefault: boolean;
        legalName: string | null;
        npwp: string | null;
        nitku: string | null;
        isPkp: boolean;
        pkpSince: Date | null;
        street: string | null;
        street2: string | null;
        city: string | null;
        province: string | null;
        postalCode: string | null;
        phone: string | null;
        website: string | null;
        receiptHeader: string | null;
        receiptFooter: string | null;
    })[]>;
    findById(tenantId: string, id: string, userId: string, canReadAll: boolean): Promise<CompanyProfileDto & {
        _count: {
            memberships: number;
        };
    }>;
    isMember(tenantId: string, companyId: string, userId: string): Promise<boolean>;
    create(tenantId: string, dto: CreateCompanyDto, actorId: string, actorIsSystemAdmin?: boolean): Promise<{
        id: string;
        tenantId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        email: string | null;
        isActive: boolean;
        code: string;
        currency: string;
        country: string;
        isDefault: boolean;
        legalName: string | null;
        npwp: string | null;
        nitku: string | null;
        isPkp: boolean;
        pkpSince: Date | null;
        street: string | null;
        street2: string | null;
        city: string | null;
        province: string | null;
        postalCode: string | null;
        phone: string | null;
        website: string | null;
        receiptHeader: string | null;
        receiptFooter: string | null;
    }>;
    update(tenantId: string, id: string, dto: UpdateCompanyDto, actorId: string): Promise<CompanyProfileDto>;
    setLogo(tenantId: string, id: string, body: unknown, actorId: string): Promise<{
        logoUpdatedAt: string;
    }>;
    removeLogo(tenantId: string, id: string, actorId: string): Promise<{
        logoUpdatedAt: null;
    }>;
    getLogo(tenantId: string, id: string, userId: string, canReadAll: boolean): Promise<{
        data: Buffer;
        tenantId: string;
        companyId: string;
        updatedAt: Date;
        mimeType: string;
    }>;
    private assertCompany;
}
export declare function toProfile(c: Company, logoUpdatedAt: Date | null): CompanyProfileDto;
