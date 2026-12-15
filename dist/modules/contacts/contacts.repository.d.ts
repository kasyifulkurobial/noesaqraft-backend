import type { TaxIdentity } from '@nusa-erp/core-manifest';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CreateContactDto } from './dto/create-contact.dto';
import { UpdateContactDto } from './dto/update-contact.dto';
export interface FindContactsOptions {
    tenantId: string;
    companyId: string;
    skip: number;
    take: number;
    where: Prisma.ContactWhereInput;
    orderBy: Prisma.ContactOrderByWithRelationInput;
}
export declare class ContactsRepository {
    private readonly prisma;
    constructor(prisma: PrismaService);
    count(where: Prisma.ContactWhereInput): Promise<number>;
    findMany(options: FindContactsOptions): Promise<({
        tags: {
            tag: {
                id: string;
                name: string;
                colorHex: string | null;
            };
        }[];
        parentContact: {
            id: string;
            name: string;
            type: import("@prisma/client").$Enums.ContactType;
        } | null;
        addresses: {
            street: string;
            city: string;
            province: string;
        }[];
        bankAccounts: {
            id: string;
            tenantId: string;
            companyId: string;
            createdAt: Date;
            updatedAt: Date;
            isPrimary: boolean;
            contactId: string;
            bankName: string;
            accountNumber: string;
            accountHolder: string;
            branch: string | null;
        }[];
    } & {
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        email: string | null;
        isActive: boolean;
        nitku: string | null;
        isPkp: boolean;
        phone: string | null;
        website: string | null;
        taxIdNumber: string | null;
        createdById: string | null;
        type: import("@prisma/client").$Enums.ContactType;
        mobile: string | null;
        isCustomer: boolean;
        isVendor: boolean;
        notes: string | null;
        updatedById: string | null;
        taxIdType: import("@prisma/client").$Enums.TaxIdType | null;
        creditLimit: Prisma.Decimal;
        loyaltyPoints: number;
        parentContactId: string | null;
    })[]>;
    findById(tenantId: string, companyId: string, id: string): Promise<({
        tags: {
            tag: {
                id: string;
                name: string;
                colorHex: string | null;
            };
        }[];
        parentContact: {
            id: string;
            name: string;
            email: string | null;
            phone: string | null;
            type: import("@prisma/client").$Enums.ContactType;
        } | null;
        subContacts: {
            id: string;
            name: string;
            email: string | null;
            isActive: boolean;
            phone: string | null;
            type: import("@prisma/client").$Enums.ContactType;
            mobile: string | null;
        }[];
        addresses: {
            id: string;
            tenantId: string;
            createdAt: Date;
            updatedAt: Date;
            street: string;
            street2: string | null;
            city: string;
            province: string;
            postalCode: string;
            type: import("@prisma/client").$Enums.ContactAddressType;
            label: string;
            countryCode: string;
            isPrimary: boolean;
            contactId: string;
        }[];
        bankAccounts: {
            id: string;
            tenantId: string;
            companyId: string;
            createdAt: Date;
            updatedAt: Date;
            isPrimary: boolean;
            contactId: string;
            bankName: string;
            accountNumber: string;
            accountHolder: string;
            branch: string | null;
        }[];
    } & {
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        email: string | null;
        isActive: boolean;
        nitku: string | null;
        isPkp: boolean;
        phone: string | null;
        website: string | null;
        taxIdNumber: string | null;
        createdById: string | null;
        type: import("@prisma/client").$Enums.ContactType;
        mobile: string | null;
        isCustomer: boolean;
        isVendor: boolean;
        notes: string | null;
        updatedById: string | null;
        taxIdType: import("@prisma/client").$Enums.TaxIdType | null;
        creditLimit: Prisma.Decimal;
        loyaltyPoints: number;
        parentContactId: string | null;
    }) | null>;
    findParentCandidate(tenantId: string, companyId: string, id: string): Promise<{
        id: string;
        parentContactId: string | null;
    } | null>;
    findAncestor(id: string): Promise<{
        parentContactId: string | null;
    } | null>;
    createWithAddress(tenantId: string, companyId: string, userId: string, dto: CreateContactDto, tax: TaxIdentity): Promise<{
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        email: string | null;
        isActive: boolean;
        nitku: string | null;
        isPkp: boolean;
        phone: string | null;
        website: string | null;
        taxIdNumber: string | null;
        createdById: string | null;
        type: import("@prisma/client").$Enums.ContactType;
        mobile: string | null;
        isCustomer: boolean;
        isVendor: boolean;
        notes: string | null;
        updatedById: string | null;
        taxIdType: import("@prisma/client").$Enums.TaxIdType | null;
        creditLimit: Prisma.Decimal;
        loyaltyPoints: number;
        parentContactId: string | null;
    }>;
    updateWithAddress(tenantId: string, companyId: string, id: string, userId: string, dto: UpdateContactDto, tax?: TaxIdentity): Promise<{
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        email: string | null;
        isActive: boolean;
        nitku: string | null;
        isPkp: boolean;
        phone: string | null;
        website: string | null;
        taxIdNumber: string | null;
        createdById: string | null;
        type: import("@prisma/client").$Enums.ContactType;
        mobile: string | null;
        isCustomer: boolean;
        isVendor: boolean;
        notes: string | null;
        updatedById: string | null;
        taxIdType: import("@prisma/client").$Enums.TaxIdType | null;
        creditLimit: Prisma.Decimal;
        loyaltyPoints: number;
        parentContactId: string | null;
    }>;
    setActiveState(id: string, isActive: boolean, userId: string): Promise<{
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        email: string | null;
        isActive: boolean;
        nitku: string | null;
        isPkp: boolean;
        phone: string | null;
        website: string | null;
        taxIdNumber: string | null;
        createdById: string | null;
        type: import("@prisma/client").$Enums.ContactType;
        mobile: string | null;
        isCustomer: boolean;
        isVendor: boolean;
        notes: string | null;
        updatedById: string | null;
        taxIdType: import("@prisma/client").$Enums.TaxIdType | null;
        creditLimit: Prisma.Decimal;
        loyaltyPoints: number;
        parentContactId: string | null;
    }>;
}
