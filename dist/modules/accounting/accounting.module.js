"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AccountingModule = void 0;
const common_1 = require("@nestjs/common");
const invoicing_module_1 = require("../invoicing/invoicing.module");
const companies_module_1 = require("../../core/companies/companies.module");
const pdf_service_1 = require("../../common/pdf/pdf.service");
const accounting_controller_1 = require("./accounting.controller");
const accounts_service_1 = require("./accounts.service");
const entries_service_1 = require("./entries.service");
const reports_service_1 = require("./reports.service");
const bank_service_1 = require("./bank.service");
const reconcile_models_service_1 = require("./reconcile-models.service");
const matching_service_1 = require("./matching.service");
const analytic_controller_1 = require("./analytic.controller");
const cash_flow_controller_1 = require("./cash-flow.controller");
const cash_flow_service_1 = require("./cash-flow.service");
const analytic_service_1 = require("./analytic.service");
const follow_ups_service_1 = require("./follow-ups.service");
const mail_service_1 = require("../../common/mail/mail.service");
let AccountingModule = class AccountingModule {
};
exports.AccountingModule = AccountingModule;
exports.AccountingModule = AccountingModule = __decorate([
    (0, common_1.Module)({
        imports: [invoicing_module_1.InvoicingModule, companies_module_1.CompaniesModule],
        controllers: [accounting_controller_1.AccountingController, analytic_controller_1.AnalyticController, cash_flow_controller_1.CashFlowController],
        providers: [accounting_controller_1.AccountingActiveGuard, accounts_service_1.AccountsService, entries_service_1.EntriesService, reports_service_1.ReportsService, bank_service_1.BankService, reconcile_models_service_1.ReconcileModelsService, matching_service_1.MatchingService, analytic_service_1.AnalyticService, follow_ups_service_1.FollowUpsService, cash_flow_service_1.CashFlowService, mail_service_1.MailService, pdf_service_1.PdfService],
    })
], AccountingModule);
//# sourceMappingURL=accounting.module.js.map