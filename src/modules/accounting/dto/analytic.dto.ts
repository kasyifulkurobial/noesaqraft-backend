import { Transform, Type } from 'class-transformer';
import { ToNumber } from '../../../common/to-number';
import {
  IsIn,
  IsBoolean,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ArrayMaxSize,
  IsArray,
} from 'class-validator';

const toBool = ({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);

export class CreateAnalyticPlanDto {
  @IsString()
  @IsNotEmpty({ message: 'A plan name is required' })
  @MaxLength(100)
  name: string;
}

export class UpdateAnalyticPlanDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'A plan name is required' })
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateAnalyticAccountDto {
  @IsUUID('all', { message: 'Select a plan' })
  planId: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  code?: string | null;

  @IsString()
  @IsNotEmpty({ message: 'An account name is required' })
  @MaxLength(150)
  name: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid partner' })
  partnerId?: string | null;
}

export class UpdateAnalyticAccountDto {
  @IsOptional()
  @IsString()
  @MaxLength(30)
  code?: string | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'An account name is required' })
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid partner' })
  partnerId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class QueryAnalyticAccountsDto {
  @IsOptional()
  @IsUUID('all')
  planId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  includeArchived?: boolean;
}

export class QueryAnalyticReportDto {
  @IsOptional()
  @IsDateString({ strict: true })
  dateFrom?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  dateTo?: string;

  @IsOptional()
  @IsUUID('all')
  planId?: string;
}

export class QueryFollowUpLetterDto {
  @IsOptional()
  @IsUUID('all', { message: 'levelId must be a valid ID' })
  levelId?: string;
}

export class QueryFollowUpLogDto {
  @IsOptional()
  @IsUUID('all', { message: 'partnerId must be a valid ID' })
  partnerId?: string;
}

export class QueryFollowUpsDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class UpdateDunningLevelDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @ToNumber()
  @IsInt()
  @Min(0)
  @Max(3650)
  delayDays?: number;

  @IsOptional()
  @IsUUID('4', { message: 'Email template must be a valid id' })
  mailTemplateId?: string | null;

  @IsOptional()
  @IsBoolean()
  sendEmail?: boolean;

  @IsOptional()
  @IsBoolean()
  printLetter?: boolean;

  @IsOptional()
  @IsBoolean()
  isAutomatic?: boolean;

  @IsOptional()
  @IsBoolean()
  attachInvoices?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true, message: 'Invalid follower' })
  followerIds?: string[];

  @IsOptional()
  @IsBoolean()
  createActivity?: boolean;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid activity type' })
  activityTypeId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid responsible user' })
  activityUserId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  activitySummary?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  activityNote?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class SendFollowUpDto {
  @IsOptional()
  @IsUUID('all', { message: 'Invalid level' })
  levelId?: string;

  @IsOptional()
  @IsBoolean()
  recordOnly?: boolean;

  /** Send a level again although it was already sent to this customer in the last 7 days */
  @IsOptional()
  @IsBoolean()
  sendAgain?: boolean;
}

export class QueryCashFlowDto {
  @IsOptional()
  @IsDateString({ strict: true })
  dateFrom?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  dateTo?: string;

  /** Comma separated journal ids; empty = all bank and cash journals */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  journalIds?: string;

  @IsOptional()
  @IsIn(['csv', 'pdf', 'xlsx'])
  format?: 'csv' | 'pdf' | 'xlsx';

  @IsOptional()
  @IsIn(['decimals', 'units', 'thousands', 'millions'])
  rounding?: 'decimals' | 'units' | 'thousands' | 'millions';

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  unfoldAll?: boolean;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  hideZero?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  unfolded?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class QueryInvoiceAnalysisDto {
  @IsOptional()
  @IsDateString({ strict: true })
  dateFrom?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  dateTo?: string;

  @IsOptional()
  @IsIn(['CUSTOMER', 'VENDOR'])
  side?: 'CUSTOMER' | 'VENDOR';

  @IsOptional()
  @IsIn(['PARTNER', 'PRODUCT', 'CATEGORY', 'SALESPERSON', 'STATUS', 'JOURNAL'])
  groupBy?: 'PARTNER' | 'PRODUCT' | 'CATEGORY' | 'SALESPERSON' | 'STATUS' | 'JOURNAL';

  @IsOptional()
  @IsIn(['POSTED', 'DRAFT', 'ALL'])
  statusFilter?: 'POSTED' | 'DRAFT' | 'ALL';

  @IsOptional()
  @IsIn(['ALL', 'INVOICE', 'CREDIT_NOTE'])
  docKind?: 'ALL' | 'INVOICE' | 'CREDIT_NOTE';

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class QueryInvoiceAnalysisExportDto extends QueryInvoiceAnalysisDto {
  @IsOptional()
  @IsIn(['pdf', 'xlsx'])
  format?: 'pdf' | 'xlsx';

  @IsOptional()
  @IsIn(['untaxed', 'total', 'quantity', 'averagePrice', 'margin', 'inventoryValue', 'count'])
  measure?: 'untaxed' | 'total' | 'quantity' | 'averagePrice' | 'margin' | 'inventoryValue' | 'count';

  @IsOptional()
  @IsIn(['decimals', 'units', 'thousands', 'millions'])
  rounding?: 'decimals' | 'units' | 'thousands' | 'millions';
}

