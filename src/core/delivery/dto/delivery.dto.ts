import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { COURIERS, COURIER_PROVIDERS, type CourierCollection, type DeliveryType, type ShippingInvoicePolicy } from '@nusa-erp/core-manifest';
import { IsMoney, IsWholeNumber } from '../../../common/numeric';

const DELIVERY_SEQUENCE_MAX = 2_000_000_000;
const DELIVERY_TEXT_MAX = 10_000;
const DELIVERY_TYPES: DeliveryType[] = ['FIXED', 'BASE_ON_RULE', ...COURIER_PROVIDERS];
const trimText = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateDeliveryPriceRuleDto {
  @IsOptional()
  @IsWholeNumber('Sequence', { max: DELIVERY_SEQUENCE_MAX })
  sequence?: number;

  @IsIn(['WEIGHT', 'VOLUME', 'WV', 'PRICE', 'QUANTITY'])
  variable!: 'WEIGHT' | 'VOLUME' | 'WV' | 'PRICE' | 'QUANTITY';

  @IsIn(['EQ', 'LTE', 'LT', 'GTE', 'GT'])
  operator!: 'EQ' | 'LTE' | 'LT' | 'GTE' | 'GT';

  @Type(() => Number)
  @IsNumber({}, { message: 'Max value must be a number' })
  @Min(0)
  maxValue!: number;

  @IsMoney('Base price')
  listBasePrice!: number;

  @IsMoney('Variable price')
  listPrice!: number;

  @IsIn(['WEIGHT', 'VOLUME', 'WV', 'PRICE', 'QUANTITY'])
  variableFactor!: 'WEIGHT' | 'VOLUME' | 'WV' | 'PRICE' | 'QUANTITY';
}

export class CreateDeliveryCarrierDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Delivery method name is required' })
  @IsString()
  @MaxLength(150, { message: 'Delivery method name must be at most 150 characters' })
  name!: string;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: DELIVERY_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsIn(DELIVERY_TYPES)
  deliveryType!: DeliveryType;

  @IsOptional()
  @IsBoolean()
  allowCashOnDelivery?: boolean;

  @IsUUID('4', { message: 'Delivery product ID must be a valid UUID' })
  productId!: string;

  @IsOptional()
  @IsMoney('Fixed price')
  fixedPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Margin must be a number' })
  @Min(-100)
  @Max(1000)
  margin?: number;

  @IsOptional()
  @IsMoney('Additional margin')
  fixedMargin?: number;

  @IsOptional()
  @IsBoolean()
  freeOver?: boolean;

  @IsOptional()
  @IsMoney('Free over amount')
  amount?: number;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(500, { message: 'Tracking URL must be at most 500 characters' })
  @Matches(/^https?:\/\/\S+$/i, { message: 'Tracking URL must start with http:// or https://' })
  trackingUrl?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(250)
  countryCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(500)
  stateCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(500)
  zipPrefixes?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  mustHaveTagIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  excludedTagIds?: string[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Max weight must be a number' })
  @Min(0)
  maxWeight?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Max volume must be a number' })
  @Min(0)
  maxVolume?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(DELIVERY_TEXT_MAX, { message: 'Description is too long' })
  carrierDescription?: string | null;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(1000, { message: 'The API key is too long' })
  apiKey?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsIn(COURIERS.map((c) => c.code), { each: true, message: 'Unknown courier' })
  courierCodes?: string[];

  @IsOptional()
  @IsIn(['pickup', 'drop_off'])
  collectionMethod?: CourierCollection;

  @IsOptional()
  @IsWholeNumber('Insurance', { max: 100 })
  insurancePercent?: number;

  @IsOptional()
  @IsBoolean()
  bookOnValidate?: boolean;

  @IsOptional()
  @IsIn(['ESTIMATED', 'REAL'])
  invoicePolicy?: ShippingInvoicePolicy;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateDeliveryPriceRuleDto)
  @ArrayMaxSize(200)
  priceRules?: CreateDeliveryPriceRuleDto[];
}

export class UpdateDeliveryCarrierDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Delivery method name is required' })
  @IsString()
  @MaxLength(150, { message: 'Delivery method name must be at most 150 characters' })
  name?: string;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: DELIVERY_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsIn(DELIVERY_TYPES)
  deliveryType?: DeliveryType;

  @IsOptional()
  @IsBoolean()
  allowCashOnDelivery?: boolean;

  @IsOptional()
  @IsUUID('4', { message: 'Delivery product ID must be a valid UUID' })
  productId?: string;

  @IsOptional()
  @IsMoney('Fixed price')
  fixedPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Margin must be a number' })
  @Min(-100)
  @Max(1000)
  margin?: number;

  @IsOptional()
  @IsMoney('Additional margin')
  fixedMargin?: number;

  @IsOptional()
  @IsBoolean()
  freeOver?: boolean;

  @IsOptional()
  @IsMoney('Free over amount')
  amount?: number;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(500, { message: 'Tracking URL must be at most 500 characters' })
  @Matches(/^https?:\/\/\S+$/i, { message: 'Tracking URL must start with http:// or https://' })
  trackingUrl?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(250)
  countryCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(500)
  stateCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(500)
  zipPrefixes?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  mustHaveTagIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  excludedTagIds?: string[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Max weight must be a number' })
  @Min(0)
  maxWeight?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Max volume must be a number' })
  @Min(0)
  maxVolume?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(DELIVERY_TEXT_MAX, { message: 'Description is too long' })
  carrierDescription?: string | null;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(1000, { message: 'The API key is too long' })
  apiKey?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsIn(COURIERS.map((c) => c.code), { each: true, message: 'Unknown courier' })
  courierCodes?: string[];

  @IsOptional()
  @IsIn(['pickup', 'drop_off'])
  collectionMethod?: CourierCollection;

  @IsOptional()
  @IsWholeNumber('Insurance', { max: 100 })
  insurancePercent?: number;

  @IsOptional()
  @IsBoolean()
  bookOnValidate?: boolean;

  @IsOptional()
  @IsIn(['ESTIMATED', 'REAL'])
  invoicePolicy?: ShippingInvoicePolicy;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateDeliveryPriceRuleDto)
  @ArrayMaxSize(200)
  priceRules?: CreateDeliveryPriceRuleDto[];
}
