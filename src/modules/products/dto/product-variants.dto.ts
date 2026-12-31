import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { MONEY_MAX, SEQUENCE_MAX } from '../product-limits';

const MONEY = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
const DISPLAY_TYPES = ['RADIO', 'PILLS', 'SELECT', 'COLOR', 'MULTI', 'IMAGE'] as const;
const CREATE_VARIANTS = ['ALWAYS', 'DYNAMIC', 'NO_VARIANT'] as const;

export class AttributeValueDto {
  @IsOptional()
  @IsUUID('all')
  id?: string;

  @IsString()
  @MinLength(1, { message: 'Attribute value name is required' })
  @MaxLength(60)
  name: string;

  @IsString()
  @Matches(/^[A-Za-z0-9]{1,10}$/, { message: 'Value code must be 1–10 letters or digits (used in the SKU)' })
  code: string;

  @IsOptional()
  @IsBoolean()
  isCustom?: boolean;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(20)
  htmlColor?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(SEQUENCE_MAX)
  sequence?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(MONEY)
  @Min(-MONEY_MAX)
  @Max(MONEY_MAX)
  priceExtra?: number;
}

export class UpdateAttributeDto {
  @IsOptional()
  @IsString()
  @MinLength(2, { message: 'Attribute name must be at least 2 characters' })
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsIn(DISPLAY_TYPES)
  displayType?: (typeof DISPLAY_TYPES)[number];

  @IsOptional()
  @IsIn(CREATE_VARIANTS)
  createVariant?: (typeof CREATE_VARIANTS)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(SEQUENCE_MAX)
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AttributeValueDto)
  values?: AttributeValueDto[];
}

export class UpdateAttributeValueDto {
  @IsOptional()
  @IsString()
  @MinLength(1, { message: 'Attribute value name is required' })
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9]{1,10}$/, { message: 'Value code must be 1–10 letters or digits (used in the SKU)' })
  code?: string;

  @IsOptional()
  @IsBoolean()
  isCustom?: boolean;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(20)
  htmlColor?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(SEQUENCE_MAX)
  sequence?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(MONEY)
  @Min(-MONEY_MAX)
  @Max(MONEY_MAX)
  priceExtra?: number;
}

export class AttributeDto {
  @IsString()
  @MinLength(2, { message: 'Attribute name must be at least 2 characters' })
  @MaxLength(60)
  name: string;

  @IsOptional()
  @IsIn(DISPLAY_TYPES)
  displayType?: (typeof DISPLAY_TYPES)[number];

  @IsOptional()
  @IsIn(CREATE_VARIANTS)
  createVariant?: (typeof CREATE_VARIANTS)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(SEQUENCE_MAX)
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsArray()
  @ArrayMinSize(1, { message: 'Add at least one attribute value' })
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AttributeValueDto)
  values: AttributeValueDto[];
}

export class CreateTemplateDto {
  @IsString()
  @MinLength(2, { message: 'Template name must be at least 2 characters' })
  @MaxLength(200)
  name: string;

  @IsString()
  @Matches(/^[A-Za-z0-9]{2,20}$/, { message: 'SKU prefix must be 2–20 letters or digits' })
  skuPrefix: string;

  @IsIn(['GOODS', 'SERVICE', 'COMBO'])
  productType: 'GOODS' | 'SERVICE' | 'COMBO';

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all')
  categoryId?: string | null;

  @IsUUID('all', { message: 'Select a base unit of measure' })
  baseUomId: string;

  @Type(() => Number)
  @IsNumber(MONEY)
  @Max(MONEY_MAX)
  @Min(0)
  salePrice: number;

  @Type(() => Number)
  @IsNumber(MONEY)
  @Max(MONEY_MAX)
  @Min(0)
  purchasePrice: number;

  @IsOptional()
  @IsIn(['ORDERED', 'RECEIVED'])
  purchasePolicy?: 'ORDERED' | 'RECEIVED';

  @IsOptional()
  @IsIn(['ORDERED', 'DELIVERED'])
  salesInvoicePolicy?: 'ORDERED' | 'DELIVERED';

  @IsOptional()
  @IsIn(['NOTHING', 'TASK', 'TASK_IN_PROJECT', 'PROJECT'])
  serviceTracking?: 'NOTHING' | 'TASK' | 'TASK_IN_PROJECT' | 'PROJECT';

  @IsOptional()
  @IsIn(['NONE', 'LOT', 'SERIAL'])
  trackingMethod?: 'NONE' | 'LOT' | 'SERIAL';

  @IsArray()
  @ArrayMinSize(1, { message: 'Select at least one variant attribute' })
  @ArrayMaxSize(3, { message: 'A template can have at most three variant attributes' })
  @IsUUID('all', { each: true })
  attributeIds: string[];
}

export class UpdateTemplateDto {
  @IsOptional()
  @IsString()
  @MinLength(2, { message: 'Template name must be at least 2 characters' })
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9]{2,20}$/, { message: 'SKU prefix must be 2–20 letters or digits' })
  skuPrefix?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all')
  categoryId?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(MONEY)
  @Max(MONEY_MAX)
  @Min(0)
  salePrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(MONEY)
  @Max(MONEY_MAX)
  @Min(0)
  purchasePrice?: number;

  @IsOptional()
  @IsIn(['ORDERED', 'RECEIVED'])
  purchasePolicy?: 'ORDERED' | 'RECEIVED';

  @IsOptional()
  @IsIn(['ORDERED', 'DELIVERED'])
  salesInvoicePolicy?: 'ORDERED' | 'DELIVERED';

  @IsOptional()
  @IsIn(['NOTHING', 'TASK', 'TASK_IN_PROJECT', 'PROJECT'])
  serviceTracking?: 'NOTHING' | 'TASK' | 'TASK_IN_PROJECT' | 'PROJECT';

  @IsOptional()
  @IsIn(['NONE', 'LOT', 'SERIAL'])
  trackingMethod?: 'NONE' | 'LOT' | 'SERIAL';

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsString()
  quotationDescription?: string | null;

  @IsOptional()
  @IsString()
  saleWarning?: string | null;

  @IsOptional()
  @IsString()
  descriptionPurchase?: string | null;

  @IsOptional()
  @IsString()
  purchaseWarning?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  optionalProductIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  comboIds?: string[];

  @IsOptional()
  @IsIn(['CONFIGURATOR', 'GRID'])
  variantSelection?: 'CONFIGURATOR' | 'GRID';

  @IsOptional()
  @IsBoolean()
  isFavorite?: boolean;

  @IsOptional()
  @IsBoolean()
  canBeSold?: boolean;

  @IsOptional()
  @IsBoolean()
  canBePurchased?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  weight?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  volume?: number;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all')
  saleTaxCodeId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all')
  purchaseTaxCodeId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all')
  avataxCategoryId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all')
  invoiceMailTemplateId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  tagIds?: string[];
}

export class VariantSelectionDto {
  @IsUUID('all')
  attributeId: string;

  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  valueIds: string[];
}

export class GenerateVariantsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => VariantSelectionDto)
  selections: VariantSelectionDto[];
}
