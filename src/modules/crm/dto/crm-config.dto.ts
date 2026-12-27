import {
  ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID,
  Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { CrmPlanDelayFrom, CrmPlanDelayUnit, CrmPlanResponsibleType, CrmPriority, CrmRecordType } from '@prisma/client';

const toBool = ({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value);
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class QueryCrmPlansDto {
  @IsOptional() @IsString() @MaxLength(120)
  search?: string;

  @IsOptional() @Transform(toBool) @IsBoolean()
  isActive?: boolean;

  @IsOptional() @IsString() @MaxLength(20)
  state?: string;

  @IsOptional() @IsEnum(CrmRecordType)
  leadType?: CrmRecordType;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number = 1;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number = 20;
}

export class CreateRecurringPlanDto {
  @IsString() @IsNotEmpty({ message: 'Name is required' }) @MaxLength(120)
  name: string;

  @Type(() => Number) @IsInt({ message: 'Number of months must be a whole number' }) @Min(1, { message: 'Number of months must be at least 1' }) @Max(600)
  numberOfMonths: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000)
  sequence?: number;

  @IsOptional() @IsBoolean()
  isActive?: boolean;
}

export class UpdateRecurringPlanDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120)
  name?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(600)
  numberOfMonths?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000)
  sequence?: number;

  @IsOptional() @IsBoolean()
  isActive?: boolean;
}

export class ActivityPlanTemplateDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000)
  sequence?: number;

  @IsUUID(undefined, { message: 'activityTypeId must be a UUID' })
  activityTypeId: string;

  @IsOptional() @IsString() @MaxLength(255)
  summary?: string | null;

  @IsOptional() @IsString() @MaxLength(5000)
  note?: string | null;

  @IsOptional() @IsEnum(CrmPlanResponsibleType, { message: 'responsibleType must be ON_DEMAND, SALESPERSON or OTHER' })
  responsibleType?: CrmPlanResponsibleType;

  @IsOptional() @IsUUID(undefined, { message: 'responsibleUserId must be a UUID' })
  responsibleUserId?: string | null;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(3650)
  delayCount?: number;

  @IsOptional() @IsEnum(CrmPlanDelayUnit, { message: 'delayUnit must be DAYS, WEEKS or MONTHS' })
  delayUnit?: CrmPlanDelayUnit;

  @IsOptional() @IsEnum(CrmPlanDelayFrom, { message: 'delayFrom must be PLAN_DATE, PREVIOUS_ACTIVITY, BEFORE_PLAN_DATE or AFTER_PLAN_DATE' })
  delayFrom?: CrmPlanDelayFrom;

  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID(undefined, { each: true })
  nextActivityIds?: string[];
}

export class CreateActivityPlanDto {
  @IsString() @IsNotEmpty({ message: 'Name is required' }) @MaxLength(120)
  name: string;

  @IsOptional() @IsString() @MaxLength(40)
  resModel?: string;

  @IsOptional() @IsBoolean()
  isActive?: boolean;

  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => ActivityPlanTemplateDto)
  templates?: ActivityPlanTemplateDto[];
}

export class UpdateActivityPlanDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120)
  name?: string;

  @IsOptional() @IsString() @MaxLength(40)
  resModel?: string;

  @IsOptional() @IsBoolean()
  isActive?: boolean;

  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => ActivityPlanTemplateDto)
  templates?: ActivityPlanTemplateDto[];
}

export class LaunchActivityPlanDto {
  @IsUUID(undefined, { message: 'planId must be a UUID' })
  planId: string;

  @IsOptional() @IsISO8601({ strict: true, strictSeparator: true }, { message: 'date must be an ISO 8601 date (YYYY-MM-DD)' })
  date?: string;
}

export class UpdateCrmSettingsBodyDto {
  @IsOptional() @IsBoolean()
  useLeads?: boolean;

  @IsOptional() @IsBoolean()
  useRecurringRevenues?: boolean;

  @IsOptional() @IsBoolean()
  multiTeamMembership?: boolean;

  @IsOptional() @IsBoolean()
  enableMemberLevels?: boolean;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(60)
  partnershipLabel?: string;

  @IsOptional() @IsBoolean()
  ruleBasedAssignmentEnabled?: boolean;

  @IsOptional() @IsIn(['MANUAL', 'AUTO'])
  assignmentMode?: 'MANUAL' | 'AUTO';

  @IsOptional() @IsBoolean()
  scheduledAssignmentEnabled?: boolean;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(99)
  assignmentIntervalNumber?: number;

  @IsOptional() @IsIn(['MINUTES', 'HOURS', 'DAYS', 'WEEKS'])
  assignmentIntervalUnit?: 'MINUTES' | 'HOURS' | 'DAYS' | 'WEEKS';

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365)
  assignmentWindowDays?: number;

  @IsOptional() @IsBoolean()
  leadMiningEnabled?: boolean;

  @IsOptional() @IsBoolean()
  visitsToLeadsEnabled?: boolean;
}

export class CreateMemberLevelDto {
  @Transform(trim)
  @IsString() @IsNotEmpty({ message: 'Level name is required' }) @MaxLength(120)
  name: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000)
  sequence?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000)
  levelWeight?: number;

  @IsOptional() @IsUUID(undefined, { message: 'defaultPriceListId must be a UUID' })
  defaultPriceListId?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(500)
  description?: string | null;

  @IsOptional() @IsBoolean()
  isActive?: boolean;
}

