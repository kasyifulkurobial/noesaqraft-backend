import { CrmRecordStatus, CrmPriority, CrmActivityType, CrmActivityStatus } from '@prisma/client';
export declare class CreateLeadDto {
    title: string;
    contactName?: string;
    email?: string;
    phone?: string;
    description?: string;
    source?: string;
    ownerId?: string;
    expectedRevenue?: number;
    probability?: number;
    priority?: CrmPriority;
    priorityStars?: number;
    contactTitle?: string;
    website?: string;
    street?: string;
    street2?: string;
    city?: string;
    province?: string;
    postalCode?: string;
    teamId?: string;
    tagIds?: string[];
    utmCampaignId?: string;
    utmMediumId?: string;
    utmSourceId?: string;
}
export declare class UpdateLeadDto {
    title?: string;
    contactName?: string;
    email?: string;
    phone?: string;
    description?: string;
    source?: string;
    ownerId?: string;
    expectedRevenue?: number;
    probability?: number;
    priority?: CrmPriority;
    priorityStars?: number;
    contactTitle?: string;
    website?: string;
    street?: string;
    street2?: string;
    city?: string;
    province?: string;
    postalCode?: string;
    teamId?: string;
    tagIds?: string[];
    utmCampaignId?: string;
    utmMediumId?: string;
    utmSourceId?: string;
    status?: CrmRecordStatus;
    version?: number;
}
export declare class ConvertLeadDto {
    contactId?: string;
    createNewContact?: boolean;
    newContactName?: string;
    stageId?: string;
    expectedRevenue?: number;
    probability?: number;
    expectedClosingDate?: string;
}
export declare class CreateOpportunityDto {
    title: string;
    contactId?: string;
    contactName?: string;
    email?: string;
    phone?: string;
    description?: string;
    source?: string;
    stageId?: string;
    ownerId?: string;
    expectedRevenue?: number;
    probability?: number;
    expectedClosingDate?: string;
    priority?: CrmPriority;
    priorityStars?: number;
    contactTitle?: string;
    website?: string;
    street?: string;
    street2?: string;
    city?: string;
    province?: string;
    postalCode?: string;
    teamId?: string;
    tagIds?: string[];
    utmCampaignId?: string;
    utmMediumId?: string;
    utmSourceId?: string;
}
export declare class UpdateOpportunityDto {
    title?: string;
    contactId?: string;
    contactName?: string;
    email?: string;
    phone?: string;
    description?: string;
    source?: string;
    stageId?: string;
    ownerId?: string;
    expectedRevenue?: number;
    probability?: number;
    expectedClosingDate?: string;
    priority?: CrmPriority;
    priorityStars?: number;
    contactTitle?: string;
    website?: string;
    street?: string;
    street2?: string;
    city?: string;
    province?: string;
    postalCode?: string;
    teamId?: string;
    tagIds?: string[];
    utmCampaignId?: string;
    utmMediumId?: string;
    utmSourceId?: string;
    status?: CrmRecordStatus;
    lostReason?: string;
    lostReasonId?: string;
    lostReasonDetail?: string;
    version?: number;
}
export declare class ChangeOpportunityStageDto {
    stageId: string;
}
export declare class OpportunityLostDto {
    lostReason?: string;
    lostReasonId?: string;
    lostReasonDetail?: string;
}
export declare class QueryCrmRecordDto {
    search?: string;
    status?: CrmRecordStatus;
    priority?: CrmPriority;
    priorityStars?: number;
    stageId?: string;
    ownerId?: string;
    teamId?: string;
    tagId?: string;
    myOnly?: boolean;
    source?: string;
    page?: number;
    limit?: number;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
}
export declare class CreateActivityDto {
    crmRecordId: string;
    type: CrmActivityType;
    title: string;
    description?: string;
    assignedToId?: string;
    dueAt: string;
}
export declare class UpdateActivityDto {
    type?: CrmActivityType;
    title?: string;
    description?: string;
    assignedToId?: string;
    dueAt?: string;
    status?: CrmActivityStatus;
    completedAt?: string;
}
export declare class QueryActivityDto {
    crmRecordId?: string;
    type?: CrmActivityType;
    status?: CrmActivityStatus;
    assignedToId?: string;
    isOverdue?: boolean;
    page?: number;
    limit?: number;
}
export declare class CreateStageDto {
    name: string;
    sequence?: number;
    isDefault?: boolean;
    isWonStage?: boolean;
    isFolded?: boolean;
    requirements?: string;
}
export declare class UpdateStageDto {
    name?: string;
    sequence?: number;
    isActive?: boolean;
    isDefault?: boolean;
    isWonStage?: boolean;
    isFolded?: boolean;
    requirements?: string;
}
export declare class CheckDuplicatesDto {
    email?: string;
    phone?: string;
    name?: string;
    excludeRecordId?: string;
}
export declare class QueryCrmCustomersDto {
    search?: string;
    page?: number;
    limit?: number;
    sortBy?: 'name' | 'opportunitiesCount' | 'expectedRevenue';
    sortOrder?: 'asc' | 'desc';
}
