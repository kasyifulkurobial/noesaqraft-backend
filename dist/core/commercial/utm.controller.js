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
exports.UtmController = void 0;
const authenticated_decorator_1 = require("../auth/decorators/authenticated.decorator");
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../auth/guards/auth.guard");
const permissions_guard_1 = require("../auth/guards/permissions.guard");
const require_permissions_decorator_1 = require("../auth/decorators/require-permissions.decorator");
const current_user_decorator_1 = require("../auth/decorators/current-user.decorator");
const utm_service_1 = require("./utm.service");
const actorOf = (u) => ({
    tenantId: u.tenantId,
    companyId: u.activeCompanyId,
    userId: u.id,
});
let UtmController = class UtmController {
    service;
    constructor(service) {
        this.service = service;
    }
    listCampaigns(user, inc) {
        return this.service.listCampaigns(actorOf(user), inc === 'true' || inc === '1');
    }
    createCampaign(user, dto) {
        return this.service.createCampaign(actorOf(user), dto);
    }
    listMediums(user, inc) {
        return this.service.listMediums(actorOf(user), inc === 'true' || inc === '1');
    }
    createMedium(user, dto) {
        return this.service.createMedium(actorOf(user), dto);
    }
    listSources(user, inc) {
        return this.service.listSources(actorOf(user), inc === 'true' || inc === '1');
    }
    createSource(user, dto) {
        return this.service.createSource(actorOf(user), dto);
    }
};
exports.UtmController = UtmController;
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Get)('campaigns'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('includeInactive')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], UtmController.prototype, "listCampaigns", null);
__decorate([
    (0, common_1.Post)('campaigns'),
    (0, require_permissions_decorator_1.RequireAnyPermission)('sales.manage', 'crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], UtmController.prototype, "createCampaign", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Get)('mediums'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('includeInactive')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], UtmController.prototype, "listMediums", null);
__decorate([
    (0, common_1.Post)('mediums'),
    (0, require_permissions_decorator_1.RequireAnyPermission)('sales.manage', 'crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], UtmController.prototype, "createMedium", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Get)('sources'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('includeInactive')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], UtmController.prototype, "listSources", null);
__decorate([
    (0, common_1.Post)('sources'),
    (0, require_permissions_decorator_1.RequireAnyPermission)('sales.manage', 'crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], UtmController.prototype, "createSource", null);
exports.UtmController = UtmController = __decorate([
    (0, common_1.Controller)('utm'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard),
    __metadata("design:paramtypes", [utm_service_1.UtmService])
], UtmController);
//# sourceMappingURL=utm.controller.js.map