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
exports.ProductVariantsController = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const module_active_guard_1 = require("../../core/modules/module-active.guard");
const product_variants_service_1 = require("./product-variants.service");
const product_variants_dto_1 = require("./dto/product-variants.dto");
const uuid = new common_1.ParseUUIDPipe();
let ProductVariantsController = class ProductVariantsController {
    variants;
    constructor(variants) {
        this.variants = variants;
    }
    attributes(user) {
        return this.variants.attributes((0, module_active_guard_1.moduleActor)(user));
    }
    createAttribute(user, dto) {
        return this.variants.createAttribute((0, module_active_guard_1.moduleActor)(user), dto);
    }
    updateAttribute(user, id, dto) {
        return this.variants.updateAttribute((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    deleteAttribute(user, id) {
        return this.variants.deleteAttribute((0, module_active_guard_1.moduleActor)(user), id);
    }
    addValue(user, id, dto) {
        return this.variants.addValue((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    updateValue(user, id, valueId, dto) {
        return this.variants.updateValue((0, module_active_guard_1.moduleActor)(user), id, valueId, dto);
    }
    deleteValue(user, id, valueId) {
        return this.variants.deleteValue((0, module_active_guard_1.moduleActor)(user), id, valueId);
    }
    templates(user, search) {
        return this.variants.templates((0, module_active_guard_1.moduleActor)(user), typeof search === 'string' ? search.slice(0, 100) : undefined);
    }
    template(user, id) {
        return this.variants.template((0, module_active_guard_1.moduleActor)(user), id);
    }
    createTemplate(user, dto) {
        return this.variants.createTemplate((0, module_active_guard_1.moduleActor)(user), dto);
    }
    updateTemplate(user, id, dto) {
        return this.variants.updateTemplate((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    deleteTemplate(user, id) {
        return this.variants.deleteTemplate((0, module_active_guard_1.moduleActor)(user), id);
    }
    generate(user, id, dto) {
        return this.variants.generateVariants((0, module_active_guard_1.moduleActor)(user), id, dto);
    }
    variantInfo(user, id) {
        return this.variants.variantInfo((0, module_active_guard_1.moduleActor)(user), id);
    }
};
exports.ProductVariantsController = ProductVariantsController;
__decorate([
    (0, common_1.Get)('attributes'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProductVariantsController.prototype, "attributes", null);
__decorate([
    (0, common_1.Post)('attributes'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, product_variants_dto_1.AttributeDto]),
    __metadata("design:returntype", void 0)
], ProductVariantsController.prototype, "createAttribute", null);
__decorate([
    (0, common_1.Patch)('attributes/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, product_variants_dto_1.UpdateAttributeDto]),
    __metadata("design:returntype", void 0)
], ProductVariantsController.prototype, "updateAttribute", null);
__decorate([
    (0, common_1.Delete)('attributes/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.archive'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ProductVariantsController.prototype, "deleteAttribute", null);
__decorate([
    (0, common_1.Post)('attributes/:id/values'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, product_variants_dto_1.AttributeValueDto]),
    __metadata("design:returntype", void 0)
], ProductVariantsController.prototype, "addValue", null);
__decorate([
    (0, common_1.Patch)('attributes/:id/values/:valueId'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Param)('valueId', uuid)),
    __param(3, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, product_variants_dto_1.UpdateAttributeValueDto]),
    __metadata("design:returntype", void 0)
], ProductVariantsController.prototype, "updateValue", null);
__decorate([
    (0, common_1.Delete)('attributes/:id/values/:valueId'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.archive'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Param)('valueId', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], ProductVariantsController.prototype, "deleteValue", null);
__decorate([
    (0, common_1.Get)('templates'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('search')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ProductVariantsController.prototype, "templates", null);
__decorate([
    (0, common_1.Get)('templates/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ProductVariantsController.prototype, "template", null);
__decorate([
    (0, common_1.Post)('templates'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, product_variants_dto_1.CreateTemplateDto]),
    __metadata("design:returntype", void 0)
], ProductVariantsController.prototype, "createTemplate", null);
__decorate([
    (0, common_1.Patch)('templates/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, product_variants_dto_1.UpdateTemplateDto]),
    __metadata("design:returntype", void 0)
], ProductVariantsController.prototype, "updateTemplate", null);
__decorate([
    (0, common_1.Delete)('templates/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.archive'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ProductVariantsController.prototype, "deleteTemplate", null);
__decorate([
    (0, common_1.Post)('templates/:id/variants'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, product_variants_dto_1.GenerateVariantsDto]),
    __metadata("design:returntype", void 0)
], ProductVariantsController.prototype, "generate", null);
__decorate([
    (0, common_1.Get)('products/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ProductVariantsController.prototype, "variantInfo", null);
exports.ProductVariantsController = ProductVariantsController = __decorate([
    (0, common_1.Controller)('product-variants'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard),
    __metadata("design:paramtypes", [product_variants_service_1.ProductVariantsService])
], ProductVariantsController);
//# sourceMappingURL=product-variants.controller.js.map