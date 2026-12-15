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
exports.CrmLostReasonsService = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../prisma/prisma.service");
const DEFAULT_LOST_REASONS = [
    { name: 'Too Expensive', sequence: 10 },
    { name: 'Competitor Advantage', sequence: 20 },
    { name: 'Lack of Features', sequence: 30 },
    { name: 'Budget Canceled', sequence: 40 },
    { name: 'No Response / Ghosted', sequence: 50 },
];
function toDto(r) {
    return {
        id: r.id,
        companyId: r.companyId,
        name: r.name,
        sequence: r.sequence,
        isActive: r.isActive,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
    };
}
let CrmLostReasonsService = class CrmLostReasonsService {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async ensureDefaults(tenantId, companyId) {
        const count = await this.prisma.crmLostReason.count({ where: { companyId } });
        if (count > 0)
            return;
        await this.prisma.crmLostReason.createMany({
            data: DEFAULT_LOST_REASONS.map((r) => ({ tenantId, companyId, name: r.name, sequence: r.sequence })),
            skipDuplicates: true,
        });
    }
    async list(actor, includeInactive = false) {
        await this.ensureDefaults(actor.tenantId, actor.companyId);
        const rows = await this.prisma.crmLostReason.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                ...(includeInactive ? {} : { isActive: true }),
            },
            orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
        });
        return rows.map(toDto);
    }
    async create(actor, dto) {
        const name = dto.name.trim();
        if (!name)
            throw new common_1.BadRequestException('Reason name is required');
        const existing = await this.prisma.crmLostReason.findFirst({ where: { companyId: actor.companyId, name } });
        if (existing)
            throw new common_1.ConflictException(`Lost reason "${name}" already exists`);
        const created = await this.prisma.crmLostReason.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                name,
                sequence: dto.sequence ?? 10,
                isActive: dto.isActive ?? true,
            },
        });
        return toDto(created);
    }
    async update(actor, id, dto) {
        const reason = await this.prisma.crmLostReason.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
        });
        if (!reason)
            throw new common_1.NotFoundException(`Lost reason with id ${id} not found`);
        if (dto.name) {
            const name = dto.name.trim();
            const existing = await this.prisma.crmLostReason.findFirst({
                where: { companyId: actor.companyId, name, NOT: { id } },
            });
            if (existing)
                throw new common_1.ConflictException(`Lost reason "${name}" already exists`);
        }
        const updated = await this.prisma.crmLostReason.update({
            where: { id },
            data: {
                ...(dto.name ? { name: dto.name.trim() } : {}),
                ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
                ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
            },
        });
        return toDto(updated);
    }
    async delete(actor, id) {
        const reason = await this.prisma.crmLostReason.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
        });
        if (!reason)
            throw new common_1.NotFoundException(`Lost reason with id ${id} not found`);
        await this.prisma.crmLostReason.delete({ where: { id } });
    }
};
exports.CrmLostReasonsService = CrmLostReasonsService;
exports.CrmLostReasonsService = CrmLostReasonsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], CrmLostReasonsService);
//# sourceMappingURL=crm-lost-reasons.service.js.map