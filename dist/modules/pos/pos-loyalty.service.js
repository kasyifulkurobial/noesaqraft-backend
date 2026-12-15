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
exports.PosLoyaltyService = exports.SPEND_PER_POINT_IDR = exports.POINT_REDEMPTION_VALUE_IDR = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
exports.POINT_REDEMPTION_VALUE_IDR = 1000;
exports.SPEND_PER_POINT_IDR = 10000;
let PosLoyaltyService = class PosLoyaltyService {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async rates(tenantId, companyId) {
        const card = await this.prisma.loyaltyProgram.findFirst({ where: { tenantId, companyId, isActive: true, programType: 'LOYALTY_CARD' }, orderBy: { createdAt: 'desc' } });
        return { spendPerPoint: card ? Number(card.spendPerPoint) : exports.SPEND_PER_POINT_IDR, pointValue: card ? Number(card.pointValue) : exports.POINT_REDEMPTION_VALUE_IDR };
    }
    async uses(programId, customerId) {
        return this.prisma.posOrder.count({ where: { loyaltyProgramId: programId, status: { not: 'CANCELLED' }, ...(customerId ? { customerId } : {}) } });
    }
    async getPrograms(tenantId, companyId) {
        const now = new Date();
        const programs = await this.prisma.loyaltyProgram.findMany({
            where: {
                tenantId,
                companyId,
                isActive: true,
                OR: [
                    { startDate: null, endDate: null },
                    { startDate: { lte: now }, endDate: null },
                    { startDate: null, endDate: { gte: now } },
                    { startDate: { lte: now }, endDate: { gte: now } },
                ],
            },
            orderBy: { createdAt: 'desc' },
        });
        return programs.map((p) => ({
            id: p.id,
            name: p.name,
            programType: p.programType,
            rewardType: p.rewardType,
            rewardValue: Number(p.rewardValue),
            minPurchase: Number(p.minPurchase),
            promoCode: p.promoCode,
            isActive: p.isActive,
            startDate: p.startDate?.toISOString() ?? null,
            endDate: p.endDate?.toISOString() ?? null,
        }));
    }
    async validateCoupon(tenantId, companyId, dto) {
        const code = dto.promoCode.trim().toUpperCase();
        const now = new Date();
        const program = await this.prisma.loyaltyProgram.findFirst({
            where: {
                tenantId,
                companyId,
                isActive: true,
                promoCode: { equals: code, mode: 'insensitive' },
            },
        });
        if (!program) {
            return {
                valid: false,
                message: `Voucher "${code}" was not found or is no longer active.`,
            };
        }
        if (program.startDate && program.startDate > now) {
            return {
                valid: false,
                message: `Voucher "${code}" is not valid yet (starts ${program.startDate.toLocaleDateString('en-GB')}).`,
            };
        }
        if (program.endDate && program.endDate < now) {
            return {
                valid: false,
                message: `Voucher "${code}" expired on ${program.endDate.toLocaleDateString('en-GB')}.`,
            };
        }
        if (program.usageLimit !== null && (await this.uses(program.id)) >= program.usageLimit) {
            return { valid: false, message: `Voucher "${code}" has reached its usage limit.` };
        }
        if (program.perCustomerLimit !== null && dto.customerId && (await this.uses(program.id, dto.customerId)) >= program.perCustomerLimit) {
            return { valid: false, message: `This member already used voucher "${code}" the maximum number of times.` };
        }
        const minPurchase = Number(program.minPurchase);
        if (dto.subtotal < minPurchase) {
            return {
                valid: false,
                message: `The voucher needs a minimum purchase of Rp ${minPurchase.toLocaleString('id-ID')}.`,
            };
        }
        const rewardValue = Number(program.rewardValue);
        let discountAmount = 0;
        if (program.rewardType === 'PERCENT') {
            discountAmount = Math.round(dto.subtotal * (rewardValue / 100));
        }
        else if (program.rewardType === 'FIXED') {
            discountAmount = Math.min(dto.subtotal, rewardValue);
        }
        else if (program.rewardType === 'POINTS') {
            discountAmount = 0;
        }
        return {
            valid: true,
            programId: program.id,
            programName: program.name,
            rewardType: program.rewardType,
            rewardValue,
            discountAmount,
            message: `Voucher "${code}" applied. You save Rp ${discountAmount.toLocaleString('id-ID')}`,
        };
    }
    async calculateRewards(tenantId, companyId, dto) {
        const programs = await this.getPrograms(tenantId, companyId);
        const rates = await this.rates(tenantId, companyId);
        let subtotalRemaining = dto.subtotal;
        let totalDiscount = 0;
        let appliedPromo = null;
        const candidates = programs.filter((p) => p.programType === 'PROMOTION' && !p.promoCode && dto.subtotal >= p.minPurchase);
        const limited = candidates.length
            ? await this.prisma.loyaltyProgram.findMany({ where: { tenantId, companyId, id: { in: candidates.map((p) => p.id) }, OR: [{ usageLimit: { not: null } }, { perCustomerLimit: { not: null } }] }, select: { id: true, usageLimit: true, perCustomerLimit: true } })
            : [];
        const limitsOf = new Map(limited.map((l) => [l.id, l]));
        const withCoupon = Boolean(dto.promoCode && dto.promoCode.trim());
        const autoPromos = [];
        for (const promo of candidates) {
            const limits = limitsOf.get(promo.id);
            if (!limits) {
                autoPromos.push(promo);
                continue;
            }
            if (withCoupon)
                continue;
            if (limits.usageLimit !== null && (await this.uses(promo.id)) >= limits.usageLimit)
                continue;
            if (limits.perCustomerLimit !== null && dto.customerId && (await this.uses(promo.id, dto.customerId)) >= limits.perCustomerLimit)
                continue;
            autoPromos.push(promo);
        }
        if (autoPromos.length > 0) {
            let maxDiscount = 0;
            let bestPromo = autoPromos[0];
            for (const promo of autoPromos) {
                let disc = 0;
                if (promo.rewardType === 'PERCENT') {
                    disc = Math.round(dto.subtotal * (promo.rewardValue / 100));
                }
                else if (promo.rewardType === 'FIXED') {
                    disc = Math.min(dto.subtotal, promo.rewardValue);
                }
                if (disc > maxDiscount) {
                    maxDiscount = disc;
                    bestPromo = promo;
                }
            }
            if (maxDiscount > 0) {
                appliedPromo = {
                    programId: bestPromo.id,
                    programName: bestPromo.name,
                    discountAmount: maxDiscount,
                };
                totalDiscount += maxDiscount;
                subtotalRemaining = Math.max(0, subtotalRemaining - maxDiscount);
            }
        }
        let appliedCoupon = null;
        let couponMessage = null;
        let bonusPoints = 0;
        if (dto.promoCode && dto.promoCode.trim()) {
            const couponRes = await this.validateCoupon(tenantId, companyId, {
                promoCode: dto.promoCode,
                subtotal: subtotalRemaining,
                customerId: dto.customerId,
            });
            if (!couponRes.valid)
                couponMessage = couponRes.message ?? null;
            const givesPoints = couponRes.valid && couponRes.rewardType === 'POINTS';
            if (givesPoints && !dto.customerId) {
                couponMessage = `Voucher "${dto.promoCode.trim().toUpperCase()}" gives bonus points: select a member first.`;
            }
            else if (couponRes.valid && (couponRes.discountAmount || givesPoints)) {
                bonusPoints = givesPoints ? Math.max(0, Math.floor(couponRes.rewardValue ?? 0)) : 0;
                appliedCoupon = {
                    programId: couponRes.programId,
                    programName: couponRes.programName,
                    discountAmount: couponRes.discountAmount ?? 0,
                    code: dto.promoCode.trim().toUpperCase(),
                    ...(bonusPoints > 0 ? { bonusPoints } : {}),
                };
                totalDiscount += couponRes.discountAmount ?? 0;
                subtotalRemaining = Math.max(0, subtotalRemaining - (couponRes.discountAmount ?? 0));
            }
        }
        let pointsRedemptionValue = 0;
        let pointsToRedeem = 0;
        let customerPoints = 0;
        if (dto.customerId) {
            const contact = await this.prisma.contact.findFirst({
                where: { id: dto.customerId, tenantId, companyId },
                select: { loyaltyPoints: true },
            });
            const currentPoints = contact?.loyaltyPoints ?? 0;
            customerPoints = currentPoints;
            const requestedRedeem = Math.max(0, dto.pointsToRedeem ?? 0);
            if (requestedRedeem > 0 && currentPoints > 0) {
                pointsToRedeem = Math.min(requestedRedeem, currentPoints, Math.ceil(subtotalRemaining / rates.pointValue));
                const maxRedemptionValue = pointsToRedeem * rates.pointValue;
                pointsRedemptionValue = Math.min(subtotalRemaining, maxRedemptionValue);
                totalDiscount += pointsRedemptionValue;
                subtotalRemaining = Math.max(0, subtotalRemaining - pointsRedemptionValue);
            }
        }
        const pointsEarnable = Math.floor(subtotalRemaining / rates.spendPerPoint) + bonusPoints;
        return {
            appliedPromo,
            appliedCoupon,
            pointsEarnable,
            pointsRedemptionValue,
            pointsToRedeem,
            totalDiscount,
            finalSubtotal: subtotalRemaining,
            customerPoints,
            spendPerPoint: rates.spendPerPoint,
            pointValue: rates.pointValue,
            couponMessage,
        };
    }
};
exports.PosLoyaltyService = PosLoyaltyService;
exports.PosLoyaltyService = PosLoyaltyService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], PosLoyaltyService);
//# sourceMappingURL=pos-loyalty.service.js.map