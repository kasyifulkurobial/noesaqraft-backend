"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CrmModule = void 0;
const common_1 = require("@nestjs/common");
const crm_controller_1 = require("./crm.controller");
const crm_service_1 = require("./crm.service");
const crm_repository_1 = require("./crm.repository");
const prisma_module_1 = require("../../core/prisma/prisma.module");
const audit_module_1 = require("../../core/audit/audit.module");
const contacts_module_1 = require("../contacts/contacts.module");
const crm_integration_listener_1 = require("./crm-integration.listener");
const crm_assignment_scheduler_1 = require("./crm-assignment.scheduler");
const crm_reports_controller_1 = require("./crm-reports.controller");
const crm_reports_service_1 = require("./crm-reports.service");
const crm_config_controller_1 = require("./crm-config.controller");
const crm_config_service_1 = require("./crm-config.service");
let CrmModule = class CrmModule {
};
exports.CrmModule = CrmModule;
exports.CrmModule = CrmModule = __decorate([
    (0, common_1.Module)({
        imports: [prisma_module_1.PrismaModule, audit_module_1.AuditModule, contacts_module_1.ContactsModule],
        controllers: [crm_controller_1.CrmController, crm_reports_controller_1.CrmReportsController, crm_config_controller_1.CrmConfigController],
        providers: [crm_service_1.CrmService, crm_repository_1.CrmRepository, crm_reports_service_1.CrmReportsService, crm_config_service_1.CrmConfigService, crm_integration_listener_1.CrmIntegrationListener, crm_assignment_scheduler_1.CrmAssignmentScheduler],
        exports: [crm_service_1.CrmService, crm_repository_1.CrmRepository],
    })
], CrmModule);
//# sourceMappingURL=crm.module.js.map