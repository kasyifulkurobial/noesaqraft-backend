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
exports.PosLoyaltyAdminService = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const pos_config_service_1 = require("./pos-config.service");
const toDto = (p) => ({
    id: p.id,
    name: p.name,
    programType: p.programType,
    rewardType: p.rewardType,
    rewardValue: Number(p.rewardValue),
    minPurchase: Number(p.minPurchase),
    promoCode: p.promoCode,
    usageLimit: p.usageLimit,
    perCustomerLimit: p.perCustomerLimit,
    spendPerPoint: Number(p.spendPerPoint),
    pointValue: Number(p.pointValue),
    isActive: p.isActive,
    startDate: p.startDate?.toISOString() ?? null,
    endDate: p.endDate?.toISOString() ?? null,
});
let PosLoyaltyAdminService = class PosLoyaltyAdminService {
    prisma;
    config;
    constructor(prisma, config) {
        this.prisma = prisma;
        this.config = config;
    }
    async list(actor) {
        const rows = await this.prisma.loyaltyProgram.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId }, orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }] });
        const counts = await this.prisma.posOrder.groupBy({ by: ['loyaltyProgramId'], where: { tenantId: actor.tenantId, companyId: actor.companyId, loyaltyProgramId: { not: null }, status: { not: 'CANCELLED' } }, _count: { _all: true } });
        const uses = new Map(counts.map((c) => [c.loyaltyProgramId, c._count._all]));
        return rows.map((r) => ({ ...toDto(r), uses: uses.get(r.id) ?? 0 }));
    }
    async get(actor, id) {
        const row = await this.prisma.loyaltyProgram.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!row)
            throw new common_1.NotFoundException('Loyalty program not found');
        return toDto(row);
    }
    async save(actor, id, dto) {
        const code = dto.promoCode?.trim() ? dto.promoCode.trim().toUpperCase() : null;
        if (dto.programType === 'COUPON' && !code)
            throw new common_1.BadRequestException('A voucher needs a code');
        if (dto.programType === 'LOYALTY_CARD' && code)
            throw new common_1.BadRequestException('A loyalty card has no code');
        if (dto.rewardType === 'PERCENT' && dto.rewardValue > 100)
            throw new common_1.BadRequestException('A percentage reward cannot be more than 100');
        if (dto.startDate && dto.endDate && new Date(dto.endDate) < new Date(dto.startDate))
            throw new common_1.BadRequestException('The end date is before the start date');
        if (id)
            await this.get(actor, id);
        if (code) {
            const dup = await this.prisma.loyaltyProgram.findFirst({ where: { tenantId: actor.tenantId, companyId: actor.companyId, promoCode: { equals: code, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) }, select: { id: true } });
            if (dup)
                throw new common_1.ConflictException(`The code ${code} is already used by another program`);
        }
        const data = {
            name: dto.name.trim(),
            programType: dto.programType,
            rewardType: dto.rewardType,
            rewardValue: dto.rewardValue,
            minPurchase: dto.minPurchase,
            promoCode: code,
            usageLimit: dto.usageLimit ?? null,
            perCustomerLimit: dto.perCustomerLimit ?? null,
            ...(dto.spendPerPoint ? { spendPerPoint: dto.spendPerPoint } : {}),
            ...(dto.pointValue ? { pointValue: dto.pointValue } : {}),
            startDate: dto.startDate ? new Date(dto.startDate) : null,
            endDate: dto.endDate ? new Date(dto.endDate) : null,
            isActive: dto.isActive,
        };
        const row = id
            ? await this.prisma.loyaltyProgram.update({ where: { id }, data })
            : await this.prisma.loyaltyProgram.create({ data: { ...data, tenantId: actor.tenantId, companyId: actor.companyId } });
        await this.config.log(actor, id ? 'pos.loyalty.updated' : 'pos.loyalty.created', row.id, { name: row.name, type: row.programType, active: row.isActive }, 'LoyaltyProgram');
        return toDto(row);
    }
};
exports.PosLoyaltyAdminService = PosLoyaltyAdminService;
exports.PosLoyaltyAdminService = PosLoyaltyAdminService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        pos_config_service_1.PosConfigService])
], PosLoyaltyAdminService);
//# sourceMappingURL=pos-loyalty-admin.service.js.map