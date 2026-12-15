"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.InventoryModule = void 0;
const inventory_reference_guard_service_1 = require("./inventory-reference-guard.service");
const common_1 = require("@nestjs/common");
const inventory_controller_1 = require("./inventory.controller");
const lots_controller_1 = require("./lots.controller");
const lots_service_1 = require("./lots.service");
const lot_fefo_service_1 = require("./lot-fefo.service");
const stock_hold_service_1 = require("./stock-hold.service");
const reordering_rules_controller_1 = require("./reordering-rules.controller");
const reordering_rules_service_1 = require("./reordering-rules.service");
const scrap_controller_1 = require("./scrap.controller");
const landed_costs_controller_1 = require("./landed-costs.controller");
const landed_costs_service_1 = require("./landed-costs.service");
const scrap_service_1 = require("./scrap.service");
const operation_types_controller_1 = require("./operation-types.controller");
const putaway_rules_controller_1 = require("./putaway-rules.controller");
const storage_categories_controller_1 = require("./storage-categories.controller");
const storage_categories_service_1 = require("./storage-categories.service");
const putaway_rules_service_1 = require("./putaway-rules.service");
const operation_types_service_1 = require("./operation-types.service");
const inventory_access_1 = require("./inventory-access");
const warehouses_service_1 = require("./warehouses.service");
const stock_operations_service_1 = require("./stock-operations.service");
const stock_operations_repository_1 = require("./stock-operations.repository");
const stock_ledger_repository_1 = require("./stock-ledger.repository");
const inventory_reports_service_1 = require("./inventory-reports.service");
const inventory_integration_listener_1 = require("./inventory-integration.listener");
const inventory_reservation_scheduler_1 = require("./inventory-reservation.scheduler");
const inventory_valuation_service_1 = require("./inventory-valuation.service");
const inventory_revaluation_service_1 = require("./inventory-revaluation.service");
const inventory_pdf_service_1 = require("./inventory-pdf.service");
const companies_module_1 = require("../../core/companies/companies.module");
const invoicing_module_1 = require("../invoicing/invoicing.module");
const purchase_module_1 = require("../purchase/purchase.module");
let InventoryModule = class InventoryModule {
};
exports.InventoryModule = InventoryModule;
exports.InventoryModule = InventoryModule = __decorate([
    (0, common_1.Module)({
        imports: [companies_module_1.CompaniesModule, invoicing_module_1.InvoicingModule, purchase_module_1.PurchaseModule],
        controllers: [inventory_controller_1.InventoryController, lots_controller_1.LotsController, reordering_rules_controller_1.ReorderingRulesController, scrap_controller_1.ScrapController, operation_types_controller_1.OperationTypesController, landed_costs_controller_1.LandedCostsController, putaway_rules_controller_1.PutawayRulesController, storage_categories_controller_1.StorageCategoriesController],
        providers: [
            inventory_access_1.InventoryActiveGuard,
            inventory_reference_guard_service_1.InventoryReferenceGuardService,
            lots_service_1.LotsService,
            lot_fefo_service_1.LotFefoService,
            stock_hold_service_1.StockHoldService,
            reordering_rules_service_1.ReorderingRulesService,
            scrap_service_1.ScrapService,
            landed_costs_service_1.LandedCostsService,
            operation_types_service_1.OperationTypesService,
            putaway_rules_service_1.PutawayRulesService,
            storage_categories_service_1.StorageCategoriesService,
            warehouses_service_1.WarehousesService,
            stock_operations_service_1.StockOperationsService,
            stock_operations_repository_1.StockOperationsRepository,
            stock_ledger_repository_1.StockLedgerRepository,
            inventory_reports_service_1.InventoryReportsService,
            inventory_valuation_service_1.InventoryValuationService,
            inventory_revaluation_service_1.InventoryRevaluationService,
            inventory_pdf_service_1.InventoryPdfService,
            inventory_integration_listener_1.InventoryIntegrationListener,
            inventory_reservation_scheduler_1.InventoryReservationScheduler,
        ],
        exports: [stock_operations_service_1.StockOperationsService, stock_ledger_repository_1.StockLedgerRepository, warehouses_service_1.WarehousesService, inventory_valuation_service_1.InventoryValuationService, lots_service_1.LotsService, lot_fefo_service_1.LotFefoService, stock_hold_service_1.StockHoldService, reordering_rules_service_1.ReorderingRulesService, scrap_service_1.ScrapService, operation_types_service_1.OperationTypesService, putaway_rules_service_1.PutawayRulesService],
    })
], InventoryModule);
//# sourceMappingURL=inventory.module.js.map