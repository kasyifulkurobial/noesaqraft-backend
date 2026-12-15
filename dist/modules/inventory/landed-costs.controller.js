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
exports.LandedCostsController = void 0;
const common_1 = require("@nestjs/common");
const cost_visibility_interceptor_1 = require("../../common/cost-visibility.interceptor");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const inventory_access_1 = require("./inventory-access");
const landed_costs_service_1 = require("./landed-costs.service");
const landed_costs_dto_1 = require("./dto/landed-costs.dto");
const uuid = new common_1.ParseUUIDPipe();
let LandedCostsController = class LandedCostsController {
    landedCosts;
    constructor(landedCosts) {
        this.landedCosts = landedCosts;
    }
    findAll(user, q) {
        return this.landedCosts.findAll((0, inventory_access_1.toActor)(user), q);
    }
    eligible(user, q) {
        return this.landedCosts.eligibleOperations((0, inventory_access_1.toActor)(user), q);
    }
    billStatus(user, invoiceId) {
        return this.landedCosts.billStatus((0, inventory_access_1.toActor)(user), invoiceId);
    }
    create(user, dto) {
        return this.landedCosts.create((0, inventory_access_1.toActor)(user), dto);
    }
    fromBill(user, invoiceId) {
        return this.landedCosts.createFromBill((0, inventory_access_1.toActor)(user), invoiceId);
    }
    get(user, id) {
        return this.landedCosts.get((0, inventory_access_1.toActor)(user), id);
    }
    update(user, id, dto) {
        return this.landedCosts.update((0, inventory_access_1.toActor)(user), id, dto);
    }
    async remove(user, id) {
        await this.landedCosts.remove((0, inventory_access_1.toActor)(user), id);
    }
    compute(user, id) {
        return this.landedCosts.compute((0, inventory_access_1.toActor)(user), id);
    }
    validate(user, id, dto) {
        return this.landedCosts.validate((0, inventory_access_1.toActor)(user), id, dto.version);
    }
    cancel(user, id, dto) {
        return this.landedCosts.cancel((0, inventory_access_1.toActor)(user), id, dto.version);
    }
};
exports.LandedCostsController = LandedCostsController;
__decorate([
    (0, common_1.Get)(),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, landed_costs_dto_1.QueryLandedCostsDto]),
    __metadata("design:returntype", void 0)
], LandedCostsController.prototype, "findAll", null);
__decorate([
    (0, common_1.Get)('eligible-operations'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, landed_costs_dto_1.QueryEligibleOperationsDto]),
    __metadata("design:returntype", void 0)
], LandedCostsController.prototype, "eligible", null);
__decorate([
    (0, common_1.Get)('bill-status/:invoiceId'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('invoiceId', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], LandedCostsController.prototype, "billStatus", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.landed-costs.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, landed_costs_dto_1.CreateLandedCostDto]),
    __metadata("design:returntype", void 0)
], LandedCostsController.prototype, "create", null);
__decorate([
    (0, common_1.Post)('from-bill/:invoiceId'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.landed-costs.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('invoiceId', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], LandedCostsController.prototype, "fromBill", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], LandedCostsController.prototype, "get", null);
__decorate([
    (0, common_1.Patch)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.landed-costs.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, landed_costs_dto_1.UpdateLandedCostDto]),
    __metadata("design:returntype", void 0)
], LandedCostsController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, common_1.HttpCode)(204),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.landed-costs.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], LandedCostsController.prototype, "remove", null);
__decorate([
    (0, common_1.Post)(':id/compute'),
    (0, common_1.HttpCode)(200),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.landed-costs.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], LandedCostsController.prototype, "compute", null);
__decorate([
    (0, common_1.Post)(':id/validate'),
    (0, common_1.HttpCode)(200),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.landed-costs.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, landed_costs_dto_1.LandedCostVersionDto]),
    __metadata("design:returntype", void 0)
], LandedCostsController.prototype, "validate", null);
__decorate([
    (0, common_1.Post)(':id/cancel'),
    (0, common_1.HttpCode)(200),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.landed-costs.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, landed_costs_dto_1.LandedCostVersionDto]),
    __metadata("design:returntype", void 0)
], LandedCostsController.prototype, "cancel", null);
exports.LandedCostsController = LandedCostsController = __decorate([
    (0, common_1.Controller)('inventory/landed-costs'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, inventory_access_1.InventoryActiveGuard),
    (0, common_1.UseInterceptors)(cost_visibility_interceptor_1.CostVisibilityInterceptor),
    (0, cost_visibility_interceptor_1.CostVisibility)({ keys: ['amountTotal', 'amount', 'formerCost', 'additionalCost', 'finalCost', 'value'], visibleTo: ['inventory.landed-costs.manage'] }),
    __metadata("design:paramtypes", [landed_costs_service_1.LandedCostsService])
], LandedCostsController);
//# sourceMappingURL=landed-costs.controller.js.map