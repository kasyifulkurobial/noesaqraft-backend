"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppModule = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const throttler_1 = require("@nestjs/throttler");
const prisma_module_1 = require("./core/prisma/prisma.module");
const core_manifest_module_1 = require("./core/manifest/core-manifest.module");
const audit_module_1 = require("./core/audit/audit.module");
const auth_module_1 = require("./core/auth/auth.module");
const users_module_1 = require("./core/users/users.module");
const companies_module_1 = require("./core/companies/companies.module");
const taxes_module_1 = require("./core/taxes/taxes.module");
const commercial_module_1 = require("./core/commercial/commercial.module");
const payment_terms_module_1 = require("./core/payment-terms/payment-terms.module");
const collaboration_module_1 = require("./core/collaboration/collaboration.module");
const roles_module_1 = require("./core/roles/roles.module");
const bootstrap_module_1 = require("./core/bootstrap/bootstrap.module");
const modules_module_1 = require("./core/modules/modules.module");
const health_module_1 = require("./modules/health/health.module");
const contacts_module_1 = require("./modules/contacts/contacts.module");
const products_module_1 = require("./modules/products/products.module");
const crm_module_1 = require("./modules/crm/crm.module");
const sales_module_1 = require("./modules/sales/sales.module");
const purchase_module_js_1 = require("./modules/purchase/purchase.module.js");
const inventory_module_1 = require("./modules/inventory/inventory.module");
const invoicing_module_1 = require("./modules/invoicing/invoicing.module");
const accounting_module_1 = require("./modules/accounting/accounting.module");
const pos_module_1 = require("./modules/pos/pos.module");
const retail_module_1 = require("./modules/retail/retail.module");
const restaurant_module_1 = require("./modules/restaurant/restaurant.module");
const garment_module_1 = require("./modules/garment/garment.module");
const projects_module_1 = require("./modules/projects/projects.module");
const manufacturing_module_1 = require("./modules/manufacturing/manufacturing.module");
const domain_events_module_1 = require("./core/events/domain-events.module");
const licensing_module_1 = require("./core/licensing/licensing.module");
const analytics_module_1 = require("./modules/analytics/analytics.module");
let AppModule = class AppModule {
};
exports.AppModule = AppModule;
exports.AppModule = AppModule = __decorate([
    (0, common_1.Module)({
        imports: [
            config_1.ConfigModule.forRoot({
                isGlobal: true,
                envFilePath: ['.env', '../../.env'],
            }),
            throttler_1.ThrottlerModule.forRoot([
                {
                    name: 'default',
                    ttl: 60000,
                    limit: 300,
                },
            ]),
            prisma_module_1.PrismaModule,
            core_manifest_module_1.CoreManifestModule,
            audit_module_1.AuditModule,
            licensing_module_1.LicensingModule,
            domain_events_module_1.DomainEventsModule,
            auth_module_1.AuthModule,
            users_module_1.UsersModule,
            companies_module_1.CompaniesModule,
            taxes_module_1.TaxesModule,
            commercial_module_1.CommercialModule,
            payment_terms_module_1.PaymentTermsModule,
            collaboration_module_1.CollaborationModule,
            roles_module_1.RolesModule,
            bootstrap_module_1.BootstrapModule,
            modules_module_1.ModulesModule,
            health_module_1.HealthModule,
            contacts_module_1.ContactsModule,
            products_module_1.ProductsModule,
            crm_module_1.CrmModule,
            sales_module_1.SalesModule,
            purchase_module_js_1.PurchaseModule,
            inventory_module_1.InventoryModule,
            invoicing_module_1.InvoicingModule,
            accounting_module_1.AccountingModule,
            pos_module_1.PosModule,
            retail_module_1.RetailModule,
            restaurant_module_1.RestaurantModule,
            garment_module_1.GarmentModule,
            projects_module_1.ProjectsModule,
            manufacturing_module_1.ManufacturingModule,
            analytics_module_1.AnalyticsModule,
        ],
    })
], AppModule);
//# sourceMappingURL=app.module.js.map