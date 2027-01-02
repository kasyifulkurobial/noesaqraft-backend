import { IsOptional, IsString, IsEnum, IsIn, IsInt, IsUUID, Min, Max, MaxLength } from 'class-validator';
import { Type, Transform } from 'class-transformer';
import type { PartnerWarningKind } from '@nusa-erp/core-manifest';
import { ContactTypeEnum } from './create-contact.dto';

/** Longest search text: a contact name is up to 200 characters, but nobody types a whole name to find it, and a long text is a costly substring match */
export const CONTACT_SEARCH_MAX_LENGTH = 100;

export class QueryContactsDto {
  @IsOptional()
  @IsString()
  @MaxLength(CONTACT_SEARCH_MAX_LENGTH, { message: `Search text must be at most ${CONTACT_SEARCH_MAX_LENGTH} characters` })
  search?: string;

  @IsOptional()
  @IsEnum(ContactTypeEnum)
  type?: ContactTypeEnum;

  @IsOptional()
  @IsUUID('all')
  tagId?: string;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true || value === 1 || value === '1') return true;
    if (value === 'false' || value === false || value === 0 || value === '0') return false;
    return undefined;
  })
  isCustomer?: boolean;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true || value === 1 || value === '1') return true;
    if (value === 'false' || value === false || value === 0 || value === '0') return false;
    return undefined;
  })
  isVendor?: boolean;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true || value === 1 || value === '1') return true;
    if (value === 'false' || value === false || value === 0 || value === '0') return false;
    return undefined;
  })
  isActive?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @IsOptional()
  @IsIn(['name', 'type', 'createdAt', 'updatedAt'], { message: 'Cannot sort by this column' })
  sortBy?: 'name' | 'type' | 'createdAt' | 'updatedAt' = 'createdAt';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc' = 'desc';
}

export class QueryContactWarningsDto {
  @IsIn(['sale', 'purchase', 'transfer'])
  kind: PartnerWarningKind;
}
