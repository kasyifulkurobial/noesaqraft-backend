"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RetailController = exports.RetailActiveGuard = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const module_active_guard_1 = require("../../core/modules/module-active.guard");
const retail_service_1 = require("./retail.service");
const retail_dto_1 = require("./dto/retail.dto");
exports.RetailActiveGuard = (0, module_active_guard_1.ModuleActiveGuard)('retail', 'Retail');
const uuid = new common_1.ParseUUIDPipe();
const optionalUuid = new common_1.ParseUUIDPipe({ optional: true });
let RetailController = class RetailController {
    retail;
    constructor(retail) {
        this.retail = retail;
    }
    catalog(user, q) {
        return this.retail.catalog((0, module_active_guard_1.moduleActor)(user), q);
    }
    lookup(user, code, registerId) {
        return this.retail.lookup((0, module_active_guard_1.moduleActor)(user), String(code ?? '').slice(0, 100), registerId ?? null);
    }
    pricePreview(user, productId, registerId) {
        return this.retail.pricePreview((0, module_active_guard_1.moduleActor)(user), productId, registerId ?? null);
    }
    priceLists(user) {
        return this.retail.priceLists((0, module_active_guard_1.moduleActor)(user));
    }
    priceList(user, id) {
        return this.retail.priceList((0, module_active_guard_1.moduleActor)(user), id);
    }
    createPriceList(user, dto) {
        return this.retail.savePriceList((0, module_active_guard_1.moduleActor)(user), null, dto);
    }
    updatePriceList(user, id, dto) {
        return this.retail.savePriceList((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
};
exports.RetailController = RetailController;
__decorate([
    (0, common_1.Get)('catalog'),
    (0, require_permissions_decorator_1.RequirePermissions)('retail.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, retail_dto_1.RetailCatalogQueryDto]),
    __metadata("design:returntype", void 0)
], RetailController.prototype, "catalog", null);
__decorate([
    (0, common_1.Get)('lookup'),
    (0, require_permissions_decorator_1.RequirePermissions)('retail.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('code')),
    __param(2, (0, common_1.Query)('registerId', optionalUuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], RetailController.prototype, "lookup", null);
__decorate([
    (0, common_1.Get)('price-preview'),
    (0, require_permissions_decorator_1.RequirePermissions)('retail.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('productId', uuid)),
    __param(2, (0, common_1.Query)('registerId', optionalUuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], RetailController.prototype, "pricePreview", null);
__decorate([
    (0, common_1.Get)('price-lists'),
    (0, require_permissions_decorator_1.RequirePermissions)('retail.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], RetailController.prototype, "priceLists", null);
__decorate([
    (0, common_1.Get)('price-lists/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('retail.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], RetailController.prototype, "priceList", null);
__decorate([
    (0, common_1.Post)('price-lists'),
    (0, require_permissions_decorator_1.RequirePermissions)('retail.pricelists.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, retail_dto_1.PriceListDto]),
    __metadata("design:returntype", void 0)
], RetailController.prototype, "createPriceList", null);
__decorate([
    (0, common_1.Put)('price-lists/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('retail.pricelists.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, retail_dto_1.PriceListDto]),
    __metadata("design:returntype", void 0)
], RetailController.prototype, "updatePriceList", null);
exports.RetailController = RetailController = __decorate([
    (0, common_1.Controller)('retail'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, exports.RetailActiveGuard),
    __metadata("design:paramtypes", [retail_service_1.RetailService])
], RetailController);
//# sourceMappingURL=retail.controller.js.map