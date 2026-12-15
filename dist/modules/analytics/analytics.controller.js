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
exports.AnalyticsController = void 0;
const common_1 = require("@nestjs/common");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const module_active_guard_1 = require("../../core/modules/module-active.guard");
const feature_entitlement_guard_1 = require("../../core/licensing/feature-entitlement.guard");
const analytics_service_1 = require("./analytics.service");
const AnalyticsActiveGuard = (0, module_active_guard_1.ModuleActiveGuard)('analytics', 'Advanced Analytics');
let AnalyticsController = class AnalyticsController {
    analytics;
    constructor(analytics) {
        this.analytics = analytics;
    }
    overview(user) {
        return this.analytics.overview((0, module_active_guard_1.moduleActor)(user));
    }
    forecast(user) {
        return this.analytics.forecast((0, module_active_guard_1.moduleActor)(user));
    }
};
exports.AnalyticsController = AnalyticsController;
__decorate([
    (0, common_1.Get)('overview'),
    (0, require_permissions_decorator_1.RequirePermissions)('analytics.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AnalyticsController.prototype, "overview", null);
__decorate([
    (0, common_1.Get)('forecast'),
    (0, common_1.UseGuards)((0, feature_entitlement_guard_1.FeatureEntitlementGuard)(core_manifest_1.LICENSED_FEATURES.ANALYTICS_FORECASTS)),
    (0, require_permissions_decorator_1.RequirePermissions)('analytics.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AnalyticsController.prototype, "forecast", null);
exports.AnalyticsController = AnalyticsController = __decorate([
    (0, common_1.Controller)('analytics'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, AnalyticsActiveGuard),
    __metadata("design:paramtypes", [analytics_service_1.AnalyticsService])
], AnalyticsController);
//# sourceMappingURL=analytics.controller.js.map