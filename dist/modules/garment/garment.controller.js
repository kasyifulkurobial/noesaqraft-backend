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
exports.GarmentController = exports.GarmentActiveGuard = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const module_active_guard_1 = require("../../core/modules/module-active.guard");
const company_users_1 = require("../../core/modules/company-users");
const garment_service_1 = require("./garment.service");
const garment_dto_1 = require("./dto/garment.dto");
exports.GarmentActiveGuard = (0, module_active_guard_1.ModuleActiveGuard)('garment', 'Garment');
const uuid = new common_1.ParseUUIDPipe();
let GarmentController = class GarmentController {
    garment;
    prisma;
    constructor(garment, prisma) {
        this.garment = garment;
        this.prisma = prisma;
    }
    models(user) {
        return this.garment.models((0, module_active_guard_1.moduleActor)(user));
    }
    model(user, id) {
        return this.garment.model((0, module_active_guard_1.moduleActor)(user), id);
    }
    createModel(user, dto) {
        return this.garment.createModel((0, module_active_guard_1.moduleActor)(user), dto);
    }
    matrixOrder(user, id, dto) {
        return this.garment.createMatrixOrder((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    workOrders(user, q) {
        return this.garment.workOrders((0, module_active_guard_1.moduleActor)(user), q);
    }
    workOrder(user, id) {
        return this.garment.workOrder((0, module_active_guard_1.moduleActor)(user), id);
    }
    createWorkOrder(user, dto) {
        return this.garment.createWorkOrder((0, module_active_guard_1.moduleActor)(user), dto);
    }
    status(user, id, dto) {
        return this.garment.setStatus((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    progress(user, id, dto) {
        return this.garment.progress((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    users(user) {
        const a = (0, module_active_guard_1.moduleActor)(user);
        return (0, company_users_1.companyUsers)(this.prisma, a.tenantId, a.companyId);
    }
    forSalesOrder(user, id) {
        return this.garment.forSalesOrder((0, module_active_guard_1.moduleActor)(user), id);
    }
};
exports.GarmentController = GarmentController;
__decorate([
    (0, common_1.Get)('models'),
    (0, require_permissions_decorator_1.RequirePermissions)('garment.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], GarmentController.prototype, "models", null);
__decorate([
    (0, common_1.Get)('models/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('garment.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], GarmentController.prototype, "model", null);
__decorate([
    (0, common_1.Post)('models'),
    (0, require_permissions_decorator_1.RequirePermissions)('garment.models.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, garment_dto_1.GarmentModelDto]),
    __metadata("design:returntype", void 0)
], GarmentController.prototype, "createModel", null);
__decorate([
    (0, common_1.Post)('models/:id/sales-orders'),
    (0, require_permissions_decorator_1.RequirePermissions)('garment.orders.create', 'sales.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, garment_dto_1.MatrixOrderDto]),
    __metadata("design:returntype", void 0)
], GarmentController.prototype, "matrixOrder", null);
__decorate([
    (0, common_1.Get)('work-orders'),
    (0, require_permissions_decorator_1.RequirePermissions)('garment.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, garment_dto_1.QueryWorkOrdersDto]),
    __metadata("design:returntype", void 0)
], GarmentController.prototype, "workOrders", null);
__decorate([
    (0, common_1.Get)('work-orders/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('garment.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], GarmentController.prototype, "workOrder", null);
__decorate([
    (0, common_1.Post)('work-orders'),
    (0, require_permissions_decorator_1.RequirePermissions)('garment.production.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, garment_dto_1.WorkOrderDto]),
    __metadata("design:returntype", void 0)
], GarmentController.prototype, "createWorkOrder", null);
__decorate([
    (0, common_1.Post)('work-orders/:id/status'),
    (0, require_permissions_decorator_1.RequirePermissions)('garment.production.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, garment_dto_1.WorkOrderStatusDto]),
    __metadata("design:returntype", void 0)
], GarmentController.prototype, "status", null);
__decorate([
    (0, common_1.Post)('work-orders/:id/progress'),
    (0, require_permissions_decorator_1.RequirePermissions)('garment.production.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, garment_dto_1.WorkOrderProgressDto]),
    __metadata("design:returntype", void 0)
], GarmentController.prototype, "progress", null);
__decorate([
    (0, common_1.Get)('users'),
    (0, require_permissions_decorator_1.RequirePermissions)('garment.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], GarmentController.prototype, "users", null);
__decorate([
    (0, common_1.Get)('integrations/sales-orders/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('garment.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], GarmentController.prototype, "forSalesOrder", null);
exports.GarmentController = GarmentController = __decorate([
    (0, common_1.Controller)('garment'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, exports.GarmentActiveGuard),
    __metadata("design:paramtypes", [garment_service_1.GarmentService,
        prisma_service_1.PrismaService])
], GarmentController);
//# sourceMappingURL=garment.controller.js.map