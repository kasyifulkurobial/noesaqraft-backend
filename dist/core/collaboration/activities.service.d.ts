import { PrismaService } from '../prisma/prisma.service';
import type { ActivityTypeDto, CreateActivityTypeDto, UpdateActivityTypeDto, RecordActivityDto, CreateRecordActivityDto, UpdateRecordActivityDto, MarkActivityDoneDto, ActivitySummaryDto, ActivityStatus } from '@nusa-erp/core-manifest';
export interface CollaborationActor {
    tenantId: string;
    companyId: string;
    userId: string;
    permissions?: string[];
    isSystemAdmin?: boolean;
}
export declare class ActivitiesService {
    private readonly prisma;
    private readonly logger;
    constructor(prisma: PrismaService);
    listActivityTypes(actor: CollaborationActor, includeInactive?: boolean): Promise<ActivityTypeDto[]>;
    getActivityType(actor: CollaborationActor, id: string): Promise<ActivityTypeDto>;
    createActivityType(actor: CollaborationActor, dto: CreateActivityTypeDto): Promise<ActivityTypeDto>;
    updateActivityType(actor: CollaborationActor, id: string, dto: UpdateActivityTypeDto): Promise<ActivityTypeDto>;
    deleteActivityType(actor: CollaborationActor, id: string): Promise<{
        success: boolean;
    }>;
    private seedDefaultTypes;
    private computeUrgency;
    listActivities(actor: CollaborationActor, query?: {
        documentType?: string;
        documentId?: string;
        assignedToId?: string;
        status?: ActivityStatus;
        myOnly?: boolean;
    }): Promise<RecordActivityDto[]>;
    getActivitySummary(actor: CollaborationActor, myOnly?: boolean): Promise<ActivitySummaryDto>;
    createActivity(actor: CollaborationActor, dto: CreateRecordActivityDto): Promise<RecordActivityDto>;
    updateActivity(actor: CollaborationActor, id: string, dto: UpdateRecordActivityDto): Promise<RecordActivityDto>;
    markActivityDone(actor: CollaborationActor, id: string, dto?: MarkActivityDoneDto): Promise<{
        activity: RecordActivityDto;
        nextActivityType?: ActivityTypeDto | null;
    }>;
    cancelActivity(actor: CollaborationActor, id: string): Promise<RecordActivityDto>;
}
