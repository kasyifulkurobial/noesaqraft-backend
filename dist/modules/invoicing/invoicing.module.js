"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.InvoicingModule = void 0;
const companies_module_1 = require("../../core/companies/companies.module");
const taxes_module_1 = require("../../core/taxes/taxes.module");
const common_1 = require("@nestjs/common");
const pdf_service_1 = require("../../common/pdf/pdf.service");
const invoicing_controller_1 = require("./invoicing.controller");
const invoicing_repository_1 = require("./invoicing.repository");
const ledger_service_1 = require("./ledger.service");
const invoices_service_1 = require("./invoices.service");
const order_quantities_service_1 = require("./order-quantities.service");
const order_invoicing_service_1 = require("./order-invoicing.service");
const payments_service_1 = require("./payments.service");
const invoicing_reports_service_1 = require("./invoicing-reports.service");
const invoicing_pdf_service_1 = require("./invoicing-pdf.service");
const efaktur_service_1 = require("./efaktur.service");
const withholding_service_1 = require("./withholding.service");
const order_cancel_guard_service_1 = require("./order-cancel-guard.service");
const order_status_listener_1 = require("./order-status.listener");
let InvoicingModule = class InvoicingModule {
};
exports.InvoicingModule = InvoicingModule;
exports.InvoicingModule = InvoicingModule = __decorate([
    (0, common_1.Module)({
        imports: [companies_module_1.CompaniesModule, taxes_module_1.TaxesModule],
        controllers: [invoicing_controller_1.InvoicingController],
        providers: [
            invoicing_controller_1.InvoicingActiveGuard,
            invoicing_repository_1.InvoicingRepository,
            ledger_service_1.LedgerService,
            invoices_service_1.InvoicesService,
            order_quantities_service_1.OrderQuantitiesService,
            order_invoicing_service_1.OrderInvoicingService,
            payments_service_1.PaymentsService,
            invoicing_reports_service_1.InvoicingReportsService,
            invoicing_pdf_service_1.InvoicingPdfService,
            efaktur_service_1.EfakturService,
            withholding_service_1.WithholdingService,
            order_cancel_guard_service_1.OrderCancelGuardService,
            order_status_listener_1.OrderStatusListener,
            pdf_service_1.PdfService,
        ],
        exports: [ledger_service_1.LedgerService, order_quantities_service_1.OrderQuantitiesService, order_invoicing_service_1.OrderInvoicingService, invoicing_repository_1.InvoicingRepository, invoicing_reports_service_1.InvoicingReportsService],
    })
], InvoicingModule);
//# sourceMappingURL=invoicing.module.js.map