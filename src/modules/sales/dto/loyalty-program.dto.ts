import { IsString, IsNotEmpty, IsEnum, IsNumber, IsOptional, IsBoolean, Min, Max, MaxLength } from 'class-validator';
import { Type } from 'class-transformer';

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
  @IsString()
  @IsNotEmpty()
  @MaxLength(200, { message: 'Name is too long' })
  name!: string;

  @IsEnum(LoyaltyProgramTypeDto)
  programType!: LoyaltyProgramTypeDto;

  @IsEnum(LoyaltyRewardTypeDto)
  rewardType!: LoyaltyRewardTypeDto;

  @IsNumber()
  @Min(0)
  @Max(9_999_999_999_999.99, { message: 'Reward value is too large' })
  @Type(() => Number)
  rewardValue!: number;

  @IsNumber()
  @Min(0)
  @Max(9_999_999_999_999.99, { message: 'Minimum purchase is too large' })
  @Type(() => Number)
  minPurchase!: number;

  @IsString()
  @IsOptional()
  @MaxLength(50, { message: 'Promo code is too long' })
  promoCode?: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @IsString()
  @IsOptional()
  startDate?: string;

  @IsString()
  @IsOptional()
  endDate?: string;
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

