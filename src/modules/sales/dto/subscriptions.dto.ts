import { IsString, IsNotEmpty, IsEnum, IsInt, IsOptional, IsBoolean, Max, Min, IsUUID, MaxLength, IsDateString } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ToNumber } from '../../../common/to-number';

export const PLAN_NAME_MAX = 120;
export const CLOSE_REASON_NAME_MAX = 150;
export const BILLING_PERIOD_VALUE_MAX = 120;
const INT_MAX = 2_000_000_000;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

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

class SubscriptionPlanFields {
  @IsOptional()
  @ToNumber()
  @IsInt({ message: 'Billing period must be a whole number' })
  @Min(1, { message: 'Billing period must be at least 1' })
  @Max(BILLING_PERIOD_VALUE_MAX, { message: `Billing period can be at most ${BILLING_PERIOD_VALUE_MAX}` })
  billingPeriodValue?: number;

  @IsOptional()
  @IsEnum(BillingPeriodUnitDto, { message: 'Billing period unit must be WEEK, MONTH or YEAR' })
  billingPeriodUnit?: BillingPeriodUnitDto;

  @IsOptional()
  @ToNumber()
  @IsInt({ message: 'Auto-close limit must be a whole number' })
  @Min(0, { message: 'Auto-close limit cannot be negative' })
  @Max(INT_MAX, { message: 'Auto-close limit is too large' })
  autoCloseLimit?: number;

  @IsOptional()
  @ToNumber()
  @IsInt({ message: 'Sequence must be a whole number' })
  @Min(0, { message: 'Sequence cannot be negative' })
  @Max(INT_MAX, { message: 'Sequence is too large' })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateSubscriptionPlanDto extends SubscriptionPlanFields {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Plan name is required' })
  @MaxLength(PLAN_NAME_MAX, { message: `Plan name must be at most ${PLAN_NAME_MAX} characters` })
  name!: string;
}

export class UpdateSubscriptionPlanDto extends SubscriptionPlanFields {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Plan name is required' })
  @MaxLength(PLAN_NAME_MAX, { message: `Plan name must be at most ${PLAN_NAME_MAX} characters` })
  name?: string;
}

class SubscriptionCloseReasonFields {
  @IsOptional()
  @ToNumber()
  @IsInt({ message: 'Sequence must be a whole number' })
  @Min(0, { message: 'Sequence cannot be negative' })
  @Max(INT_MAX, { message: 'Sequence is too large' })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateSubscriptionCloseReasonDto extends SubscriptionCloseReasonFields {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Close reason name is required' })
  @MaxLength(CLOSE_REASON_NAME_MAX, { message: `Close reason name must be at most ${CLOSE_REASON_NAME_MAX} characters` })
  name!: string;
}

export class UpdateSubscriptionCloseReasonDto extends SubscriptionCloseReasonFields {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Close reason name is required' })
  @MaxLength(CLOSE_REASON_NAME_MAX, { message: `Close reason name must be at most ${CLOSE_REASON_NAME_MAX} characters` })
  name?: string;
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
