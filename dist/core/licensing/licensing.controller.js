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
exports.LicensingController = void 0;
const authenticated_decorator_1 = require("../auth/decorators/authenticated.decorator");
const common_1 = require("@nestjs/common");
const throttler_1 = require("@nestjs/throttler");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const auth_guard_1 = require("../auth/guards/auth.guard");
const permissions_guard_1 = require("../auth/guards/permissions.guard");
const require_permissions_decorator_1 = require("../auth/decorators/require-permissions.decorator");
const current_user_decorator_1 = require("../auth/decorators/current-user.decorator");
const licensing_service_1 = require("./licensing.service");
const license_dto_1 = require("./dto/license.dto");
const MUTATION_THROTTLE = { default: { limit: 30, ttl: 60_000 } };
function actorOf(user, req) {
    return { userId: user.id, tenantId: user.tenantId, ipAddress: req.ip ?? null, userAgent: req.headers['user-agent'] ?? null };
}
let LicensingController = class LicensingController {
    licensing;
    constructor(licensing) {
        this.licensing = licensing;
    }
    entitlements() {
        return this.licensing.entitlements();
    }
    status(user) {
        return this.licensing.status(user.tenantId);
    }
    deployment(user) {
        return this.licensing.deployment(user.tenantId);
    }
    usage() {
        return this.licensing.usage();
    }
    history(user, q) {
        return this.licensing.history(user.tenantId, q.page, q.pageSize, q.action);
    }
    verify(dto) {
        return this.licensing.verify(dto.license);
    }
    activate(user, dto, req) {
        return this.licensing.install(actorOf(user, req), dto.license, 'activate');
    }
    renew(user, dto, req) {
        return this.licensing.install(actorOf(user, req), dto.license, 'renew');
    }
};
exports.LicensingController = LicensingController;
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Get)('entitlements'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], LicensingController.prototype, "entitlements", null);
__decorate([
    (0, common_1.Get)('status'),
    (0, require_permissions_decorator_1.RequirePermissions)(core_manifest_1.CORE_PERMISSIONS.LICENSING_READ),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], LicensingController.prototype, "status", null);
__decorate([
    (0, common_1.Get)('deployment'),
    (0, require_permissions_decorator_1.RequirePermissions)(core_manifest_1.CORE_PERMISSIONS.LICENSING_READ),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], LicensingController.prototype, "deployment", null);
__decorate([
    (0, common_1.Get)('usage'),
    (0, require_permissions_decorator_1.RequirePermissions)(core_manifest_1.CORE_PERMISSIONS.LICENSING_READ),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], LicensingController.prototype, "usage", null);
__decorate([
    (0, common_1.Get)('history'),
    (0, require_permissions_decorator_1.RequirePermissions)(core_manifest_1.CORE_PERMISSIONS.LICENSING_READ),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, license_dto_1.LicenseHistoryQueryDto]),
    __metadata("design:returntype", void 0)
], LicensingController.prototype, "history", null);
__decorate([
    (0, common_1.Post)('verify'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, common_1.UseGuards)(throttler_1.ThrottlerGuard),
    (0, throttler_1.Throttle)(MUTATION_THROTTLE),
    (0, require_permissions_decorator_1.RequirePermissions)(core_manifest_1.CORE_PERMISSIONS.LICENSING_MANAGE),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [license_dto_1.LicenseArtifactDto]),
    __metadata("design:returntype", void 0)
], LicensingController.prototype, "verify", null);
__decorate([
    (0, common_1.Post)('activate'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, common_1.UseGuards)(throttler_1.ThrottlerGuard),
    (0, throttler_1.Throttle)(MUTATION_THROTTLE),
    (0, require_permissions_decorator_1.RequirePermissions)(core_manifest_1.CORE_PERMISSIONS.LICENSING_MANAGE),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, license_dto_1.LicenseArtifactDto, Object]),
    __metadata("design:returntype", void 0)
], LicensingController.prototype, "activate", null);
__decorate([
    (0, common_1.Post)('renew'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, common_1.UseGuards)(throttler_1.ThrottlerGuard),
    (0, throttler_1.Throttle)(MUTATION_THROTTLE),
    (0, require_permissions_decorator_1.RequirePermissions)(core_manifest_1.CORE_PERMISSIONS.LICENSING_MANAGE),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, license_dto_1.LicenseArtifactDto, Object]),
    __metadata("design:returntype", void 0)
], LicensingController.prototype, "renew", null);
exports.LicensingController = LicensingController = __decorate([
    (0, common_1.Controller)('licensing'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard),
    __metadata("design:paramtypes", [licensing_service_1.LicensingService])
], LicensingController);
//# sourceMappingURL=licensing.controller.js.map