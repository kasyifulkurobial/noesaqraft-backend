import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { Transform, Type } from 'class-transformer';

const MONEY = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
const QUANTITY = { maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false };
const AMOUNT_MAX = 9_999_999_999_999.99;
const QUANTITY_MAX = 99_999_999_999;

export class PriceListItemInputDto {
  @IsOptional()
  @IsIn(['ALL', 'CATEGORY', 'TEMPLATE', 'PRODUCT'])
  applyOn?: 'ALL' | 'CATEGORY' | 'TEMPLATE' | 'PRODUCT';

  @IsOptional()
  @IsUUID('all')
  productId?: string | null;

  @IsOptional()
  @IsUUID('all')
  templateId?: string | null;

  @IsOptional()
  @IsUUID('all')
  categoryId?: string | null;

  @IsOptional()
  @IsIn(['FIXED', 'DISCOUNT', 'FORMULA'])
  computePrice?: 'FIXED' | 'DISCOUNT' | 'FORMULA';

  @IsOptional()
  @IsIn(['LIST_PRICE', 'STANDARD_PRICE'])
  base?: 'LIST_PRICE' | 'STANDARD_PRICE';

  @IsOptional()
  @Type(() => Number)
  @IsNumber(QUANTITY, { message: 'The minimum quantity must be a number (max. 4 decimals)' })
  @Min(0.0001, { message: 'The minimum quantity must be greater than 0' })
  @Max(QUANTITY_MAX, { message: 'The minimum quantity is too large' })
  minQuantity?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(MONEY, { message: 'The fixed price must be a number (max. 2 decimals)' })
  @Min(0, { message: 'The fixed price cannot be negative' })
  @Max(AMOUNT_MAX, { message: 'The fixed price is too large' })
  fixedPrice?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(MONEY, { message: 'The discount must be a number (max. 2 decimals)' })
  @Min(-100, { message: 'The discount must be at least -100%' })
  @Max(100, { message: 'The discount can be at most 100%' })
  discountPercent?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(MONEY, { message: 'The rounding precision must be a number (max. 2 decimals)' })
  @Min(0, { message: 'The rounding precision cannot be negative' })
  @Max(AMOUNT_MAX)
  priceRound?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(MONEY, { message: 'The surcharge must be a number (max. 2 decimals)' })
  @Min(-AMOUNT_MAX)
  @Max(AMOUNT_MAX)
  priceSurcharge?: number | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid rule start date' })
  startDate?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid rule end date' })
  endDate?: string | null;
}

export class PriceListDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2, { message: 'The price list name needs at least 2 characters' })
  @MaxLength(120, { message: 'The price list name must be at most 120 characters' })
  name: string;

  @IsOptional()
  @IsUUID('all')
  registerId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(3)
  currencyCode?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(3, { each: true })
  countryCodes?: string[];

  @Type(() => Number)
  @IsInt({ message: 'The priority must be a whole number' })
  @Min(0)
  @Max(999)
  priority: number;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid start date' })
  startDate?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid end date' })
  endDate?: string | null;

  @IsBoolean()
  isActive: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  version?: number;

  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => PriceListItemInputDto)
  items: PriceListItemInputDto[];
}
