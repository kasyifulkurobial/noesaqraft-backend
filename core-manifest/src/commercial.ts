/**
 * Commercial Foundations
 * Shared contracts for Sales Teams, Shared Tags, UTM Tracking, and CRM Lost Reasons.
 */

export interface SalesTeamMemberInputDto {
  userId: string;
  assignmentMax?: number;
  assignmentOptout?: boolean;
  assignmentDomain?: string | null;
  levelId?: string | null;
}

export interface SalesTeamMemberDto {
  id: string;
  userId: string;
  userName: string;
  userEmail?: string;
  assignmentMax?: number;
  assignmentOptout?: boolean;
  assignmentDomain?: string | null;
  levelId?: string | null;
  levelName?: string | null;
  levelWeight?: number | null;
  leadsAssignedMonth?: number;
  leadsAssignedDay?: number;
  createdAt: string;
}

export type SalesTeamAcceptEmailsFrom = 'EVERYONE' | 'PARTNERS' | 'FOLLOWERS' | 'EMPLOYEES';

export interface SalesTeamDomainPreviewDto {
  matchingUnassignedCount: number;
  matchingTotalCount: number;
  sampleRecords: Array<{
    id: string;
    title: string;
    recordType: 'LEAD' | 'OPPORTUNITY';
    city: string | null;
    source: string | null;
    probability: number;
    expectedRevenue: string;
  }>;
}

export interface SalesTeamDto {
  id: string;
  companyId: string;
  companyName?: string | null;
  name: string;
  leaderId: string | null;
  leaderName?: string | null;
  leaderEmail?: string | null;
  invoicingTarget: string; // Serialized Decimal string, e.g. "100000000.00"
  currencyCode: string;
  colorHex?: string | null;
  sequence: number;
  isActive: boolean;
  useOpportunities: boolean;
  useLeads: boolean;
  emailAlias: string | null;
  acceptEmailsFrom: SalesTeamAcceptEmailsFrom;
  assignmentEnabled?: boolean;
  assignmentAutoEnabled?: boolean;
  assignmentOptout?: boolean;
  assignmentDomain?: string | null;
  assignmentMax?: number;
  leadsAssignedMonthCount?: number;
  unassignedLeadCount?: number;
  matchingDomainCount?: number;
  leadsCount?: number;
  openOpportunitiesCount?: number;
  openOpportunitiesRevenue?: string;
  overdueOpportunitiesCount?: number;
  quotationsCount?: number;
  quotationsTotal?: string;
  ordersCount?: number;
  invoicedThisMonth?: string;
  memberCount?: number;
  members?: SalesTeamMemberDto[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateSalesTeamDto {
  name: string;
  leaderId?: string | null;
  invoicingTarget?: number | string;
  colorHex?: string | null;
  sequence?: number;
  isActive?: boolean;
  useOpportunities?: boolean;
  useLeads?: boolean;
  emailAlias?: string | null;
  acceptEmailsFrom?: SalesTeamAcceptEmailsFrom;
  assignmentEnabled?: boolean;
  assignmentOptout?: boolean;
  assignmentDomain?: string | null;
  assignmentMax?: number;
  memberIds?: string[];
  memberConfigs?: SalesTeamMemberInputDto[];
}

export interface UpdateSalesTeamDto extends Partial<CreateSalesTeamDto> {}

export interface TagDto {
  id: string;
  companyId: string;
  name: string;
  colorHex: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateTagDto {
  name: string;
  colorHex?: string | null;
}

export interface UpdateTagDto {
  name?: string;
  colorHex?: string | null;
}

export interface UtmCampaignDto {
  id: string;
  companyId: string;
  name: string;
  responsibleId?: string | null;
  responsibleName?: string | null;
  stage: string;
  tags: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UtmMediumDto {
  id: string;
  companyId: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UtmSourceDto {
  id: string;
  companyId: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateUtmDto {
  name: string;
  isActive?: boolean;
  responsibleId?: string | null;
  stage?: string;
  tags?: string[];
}

export interface UpdateUtmDto {
  name?: string;
  isActive?: boolean;
  responsibleId?: string | null;
  stage?: string;
  tags?: string[];
}

export interface CrmLostReasonDto {
  id: string;
  companyId: string;
  name: string;
  sequence: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCrmLostReasonDto {
  name: string;
  sequence?: number;
  isActive?: boolean;
}

export interface UpdateCrmLostReasonDto extends Partial<CreateCrmLostReasonDto> {}
