import { COUNTRY_GROUPS, COUNTRY_STATES } from '@nusa-erp/core-manifest';
import { Transform, Type } from 'class-transformer';
import { ToNumber } from '../../../common/to-number';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

const SCOPES = ['SALE', 'PURCHASE'] as const;
const WHT_TYPES = ['PPH_23', 'PPH_4_2', 'PPH_21', 'PPH_22'] as const;
const SUPPLY_SCOPES = ['GOODS', 'SERVICE'];

export class TaxDistributionLineDto {
  @ToNumber()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Distribution percent: at most 2 decimals' })
  @Min(0.01, { message: 'Distribution percent must be greater than 0' })
  @Max(100)
  percent!: number;

  @IsOptional()
  @IsUUID()
  accountId?: string | null;
}

export class TaxDistributionDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => TaxDistributionLineDto)
  invoice!: TaxDistributionLineDto[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => TaxDistributionLineDto)
  refund!: TaxDistributionLineDto[];
}

/** Settings that never change the amounts of a document, so they stay editable on a used code */
class TaxSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  invoiceLabel?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  taxGroup?: string | null;

  @IsOptional()
  @Matches(/^[A-Z]{2}$/, { message: 'Country: 2-letter code, for example ID' })
  countryCode?: string | null;

  @IsOptional()
  @Matches(/^[A-Z]{1,3}$/, { message: 'Invalid tax category code' })
  categoryCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  legalNotes?: string | null;

  @IsOptional()
  @IsBoolean()
  affectBase?: boolean;

  @IsOptional()
  @IsIn(['ON_INVOICE', 'ON_PAYMENT'], { message: 'Tax exigibility must be ON_INVOICE or ON_PAYMENT' })
  exigibility?: 'ON_INVOICE' | 'ON_PAYMENT';

  @IsOptional()
  @IsUUID()
  cashBasisAccountId?: string | null;

  @IsOptional()
  @IsIn(SUPPLY_SCOPES, { message: 'Tax scope must be GOODS or SERVICE' })
  supplyScope?: 'GOODS' | 'SERVICE' | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => TaxDistributionDto)
  distribution?: TaxDistributionDto;

  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  fiscalPositionIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  originalTaxIds?: string[];
}

export class CreateTaxCodeDto extends TaxSettingsDto {
  @IsString()
  @Matches(/^[A-Za-z0-9-]{2,20}$/, { message: 'Tax code: 2–20 characters, letters, digits or hyphens' })
  code!: string;

  @IsString()
  @MinLength(2, { message: 'Tax name must be at least 2 characters' })
  @MaxLength(100, { message: 'Tax name can be at most 100 characters' })
  name!: string;

  @IsIn(SCOPES as unknown as string[], { message: 'Tax scope must be SALE or PURCHASE' })
  scope!: 'SALE' | 'PURCHASE';

  @ToNumber()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Rate must be a number (at most 2 decimals)' })
  @Min(0, { message: 'Rate must be at least 0%' })
  @Max(100, { message: 'Rate can be at most 100%' })
  rate!: number;

  @ToNumber()
  @IsInt({ message: 'DPP numerator must be an integer' })
  @Min(1)
  @Max(100)
  dppNumerator!: number;

  @ToNumber()
  @IsInt({ message: 'DPP denominator must be an integer' })
  @Min(1)
  @Max(100)
  dppDenominator!: number;

  @IsBoolean()
  priceIncluded!: boolean;
}

export class UpdateTaxCodeDto extends TaxSettingsDto {
  @IsOptional()
  @IsString()
  @MinLength(2, { message: 'Tax name must be at least 2 characters' })
  @MaxLength(100, { message: 'Tax name can be at most 100 characters' })
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsIn(SCOPES as unknown as string[], { message: 'Tax scope must be SALE or PURCHASE' })
  scope?: 'SALE' | 'PURCHASE';

  @IsOptional()
  @ToNumber()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Rate must be a number (at most 2 decimals)' })
  @Min(0)
  @Max(100)
  rate?: number;

