import {
  IsString,
  IsDateString,
  IsNotEmpty,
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
import {
  AVALARA_EXEMPTIONS,
  PEPPOL_SCHEMES,
  PHONE_MESSAGE,
  PHONE_PATTERN,
  TAX_1099_BOXES,
  TAX_ID_TYPES,
  type TaxIdType,
} from '@nusa-erp/core-manifest';
import { Type } from 'class-transformer';

/** Largest value the credit limit column (Decimal(15,2)) can hold; a bigger number is a 400, not a database error */
export const CREDIT_LIMIT_MAX = 9_999_999_999_999.99;

/** A website is a plain address or an http(s) URL: other schemes (javascript:, data:, ftp:, mailto:) and spaces are refused */
export const WEBSITE_PATTERN = /^(?:https?:\/\/\S+|(?![a-z][a-z0-9+.-]*:(?!\d))\S+|)$/i;
export const WEBSITE_MESSAGE = 'Website must be a web address (http or https)';

export enum ContactTypeEnum {
  PERSON = 'PERSON',
  COMPANY = 'COMPANY',
}

export class CreateContactAddressDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  label: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  street: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  street2?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  city: string;

  // The form only asks for a street and a city: province and postal code are optional
  @IsString()
  @IsOptional()
  @MaxLength(100)
  province?: string;

  @IsString()
  @IsOptional()
  @MaxLength(20)
  postalCode?: string;

  @IsString()
  @IsOptional()
  @MaxLength(10)
  countryCode?: string = 'ID';

  @IsBoolean()
  @IsOptional()
  isPrimary?: boolean = true;

  @IsIn(['CONTACT', 'INVOICE', 'DELIVERY', 'OTHER'])
  @IsOptional()
  type?: 'CONTACT' | 'INVOICE' | 'DELIVERY' | 'OTHER';
}

export class CreateContactBankAccountDto {
  @IsOptional()
  @IsUUID('all', { message: 'Invalid bank' })
  bankId?: string | null;

  @IsString()
  @IsNotEmpty({ message: 'Bank name is required' })
  @MaxLength(100)
  bankName: string;

  @IsString()
  @IsNotEmpty({ message: 'Bank account number is required' })
  @MaxLength(60)
  accountNumber: string;

  @IsString()
  @IsNotEmpty({ message: 'Bank account holder name is required' })
  @MaxLength(150)
  accountHolder: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(100)
  branch?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  currency?: string;

  @IsOptional()
  @IsBoolean()
  allowOutPayment?: boolean;

  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

/** What a contact carries besides its address and tax identity; the same on create and update (null empties a field) */
export class ContactProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  jobPosition?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  industry?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid partner level' })
  memberLevelId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  companyRegistry?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid buyer' })
  buyerId?: string | null;

  @IsOptional()
  @IsBoolean()
  receiptReminderEmail?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Reminder days must be a number' })
  @Min(0)
  @Max(365)
  reminderDateBeforeReceipt?: number;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  supplierCurrency?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid receivable account' })
  receivableAccountId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid payable account' })
  payableAccountId?: string | null;

  @IsOptional()
  @IsIn(['ALWAYS', 'ASK', 'NEVER'])
  autopostBills?: 'ALWAYS' | 'ASK' | 'NEVER';

  @IsOptional()
  @IsBoolean()
  ignoreAbnormalInvoiceAmount?: boolean;

  @IsOptional()
  @IsBoolean()
  ignoreAbnormalInvoiceDate?: boolean;

  @IsOptional()
  @IsIn(['EMAIL', 'POST', 'EINVOICE'])
  invoiceSendingMethod?: 'EMAIL' | 'POST' | 'EINVOICE' | null;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  invoiceEdiFormat?: string | null;

  @IsOptional()
  @IsBoolean()
  usePartnerCreditLimit?: boolean;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid salesperson' })
  salespersonId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid payment term' })
  customerPaymentTermId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  customerPaymentMethod?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid price list' })
  priceListId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid delivery method' })
  deliveryCarrierId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  avalaraPartnerCode?: string | null;

  @IsOptional()
  @IsIn(AVALARA_EXEMPTIONS.map((e) => e.value), { message: 'Unknown Avalara exemption' })
  avalaraExemption?: string | null;

  @IsOptional()
  @IsIn(TAX_1099_BOXES.map((b) => b.value), { message: 'Unknown 1099 box' })
  tax1099Box?: string | null;

  @IsOptional()
  @IsIn(PEPPOL_SCHEMES.map((s) => s.value), { message: 'Unknown Peppol scheme' })
  peppolScheme?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  peppolId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  saleWarning?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  purchaseWarning?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  transferWarning?: string | null;

  @IsOptional()
  @IsIn(['AUTOMATIC', 'MANUAL'], { message: 'Reminders must be AUTOMATIC or MANUAL' })
  followUpMode?: 'AUTOMATIC' | 'MANUAL';

  @IsOptional()
  @IsUUID('all', { message: 'Invalid follow-up responsible' })
  followUpUserId?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid next reminder date' })
  nextFollowUpDate?: string | null;
}

export class CreateContactDto extends ContactProfileDto {
  @IsString()
  @IsNotEmpty({ message: 'Contact name is required' })
  @MaxLength(200, { message: 'Contact name must be at most 200 characters' })
  name: string;

  @IsEnum(ContactTypeEnum, { message: 'Contact type must be PERSON or COMPANY' })
  @IsNotEmpty()
  type: ContactTypeEnum;

  @IsOptional()
  @IsEmail({}, { message: 'Invalid email format' })
  @MaxLength(150)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  @Matches(PHONE_PATTERN, { message: PHONE_MESSAGE })
  phone?: string;

  @IsOptional()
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
  parentContactId?: string;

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

  @IsOptional()
  @ValidateNested()
  @Type(() => CreateContactAddressDto)
  address?: CreateContactAddressDto;

  /** Further addresses (invoice, delivery, other); on an update they replace the ones the contact had besides its main address */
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
