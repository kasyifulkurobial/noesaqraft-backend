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
exports.CrmConfigController = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const crm_config_service_1 = require("./crm-config.service");
const crm_config_dto_1 = require("./dto/crm-config.dto");
let CrmConfigController = class CrmConfigController {
    config;
    constructor(config) {
        this.config = config;
    }
    companyOf(user) {
        const companyId = user?.activeCompanyId || user?.companyId;
        if (!companyId)
            throw new common_1.BadRequestException('No active company found in your session');
        return companyId;
    }
    listRecurring(user, q) {
        return this.config.listRecurringPlans(user.tenantId, this.companyOf(user), q);
    }
    createRecurring(user, dto) {
        return this.config.createRecurringPlan(user.tenantId, this.companyOf(user), user.userId, dto);
    }
    updateRecurring(user, id, dto) {
        return this.config.updateRecurringPlan(user.tenantId, this.companyOf(user), user.userId, id, dto);
    }
    deleteRecurring(user, id) {
        return this.config.deleteRecurringPlan(user.tenantId, this.companyOf(user), user.userId, id);
    }
    listPlans(user, q) {
        return this.config.listActivityPlans(user.tenantId, this.companyOf(user), q);
    }
    createPlan(user, dto) {
        return this.config.createActivityPlan(user.tenantId, this.companyOf(user), user.userId, dto);
    }
    getPlan(user, id) {
        return this.config.getActivityPlan(user.tenantId, this.companyOf(user), id);
    }
    updatePlan(user, id, dto) {
        return this.config.updateActivityPlan(user.tenantId, this.companyOf(user), user.userId, id, dto);
    }
    deletePlan(user, id) {
        return this.config.deleteActivityPlan(user.tenantId, this.companyOf(user), user.userId, id);
    }
    launchOnLead(user, id, dto) {
        return this.config.launchPlan(user.tenantId, this.companyOf(user), user.userId, 'LEAD', id, dto.planId, dto.date);
    }
    launchOnOpportunity(user, id, dto) {
        return this.config.launchPlan(user.tenantId, this.companyOf(user), user.userId, 'OPPORTUNITY', id, dto.planId, dto.date);
    }
    getSettings(user) {
        return this.config.getSettings(user.tenantId, this.companyOf(user));
    }
    updateSettings(user, dto) {
        return this.config.updateSettings(user.tenantId, this.companyOf(user), user.userId, dto);
    }
};
exports.CrmConfigController = CrmConfigController;
__decorate([
    (0, common_1.Get)('recurring-plans'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_config_dto_1.QueryCrmPlansDto]),
    __metadata("design:returntype", void 0)
], CrmConfigController.prototype, "listRecurring", null);
__decorate([
    (0, common_1.Post)('recurring-plans'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_config_dto_1.CreateRecurringPlanDto]),
    __metadata("design:returntype", void 0)
], CrmConfigController.prototype, "createRecurring", null);
__decorate([
    (0, common_1.Put)('recurring-plans/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, crm_config_dto_1.UpdateRecurringPlanDto]),
    __metadata("design:returntype", void 0)
], CrmConfigController.prototype, "updateRecurring", null);
__decorate([
    (0, common_1.Delete)('recurring-plans/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], CrmConfigController.prototype, "deleteRecurring", null);
__decorate([
    (0, common_1.Get)('activity-plans'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_config_dto_1.QueryCrmPlansDto]),
    __metadata("design:returntype", void 0)
], CrmConfigController.prototype, "listPlans", null);
__decorate([
    (0, common_1.Post)('activity-plans'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_config_dto_1.CreateActivityPlanDto]),
    __metadata("design:returntype", void 0)
], CrmConfigController.prototype, "createPlan", null);
__decorate([
    (0, common_1.Get)('activity-plans/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], CrmConfigController.prototype, "getPlan", null);
__decorate([
    (0, common_1.Put)('activity-plans/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, crm_config_dto_1.UpdateActivityPlanDto]),
    __metadata("design:returntype", void 0)
], CrmConfigController.prototype, "updatePlan", null);
__decorate([
    (0, common_1.Delete)('activity-plans/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], CrmConfigController.prototype, "deletePlan", null);
__decorate([
    (0, common_1.Post)('leads/:id/launch-plan'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, crm_config_dto_1.LaunchActivityPlanDto]),
    __metadata("design:returntype", void 0)
], CrmConfigController.prototype, "launchOnLead", null);
__decorate([
    (0, common_1.Post)('opportunities/:id/launch-plan'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, crm_config_dto_1.LaunchActivityPlanDto]),
    __metadata("design:returntype", void 0)
], CrmConfigController.prototype, "launchOnOpportunity", null);
__decorate([
    (0, common_1.Get)('settings'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CrmConfigController.prototype, "getSettings", null);
__decorate([
    (0, common_1.Put)('settings'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_config_dto_1.UpdateCrmSettingsBodyDto]),
    __metadata("design:returntype", void 0)
], CrmConfigController.prototype, "updateSettings", null);
exports.CrmConfigController = CrmConfigController = __decorate([
    (0, common_1.Controller)('crm'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard),
    __metadata("design:paramtypes", [crm_config_service_1.CrmConfigService])
], CrmConfigController);
//# sourceMappingURL=crm-config.controller.js.map