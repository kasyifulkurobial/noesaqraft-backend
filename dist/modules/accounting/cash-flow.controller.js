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
exports.CashFlowController = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const accounting_controller_1 = require("./accounting.controller");
const cash_flow_service_1 = require("./cash-flow.service");
const analytic_dto_1 = require("./dto/analytic.dto");
function actor(user) {
    if (!user?.activeCompanyId)
        throw new common_1.BadRequestException('No active company was found in your session.');
    return { tenantId: user.tenantId, companyId: user.activeCompanyId, userId: user.id ?? null };
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function journalIds(raw) {
    const ids = (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (ids.some((id) => !UUID.test(id)))
        throw new common_1.BadRequestException('Invalid journal id');
    return ids;
}
let CashFlowController = class CashFlowController {
    cashFlow;
    constructor(cashFlow) {
        this.cashFlow = cashFlow;
    }
    report(user, q) {
        return this.cashFlow.report(actor(user), { dateFrom: q.dateFrom, dateTo: q.dateTo, journalIds: journalIds(q.journalIds) });
    }
    async export(user, q, res) {
        const report = await this.cashFlow.report(actor(user), { dateFrom: q.dateFrom, dateTo: q.dateTo, journalIds: journalIds(q.journalIds) });
        const csv = this.cashFlow.toCsv(report);
        res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="cash-flow-${report.dateFrom}-${report.dateTo}.csv"` });
        res.end(csv);
    }
};
exports.CashFlowController = CashFlowController;
__decorate([
    (0, common_1.Get)(),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, analytic_dto_1.QueryCashFlowDto]),
    __metadata("design:returntype", void 0)
], CashFlowController.prototype, "report", null);
__decorate([
    (0, common_1.Get)('export'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __param(2, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, analytic_dto_1.QueryCashFlowDto, Object]),
    __metadata("design:returntype", Promise)
], CashFlowController.prototype, "export", null);
exports.CashFlowController = CashFlowController = __decorate([
    (0, common_1.Controller)('accounting/reports/cash-flow'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, accounting_controller_1.AccountingActiveGuard),
    __metadata("design:paramtypes", [cash_flow_service_1.CashFlowService])
], CashFlowController);
//# sourceMappingURL=cash-flow.controller.js.map