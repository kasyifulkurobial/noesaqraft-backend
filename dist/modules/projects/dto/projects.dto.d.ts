declare const PROJECT_STATUSES: readonly ["DRAFT", "ACTIVE", "ON_HOLD", "COMPLETED", "CANCELLED"];
declare const TASK_STATUSES: readonly ["TODO", "IN_PROGRESS", "REVIEW", "DONE"];
declare const PRIORITIES: readonly ["LOW", "MEDIUM", "HIGH", "URGENT"];
export declare class ProjectDto {
    customerId: string;
    title: string;
    description?: string | null;
    status?: (typeof PROJECT_STATUSES)[number];
    startDate?: string | null;
    dueDate?: string | null;
    ownerId?: string | null;
    salesOrderId?: string | null;
    version?: number;
}
export declare class QueryProjectsDto {
    status?: (typeof PROJECT_STATUSES)[number];
    customerId?: string;
    search?: string;
    page?: number;
    limit?: number;
}
export declare class MilestoneDto {
    name: string;
    dueDate?: string | null;
    completed?: boolean;
}
export declare class TaskDto {
    title: string;
    description?: string | null;
    status?: (typeof TASK_STATUSES)[number];
    priority?: (typeof PRIORITIES)[number];
    assigneeId?: string | null;
    milestoneId?: string | null;
    dueDate?: string | null;
    version?: number;
}
export declare class MoveTaskDto {
    version: number;
    status: (typeof TASK_STATUSES)[number];
    sortOrder: number;
}
export declare class QueryTasksDto {
    status?: (typeof TASK_STATUSES)[number];
    assignee?: 'me';
}
export declare class TimeEntryDto {
    idempotencyKey: string;
    taskId?: string | null;
    date: string;
    minutes: number;
    description: string;
    billable: boolean;
}
export declare class TimeEntryStatusDto {
    version: number;
    status: 'APPROVED' | 'REJECTED';
}
export declare class QueryTimeEntriesDto {
    projectId?: string;
    user?: 'me';
    status?: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
    page?: number;
    limit?: number;
}
export {};
