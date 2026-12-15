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
exports.CrmController = void 0;
const common_1 = require("@nestjs/common");
const crm_service_1 = require("./crm.service");
const crm_dto_1 = require("./dto/crm.dto");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
let CrmController = class CrmController {
    crmService;
    constructor(crmService) {
        this.crmService = crmService;
    }
    getActiveCompanyId(user) {
        const companyId = user?.activeCompanyId || user?.companyId;
        if (!companyId) {
            throw new common_1.BadRequestException('No active company found in your session');
        }
        return companyId;
    }
    async runAutoAssignment(user, body) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.autoAssignLeads(user.tenantId, companyId, body.leadIds);
    }
    async autoAssignSingleLead(user, id) {
        const companyId = this.getActiveCompanyId(user);
        const result = await this.crmService.autoAssignLeads(user.tenantId, companyId, [id]);
        return result.assignments[0] || { message: 'No eligible salesperson or team found' };
    }
    async getSalesForecast(user) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.getSalesForecast(user.tenantId, companyId);
    }
    async checkDuplicates(user, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.checkDuplicates(user.tenantId, companyId, dto);
    }
    async findCustomers(user, query) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.findCustomers(user.tenantId, companyId, query);
    }
    async findLeads(user, query) {
        const companyId = this.getActiveCompanyId(user);
        if (query.myOnly) {
            query.ownerId = user.userId;
        }
        return this.crmService.findLeads(user.tenantId, companyId, query);
    }
    async createLead(user, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.createLead(user.tenantId, companyId, user.userId, dto);
    }
    async findLeadById(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.findLeadById(user.tenantId, companyId, id);
    }
    async updateLead(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.updateLead(user.tenantId, companyId, user.userId, id, dto);
    }
    async convertLead(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.convertLead(user.tenantId, companyId, user.userId, id, dto);
    }
    async markLeadLost(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.markLost(user.tenantId, companyId, user.userId, id, dto, 'LEAD');
    }
    async reopenLead(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.reopen(user.tenantId, companyId, user.userId, id, 'LEAD');
    }
    async archiveLead(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.archiveLead(user.tenantId, companyId, user.userId, id);
    }
    async findOpportunities(user, query) {
        const companyId = this.getActiveCompanyId(user);
        if (query.myOnly) {
            query.ownerId = user.userId;
        }
        return this.crmService.findOpportunities(user.tenantId, companyId, query);
    }
    async createOpportunity(user, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.createOpportunity(user.tenantId, companyId, user.userId, dto);
    }
    async findOpportunityById(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.findOpportunityById(user.tenantId, companyId, id);
    }
    async updateOpportunity(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.updateOpportunity(user.tenantId, companyId, user.userId, id, dto);
    }
    async changeOpportunityStage(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.changeOpportunityStage(user.tenantId, companyId, user.userId, id, dto);
    }
    async markWon(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.markWon(user.tenantId, companyId, user.userId, id);
    }
    async markLost(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.markLost(user.tenantId, companyId, user.userId, id, dto);
    }
    async reopen(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.reopen(user.tenantId, companyId, user.userId, id);
    }
    async archiveOpportunity(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.archiveOpportunity(user.tenantId, companyId, user.userId, id);
    }
    async getPipeline(user, teamId, myOnly) {
        const companyId = this.getActiveCompanyId(user);
        const isMyOnly = myOnly === 'true' || myOnly === '1';
        return this.crmService.getPipeline(user.tenantId, companyId, {
            teamId: teamId || undefined,
            ownerId: isMyOnly ? user.userId : undefined,
        });
    }
    async findActivities(user, query) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.findActivities(user.tenantId, companyId, query);
    }
    async createActivity(user, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.createActivity(user.tenantId, companyId, user.userId, dto);
    }
    async findActivityById(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.findActivityById(user.tenantId, companyId, id);
    }
    async updateActivity(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.updateActivity(user.tenantId, companyId, user.userId, id, dto);
    }
    async findStages(user) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.findStages(user.tenantId, companyId);
    }
    async createStage(user, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.createStage(user.tenantId, companyId, user.userId, dto);
    }
    async updateStage(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.updateStage(user.tenantId, companyId, user.userId, id, dto);
    }
    async deleteStage(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.deleteStage(user.tenantId, companyId, user.userId, id);
    }
    async getDashboard(user) {
        const companyId = this.getActiveCompanyId(user);
        return this.crmService.getDashboard(user.tenantId, companyId);
    }
};
exports.CrmController = CrmController;
__decorate([
    (0, common_1.Post)('assignment/run'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "runAutoAssignment", null);
__decorate([
    (0, common_1.Post)('records/:id/auto-assign'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "autoAssignSingleLead", null);
__decorate([
    (0, common_1.Get)('reports/forecast'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.reports.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "getSalesForecast", null);
__decorate([
    (0, common_1.Get)('check-duplicate'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_dto_1.CheckDuplicatesDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "checkDuplicates", null);
__decorate([
    (0, common_1.Get)('customers'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_dto_1.QueryCrmCustomersDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "findCustomers", null);
__decorate([
    (0, common_1.Get)('leads'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_dto_1.QueryCrmRecordDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "findLeads", null);
__decorate([
    (0, common_1.Post)('leads'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_dto_1.CreateLeadDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "createLead", null);
__decorate([
    (0, common_1.Get)('leads/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "findLeadById", null);
__decorate([
    (0, common_1.Patch)('leads/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, crm_dto_1.UpdateLeadDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "updateLead", null);
__decorate([
    (0, common_1.Post)('leads/:id/convert'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, crm_dto_1.ConvertLeadDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "convertLead", null);
__decorate([
    (0, common_1.Post)('leads/:id/lost'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, crm_dto_1.OpportunityLostDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "markLeadLost", null);
__decorate([
    (0, common_1.Post)('leads/:id/reopen'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "reopenLead", null);
__decorate([
    (0, common_1.Post)('leads/:id/archive'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.archive'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "archiveLead", null);
__decorate([
    (0, common_1.Get)('opportunities'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_dto_1.QueryCrmRecordDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "findOpportunities", null);
__decorate([
    (0, common_1.Post)('opportunities'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_dto_1.CreateOpportunityDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "createOpportunity", null);
__decorate([
    (0, common_1.Get)('opportunities/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "findOpportunityById", null);
__decorate([
    (0, common_1.Patch)('opportunities/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, crm_dto_1.UpdateOpportunityDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "updateOpportunity", null);
__decorate([
    (0, common_1.Post)('opportunities/:id/change-stage'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, crm_dto_1.ChangeOpportunityStageDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "changeOpportunityStage", null);
__decorate([
    (0, common_1.Post)('opportunities/:id/won'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "markWon", null);
__decorate([
    (0, common_1.Post)('opportunities/:id/lost'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, crm_dto_1.OpportunityLostDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "markLost", null);
__decorate([
    (0, common_1.Post)('opportunities/:id/reopen'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "reopen", null);
__decorate([
    (0, common_1.Post)('opportunities/:id/archive'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.archive'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "archiveOpportunity", null);
__decorate([
    (0, common_1.Get)('pipeline'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('teamId')),
    __param(2, (0, common_1.Query)('myOnly')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "getPipeline", null);
__decorate([
    (0, common_1.Get)('activities'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_dto_1.QueryActivityDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "findActivities", null);
__decorate([
    (0, common_1.Post)('activities'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_dto_1.CreateActivityDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "createActivity", null);
__decorate([
    (0, common_1.Get)('activities/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "findActivityById", null);
__decorate([
    (0, common_1.Patch)('activities/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, crm_dto_1.UpdateActivityDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "updateActivity", null);
__decorate([
    (0, common_1.Get)('stages'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "findStages", null);
__decorate([
    (0, common_1.Post)('stages'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.stages.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, crm_dto_1.CreateStageDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "createStage", null);
__decorate([
    (0, common_1.Patch)('stages/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.stages.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, crm_dto_1.UpdateStageDto]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "updateStage", null);
__decorate([
    (0, common_1.Delete)('stages/:id'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.stages.manage'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "deleteStage", null);
__decorate([
    (0, common_1.Get)('dashboard'),
    (0, require_permissions_decorator_1.RequirePermissions)('crm.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], CrmController.prototype, "getDashboard", null);
exports.CrmController = CrmController = __decorate([
    (0, common_1.Controller)('crm'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard),
    __metadata("design:paramtypes", [crm_service_1.CrmService])
], CrmController);
//# sourceMappingURL=crm.controller.js.map