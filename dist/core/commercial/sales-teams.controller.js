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
exports.SalesTeamsController = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../auth/guards/auth.guard");
const permissions_guard_1 = require("../auth/guards/permissions.guard");
const require_permissions_decorator_1 = require("../auth/decorators/require-permissions.decorator");
const current_user_decorator_1 = require("../auth/decorators/current-user.decorator");
const sales_teams_service_1 = require("./sales-teams.service");
const actorOf = (u) => ({
    tenantId: u.tenantId,
    companyId: u.activeCompanyId,
    userId: u.id,
});
let SalesTeamsController = class SalesTeamsController {
    service;
    constructor(service) {
        this.service = service;
    }
    list(user, includeInactive) {
        return this.service.list(actorOf(user), includeInactive === 'true' || includeInactive === '1');
    }
    getCompanyUsers(user) {
        return this.service.getCompanyUsers(actorOf(user));
    }
    get(user, id) {
        return this.service.get(actorOf(user), id);
    }
    create(user, dto) {
        return this.service.create(actorOf(user), dto);
    }
    update(user, id, dto) {
        return this.service.update(actorOf(user), id, dto);
    }
    delete(user, id) {
        return this.service.delete(actorOf(user), id);
    }
};
exports.SalesTeamsController = SalesTeamsController;
__decorate([
    (0, common_1.Get)(),
    (0, require_permissions_decorator_1.RequireAnyPermission)('sales.read', 'crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('includeInactive')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], SalesTeamsController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('users'),
    (0, require_permissions_decorator_1.RequireAnyPermission)('sales.read', 'crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], SalesTeamsController.prototype, "getCompanyUsers", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, require_permissions_decorator_1.RequireAnyPermission)('sales.read', 'crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], SalesTeamsController.prototype, "get", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_permissions_decorator_1.RequireAnyPermission)('sales.manage', 'crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], SalesTeamsController.prototype, "create", null);
__decorate([
    (0, common_1.Patch)(':id'),
    (0, require_permissions_decorator_1.RequireAnyPermission)('sales.manage', 'crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", void 0)
], SalesTeamsController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, require_permissions_decorator_1.RequireAnyPermission)('sales.manage', 'crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], SalesTeamsController.prototype, "delete", null);
exports.SalesTeamsController = SalesTeamsController = __decorate([
    (0, common_1.Controller)('sales-teams'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard),
    __metadata("design:paramtypes", [sales_teams_service_1.SalesTeamsService])
], SalesTeamsController);
//# sourceMappingURL=sales-teams.controller.js.map