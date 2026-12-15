import { AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import { ActivitiesService } from './activities.service';
import type { CreateActivityTypeDto, UpdateActivityTypeDto, CreateRecordActivityDto, UpdateRecordActivityDto, MarkActivityDoneDto, ActivityStatus } from '@nusa-erp/core-manifest';
export declare class ActivitiesController {
    private readonly service;
    constructor(service: ActivitiesService);
    listTypes(user: AuthenticatedRequestUser, includeInactive?: string): Promise<import("@nusa-erp/core-manifest").ActivityTypeDto[]>;
    getType(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").ActivityTypeDto>;
    createType(user: AuthenticatedRequestUser, dto: CreateActivityTypeDto): Promise<import("@nusa-erp/core-manifest").ActivityTypeDto>;
    updateType(user: AuthenticatedRequestUser, id: string, dto: UpdateActivityTypeDto): Promise<import("@nusa-erp/core-manifest").ActivityTypeDto>;
    deleteType(user: AuthenticatedRequestUser, id: string): Promise<{
        success: boolean;
    }>;
    getSummary(user: AuthenticatedRequestUser, myOnly?: string): Promise<import("@nusa-erp/core-manifest").ActivitySummaryDto>;
    listActivities(user: AuthenticatedRequestUser, documentType?: string, documentId?: string, assignedToId?: string, status?: ActivityStatus, myOnly?: string): Promise<import("@nusa-erp/core-manifest").RecordActivityDto[]>;
    createActivity(user: AuthenticatedRequestUser, dto: CreateRecordActivityDto): Promise<import("@nusa-erp/core-manifest").RecordActivityDto>;
    updateActivity(user: AuthenticatedRequestUser, id: string, dto: UpdateRecordActivityDto): Promise<import("@nusa-erp/core-manifest").RecordActivityDto>;
    markDone(user: AuthenticatedRequestUser, id: string, dto: MarkActivityDoneDto): Promise<{
        activity: import("@nusa-erp/core-manifest").RecordActivityDto;
        nextActivityType?: import("@nusa-erp/core-manifest").ActivityTypeDto | null;
    }>;
    cancelActivity(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").RecordActivityDto>;
}
