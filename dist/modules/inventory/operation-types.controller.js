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
exports.OperationTypesController = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const inventory_access_1 = require("./inventory-access");
const operation_types_service_1 = require("./operation-types.service");
const inventory_dto_1 = require("./dto/inventory.dto");
let OperationTypesController = class OperationTypesController {
    operationTypes;
    constructor(operationTypes) {
        this.operationTypes = operationTypes;
    }
    list(user, query) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.operationTypes.list(a.tenantId, a.companyId, query);
    }
    get(user, id) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.operationTypes.get(a.tenantId, a.companyId, id);
    }
    create(user, dto) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.operationTypes.create(a.tenantId, a.companyId, a.userId, dto);
    }
    update(user, id, dto) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.operationTypes.update(a.tenantId, a.companyId, a.userId, id, dto);
    }
};
exports.OperationTypesController = OperationTypesController;
__decorate([
    (0, common_1.Get)(),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.QueryOperationTypesDto]),
    __metadata("design:returntype", void 0)
], OperationTypesController.prototype, "list", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], OperationTypesController.prototype, "get", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.warehouses.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.CreateOperationTypeConfigDto]),
    __metadata("design:returntype", void 0)
], OperationTypesController.prototype, "create", null);
__decorate([
    (0, common_1.Put)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.warehouses.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, inventory_dto_1.UpdateOperationTypeConfigDto]),
    __metadata("design:returntype", void 0)
], OperationTypesController.prototype, "update", null);
exports.OperationTypesController = OperationTypesController = __decorate([
    (0, common_1.Controller)('inventory/operation-types'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, inventory_access_1.InventoryActiveGuard),
    __metadata("design:paramtypes", [operation_types_service_1.OperationTypesService])
], OperationTypesController);
//# sourceMappingURL=operation-types.controller.js.map