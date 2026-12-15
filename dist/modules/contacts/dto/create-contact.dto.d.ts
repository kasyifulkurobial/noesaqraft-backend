import { type TaxIdType } from '@nusa-erp/core-manifest';
export declare enum ContactTypeEnum {
    PERSON = "PERSON",
    COMPANY = "COMPANY"
}
export declare class CreateContactAddressDto {
    label: string;
    street: string;
    street2?: string;
    city: string;
    province?: string;
    postalCode?: string;
    countryCode?: string;
    isPrimary?: boolean;
    type?: 'CONTACT' | 'INVOICE' | 'DELIVERY' | 'OTHER';
}
export declare class CreateContactBankAccountDto {
    bankName: string;
    accountNumber: string;
    accountHolder: string;
    branch?: string | null;
    isPrimary?: boolean;
}
export declare class CreateContactDto {
    name: string;
    type: ContactTypeEnum;
    email?: string;
    phone?: string;
    mobile?: string;
    website?: string;
    parentContactId?: string;
    isCustomer?: boolean;
    isVendor?: boolean;
    notes?: string;
    address?: CreateContactAddressDto;
    extraAddresses?: CreateContactAddressDto[];
    tagIds?: string[];
    taxIdType?: TaxIdType | null;
    taxIdNumber?: string | null;
    nitku?: string | null;
    isPkp?: boolean;
    creditLimit?: number;
    bankAccounts?: CreateContactBankAccountDto[];
}
