import { IsString, IsNotEmpty, IsEnum, IsOptional, IsBoolean, IsDateString, Matches, MaxLength } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { PROMO_CODE_MAX } from '../../../common/loyalty-promo-code';
import { IsMoney, IsWholeNumber } from '../../../common/numeric';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export enum LoyaltyProgramTypeDto {
  PROMOTION = 'PROMOTION',
  COUPON = 'COUPON',
  LOYALTY_CARD = 'LOYALTY_CARD',
  EWALLET = 'EWALLET',
}

export enum LoyaltyRewardTypeDto {
  PERCENT = 'PERCENT',
  FIXED = 'FIXED',
  POINTS = 'POINTS',
}

export class CreateLoyaltyProgramDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Program name is required' })
  @MaxLength(200, { message: 'Program name must be at most 200 characters' })
  name!: string;

  @IsEnum(LoyaltyProgramTypeDto, { message: 'Invalid program type' })
  programType!: LoyaltyProgramTypeDto;

  @IsEnum(LoyaltyRewardTypeDto, { message: 'Invalid reward type' })
  rewardType!: LoyaltyRewardTypeDto;

  @IsMoney('Reward value', { decimals: 2 })
  rewardValue!: number;

  @IsMoney('Minimum purchase', { decimals: 2 })
  minPurchase!: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(PROMO_CODE_MAX, { message: 'Promo code must be at most 50 characters' })
  @Matches(/^[A-Za-z0-9_-]*$/, { message: 'The code may only contain letters, digits, - and _ (no spaces or "/")' })
  promoCode?: string;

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
}

export class QueryLoyaltyProgramDto {
  @IsString()
  @IsOptional()
  @MaxLength(100, { message: 'Search text is too long' })
  search?: string;

  @IsEnum(LoyaltyProgramTypeDto)
  @IsOptional()
  programType?: LoyaltyProgramTypeDto;

  @IsBoolean()
  @IsOptional()
  @Type(() => Boolean)
  isActive?: boolean;
}

