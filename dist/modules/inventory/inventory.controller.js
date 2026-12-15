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
exports.InventoryController = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const inventory_access_1 = require("./inventory-access");
const warehouses_service_1 = require("./warehouses.service");
const stock_operations_service_1 = require("./stock-operations.service");
const inventory_reports_service_1 = require("./inventory-reports.service");
const putaway_dto_1 = require("./dto/putaway.dto");
const inventory_revaluation_service_1 = require("./inventory-revaluation.service");
const inventory_pdf_service_1 = require("./inventory-pdf.service");
const inventory_dto_1 = require("./dto/inventory.dto");
const uuid = new common_1.ParseUUIDPipe();
let InventoryController = class InventoryController {
    warehouses;
    operations;
    reports;
    revaluation;
    pdf;
    constructor(warehouses, operations, reports, revaluation, pdf) {
        this.warehouses = warehouses;
        this.operations = operations;
        this.reports = reports;
        this.revaluation = revaluation;
        this.pdf = pdf;
    }
    overview(user) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.reports.overview(a.tenantId, a.companyId);
    }
    stock(user, q) {
        return this.reports.stock((0, inventory_access_1.toActor)(user).companyId, q);
    }
    valuation(user, q) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.reports.valuationReport(a.tenantId, a.companyId, q);
    }
    revaluations(user, q) {
        return this.revaluation.list((0, inventory_access_1.toActor)(user), q);
    }
    revalue(user, dto) {
        return this.revaluation.revalueManually((0, inventory_access_1.toActor)(user), dto);
    }
    valuationLayers(user, q) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.reports.valuationLayers(a.tenantId, a.companyId, q);
    }
    movements(user, q) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.reports.movements(a.tenantId, a.companyId, q);
    }
    movesAnalysis(user, q) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.reports.movesAnalysis(a.tenantId, a.companyId, q);
    }
    productSummary(user, id) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.reports.productSummary(a.tenantId, a.companyId, id);
    }
    listWarehouses(user, includeInactive) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.warehouses.listWarehouses(a.tenantId, a.companyId, includeInactive === 'true');
    }
    getWarehouse(user, id) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.warehouses.getWarehouse(a.tenantId, a.companyId, id);
    }
    createWarehouse(user, dto) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.warehouses.createWarehouse(a.tenantId, a.companyId, a.userId, dto);
    }
    updateWarehouse(user, id, dto) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.warehouses.updateWarehouse(a.tenantId, a.companyId, a.userId, id, dto);
    }
    listLocations(user, q) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.warehouses.listLocations(a.tenantId, a.companyId, q);
    }
    getLocation(user, id) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.warehouses.getLocation(a.tenantId, a.companyId, id);
    }
    createLocation(user, dto) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.warehouses.createLocation(a.tenantId, a.companyId, a.userId, dto);
    }
    updateLocation(user, id, dto) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.warehouses.updateLocation(a.tenantId, a.companyId, a.userId, id, dto);
    }
    listOperations(user, q) {
        return this.operations.listOperations((0, inventory_access_1.toActor)(user), q);
    }
    async reserveDue(user) {
        (0, inventory_access_1.assertOperationPermission)(user, 'DELIVERY', 'create');
        const actor = (0, inventory_access_1.toActor)(user);
        return { reserved: await this.operations.reserveDueOperations({ tenantId: actor.tenantId, companyId: actor.companyId }) };
    }
    getOperation(user, id) {
        return this.operations.getOperation((0, inventory_access_1.toActor)(user), id);
    }
    async operationPdf(user, id, format, res) {
        const { buffer, filename } = await this.pdf.operationPdf((0, inventory_access_1.toActor)(user), id, format);
        res.set({
            'Content-Type': 'application/pdf',
            'Content-Disposition': `inline; filename="${filename}"`,
            'Content-Length': buffer.length,
        });
        res.end(buffer);
    }
    async deleteOperation(user, id) {
        const actor = (0, inventory_access_1.toActor)(user);
        (0, inventory_access_1.assertOperationPermission)(user, await this.operations.getOperationType(actor, id), 'create');
        await this.operations.remove(actor, id);
    }
    createOperation(user, dto) {
        (0, inventory_access_1.assertOperationPermission)(user, dto.type, 'create');
        return this.operations.create((0, inventory_access_1.toActor)(user), dto);
    }
    async updateOperation(user, id, dto) {
        const actor = (0, inventory_access_1.toActor)(user);
        (0, inventory_access_1.assertOperationPermission)(user, await this.operations.getOperationType(actor, id), 'create');
        return this.operations.update(actor, id, dto);
    }
    async markReady(user, id, dto) {
        const actor = (0, inventory_access_1.toActor)(user);
        (0, inventory_access_1.assertOperationPermission)(user, await this.operations.getOperationType(actor, id), 'create');
        return this.operations.markReady(actor, id, dto.version);
    }
    async unreserve(user, id, dto) {
        const actor = (0, inventory_access_1.toActor)(user);
        (0, inventory_access_1.assertOperationPermission)(user, await this.operations.getOperationType(actor, id), 'create');
        return this.operations.unreserve(actor, id, dto.version);
    }
    async validate(user, id, dto) {
        const actor = (0, inventory_access_1.toActor)(user);
        (0, inventory_access_1.assertOperationPermission)(user, await this.operations.getOperationType(actor, id), 'validate');
        return this.operations.validate(actor, id, dto);
    }
    async cancel(user, id, dto) {
        const actor = (0, inventory_access_1.toActor)(user);
        (0, inventory_access_1.assertOperationPermission)(user, await this.operations.getOperationType(actor, id), 'cancel');
        return this.operations.cancel(actor, id, dto);
    }
    async createReturn(user, id, dto) {
        const actor = (0, inventory_access_1.toActor)(user);
        const sourceType = await this.operations.getOperationType(actor, id);
        const returnType = sourceType === 'DELIVERY' ? 'RECEIPT' : sourceType === 'RECEIPT' ? 'DELIVERY' : sourceType;
        (0, inventory_access_1.assertOperationPermission)(user, returnType, 'create');
        return this.operations.createReturn(actor, id, dto);
    }
    salesOrderSummary(user, id) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.reports.linkedToSalesOrder(a.tenantId, a.companyId, id);
    }
    purchaseOrderSummary(user, id) {
        const a = (0, inventory_access_1.toActor)(user);
        return this.reports.linkedToPurchaseOrder(a.tenantId, a.companyId, id);
    }
    createDeliveryForOrder(user, id) {
        return this.operations.ensureOperationForOrder((0, inventory_access_1.toActor)(user), 'sales', id);
    }
    createReceiptForOrder(user, id) {
        return this.operations.ensureOperationForOrder((0, inventory_access_1.toActor)(user), 'purchase', id);
    }
};
exports.InventoryController = InventoryController;
__decorate([
    (0, common_1.Get)('overview'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "overview", null);
__decorate([
    (0, common_1.Get)('stock'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.QueryStockDto]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "stock", null);
__decorate([
    (0, common_1.Get)('valuation'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.QueryValuationDto]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "valuation", null);
__decorate([
    (0, common_1.Get)('valuation/revaluations'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.QueryValuationLayersDto]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "revaluations", null);
__decorate([
    (0, common_1.Post)('valuation/revaluations'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, putaway_dto_1.CreateRevaluationDto]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "revalue", null);
__decorate([
    (0, common_1.Get)('valuation/layers'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.QueryValuationLayersDto]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "valuationLayers", null);
__decorate([
    (0, common_1.Get)('movements'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.QueryMovementsDto]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "movements", null);
__decorate([
    (0, common_1.Get)('reports/moves-analysis'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.QueryMovesAnalysisDto]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "movesAnalysis", null);
__decorate([
    (0, common_1.Get)('products/:id/stock-summary'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "productSummary", null);
__decorate([
    (0, common_1.Get)('warehouses'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('includeInactive')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "listWarehouses", null);
__decorate([
    (0, common_1.Get)('warehouses/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "getWarehouse", null);
__decorate([
    (0, common_1.Post)('warehouses'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.warehouses.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.CreateWarehouseDto]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "createWarehouse", null);
__decorate([
    (0, common_1.Put)('warehouses/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.warehouses.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, inventory_dto_1.UpdateWarehouseDto]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "updateWarehouse", null);
__decorate([
    (0, common_1.Get)('locations'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.QueryLocationsDto]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "listLocations", null);
__decorate([
    (0, common_1.Get)('locations/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "getLocation", null);
__decorate([
    (0, common_1.Post)('locations'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.warehouses.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.CreateStockLocationDto]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "createLocation", null);
__decorate([
    (0, common_1.Put)('locations/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.warehouses.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, inventory_dto_1.UpdateStockLocationDto]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "updateLocation", null);
__decorate([
    (0, common_1.Get)('operations'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.QueryOperationsDto]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "listOperations", null);
__decorate([
    (0, common_1.Post)('operations/reserve-due'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], InventoryController.prototype, "reserveDue", null);
__decorate([
    (0, common_1.Get)('operations/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "getOperation", null);
__decorate([
    (0, common_1.Get)('operations/:id/pdf'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Query)('format')),
    __param(3, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object, Object]),
    __metadata("design:returntype", Promise)
], InventoryController.prototype, "operationPdf", null);
__decorate([
    (0, common_1.Delete)('operations/:id'),
    (0, common_1.HttpCode)(204),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], InventoryController.prototype, "deleteOperation", null);
__decorate([
    (0, common_1.Post)('operations'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, inventory_dto_1.CreateStockOperationDto]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "createOperation", null);
__decorate([
    (0, common_1.Put)('operations/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, inventory_dto_1.UpdateStockOperationDto]),
    __metadata("design:returntype", Promise)
], InventoryController.prototype, "updateOperation", null);
__decorate([
    (0, common_1.Post)('operations/:id/ready'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, inventory_dto_1.OperationVersionDto]),
    __metadata("design:returntype", Promise)
], InventoryController.prototype, "markReady", null);
__decorate([
    (0, common_1.Post)('operations/:id/unreserve'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, inventory_dto_1.OperationVersionDto]),
    __metadata("design:returntype", Promise)
], InventoryController.prototype, "unreserve", null);
__decorate([
    (0, common_1.Post)('operations/:id/validate'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, inventory_dto_1.ValidateStockOperationDto]),
    __metadata("design:returntype", Promise)
], InventoryController.prototype, "validate", null);
__decorate([
    (0, common_1.Post)('operations/:id/cancel'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, inventory_dto_1.CancelStockOperationDto]),
    __metadata("design:returntype", Promise)
], InventoryController.prototype, "cancel", null);
__decorate([
    (0, common_1.Post)('operations/:id/return'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, inventory_dto_1.CreateReturnOperationDto]),
    __metadata("design:returntype", Promise)
], InventoryController.prototype, "createReturn", null);
__decorate([
    (0, common_1.Get)('integrations/sales-orders/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "salesOrderSummary", null);
__decorate([
    (0, common_1.Get)('integrations/purchase-orders/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "purchaseOrderSummary", null);
__decorate([
    (0, common_1.Post)('integrations/sales-orders/:id/delivery'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.deliveries.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "createDeliveryForOrder", null);
__decorate([
    (0, common_1.Post)('integrations/purchase-orders/:id/receipt'),
    (0, require_permissions_decorator_1.RequirePermissions)('inventory.receipts.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InventoryController.prototype, "createReceiptForOrder", null);
exports.InventoryController = InventoryController = __decorate([
    (0, common_1.Controller)('inventory'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, inventory_access_1.InventoryActiveGuard),
    (0, common_1.UseInterceptors)(inventory_access_1.CostVisibilityInterceptor),
    __metadata("design:paramtypes", [warehouses_service_1.WarehousesService,
        stock_operations_service_1.StockOperationsService,
        inventory_reports_service_1.InventoryReportsService,
        inventory_revaluation_service_1.InventoryRevaluationService,
        inventory_pdf_service_1.InventoryPdfService])
], InventoryController);
//# sourceMappingURL=inventory.controller.js.map