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
exports.moduleActor = moduleActor;
exports.ModuleActiveGuard = ModuleActiveGuard;
exports.isModuleInstalled = isModuleInstalled;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../prisma/prisma.service");
const entitlements_service_1 = require("../licensing/entitlements.service");
function moduleActor(user) {
    if (!user?.activeCompanyId)
        throw new common_1.BadRequestException('No active company found in your session.');
    const permissions = new Set(user.permissions ?? []);
    return { tenantId: user.tenantId, companyId: user.activeCompanyId, userId: user.id ?? null, can: (p) => permissions.has(p) };
}
function ModuleActiveGuard(moduleId, label) {
    let Guard = class Guard {
        prisma;
        entitlements;
        constructor(prisma, entitlements) {
            this.prisma = prisma;
            this.entitlements = entitlements;
        }
        async canActivate(context) {
            const user = context.switchToHttp().getRequest().user;
            if (!user)
                throw new common_1.ForbiddenException('Access denied: authentication required');
            const inst = await this.prisma.moduleInstallation.findUnique({
                where: { tenantId_moduleId: { tenantId: user.tenantId, moduleId } },
                select: { status: true },
            });
            if (inst?.status !== 'INSTALLED')
                throw new common_1.ForbiddenException(`The ${label} app is not installed or is disabled for this tenant.`);
            await this.entitlements.assertModuleEntitlement(moduleId);
            return true;
        }
    };
    Guard = __decorate([
        (0, common_1.Injectable)(),
        __metadata("design:paramtypes", [prisma_service_1.PrismaService,
            entitlements_service_1.EntitlementsService])
    ], Guard);
    Object.defineProperty(Guard, 'name', { value: `${label.replace(/\W/g, '')}ActiveGuard` });
    return Guard;
}
async function isModuleInstalled(prisma, tenantId, moduleId) {
    const inst = await prisma.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId, moduleId } }, select: { status: true } });
    return inst?.status === 'INSTALLED';
}
//# sourceMappingURL=module-active.guard.js.map