export class UpdateMemberLevelDto {
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  name?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000)
  sequence?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000)
  levelWeight?: number;

  @IsOptional() @IsUUID(undefined, { message: 'defaultPriceListId must be a UUID' })
  defaultPriceListId?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(500)
  description?: string | null;

  @IsOptional() @IsBoolean()
  isActive?: boolean;
}

export class CreateLeadMiningRequestDto {
  @Type(() => Number) @IsInt() @Min(1, { message: 'Request at least 1 lead' }) @Max(200, { message: 'At most 200 leads per request' })
  leadNumber: number;

  @IsOptional() @IsIn(['COMPANIES', 'PEOPLE'])
  searchType?: 'COMPANIES' | 'PEOPLE';

  @IsOptional() @IsEnum(CrmRecordType)
  leadType?: CrmRecordType;

  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true })
  countries?: string[];

  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true })
  states?: string[];

  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true })
  industries?: string[];

  @IsOptional() @IsBoolean()
  filterOnSize?: boolean;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000)
  companySizeMin?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000)
  companySizeMax?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5)
  contactNumber?: number;

  @IsOptional() @IsIn(['ROLE', 'SENIORITY'])
  contactFilterType?: 'ROLE' | 'SENIORITY';

  @IsOptional() @Transform(trim) @IsString() @MaxLength(80)
  preferredRole?: string | null;

  @IsOptional() @IsArray() @ArrayMaxSize(15) @IsString({ each: true })
  otherRoles?: string[];

  @IsOptional() @Transform(trim) @IsString() @MaxLength(80)
  seniority?: string | null;

  @IsOptional() @IsUUID()
  teamId?: string | null;

  @IsOptional() @IsUUID()
  ownerId?: string | null;

  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsUUID(undefined, { each: true })
  tagIds?: string[];

  @IsOptional() @IsBoolean()
  submitNow?: boolean;
}

export class UpdateLeadMiningRequestDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200)
  leadNumber?: number;

  @IsOptional() @IsIn(['COMPANIES', 'PEOPLE'])
  searchType?: 'COMPANIES' | 'PEOPLE';

  @IsOptional() @IsEnum(CrmRecordType)
  leadType?: CrmRecordType;

  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true })
  countries?: string[];

  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true })
  states?: string[];

  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true })
  industries?: string[];

  @IsOptional() @IsBoolean()
  filterOnSize?: boolean;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000)
  companySizeMin?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000)
  companySizeMax?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5)
  contactNumber?: number;

  @IsOptional() @IsIn(['ROLE', 'SENIORITY'])
  contactFilterType?: 'ROLE' | 'SENIORITY';

  @IsOptional() @Transform(trim) @IsString() @MaxLength(80)
  preferredRole?: string | null;

  @IsOptional() @IsArray() @ArrayMaxSize(15) @IsString({ each: true })
  otherRoles?: string[];

  @IsOptional() @Transform(trim) @IsString() @MaxLength(80)
  seniority?: string | null;

  @IsOptional() @IsUUID()
  teamId?: string | null;

  @IsOptional() @IsUUID()
  ownerId?: string | null;

  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsUUID(undefined, { each: true })
  tagIds?: string[];
}

export class CreateVisitRuleDto {
  @Transform(trim)
  @IsString() @IsNotEmpty({ message: 'Rule name is required' }) @MaxLength(120)
  name: string;

  @IsOptional() @IsBoolean()
  isActive?: boolean;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000)
  sequence?: number;

  @IsOptional() @IsIn(['COMPANIES', 'PEOPLE'])
  leadFor?: 'COMPANIES' | 'PEOPLE';

  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true })
  countries?: string[];

  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true })
  states?: string[];

  @IsOptional() @Transform(trim) @IsString() @MaxLength(300)
  urlRegex?: string | null;

  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true })
  industries?: string[];

  @IsOptional() @IsBoolean()
  filterOnSize?: boolean;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000)
  companySizeMin?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000)
  companySizeMax?: number;

  @IsOptional() @IsIn(['ROLE', 'SENIORITY'])
  contactFilterType?: 'ROLE' | 'SENIORITY';

  @IsOptional() @Transform(trim) @IsString() @MaxLength(80)
  preferredRole?: string | null;

  @IsOptional() @IsArray() @ArrayMaxSize(15) @IsString({ each: true })
  otherRoles?: string[];

  @IsOptional() @Transform(trim) @IsString() @MaxLength(80)
  seniority?: string | null;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5)
  extraContacts?: number;

  @IsOptional() @IsEnum(CrmRecordType)
  leadType?: CrmRecordType;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(60)
  suffix?: string | null;

  @IsOptional() @IsUUID()
  teamId?: string | null;

  @IsOptional() @IsUUID()
  ownerId?: string | null;

  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsUUID(undefined, { each: true })
  tagIds?: string[];

  @IsOptional() @IsEnum(CrmPriority)
  priority?: CrmPriority;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(3)
  priorityStars?: number;
}

export class UpdateVisitRuleDto extends CreateVisitRuleDto {
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120)
  declare name: string;
}

export class EvaluateVisitRuleDto {
  @Transform(trim)
  @IsString() @IsNotEmpty({ message: 'Visitor URL is required' }) @MaxLength(500)
  url: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  country?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  state?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  industry?: string | null;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10_000_000)
  companySize?: number | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(150)
  companyName?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(150)
  contactName?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  contactRole?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(150)
  email?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(50)
  phone?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(64)
  ipAddress?: string | null;

  @IsOptional() @IsBoolean()
  dryRun?: boolean;
}
