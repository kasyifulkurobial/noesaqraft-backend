import { TenantContext } from '@nusa-erp/core-manifest';
import { ContactsService } from './contacts.service';
import { ContactMergeService } from './contact-merge.service';
import { MergeContactsDto, QueryContactDuplicatesDto } from './dto/merge-contacts.dto';
import { CreateContactDto } from './dto/create-contact.dto';
import { UpdateContactDto } from './dto/update-contact.dto';
import { QueryContactsDto } from './dto/query-contacts.dto';
export declare class ContactsController {
    private readonly contactsService;
    private readonly mergeService;
    constructor(contactsService: ContactsService, mergeService: ContactMergeService);
    private getActiveCompanyId;
    findAll(user: TenantContext, query: QueryContactsDto): Promise<{
        data: import("@nusa-erp/core-manifest").ContactListItemDto[];
        total: number;
        page: number;
        limit: number;
        totalPages: number;
    }>;
    findCustomers(user: TenantContext, query: QueryContactsDto): Promise<{
        data: import("@nusa-erp/core-manifest").ContactListItemDto[];
        total: number;
        page: number;
        limit: number;
        totalPages: number;
    }>;
    findVendors(user: TenantContext, query: QueryContactsDto): Promise<{
        data: import("@nusa-erp/core-manifest").ContactListItemDto[];
        total: number;
        page: number;
        limit: number;
        totalPages: number;
    }>;
    duplicates(user: TenantContext, query: QueryContactDuplicatesDto): Promise<import("./contact-merge.service").ContactDuplicateDto[]>;
    findOne(user: TenantContext, id: string): Promise<{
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
    create(user: TenantContext, dto: CreateContactDto): Promise<{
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
    update(user: TenantContext, id: string, dto: UpdateContactDto): Promise<{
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
    merge(user: TenantContext, id: string, dto: MergeContactsDto): Promise<import("./contact-merge.service").ContactMergeResultDto>;
    archive(user: TenantContext, id: string): Promise<{
        success: boolean;
        message: string;
        isActive: boolean;
    }>;
    restore(user: TenantContext, id: string): Promise<{
        success: boolean;
        message: string;
        isActive: boolean;
    }>;
}
