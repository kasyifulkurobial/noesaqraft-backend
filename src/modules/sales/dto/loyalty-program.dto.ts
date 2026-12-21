import { IsString, IsNotEmpty, IsEnum, IsNumber, IsOptional, IsBoolean, IsDateString, IsInt, Matches, Min, Max, MaxLength } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { PROMO_CODE_MAX } from '../../../common/loyalty-promo-code';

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

  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }, { message: 'Reward value must be a number with at most 2 decimals' })
  @Min(0, { message: 'Reward value cannot be negative' })
  @Max(9_999_999_999_999.99, { message: 'Reward value is too large' })
  @Type(() => Number)
  rewardValue!: number;

  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }, { message: 'Minimum purchase must be a number with at most 2 decimals' })
  @Min(0, { message: 'Minimum purchase cannot be negative' })
  @Max(9_999_999_999_999.99, { message: 'Minimum purchase is too large' })
  @Type(() => Number)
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
  @IsInt({ message: 'The usage limit must be a whole number' })
  @Min(1, { message: 'The usage limit must be at least 1' })
  @Max(1_000_000, { message: 'The usage limit is too large' })
  usageLimit?: number | null;

  @IsOptional()
  @IsInt({ message: 'The per-customer limit must be a whole number' })
  @Min(1, { message: 'The per-customer limit must be at least 1' })
  @Max(1_000_000, { message: 'The per-customer limit is too large' })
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

