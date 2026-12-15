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
exports.AccountingController = exports.AccountingActiveGuard = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
const accounting_constants_1 = require("./accounting.constants");
const accounts_service_1 = require("./accounts.service");
const entries_service_1 = require("./entries.service");
const reports_service_1 = require("./reports.service");
const bank_service_1 = require("./bank.service");
const reconcile_models_service_1 = require("./reconcile-models.service");
const reconcile_dto_1 = require("./dto/reconcile.dto");
const matching_service_1 = require("./matching.service");
const invoicing_reports_service_1 = require("../invoicing/invoicing-reports.service");
const invoicing_dto_1 = require("../invoicing/dto/invoicing.dto");
const accounting_dto_1 = require("./dto/accounting.dto");
let AccountingActiveGuard = class AccountingActiveGuard {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async canActivate(context) {
        const user = context.switchToHttp().getRequest().user;
        if (!user)
            throw new common_1.ForbiddenException('Access denied: authentication required');
        const inst = await this.prisma.moduleInstallation.findUnique({
            where: { tenantId_moduleId: { tenantId: user.tenantId, moduleId: accounting_constants_1.ACCOUNTING_MODULE_ID } },
            select: { status: true },
        });
        if (inst?.status !== 'INSTALLED')
            throw new common_1.ForbiddenException('The Accounting module is not installed or is disabled for this tenant.');
        return true;
    }
};
exports.AccountingActiveGuard = AccountingActiveGuard;
exports.AccountingActiveGuard = AccountingActiveGuard = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], AccountingActiveGuard);
function actor(user) {
    if (!user?.activeCompanyId)
        throw new common_1.BadRequestException('No active company was found in your session.');
    return { tenantId: user.tenantId, companyId: user.activeCompanyId, userId: user.id ?? null };
}
const uuid = new common_1.ParseUUIDPipe();
let AccountingController = class AccountingController {
    accounts;
    entries;
    reports;
    bank;
    reconcileModelsService;
    matching;
    invoicingReports;
    constructor(accounts, entries, reports, bank, reconcileModelsService, matching, invoicingReports) {
        this.accounts = accounts;
        this.entries = entries;
        this.reports = reports;
        this.bank = bank;
        this.reconcileModelsService = reconcileModelsService;
        this.matching = matching;
        this.invoicingReports = invoicingReports;
    }
    async overview(user) {
        const a = actor(user);
        return this.reports.overview(a, await this.matching.countDraftsNeedingReview(a));
    }
    ledger(user, q) {
        return this.reports.generalLedger(actor(user), q);
    }
    trialBalance(user, q) {
        return this.reports.trialBalance(actor(user), q.dateFrom, q.dateTo);
    }
    profitLoss(user, q) {
        return this.reports.profitLoss(actor(user), q.dateFrom, q.dateTo, q.compare ?? false);
    }
    balanceSheet(user, q) {
        return this.reports.balanceSheet(actor(user), q.asOf);
    }
    agedBalances(user, q) {
        return this.invoicingReports.agedBalances(actor(user), q.side === 'VENDOR' ? 'VENDOR' : 'CUSTOMER', q.asOf);
    }
    partnerLedger(user, q) {
        return this.invoicingReports.partnerLedger(actor(user), {
            side: q.side ?? 'ALL',
            partnerId: q.partnerId,
            dateFrom: q.dateFrom,
            dateTo: q.dateTo,
        });
    }
    listAccounts(user, q) {
        return this.accounts.list(actor(user), q);
    }
    getAccount(user, id) {
        return this.accounts.get(actor(user), id);
    }
    createAccount(user, dto) {
        return this.accounts.create(actor(user), dto);
    }
    updateAccount(user, id, dto) {
        return this.accounts.update(actor(user), id, dto);
    }
    starterChart(user) {
        return this.accounts.installStarterChart(actor(user));
    }
    journals(user) {
        return this.accounts.journals(actor(user));
    }
    updateJournal(user, id, dto) {
        return this.accounts.updateJournal(actor(user), id, dto);
    }
    listEntries(user, q) {
        return this.entries.list(actor(user), q);
    }
    getEntry(user, id) {
        return this.entries.get(actor(user), id);
    }
    createEntry(user, dto) {
        return this.entries.create(actor(user), dto);
    }
    updateEntry(user, id, dto) {
        return this.entries.update(actor(user), id, dto);
    }
    postEntry(user, id, dto) {
        return this.entries.post(actor(user), id, dto.version);
    }
    reverseEntry(user, id, dto) {
        return this.entries.reverse(actor(user), id, dto);
    }
    deleteEntry(user, id) {
        return this.entries.deleteDraft(actor(user), id);
    }
    duplicateEntry(user, id) {
        return this.entries.duplicate(actor(user), id);
    }
    resetEntryToDraft(user, id, dto) {
        return this.entries.resetToDraft(actor(user), id, dto?.version);
    }
    cancelEntry(user, id, dto) {
        return this.entries.cancel(actor(user), id, dto.version);
    }
    periods(user) {
        return this.accounts.periods(actor(user));
    }
    createPeriod(user, dto) {
        return this.accounts.createPeriod(actor(user), dto);
    }
    lockDates(user) {
        return this.accounts.lockDates(actor(user));
    }
    setLockDates(user, dto) {
        return this.accounts.setLockDates(actor(user), dto);
    }
    lockPeriod(user, id) {
        return this.accounts.setPeriodStatus(actor(user), id, 'LOCKED');
    }
    unlockPeriod(user, id, dto) {
        return this.accounts.setPeriodStatus(actor(user), id, 'OPEN', dto.reason.trim());
    }
    statementLines(user, q) {
        return this.bank.list(actor(user), q);
    }
    createStatementLines(user, dto) {
        return this.bank.create(actor(user), dto);
    }
    importBankCsv(user, dto) {
        return this.bank.importCsv(actor(user), dto);
    }
    statementLine(user, id) {
        return this.bank.get(actor(user), id);
    }
    deleteStatementLine(user, id) {
        return this.bank.remove(actor(user), id);
    }
    candidates(user, id) {
        return this.bank.candidates(actor(user), id);
    }
    match(user, dto) {
        return this.bank.match(actor(user), dto);
    }
    autoMatch(user, dto) {
        return this.bank.autoMatch(actor(user), dto.journalId);
    }
    applyModel(user, id, dto) {
        return this.bank.applyModel(actor(user), id, dto.modelId);
    }
    reconcileModels(user, includeInactive) {
        return this.reconcileModelsService.list(actor(user), includeInactive === 'true');
    }
    reconcileModel(user, id) {
        return this.reconcileModelsService.get(actor(user), id);
    }
    createReconcileModel(user, dto) {
        return this.reconcileModelsService.create(actor(user), dto);
    }
    updateReconcileModel(user, id, dto) {
        return this.reconcileModelsService.update(actor(user), id, dto);
    }
    unmatch(user, id) {
        return this.bank.unmatch(actor(user), id);
    }
    policy(user) {
        return this.matching.getPolicy(actor(user));
    }
    updatePolicy(user, dto) {
        return this.matching.updatePolicy(actor(user), dto);
    }
    matchingBills(user, q) {
        return this.matching.listBills(actor(user), q);
    }
    matchingBill(user, id) {
        return this.matching.getBill(actor(user), id);
    }
    approve(user, dto) {
        return this.matching.approve(actor(user), dto);
    }
    purchaseOrderMatch(user, id) {
        return this.matching.purchaseOrder(actor(user), id);
    }
};
exports.AccountingController = AccountingController;
__decorate([
    (0, common_1.Get)('overview'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], AccountingController.prototype, "overview", null);
__decorate([
    (0, common_1.Get)('ledger'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.QueryLedgerDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "ledger", null);
__decorate([
    (0, common_1.Get)('reports/trial-balance'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.QueryRangeDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "trialBalance", null);
__decorate([
    (0, common_1.Get)('reports/profit-loss'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.QueryRangeDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "profitLoss", null);
__decorate([
    (0, common_1.Get)('reports/balance-sheet'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.QueryAsOfDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "balanceSheet", null);
__decorate([
    (0, common_1.Get)('reports/aged-balances'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invoicing_dto_1.QueryAgedBalancesDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "agedBalances", null);
__decorate([
    (0, common_1.Get)('reports/partner-ledger'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, invoicing_dto_1.QueryPartnerLedgerDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "partnerLedger", null);
__decorate([
    (0, common_1.Get)('accounts'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.QueryAccountsDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "listAccounts", null);
__decorate([
    (0, common_1.Get)('accounts/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "getAccount", null);
__decorate([
    (0, common_1.Post)('accounts'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.accounts.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.CreateAccountDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "createAccount", null);
__decorate([
    (0, common_1.Put)('accounts/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.accounts.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, accounting_dto_1.UpdateAccountDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "updateAccount", null);
__decorate([
    (0, common_1.Post)('accounts/starter-chart'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.accounts.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "starterChart", null);
__decorate([
    (0, common_1.Get)('journals'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "journals", null);
__decorate([
    (0, common_1.Put)('journals/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.journals.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, accounting_dto_1.UpdateJournalDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "updateJournal", null);
__decorate([
    (0, common_1.Get)('entries'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.QueryEntriesDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "listEntries", null);
__decorate([
    (0, common_1.Get)('entries/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "getEntry", null);
__decorate([
    (0, common_1.Post)('entries'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.entries.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.CreateManualEntryDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "createEntry", null);
__decorate([
    (0, common_1.Put)('entries/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.entries.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, accounting_dto_1.UpdateManualEntryDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "updateEntry", null);
__decorate([
    (0, common_1.Post)('entries/:id/post'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.entries.post'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, accounting_dto_1.VersionDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "postEntry", null);
__decorate([
    (0, common_1.Post)('entries/:id/reverse'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.entries.reverse'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, accounting_dto_1.ReverseEntryDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "reverseEntry", null);
__decorate([
    (0, common_1.Delete)('entries/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.entries.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "deleteEntry", null);
__decorate([
    (0, common_1.Post)('entries/:id/duplicate'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.entries.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "duplicateEntry", null);
__decorate([
    (0, common_1.Post)('entries/:id/reset-to-draft'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.entries.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, accounting_dto_1.OptionalVersionDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "resetEntryToDraft", null);
__decorate([
    (0, common_1.Post)('entries/:id/cancel'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.entries.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, accounting_dto_1.VersionDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "cancelEntry", null);
__decorate([
    (0, common_1.Get)('periods'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "periods", null);
__decorate([
    (0, common_1.Post)('periods'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.periods.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.CreatePeriodDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "createPeriod", null);
__decorate([
    (0, common_1.Get)('lock-dates'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "lockDates", null);
__decorate([
    (0, common_1.Put)('lock-dates'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.periods.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, reconcile_dto_1.UpdateLockDatesDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "setLockDates", null);
__decorate([
    (0, common_1.Post)('periods/:id/lock'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.periods.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "lockPeriod", null);
__decorate([
    (0, common_1.Post)('periods/:id/unlock'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.periods.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, accounting_dto_1.UnlockPeriodDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "unlockPeriod", null);
__decorate([
    (0, common_1.Get)('bank/statement-lines'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.QueryStatementLinesDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "statementLines", null);
__decorate([
    (0, common_1.Post)('bank/statement-lines'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reconcile'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.CreateStatementLinesDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "createStatementLines", null);
__decorate([
    (0, common_1.Post)('bank/import-csv'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reconcile'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.ImportBankCsvDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "importBankCsv", null);
__decorate([
    (0, common_1.Get)('bank/statement-lines/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "statementLine", null);
__decorate([
    (0, common_1.Delete)('bank/statement-lines/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reconcile'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "deleteStatementLine", null);
__decorate([
    (0, common_1.Get)('bank/statement-lines/:id/candidates'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reconcile'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "candidates", null);
__decorate([
    (0, common_1.Post)('bank/matches'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reconcile'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.CreateMatchDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "match", null);
__decorate([
    (0, common_1.Post)('bank/auto-match'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reconcile'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, reconcile_dto_1.AutoMatchDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "autoMatch", null);
__decorate([
    (0, common_1.Post)('bank/statement-lines/:id/apply-model'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reconcile'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, reconcile_dto_1.ApplyReconcileModelDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "applyModel", null);
__decorate([
    (0, common_1.Get)('reconcile-models'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('includeInactive')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "reconcileModels", null);
__decorate([
    (0, common_1.Get)('reconcile-models/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "reconcileModel", null);
__decorate([
    (0, common_1.Post)('reconcile-models'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.journals.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, reconcile_dto_1.CreateReconcileModelDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "createReconcileModel", null);
__decorate([
    (0, common_1.Put)('reconcile-models/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.journals.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, reconcile_dto_1.UpdateReconcileModelDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "updateReconcileModel", null);
__decorate([
    (0, common_1.Post)('bank/matches/:id/unmatch'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.reconcile'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "unmatch", null);
__decorate([
    (0, common_1.Get)('matching/policy'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "policy", null);
__decorate([
    (0, common_1.Put)('matching/policy'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.journals.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.UpdateMatchPolicyDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "updatePolicy", null);
__decorate([
    (0, common_1.Get)('matching/bills'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.QueryMatchingBillsDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "matchingBills", null);
__decorate([
    (0, common_1.Get)('matching/bills/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "matchingBill", null);
__decorate([
    (0, common_1.Post)('matching/approvals'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.matching.approve'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, accounting_dto_1.ApproveMatchDto]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "approve", null);
__decorate([
    (0, common_1.Get)('matching/purchase-orders/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('accounting.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', uuid)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AccountingController.prototype, "purchaseOrderMatch", null);
exports.AccountingController = AccountingController = __decorate([
    (0, common_1.Controller)('accounting'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard, AccountingActiveGuard),
    __metadata("design:paramtypes", [accounts_service_1.AccountsService,
        entries_service_1.EntriesService,
        reports_service_1.ReportsService,
        bank_service_1.BankService,
        reconcile_models_service_1.ReconcileModelsService,
        matching_service_1.MatchingService,
        invoicing_reports_service_1.InvoicingReportsService])
], AccountingController);
//# sourceMappingURL=accounting.controller.js.map