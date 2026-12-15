"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ManufacturingModule = void 0;
const common_1 = require("@nestjs/common");
const inventory_module_1 = require("../inventory/inventory.module");
const bom_service_1 = require("./bom.service");
const manufacturing_controller_1 = require("./manufacturing.controller");
const manufacturing_integration_listener_1 = require("./manufacturing-integration.listener");
const productions_service_1 = require("./productions.service");
const subcontracting_service_1 = require("./subcontracting.service");
let ManufacturingModule = class ManufacturingModule {
};
exports.ManufacturingModule = ManufacturingModule;
exports.ManufacturingModule = ManufacturingModule = __decorate([
    (0, common_1.Module)({
        imports: [inventory_module_1.InventoryModule],
        controllers: [manufacturing_controller_1.ManufacturingController],
        providers: [manufacturing_controller_1.ManufacturingActiveGuard, bom_service_1.BomService, productions_service_1.ProductionsService, manufacturing_integration_listener_1.ManufacturingIntegrationListener, subcontracting_service_1.SubcontractingService],
    })
], ManufacturingModule);
//# sourceMappingURL=manufacturing.module.js.map