import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import type { QualityAlertGroup, QualityAlertPriority, QualityCheckGroup, QualityCheckStatus, QualityControlPer, QualityFrequency, QualityPeriodUnit, QualityTestType } from '@nusa-erp/core-manifest';

const QTY = { maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false };
const PERCENT = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
const LIMIT = 99999999999;
const TESTS: QualityTestType[] = ['INSTRUCTIONS', 'PICTURE', 'PASS_FAIL', 'MEASURE'];
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** An emptied text field is stored as nothing */
const text = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
const toInt = ({ value }: { value: unknown }) => (value === undefined || value === '' ? undefined : parseInt(String(value), 10));
const toBool = ({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value);

export class SaveQualityItemDto {
  @IsOptional()
  @IsUUID('all')
  id?: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Every item needs a name' })
  @MaxLength(80)
  name: string;

  @IsOptional()
  @IsBoolean()
  isFolded?: boolean;

  @IsOptional()
  @IsBoolean()
  isDone?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  teamIds?: string[];
}

export class SaveQualitySetupDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => SaveQualityItemDto)
  items: SaveQualityItemDto[];
}

export class SaveQualityPointDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the control point a title' })
  @MaxLength(150)
  title: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9999)
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsUUID('all', { message: 'Choose a team' })
  teamId: string;

  @IsOptional()
  @IsUUID('all')
  responsibleId?: string | null;

  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  operationTypeIds: string[];

  @IsOptional()
  @IsBoolean()
  forProduction?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  productIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  categoryIds?: string[];

  @IsIn(['OPERATION', 'PRODUCT', 'QUANTITY'])
  controlPer: QualityControlPer;

  @IsIn(['ALL', 'RANDOM', 'PERIODICAL', 'ON_DEMAND'])
  frequency: QualityFrequency;

  @IsOptional()
  @IsNumber(PERCENT)
  @Min(0.01, { message: 'The percentage has to be above 0' })
  @Max(100)
  randomPercent?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(999)
  everyValue?: number;

  @IsOptional()
  @IsIn(['DAY', 'WEEK', 'MONTH'])
  everyUnit?: QualityPeriodUnit;

  @IsIn(TESTS)
  testType: QualityTestType;

  @IsOptional()
  @IsNumber(PERCENT)
  @Min(0.01, { message: 'The part to test has to be above 0%' })
  @Max(100)
  lotTestPercent?: number;

  @IsOptional()
  @IsNumber(QTY)
  @Min(-LIMIT)
  @Max(LIMIT)
  norm?: number | null;

  @IsOptional()
  @IsNumber(QTY)
  @Min(-LIMIT)
  @Max(LIMIT)
  toleranceMin?: number | null;

  @IsOptional()
  @IsNumber(QTY)
  @Min(-LIMIT)
  @Max(LIMIT)
  toleranceMax?: number | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(20)
  normUnit?: string;

  @IsOptional()
  @Transform(text)
  @IsString()
  @MaxLength(5000)
  instructions?: string | null;

  @IsOptional()
  @Transform(text)
  @IsString()
  @MaxLength(2000)
  failureMessage?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  failureLocationIds?: string[];

  @IsOptional()
  @Transform(text)
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

class QualityPageDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsUUID('all')
  teamId?: string;

  @IsOptional()
  @IsUUID('all')
  productId?: string;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class QueryQualityPointsDto extends QualityPageDto {
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  includeInactive?: boolean;
}

export class QueryQualityChecksDto extends QualityPageDto {
  @IsOptional()
  @IsIn(['TODO', 'PASSED', 'FAILED'])
  status?: QualityCheckStatus;

  @IsOptional()
  @IsUUID('all')
  pointId?: string;

  @IsOptional()
  @IsUUID('all')
  lotId?: string;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  mine?: boolean;
}

export class QueryQualityAlertsDto extends QualityPageDto {
  @IsOptional()
  @IsUUID('all')
  stageId?: string;

  @IsOptional()
  @IsUUID('all')
  lotId?: string;

  @IsOptional()
  @IsUUID('all')
  checkId?: string;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  mine?: boolean;

  /** True: only open alerts; false: only closed ones */
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  open?: boolean;
}

export class QualityDocumentDto {
  @IsOptional()
  @IsUUID('all')
  operationId?: string;

