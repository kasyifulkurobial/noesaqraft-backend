import type { PageResult, ProjectDetailDto, ProjectListItemDto, ProjectTaskDto, TimeEntryDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { type ModuleActor } from '../../core/modules/module-active.guard';
import { MilestoneDto, MoveTaskDto, ProjectDto, QueryProjectsDto, QueryTasksDto, QueryTimeEntriesDto, TaskDto, TimeEntryDto as TimeEntryInput, TimeEntryStatusDto } from './dto/projects.dto';
export declare class ProjectsService {
    private readonly prisma;
    private readonly audit;
    constructor(prisma: PrismaService, audit: AuditService);
    private readonly listInclude;
    private toListItem;
    list(actor: ModuleActor, q: QueryProjectsDto): Promise<PageResult<ProjectListItemDto>>;
    get(actor: ModuleActor, id: string): Promise<ProjectDetailDto>;
    save(actor: ModuleActor, id: string | null, dto: ProjectDto): Promise<ProjectDetailDto>;
    addMilestone(actor: ModuleActor, projectId: string, dto: MilestoneDto): Promise<ProjectDetailDto>;
    updateMilestone(actor: ModuleActor, milestoneId: string, dto: MilestoneDto): Promise<ProjectDetailDto>;
    tasks(actor: ModuleActor, projectId: string | null, q: QueryTasksDto): Promise<ProjectTaskDto[]>;
    task(actor: ModuleActor, id: string): Promise<ProjectTaskDto>;
    saveTask(actor: ModuleActor, projectId: string | null, taskId: string | null, dto: TaskDto): Promise<ProjectTaskDto>;
    moveTask(actor: ModuleActor, id: string, dto: MoveTaskDto): Promise<ProjectTaskDto>;
    private readonly entryInclude;
    private toEntryDto;
    timeEntries(actor: ModuleActor, q: QueryTimeEntriesDto): Promise<PageResult<TimeEntryDto>>;
    logTime(actor: ModuleActor, projectId: string, dto: TimeEntryInput): Promise<TimeEntryDto>;
    setTimeStatus(actor: ModuleActor, id: string, dto: TimeEntryStatusDto): Promise<TimeEntryDto>;
    forContact(actor: ModuleActor, contactId: string): Promise<{
        count: number;
    }>;
    private project;
    private log;
}
