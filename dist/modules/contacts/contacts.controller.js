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
exports.ContactsController = void 0;
const common_1 = require("@nestjs/common");
const contacts_service_1 = require("./contacts.service");
const contact_merge_service_1 = require("./contact-merge.service");
const merge_contacts_dto_1 = require("./dto/merge-contacts.dto");
const create_contact_dto_1 = require("./dto/create-contact.dto");
const update_contact_dto_1 = require("./dto/update-contact.dto");
const query_contacts_dto_1 = require("./dto/query-contacts.dto");
const auth_guard_1 = require("../../core/auth/guards/auth.guard");
const permissions_guard_1 = require("../../core/auth/guards/permissions.guard");
const current_user_decorator_1 = require("../../core/auth/decorators/current-user.decorator");
const require_permissions_decorator_1 = require("../../core/auth/decorators/require-permissions.decorator");
let ContactsController = class ContactsController {
    contactsService;
    mergeService;
    constructor(contactsService, mergeService) {
        this.contactsService = contactsService;
        this.mergeService = mergeService;
    }
    getActiveCompanyId(user) {
        const companyId = user?.activeCompanyId || user?.companyId;
        if (!companyId) {
            throw new common_1.BadRequestException('No active company found in your session.');
        }
        return companyId;
    }
    async findAll(user, query) {
        const companyId = this.getActiveCompanyId(user);
        return this.contactsService.findAll(user.tenantId, companyId, query);
    }
    async findCustomers(user, query) {
        const companyId = this.getActiveCompanyId(user);
        query.isCustomer = true;
        return this.contactsService.findAll(user.tenantId, companyId, query);
    }
    async findVendors(user, query) {
        const companyId = this.getActiveCompanyId(user);
        query.isVendor = true;
        return this.contactsService.findAll(user.tenantId, companyId, query);
    }
    async duplicates(user, query) {
        const companyId = this.getActiveCompanyId(user);
        await this.contactsService.assertModuleActive(user.tenantId);
        return this.mergeService.findDuplicates(user.tenantId, companyId, query);
    }
    async findOne(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.contactsService.findOne(user.tenantId, companyId, id);
    }
    async create(user, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.contactsService.create(user.tenantId, companyId, user.userId, dto);
    }
    async update(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        return this.contactsService.update(user.tenantId, companyId, user.userId, id, dto);
    }
    async merge(user, id, dto) {
        const companyId = this.getActiveCompanyId(user);
        await this.contactsService.assertModuleActive(user.tenantId);
        return this.mergeService.merge(user.tenantId, companyId, user.userId, id, dto.sourceIds);
    }
    async archive(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.contactsService.archive(user.tenantId, companyId, user.userId, id);
    }
    async restore(user, id) {
        const companyId = this.getActiveCompanyId(user);
        return this.contactsService.restore(user.tenantId, companyId, user.userId, id);
    }
};
exports.ContactsController = ContactsController;
__decorate([
    (0, common_1.Get)(),
    (0, require_permissions_decorator_1.RequirePermissions)('contacts.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, query_contacts_dto_1.QueryContactsDto]),
    __metadata("design:returntype", Promise)
], ContactsController.prototype, "findAll", null);
__decorate([
    (0, common_1.Get)('customers'),
    (0, require_permissions_decorator_1.RequirePermissions)('contacts.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, query_contacts_dto_1.QueryContactsDto]),
    __metadata("design:returntype", Promise)
], ContactsController.prototype, "findCustomers", null);
__decorate([
    (0, common_1.Get)('vendors'),
    (0, require_permissions_decorator_1.RequirePermissions)('contacts.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, query_contacts_dto_1.QueryContactsDto]),
    __metadata("design:returntype", Promise)
], ContactsController.prototype, "findVendors", null);
__decorate([
    (0, common_1.Get)('duplicates'),
    (0, require_permissions_decorator_1.RequirePermissions)('contacts.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, merge_contacts_dto_1.QueryContactDuplicatesDto]),
    __metadata("design:returntype", Promise)
], ContactsController.prototype, "duplicates", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('contacts.read'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], ContactsController.prototype, "findOne", null);
__decorate([
    (0, common_1.Post)(),
    (0, common_1.HttpCode)(common_1.HttpStatus.CREATED),
    (0, require_permissions_decorator_1.RequirePermissions)('contacts.create'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, create_contact_dto_1.CreateContactDto]),
    __metadata("design:returntype", Promise)
], ContactsController.prototype, "create", null);
__decorate([
    (0, common_1.Patch)(':id'),
    (0, require_permissions_decorator_1.RequirePermissions)('contacts.update'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, update_contact_dto_1.UpdateContactDto]),
    __metadata("design:returntype", Promise)
], ContactsController.prototype, "update", null);
__decorate([
    (0, common_1.Post)(':id/merge'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, require_permissions_decorator_1.RequirePermissions)('contacts.update', 'contacts.archive'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, merge_contacts_dto_1.MergeContactsDto]),
    __metadata("design:returntype", Promise)
], ContactsController.prototype, "merge", null);
__decorate([
    (0, common_1.Post)(':id/archive'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, require_permissions_decorator_1.RequirePermissions)('contacts.archive'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], ContactsController.prototype, "archive", null);
__decorate([
    (0, common_1.Post)(':id/restore'),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    (0, require_permissions_decorator_1.RequirePermissions)('contacts.archive'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], ContactsController.prototype, "restore", null);
exports.ContactsController = ContactsController = __decorate([
    (0, common_1.Controller)('contacts'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard),
    __metadata("design:paramtypes", [contacts_service_1.ContactsService,
        contact_merge_service_1.ContactMergeService])
], ContactsController);
//# sourceMappingURL=contacts.controller.js.map