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
exports.ProductPackagingsController = exports.ProductPackagingsActiveGuard = void 0;
const common_1 = require("@nestjs/common");
const product_packagings_service_1 = require("./product-packagings.service");
const product_packaging_dto_1 = require("./dto/product-packaging.dto");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const module_active_guard_1 = require("../../core/modules/module-active.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
exports.ProductPackagingsActiveGuard = (0, module_active_guard_1.ModuleActiveGuard)('products', 'Products');
let ProductPackagingsController = class ProductPackagingsController {
    packagingService;
    constructor(packagingService) {
        this.packagingService = packagingService;
    }
    getActiveCompanyId(user) {
        const companyId = user?.activeCompanyId || user?.companyId;
        if (!companyId) {
            throw new common_1.BadRequestException('No active company found in your session.');
        }
        return companyId;
    }
    async lookupBarcode(user, barcode) {
        const companyId = this.getActiveCompanyId(user);
        return this.packagingService.lookupBarcode(user.tenantId, companyId, barcode);
    }
    async findByProductId(user, productId) {
        const companyId = this.getActiveCompanyId(user);
        return this.packagingService.findByProductId(user.tenantId, companyId, productId);
    }
    async create(user, productId, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.packagingService.create(user.tenantId, companyId, user.userId, productId, dto);
    }
    async findById(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.packagingService.findById(user.tenantId, companyId, id);
    }
    async update(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.packagingService.update(user.tenantId, companyId, user.userId, id, dto);
    }
    async delete(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.packagingService.delete(user.tenantId, companyId, user.userId, id);
    }
};
exports.ProductPackagingsController = ProductPackagingsController;
__decorate([
    (0, common_1.Get)('lookup-barcode/:barcode'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('barcode')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], ProductPackagingsController.prototype, "lookupBarcode", null);
__decorate([
    (0, common_1.Get)(':productId/packagings'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('productId', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], ProductPackagingsController.prototype, "findByProductId", null);
__decorate([
    (0, common_1.Post)(':productId/packagings'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('productId', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, product_packaging_dto_1.CreateProductPackagingDto]),
    __metadata("design:returntype", Promise)
], ProductPackagingsController.prototype, "create", null);
__decorate([
    (0, common_1.Get)('packagings/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], ProductPackagingsController.prototype, "findById", null);
__decorate([
    (0, common_1.Patch)('packagings/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, product_packaging_dto_1.UpdateProductPackagingDto]),
    __metadata("design:returntype", Promise)
], ProductPackagingsController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)('packagings/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], ProductPackagingsController.prototype, "delete", null);
exports.ProductPackagingsController = ProductPackagingsController = __decorate([
    (0, common_1.Controller)('products'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, exports.ProductPackagingsActiveGuard),
    __metadata("design:paramtypes", [product_packagings_service_1.ProductPackagingsService])
], ProductPackagingsController);
//# sourceMappingURL=product-packagings.controller.js.map