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
exports.SalesController = void 0;
const loyalty_program_dto_1 = require("./dto/loyalty-program.dto");
const common_1 = require("@nestjs/common");
const sales_service_1 = require("./sales.service");
const sales_dto_1 = require("./dto/sales.dto");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
let SalesController = class SalesController {
    salesService;
    constructor(salesService) {
        this.salesService = salesService;
    }
    getActiveCompanyId(user) {
        const companyId = user?.activeCompanyId || user?.companyId;
        if (!companyId) {
            throw new common_1.BadRequestException('No active company found in your session');
        }
        return companyId;
    }
    async getDashboard(user) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.getDashboardMetrics(user.tenantId, companyId);
    }
    async findQuotations(user, query) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.findQuotations(user.tenantId, companyId, query);
    }
    async findOrders(user, query) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.findOrders(user.tenantId, companyId, query);
    }
    async findSalesCustomers(user, search, hasOrdersOnly, page, limit) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.findSalesCustomers(user.tenantId, companyId, {
            search,
            hasOrdersOnly: hasOrdersOnly === 'false' ? false : true,
            page: Math.max(1, parseInt(page ?? '1', 10) || 1),
            limit: Math.min(100, Math.max(1, parseInt(limit ?? '20', 10) || 20)),
        });
    }
    async findOrdersToUpsell(user, query) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.findOrders(user.tenantId, companyId, {
            ...query,
            invoiceStatus: 'UPSELLING',
        });
    }
    async findLoyaltyPrograms(user, query) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.findLoyaltyPrograms(user.tenantId, companyId, query);
    }
    async createLoyaltyProgram(user, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.createLoyaltyProgram(user.tenantId, companyId, user.userId, dto);
    }
    async deleteLoyaltyProgram(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.deleteLoyaltyProgram(user.tenantId, companyId, user.userId, id);
    }
    async getReportingBreakdown(user, groupBy, startDate, endDate) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.getReportingBreakdown(user.tenantId, companyId, {
            groupBy,
            startDate,
            endDate,
        });
    }
    async findOrdersToInvoice(user, query) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.findOrders(user.tenantId, companyId, {
            ...query,
            invoiceStatus: 'TO_INVOICE',
        });
    }
    async findById(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.findById(user.tenantId, companyId, id);
    }
    async createSalesOrder(user, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.createSalesOrder(user.tenantId, companyId, user.userId, dto);
    }
    async updateSalesOrder(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.updateSalesOrder(user.tenantId, companyId, user.userId, id, dto);
    }
    async markAsSent(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.markAsSent(user.tenantId, companyId, user.userId, id);
    }
    async confirmOrder(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.confirmOrder(user.tenantId, companyId, user.userId, id);
    }
    async cancelOrder(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.cancelOrder(user.tenantId, companyId, user.userId, id, dto);
    }
    async getOrderPdf(user, id, type, res) {
        const companyId = this.getActiveCompanyId(user);
        const pdfBuffer = await this.salesService.generateOrderPdf(user.tenantId, companyId, id, type || 'quotation');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="sales-${id}.pdf"`);
        res.end(pdfBuffer);
    }
    async lockOrder(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.lockOrder(user.tenantId, companyId, user.userId, id);
    }
    async unlockOrder(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.unlockOrder(user.tenantId, companyId, user.userId, id);
    }
    async setToQuotation(user, id) {
        const companyId = this.getActiveCompanyId(user);
        const canCancel = user.permissions.includes('sales.cancel') || user.permissions.includes('sales.manage') || user.permissions.includes('*');
        return this.salesService.setToQuotation(user.tenantId, companyId, user.userId, id, canCancel);
    }
    async sendOrderEmail(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.sendOrderEmail(user.tenantId, companyId, user.userId, id, dto);
    }
    async getWhatsAppShare(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.salesService.getWhatsAppShare(user.tenantId, companyId, id);
    }
};
exports.SalesController = SalesController;
__decorate([
    (0, common_1.Get)('dashboard'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "getDashboard", null);
__decorate([
    (0, common_1.Get)('quotations'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, sales_dto_1.QuerySalesOrderDto]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "findQuotations", null);
__decorate([
    (0, common_1.Get)('orders'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, sales_dto_1.QuerySalesOrderDto]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "findOrders", null);
__decorate([
    (0, common_1.Get)('customers'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('search')),
    __param(2, (0, common_1.Query)('hasOrdersOnly')),
    __param(3, (0, common_1.Query)('page')),
    __param(4, (0, common_1.Query)('limit')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String, String]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "findSalesCustomers", null);
__decorate([
    (0, common_1.Get)('orders/upselling'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, sales_dto_1.QuerySalesOrderDto]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "findOrdersToUpsell", null);
__decorate([
    (0, common_1.Get)('loyalty-programs'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, loyalty_program_dto_1.QueryLoyaltyProgramDto]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "findLoyaltyPrograms", null);
__decorate([
    (0, common_1.Post)('loyalty-programs'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage', 'pos.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, loyalty_program_dto_1.CreateLoyaltyProgramDto]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "createLoyaltyProgram", null);
__decorate([
    (0, common_1.Delete)('loyalty-programs/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage', 'pos.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "deleteLoyaltyProgram", null);
__decorate([
    (0, common_1.Get)('reports/breakdown'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('groupBy')),
    __param(2, (0, common_1.Query)('startDate')),
    __param(3, (0, common_1.Query)('endDate')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "getReportingBreakdown", null);
__decorate([
    (0, common_1.Get)('orders/to-invoice'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, sales_dto_1.QuerySalesOrderDto]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "findOrdersToInvoice", null);
__decorate([
    (0, common_1.Get)('orders/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "findById", null);
__decorate([
    (0, common_1.Post)('orders'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, sales_dto_1.CreateSalesOrderDto]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "createSalesOrder", null);
__decorate([
    (0, common_1.Patch)('orders/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, sales_dto_1.UpdateSalesOrderDto]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "updateSalesOrder", null);
__decorate([
    (0, common_1.Post)('orders/:id/mark-sent'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "markAsSent", null);
__decorate([
    (0, common_1.Post)('orders/:id/confirm'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.confirm'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "confirmOrder", null);
__decorate([
    (0, common_1.Post)('orders/:id/cancel'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.cancel'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, sales_dto_1.CancelSalesOrderDto]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "cancelOrder", null);
__decorate([
    (0, common_1.Get)('orders/:id/pdf'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Query)('type')),
    __param(3, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, Object]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "getOrderPdf", null);
__decorate([
    (0, common_1.Post)('orders/:id/lock'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "lockOrder", null);
__decorate([
    (0, common_1.Post)('orders/:id/unlock'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "unlockOrder", null);
__decorate([
    (0, common_1.Post)('orders/:id/set-to-quotation'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "setToQuotation", null);
__decorate([
    (0, common_1.Post)('orders/:id/send-email'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, sales_dto_1.SendOrderEmailDto]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "sendOrderEmail", null);
__decorate([
    (0, common_1.Get)('orders/:id/whatsapp-share'),
    (0, require_permissions_decorator_1.RequirePermissions)('sales.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SalesController.prototype, "getWhatsAppShare", null);
exports.SalesController = SalesController = __decorate([
    (0, common_1.Controller)('sales'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard),
    __metadata("design:paramtypes", [sales_service_1.SalesService])
], SalesController);
//# sourceMappingURL=sales.controller.js.map