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
exports.InvoicingController = exports.InvoicingActiveGuard = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const invoicing_constants_1 = require("./invoicing.constants");
const invoices_service_1 = require("./invoices.service");
const payments_service_1 = require("./payments.service");
const order_invoicing_service_1 = require("./order-invoicing.service");
const invoicing_reports_service_1 = require("./invoicing-reports.service");
const invoicing_pdf_service_1 = require("./invoicing-pdf.service");
const efaktur_service_1 = require("./efaktur.service");
const withholding_service_1 = require("./withholding.service");
const invoicing_dto_1 = require("./dto/invoicing.dto");
let InvoicingActiveGuard = class InvoicingActiveGuard {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async canActivate(context) {
        const user = context.switchToHttp().getRequest().user;
        if (!user)
            throw new common_1.ForbiddenException('Akses ditolak: Autentikasi diperlukan');
        const inst = await this.prisma.moduleInstallation.findUnique({
            where: { tenantId_moduleId: { tenantId: user.tenantId, moduleId: invoicing_constants_1.INVOICING_MODULE_ID } },
            select: { status: true },
        });
        if (inst?.status !== 'INSTALLED')
            throw new common_1.ForbiddenException('The Invoicing module is not installed or is disabled for this tenant.');
        return true;
    }
};
exports.InvoicingActiveGuard = InvoicingActiveGuard;
exports.InvoicingActiveGuard = InvoicingActiveGuard = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], InvoicingActiveGuard);
function actor(user) {
    if (!user?.activeCompanyId)
        throw new common_1.BadRequestException('No active company was found in your session.');
    return { tenantId: user.tenantId, companyId: user.activeCompanyId, userId: user.id ?? null };
}
function sendPdf(res, file) {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(file.buffer);
}
const uuid = new common_1.ParseUUIDPipe();
let InvoicingController = class InvoicingController {
    invoices;
    payments;
    orders;
    reports;
    pdf;
    efaktur;
    withholding;
    constructor(invoices, payments, orders, reports, pdf, efaktur, withholding) {
        this.invoices = invoices;
        this.payments = payments;
        this.orders = orders;
        this.reports = reports;
        this.pdf = pdf;
        this.efaktur = efaktur;
        this.withholding = withholding;
    }
    overview(user) {
        return this.reports.overview(actor(user));
    }
    partnerBalances(user, q) {
        return this.reports.partnerBalances(actor(user), q.side === 'VENDOR' ? 'VENDOR' : 'CUSTOMER', q.asOf);
    }
    agedBalances(user, q) {
        return this.reports.agedBalances(actor(user), q.side === 'VENDOR' ? 'VENDOR' : 'CUSTOMER', q.asOf);
    }
    partnerLedger(user, q) {
        return this.reports.partnerLedger(actor(user), {
            side: q.side ?? 'ALL',
            partnerId: q.partnerId,
            dateFrom: q.dateFrom,
            dateTo: q.dateTo,
        });
    }
    list(user, q) {
        return this.invoices.list(actor(user), q);
    }
    get(user, id) {
        return this.invoices.get(actor(user), id);
    }
    create(user, dto) {
        return this.invoices.create(actor(user), dto);
    }
    update(user, id, dto) {
        return this.invoices.update(actor(user), id, dto);
    }
    post(user, id, dto) {
        return this.invoices.post(actor(user), id, dto.version);
    }
    cancel(user, id, dto) {
        return this.invoices.cancel(actor(user), id, dto);
    }
    creditNote(user, id) {
        return this.invoices.createCreditNote(actor(user), id);
    }
    deleteDraft(user, id) {
        return this.invoices.deleteDraft(actor(user), id);
    }
    duplicate(user, id) {
        return this.invoices.duplicate(actor(user), id);
    }
    resetToDraft(user, id, dto) {
        return this.invoices.resetToDraft(actor(user), id, dto?.version);
    }
    async invoicePdf(user, id, res) {
        sendPdf(res, await this.pdf.invoicePdf(actor(user), id));
    }
    efakturList(user, q) {
        return this.efaktur.list(actor(user), q.from, q.to);
    }
    efakturExport(user, dto) {
        return this.efaktur.exportXml(actor(user), dto.invoiceIds);
    }
    efakturUpdate(user, id, dto) {
        return this.efaktur.update(actor(user), id, dto);
    }
    withholdingList(user, q) {
        return this.withholding.list(actor(user), q);
    }
    withholdingSummary(user, q) {
        return this.withholding.summary(actor(user), q.from, q.to);
    }
    withholdingUpdate(user, id, dto) {
        return this.withholding.update(actor(user), id, dto);
    }
    outstandingCredits(user, id) {
        return this.invoices.outstandingCredits(actor(user), id);
    }
    applyCredit(user, id, dto) {
        return this.invoices.applyCredit(actor(user), id, dto);
    }
    removeCredit(user, id, allocationId) {
        return this.invoices.removeCredit(actor(user), id, allocationId);
    }
    listPayments(user, q) {
        return this.payments.list(actor(user), q);
    }
    getPayment(user, id) {
        return this.payments.get(actor(user), id);
    }
    registerPayment(user, dto) {
        return this.payments.register(actor(user), dto);
    }
    refundPayment(user, id, dto) {
        return this.payments.refund(actor(user), id, dto);
    }
    cancelPayment(user, id, dto) {
        return this.payments.cancel(actor(user), id, dto);
    }
    async paymentPdf(user, id, res) {
        sendPdf(res, await this.pdf.paymentPdf(actor(user), id));
    }
    salesOrderSummary(user, id) {
        return this.orders.orderSummary(actor(user), 'sales', id);
    }
    invoiceSalesOrder(user, id, dto) {
        return this.orders.fromSalesOrder(actor(user), id, dto);
    }
    purchaseOrderSummary(user, id) {
        return this.orders.orderSummary(actor(user), 'purchase', id);
    }
    billPurchaseOrder(user, id, dto) {
        return this.orders.fromPurchaseOrder(actor(user), id, dto);
    }
    contactSummary(user, id) {
        return this.orders.contactSummary(actor(user), id);
    }
    accounts(user) {
        const mayReadLedger = user.roles.includes('system-admin') || user.permissions.some((p) => p === 'accounting.read' || p === 'accounting.reports.read');
        return this.reports.accounts(actor(user), mayReadLedger);
    }
    renameAccount(user, id, dto) {
        const mayReadLedger = user.roles.includes('system-admin') || user.permissions.some((p) => p === 'accounting.read' || p === 'accounting.reports.read');
        return this.reports.renameAccount(actor(user), id, dto, mayReadLedger);
    }
    journals(user) {
        return this.reports.journals(actor(user));
    }
    createJournal(user, dto) {
        return this.reports.createPaymentJournal(actor(user), dto);
    }
};
exports.InvoicingController = InvoicingController;
__decorate([
    (0, common_1.Get)('overview'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "overview", null);
__decorate([
    (0, common_1.Get)('reports/partner-balances'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invoicing_dto_1.QueryAgedBalancesDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "partnerBalances", null);
__decorate([
    (0, common_1.Get)('reports/aged-balances'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invoicing_dto_1.QueryAgedBalancesDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "agedBalances", null);
__decorate([
    (0, common_1.Get)('reports/partner-ledger'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invoicing_dto_1.QueryPartnerLedgerDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "partnerLedger", null);
__decorate([
    (0, common_1.Get)('invoices'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invoicing_dto_1.QueryInvoicesDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('invoices/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "get", null);
__decorate([
    (0, common_1.Post)('invoices'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invoicing_dto_1.CreateInvoiceDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "create", null);
__decorate([
    (0, common_1.Put)('invoices/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, invoicing_dto_1.UpdateInvoiceDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "update", null);
__decorate([
    (0, common_1.Post)('invoices/:id/post'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.post'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, invoicing_dto_1.VersionDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "post", null);
__decorate([
    (0, common_1.Post)('invoices/:id/cancel'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.cancel'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, invoicing_dto_1.CancelDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "cancel", null);
__decorate([
    (0, common_1.Post)('invoices/:id/credit-note'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "creditNote", null);
__decorate([
    (0, common_1.Delete)('invoices/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "deleteDraft", null);
__decorate([
    (0, common_1.Post)('invoices/:id/duplicate'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "duplicate", null);
__decorate([
    (0, common_1.Post)('invoices/:id/reset-to-draft'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.cancel'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, invoicing_dto_1.OptionalVersionDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "resetToDraft", null);
__decorate([
    (0, common_1.Get)('invoices/:id/pdf'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", Promise)
], InvoicingController.prototype, "invoicePdf", null);
__decorate([
    (0, common_1.Get)('efaktur'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invoicing_dto_1.QueryEfakturDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "efakturList", null);
__decorate([
    (0, common_1.Post)('efaktur/export'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.post'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invoicing_dto_1.ExportEfakturDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "efakturExport", null);
__decorate([
    (0, common_1.Patch)('invoices/:id/efaktur'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.post'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, invoicing_dto_1.UpdateEfakturDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "efakturUpdate", null);
__decorate([
    (0, common_1.Get)('withholding-certificates'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invoicing_dto_1.QueryWithholdingCertificatesDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "withholdingList", null);
__decorate([
    (0, common_1.Get)('withholding-certificates/summary'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invoicing_dto_1.QueryEfakturDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "withholdingSummary", null);
__decorate([
    (0, common_1.Patch)('withholding-certificates/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.post'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, invoicing_dto_1.UpdateWithholdingCertificateDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "withholdingUpdate", null);
__decorate([
    (0, common_1.Get)('invoices/:id/credits'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "outstandingCredits", null);
__decorate([
    (0, common_1.Post)('invoices/:id/credits'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.payments.register'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, invoicing_dto_1.ApplyCreditDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "applyCredit", null);
__decorate([
    (0, common_1.Post)('invoices/:id/credits/:allocationId/remove'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.payments.register'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Param)('allocationId', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "removeCredit", null);
__decorate([
    (0, common_1.Get)('payments'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.payments.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invoicing_dto_1.QueryPaymentsDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "listPayments", null);
__decorate([
    (0, common_1.Get)('payments/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.payments.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "getPayment", null);
__decorate([
    (0, common_1.Post)('payments'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.payments.register'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invoicing_dto_1.RegisterPaymentDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "registerPayment", null);
__decorate([
    (0, common_1.Post)('payments/:id/refund'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.payments.register'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, invoicing_dto_1.RefundPaymentDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "refundPayment", null);
__decorate([
    (0, common_1.Post)('payments/:id/cancel'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.cancel', 'invoicing.payments.register'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, invoicing_dto_1.CancelDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "cancelPayment", null);
__decorate([
    (0, common_1.Get)('payments/:id/pdf'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.payments.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", Promise)
], InvoicingController.prototype, "paymentPdf", null);
__decorate([
    (0, common_1.Get)('integrations/sales-orders/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "salesOrderSummary", null);
__decorate([
    (0, common_1.Post)('integrations/sales-orders/:id/invoice'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, invoicing_dto_1.CreateFromSalesOrderDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "invoiceSalesOrder", null);
__decorate([
    (0, common_1.Get)('integrations/purchase-orders/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "purchaseOrderSummary", null);
__decorate([
    (0, common_1.Post)('integrations/purchase-orders/:id/bill'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, invoicing_dto_1.CreateFromPurchaseOrderDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "billPurchaseOrder", null);
__decorate([
    (0, common_1.Get)('integrations/contacts/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "contactSummary", null);
__decorate([
    (0, common_1.Get)('accounts'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "accounts", null);
__decorate([
    (0, common_1.Put)('accounts/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, invoicing_dto_1.UpdateAccountDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "renameAccount", null);
__decorate([
    (0, common_1.Get)('journals'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "journals", null);
__decorate([
    (0, common_1.Post)('journals'),
    (0, require_permissions_decorator_1.RequirePermissions)('invoicing.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invoicing_dto_1.CreatePaymentJournalDto]),
    __metadata("design:returntype", void 0)
], InvoicingController.prototype, "createJournal", null);
exports.InvoicingController = InvoicingController = __decorate([
    (0, common_1.Controller)('invoicing'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, InvoicingActiveGuard),
    __metadata("design:paramtypes", [invoices_service_1.InvoicesService,
        payments_service_1.PaymentsService,
        order_invoicing_service_1.OrderInvoicingService,
        invoicing_reports_service_1.InvoicingReportsService,
        invoicing_pdf_service_1.InvoicingPdfService,
        efaktur_service_1.EfakturService,
        withholding_service_1.WithholdingService])
], InvoicingController);
//# sourceMappingURL=invoicing.controller.js.map