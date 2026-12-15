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
exports.LotsController = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const inventory_access_1 = require("./inventory-access");
const lots_service_1 = require("./lots.service");
const lot_fefo_service_1 = require("./lot-fefo.service");
const inventory_dto_1 = require("./dto/inventory.dto");
let LotsController = class LotsController {
    lotsService;
    fefo;
    constructor(lotsService, fefo) {
        this.lotsService = lotsService;
        this.fefo = fefo;
    }
    findAll(user, query) {
        return this.lotsService.findAll((0, inventory_access_1.toActor)(user), query);
    }
    suggest(user, query) {
        return this.fefo.suggest((0, inventory_access_1.toActor)(user), query);
    }
    async assignFefo(user, operationId) {
        const actor = (0, inventory_access_1.toActor)(user);
        (0, inventory_access_1.assertOperationPermission)(user, await this.fefo.operationType(actor, operationId), 'create');
        return this.fefo.assign(actor, operationId);
    }
    create(user, dto) {
        return this.lotsService.create((0, inventory_access_1.toActor)(user), dto);
    }
    findById(user, id) {
        return this.lotsService.findById((0, inventory_access_1.toActor)(user), id);
    }
    update(user, id, dto) {
        return this.lotsService.update((0, inventory_access_1.toActor)(user), id, dto);
    }
    getTraceability(user, id) {
        return this.lotsService.getTraceability((0, inventory_access_1.toActor)(user), id);
    }
};
exports.LotsController = LotsController;
__decorate([
    (0, common_1.Get)(),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.QueryLotsDto]),
    __metadata("design:returntype", void 0)
], LotsController.prototype, "findAll", null);
__decorate([
    (0, common_1.Get)('fefo'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.QueryFefoDto]),
    __metadata("design:returntype", void 0)
], LotsController.prototype, "suggest", null);
__decorate([
    (0, common_1.Post)('assign-fefo/:operationId'),
    (0, common_1.HttpCode)(200),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('operationId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], LotsController.prototype, "assignFefo", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.warehouses.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.CreateLotSerialDto]),
    __metadata("design:returntype", void 0)
], LotsController.prototype, "create", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], LotsController.prototype, "findById", null);
__decorate([
    (0, common_1.Patch)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.warehouses.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, inventory_dto_1.UpdateLotSerialDto]),
    __metadata("design:returntype", void 0)
], LotsController.prototype, "update", null);
__decorate([
    (0, common_1.Get)(':id/traceability'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], LotsController.prototype, "getTraceability", null);
exports.LotsController = LotsController = __decorate([
    (0, common_1.Controller)('inventory/lots'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, inventory_access_1.InventoryActiveGuard),
    __metadata("design:paramtypes", [lots_service_1.LotsService,
        lot_fefo_service_1.LotFefoService])
], LotsController);
//# sourceMappingURL=lots.controller.js.map