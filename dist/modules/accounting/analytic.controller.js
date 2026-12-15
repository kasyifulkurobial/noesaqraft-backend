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
exports.AnalyticController = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const accounting_controller_1 = require("./accounting.controller");
const analytic_service_1 = require("./analytic.service");
const follow_ups_service_1 = require("./follow-ups.service");
const analytic_dto_1 = require("./dto/analytic.dto");
function actor(user) {
    if (!user?.activeCompanyId)
        throw new common_1.BadRequestException('No active company was found in your session.');
    return { tenantId: user.tenantId, companyId: user.activeCompanyId, userId: user.id ?? null };
}
const uuid = new common_1.ParseUUIDPipe();
let AnalyticController = class AnalyticController {
    analytic;
    followUps;
    constructor(analytic, followUps) {
        this.analytic = analytic;
        this.followUps = followUps;
    }
    plans(user, includeArchived) {
        return this.analytic.listPlans(actor(user), includeArchived === 'true');
    }
    createPlan(user, dto) {
        return this.analytic.createPlan(actor(user), dto);
    }
    updatePlan(user, id, dto) {
        return this.analytic.updatePlan(actor(user), id, dto);
    }
    accounts(user, q) {
        return this.analytic.listAccounts(actor(user), q);
    }
    createAccount(user, dto) {
        return this.analytic.createAccount(actor(user), dto);
    }
    updateAccount(user, id, dto) {
        return this.analytic.updateAccount(actor(user), id, dto);
    }
    report(user, q) {
        return this.analytic.report(actor(user), q);
    }
    followUpList(user, q) {
        return this.followUps.list(actor(user), q.search);
    }
    levels(user) {
        return this.followUps.listLevels(actor(user));
    }
    updateLevel(user, id, dto) {
        return this.followUps.updateLevel(actor(user), id, dto);
    }
    async letter(user, partnerId, q, res) {
        const { buffer, filename } = await this.followUps.letter(actor(user), partnerId, q.levelId);
        res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`, 'Content-Length': buffer.length });
        res.end(buffer);
    }
    logs(user, q) {
        return this.followUps.logs(actor(user), q.partnerId);
    }
    send(user, partnerId, dto) {
        return this.followUps.send(actor(user), partnerId, dto);
    }
};
exports.AnalyticController = AnalyticController;
__decorate([
    (0, common_1.Get)('analytic/plans'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('includeArchived')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AnalyticController.prototype, "plans", null);
__decorate([
    (0, common_1.Post)('analytic/plans'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.analytic.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, analytic_dto_1.CreateAnalyticPlanDto]),
    __metadata("design:returntype", void 0)
], AnalyticController.prototype, "createPlan", null);
__decorate([
    (0, common_1.Put)('analytic/plans/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.analytic.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, analytic_dto_1.UpdateAnalyticPlanDto]),
    __metadata("design:returntype", void 0)
], AnalyticController.prototype, "updatePlan", null);
__decorate([
    (0, common_1.Get)('analytic/accounts'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, analytic_dto_1.QueryAnalyticAccountsDto]),
    __metadata("design:returntype", void 0)
], AnalyticController.prototype, "accounts", null);
__decorate([
    (0, common_1.Post)('analytic/accounts'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.analytic.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, analytic_dto_1.CreateAnalyticAccountDto]),
    __metadata("design:returntype", void 0)
], AnalyticController.prototype, "createAccount", null);
__decorate([
    (0, common_1.Put)('analytic/accounts/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.analytic.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, analytic_dto_1.UpdateAnalyticAccountDto]),
    __metadata("design:returntype", void 0)
], AnalyticController.prototype, "updateAccount", null);
__decorate([
    (0, common_1.Get)('analytic/report'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, analytic_dto_1.QueryAnalyticReportDto]),
    __metadata("design:returntype", void 0)
], AnalyticController.prototype, "report", null);
__decorate([
    (0, common_1.Get)('follow-ups'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, analytic_dto_1.QueryFollowUpsDto]),
    __metadata("design:returntype", void 0)
], AnalyticController.prototype, "followUpList", null);
__decorate([
    (0, common_1.Get)('follow-ups/levels'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AnalyticController.prototype, "levels", null);
__decorate([
    (0, common_1.Put)('follow-ups/levels/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.followups.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, analytic_dto_1.UpdateDunningLevelDto]),
    __metadata("design:returntype", void 0)
], AnalyticController.prototype, "updateLevel", null);
__decorate([
    (0, common_1.Get)('follow-ups/:partnerId/letter'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('partnerId', uuid)),
    __param(2, (0, common_1.Query)()),
    __param(3, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, analytic_dto_1.QueryFollowUpLetterDto, Object]),
    __metadata("design:returntype", Promise)
], AnalyticController.prototype, "letter", null);
__decorate([
    (0, common_1.Get)('follow-ups/log'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, analytic_dto_1.QueryFollowUpLogDto]),
    __metadata("design:returntype", void 0)
], AnalyticController.prototype, "logs", null);
__decorate([
    (0, common_1.Post)('follow-ups/:partnerId/send'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.followups.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('partnerId', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, analytic_dto_1.SendFollowUpDto]),
    __metadata("design:returntype", void 0)
], AnalyticController.prototype, "send", null);
exports.AnalyticController = AnalyticController = __decorate([
    (0, common_1.Controller)('accounting'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, accounting_controller_1.AccountingActiveGuard),
    __metadata("design:paramtypes", [analytic_service_1.AnalyticService,
        follow_ups_service_1.FollowUpsService])
], AnalyticController);
//# sourceMappingURL=analytic.controller.js.map