  @IsOptional()
  @ToNumber()
  @IsInt()
  @Min(1)
  @Max(100)
  dppNumerator?: number;

  @IsOptional()
  @ToNumber()
  @IsInt()
  @Min(1)
  @Max(100)
  dppDenominator?: number;

  @IsOptional()
  @IsBoolean()
  priceIncluded?: boolean;
}

export class QueryTaxCodesDto {
  @IsOptional()
  @IsIn(SCOPES as unknown as string[])
  scope?: 'SALE' | 'PURCHASE';

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeInactive?: boolean;
}

export class CreateWithholdingTaxCodeDto {
  @IsString()
  @Matches(/^[A-Za-z0-9-]{2,20}$/, { message: 'Withholding tax code: 2–20 characters, letters, digits or hyphens' })
  code!: string;

  @IsString()
  @MinLength(2, { message: 'Tax name must be at least 2 characters' })
  @MaxLength(100, { message: 'Tax name can be at most 100 characters' })
  name!: string;

  @IsIn(WHT_TYPES as unknown as string[], { message: 'Invalid PPh tax type (PPH_23, PPH_4_2, PPH_21, PPH_22)' })
  taxType!: 'PPH_23' | 'PPH_4_2' | 'PPH_21' | 'PPH_22';

  @IsString()
  @Matches(/^[0-9]{2}-[0-9]{3}-[0-9]{2}$/, { message: 'Tax object code (Kode Objek Pajak) must follow e-Bupot format XX-XXX-XX (e.g. 24-104-01)' })
  taxObjectCode!: string;

  @IsIn(SCOPES as unknown as string[], { message: 'Tax scope must be SALE or PURCHASE' })
  scope!: 'SALE' | 'PURCHASE';

  @ToNumber()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Rate must be a number (at most 2 decimals)' })
  @Min(0.01, { message: 'Withholding rate must be greater than 0%' })
  @Max(100, { message: 'Withholding rate can be at most 100%' })
  rate!: number;
}

export class UpdateWithholdingTaxCodeDto {
  @IsOptional()
  @IsString()
  @MinLength(2, { message: 'Tax name must be at least 2 characters' })
  @MaxLength(100, { message: 'Tax name can be at most 100 characters' })
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsIn(WHT_TYPES as unknown as string[], { message: 'Invalid PPh tax type' })
  taxType?: 'PPH_23' | 'PPH_4_2' | 'PPH_21' | 'PPH_22';

  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{2}-[0-9]{3}-[0-9]{2}$/, { message: 'Tax object code (Kode Objek Pajak) must follow e-Bupot format XX-XXX-XX' })
  taxObjectCode?: string;

  @IsOptional()
  @IsIn(SCOPES as unknown as string[], { message: 'Tax scope must be SALE or PURCHASE' })
  scope?: 'SALE' | 'PURCHASE';

  @IsOptional()
  @ToNumber()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Rate must be a number (at most 2 decimals)' })
  @Min(0.01)
  @Max(100)
  rate?: number;
}

export class FiscalPositionInputDto {
  @IsString()
  @MinLength(2, { message: 'Name must be at least 2 characters' })
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @ToNumber()
  @IsInt()
  @Min(0)
  @Max(9999)
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  autoApply?: boolean;

  @IsOptional()
  @IsBoolean()
  vatRequired?: boolean;

  /** '' clears it */
  @IsOptional()
  @Matches(/^([A-Z]{2})?$/, { message: 'Country: 2-letter code, for example ID' })
  countryCode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsIn(['', ...COUNTRY_GROUPS.map((g) => g.code)], { message: 'Unknown country group' })
  countryGroup?: string | null;

  @IsOptional()
  @IsArray()
  @IsIn(COUNTRY_STATES.map((x) => x.code), { each: true, message: 'Unknown state' })
  stateCodes?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(20)
  zipFrom?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  zipTo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  foreignVat?: string | null;
}

export class FiscalPositionOrderDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  ids!: string[];
}
