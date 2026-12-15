import { PrismaService } from '../../core/prisma/prisma.service';
import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { ProjectsService } from './projects.service';
import { MilestoneDto, MoveTaskDto, ProjectDto, QueryProjectsDto, QueryTasksDto, QueryTimeEntriesDto, TaskDto, TimeEntryDto, TimeEntryStatusDto } from './dto/projects.dto';
export declare const ProjectsActiveGuard: import("@nestjs/common").Type<import("@nestjs/common").CanActivate>;
type User = AuthenticatedRequestUser;
export declare class ProjectsController {
    private readonly projects;
    private readonly prisma;
    constructor(projects: ProjectsService, prisma: PrismaService);
    list(user: User, q: QueryProjectsDto): Promise<import("@nusa-erp/core-manifest").PageResult<import("@nusa-erp/core-manifest").ProjectListItemDto>>;
    create(user: User, dto: ProjectDto): Promise<import("@nusa-erp/core-manifest").ProjectDetailDto>;
    myTasks(user: User, q: QueryTasksDto): Promise<import("@nusa-erp/core-manifest").ProjectTaskDto[]>;
    task(user: User, id: string): Promise<import("@nusa-erp/core-manifest").ProjectTaskDto>;
    updateTask(user: User, id: string, dto: TaskDto): Promise<import("@nusa-erp/core-manifest").ProjectTaskDto>;
    moveTask(user: User, id: string, dto: MoveTaskDto): Promise<import("@nusa-erp/core-manifest").ProjectTaskDto>;
    timeEntries(user: User, q: QueryTimeEntriesDto): Promise<import("@nusa-erp/core-manifest").PageResult<import("@nusa-erp/core-manifest").TimeEntryDto>>;
    timeStatus(user: User, id: string, dto: TimeEntryStatusDto): Promise<import("@nusa-erp/core-manifest").TimeEntryDto>;
    updateMilestone(user: User, id: string, dto: MilestoneDto): Promise<import("@nusa-erp/core-manifest").ProjectDetailDto>;
    users(user: User): Promise<import("@nusa-erp/core-manifest").CompanyUserDto[]>;
    forContact(user: User, id: string): Promise<{
        count: number;
    }>;
    get(user: User, id: string): Promise<import("@nusa-erp/core-manifest").ProjectDetailDto>;
    update(user: User, id: string, dto: ProjectDto): Promise<import("@nusa-erp/core-manifest").ProjectDetailDto>;
    addMilestone(user: User, id: string, dto: MilestoneDto): Promise<import("@nusa-erp/core-manifest").ProjectDetailDto>;
    tasks(user: User, id: string, q: QueryTasksDto): Promise<import("@nusa-erp/core-manifest").ProjectTaskDto[]>;
    createTask(user: User, id: string, dto: TaskDto): Promise<import("@nusa-erp/core-manifest").ProjectTaskDto>;
    logTime(user: User, id: string, dto: TimeEntryDto): Promise<import("@nusa-erp/core-manifest").TimeEntryDto>;
}
export {};
