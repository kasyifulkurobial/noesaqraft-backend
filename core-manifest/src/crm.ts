/**
 * CRM Module Types & DTO Contracts
 * Shared between backend API core and frontend applications.
 */

export type CrmRecordType = 'LEAD' | 'OPPORTUNITY';
export type CrmRecordStatus = 'ACTIVE' | 'WON' | 'LOST' | 'ARCHIVED';
export type CrmPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type CrmActivityType = 'CALL' | 'EMAIL' | 'MEETING' | 'TODO';
export type CrmActivityStatus = 'PENDING' | 'COMPLETED' | 'CANCELLED';

export interface CrmStageDto {
  id: string;
  companyId: string;
  name: string;
  sequence: number;
  isActive: boolean;
  isDefault: boolean;
  isWonStage?: boolean;
  isFolded?: boolean;
  rottingThresholdDays?: number;
  requirements?: string | null;
  opportunityCount?: number;
  totalExpectedRevenue?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CrmActivityDto {
  id: string;
  companyId: string;
  crmRecordId: string;
  crmRecordTitle?: string;
  crmRecordType?: CrmRecordType;
  type: CrmActivityType;
  title: string;
  description: string | null;
  assignedToId: string | null;
  assignedToName?: string | null;
  dueAt: string;
  completedAt: string | null;
  status: CrmActivityStatus;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
  isOverdue?: boolean;
}

export interface CrmRecordListItemDto {
  id: string;
  companyId: string;
  recordType: CrmRecordType;
  title: string;
  contactId: string | null;
  contactName: string | null;
  companyName?: string | null;
  contactTitle?: string | null;
  email: string | null;
  emailCc?: string | null;
  phone: string | null;
  website?: string | null;
  language?: string | null;
  street?: string | null;
  street2?: string | null;
  city?: string | null;
  province?: string | null;
  country?: string | null;
  postalCode?: string | null;
  source: string | null;
  referred?: string | null;
  stageId: string | null;
  stageName?: string | null;
  ownerId: string | null;
  ownerName?: string | null;
  teamId?: string | null;
  teamName?: string | null;
  expectedRevenue: string; // Serialized Decimal string e.g. "50000000.00"
  recurringRevenue?: string;
  recurringPlanId?: string | null;
  recurringPlanName?: string | null;
  currencyCode: string;
  probability: number;
  automatedProbability?: number;
  isAutomatedProbability?: boolean;
  expectedClosingDate: string | null;
  priority: CrmPriority;
  priorityStars?: number;
  colorHex?: string | null;
  status: CrmRecordStatus;
  lostReason: string | null;
  lostReasonId?: string | null;
  lostReasonName?: string | null;
  lostReasonDetail?: string | null;
  convertedAt: string | null;
  dateClosed?: string | null;
  dateStageChange?: string | null;
  utmCampaignId?: string | null;
  utmCampaignName?: string | null;
  utmMediumId?: string | null;
  utmMediumName?: string | null;
  utmSourceId?: string | null;
  utmSourceName?: string | null;
  leadMiningRequestId?: string | null;
  leadMiningRequestName?: string | null;
  visitRuleId?: string | null;
  visitRuleName?: string | null;
  tags?: Array<{ id: string; name: string; colorHex: string | null }>;
  version: number;
  autoAssigned?: boolean;
  assignedAt?: string | null;
  enrichedAt?: string | null;
  pendingActivitiesCount?: number;
  daysInStage?: number;
  isRotting?: boolean;
  nextActivity?: CrmNextActivityDto | null;
  createdAt: string;
  updatedAt: string;
}

export interface CrmNextActivityDto {
  id: string;
  source: 'RECORD' | 'CRM';
  typeId?: string | null;
  typeName: string;
  typeIcon: string;
  summary: string;
  dueDate: string;
  urgency: 'OVERDUE' | 'TODAY' | 'PLANNED';
  assignedToId?: string | null;
  assignedToName?: string | null;
}

export interface CreateCrmRecordDto {
  recordType?: CrmRecordType;
  title: string;
  contactId?: string | null;
  contactName?: string | null;
  companyName?: string | null;
  contactTitle?: string | null;
  email?: string | null;
  emailCc?: string | null;
  phone?: string | null;
  website?: string | null;
  language?: string | null;
  street?: string | null;
  street2?: string | null;
  city?: string | null;
  province?: string | null;
  country?: string | null;
  postalCode?: string | null;
  description?: string | null;
  source?: string | null;
  referred?: string | null;
  stageId?: string | null;
  ownerId?: string | null;
  teamId?: string | null;
  expectedRevenue?: number | string;
  recurringRevenue?: number | string;
  recurringPlanId?: string | null;
  currencyCode?: string;
  probability?: number;
  expectedClosingDate?: string | null;
  priority?: CrmPriority;
  priorityStars?: number;
  colorHex?: string | null;
  syncContact?: boolean;
  tagIds?: string[];
  utmCampaignId?: string | null;
  utmMediumId?: string | null;
  utmSourceId?: string | null;
}

export interface UpdateCrmRecordDto extends Partial<CreateCrmRecordDto> {
  status?: CrmRecordStatus;
  lostReason?: string | null;
  lostReasonId?: string | null;
  lostReasonDetail?: string | null;
}

export interface CrmRecordDetailDto extends CrmRecordListItemDto {
  description: string | null;
  createdById: string | null;
  updatedById: string | null;
  activities?: CrmActivityDto[];
  contact?: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    type: string;
  } | null;
  owner?: {
    id: string;
    fullName: string;
    email: string;
  } | null;
}

