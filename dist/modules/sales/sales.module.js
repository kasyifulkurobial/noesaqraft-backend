"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SalesModule = void 0;
const sales_reference_guard_service_1 = require("./sales-reference-guard.service");
const companies_module_1 = require("../../core/companies/companies.module");
const taxes_module_1 = require("../../core/taxes/taxes.module");
const common_1 = require("@nestjs/common");
const sales_controller_1 = require("./sales.controller");
const sales_service_1 = require("./sales.service");
const sales_repository_1 = require("./sales.repository");
const prisma_module_1 = require("../../core/prisma/prisma.module");
const audit_module_1 = require("../../core/audit/audit.module");
const contacts_module_1 = require("../contacts/contacts.module");
const products_module_1 = require("../products/products.module");
const invoicing_module_1 = require("../invoicing/invoicing.module");
const pdf_service_js_1 = require("../../common/pdf/pdf.service.js");
const mail_service_js_1 = require("../../common/mail/mail.service.js");
const quotation_templates_controller_1 = require("./quotation-templates.controller");
const quotation_templates_service_1 = require("./quotation-templates.service");
const subscriptions_controller_1 = require("./subscriptions.controller");
const subscriptions_service_1 = require("./subscriptions.service");
let SalesModule = class SalesModule {
};
exports.SalesModule = SalesModule;
exports.SalesModule = SalesModule = __decorate([
    (0, common_1.Module)({
        imports: [
            companies_module_1.CompaniesModule,
            taxes_module_1.TaxesModule,
            prisma_module_1.PrismaModule,
            audit_module_1.AuditModule,
            contacts_module_1.ContactsModule,
            products_module_1.ProductsModule,
            invoicing_module_1.InvoicingModule,
        ],
        controllers: [
            sales_controller_1.SalesController,
            quotation_templates_controller_1.QuotationTemplatesController,
            subscriptions_controller_1.SubscriptionsController,
        ],
        providers: [
            sales_service_1.SalesService,
            sales_reference_guard_service_1.SalesReferenceGuardService,
            sales_repository_1.SalesRepository,
            pdf_service_js_1.PdfService,
            mail_service_js_1.MailService,
            quotation_templates_service_1.QuotationTemplatesService,
            subscriptions_service_1.SubscriptionsService,
        ],
        exports: [
            sales_service_1.SalesService,
            sales_repository_1.SalesRepository,
            mail_service_js_1.MailService,
            quotation_templates_service_1.QuotationTemplatesService,
            subscriptions_service_1.SubscriptionsService,
        ],
    })
], SalesModule);
//# sourceMappingURL=sales.module.js.map