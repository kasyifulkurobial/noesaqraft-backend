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
exports.TagsService = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../prisma/prisma.service");
const audit_service_1 = require("../audit/audit.service");
function toDto(t) {
    return {
        id: t.id,
        companyId: t.companyId,
        name: t.name,
        colorHex: t.colorHex,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
    };
}
let TagsService = class TagsService {
    prisma;
    audit;
    constructor(prisma, audit) {
        this.prisma = prisma;
        this.audit = audit;
    }
    async list(actor) {
        const rows = await this.prisma.tag.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId },
            orderBy: { name: 'asc' },
        });
        return rows.map(toDto);
    }
    async create(actor, dto) {
        const name = dto.name.trim();
        if (!name)
            throw new common_1.BadRequestException('Tag name is required');
        const existing = await this.prisma.tag.findFirst({
            where: { companyId: actor.companyId, name },
            select: { id: true },
        });
        if (existing)
            throw new common_1.ConflictException(`Tag "${name}" already exists`);
        const created = await this.prisma.tag.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                name,
                colorHex: dto.colorHex?.trim() || null,
            },
        });
        return toDto(created);
    }
    async update(actor, id, dto) {
        const tag = await this.prisma.tag.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
        });
        if (!tag)
            throw new common_1.NotFoundException(`Tag with id ${id} not found`);
        if (dto.name) {
            const name = dto.name.trim();
            const existing = await this.prisma.tag.findFirst({
                where: { companyId: actor.companyId, name, NOT: { id } },
                select: { id: true },
            });
            if (existing)
                throw new common_1.ConflictException(`Tag "${name}" already exists`);
        }
        const updated = await this.prisma.tag.update({
            where: { id },
            data: {
                ...(dto.name ? { name: dto.name.trim() } : {}),
                ...(dto.colorHex !== undefined ? { colorHex: dto.colorHex?.trim() || null } : {}),
            },
        });
        return toDto(updated);
    }
    async delete(actor, id) {
        const tag = await this.prisma.tag.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
        });
        if (!tag)
            throw new common_1.NotFoundException(`Tag with id ${id} not found`);
        await this.prisma.tag.delete({ where: { id } });
    }
};
exports.TagsService = TagsService;
exports.TagsService = TagsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService])
], TagsService);
//# sourceMappingURL=tags.service.js.map