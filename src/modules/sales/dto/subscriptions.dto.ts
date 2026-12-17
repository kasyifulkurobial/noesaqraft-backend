import { IsString, IsNotEmpty, IsEnum, IsInt, IsNumber, IsOptional, IsBoolean, Max, Min, IsUUID, MaxLength, IsDateString } from 'class-validator';
import { Type } from 'class-transformer';

export enum BillingPeriodUnitDto {
  WEEK = 'WEEK',
  MONTH = 'MONTH',
  YEAR = 'YEAR',
}

export enum SubscriptionStateDto {
  DRAFT = 'DRAFT',
  IN_PROGRESS = 'IN_PROGRESS',
  PAUSED = 'PAUSED',
  CLOSED = 'CLOSED',
  RENEWED = 'RENEWED',
}

export class CreateSubscriptionPlanDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120, { message: 'Name is too long' })
  name!: string;

  @IsNumber()
  @Min(1)
  @Type(() => Number)
  @IsOptional()
  billingPeriodValue?: number;

  @IsEnum(BillingPeriodUnitDto)
  @IsOptional()
  billingPeriodUnit?: BillingPeriodUnitDto;

  @IsNumber()
  @Min(0)
  @Type(() => Number)
  @IsOptional()
  autoCloseLimit?: number;

  @IsNumber()
  @Type(() => Number)
  @IsOptional()
  sequence?: number;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class UpdateSubscriptionPlanDto {
  @IsString()
  @IsOptional()
  @MaxLength(120, { message: 'Name is too long' })
  name?: string;

  @IsNumber()
  @Min(1)
  @Type(() => Number)
  @IsOptional()
  billingPeriodValue?: number;

  @IsEnum(BillingPeriodUnitDto)
  @IsOptional()
  billingPeriodUnit?: BillingPeriodUnitDto;

  @IsNumber()
  @Min(0)
  @Type(() => Number)
  @IsOptional()
  autoCloseLimit?: number;

  @IsNumber()
  @Type(() => Number)
  @IsOptional()
  sequence?: number;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class CreateSubscriptionCloseReasonDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150, { message: 'Name is too long' })
  name!: string;

  @IsNumber()
  @Type(() => Number)
  @IsOptional()
  sequence?: number;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class UpdateSubscriptionCloseReasonDto {
  @IsString()
  @IsOptional()
  @MaxLength(150, { message: 'Name is too long' })
  name?: string;

  @IsNumber()
  @Type(() => Number)
  @IsOptional()
  sequence?: number;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class QuerySubscriptionsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'Search text is too long' })
  search?: string;

  @IsOptional()
  @IsEnum(SubscriptionStateDto)
  status?: SubscriptionStateDto;

  @IsOptional()
  @IsEnum(SubscriptionStateDto)
  subscriptionState?: SubscriptionStateDto;

  @IsOptional()
  @IsString()
  planId?: string;

  @IsOptional()
  @IsString()
  customerId?: string;
}

export class CloseSubscriptionDto {
  @IsUUID()
  @IsNotEmpty()
  closeReasonId!: string;

  @IsString()
  @IsOptional()
  @MaxLength(10000, { message: 'Text is too long' })
  closeReasonDetail?: string;
}

export class UpdateSubscriptionSettingsDto {
  @IsUUID()
  @IsOptional()
  planId?: string;

  @IsDateString({}, { message: 'Invalid next invoice date' })
  @IsOptional()
  nextInvoiceDate?: string;

  @IsDateString({}, { message: 'Invalid end date' })
  @IsOptional()
  subscriptionEndDate?: string;
}
