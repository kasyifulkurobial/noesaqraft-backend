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
exports.PurchaseController = exports.PurchaseActiveGuard = void 0;
const common_1 = require("@nestjs/common");
const purchase_service_js_1 = require("./purchase.service.js");
const purchase_dto_js_1 = require("./dto/purchase.dto.js");
const auth_guard_js_1 = require("../../core/auth/guards/auth.guard.js");
const permissions_guard_js_1 = require("../../core/auth/guards/permissions.guard.js");
const module_active_guard_js_1 = require("../../core/modules/module-active.guard.js");
const current_user_decorator_js_1 = require("../../core/auth/decorators/current-user.decorator.js");
const require_permissions_decorator_js_1 = require("../../core/auth/decorators/require-permissions.decorator.js");
const client_1 = require("@prisma/client");
const purchase_sort_js_1 = require("./purchase-sort.js");
exports.PurchaseActiveGuard = (0, module_active_guard_js_1.ModuleActiveGuard)('purchase', 'Purchase');
const PURCHASE_ORDER_STATUSES = Object.values(client_1.PurchaseOrderStatus);
let PurchaseController = class PurchaseController {
    purchaseService;
    constructor(purchaseService) {
        this.purchaseService = purchaseService;
    }
    getActiveCompanyId(user) {
        const companyId = user?.activeCompanyId || user?.companyId;
        if (!companyId) {
            throw new common_1.BadRequestException('No active company was found in your session.');
        }
        return companyId;
    }
    hasPermission(user, code) {
        return user.permissions.includes(code) || user.permissions.includes('purchase.manage') || user.permissions.includes('*');
    }
    canApprove(user) {
        return user.permissions.includes('purchase.approve') || user.permissions.includes('*') || user.roles.includes('system-admin');
    }
    async getKpis(user) {
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.getKpis(user.tenantId, companyId);
    }
    async getOrders(user, page, limit, status, vendorId, search, isRfq, receiptStatus, invoiceStatus, startDate, endDate, sortBy, sortOrder) {
        const companyId = this.getActiveCompanyId(user);
        const receiptStatuses = parseStatusList(receiptStatus, Object.values(client_1.PurchaseOrderReceiptStatus), 'receiptStatus');
        const invoiceStatuses = parseStatusList(invoiceStatus, Object.values(client_1.PurchaseOrderInvoiceStatus), 'invoiceStatus');
        if (status && !PURCHASE_ORDER_STATUSES.includes(status)) {
            throw new common_1.BadRequestException(`Invalid status "${status}". Use one of: ${PURCHASE_ORDER_STATUSES.join(', ')}`);
        }
        if (startDate && Number.isNaN(Date.parse(startDate)))
            throw new common_1.BadRequestException('Invalid startDate');
        if (endDate && Number.isNaN(Date.parse(endDate)))
            throw new common_1.BadRequestException('Invalid endDate');
        if (sortBy && !Object.prototype.hasOwnProperty.call(purchase_sort_js_1.PURCHASE_SORT, sortBy)) {
            throw new common_1.BadRequestException(`Cannot sort by "${sortBy}". Sort by one of: ${Object.keys(purchase_sort_js_1.PURCHASE_SORT).join(', ')}`);
        }
        if (sortOrder && sortOrder !== 'asc' && sortOrder !== 'desc')
            throw new common_1.BadRequestException('sortOrder must be asc or desc');
        const pageNumber = Number.parseInt(page ?? '', 10);
        const limitNumber = Number.parseInt(limit ?? '', 10);
        return this.purchaseService.getOrders(user.tenantId, companyId, {
            page: Number.isFinite(pageNumber) && pageNumber > 0 ? pageNumber : 1,
            limit: Number.isFinite(limitNumber) && limitNumber > 0 ? limitNumber : 20,
            status: status,
            vendorId,
            search,
            isRfq: isRfq !== undefined ? isRfq === 'true' : undefined,
            receiptStatuses,
            invoiceStatuses,
            startDate,
            endDate,
            sortBy,
            sortOrder,
        });
    }
    async createOrder(user, body) {
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.createOrder(user.tenantId, companyId, user.userId, body);
    }
    async getOrder(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.getOrderById(user.tenantId, companyId, id);
    }
    async updateOrder(user, id, body) {
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.updateOrder(user.tenantId, companyId, user.userId, id, body, this.canApprove(user));
    }
    async markAsSent(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.markAsSent(user.tenantId, companyId, user.userId, id);
    }
    async confirmOrder(user, id, body) {
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.confirmOrder(user.tenantId, companyId, user.userId, id, this.canApprove(user), {
            cancelAlternatives: body?.cancelAlternatives === true,
        });
    }
    async approveOrder(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.approveOrder(user.tenantId, companyId, user.userId, id);
    }
    async lockOrder(user, id) {
        return this.purchaseService.lockOrder(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
    }
    async unlockOrder(user, id) {
        return this.purchaseService.unlockOrder(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
    }
    async resetToDraft(user, id) {
        return this.purchaseService.resetToDraft(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
    }
    async duplicateOrder(user, id) {
        return this.purchaseService.duplicateOrder(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
    }
    async deleteOrder(user, id) {
        return this.purchaseService.deleteOrder(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
    }
    async bulkAction(user, action, body) {
        const required = {
            send: 'purchase.update',
            confirm: 'purchase.confirm',
            approve: 'purchase.approve',
            cancel: 'purchase.cancel',
        };
        const permission = required[action];
        if (!permission)
            throw new common_1.BadRequestException('Unknown mass action');
        if (!(action === 'approve' ? this.canApprove(user) : this.hasPermission(user, permission))) {
            throw new common_1.ForbiddenException('You do not have permission to run this action');
        }
        if (action === 'cancel' && (!body.reason || body.reason.trim().length < 3)) {
            throw new common_1.BadRequestException('The cancellation reason must be at least 3 characters');
        }
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.bulkAction(user.tenantId, companyId, user.userId, action, body.ids, {
            reason: body.reason,
            canApprove: this.canApprove(user),
        });
    }
    async getSettings(user) {
        return this.purchaseService.getSettings(user.tenantId, this.getActiveCompanyId(user));
    }
    async saveSettings(user, body) {
        return this.purchaseService.saveSettings(user.tenantId, this.getActiveCompanyId(user), user.userId, body);
    }
    async getAnalysis(user, groupBy, startDate, endDate) {
        return this.purchaseService.getAnalysis(user.tenantId, this.getActiveCompanyId(user), { groupBy, startDate, endDate });
    }
    async cancelOrder(user, id, body) {
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.cancelOrder(user.tenantId, companyId, user.userId, id, body.reason);
    }
    async getOrderPdf(user, id, type, res) {
        const companyId = this.getActiveCompanyId(user);
        const pdfBuffer = await this.purchaseService.generateOrderPdf(user.tenantId, companyId, id, type || 'rfq');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="purchase-${id}.pdf"`);
        res.end(pdfBuffer);
    }
    async getVendorPrices(user, vendorId, productId) {
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.getVendorPrices(user.tenantId, companyId, {
            vendorId,
            productId,
        });
    }
    async createVendorPrice(user, body) {
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.createVendorPrice(user.tenantId, companyId, user.userId, body);
    }
    async updateVendorPrice(user, id, body) {
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.updateVendorPrice(user.tenantId, companyId, user.userId, id, body);
    }
    async deleteVendorPrice(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.deleteVendorPrice(user.tenantId, companyId, user.userId, id);
    }
    async getSuggestedPrice(user, vendorId, productId, quantity, uomId, date, currencyCode) {
        if (!vendorId || !productId) {
            throw new common_1.BadRequestException('The vendorId and productId parameters are required');
        }
        if (uomId && !/^[0-9a-f-]{36}$/i.test(uomId))
            throw new common_1.BadRequestException('Invalid unit of measure ID');
        if (date && Number.isNaN(Date.parse(date)))
            throw new common_1.BadRequestException('Invalid date');
        if (currencyCode && !/^[A-Za-z]{3,10}$/.test(currencyCode))
            throw new common_1.BadRequestException('Invalid currency code');
        const companyId = this.getActiveCompanyId(user);
        const qty = quantity ? Number(quantity) : 1;
        if (!Number.isFinite(qty) || qty <= 0)
            throw new common_1.BadRequestException('The quantity must be a number greater than 0');
        return this.purchaseService.getSuggestedVendorPrice(user.tenantId, companyId, vendorId, productId, qty, { uomId: uomId || null, date: date ? new Date(date) : undefined, currencyCode: currencyCode?.toUpperCase() });
    }
    async createAlternative(user, body) {
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.createAlternativeRfq(user.tenantId, companyId, user.userId, body);
    }
    async getPriceComparison(user, alternativeGroupId) {
        const companyId = this.getActiveCompanyId(user);
        return this.purchaseService.getPriceComparison(user.tenantId, companyId, alternativeGroupId);
    }
};
exports.PurchaseController = PurchaseController;
__decorate([
    (0, common_1.Get)('kpis'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.read'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "getKpis", null);
__decorate([
    (0, common_1.Get)('orders'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.read'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('page')),
    __param(2, (0, common_1.Query)('limit')),
    __param(3, (0, common_1.Query)('status')),
    __param(4, (0, common_1.Query)('vendorId')),
    __param(5, (0, common_1.Query)('search')),
    __param(6, (0, common_1.Query)('isRfq')),
    __param(7, (0, common_1.Query)('receiptStatus')),
    __param(8, (0, common_1.Query)('invoiceStatus')),
    __param(9, (0, common_1.Query)('startDate')),
    __param(10, (0, common_1.Query)('endDate')),
    __param(11, (0, common_1.Query)('sortBy')),
    __param(12, (0, common_1.Query)('sortOrder')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String, String, String, String, String, String, String, String, String, String]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "getOrders", null);
__decorate([
    (0, common_1.Post)('orders'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.create'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, purchase_dto_js_1.CreatePurchaseOrderDto]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "createOrder", null);
__decorate([
    (0, common_1.Get)('orders/:id'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.read'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "getOrder", null);
__decorate([
    (0, common_1.Put)('orders/:id'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.update'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, purchase_dto_js_1.UpdatePurchaseOrderDto]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "updateOrder", null);
__decorate([
    (0, common_1.Post)('orders/:id/send'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.update'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "markAsSent", null);
__decorate([
    (0, common_1.Post)('orders/:id/confirm'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.confirm'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, purchase_dto_js_1.ConfirmPurchaseOrderDto]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "confirmOrder", null);
__decorate([
    (0, common_1.Post)('orders/:id/approve'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.approve'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "approveOrder", null);
__decorate([
    (0, common_1.Post)('orders/:id/lock'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.update'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "lockOrder", null);
__decorate([
    (0, common_1.Post)('orders/:id/unlock'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.manage'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "unlockOrder", null);
__decorate([
    (0, common_1.Post)('orders/:id/reset-to-draft'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.update'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "resetToDraft", null);
__decorate([
    (0, common_1.Post)('orders/:id/duplicate'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.create'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "duplicateOrder", null);
__decorate([
    (0, common_1.Delete)('orders/:id'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.cancel'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "deleteOrder", null);
__decorate([
    (0, common_1.Post)('orders-bulk/:action'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.read'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('action')),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, purchase_dto_js_1.PurchaseBulkActionDto]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "bulkAction", null);
__decorate([
    (0, common_1.Get)('settings'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.read'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "getSettings", null);
__decorate([
    (0, common_1.Put)('settings'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.manage'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, purchase_dto_js_1.PurchaseSettingsDto]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "saveSettings", null);
__decorate([
    (0, common_1.Get)('reports/analysis'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.reports.read'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('groupBy')),
    __param(2, (0, common_1.Query)('startDate')),
    __param(3, (0, common_1.Query)('endDate')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "getAnalysis", null);
__decorate([
    (0, common_1.Post)('orders/:id/cancel'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.cancel'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, purchase_dto_js_1.CancelPurchaseOrderDto]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "cancelOrder", null);
__decorate([
    (0, common_1.Get)('orders/:id/pdf'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.read'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Query)('type')),
    __param(3, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, Object]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "getOrderPdf", null);
__decorate([
    (0, common_1.Get)('pricelists'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.read'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('vendorId')),
    __param(2, (0, common_1.Query)('productId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "getVendorPrices", null);
__decorate([
    (0, common_1.Post)('pricelists'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.pricelists.manage'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, purchase_dto_js_1.CreateVendorProductPriceDto]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "createVendorPrice", null);
__decorate([
    (0, common_1.Put)('pricelists/:id'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.pricelists.manage'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, purchase_dto_js_1.UpdateVendorProductPriceDto]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "updateVendorPrice", null);
__decorate([
    (0, common_1.Delete)('pricelists/:id'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.pricelists.manage'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "deleteVendorPrice", null);
__decorate([
    (0, common_1.Get)('pricelists/suggest'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.read'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('vendorId')),
    __param(2, (0, common_1.Query)('productId')),
    __param(3, (0, common_1.Query)('quantity')),
    __param(4, (0, common_1.Query)('uomId')),
    __param(5, (0, common_1.Query)('date')),
    __param(6, (0, common_1.Query)('currencyCode')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String, String, String, String]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "getSuggestedPrice", null);
__decorate([
    (0, common_1.Post)('alternatives'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.create'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, purchase_dto_js_1.CreateAlternativeRfqDto]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "createAlternative", null);
__decorate([
    (0, common_1.Get)('comparison/:alternativeGroupId'),
    (0, require_permissions_decorator_js_1.RequirePermissions)('purchase.read'),
    __param(0, (0, current_user_decorator_js_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('alternativeGroupId', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PurchaseController.prototype, "getPriceComparison", null);
exports.PurchaseController = PurchaseController = __decorate([
    (0, common_1.Controller)('purchase'),
    (0, common_1.UseGuards)(auth_guard_js_1.AuthGuard, permissions_guard_js_1.PermissionsGuard, exports.PurchaseActiveGuard),
    __metadata("design:paramtypes", [purchase_service_js_1.PurchaseService])
], PurchaseController);
function parseStatusList(value, allowed, name) {
    if (!value)
        return undefined;
    const list = value.split(',').map((v) => v.trim()).filter(Boolean);
    const unknown = list.find((v) => !allowed.includes(v));
    if (unknown)
        throw new common_1.BadRequestException(`Invalid ${name} "${unknown}". Use one of: ${allowed.join(', ')}`);
    return list;
}
//# sourceMappingURL=purchase.controller.js.map