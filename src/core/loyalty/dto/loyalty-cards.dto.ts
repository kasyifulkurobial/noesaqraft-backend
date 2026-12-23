import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { IsMoney, IsWholeNumber } from '../../../common/numeric';

const trimText = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateGiftCardProgramDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Program name is required' })
  @IsString()
  @MaxLength(200)
  name!: string;

  @IsOptional()
  @IsIn(['GIFT_CARD', 'EWALLET'])
  programType?: 'GIFT_CARD' | 'EWALLET';

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(40)
  portalPointName?: string | null;

  @IsOptional()
  @IsUUID('4', { message: 'Mail template ID must be a valid UUID' })
  mailTemplateId?: string | null;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  triggerProductIds?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsDateString()
  startDate?: string | null;

  @IsOptional()
  @IsDateString()
  endDate?: string | null;
}

export class UpdateGiftCardProgramDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Program name is required' })
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsIn(['GIFT_CARD', 'EWALLET'])
  programType?: 'GIFT_CARD' | 'EWALLET';

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(40)
  portalPointName?: string | null;

  @IsOptional()
  @IsUUID('4', { message: 'Mail template ID must be a valid UUID' })
  mailTemplateId?: string | null;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  triggerProductIds?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsDateString()
  startDate?: string | null;

  @IsOptional()
  @IsDateString()
  endDate?: string | null;
}

export class GenerateLoyaltyCardsDto {
  @IsOptional()
  @IsIn(['ANONYMOUS', 'SELECTED'])
  mode?: 'ANONYMOUS' | 'SELECTED';

  @IsOptional()
  @IsWholeNumber('Quantity', { max: 500 })
  quantity?: number;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(500)
  partnerIds?: string[];

  @IsMoney('Points / Value')
  points!: number;

  @IsOptional()
  @IsDateString()
  expirationDate?: string | null;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(255)
  description?: string | null;
}

export class AdjustLoyaltyCardDto {
  @IsOptional()
  @IsUUID('4', { message: 'Customer ID must be a valid UUID' })
  partnerId?: string | null;

  @IsOptional()
  @IsMoney('Balance')
  points?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-1000000000)
  @Max(1000000000)
  delta?: number;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(255)
  description?: string;

  @IsOptional()
  @IsDateString()
  expirationDate?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
