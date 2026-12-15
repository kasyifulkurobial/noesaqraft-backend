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
exports.SubscriptionsController = exports.SalesSubscriptionsActiveGuard = void 0;
const common_1 = require("@nestjs/common");
const subscriptions_service_1 = require("./subscriptions.service");
const subscriptions_dto_1 = require("./dto/subscriptions.dto");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const module_active_guard_1 = require("../../core/modules/module-active.guard");
exports.SalesSubscriptionsActiveGuard = (0, module_active_guard_1.ModuleActiveGuard)('sales', 'Sales');
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
let SubscriptionsController = class SubscriptionsController {
    subscriptionsService;
    constructor(subscriptionsService) {
        this.subscriptionsService = subscriptionsService;
    }
    getActiveCompanyId(user) {
        const companyId = user.activeCompanyId || user.companyId;
        if (!companyId) {
            throw new common_1.BadRequestException('Active company context is required');
        }
        return companyId;
    }
    async getPlans(user) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.getPlans(user.tenantId, companyId);
    }
    async createPlan(user, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.createPlan(user.tenantId, companyId, dto);
    }
    async updatePlan(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.updatePlan(user.tenantId, companyId, id, dto);
    }
    async deletePlan(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.deletePlan(user.tenantId, companyId, id);
    }
    async getCloseReasons(user) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.getCloseReasons(user.tenantId, companyId);
    }
    async createCloseReason(user, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.createCloseReason(user.tenantId, companyId, dto);
    }
    async updateCloseReason(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.updateCloseReason(user.tenantId, companyId, id, dto);
    }
    async deleteCloseReason(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.deleteCloseReason(user.tenantId, companyId, id);
    }
    async getKpis(user) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.getSubscriptionKpis(user.tenantId, companyId);
    }
    async findSubscriptions(user, query) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.findSubscriptions(user.tenantId, companyId, query);
    }
    async pauseSubscription(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.pauseSubscription(user.tenantId, companyId, id, user.userId);
    }
    async resumeSubscription(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.resumeSubscription(user.tenantId, companyId, id, user.userId);
    }
    async closeSubscription(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.closeSubscription(user.tenantId, companyId, id, dto, user.userId);
    }
    async renewSubscription(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.renewSubscription(user.tenantId, companyId, id, user.userId);
    }
    async updateSettings(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.subscriptionsService.updateSubscriptionSettings(user.tenantId, companyId, id, dto, user.userId);
    }
    async generateInvoice(user, id) {
        const companyId = this.getActiveCompanyId(user);
        const actor = {
            tenantId: user.tenantId,
            companyId,
            userId: user.userId,
            roles: user.roles || [],
            permissions: user.permissions || [],
        };
        return this.subscriptionsService.generateInvoice(user.tenantId, companyId, id, actor);
    }
    async processRecurring(user) {
        const companyId = this.getActiveCompanyId(user);
        const actor = {
            tenantId: user.tenantId,
            companyId,
            userId: user.userId,
            roles: user.roles || [],
            permissions: user.permissions || [],
        };
        return this.subscriptionsService.processDueSubscriptions(user.tenantId, companyId, actor);
    }
};
exports.SubscriptionsController = SubscriptionsController;
__decorate([
    (0, common_1.Get)('plans'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "getPlans", null);
__decorate([
    (0, common_1.Post)('plans'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, subscriptions_dto_1.CreateSubscriptionPlanDto]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "createPlan", null);
__decorate([
    (0, common_1.Patch)('plans/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, subscriptions_dto_1.UpdateSubscriptionPlanDto]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "updatePlan", null);
__decorate([
    (0, common_1.Delete)('plans/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "deletePlan", null);
__decorate([
    (0, common_1.Get)('close-reasons'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "getCloseReasons", null);
__decorate([
    (0, common_1.Post)('close-reasons'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, subscriptions_dto_1.CreateSubscriptionCloseReasonDto]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "createCloseReason", null);
__decorate([
    (0, common_1.Patch)('close-reasons/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, subscriptions_dto_1.UpdateSubscriptionCloseReasonDto]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "updateCloseReason", null);
__decorate([
    (0, common_1.Delete)('close-reasons/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "deleteCloseReason", null);
__decorate([
    (0, common_1.Get)('kpis'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "getKpis", null);
__decorate([
    (0, common_1.Get)(),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, subscriptions_dto_1.QuerySubscriptionsDto]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "findSubscriptions", null);
__decorate([
    (0, common_1.Post)(':id/pause'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "pauseSubscription", null);
__decorate([
    (0, common_1.Post)(':id/resume'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "resumeSubscription", null);
__decorate([
    (0, common_1.Post)(':id/close'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, subscriptions_dto_1.CloseSubscriptionDto]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "closeSubscription", null);
__decorate([
    (0, common_1.Post)(':id/renew'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "renewSubscription", null);
__decorate([
    (0, common_1.Patch)(':id/settings'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, subscriptions_dto_1.UpdateSubscriptionSettingsDto]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "updateSettings", null);
__decorate([
    (0, common_1.Post)(':id/generate-invoice'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "generateInvoice", null);
__decorate([
    (0, common_1.Post)('process-recurring'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], SubscriptionsController.prototype, "processRecurring", null);
exports.SubscriptionsController = SubscriptionsController = __decorate([
    (0, common_1.Controller)('sales/subscriptions'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, exports.SalesSubscriptionsActiveGuard),
    __metadata("design:paramtypes", [subscriptions_service_1.SubscriptionsService])
], SubscriptionsController);
//# sourceMappingURL=subscriptions.controller.js.map