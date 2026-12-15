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
exports.TaxesController = void 0;
const authenticated_decorator_1 = require("../auth/decorators/authenticated.decorator");
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../auth/guards/auth.guard");
const permissions_guard_1 = require("../auth/guards/permissions.guard");
const require_permissions_decorator_1 = require("../auth/decorators/require-permissions.decorator");
const current_user_decorator_1 = require("../auth/decorators/current-user.decorator");
const taxes_service_1 = require("./taxes.service");
const tax_code_dto_1 = require("./dto/tax-code.dto");
const actorOf = (u) => ({ tenantId: u.tenantId, companyId: u.activeCompanyId, userId: u.id });
let TaxesController = class TaxesController {
    taxes;
    constructor(taxes) {
        this.taxes = taxes;
    }
    list(user, q) {
        return this.taxes.list(actorOf(user), q);
    }
    create(user, dto) {
        return this.taxes.create(actorOf(user), dto);
    }
    update(user, id, dto) {
        return this.taxes.update(actorOf(user), id, dto);
    }
    listWithholding(user, q) {
        return this.taxes.listWithholding(actorOf(user), q);
    }
    createWithholding(user, dto) {
        return this.taxes.createWithholding(actorOf(user), dto);
    }
    putWithholding(user, id, dto) {
        return this.taxes.updateWithholding(actorOf(user), id, dto);
    }
    patchWithholding(user, id, dto) {
        return this.taxes.updateWithholding(actorOf(user), id, dto);
    }
};
exports.TaxesController = TaxesController;
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Get)(),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, tax_code_dto_1.QueryTaxCodesDto]),
    __metadata("design:returntype", void 0)
], TaxesController.prototype, "list", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, tax_code_dto_1.CreateTaxCodeDto]),
    __metadata("design:returntype", void 0)
], TaxesController.prototype, "create", null);
__decorate([
    (0, common_1.Patch)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, tax_code_dto_1.UpdateTaxCodeDto]),
    __metadata("design:returntype", void 0)
], TaxesController.prototype, "update", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Get)('withholding'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, tax_code_dto_1.QueryTaxCodesDto]),
    __metadata("design:returntype", void 0)
], TaxesController.prototype, "listWithholding", null);
__decorate([
    (0, common_1.Post)('withholding'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, tax_code_dto_1.CreateWithholdingTaxCodeDto]),
    __metadata("design:returntype", void 0)
], TaxesController.prototype, "createWithholding", null);
__decorate([
    (0, common_1.Put)('withholding/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, tax_code_dto_1.UpdateWithholdingTaxCodeDto]),
    __metadata("design:returntype", void 0)
], TaxesController.prototype, "putWithholding", null);
__decorate([
    (0, common_1.Patch)('withholding/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, tax_code_dto_1.UpdateWithholdingTaxCodeDto]),
    __metadata("design:returntype", void 0)
], TaxesController.prototype, "patchWithholding", null);
exports.TaxesController = TaxesController = __decorate([
    (0, common_1.Controller)('taxes'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard),
    __metadata("design:paramtypes", [taxes_service_1.TaxesService])
], TaxesController);
//# sourceMappingURL=taxes.controller.js.map