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
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProjectsController = exports.ProjectsActiveGuard = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const module_active_guard_1 = require("../../core/modules/module-active.guard");
const company_users_1 = require("../../core/modules/company-users");
const projects_service_1 = require("./projects.service");
const projects_dto_1 = require("./dto/projects.dto");
exports.ProjectsActiveGuard = (0, module_active_guard_1.ModuleActiveGuard)('service-projects', 'Service Projects');
const uuid = new common_1.ParseUUIDPipe();
let ProjectsController = class ProjectsController {
    projects;
    prisma;
    constructor(projects, prisma) {
        this.projects = projects;
        this.prisma = prisma;
    }
    list(user, q) {
        return this.projects.list((0, module_active_guard_1.moduleActor)(user), q);
    }
    create(user, dto) {
        return this.projects.save((0, module_active_guard_1.moduleActor)(user), null, dto);
    }
    myTasks(user, q) {
        return this.projects.tasks((0, module_active_guard_1.moduleActor)(user), null, q);
    }
    task(user, id) {
        return this.projects.task((0, module_active_guard_1.moduleActor)(user), id);
    }
    updateTask(user, id, dto) {
        return this.projects.saveTask((0, module_active_guard_1.moduleActor)(user), null, id, dto);
    }
    moveTask(user, id, dto) {
        return this.projects.moveTask((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    timeEntries(user, q) {
        return this.projects.timeEntries((0, module_active_guard_1.moduleActor)(user), q);
    }
    timeStatus(user, id, dto) {
        return this.projects.setTimeStatus((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    updateMilestone(user, id, dto) {
        return this.projects.updateMilestone((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    users(user) {
        const a = (0, module_active_guard_1.moduleActor)(user);
        return (0, company_users_1.companyUsers)(this.prisma, a.tenantId, a.companyId);
    }
    forContact(user, id) {
        return this.projects.forContact((0, module_active_guard_1.moduleActor)(user), id);
    }
    get(user, id) {
        return this.projects.get((0, module_active_guard_1.moduleActor)(user), id);
    }
    update(user, id, dto) {
        return this.projects.save((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    addMilestone(user, id, dto) {
        return this.projects.addMilestone((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    tasks(user, id, q) {
        return this.projects.tasks((0, module_active_guard_1.moduleActor)(user), id, q);
    }
    createTask(user, id, dto) {
        return this.projects.saveTask((0, module_active_guard_1.moduleActor)(user), id, null, dto);
    }
    logTime(user, id, dto) {
        return this.projects.logTime((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
};
exports.ProjectsController = ProjectsController;
__decorate([
    (0, common_1.Get)(),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, projects_dto_1.QueryProjectsDto]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "list", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, projects_dto_1.ProjectDto]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "create", null);
__decorate([
    (0, common_1.Get)('tasks'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, projects_dto_1.QueryTasksDto]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "myTasks", null);
__decorate([
    (0, common_1.Get)('tasks/:taskId'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('taskId', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "task", null);
__decorate([
    (0, common_1.Put)('tasks/:taskId'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.tasks.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('taskId', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, projects_dto_1.TaskDto]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "updateTask", null);
__decorate([
    (0, common_1.Post)('tasks/:taskId/move'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.tasks.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('taskId', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, projects_dto_1.MoveTaskDto]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "moveTask", null);
__decorate([
    (0, common_1.Get)('time-entries'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, projects_dto_1.QueryTimeEntriesDto]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "timeEntries", null);
__decorate([
    (0, common_1.Post)('time-entries/:entryId/status'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.time.approve'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('entryId', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, projects_dto_1.TimeEntryStatusDto]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "timeStatus", null);
__decorate([
    (0, common_1.Put)('milestones/:milestoneId'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('milestoneId', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, projects_dto_1.MilestoneDto]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "updateMilestone", null);
__decorate([
    (0, common_1.Get)('users'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "users", null);
__decorate([
    (0, common_1.Get)('integrations/contacts/:contactId'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('contactId', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "forContact", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "get", null);
__decorate([
    (0, common_1.Put)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, projects_dto_1.ProjectDto]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "update", null);
__decorate([
    (0, common_1.Post)(':id/milestones'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, projects_dto_1.MilestoneDto]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "addMilestone", null);
__decorate([
    (0, common_1.Get)(':id/tasks'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, projects_dto_1.QueryTasksDto]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "tasks", null);
__decorate([
    (0, common_1.Post)(':id/tasks'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, projects_dto_1.TaskDto]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "createTask", null);
__decorate([
    (0, common_1.Post)(':id/time-entries'),
    (0, require_permissions_decorator_1.RequirePermissions)('projects.time.log'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, projects_dto_1.TimeEntryDto]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "logTime", null);
exports.ProjectsController = ProjectsController = __decorate([
    (0, common_1.Controller)('projects'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, exports.ProjectsActiveGuard),
    __metadata("design:paramtypes", [projects_service_1.ProjectsService,
        prisma_service_1.PrismaService])
], ProjectsController);
//# sourceMappingURL=projects.controller.js.map