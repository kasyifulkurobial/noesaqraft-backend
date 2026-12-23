import { ArrayMaxSize, IsArray, IsBoolean, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { IsMoney, IsWholeNumber } from '../../../common/numeric';

const PRODUCT_EXTRAS_SEQUENCE_MAX = 2_000_000_000;
const trimText = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateProductTagDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Tag name is required' })
  @IsString()
  @MaxLength(120, { message: 'Tag name must be at most 120 characters' })
  name!: string;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: PRODUCT_EXTRAS_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  color?: string;

  @IsOptional()
  @IsBoolean()
  visibleToCustomers?: boolean;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(500)
  productTemplateIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(500)
  productIds?: string[];
}

export class UpdateProductTagDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Tag name is required' })
  @IsString()
  @MaxLength(120, { message: 'Tag name must be at most 120 characters' })
  name?: string;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: PRODUCT_EXTRAS_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  color?: string;

  @IsOptional()
  @IsBoolean()
  visibleToCustomers?: boolean;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(500)
  productTemplateIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(500)
  productIds?: string[];
}

export class CreateProductComboItemDto {
  @IsOptional()
  @IsWholeNumber('Sequence', { max: PRODUCT_EXTRAS_SEQUENCE_MAX })
  sequence?: number;

  @IsUUID('4', { message: 'Product ID must be a valid UUID' })
  productId!: string;

  @IsOptional()
  @IsMoney('Extra price')
  extraPrice?: number;
}

export class CreateProductComboDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Combo choice name is required' })
  @IsString()
  @MaxLength(150, { message: 'Combo choice name must be at most 150 characters' })
  name!: string;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: PRODUCT_EXTRAS_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateProductComboItemDto)
  @ArrayMaxSize(100)
  items!: CreateProductComboItemDto[];
}

export class UpdateProductComboDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Combo choice name is required' })
  @IsString()
  @MaxLength(150, { message: 'Combo choice name must be at most 150 characters' })
  name?: string;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: PRODUCT_EXTRAS_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateProductComboItemDto)
  @ArrayMaxSize(100)
  items?: CreateProductComboItemDto[];
}
