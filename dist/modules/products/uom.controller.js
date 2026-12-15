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
exports.UomController = void 0;
const common_1 = require("@nestjs/common");
const uom_service_1 = require("./uom.service");
const uom_dto_1 = require("./dto/uom.dto");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
let UomController = class UomController {
    uomService;
    constructor(uomService) {
        this.uomService = uomService;
    }
    async getCategories(user) {
        return this.uomService.getCategories(user.tenantId);
    }
    async createCategory(user, dto) {
        return this.uomService.createCategory(user.tenantId, user.userId, dto);
    }
    async getUoms(user, categoryId, activeOnly) {
        return this.uomService.getUoms(user.tenantId, categoryId, activeOnly === 'true');
    }
    async createUom(user, dto) {
        return this.uomService.createUom(user.tenantId, user.userId, dto);
    }
    async updateUom(user, id, dto) {
        return this.uomService.updateUom(user.tenantId, user.userId, id, dto);
    }
    async deleteUom(user, id) {
        return this.uomService.deleteUom(user.tenantId, user.userId, id);
    }
    async convert(user, dto) {
        return this.uomService.convert(user.tenantId, dto);
    }
};
exports.UomController = UomController;
__decorate([
    (0, common_1.Get)('categories'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], UomController.prototype, "getCategories", null);
__decorate([
    (0, common_1.Post)('categories'),
    (0, common_1.HttpCode)(common_1.HttpStatus.CREATED),
    (0, require_permissions_decorator_1.RequirePermissions)('products.uom.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, uom_dto_1.CreateUomCategoryDto]),
    __metadata("design:returntype", Promise)
], UomController.prototype, "createCategory", null);
__decorate([
    (0, common_1.Get)(),
    (0, require_permissions_decorator_1.RequirePermissions)('products.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('categoryId')),
    __param(2, (0, common_1.Query)('activeOnly')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", Promise)
], UomController.prototype, "getUoms", null);
__decorate([
    (0, common_1.Post)(),
    (0, common_1.HttpCode)(common_1.HttpStatus.CREATED),
    (0, require_permissions_decorator_1.RequirePermissions)('products.uom.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, uom_dto_1.CreateUomDto]),
    __metadata("design:returntype", Promise)
], UomController.prototype, "createUom", null);
__decorate([
    (0, common_1.Patch)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('products.uom.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, uom_dto_1.UpdateUomDto]),
    __metadata("design:returntype", Promise)
], UomController.prototype, "updateUom", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, require_permissions_decorator_1.RequirePermissions)('products.uom.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], UomController.prototype, "deleteUom", null);
__decorate([
    (0, common_1.Post)('convert'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, require_permissions_decorator_1.RequirePermissions)('products.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, uom_dto_1.ConvertUomDto]),
    __metadata("design:returntype", Promise)
], UomController.prototype, "convert", null);
exports.UomController = UomController = __decorate([
    (0, common_1.Controller)('uom'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard),
    __metadata("design:paramtypes", [uom_service_1.UomService])
], UomController);
//# sourceMappingURL=uom.controller.js.map