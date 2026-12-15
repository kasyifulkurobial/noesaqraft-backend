"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PurchaseModule = void 0;
const purchase_reference_guard_service_js_1 = require("./purchase-reference-guard.service.js");
const companies_module_1 = require("../../core/companies/companies.module");
const taxes_module_1 = require("../../core/taxes/taxes.module");
const common_1 = require("@nestjs/common");
const purchase_controller_js_1 = require("./purchase.controller.js");
const purchase_service_js_1 = require("./purchase.service.js");
const purchase_repository_js_1 = require("./purchase.repository.js");
const prisma_module_js_1 = require("../../core/prisma/prisma.module.js");
const audit_module_js_1 = require("../../core/audit/audit.module.js");
const contacts_module_js_1 = require("../contacts/contacts.module.js");
const products_module_js_1 = require("../products/products.module.js");
const pdf_service_js_1 = require("../../common/pdf/pdf.service.js");
let PurchaseModule = class PurchaseModule {
};
exports.PurchaseModule = PurchaseModule;
exports.PurchaseModule = PurchaseModule = __decorate([
    (0, common_1.Module)({
        imports: [companies_module_1.CompaniesModule, taxes_module_1.TaxesModule, prisma_module_js_1.PrismaModule, audit_module_js_1.AuditModule, contacts_module_js_1.ContactsModule, products_module_js_1.ProductsModule],
        controllers: [purchase_controller_js_1.PurchaseController],
        providers: [purchase_service_js_1.PurchaseService,
            purchase_reference_guard_service_js_1.PurchaseReferenceGuardService, purchase_repository_js_1.PurchaseRepository, pdf_service_js_1.PdfService],
        exports: [purchase_service_js_1.PurchaseService, purchase_repository_js_1.PurchaseRepository],
    })
], PurchaseModule);
//# sourceMappingURL=purchase.module.js.map