"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CommercialModule = void 0;
const common_1 = require("@nestjs/common");
const prisma_module_1 = require("../prisma/prisma.module");
const audit_module_1 = require("../audit/audit.module");
const sales_teams_service_1 = require("./sales-teams.service");
const sales_teams_controller_1 = require("./sales-teams.controller");
const tags_service_1 = require("./tags.service");
const tags_controller_1 = require("./tags.controller");
const utm_service_1 = require("./utm.service");
const utm_controller_1 = require("./utm.controller");
const crm_lost_reasons_service_1 = require("./crm-lost-reasons.service");
const crm_lost_reasons_controller_1 = require("./crm-lost-reasons.controller");
let CommercialModule = class CommercialModule {
};
exports.CommercialModule = CommercialModule;
exports.CommercialModule = CommercialModule = __decorate([
    (0, common_1.Module)({
        imports: [prisma_module_1.PrismaModule, audit_module_1.AuditModule],
        providers: [sales_teams_service_1.SalesTeamsService, tags_service_1.TagsService, utm_service_1.UtmService, crm_lost_reasons_service_1.CrmLostReasonsService],
        controllers: [sales_teams_controller_1.SalesTeamsController, tags_controller_1.TagsController, utm_controller_1.UtmController, crm_lost_reasons_controller_1.CrmLostReasonsController],
        exports: [sales_teams_service_1.SalesTeamsService, tags_service_1.TagsService, utm_service_1.UtmService, crm_lost_reasons_service_1.CrmLostReasonsService],
    })
], CommercialModule);
//# sourceMappingURL=commercial.module.js.map