import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsNumber,
  IsBoolean,
  IsInt,
  Min,
  Max,
  MaxLength,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { PACKAGING_QTY_MAX, SEQUENCE_MAX, blankToNull } from '../product-limits';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateProductPackagingDto {
  @IsString()
  @Transform(trimmed)
  @IsNotEmpty({ message: 'Packaging name is required' })
  @MaxLength(100)
  name: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4, allowInfinity: false, allowNaN: false }, { message: 'Quantity must be a valid number' })
  @Min(0.0001, { message: 'Quantity must be greater than zero' })
  @Max(PACKAGING_QTY_MAX)
  quantity: number;

  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(100)
  barcode?: string | null;

  @IsOptional()
  @IsBoolean()
  isDefaultSales?: boolean;

  @IsOptional()
  @IsBoolean()
  isDefaultPurchase?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(SEQUENCE_MAX)
  sequence?: number;
}

export class UpdateProductPackagingDto {
  @IsOptional()
  @IsString()
  @Transform(trimmed)
  @IsNotEmpty({ message: 'Packaging name cannot be empty' })
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4, allowInfinity: false, allowNaN: false }, { message: 'Quantity must be a valid number' })
  @Min(0.0001, { message: 'Quantity must be greater than zero' })
  @Max(PACKAGING_QTY_MAX)
  quantity?: number;

  @IsOptional()
  @Transform(blankToNull)
  @IsString()
  @MaxLength(100)
  barcode?: string | null;

  @IsOptional()
  @IsBoolean()
  isDefaultSales?: boolean;

  @IsOptional()
  @IsBoolean()
  isDefaultPurchase?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(SEQUENCE_MAX)
  sequence?: number;
}

