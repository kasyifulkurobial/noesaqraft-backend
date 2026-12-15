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
Object.defineProperty(exports, "__esModule", { value: true });
exports.canSeeInventoryCosts = exports.CostVisibility = exports.CostVisibilityInterceptor = exports.InventoryActiveGuard = void 0;
exports.toActor = toActor;
exports.assertOperationPermission = assertOperationPermission;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const inventory_constants_1 = require("./inventory.constants");
let InventoryActiveGuard = class InventoryActiveGuard {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async canActivate(context) {
        const user = context.switchToHttp().getRequest().user;
        if (!user)
            throw new common_1.ForbiddenException('Access denied: authentication required');
        const installation = await this.prisma.moduleInstallation.findUnique({
            where: { tenantId_moduleId: { tenantId: user.tenantId, moduleId: inventory_constants_1.INVENTORY_MODULE_ID } },
            select: { status: true },
        });
        if (installation?.status !== 'INSTALLED') {
            throw new common_1.ForbiddenException('The Inventory module is not installed or is disabled for this tenant.');
        }
        return true;
    }
};
exports.InventoryActiveGuard = InventoryActiveGuard;
exports.InventoryActiveGuard = InventoryActiveGuard = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], InventoryActiveGuard);
function toActor(user) {
    if (!user?.activeCompanyId) {
        throw new common_1.BadRequestException('No active company was found in your session.');
    }
    return { tenantId: user.tenantId, companyId: user.activeCompanyId, userId: user.id ?? null };
}
function assertOperationPermission(user, type, action) {
    if (user.roles?.includes('system-admin'))
        return;
    const required = inventory_constants_1.OPERATION_PERMISSIONS[type][action];
    if (!user.permissions?.includes(required)) {
        throw new common_1.ForbiddenException(`Access denied: you do not have the permission [${required}]`);
    }
}
var cost_visibility_interceptor_1 = require("../../common/cost-visibility.interceptor");
Object.defineProperty(exports, "CostVisibilityInterceptor", { enumerable: true, get: function () { return cost_visibility_interceptor_1.CostVisibilityInterceptor; } });
Object.defineProperty(exports, "CostVisibility", { enumerable: true, get: function () { return cost_visibility_interceptor_1.CostVisibility; } });
Object.defineProperty(exports, "canSeeInventoryCosts", { enumerable: true, get: function () { return cost_visibility_interceptor_1.canSeeInventoryCosts; } });
//# sourceMappingURL=inventory-access.js.map