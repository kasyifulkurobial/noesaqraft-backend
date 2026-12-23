import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { PROMO_CODE_MAX } from '../../../common/loyalty-promo-code';
import { IsMoney, IsWholeNumber } from '../../../common/numeric';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export enum LoyaltyProgramTypeDto {
  PROMOTION = 'PROMOTION',
  COUPON = 'COUPON',
  LOYALTY_CARD = 'LOYALTY_CARD',
  EWALLET = 'EWALLET',
  GIFT_CARD = 'GIFT_CARD',
}

export enum LoyaltyRewardTypeDto {
  PERCENT = 'PERCENT',
  FIXED = 'FIXED',
  POINTS = 'POINTS',
}

export class CreateLoyaltyRuleDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(PROMO_CODE_MAX, { message: 'Promo code must be at most 50 characters' })
  @Matches(/^[A-Za-z0-9_-]*$/, { message: 'The code may only contain letters, digits, - and _ (no spaces or "/")' })
  code?: string | null;

  @IsOptional()
  @IsWholeNumber('Minimum quantity', { min: 0, max: 1_000_000 })
  minimumQty?: number;

  @IsOptional()
  @IsMoney('Minimum purchase', { decimals: 2 })
  minimumAmount?: number;

  @IsOptional()
  @IsIn(['tax_included', 'tax_excluded'])
  minimumAmountTaxMode?: 'tax_included' | 'tax_excluded';

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(200)
  productIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(200)
  categoryIds?: string[];

  @IsOptional()
  @IsUUID('4')
  productTagId?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence', { min: 0, max: 1_000_000 })
  sequence?: number;
}

export class CreateLoyaltyRewardDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsOptional()
  @IsIn(['discount', 'product', 'free_shipping', 'points'])
  rewardType?: 'discount' | 'product' | 'free_shipping' | 'points';

  @IsOptional()
  @IsMoney('Discount', { decimals: 2 })
  discount?: number;

  @IsOptional()
  @IsIn(['percent', 'per_order'])
  discountMode?: 'percent' | 'per_order';

  @IsOptional()
  @IsIn(['order', 'cheapest', 'specific'])
  discountApplicability?: 'order' | 'cheapest' | 'specific';

  @IsOptional()
  @IsMoney('Max discount', { decimals: 2 })
  discountMaxAmount?: number;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(200)
  discountProductIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(200)
  discountProductCategoryIds?: string[];

  @IsOptional()
  @IsUUID('4')
  discountProductTagId?: string | null;

  @IsOptional()
  @IsUUID('4')
  rewardProductId?: string | null;

  @IsOptional()
  @IsWholeNumber('Reward product quantity', { min: 1, max: 1_000_000 })
  rewardProductQty?: number;

  @IsOptional()
  @IsUUID('4')
  rewardProductTagId?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(255)
  description?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence', { min: 0, max: 1_000_000 })
  sequence?: number;
}

export class CreateLoyaltyProgramDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Program name is required' })
  @MaxLength(200, { message: 'Program name must be at most 200 characters' })
  name!: string;

  @IsEnum(LoyaltyProgramTypeDto, { message: 'Invalid program type' })
  programType!: LoyaltyProgramTypeDto;

  @IsOptional()
  @IsEnum(LoyaltyRewardTypeDto, { message: 'Invalid reward type' })
  rewardType?: LoyaltyRewardTypeDto;

  @IsOptional()
  @IsMoney('Reward value', { decimals: 2 })
  rewardValue?: number;

  @IsOptional()
  @IsMoney('Minimum purchase', { decimals: 2 })
  minPurchase?: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(PROMO_CODE_MAX, { message: 'Promo code must be at most 50 characters' })
  @Matches(/^[A-Za-z0-9_-]*$/, { message: 'The code may only contain letters, digits, - and _ (no spaces or "/")' })
  promoCode?: string | null;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid start date' })
  startDate?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid end date' })
  endDate?: string | null;

  /** How often the program may be used in total / per customer (null = unlimited) */
  @IsOptional()
  @IsWholeNumber('Usage limit', { min: 1, max: 1_000_000 })
  usageLimit?: number | null;

  @IsOptional()
  @IsWholeNumber('Per-customer limit', { min: 1, max: 1_000_000 })
  perCustomerLimit?: number | null;

  @IsOptional()
  @IsBoolean()
  limitUsage?: boolean;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(10)
  currencyCode?: string;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  pricelistIds?: string[];

  @IsOptional()
  @IsBoolean()
  availableOnSales?: boolean;

  @IsOptional()
  @IsBoolean()
  availableOnPos?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateLoyaltyRuleDto)
  @ArrayMaxSize(50)
  rules?: CreateLoyaltyRuleDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateLoyaltyRewardDto)
  @ArrayMaxSize(50)
  rewards?: CreateLoyaltyRewardDto[];
}

export class QueryLoyaltyProgramDto {
  @IsString()
  @IsOptional()
  @MaxLength(100, { message: 'Search text is too long' })
  search?: string;

  @IsEnum(LoyaltyProgramTypeDto)
  @IsOptional()
  programType?: LoyaltyProgramTypeDto;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' || value === true ? true : value === 'false' || value === false ? false : value,
  )
  @IsBoolean({ message: 'isActive must be true or false' })
  isActive?: boolean;
}
