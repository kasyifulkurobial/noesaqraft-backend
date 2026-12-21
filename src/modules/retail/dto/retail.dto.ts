import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { Transform, Type } from 'class-transformer';

const MONEY = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
const QUANTITY = { maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false };
const AMOUNT_MAX = 9_999_999_999_999.99;
const QUANTITY_MAX = 99_999_999_999;

export class PriceListItemInputDto {
  @IsOptional()
  @IsUUID('all')
  productId?: string | null;

  @IsOptional()
  @IsUUID('all')
  templateId?: string | null;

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
  @Min(0.01, { message: 'The discount must be greater than 0%' })
  @Max(100, { message: 'The discount can be at most 100%' })
  discountPercent?: number | null;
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

export class RetailCatalogQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsUUID('all')
  templateId?: string;

  @IsOptional()
  @IsUUID('all')
  registerId?: string;
}
