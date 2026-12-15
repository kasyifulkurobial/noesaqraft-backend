"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PosModule = void 0;
const companies_module_1 = require("../../core/companies/companies.module");
const common_1 = require("@nestjs/common");
const pdf_service_1 = require("../../common/pdf/pdf.service");
const invoicing_module_1 = require("../invoicing/invoicing.module");
const inventory_module_1 = require("../inventory/inventory.module");
const pos_controller_1 = require("./pos.controller");
const pos_access_1 = require("./pos-access");
const pos_config_service_1 = require("./pos-config.service");
const pos_sessions_service_1 = require("./pos-sessions.service");
const pos_orders_service_1 = require("./pos-orders.service");
const pos_refunds_service_1 = require("./pos-refunds.service");
const pos_reports_service_1 = require("./pos-reports.service");
const pos_loyalty_service_1 = require("./pos-loyalty.service");
const pos_loyalty_admin_service_1 = require("./pos-loyalty-admin.service");
let PosModule = class PosModule {
};
exports.PosModule = PosModule;
exports.PosModule = PosModule = __decorate([
    (0, common_1.Module)({
        imports: [companies_module_1.CompaniesModule, invoicing_module_1.InvoicingModule, inventory_module_1.InventoryModule],
        controllers: [pos_controller_1.PosController],
        providers: [
            pos_access_1.PosActiveGuard,
            pos_config_service_1.PosConfigService,
            pos_sessions_service_1.PosSessionsService,
            pos_orders_service_1.PosOrdersService,
            pos_refunds_service_1.PosRefundsService,
            pos_reports_service_1.PosReportsService,
            pos_loyalty_service_1.PosLoyaltyService,
            pos_loyalty_admin_service_1.PosLoyaltyAdminService,
            pdf_service_1.PdfService,
        ],
        exports: [pos_orders_service_1.PosOrdersService, pos_loyalty_service_1.PosLoyaltyService],
    })
], PosModule);
//# sourceMappingURL=pos.module.js.map