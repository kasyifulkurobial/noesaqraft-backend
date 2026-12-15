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
exports.ActivitiesController = void 0;
const authenticated_decorator_1 = require("../auth/decorators/authenticated.decorator");
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../auth/guards/auth.guard");
const permissions_guard_1 = require("../auth/guards/permissions.guard");
const require_permissions_decorator_1 = require("../auth/decorators/require-permissions.decorator");
const current_user_decorator_1 = require("../auth/decorators/current-user.decorator");
const activities_service_1 = require("./activities.service");
const actorOf = (u) => ({
    tenantId: u.tenantId,
    companyId: u.activeCompanyId,
    userId: u.id,
    permissions: u.permissions,
    isSystemAdmin: u.roles.includes('system-admin'),
});
let ActivitiesController = class ActivitiesController {
    service;
    constructor(service) {
        this.service = service;
    }
    listTypes(user, includeInactive) {
        return this.service.listActivityTypes(actorOf(user), includeInactive === 'true' || includeInactive === '1');
    }
    getType(user, id) {
        return this.service.getActivityType(actorOf(user), id);
    }
    createType(user, dto) {
        return this.service.createActivityType(actorOf(user), dto);
    }
    updateType(user, id, dto) {
        return this.service.updateActivityType(actorOf(user), id, dto);
    }
    deleteType(user, id) {
        return this.service.deleteActivityType(actorOf(user), id);
    }
    getSummary(user, myOnly) {
        return this.service.getActivitySummary(actorOf(user), myOnly === 'true' || myOnly === '1' || myOnly === undefined);
    }
    listActivities(user, documentType, documentId, assignedToId, status, myOnly) {
        return this.service.listActivities(actorOf(user), {
            documentType,
            documentId,
            assignedToId,
            status,
            myOnly: myOnly === 'true' || myOnly === '1',
        });
    }
    createActivity(user, dto) {
        return this.service.createActivity(actorOf(user), dto);
    }
    updateActivity(user, id, dto) {
        return this.service.updateActivity(actorOf(user), id, dto);
    }
    markDone(user, id, dto) {
        return this.service.markActivityDone(actorOf(user), id, dto);
    }
    cancelActivity(user, id) {
        return this.service.cancelActivity(actorOf(user), id);
    }
};
exports.ActivitiesController = ActivitiesController;
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Get)('types'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('includeInactive')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ActivitiesController.prototype, "listTypes", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Get)('types/:id'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ActivitiesController.prototype, "getType", null);
__decorate([
    (0, common_1.Post)('types'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], ActivitiesController.prototype, "createType", null);
__decorate([
    (0, common_1.Patch)('types/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", void 0)
], ActivitiesController.prototype, "updateType", null);
__decorate([
    (0, common_1.Delete)('types/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ActivitiesController.prototype, "deleteType", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Get)('summary'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('myOnly')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ActivitiesController.prototype, "getSummary", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Get)(),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('documentType')),
    __param(2, (0, common_1.Query)('documentId')),
    __param(3, (0, common_1.Query)('assignedToId')),
    __param(4, (0, common_1.Query)('status')),
    __param(5, (0, common_1.Query)('myOnly')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String, String, String]),
    __metadata("design:returntype", void 0)
], ActivitiesController.prototype, "listActivities", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Post)(),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], ActivitiesController.prototype, "createActivity", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Patch)(':id'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", void 0)
], ActivitiesController.prototype, "updateActivity", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Post)(':id/mark-done'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", void 0)
], ActivitiesController.prototype, "markDone", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Post)(':id/cancel'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ActivitiesController.prototype, "cancelActivity", null);
exports.ActivitiesController = ActivitiesController = __decorate([
    (0, common_1.Controller)('activities'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard),
    __metadata("design:paramtypes", [activities_service_1.ActivitiesService])
], ActivitiesController);
//# sourceMappingURL=activities.controller.js.map