export interface CrmEnrichResultDto {
  enriched: boolean;
  message: string;
  fieldsUpdated: string[];
  record: CrmRecordDetailDto;
}

export interface PaginatedCrmRecordsResponse {
  data: CrmRecordListItemDto[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface PaginatedCrmActivitiesResponse {
  data: CrmActivityDto[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface PipelineStageColumnDto {
  stage: CrmStageDto;
  opportunities: CrmRecordListItemDto[];
  totalRevenue: string;
  opportunityCount: number;
  hasMore: boolean;
}

export interface PipelineBoardResponse {
  stages: PipelineStageColumnDto[];
  totalPipelineRevenue: string;
  totalActiveOpportunities: number;
}

export interface CrmDashboardMetricsDto {
  totalActiveLeads: number;
  totalActiveOpportunities: number;
  wonOpportunitiesCount: number;
  lostOpportunitiesCount: number;
  totalExpectedPipelineRevenue: string;
  weightedPipelineRevenue: string;
  overdueActivitiesCount: number;
  conversionRate: number; // e.g. 25.5 (%)
  opportunitiesByStage: Array<{
    stageId: string;
    stageName: string;
    count: number;
    totalRevenue: string;
  }>;
  recentOpportunities: CrmRecordListItemDto[];
  upcomingActivities: CrmActivityDto[];
}

export interface LeadConversionRequestDto {
  contactId?: string; // If linking to existing contact
  createNewContact?: boolean; // If creating new contact
  newContactName?: string;
  stageId?: string; // Target initial pipeline stage
  expectedRevenue?: number | string;
  probability?: number;
  expectedClosingDate?: string;
}

export interface MergeCrmOpportunitiesDto {
  opportunityIds: string[];
  ownerId?: string | null;
  teamId?: string | null;
}

export interface CrmProbabilityPredictionFactorDto {
  field: string;
  label: string;
  impact: 'positive' | 'negative' | 'neutral';
  winRate: number;
}

export interface CrmProbabilityPredictionDto {
  automatedProbability: number;
  sampleSize: number;
  factors: CrmProbabilityPredictionFactorDto[];
}

export interface AutoAssignLeadsResultDto {
  totalProcessed: number;
  totalAssigned: number;
  skippedCount: number;
  assignments: Array<{
    leadId: string;
    leadTitle: string;
    teamId: string;
    teamName: string;
    salespersonId: string;
    salespersonName: string;
  }>;
}

export interface CrmForecastTrajectoryPoint {
  period: string; // e.g. "2026-11"
  unweightedRevenue: number;
  weightedRevenue: number;
  dealCount: number;
}

export interface CrmForecastStageBreakdown {
  stageId: string;
  stageName: string;
  probability: number;
  count: number;
  totalRevenue: number;
  weightedRevenue: number;
}

export interface CrmForecastReportDto {
  kpis: {
    totalPipelineRevenue: number;
    weightedForecastRevenue: number;
    totalOpenOpportunities: number;
    avgWinProbability: number;
  };
  trajectory: CrmForecastTrajectoryPoint[];
  stageBreakdown: CrmForecastStageBreakdown[];
}

/** A contact used by CRM records (GET /crm/customers), with the counts of its leads and opportunities */
export interface CrmCustomerItemDto {
  id: string;
  name: string;
  type: 'PERSON' | 'COMPANY';
  email: string | null;
  phone: string | null;
  city: string | null;
  leadsCount: number;
  opportunitiesCount: number;
  wonCount: number;
  /** Sum of the expected revenue of its ACTIVE opportunities */
  openExpectedRevenue: number;
  lastRecordAt: string | null;
  isActive: boolean;
}

export type CrmCustomerSortBy = 'name' | 'opportunitiesCount' | 'expectedRevenue';

export interface PaginatedCrmCustomersResponse {
  data: CrmCustomerItemDto[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

export type CrmAnalysisDataset = 'pipeline' | 'leads' | 'forecast';
export type CrmLeadGenerationChannel = 'LEAD_MINING' | 'VISIT_RULE' | 'ORGANIC';
export type CrmAnalysisGroupBy =
  | 'stage' | 'salesperson' | 'team' | 'memberLevel' | 'leadGeneration'
  | 'source' | 'campaign' | 'tag' | 'country' | 'city'
  | 'lostReason' | 'month' | 'quarter' | 'year' | 'status' | 'priority';

export interface CrmAnalysisGroupDto {
  rowKey: string;
  rowLabel: string;
  colKey: string | null;
  colLabel: string | null;
  count: number;
  expectedRevenue: number;
  /** expectedRevenue x probability / 100, summed per record */
  weightedRevenue: number;
  wonCount: number;
  lostCount: number;
}

export interface CrmAnalysisReportDto {
  dataset: CrmAnalysisDataset;
  rowBy: CrmAnalysisGroupBy;
  colBy: CrmAnalysisGroupBy | null;
  groups: CrmAnalysisGroupDto[];
}

export type CrmActivitiesAnalysisGroupBy = 'type' | 'user' | 'state' | 'month';

export interface CrmActivitiesAnalysisGroupDto {
  rowKey: string;
  rowLabel: string;
  colKey: string | null;
  colLabel: string | null;
  count: number;
  doneCount: number;
  overdueCount: number;
}

export interface CrmActivitiesAnalysisReportDto {
  rowBy: CrmActivitiesAnalysisGroupBy;
  colBy: CrmActivitiesAnalysisGroupBy | null;
  groups: CrmActivitiesAnalysisGroupDto[];
}

// Configuration: recurring plans, activity plans, settings

export interface CrmRecurringPlanDto {
  id: string;
  companyId: string;
  name: string;
  numberOfMonths: number;
  sequence: number;
  isActive: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCrmRecurringPlanDto {
  name: string;
  numberOfMonths: number;
  sequence?: number;
  isActive?: boolean;
}

export type UpdateCrmRecurringPlanDto = Partial<CreateCrmRecurringPlanDto>;

export type CrmPlanResponsibleType = 'ON_DEMAND' | 'SALESPERSON' | 'OTHER';
export type CrmPlanDelayUnit = 'DAYS' | 'WEEKS' | 'MONTHS';
export type CrmPlanDelayFrom = 'PLAN_DATE' | 'PREVIOUS_ACTIVITY' | 'BEFORE_PLAN_DATE' | 'AFTER_PLAN_DATE';

export interface CrmActivityPlanTemplateDto {
  id: string;
  sequence: number;
  activityTypeId: string;
  activityTypeName: string;
  summary: string | null;
  note: string | null;
  responsibleType: CrmPlanResponsibleType;
  responsibleUserId: string | null;
  responsibleUserName: string | null;
  delayCount: number;
  delayUnit: CrmPlanDelayUnit;
  delayFrom: CrmPlanDelayFrom;
  nextActivityIds?: string[];
}

export interface CrmActivityPlanDto {
  id: string;
  companyId: string;
  companyName?: string | null;
  name: string;
  resModel: string;
  isActive: boolean;
  version: number;
  templates: CrmActivityPlanTemplateDto[];
  createdAt: string;
  updatedAt: string;
}

export interface CrmActivityPlanTemplateInput {
  sequence?: number;
  activityTypeId: string;
  summary?: string | null;
  note?: string | null;
  responsibleType?: CrmPlanResponsibleType;
  responsibleUserId?: string | null;
  delayCount?: number;
  delayUnit?: CrmPlanDelayUnit;
  delayFrom?: CrmPlanDelayFrom;
  nextActivityIds?: string[];
}

export interface CreateCrmActivityPlanDto {
  name: string;
  resModel?: string;
  isActive?: boolean;
  templates?: CrmActivityPlanTemplateInput[];
}

/** templates, when sent, replace the whole list */
export type UpdateCrmActivityPlanDto = Partial<CreateCrmActivityPlanDto>;

export interface LaunchCrmActivityPlanDto {
  planId: string;
  /** Plan date (ISO); defaults to today */
  date?: string;
}

export type CrmAssignmentMode = 'MANUAL' | 'AUTO';
export type CrmAssignmentIntervalUnit = 'MINUTES' | 'HOURS' | 'DAYS' | 'WEEKS';

export interface CrmSettingsDto {
  useLeads: boolean;
  useRecurringRevenues: boolean;
  multiTeamMembership: boolean;
  enableMemberLevels: boolean;
  partnershipLabel: string;
  ruleBasedAssignmentEnabled: boolean;
  assignmentMode: CrmAssignmentMode;
  /** The scheduled lead assignment (every schedulerIntervalMinutes) processes this company */
  scheduledAssignmentEnabled: boolean;
  assignmentIntervalNumber: number;
  assignmentIntervalUnit: CrmAssignmentIntervalUnit;
  /** Days over which assigned leads count against a salesperson's monthly limit */
  assignmentWindowDays: number;
  lastAssignmentRunAt: string | null;
  leadMiningEnabled: boolean;
  visitsToLeadsEnabled: boolean;
  /** Read only: server-wide interval of the scheduler (CRM_ASSIGNMENT_INTERVAL_MINUTES, 0 = off) */
  schedulerIntervalMinutes: number;
  version: number;
  updatedAt: string | null;
}

export interface UpdateCrmSettingsDto {
  useLeads?: boolean;
  useRecurringRevenues?: boolean;
  multiTeamMembership?: boolean;
  enableMemberLevels?: boolean;
  partnershipLabel?: string;
  ruleBasedAssignmentEnabled?: boolean;
  assignmentMode?: CrmAssignmentMode;
  scheduledAssignmentEnabled?: boolean;
  assignmentIntervalNumber?: number;
  assignmentIntervalUnit?: CrmAssignmentIntervalUnit;
  assignmentWindowDays?: number;
  leadMiningEnabled?: boolean;
  visitsToLeadsEnabled?: boolean;
}

export type CrmDomainField =
  | 'probability'
  | 'expectedRevenue'
  | 'priority'
  | 'city'
  | 'province'
  | 'country'
  | 'source'
  | 'tagId'
  | 'email'
  | 'phone';

export type CrmDomainOperator = '=' | '!=' | '>=' | '<=' | '>' | '<' | 'contains' | 'set' | 'not_set';

export interface CrmDomainConditionDto {
  field: CrmDomainField;
  operator: CrmDomainOperator;
  value?: string | number | null;
}

export interface CrmDomainExpressionDto {
  match: 'AND' | 'OR';
  rules: CrmDomainConditionDto[];
}

export interface CrmMemberLevelDto {
  id: string;
  companyId: string;
  name: string;
  sequence: number;
  levelWeight: number;
  defaultPriceListId: string | null;
  defaultPriceListName: string | null;
  description: string | null;
  partnersCount: number;
  membersCount: number;
  isActive: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCrmMemberLevelDto {
  name: string;
  sequence?: number;
  levelWeight?: number;
  defaultPriceListId?: string | null;
  description?: string | null;
  isActive?: boolean;
}

export type UpdateCrmMemberLevelDto = Partial<CreateCrmMemberLevelDto>;

export type CrmMiningState = 'DRAFT' | 'DONE' | 'ERROR';
export type CrmMiningSearchType = 'COMPANIES' | 'PEOPLE';
export type CrmContactFilterType = 'ROLE' | 'SENIORITY';

export interface CrmLeadMiningRequestDto {
  id: string;
  companyId: string;
  name: string;
  state: CrmMiningState;
  leadNumber: number;
  searchType: CrmMiningSearchType;
  leadType: CrmRecordType;
  countries: string[];
  states: string[];
  industries: string[];
  filterOnSize: boolean;
  companySizeMin: number;
  companySizeMax: number;
  contactNumber: number;
  contactFilterType: CrmContactFilterType;
  preferredRole: string | null;
  otherRoles: string[];
  seniority: string | null;
  teamId: string | null;
  teamName: string | null;
  ownerId: string | null;
  ownerName: string | null;
  tagIds: string[];
  tags: Array<{ id: string; name: string; colorHex: string | null }>;
  generatedCount: number;
  errorType: string | null;
  errorMessage: string | null;
  executedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCrmLeadMiningRequestDto {
  leadNumber: number;
  searchType?: CrmMiningSearchType;
  leadType?: CrmRecordType;
  countries?: string[];
  states?: string[];
  industries?: string[];
  filterOnSize?: boolean;
  companySizeMin?: number;
  companySizeMax?: number;
  contactNumber?: number;
  contactFilterType?: CrmContactFilterType;
  preferredRole?: string | null;
  otherRoles?: string[];
  seniority?: string | null;
  teamId?: string | null;
  ownerId?: string | null;
  tagIds?: string[];
  submitNow?: boolean;
}

export type UpdateCrmLeadMiningRequestDto = Partial<CreateCrmLeadMiningRequestDto>;

export interface CrmVisitRuleDto {
  id: string;
  companyId: string;
  name: string;
  isActive: boolean;
  sequence: number;
  leadFor: CrmMiningSearchType;
  countries: string[];
  states: string[];
  urlRegex: string | null;
  industries: string[];
  filterOnSize: boolean;
  companySizeMin: number;
  companySizeMax: number;
  contactFilterType: CrmContactFilterType;
  preferredRole: string | null;
  otherRoles: string[];
  seniority: string | null;
  extraContacts: number;
  leadType: CrmRecordType;
  suffix: string | null;
  teamId: string | null;
  teamName: string | null;
  ownerId: string | null;
  ownerName: string | null;
  tagIds: string[];
  tags: Array<{ id: string; name: string; colorHex: string | null }>;
  priority: CrmPriority;
  priorityStars: number;
  leadCount: number;
  opportunityCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCrmVisitRuleDto {
  name: string;
  isActive?: boolean;
  sequence?: number;
  leadFor?: CrmMiningSearchType;
  countries?: string[];
  states?: string[];
  urlRegex?: string | null;
  industries?: string[];
  filterOnSize?: boolean;
  companySizeMin?: number;
  companySizeMax?: number;
  contactFilterType?: CrmContactFilterType;
  preferredRole?: string | null;
  otherRoles?: string[];
  seniority?: string | null;
  extraContacts?: number;
  leadType?: CrmRecordType;
  suffix?: string | null;
  teamId?: string | null;
  ownerId?: string | null;
  tagIds?: string[];
  priority?: CrmPriority;
  priorityStars?: number;
}

export type UpdateCrmVisitRuleDto = Partial<CreateCrmVisitRuleDto>;

export interface EvaluateCrmVisitInputDto {
  url: string;
  country?: string | null;
  state?: string | null;
  industry?: string | null;
  companySize?: number | null;
  companyName?: string | null;
  contactName?: string | null;
  contactRole?: string | null;
  email?: string | null;
  phone?: string | null;
  ipAddress?: string | null;
  dryRun?: boolean;
}

export interface EvaluateCrmVisitResultDto {
  matched: boolean;
  matchedRuleId: string | null;
  matchedRuleName: string | null;
  createdRecordId: string | null;
  createdRecordTitle: string | null;
  createdRecordType: CrmRecordType | null;
  deduplicatedExistingId: string | null;
  evaluations: Array<{
    ruleId: string;
    ruleName: string;
    sequence: number;
    matched: boolean;
    reason: string;
  }>;
}
