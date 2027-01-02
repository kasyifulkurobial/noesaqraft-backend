import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  ValidateIf,
  IsString,
  IsNotEmpty,
  IsOptional,
  IsEnum,
  IsUUID,
  IsBoolean,
  IsNumber,
  IsInt,
  Min,
  Max,
  MaxLength,
  IsISO8601,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { BARCODE_MAX, DAYS_MAX, DESCRIPTION_MAX, MEASURE_MAX, MONEY_MAX, PRODUCT_NAME_MAX, SKU_MAX } from '../product-limits';
import { ProductType, PurchaseBillingPolicy, SalesInvoicePolicy, TrackingMethod } from '@prisma/client';

const optionalNullableInt = ({ value }: { value: unknown }) => {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  return Number(value);
};

export class UpdateProductDto {
  /** `updatedAt` of the product the form loaded: the save is refused when it changed meanwhile */
  @IsOptional()
  @IsISO8601()
  updatedAt?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'Product name cannot be empty' })
  @MaxLength(PRODUCT_NAME_MAX)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(SKU_MAX)
  @Transform(({ value }) => (typeof value === 'string' ? (value.trim() === '' ? null : value.trim()) : value))
  internalReference?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(BARCODE_MAX)
  @Transform(({ value }) => (typeof value === 'string' ? (value.trim() === '' ? null : value.trim()) : value))
  barcode?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
  description?: string | null;

  @IsOptional()
  @IsEnum(ProductType, { message: 'Product type must be GOODS, SERVICE, or COMBO' })
  productType?: ProductType;

  @IsOptional()
  @IsEnum(PurchaseBillingPolicy, { message: 'Purchase billing policy must be ORDERED or RECEIVED' })
  purchasePolicy?: PurchaseBillingPolicy;

  @IsOptional()
  @IsEnum(SalesInvoicePolicy, { message: 'Sales invoicing policy must be ORDERED or DELIVERED' })
  salesInvoicePolicy?: SalesInvoicePolicy;

  @IsOptional()
  @IsIn(['NOTHING', 'TASK', 'TASK_IN_PROJECT', 'PROJECT'], { message: 'Invalid Create on Order tracking mode' })
  serviceTracking?: 'NOTHING' | 'TASK' | 'TASK_IN_PROJECT' | 'PROJECT';

  @IsOptional()
  @IsBoolean()
  landedCostOk?: boolean;

  @IsOptional()
  @IsIn(['EQUAL', 'BY_QUANTITY', 'BY_CURRENT_COST', 'BY_WEIGHT', 'BY_VOLUME'], { message: 'Invalid landed cost split method' })
  landedCostSplitMethod?: 'EQUAL' | 'BY_QUANTITY' | 'BY_CURRENT_COST' | 'BY_WEIGHT' | 'BY_VOLUME';

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 }, { message: 'Weight must be a number' })
  @Min(0)
  @Max(MEASURE_MAX)
  weight?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 }, { message: 'Volume must be a number' })
  @Min(0)
  @Max(MEASURE_MAX)
  volume?: number;

  @IsOptional()
  @IsEnum(TrackingMethod, { message: 'Tracking method must be NONE, LOT, or SERIAL' })
  trackingMethod?: TrackingMethod;

  @IsOptional()
  @IsBoolean()
  useExpirationDate?: boolean;

  @IsOptional()
  @Transform(optionalNullableInt)
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt({ message: 'Expiration time must be a whole number of days' })
  @Min(0)
  @Max(DAYS_MAX)
  expirationTimeDays?: number | null;

  @IsOptional()
  @Transform(optionalNullableInt)
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt({ message: 'Use time must be a whole number of days' })
  @Min(0)
  @Max(DAYS_MAX)
  useTimeDays?: number | null;

  @IsOptional()
  @Transform(optionalNullableInt)
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt({ message: 'Removal time must be a whole number of days' })
  @Min(0)
  @Max(DAYS_MAX)
  removalTimeDays?: number | null;

  @IsOptional()
  @Transform(optionalNullableInt)
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsInt({ message: 'Alert time must be a whole number of days' })
  @Min(0)
  @Max(DAYS_MAX)
  alertTimeDays?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all', { message: 'Responsible must be a valid user' })
  responsibleId?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Customer lead time must be a whole number of days' })
  @Min(0)
  @Max(DAYS_MAX)
  customerLeadDays?: number;

  /** Odoo Dropship route: the vendor ships a sale of this product straight to the customer */
  @IsOptional()
  @IsBoolean()
  isDropship?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
  receiptNote?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
  deliveryNote?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
  transferNote?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all', { message: 'Category ID must be a valid UUID' })
  categoryId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Base unit ID must be a valid UUID' })
  baseUomId?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all', { message: 'Purchase unit ID must be a valid UUID' })
  purchaseUomId?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Sales price must be a number' })
  @Min(0, { message: 'Sales price cannot be negative' })
  @Max(MONEY_MAX)
  salePrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Cost must be a number' })
  @Min(0, { message: 'Cost cannot be negative' })
  @Max(MONEY_MAX)
  purchasePrice?: number;

  @IsOptional()
  @IsString()
  @MaxLength(3, { message: 'Currency code must be a 3-letter ISO 4217 code' })
  currencyCode?: string;

  @IsOptional()
  @IsBoolean()
  canBeSold?: boolean;

  @IsOptional()
  @IsBoolean()
  canBePurchased?: boolean;

  /** Default PPN codes for new document lines; null clears */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all', { message: 'Invalid sales tax code' })
  saleTaxCodeId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all', { message: 'Invalid purchase tax code' })
  purchaseTaxCodeId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all', { message: 'Invalid Avatax category ID' })
  avataxCategoryId?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all', { message: 'Invalid invoice mail template ID' })
  invoiceMailTemplateId?: string | null;

  @IsOptional()
  @IsBoolean()
  isFavorite?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
  quotationDescription?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
  saleWarning?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
  descriptionPurchase?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(DESCRIPTION_MAX)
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
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  tagIds?: string[];
}
