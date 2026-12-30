import { IsEnum, IsIn, IsISO8601, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { CrmActivityType, CrmPriority, CrmRecordStatus } from '@prisma/client';

export const CRM_ANALYSIS_DATASETS = ['pipeline', 'leads', 'forecast'] as const;
export const CRM_LEAD_GEN_CHANNELS = ['LEAD_MINING', 'VISIT_RULE', 'ORGANIC'] as const;
export const CRM_ANALYSIS_GROUP_BY = [
  'stage', 'salesperson', 'team', 'memberLevel', 'leadGeneration',
  'source', 'campaign', 'tag', 'country', 'city',
  'lostReason', 'month', 'quarter', 'year', 'status', 'priority',
] as const;
export const CRM_ACTIVITY_ANALYSIS_GROUP_BY = ['type', 'user', 'state', 'month'] as const;
export const CRM_ACTIVITY_STATE_FILTERS = ['pending', 'overdue', 'completed'] as const;

const ISO_DATE = { strict: true, strictSeparator: true } as const;

export class CrmAnalysisQueryDto {
  @IsIn(CRM_ANALYSIS_DATASETS, { message: `dataset must be one of: ${CRM_ANALYSIS_DATASETS.join(', ')}` })
  dataset: (typeof CRM_ANALYSIS_DATASETS)[number];

  @IsIn(CRM_ANALYSIS_GROUP_BY, { message: `rowBy must be one of: ${CRM_ANALYSIS_GROUP_BY.join(', ')}` })
  rowBy: (typeof CRM_ANALYSIS_GROUP_BY)[number];

  @IsOptional()
  @IsIn(CRM_ANALYSIS_GROUP_BY, { message: `colBy must be one of: ${CRM_ANALYSIS_GROUP_BY.join(', ')}` })
  colBy?: (typeof CRM_ANALYSIS_GROUP_BY)[number];

  @IsOptional()
  @IsISO8601(ISO_DATE, { message: 'dateFrom must be an ISO 8601 date (YYYY-MM-DD)' })
  dateFrom?: string;

  @IsOptional()
  @IsISO8601(ISO_DATE, { message: 'dateTo must be an ISO 8601 date (YYYY-MM-DD)' })
  dateTo?: string;

  @IsOptional()
  @IsUUID(undefined, { message: 'stageId must be a UUID' })
  stageId?: string;

  @IsOptional()
  @IsUUID(undefined, { message: 'teamId must be a UUID' })
  teamId?: string;

  @IsOptional()
  @IsUUID(undefined, { message: 'ownerId must be a UUID' })
  ownerId?: string;

  @IsOptional()
  @IsEnum(CrmRecordStatus, { message: 'status must be ACTIVE, WON, LOST or ARCHIVED' })
  status?: CrmRecordStatus;

  @IsOptional()
  @IsEnum(CrmPriority, { message: 'priority must be LOW, MEDIUM, HIGH or URGENT' })
  priority?: CrmPriority;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  source?: string;

  @IsOptional()
  @IsUUID(undefined, { message: 'memberLevelId must be a UUID' })
  memberLevelId?: string;

  @IsOptional()
  @IsIn(CRM_LEAD_GEN_CHANNELS, { message: `leadGeneration must be one of: ${CRM_LEAD_GEN_CHANNELS.join(', ')}` })
  leadGeneration?: (typeof CRM_LEAD_GEN_CHANNELS)[number];
}

export class CrmActivitiesAnalysisQueryDto {
  @IsIn(CRM_ACTIVITY_ANALYSIS_GROUP_BY, { message: `rowBy must be one of: ${CRM_ACTIVITY_ANALYSIS_GROUP_BY.join(', ')}` })
  rowBy: (typeof CRM_ACTIVITY_ANALYSIS_GROUP_BY)[number];

  @IsOptional()
  @IsIn(CRM_ACTIVITY_ANALYSIS_GROUP_BY, { message: `colBy must be one of: ${CRM_ACTIVITY_ANALYSIS_GROUP_BY.join(', ')}` })
  colBy?: (typeof CRM_ACTIVITY_ANALYSIS_GROUP_BY)[number];

  @IsOptional()
  @IsISO8601(ISO_DATE, { message: 'dateFrom must be an ISO 8601 date (YYYY-MM-DD)' })
  dateFrom?: string;

  @IsOptional()
  @IsISO8601(ISO_DATE, { message: 'dateTo must be an ISO 8601 date (YYYY-MM-DD)' })
  dateTo?: string;

  @IsOptional()
  @IsUUID(undefined, { message: 'userId must be a UUID' })
  userId?: string;

  @IsOptional()
  @IsUUID(undefined, { message: 'typeId must be a UUID' })
  typeId?: string;

  @IsOptional()
  @IsEnum(CrmActivityType, { message: 'type must be CALL, EMAIL, MEETING or TODO' })
  type?: CrmActivityType;

  @IsOptional()
  @IsIn(CRM_ACTIVITY_STATE_FILTERS, { message: `state must be one of: ${CRM_ACTIVITY_STATE_FILTERS.join(', ')}` })
  state?: (typeof CRM_ACTIVITY_STATE_FILTERS)[number];
}
