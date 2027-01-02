import { IsString, IsNotEmpty, IsOptional, IsBoolean, IsIn, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import { CATEGORY_CODE_MAX, CATEGORY_NAME_MAX } from '../product-limits';
import { Transform } from 'class-transformer';
import { CostingMethod, ValuationMode } from '@nusa-erp/core-manifest';

export class CreateProductCategoryDto {
  @IsString()
  @IsNotEmpty({ message: 'Category name is required' })
  @MaxLength(CATEGORY_NAME_MAX)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(CATEGORY_CODE_MAX)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : undefined))
  code?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all', { message: 'Parent category ID must be a valid UUID' })
  parentId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all', { message: 'Avatax category ID must be a valid UUID' })
  avataxCategoryId?: string | null;

  @IsOptional()
  @IsIn(['AVCO', 'FIFO', 'STANDARD'])
  costingMethod?: CostingMethod;

  @IsOptional()
  @IsIn(['AUTOMATED', 'MANUAL'])
  valuationMode?: ValuationMode;

  @IsOptional()
  @IsIn(['FEFO', 'FIFO', 'LIFO'])
  removalStrategy?: 'FEFO' | 'FIFO' | 'LIFO' | null;
}

export class CreateAvataxCategoryDto {
  @IsString()
  @IsNotEmpty({ message: 'Avatax code is required' })
  @MaxLength(40)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  code: string;

  @IsString()
  @IsNotEmpty({ message: 'Avatax description is required' })
  @MaxLength(255)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  description: string;
}

export class UpdateProductCategoryDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'Category name cannot be empty' })
  @MaxLength(CATEGORY_NAME_MAX)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(CATEGORY_CODE_MAX)
  @Transform(({ value }) => (typeof value === 'string' ? (value.trim() === '' ? null : value.trim()) : value))
  code?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all', { message: 'Parent category ID must be a valid UUID' })
  parentId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all', { message: 'Avatax category ID must be a valid UUID' })
  avataxCategoryId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsIn(['AVCO', 'FIFO', 'STANDARD'])
  costingMethod?: CostingMethod;

  @IsOptional()
  @IsIn(['AUTOMATED', 'MANUAL'])
  valuationMode?: ValuationMode;

  @IsOptional()
  @IsIn(['FEFO', 'FIFO', 'LIFO'])
  removalStrategy?: 'FEFO' | 'FIFO' | 'LIFO' | null;
}
