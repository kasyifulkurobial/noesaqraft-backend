import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const PURCHASE_AGREEMENT_TYPES = ['BLANKET_ORDER', 'PURCHASE_TEMPLATE'] as const;
export const PURCHASE_AGREEMENT_STATUSES = ['DRAFT', 'CONFIRMED', 'DONE', 'CANCELLED'] as const;

export class PurchaseAgreementLineDtoInput {
  @IsUUID('all', { message: 'Invalid product ID' })
  productId: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @Type(() => Number)
  @IsNumber({}, { message: 'Quantity must be a number' })
  @Min(0, { message: 'Quantity cannot be negative' })
  @Max(999_999_999)
  quantity: number;

  @IsUUID('all', { message: 'Invalid unit of measure ID' })
  uomId: string;

  @Type(() => Number)
  @IsNumber({}, { message: 'Unit price must be a number' })
  @Min(0, { message: 'Unit price cannot be negative' })
  @Max(9_999_999_999_999)
  unitPrice: number;

  @IsOptional()
  @IsObject({ message: 'Invalid analytic distribution' })
  analyticDistribution?: Record<string, number> | null;
}

export class CreatePurchaseAgreementDto {
  @IsOptional()
  @IsIn(PURCHASE_AGREEMENT_TYPES, { message: 'Agreement type must be BLANKET_ORDER or PURCHASE_TEMPLATE' })
  agreementType?: (typeof PURCHASE_AGREEMENT_TYPES)[number];

  @IsOptional()
  @IsUUID('all', { message: 'Invalid vendor ID' })
  vendorId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid buyer ID' })
  buyerId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  currencyCode?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid start date' })
  dateStart?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid end date' })
  dateEnd?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  notes?: string | null;

  @IsArray({ message: 'Lines must be an array' })
  @ValidateNested({ each: true })
  @Type(() => PurchaseAgreementLineDtoInput)
  @ArrayMaxSize(300)
  lines: PurchaseAgreementLineDtoInput[];
}

export class UpdatePurchaseAgreementDto {
  @IsOptional()
  @IsIn(PURCHASE_AGREEMENT_TYPES, { message: 'Agreement type must be BLANKET_ORDER or PURCHASE_TEMPLATE' })
  agreementType?: (typeof PURCHASE_AGREEMENT_TYPES)[number];

  @IsOptional()
  @IsUUID('all', { message: 'Invalid vendor ID' })
  vendorId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid buyer ID' })
  buyerId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  currencyCode?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid start date' })
  dateStart?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid end date' })
  dateEnd?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  notes?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray({ message: 'Lines must be an array' })
  @ValidateNested({ each: true })
  @Type(() => PurchaseAgreementLineDtoInput)
  @ArrayMaxSize(300)
  lines?: PurchaseAgreementLineDtoInput[];
}