  @IsOptional()
  @IsUUID('all')
  batchId?: string;

  @IsOptional()
  @IsUUID('all')
  productionId?: string;
}

export class QualityCountsQueryDto {
  @IsOptional()
  @IsUUID('all')
  productId?: string;

  @IsOptional()
  @IsUUID('all')
  lotId?: string;
}

export class QualityCheckResultDto {
  @IsOptional()
  @IsIn(['PASSED', 'FAILED'])
  result?: 'PASSED' | 'FAILED';

  @IsOptional()
  @IsNumber(QTY, { message: 'Enter the measure as a number, with at most 4 decimals' })
  @Min(-LIMIT)
  @Max(LIMIT)
  measure?: number;

  @IsOptional()
  @IsNumber(QTY)
  @Min(0)
  @Max(LIMIT)
  quantityTested?: number;

  @IsOptional()
  @IsNumber(QTY)
  @Min(0.0001, { message: 'The failed quantity has to be above 0' })
  @Max(LIMIT)
  quantityFailed?: number;

  @IsOptional()
  @IsUUID('all')
  failureLocationId?: string | null;

  @IsOptional()
  @Transform(text)
  @IsString()
  @MaxLength(2000)
  note?: string;

  /** Checked and encoded again by readDataUri / readImageUpload */
  @IsOptional()
  @IsString()
  picture?: string;
}

export class CreateQualityCheckDto {
  @IsOptional()
  @IsUUID('all')
  operationId?: string | null;

  @IsOptional()
  @IsUUID('all')
  productionId?: string | null;

  @IsOptional()
  @IsUUID('all')
  pointId?: string | null;

  @IsOptional()
  @IsUUID('all')
  productId?: string | null;

  @IsOptional()
  @IsUUID('all')
  lotId?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(150)
  title?: string;

  @IsOptional()
  @IsIn(TESTS)
  testType?: QualityTestType;

  @IsOptional()
  @Transform(text)
  @IsString()
  @MaxLength(5000)
  instructions?: string | null;

  @IsOptional()
  @IsNumber(QTY)
  @Min(-LIMIT)
  @Max(LIMIT)
  toleranceMin?: number | null;

  @IsOptional()
  @IsNumber(QTY)
  @Min(-LIMIT)
  @Max(LIMIT)
  toleranceMax?: number | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(20)
  normUnit?: string;

  @IsOptional()
  @IsUUID('all')
  teamId?: string;
}

/** Used to create and to change an alert: what is left out stays as it is */
export class SaveQualityAlertDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Describe the problem in a few words' })
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @Transform(text)
  @IsString()
  @MaxLength(10000)
  description?: string | null;

  @IsOptional()
  @IsUUID('all')
  stageId?: string;

  @IsOptional()
  @IsUUID('all')
  teamId?: string;

  @IsOptional()
  @IsUUID('all')
  responsibleId?: string | null;

  @IsOptional()
  @IsIn([0, 1, 2, 3])
  priority?: QualityAlertPriority;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  tagIds?: string[];

  @IsOptional()
  @IsUUID('all')
  rootCauseId?: string | null;

  @IsOptional()
  @IsUUID('all')
  productId?: string | null;

  @IsOptional()
  @IsUUID('all')
  lotId?: string | null;

  @IsOptional()
  @IsUUID('all')
  vendorId?: string | null;

  @IsOptional()
  @IsUUID('all')
  checkId?: string | null;

  @IsOptional()
  @IsUUID('all')
  operationId?: string | null;

  @IsOptional()
  @IsUUID('all')
  productionId?: string | null;

  @IsOptional()
  @Transform(text)
  @IsString()
  @MaxLength(10000)
  correctiveAction?: string | null;

  @IsOptional()
  @Transform(text)
  @IsString()
  @MaxLength(10000)
  preventiveAction?: string | null;
}

export class QualityAnalysisQueryDto {
  @IsDateString()
  from: string;

  @IsDateString()
  to: string;

  @IsOptional()
  @IsUUID('all')
  teamId?: string;

  @IsIn(['product', 'point', 'vendor', 'person', 'team', 'month'])
  checksBy: QualityCheckGroup;

  @IsIn(['reason', 'stage', 'product', 'vendor', 'team', 'month'])
  alertsBy: QualityAlertGroup;
}
