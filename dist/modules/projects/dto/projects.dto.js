"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.QueryTimeEntriesDto = exports.TimeEntryStatusDto = exports.TimeEntryDto = exports.QueryTasksDto = exports.MoveTaskDto = exports.TaskDto = exports.MilestoneDto = exports.QueryProjectsDto = exports.ProjectDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const toInt = ({ value }) => (value === undefined || value === '' ? undefined : parseInt(String(value), 10));
const PROJECT_STATUSES = ['DRAFT', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED'];
const TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE'];
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
class ProjectDto {
    customerId;
    title;
    description;
    status;
    startDate;
    dueDate;
    ownerId;
    salesOrderId;
    version;
}
exports.ProjectDto = ProjectDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Select a customer' }),
    __metadata("design:type", String)
], ProjectDto.prototype, "customerId", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(3, { message: 'The project title must be at least 3 characters' }),
    (0, class_validator_1.MaxLength)(200),
    __metadata("design:type", String)
], ProjectDto.prototype, "title", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(5000),
    __metadata("design:type", Object)
], ProjectDto.prototype, "description", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(PROJECT_STATUSES),
    __metadata("design:type", Object)
], ProjectDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", Object)
], ProjectDto.prototype, "startDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", Object)
], ProjectDto.prototype, "dueDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], ProjectDto.prototype, "ownerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], ProjectDto.prototype, "salesOrderId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], ProjectDto.prototype, "version", void 0);
class QueryProjectsDto {
    status;
    customerId;
    search;
    page;
    limit;
}
exports.QueryProjectsDto = QueryProjectsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(PROJECT_STATUSES),
    __metadata("design:type", Object)
], QueryProjectsDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryProjectsDto.prototype, "customerId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryProjectsDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryProjectsDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], QueryProjectsDto.prototype, "limit", void 0);
class MilestoneDto {
    name;
    dueDate;
    completed;
}
exports.MilestoneDto = MilestoneDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(200),
    __metadata("design:type", String)
], MilestoneDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", Object)
], MilestoneDto.prototype, "dueDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], MilestoneDto.prototype, "completed", void 0);
class TaskDto {
    title;
    description;
    status;
    priority;
    assigneeId;
    milestoneId;
    dueDate;
    version;
}
exports.TaskDto = TaskDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2, { message: 'The task title must be at least 2 characters' }),
    (0, class_validator_1.MaxLength)(200),
    __metadata("design:type", String)
], TaskDto.prototype, "title", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(5000),
    __metadata("design:type", Object)
], TaskDto.prototype, "description", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(TASK_STATUSES),
    __metadata("design:type", Object)
], TaskDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(PRIORITIES),
    __metadata("design:type", Object)
], TaskDto.prototype, "priority", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], TaskDto.prototype, "assigneeId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], TaskDto.prototype, "milestoneId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)(),
    __metadata("design:type", Object)
], TaskDto.prototype, "dueDate", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], TaskDto.prototype, "version", void 0);
class MoveTaskDto {
    version;
    status;
    sortOrder;
}
exports.MoveTaskDto = MoveTaskDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], MoveTaskDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsIn)(TASK_STATUSES),
    __metadata("design:type", Object)
], MoveTaskDto.prototype, "status", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], MoveTaskDto.prototype, "sortOrder", void 0);
class QueryTasksDto {
    status;
    assignee;
}
exports.QueryTasksDto = QueryTasksDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(TASK_STATUSES),
    __metadata("design:type", Object)
], QueryTasksDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['me']),
    __metadata("design:type", String)
], QueryTasksDto.prototype, "assignee", void 0);
class TimeEntryDto {
    idempotencyKey;
    taskId;
    date;
    minutes;
    description;
    billable;
}
exports.TimeEntryDto = TimeEntryDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], TimeEntryDto.prototype, "idempotencyKey", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], TimeEntryDto.prototype, "taskId", void 0);
__decorate([
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid date' }),
    __metadata("design:type", String)
], TimeEntryDto.prototype, "date", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ message: 'Duration in minutes (whole number)' }),
    (0, class_validator_1.Min)(1, { message: 'Duration must be at least 1 minute' }),
    (0, class_validator_1.Max)(1440, { message: 'Duration must be at most 24 hours' }),
    __metadata("design:type", Number)
], TimeEntryDto.prototype, "minutes", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(3, { message: 'The description must be at least 3 characters' }),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", String)
], TimeEntryDto.prototype, "description", void 0);
__decorate([
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], TimeEntryDto.prototype, "billable", void 0);
class TimeEntryStatusDto {
    version;
    status;
}
exports.TimeEntryStatusDto = TimeEntryStatusDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], TimeEntryStatusDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsIn)(['APPROVED', 'REJECTED']),
    __metadata("design:type", String)
], TimeEntryStatusDto.prototype, "status", void 0);
class QueryTimeEntriesDto {
    projectId;
    user;
    status;
    page;
    limit;
}
exports.QueryTimeEntriesDto = QueryTimeEntriesDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryTimeEntriesDto.prototype, "projectId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['me']),
    __metadata("design:type", String)
], QueryTimeEntriesDto.prototype, "user", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED']),
    __metadata("design:type", String)
], QueryTimeEntriesDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryTimeEntriesDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(200),
    __metadata("design:type", Number)
], QueryTimeEntriesDto.prototype, "limit", void 0);
//# sourceMappingURL=projects.dto.js.map