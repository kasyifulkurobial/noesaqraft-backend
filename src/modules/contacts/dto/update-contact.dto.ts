import {
  IsString,
  IsOptional,
  IsEnum,
  IsBoolean,
  IsEmail,
  IsUUID,
  MaxLength,
  ValidateNested,
  ValidateIf,
  IsIn,
  IsNumber,
  Min,
  Max,
  IsArray,
  ArrayMaxSize,
  Matches,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PHONE_MESSAGE, PHONE_PATTERN, TAX_ID_TYPES, type TaxIdType } from '@nusa-erp/core-manifest';
import {
  CREDIT_LIMIT_MAX,
  WEBSITE_MESSAGE,
  WEBSITE_PATTERN,
  ContactProfileDto,
  ContactTypeEnum,
  CreateContactAddressDto,
  CreateContactBankAccountDto,
} from './create-contact.dto';

export class UpdateContactDto extends ContactProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'Contact name must be at most 200 characters' })
  name?: string;

  @IsOptional()
  @IsEnum(ContactTypeEnum, { message: 'Contact type must be PERSON or COMPANY' })
  type?: ContactTypeEnum;

  @IsOptional()
  @IsEmail({}, { message: 'Invalid email format' })
  @MaxLength(150)
  email?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(30)
  @Matches(PHONE_PATTERN, { message: PHONE_MESSAGE })
  phone?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(30)
  @Matches(PHONE_PATTERN, { message: PHONE_MESSAGE })
  mobile?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  @Matches(WEBSITE_PATTERN, { message: WEBSITE_MESSAGE })
  website?: string;

  @IsOptional()
  @IsUUID('4', { message: 'Parent contact ID must be a valid UUID' })
  parentContactId?: string | null;

  @IsOptional()
  @IsBoolean()
  isCustomer?: boolean;

  @IsOptional()
  @IsBoolean()
  isVendor?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid fiscal position' })
  fiscalPositionId?: string | null;

  /** Our own reference for this contact */
  @IsOptional()
  @IsString()
  @MaxLength(50)
  internalReference?: string | null;

  /** What a new bill of this vendor starts with */
  @IsOptional()
  @IsUUID('all', { message: 'Invalid payment term' })
  vendorPaymentTermId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  vendorPaymentMethod?: string | null;

  /** null clears the main address */
  @IsOptional()
  @ValidateNested()
  @Type(() => CreateContactAddressDto)
  address?: CreateContactAddressDto | null;

  /** Further addresses (invoice, delivery, other); they replace the ones the contact had besides its main address */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateContactAddressDto)
  extraAddresses?: CreateContactAddressDto[];

  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  @ArrayMaxSize(50)
  tagIds?: string[];

  // Tax identity; validated and normalised as a whole in ContactsService
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(TAX_ID_TYPES as unknown as string[], { message: 'Tax ID type must be NPWP, NIK, PASSPORT or OTHER' })
  taxIdType?: TaxIdType | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(40, { message: 'Tax ID number is too long' })
  taxIdNumber?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(40, { message: 'NITKU is too long' })
  nitku?: string | null;

  @IsOptional()
  @IsBoolean({ message: 'PKP status must be a boolean' })
  isPkp?: boolean;

  // Credit limit & Partner Bank Accounts
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Credit limit must be a valid number' })
  @Min(0, { message: 'Credit limit cannot be negative' })
  @Max(CREDIT_LIMIT_MAX, { message: 'Credit limit cannot exceed 9,999,999,999,999.99' })
  creditLimit?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateContactBankAccountDto)
  @ArrayMaxSize(20)
  bankAccounts?: CreateContactBankAccountDto[];
}
