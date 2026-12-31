import { IsArray, IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { PHONE_MESSAGE, PHONE_PATTERN } from '@nusa-erp/core-manifest';

export class UpsertIndustryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(250)
  fullName?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpsertBankDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  bic?: string | null;

  @IsOptional()
  @IsUUID('all')
  intermediaryBankId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  street?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  street2?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  province?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  postalCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  countryCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  @Matches(PHONE_PATTERN, { message: PHONE_MESSAGE })
  phone?: string | null;

  @IsOptional()
  @IsEmail()
  @MaxLength(150)
  email?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpsertPartnerBankAccountDto {
  @IsUUID('all')
  contactId: string;

  @IsOptional()
  @IsUUID('all')
  bankId?: string | null;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  bankName: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  accountNumber: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  clearingNumber?: string | null;

  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  accountHolder: string;

  @IsOptional()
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

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string | null;
}

export class UpsertCountryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(3)
  code: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  phoneCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  currency?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  vatLabel?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpsertCountryStateDto {
  @IsUUID('all')
  countryId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  code: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpsertCountryGroupDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  code?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  countryCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  excludeStateIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  priceListIds?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
