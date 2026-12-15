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
exports.CrmReportsController = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const crm_reports_service_1 = require("./crm-reports.service");
const crm_reports_dto_1 = require("./dto/crm-reports.dto");
let CrmReportsController = class CrmReportsController {
    reports;
    constructor(reports) {
        this.reports = reports;
    }
    companyOf(user) {
        const companyId = user?.activeCompanyId || user?.companyId;
        if (!companyId)
            throw new common_1.BadRequestException('No active company found in your session');
        return companyId;
    }
    analysis(user, query) {
        return this.reports.analysis(user.tenantId, this.companyOf(user), query);
    }
    activitiesAnalysis(user, query) {
        return this.reports.activitiesAnalysis(user.tenantId, this.companyOf(user), query);
    }
};
exports.CrmReportsController = CrmReportsController;
__decorate([
    (0, common_1.Get)('analysis'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_reports_dto_1.CrmAnalysisQueryDto]),
    __metadata("design:returntype", void 0)
], CrmReportsController.prototype, "analysis", null);
__decorate([
    (0, common_1.Get)('activities-analysis'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_reports_dto_1.CrmActivitiesAnalysisQueryDto]),
    __metadata("design:returntype", void 0)
], CrmReportsController.prototype, "activitiesAnalysis", null);
exports.CrmReportsController = CrmReportsController = __decorate([
    (0, common_1.Controller)('crm/reports'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard),
    __metadata("design:paramtypes", [crm_reports_service_1.CrmReportsService])
], CrmReportsController);
//# sourceMappingURL=crm-reports.controller.js.map