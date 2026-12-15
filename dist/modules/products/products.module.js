"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProductsModule = void 0;
const common_1 = require("@nestjs/common");
const products_controller_1 = require("./products.controller");
const product_categories_controller_1 = require("./product-categories.controller");
const uom_controller_1 = require("./uom.controller");
const products_service_1 = require("./products.service");
const products_repository_1 = require("./products.repository");
const product_categories_service_1 = require("./product-categories.service");
const uom_service_1 = require("./uom.service");
const product_variants_controller_1 = require("./product-variants.controller");
const product_variants_service_1 = require("./product-variants.service");
const product_packagings_controller_1 = require("./product-packagings.controller");
const product_packagings_service_1 = require("./product-packagings.service");
const prisma_module_1 = require("../../core/prisma/prisma.module");
const audit_module_1 = require("../../core/audit/audit.module");
const taxes_module_1 = require("../../core/taxes/taxes.module");
let ProductsModule = class ProductsModule {
};
exports.ProductsModule = ProductsModule;
exports.ProductsModule = ProductsModule = __decorate([
    (0, common_1.Module)({
        imports: [prisma_module_1.PrismaModule, audit_module_1.AuditModule, taxes_module_1.TaxesModule],
        controllers: [
            products_controller_1.ProductsController,
            product_categories_controller_1.ProductCategoriesController,
            uom_controller_1.UomController,
            product_variants_controller_1.ProductVariantsController,
            product_packagings_controller_1.ProductPackagingsController,
        ],
        providers: [
            products_service_1.ProductsService,
            products_repository_1.ProductsRepository,
            product_categories_service_1.ProductCategoriesService,
            uom_service_1.UomService,
            product_variants_service_1.ProductVariantsService,
            product_packagings_service_1.ProductPackagingsService,
        ],
        exports: [
            products_service_1.ProductsService,
            products_repository_1.ProductsRepository,
            product_categories_service_1.ProductCategoriesService,
            uom_service_1.UomService,
            product_variants_service_1.ProductVariantsService,
            product_packagings_service_1.ProductPackagingsService,
        ],
    })
], ProductsModule);
//# sourceMappingURL=products.module.js.map