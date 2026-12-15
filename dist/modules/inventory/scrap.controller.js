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
exports.ScrapController = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const inventory_access_1 = require("./inventory-access");
const scrap_service_1 = require("./scrap.service");
const inventory_dto_1 = require("./dto/inventory.dto");
let ScrapController = class ScrapController {
    scrapService;
    constructor(scrapService) {
        this.scrapService = scrapService;
    }
    findAll(user, query) {
        return this.scrapService.findAll((0, inventory_access_1.toActor)(user), query);
    }
    create(user, dto) {
        return this.scrapService.create((0, inventory_access_1.toActor)(user), dto);
    }
    findById(user, id) {
        return this.scrapService.findById((0, inventory_access_1.toActor)(user), id);
    }
    validate(user, id, dto) {
        return this.scrapService.validate((0, inventory_access_1.toActor)(user), id, dto);
    }
    cancel(user, id) {
        return this.scrapService.cancel((0, inventory_access_1.toActor)(user), id);
    }
    async remove(user, id) {
        await this.scrapService.remove((0, inventory_access_1.toActor)(user), id);
    }
};
exports.ScrapController = ScrapController;
__decorate([
    (0, common_1.Get)(),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.QueryScrapOrdersDto]),
    __metadata("design:returntype", void 0)
], ScrapController.prototype, "findAll", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.adjustments.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.CreateScrapOrderDto]),
    __metadata("design:returntype", void 0)
], ScrapController.prototype, "create", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ScrapController.prototype, "findById", null);
__decorate([
    (0, common_1.Post)(':id/validate'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.adjustments.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, inventory_dto_1.ValidateScrapOrderDto]),
    __metadata("design:returntype", void 0)
], ScrapController.prototype, "validate", null);
__decorate([
    (0, common_1.Post)(':id/cancel'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.adjustments.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ScrapController.prototype, "cancel", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, common_1.HttpCode)(204),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.adjustments.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], ScrapController.prototype, "remove", null);
exports.ScrapController = ScrapController = __decorate([
    (0, common_1.Controller)('inventory/scraps'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, inventory_access_1.InventoryActiveGuard),
    (0, common_1.UseInterceptors)(inventory_access_1.CostVisibilityInterceptor),
    __metadata("design:paramtypes", [scrap_service_1.ScrapService])
], ScrapController);
//# sourceMappingURL=scrap.controller.js.map