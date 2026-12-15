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
exports.ChatterController = void 0;
const authenticated_decorator_1 = require("../auth/decorators/authenticated.decorator");
const common_1 = require("@nestjs/common");
const auth_guard_1 = require("../auth/guards/auth.guard");
const permissions_guard_1 = require("../auth/guards/permissions.guard");
const current_user_decorator_1 = require("../auth/decorators/current-user.decorator");
const chatter_service_1 = require("./chatter.service");
const actorOf = (u) => ({
    tenantId: u.tenantId,
    companyId: u.activeCompanyId,
    userId: u.id,
    permissions: u.permissions,
    isSystemAdmin: u.roles.includes('system-admin'),
});
let ChatterController = class ChatterController {
    service;
    constructor(service) {
        this.service = service;
    }
    getFeed(user, documentType, documentId) {
        return this.service.getDocumentFeed(actorOf(user), documentType, documentId);
    }
    createMessage(user, dto) {
        return this.service.createMessage(actorOf(user), dto);
    }
    createAttachment(user, dto) {
        return this.service.createAttachment(actorOf(user), dto);
    }
    getAttachment(user, id) {
        return this.service.getAttachment(actorOf(user), id);
    }
    deleteAttachment(user, id) {
        return this.service.deleteAttachment(actorOf(user), id);
    }
};
exports.ChatterController = ChatterController;
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Get)('feed'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('documentType')),
    __param(2, (0, common_1.Query)('documentId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], ChatterController.prototype, "getFeed", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Post)('messages'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], ChatterController.prototype, "createMessage", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Post)('attachments'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], ChatterController.prototype, "createAttachment", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Get)('attachments/:id'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ChatterController.prototype, "getAttachment", null);
__decorate([
    (0, authenticated_decorator_1.Authenticated)(),
    (0, common_1.Delete)('attachments/:id'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ChatterController.prototype, "deleteAttachment", null);
exports.ChatterController = ChatterController = __decorate([
    (0, common_1.Controller)('chatter'),
    (0, common_1.UseGuards)(auth_guard_1.AuthGuard, permissions_guard_1.PermissionsGuard),
    __metadata("design:paramtypes", [chatter_service_1.ChatterService])
], ChatterController);
//# sourceMappingURL=chatter.controller.js.map