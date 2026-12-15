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
exports.ReorderingRulesController = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const inventory_access_1 = require("./inventory-access");
const reordering_rules_service_1 = require("./reordering-rules.service");
const inventory_dto_1 = require("./dto/inventory.dto");
let ReorderingRulesController = class ReorderingRulesController {
    reorderingRulesService;
    constructor(reorderingRulesService) {
        this.reorderingRulesService = reorderingRulesService;
    }
    findAll(user, query) {
        return this.reorderingRulesService.findAll((0, inventory_access_1.toActor)(user), query);
    }
    create(user, dto) {
        return this.reorderingRulesService.create((0, inventory_access_1.toActor)(user), dto);
    }
    findById(user, id) {
        return this.reorderingRulesService.findById((0, inventory_access_1.toActor)(user), id);
    }
    update(user, id, dto) {
        return this.reorderingRulesService.update((0, inventory_access_1.toActor)(user), id, dto);
    }
    remove(user, id) {
        return this.reorderingRulesService.remove((0, inventory_access_1.toActor)(user), id);
    }
    getReplenishmentSuggestions(user) {
        return this.reorderingRulesService.getReplenishmentSuggestions((0, inventory_access_1.toActor)(user));
    }
    runReplenishment(user, dto) {
        return this.reorderingRulesService.runReplenishment((0, inventory_access_1.toActor)(user), dto);
    }
};
exports.ReorderingRulesController = ReorderingRulesController;
__decorate([
    (0, common_1.Get)('reordering-rules'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.QueryReorderingRulesDto]),
    __metadata("design:returntype", void 0)
], ReorderingRulesController.prototype, "findAll", null);
__decorate([
    (0, common_1.Post)('reordering-rules'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.warehouses.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.CreateReorderingRuleDto]),
    __metadata("design:returntype", void 0)
], ReorderingRulesController.prototype, "create", null);
__decorate([
    (0, common_1.Get)('reordering-rules/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReorderingRulesController.prototype, "findById", null);
__decorate([
    (0, common_1.Put)('reordering-rules/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.warehouses.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, inventory_dto_1.UpdateReorderingRuleDto]),
    __metadata("design:returntype", void 0)
], ReorderingRulesController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)('reordering-rules/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.warehouses.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ReorderingRulesController.prototype, "remove", null);
__decorate([
    (0, common_1.Get)('replenishment'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ReorderingRulesController.prototype, "getReplenishmentSuggestions", null);
__decorate([
    (0, common_1.Post)('replenishment/order'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.warehouses.manage', 'purchase.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.RunReplenishmentDto]),
    __metadata("design:returntype", void 0)
], ReorderingRulesController.prototype, "runReplenishment", null);
exports.ReorderingRulesController = ReorderingRulesController = __decorate([
    (0, common_1.Controller)('inventory'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, inventory_access_1.InventoryActiveGuard),
    __metadata("design:paramtypes", [reordering_rules_service_1.ReorderingRulesService])
], ReorderingRulesController);
//# sourceMappingURL=reordering-rules.controller.js.map