import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { IsMoney, IsWholeNumber } from '../../../common/numeric';

const PAYMENT_SEQUENCE_MAX = 2_000_000_000;
const PAYMENT_TEXT_MAX = 10_000;
const trimText = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreatePaymentProviderDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Provider name is required' })
  @IsString()
  @MaxLength(150, { message: 'Provider name must be at most 150 characters' })
  name!: string;

  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Provider code cannot be blank' })
  @IsString()
  @MaxLength(50, { message: 'Provider code must be at most 50 characters' })
  code?: string;

  @IsOptional()
  @IsIn(['DISABLED', 'ENABLED', 'TEST'])
  state?: 'DISABLED' | 'ENABLED' | 'TEST';

  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: PAYMENT_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  allowTokenization?: boolean;

  @IsOptional()
  @IsBoolean()
  captureManually?: boolean;

  @IsOptional()
  @IsBoolean()
  allowExpressCheckout?: boolean;

  @IsOptional()
  @IsMoney('Maximum amount', { min: 0 })
  maximumAmount?: number | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(250)
  countryCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(100)
  currencyCodes?: string[];

  @IsOptional()
  @IsObject()
  credentials?: Record<string, string> | null;

  @IsOptional()
  @IsString()
  @MaxLength(PAYMENT_TEXT_MAX)
  preMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(PAYMENT_TEXT_MAX)
  pendingMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(PAYMENT_TEXT_MAX)
  authMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(PAYMENT_TEXT_MAX)
  doneMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(PAYMENT_TEXT_MAX)
  cancelMsg?: string | null;

  @IsOptional()
  @IsIn(['DOCUMENT', 'CUSTOMER'])
  communication?: 'DOCUMENT' | 'CUSTOMER';

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  paymentMethodIds?: string[];
}

export class UpdatePaymentProviderDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Provider name is required' })
  @IsString()
  @MaxLength(150, { message: 'Provider name must be at most 150 characters' })
  name?: string;

  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Provider code cannot be blank' })
  @IsString()
  @MaxLength(50, { message: 'Provider code must be at most 50 characters' })
  code?: string;

  @IsOptional()
  @IsIn(['DISABLED', 'ENABLED', 'TEST'])
  state?: 'DISABLED' | 'ENABLED' | 'TEST';

  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: PAYMENT_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  allowTokenization?: boolean;

  @IsOptional()
  @IsBoolean()
  captureManually?: boolean;

  @IsOptional()
  @IsBoolean()
  allowExpressCheckout?: boolean;

  @IsOptional()
  @IsMoney('Maximum amount', { min: 0 })
  maximumAmount?: number | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(250)
  countryCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(100)
  currencyCodes?: string[];

  @IsOptional()
  @IsObject()
  credentials?: Record<string, string> | null;

  @IsOptional()
  @IsString()
  @MaxLength(PAYMENT_TEXT_MAX)
  preMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(PAYMENT_TEXT_MAX)
  pendingMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(PAYMENT_TEXT_MAX)
  authMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(PAYMENT_TEXT_MAX)
  doneMsg?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(PAYMENT_TEXT_MAX)
  cancelMsg?: string | null;

  @IsOptional()
  @IsIn(['DOCUMENT', 'CUSTOMER'])
  communication?: 'DOCUMENT' | 'CUSTOMER';

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  paymentMethodIds?: string[];
}

export class CreatePaymentMethodDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Payment method name is required' })
  @IsString()
  @MaxLength(150, { message: 'Payment method name must be at most 150 characters' })
  name!: string;

  @Transform(trimText)
  @IsNotEmpty({ message: 'Payment method code is required' })
  @IsString()
  @MaxLength(60, { message: 'Payment method code must be at most 60 characters' })
  code!: string;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: PAYMENT_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsUUID('4', { message: 'Primary payment method ID must be a valid UUID' })
  primaryMethodId?: string | null;

  @IsOptional()
  @IsBoolean()
  supportTokenization?: boolean;

  @IsOptional()
  @IsBoolean()
  supportExpressCheckout?: boolean;

  @IsOptional()
  @IsIn(['NONE', 'FULL_ONLY', 'PARTIAL'])
  supportManualCapture?: 'NONE' | 'FULL_ONLY' | 'PARTIAL';

  @IsOptional()
  @IsIn(['NONE', 'FULL_ONLY', 'PARTIAL'])
  supportRefund?: 'NONE' | 'FULL_ONLY' | 'PARTIAL';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(250)
  countryCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(100)
  currencyCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  providerIds?: string[];
}

export class UpdatePaymentMethodDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Payment method name is required' })
  @IsString()
  @MaxLength(150, { message: 'Payment method name must be at most 150 characters' })
  name?: string;

  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Payment method code is required' })
  @IsString()
  @MaxLength(60, { message: 'Payment method code must be at most 60 characters' })
  code?: string;

  @IsOptional()
  @IsWholeNumber('Sequence', { max: PAYMENT_SEQUENCE_MAX })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsUUID('4', { message: 'Primary payment method ID must be a valid UUID' })
  primaryMethodId?: string | null;

  @IsOptional()
  @IsBoolean()
  supportTokenization?: boolean;

  @IsOptional()
  @IsBoolean()
  supportExpressCheckout?: boolean;

  @IsOptional()
  @IsIn(['NONE', 'FULL_ONLY', 'PARTIAL'])
  supportManualCapture?: 'NONE' | 'FULL_ONLY' | 'PARTIAL';

  @IsOptional()
  @IsIn(['NONE', 'FULL_ONLY', 'PARTIAL'])
  supportRefund?: 'NONE' | 'FULL_ONLY' | 'PARTIAL';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(250)
  countryCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(100)
  currencyCodes?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(100)
  providerIds?: string[];
}
