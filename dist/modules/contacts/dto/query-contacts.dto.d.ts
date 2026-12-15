import { ContactTypeEnum } from './create-contact.dto';
export declare class QueryContactsDto {
    search?: string;
    type?: ContactTypeEnum;
    tagId?: string;
    isCustomer?: boolean;
    isVendor?: boolean;
    isActive?: boolean;
    page?: number;
    limit?: number;
    sortBy?: 'name' | 'type' | 'createdAt' | 'updatedAt';
    sortOrder?: 'asc' | 'desc';
}
