import type { Request, Response } from 'express';
import { CompaniesService } from './companies.service';
import { CreateCompanyDto } from './dto/create-company.dto';
import { UpdateCompanyDto } from './dto/update-company.dto';
import { AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
export declare class CompaniesController {
    private readonly companiesService;
    constructor(companiesService: CompaniesService);
    findAll(user: AuthenticatedRequestUser): Promise<({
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
    create(dto: CreateCompanyDto, user: AuthenticatedRequestUser): Promise<{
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
    findById(id: string, user: AuthenticatedRequestUser): Promise<import("@nusa-erp/core-manifest").CompanyProfileDto & {
        _count: {
            memberships: number;
        };
    }>;
    update(id: string, dto: UpdateCompanyDto, user: AuthenticatedRequestUser): Promise<import("@nusa-erp/core-manifest").CompanyProfileDto>;
    getLogo(id: string, user: AuthenticatedRequestUser, res: Response): Promise<void>;
    setLogo(id: string, req: Request, user: AuthenticatedRequestUser): Promise<{
        logoUpdatedAt: string;
    }>;
    removeLogo(id: string, user: AuthenticatedRequestUser): Promise<{
        logoUpdatedAt: null;
    }>;
}
