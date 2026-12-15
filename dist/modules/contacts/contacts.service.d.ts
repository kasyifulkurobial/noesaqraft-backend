import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { ContactsRepository } from './contacts.repository';
import { CreateContactDto } from './dto/create-contact.dto';
import { UpdateContactDto } from './dto/update-contact.dto';
import { QueryContactsDto } from './dto/query-contacts.dto';
import { ContactListItemDto } from '@nusa-erp/core-manifest';
export declare class ContactsService {
    private readonly prisma;
    private readonly contactsRepo;
    private readonly audit;
    private readonly logger;
    constructor(prisma: PrismaService, contactsRepo: ContactsRepository, audit: AuditService);
    assertModuleActive(tenantId: string): Promise<void>;
    private checkTaxIdentity;
    private validateParentContact;
    findAll(tenantId: string, companyId: string, query: QueryContactsDto): Promise<{
        data: ContactListItemDto[];
        total: number;
        page: number;
        limit: number;
        totalPages: number;
    }>;
    findOne(tenantId: string, companyId: string, id: string): Promise<{
        id: string;
        companyId: string;
        type: import("@prisma/client").$Enums.ContactType;
        name: string;
        email: string | null;
        phone: string | null;
        mobile: string | null;
        website: string | null;
        parentContactId: string | null;
        parentContactName: string | null;
        parentContact: {
            id: string;
            name: string;
            email: string | null;
            phone: string | null;
            type: import("@prisma/client").$Enums.ContactType;
        } | null;
        isCustomer: boolean;
        isVendor: boolean;
        notes: string | null;
        isActive: boolean;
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
        tags: {
            id: string;
            name: string;
            colorHex: string | null;
        }[];
        bankAccounts: {
            id: string;
            bankName: string;
            accountNumber: string;
            accountHolder: string;
            branch: string | null;
            isPrimary: boolean;
        }[];
        subContacts: {
            id: string;
            name: string;
            email: string | null;
            isActive: boolean;
            phone: string | null;
            type: import("@prisma/client").$Enums.ContactType;
            mobile: string | null;
        }[];
        taxIdType: import("@prisma/client").$Enums.TaxIdType | null;
        taxIdNumber: string | null;
        nitku: string | null;
        isPkp: boolean;
        creditLimit: string;
        createdAt: string;
        updatedAt: string;
    }>;
    create(tenantId: string, companyId: string, userId: string, dto: CreateContactDto): Promise<{
        id: string;
        companyId: string;
        type: import("@prisma/client").$Enums.ContactType;
        name: string;
        email: string | null;
        phone: string | null;
        mobile: string | null;
        website: string | null;
        parentContactId: string | null;
        parentContactName: string | null;
        parentContact: {
            id: string;
            name: string;
            email: string | null;
            phone: string | null;
            type: import("@prisma/client").$Enums.ContactType;
        } | null;
        isCustomer: boolean;
        isVendor: boolean;
        notes: string | null;
        isActive: boolean;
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
        tags: {
            id: string;
            name: string;
            colorHex: string | null;
        }[];
        bankAccounts: {
            id: string;
            bankName: string;
            accountNumber: string;
            accountHolder: string;
            branch: string | null;
            isPrimary: boolean;
        }[];
        subContacts: {
            id: string;
            name: string;
            email: string | null;
            isActive: boolean;
            phone: string | null;
            type: import("@prisma/client").$Enums.ContactType;
            mobile: string | null;
        }[];
        taxIdType: import("@prisma/client").$Enums.TaxIdType | null;
        taxIdNumber: string | null;
        nitku: string | null;
        isPkp: boolean;
        creditLimit: string;
        createdAt: string;
        updatedAt: string;
    }>;
    update(tenantId: string, companyId: string, userId: string, id: string, dto: UpdateContactDto): Promise<{
        id: string;
        companyId: string;
        type: import("@prisma/client").$Enums.ContactType;
        name: string;
        email: string | null;
        phone: string | null;
        mobile: string | null;
        website: string | null;
        parentContactId: string | null;
        parentContactName: string | null;
        parentContact: {
            id: string;
            name: string;
            email: string | null;
            phone: string | null;
            type: import("@prisma/client").$Enums.ContactType;
        } | null;
        isCustomer: boolean;
        isVendor: boolean;
        notes: string | null;
        isActive: boolean;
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
        tags: {
            id: string;
            name: string;
            colorHex: string | null;
        }[];
        bankAccounts: {
            id: string;
            bankName: string;
            accountNumber: string;
            accountHolder: string;
            branch: string | null;
            isPrimary: boolean;
        }[];
        subContacts: {
            id: string;
            name: string;
            email: string | null;
            isActive: boolean;
            phone: string | null;
            type: import("@prisma/client").$Enums.ContactType;
            mobile: string | null;
        }[];
        taxIdType: import("@prisma/client").$Enums.TaxIdType | null;
        taxIdNumber: string | null;
        nitku: string | null;
        isPkp: boolean;
        creditLimit: string;
        createdAt: string;
        updatedAt: string;
    }>;
    archive(tenantId: string, companyId: string, userId: string, id: string): Promise<{
        success: boolean;
        message: string;
        isActive: boolean;
    }>;
    restore(tenantId: string, companyId: string, userId: string, id: string): Promise<{
        success: boolean;
        message: string;
        isActive: boolean;
    }>;
}
