"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CollaborationModule = void 0;
const common_1 = require("@nestjs/common");
const prisma_module_1 = require("../prisma/prisma.module");
const mail_service_1 = require("../../common/mail/mail.service");
const activities_service_1 = require("./activities.service");
const activities_controller_1 = require("./activities.controller");
const chatter_service_1 = require("./chatter.service");
const chatter_controller_1 = require("./chatter.controller");
let CollaborationModule = class CollaborationModule {
};
exports.CollaborationModule = CollaborationModule;
exports.CollaborationModule = CollaborationModule = __decorate([
    (0, common_1.Module)({
        imports: [prisma_module_1.PrismaModule],
        controllers: [activities_controller_1.ActivitiesController, chatter_controller_1.ChatterController],
        providers: [activities_service_1.ActivitiesService, chatter_service_1.ChatterService, mail_service_1.MailService],
        exports: [activities_service_1.ActivitiesService, chatter_service_1.ChatterService],
    })
], CollaborationModule);
//# sourceMappingURL=collaboration.module.js.map