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
exports.QuotationTemplatesController = exports.QuotationTemplatesActiveGuard = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const module_active_guard_1 = require("../../core/modules/module-active.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const quotation_templates_service_1 = require("./quotation-templates.service");
const sales_dto_1 = require("./dto/sales.dto");
function toActor(user) {
    const companyId = user?.activeCompanyId || user?.companyId;
    if (!companyId) {
        throw new common_1.BadRequestException('No active company found in your session');
    }
    return {
        tenantId: user.tenantId,
        companyId,
        userId: user.userId || user.id,
    };
}
exports.QuotationTemplatesActiveGuard = (0, module_active_guard_1.ModuleActiveGuard)('sales', 'Sales');
let QuotationTemplatesController = class QuotationTemplatesController {
    service;
    constructor(service) {
        this.service = service;
    }
    async list(user) {
        return this.service.list(toActor(user));
    }
    async getById(user, id) {
        return this.service.getById(toActor(user), id);
    }
    async create(user, dto) {
        return this.service.create(toActor(user), dto);
    }
    async update(user, id, dto) {
        return this.service.update(toActor(user), id, dto);
    }
    async delete(user, id) {
        return this.service.delete(toActor(user), id);
    }
};
exports.QuotationTemplatesController = QuotationTemplatesController;
__decorate([
    (0, common_1.Get)(),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], QuotationTemplatesController.prototype, "list", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe({ version: '4' }))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], QuotationTemplatesController.prototype, "getById", null);
__decorate([
    (0, common_1.Post)(),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, sales_dto_1.CreateQuotationTemplateDto]),
    __metadata("design:returntype", Promise)
], QuotationTemplatesController.prototype, "create", null);
__decorate([
    (0, common_1.Put)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe({ version: '4' }))),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, sales_dto_1.UpdateQuotationTemplateDto]),
    __metadata("design:returntype", Promise)
], QuotationTemplatesController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe({ version: '4' }))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], QuotationTemplatesController.prototype, "delete", null);
exports.QuotationTemplatesController = QuotationTemplatesController = __decorate([
    (0, common_1.Controller)('sales/quotation-templates'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, exports.QuotationTemplatesActiveGuard),
    __metadata("design:paramtypes", [quotation_templates_service_1.QuotationTemplatesService])
], QuotationTemplatesController);
//# sourceMappingURL=quotation-templates.controller.js.map