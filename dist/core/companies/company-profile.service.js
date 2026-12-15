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
exports.CompanyProfileService = void 0;
exports.companyAddress = companyAddress;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../prisma/prisma.service");
const safe_logo_1 = require("../../common/pdf/safe-logo");
function companyAddress(c) {
    const cityLine = [c.city, c.province, c.postalCode].filter(Boolean).join(' ');
    return [c.street, c.street2, cityLine].filter(Boolean).join(', ') || null;
}
let CompanyProfileService = class CompanyProfileService {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async documentHeader(tenantId, companyId) {
        const c = await this.prisma.company.findFirst({
            where: { id: companyId, tenantId },
            include: { logo: { select: { data: true } } },
        });
        if (!c)
            throw new common_1.NotFoundException('Company not found');
        return {
            name: c.legalName || c.name,
            code: c.code,
            address: companyAddress(c),
            phone: c.phone,
            email: c.email,
            npwp: c.npwp,
            isPkp: c.isPkp,
            logo: c.logo && (0, safe_logo_1.isSafeLogoImage)(Buffer.from(c.logo.data)) ? Buffer.from(c.logo.data) : null,
            receiptHeader: c.receiptHeader,
            receiptFooter: c.receiptFooter,
        };
    }
};
exports.CompanyProfileService = CompanyProfileService;
exports.CompanyProfileService = CompanyProfileService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], CompanyProfileService);
//# sourceMappingURL=company-profile.service.js.map