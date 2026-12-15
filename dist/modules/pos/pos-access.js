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
exports.PosActiveGuard = void 0;
exports.posActor = posActor;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const pos_constants_1 = require("./pos.constants");
function posActor(user) {
    if (!user?.activeCompanyId)
        throw new common_1.BadRequestException('No active company was found in your login session.');
    const permissions = new Set(user.permissions ?? []);
    return { tenantId: user.tenantId, companyId: user.activeCompanyId, userId: user.id ?? null, can: (p) => permissions.has(p) };
}
let PosActiveGuard = class PosActiveGuard {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async canActivate(context) {
        const user = context.switchToHttp().getRequest().user;
        if (!user)
            throw new common_1.ForbiddenException('Access denied: authentication required');
        const inst = await this.prisma.moduleInstallation.findUnique({
            where: { tenantId_moduleId: { tenantId: user.tenantId, moduleId: pos_constants_1.POS_MODULE_ID } },
            select: { status: true },
        });
        if (inst?.status !== 'INSTALLED')
            throw new common_1.ForbiddenException('The Point of Sale module is not installed or is disabled for this tenant.');
        return true;
    }
};
exports.PosActiveGuard = PosActiveGuard;
exports.PosActiveGuard = PosActiveGuard = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], PosActiveGuard);
//# sourceMappingURL=pos-access.js.map