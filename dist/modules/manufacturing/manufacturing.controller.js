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
exports.ManufacturingController = exports.ManufacturingActiveGuard = void 0;
const common_1 = require("@nestjs/common");
const cost_visibility_interceptor_1 = require("../../common/cost-visibility.interceptor");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const module_active_guard_1 = require("../../core/modules/module-active.guard");
const bom_service_1 = require("./bom.service");
const productions_service_1 = require("./productions.service");
const subcontracting_service_1 = require("./subcontracting.service");
const manufacturing_dto_1 = require("./dto/manufacturing.dto");
exports.ManufacturingActiveGuard = (0, module_active_guard_1.ModuleActiveGuard)('manufacturing', 'Manufacturing');
const uuid = new common_1.ParseUUIDPipe();
let ManufacturingController = class ManufacturingController {
    boms;
    productions;
    subcontracting;
    constructor(boms, productions, subcontracting) {
        this.boms = boms;
        this.productions = productions;
        this.subcontracting = subcontracting;
    }
    workCenters(user) {
        return this.boms.workCenters((0, module_active_guard_1.moduleActor)(user));
    }
    createWorkCenter(user, dto) {
        return this.boms.saveWorkCenter((0, module_active_guard_1.moduleActor)(user), null, dto);
    }
    updateWorkCenter(user, id, dto) {
        return this.boms.saveWorkCenter((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    listBoms(user, q) {
        return this.boms.list((0, module_active_guard_1.moduleActor)(user), q);
    }
    getBom(user, id) {
        return this.boms.get((0, module_active_guard_1.moduleActor)(user), id);
    }
    createBom(user, dto) {
        return this.boms.save((0, module_active_guard_1.moduleActor)(user), null, dto);
    }
    updateBom(user, id, dto) {
        return this.boms.save((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    revisions(user, id) {
        return this.boms.revisions((0, module_active_guard_1.moduleActor)(user), id);
    }
    restoreRevision(user, id, revisionId) {
        return this.boms.restore((0, module_active_guard_1.moduleActor)(user), id, revisionId);
    }
    subcontractOverview(user) {
        return this.subcontracting.overview((0, module_active_guard_1.moduleActor)(user));
    }
    subcontractRequirements(user, id) {
        return this.subcontracting.requirements((0, module_active_guard_1.moduleActor)(user), id);
    }
    resupply(user, dto) {
        return this.subcontracting.resupply((0, module_active_guard_1.moduleActor)(user), dto);
    }
    list(user, q) {
        return this.productions.list((0, module_active_guard_1.moduleActor)(user), q);
    }
    lotGenealogy(user, lotId) {
        return this.productions.lotGenealogy((0, module_active_guard_1.moduleActor)(user), lotId);
    }
    costAnalysis(user, productId) {
        return this.productions.costAnalysis((0, module_active_guard_1.moduleActor)(user), productId);
    }
    get(user, id) {
        return this.productions.get((0, module_active_guard_1.moduleActor)(user), id);
    }
    create(user, dto) {
        return this.productions.create((0, module_active_guard_1.moduleActor)(user), dto);
    }
    update(user, id, dto) {
        return this.productions.update((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    confirm(user, id, dto) {
        return this.productions.confirm((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    reserve(user, id) {
        return this.productions.reserve((0, module_active_guard_1.moduleActor)(user), id);
    }
    start(user, id, dto) {
        return this.productions.start((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    startWorkOrder(user, id, workOrderId, dto) {
        return this.productions.workOrder((0, module_active_guard_1.moduleActor)(user), id, workOrderId, 'start', dto);
    }
    finishWorkOrder(user, id, workOrderId, dto) {
        return this.productions.workOrder((0, module_active_guard_1.moduleActor)(user), id, workOrderId, 'finish', dto);
    }
    clockIn(user, id, workOrderId) {
        return this.productions.clock((0, module_active_guard_1.moduleActor)(user), id, workOrderId, 'in');
    }
    clockOut(user, id, workOrderId) {
        return this.productions.clock((0, module_active_guard_1.moduleActor)(user), id, workOrderId, 'out');
    }
    scrapMaterial(user, id, dto) {
        return this.productions.scrapMaterial((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    done(user, id, dto) {
        return this.productions.done((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    cancel(user, id, dto) {
        return this.productions.cancel((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
};
exports.ManufacturingController = ManufacturingController;
__decorate([
    (0, common_1.Get)('work-centers'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "workCenters", null);
__decorate([
    (0, common_1.Post)('work-centers'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, manufacturing_dto_1.WorkCenterDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "createWorkCenter", null);
__decorate([
    (0, common_1.Put)('work-centers/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, manufacturing_dto_1.WorkCenterDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "updateWorkCenter", null);
__decorate([
    (0, common_1.Get)('boms'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, manufacturing_dto_1.QueryBomsDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "listBoms", null);
__decorate([
    (0, common_1.Get)('boms/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "getBom", null);
__decorate([
    (0, common_1.Post)('boms'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.boms.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, manufacturing_dto_1.BomDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "createBom", null);
__decorate([
    (0, common_1.Put)('boms/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.boms.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, manufacturing_dto_1.BomDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "updateBom", null);
__decorate([
    (0, common_1.Get)('boms/:id/revisions'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "revisions", null);
__decorate([
    (0, common_1.Post)('boms/:id/revisions/:revisionId/restore'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.boms.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Param)('revisionId', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "restoreRevision", null);
__decorate([
    (0, common_1.Get)('subcontracting/overview'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "subcontractOverview", null);
__decorate([
    (0, common_1.Get)('subcontracting/purchase-orders/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "subcontractRequirements", null);
__decorate([
    (0, common_1.Post)('subcontracting/resupply'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, manufacturing_dto_1.ResupplyDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "resupply", null);
__decorate([
    (0, common_1.Get)('productions'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, manufacturing_dto_1.QueryProductionsDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('productions/lot-genealogy/:lotId'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('lotId', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "lotGenealogy", null);
__decorate([
    (0, common_1.Get)('productions/cost-analysis/:productId'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('productId', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "costAnalysis", null);
__decorate([
    (0, common_1.Get)('productions/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "get", null);
__decorate([
    (0, common_1.Post)('productions'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, manufacturing_dto_1.CreateProductionDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "create", null);
__decorate([
    (0, common_1.Put)('productions/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, manufacturing_dto_1.UpdateProductionDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "update", null);
__decorate([
    (0, common_1.Post)('productions/:id/confirm'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, manufacturing_dto_1.VersionDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "confirm", null);
__decorate([
    (0, common_1.Post)('productions/:id/reserve'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "reserve", null);
__decorate([
    (0, common_1.Post)('productions/:id/start'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, manufacturing_dto_1.VersionDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "start", null);
__decorate([
    (0, common_1.Post)('productions/:id/work-orders/:workOrderId/start'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Param)('workOrderId', uuid)),
    __param(3, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, manufacturing_dto_1.WorkOrderActionDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "startWorkOrder", null);
__decorate([
    (0, common_1.Post)('productions/:id/work-orders/:workOrderId/finish'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Param)('workOrderId', uuid)),
    __param(3, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, manufacturing_dto_1.WorkOrderActionDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "finishWorkOrder", null);
__decorate([
    (0, common_1.Post)('productions/:id/work-orders/:workOrderId/clock-in'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Param)('workOrderId', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "clockIn", null);
__decorate([
    (0, common_1.Post)('productions/:id/work-orders/:workOrderId/clock-out'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Param)('workOrderId', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "clockOut", null);
__decorate([
    (0, common_1.Post)('productions/:id/scrap'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, manufacturing_dto_1.ScrapDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "scrapMaterial", null);
__decorate([
    (0, common_1.Post)('productions/:id/done'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, manufacturing_dto_1.DoneProductionDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "done", null);
__decorate([
    (0, common_1.Post)('productions/:id/cancel'),
    (0, require_permissions_decorator_1.RequirePermissions)('manufacturing.orders.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, manufacturing_dto_1.CancelProductionDto]),
    __metadata("design:returntype", void 0)
], ManufacturingController.prototype, "cancel", null);
exports.ManufacturingController = ManufacturingController = __decorate([
    (0, common_1.Controller)('manufacturing'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, exports.ManufacturingActiveGuard),
    (0, common_1.UseInterceptors)(cost_visibility_interceptor_1.CostVisibilityInterceptor),
    (0, cost_visibility_interceptor_1.CostVisibility)({
        keys: ['lineCost', 'materialCost', 'laborCost', 'serviceCost', 'costPerHour', 'cost', 'costShare'],
        visibleTo: ['manufacturing.boms.manage', 'manufacturing.orders.manage', 'manufacturing.config.manage'],
    }),
    __metadata("design:paramtypes", [bom_service_1.BomService,
        productions_service_1.ProductionsService,
        subcontracting_service_1.SubcontractingService])
], ManufacturingController);
//# sourceMappingURL=manufacturing.controller.js.map