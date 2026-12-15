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
exports.PosController = void 0;
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const pos_access_1 = require("./pos-access");
const pos_config_service_1 = require("./pos-config.service");
const pos_sessions_service_1 = require("./pos-sessions.service");
const pos_orders_service_1 = require("./pos-orders.service");
const pos_refunds_service_1 = require("./pos-refunds.service");
const pos_reports_service_1 = require("./pos-reports.service");
const pos_loyalty_service_1 = require("./pos-loyalty.service");
const pos_loyalty_admin_service_1 = require("./pos-loyalty-admin.service");
const pos_dto_1 = require("./dto/pos.dto");
const uuid = new common_1.ParseUUIDPipe();
let PosController = class PosController {
    config;
    sessions;
    orders;
    refunds;
    reports;
    loyalty;
    loyaltyAdmin;
    constructor(config, sessions, orders, refunds, reports, loyalty, loyaltyAdmin) {
        this.config = config;
        this.sessions = sessions;
        this.orders = orders;
        this.refunds = refunds;
        this.reports = reports;
        this.loyalty = loyalty;
        this.loyaltyAdmin = loyaltyAdmin;
    }
    overview(user) {
        return this.reports.overview((0, pos_access_1.posActor)(user));
    }
    registers(user) {
        return this.config.registers((0, pos_access_1.posActor)(user));
    }
    register(user, id) {
        return this.config.register((0, pos_access_1.posActor)(user), id);
    }
    createRegister(user, dto) {
        return this.config.createRegister((0, pos_access_1.posActor)(user), dto);
    }
    updateRegister(user, id, dto) {
        return this.config.updateRegister((0, pos_access_1.posActor)(user), id, dto);
    }
    catalog(user, id, q) {
        return this.orders.catalog((0, pos_access_1.posActor)(user), id, q);
    }
    lots(user, id, productId) {
        return this.orders.lots((0, pos_access_1.posActor)(user), id, productId);
    }
    lookup(user, id, q) {
        return this.orders.lookup((0, pos_access_1.posActor)(user), id, q.code);
    }
    paymentMethods(user) {
        return this.config.paymentMethods((0, pos_access_1.posActor)(user));
    }
    createPaymentMethod(user, dto) {
        return this.config.createPaymentMethod((0, pos_access_1.posActor)(user), dto);
    }
    updatePaymentMethod(user, id, dto) {
        return this.config.updatePaymentMethod((0, pos_access_1.posActor)(user), id, dto);
    }
    loyaltyPrograms(user) {
        const actor = (0, pos_access_1.posActor)(user);
        return this.loyalty.getPrograms(actor.tenantId, actor.companyId);
    }
    manageList(user) {
        return this.loyaltyAdmin.list((0, pos_access_1.posActor)(user));
    }
    manageGet(user, id) {
        return this.loyaltyAdmin.get((0, pos_access_1.posActor)(user), id);
    }
    manageCreate(user, dto) {
        return this.loyaltyAdmin.save((0, pos_access_1.posActor)(user), null, dto);
    }
    manageUpdate(user, id, dto) {
        return this.loyaltyAdmin.save((0, pos_access_1.posActor)(user), id, dto);
    }
    validateCoupon(user, dto) {
        const actor = (0, pos_access_1.posActor)(user);
        return this.loyalty.validateCoupon(actor.tenantId, actor.companyId, dto);
    }
    calculateRewards(user, dto) {
        const actor = (0, pos_access_1.posActor)(user);
        return this.loyalty.calculateRewards(actor.tenantId, actor.companyId, dto);
    }
    listSessions(user, q) {
        return this.sessions.list((0, pos_access_1.posActor)(user), q);
    }
    session(user, id) {
        return this.sessions.summary((0, pos_access_1.posActor)(user), id);
    }
    openSession(user, dto) {
        return this.sessions.open((0, pos_access_1.posActor)(user), dto);
    }
    startClosing(user, id, dto) {
        return this.sessions.setClosing((0, pos_access_1.posActor)(user), id, dto.version, true);
    }
    resume(user, id, dto) {
        return this.sessions.setClosing((0, pos_access_1.posActor)(user), id, dto.version, false);
    }
    closeSession(user, id, dto) {
        return this.sessions.close((0, pos_access_1.posActor)(user), id, dto);
    }
    listOrders(user, q) {
        return this.orders.list((0, pos_access_1.posActor)(user), q);
    }
    orderByKey(user, key) {
        return this.orders.getByKey((0, pos_access_1.posActor)(user), key);
    }
    order(user, id) {
        return this.orders.get((0, pos_access_1.posActor)(user), id);
    }
    async receiptPdf(user, id, res) {
        const file = await this.reports.receiptPdf((0, pos_access_1.posActor)(user), id);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
        res.send(file.buffer);
    }
    checkout(user, dto) {
        return this.orders.checkout((0, pos_access_1.posActor)(user), dto);
    }
    verifyPayment(user, id, paymentId, dto) {
        return this.orders.verifyPayment((0, pos_access_1.posActor)(user), id, paymentId, dto);
    }
    cancelOrder(user, id, dto) {
        return this.orders.cancel((0, pos_access_1.posActor)(user), id, dto);
    }
    refund(user, id, dto) {
        return this.refunds.refund((0, pos_access_1.posActor)(user), id, dto);
    }
    payments(user, q) {
        return this.reports.payments((0, pos_access_1.posActor)(user), q);
    }
    report(user, q) {
        return this.reports.report((0, pos_access_1.posActor)(user), q);
    }
    productOrders(user, id) {
        return this.reports.relatedCount((0, pos_access_1.posActor)(user), { productId: id });
    }
    contactOrders(user, id) {
        return this.reports.relatedCount((0, pos_access_1.posActor)(user), { customerId: id });
    }
};
exports.PosController = PosController;
__decorate([
    (0, common_1.Get)('overview'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "overview", null);
__decorate([
    (0, common_1.Get)('registers'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "registers", null);
__decorate([
    (0, common_1.Get)('registers/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "register", null);
__decorate([
    (0, common_1.Post)('registers'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, pos_dto_1.RegisterDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "createRegister", null);
__decorate([
    (0, common_1.Put)('registers/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, pos_dto_1.RegisterDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "updateRegister", null);
__decorate([
    (0, common_1.Get)('registers/:id/catalog'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.sell'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, pos_dto_1.QueryCatalogDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "catalog", null);
__decorate([
    (0, common_1.Get)('registers/:id/lots'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.sell'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Query)('productId', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "lots", null);
__decorate([
    (0, common_1.Get)('registers/:id/lookup'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.sell'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, pos_dto_1.LookupDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "lookup", null);
__decorate([
    (0, common_1.Get)('payment-methods'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "paymentMethods", null);
__decorate([
    (0, common_1.Post)('payment-methods'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, pos_dto_1.PaymentMethodDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "createPaymentMethod", null);
__decorate([
    (0, common_1.Put)('payment-methods/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, pos_dto_1.PaymentMethodDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "updatePaymentMethod", null);
__decorate([
    (0, common_1.Get)('loyalty/programs'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "loyaltyPrograms", null);
__decorate([
    (0, common_1.Get)('loyalty/manage'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "manageList", null);
__decorate([
    (0, common_1.Get)('loyalty/manage/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "manageGet", null);
__decorate([
    (0, common_1.Post)('loyalty/manage'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, pos_dto_1.LoyaltyProgramDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "manageCreate", null);
__decorate([
    (0, common_1.Put)('loyalty/manage/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.config.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, pos_dto_1.LoyaltyProgramDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "manageUpdate", null);
__decorate([
    (0, common_1.Post)('loyalty/validate-coupon'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.sell'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, pos_dto_1.ValidateCouponDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "validateCoupon", null);
__decorate([
    (0, common_1.Post)('loyalty/calculate-rewards'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.sell'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, pos_dto_1.CalculateRewardsDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "calculateRewards", null);
__decorate([
    (0, common_1.Get)('sessions'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, pos_dto_1.QuerySessionsDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "listSessions", null);
__decorate([
    (0, common_1.Get)('sessions/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "session", null);
__decorate([
    (0, common_1.Post)('sessions'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.sessions.open'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, pos_dto_1.OpenSessionDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "openSession", null);
__decorate([
    (0, common_1.Post)('sessions/:id/closing'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.sessions.close'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, pos_dto_1.SessionVersionDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "startClosing", null);
__decorate([
    (0, common_1.Post)('sessions/:id/resume'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.sessions.close'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, pos_dto_1.SessionVersionDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "resume", null);
__decorate([
    (0, common_1.Post)('sessions/:id/close'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.sessions.close'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, pos_dto_1.CloseSessionDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "closeSession", null);
__decorate([
    (0, common_1.Get)('orders'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, pos_dto_1.QueryOrdersDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "listOrders", null);
__decorate([
    (0, common_1.Get)('orders/by-key/:key'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.sell'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('key', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "orderByKey", null);
__decorate([
    (0, common_1.Get)('orders/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "order", null);
__decorate([
    (0, common_1.Get)('orders/:id/pdf'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", Promise)
], PosController.prototype, "receiptPdf", null);
__decorate([
    (0, common_1.Post)('orders'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.sell'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, pos_dto_1.CheckoutDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "checkout", null);
__decorate([
    (0, common_1.Post)('orders/:id/payments/:paymentId/verify'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.payments.verify'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Param)('paymentId', uuid)),
    __param(3, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, pos_dto_1.VerifyPaymentDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "verifyPayment", null);
__decorate([
    (0, common_1.Post)('orders/:id/cancel'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.sell'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, pos_dto_1.CancelOrderDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "cancelOrder", null);
__decorate([
    (0, common_1.Post)('orders/:id/refunds'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.orders.refund'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, pos_dto_1.RefundDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "refund", null);
__decorate([
    (0, common_1.Get)('payments'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, pos_dto_1.QueryPaymentsDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "payments", null);
__decorate([
    (0, common_1.Get)('reports/summary'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, pos_dto_1.QueryReportDto]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "report", null);
__decorate([
    (0, common_1.Get)('integrations/products/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "productOrders", null);
__decorate([
    (0, common_1.Get)('integrations/contacts/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('pos.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PosController.prototype, "contactOrders", null);
exports.PosController = PosController = __decorate([
    (0, common_1.Controller)('pos'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, pos_access_1.PosActiveGuard),
    __metadata("design:paramtypes", [pos_config_service_1.PosConfigService,
        pos_sessions_service_1.PosSessionsService,
        pos_orders_service_1.PosOrdersService,
        pos_refunds_service_1.PosRefundsService,
        pos_reports_service_1.PosReportsService,
        pos_loyalty_service_1.PosLoyaltyService,
        pos_loyalty_admin_service_1.PosLoyaltyAdminService])
], PosController);
//# sourceMappingURL=pos.controller.js.map