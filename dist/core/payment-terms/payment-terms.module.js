"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PaymentTermsModule = void 0;
const common_1 = require("@nestjs/common");
const prisma_module_1 = require("../prisma/prisma.module");
const audit_module_1 = require("../audit/audit.module");
const payment_terms_service_1 = require("./payment-terms.service");
const payment_terms_controller_1 = require("./payment-terms.controller");
let PaymentTermsModule = class PaymentTermsModule {
};
exports.PaymentTermsModule = PaymentTermsModule;
exports.PaymentTermsModule = PaymentTermsModule = __decorate([
    (0, common_1.Module)({
        imports: [prisma_module_1.PrismaModule, audit_module_1.AuditModule],
        providers: [payment_terms_service_1.PaymentTermsService],
        controllers: [payment_terms_controller_1.PaymentTermsController],
        exports: [payment_terms_service_1.PaymentTermsService],
    })
], PaymentTermsModule);
//# sourceMappingURL=payment-terms.module.js.map