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
exports.UtmService = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../prisma/prisma.service");
const DEFAULT_MEDIUMS = ['Email', 'Social Media', 'Organic Search', 'Direct', 'Banner', 'Referral'];
const DEFAULT_SOURCES = ['Google', 'Facebook', 'Instagram', 'LinkedIn', 'WhatsApp', 'Newsletter'];
let UtmService = class UtmService {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async ensureDefaults(tenantId, companyId) {
        const mediumCount = await this.prisma.utmMedium.count({ where: { companyId } });
        if (mediumCount === 0) {
            await this.prisma.utmMedium.createMany({
                data: DEFAULT_MEDIUMS.map((name) => ({ tenantId, companyId, name })),
                skipDuplicates: true,
            });
        }
        const sourceCount = await this.prisma.utmSource.count({ where: { companyId } });
        if (sourceCount === 0) {
            await this.prisma.utmSource.createMany({
                data: DEFAULT_SOURCES.map((name) => ({ tenantId, companyId, name })),
                skipDuplicates: true,
            });
        }
    }
    async listCampaigns(actor, includeInactive = false) {
        const rows = await this.prisma.utmCampaign.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                ...(includeInactive ? {} : { isActive: true }),
            },
            orderBy: { name: 'asc' },
        });
        return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() }));
    }
    async createCampaign(actor, dto) {
        const name = dto.name.trim();
        if (!name)
            throw new common_1.BadRequestException('Campaign name is required');
        const existing = await this.prisma.utmCampaign.findFirst({ where: { companyId: actor.companyId, name } });
        if (existing)
            throw new common_1.ConflictException(`Campaign "${name}" already exists`);
        const created = await this.prisma.utmCampaign.create({
            data: { tenantId: actor.tenantId, companyId: actor.companyId, name, isActive: dto.isActive ?? true },
        });
        return { ...created, createdAt: created.createdAt.toISOString(), updatedAt: created.updatedAt.toISOString() };
    }
    async listMediums(actor, includeInactive = false) {
        await this.ensureDefaults(actor.tenantId, actor.companyId);
        const rows = await this.prisma.utmMedium.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                ...(includeInactive ? {} : { isActive: true }),
            },
            orderBy: { name: 'asc' },
        });
        return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() }));
    }
    async createMedium(actor, dto) {
        const name = dto.name.trim();
        if (!name)
            throw new common_1.BadRequestException('Medium name is required');
        const existing = await this.prisma.utmMedium.findFirst({ where: { companyId: actor.companyId, name } });
        if (existing)
            throw new common_1.ConflictException(`Medium "${name}" already exists`);
        const created = await this.prisma.utmMedium.create({
            data: { tenantId: actor.tenantId, companyId: actor.companyId, name, isActive: dto.isActive ?? true },
        });
        return { ...created, createdAt: created.createdAt.toISOString(), updatedAt: created.updatedAt.toISOString() };
    }
    async listSources(actor, includeInactive = false) {
        await this.ensureDefaults(actor.tenantId, actor.companyId);
        const rows = await this.prisma.utmSource.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                ...(includeInactive ? {} : { isActive: true }),
            },
            orderBy: { name: 'asc' },
        });
        return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() }));
    }
    async createSource(actor, dto) {
        const name = dto.name.trim();
        if (!name)
            throw new common_1.BadRequestException('Source name is required');
        const existing = await this.prisma.utmSource.findFirst({ where: { companyId: actor.companyId, name } });
        if (existing)
            throw new common_1.ConflictException(`Source "${name}" already exists`);
        const created = await this.prisma.utmSource.create({
            data: { tenantId: actor.tenantId, companyId: actor.companyId, name, isActive: dto.isActive ?? true },
        });
        return { ...created, createdAt: created.createdAt.toISOString(), updatedAt: created.updatedAt.toISOString() };
    }
};
exports.UtmService = UtmService;
exports.UtmService = UtmService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], UtmService);
//# sourceMappingURL=utm.service.js.map