import { type TaxIdType } from '@nusa-erp/core-manifest';
import { ContactTypeEnum, CreateContactAddressDto, CreateContactBankAccountDto } from './create-contact.dto';
export declare class UpdateContactDto {
    name?: string;
    type?: ContactTypeEnum;
    email?: string;
    phone?: string;
    mobile?: string;
    website?: string;
    parentContactId?: string | null;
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
