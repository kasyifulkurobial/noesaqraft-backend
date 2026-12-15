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
exports.ModulesController = void 0;
const authenticated_decorator_1 = require("../auth/decorators/authenticated.decorator");
const common_1 = require("@nestjs/common");
const modules_service_1 = require("./modules.service");
const auth_guard_1 = require("../auth/guards/auth.guard");
const permissions_guard_1 = require("../auth/guards/permissions.guard");
const current_user_decorator_1 = require("../auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../auth/decorators/require-permissions.decorator");
let ModulesController = class ModulesController {
    modulesService;
    constructor(modulesService) {
        this.modulesService = modulesService;
    }
    assertTenantAdmin(user) {
        if (!user.roles?.includes('system-admin')) {
            throw new common_1.ForbiddenException('Installing, disabling or enabling a module changes it for every company of the tenant: only a system administrator can do that');
        }
    }
    async getCatalog(user) {
        return this.modulesService.getCatalog(user.tenantId);
    }
    async getInstalledModules(user) {
        return this.modulesService.getInstalledModules(user.tenantId);
    }
    async getNavigation(user) {
        const isSystemAdmin = user.roles.includes('system-admin');
        return this.modulesService.getNavigationForUser(user.tenantId, user.permissions, isSystemAdmin);
    }
    async getModuleDetail(user, id) {
        return this.modulesService.getModule(user.tenantId, id);
    }
    async getPlan(user, id) {
        this.assertTenantAdmin(user);
        return this.modulesService.getInstallationPlan(user.tenantId, id);
    }
    async install(user, id) {
        this.assertTenantAdmin(user);
        return this.modulesService.installModule(user.tenantId, id, user.userId);
    }
    async disable(user, id) {
        this.assertTenantAdmin(user);
        return this.modulesService.disableModule(user.tenantId, id, user.userId);
    }
    async enable(user, id) {
        this.assertTenantAdmin(user);
        return this.modulesService.enableModule(user.tenantId, id, user.userId);
    }
};
exports.ModulesController = ModulesController;
__decorate([
    (0, common_1.Get)(),
    (0, require_permissions_decorator_1.RequirePermissions)('modules.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], ModulesController.prototype, "getCatalog", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Get)('installed'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], ModulesController.prototype, "getInstalledModules", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Get)('navigation'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], ModulesController.prototype, "getNavigation", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('modules.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], ModulesController.prototype, "getModuleDetail", null);
__decorate([
    (0, common_1.Post)(':id/plan'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, require_permissions_decorator_1.RequirePermissions)('modules.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], ModulesController.prototype, "getPlan", null);
__decorate([
    (0, common_1.Post)(':id/install'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, require_permissions_decorator_1.RequirePermissions)('modules.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], ModulesController.prototype, "install", null);
__decorate([
    (0, common_1.Post)(':id/disable'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, require_permissions_decorator_1.RequirePermissions)('modules.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], ModulesController.prototype, "disable", null);
__decorate([
    (0, common_1.Post)(':id/enable'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, require_permissions_decorator_1.RequirePermissions)('modules.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], ModulesController.prototype, "enable", null);
exports.ModulesController = ModulesController = __decorate([
    (0, common_1.Controller)('modules'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard),
    __metadata("design:paramtypes", [modules_service_1.ModulesService])
], ModulesController);
//# sourceMappingURL=modules.controller.js.map