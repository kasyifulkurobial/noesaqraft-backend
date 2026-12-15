import { PrismaService } from '../../core/prisma/prisma.service';
import type { CalculateRewardsResultDto, CouponValidationResultDto, PosLoyaltyProgramDto } from '@nusa-erp/core-manifest';
import { CalculateRewardsDto, ValidateCouponDto } from './dto/pos.dto';
export declare const POINT_REDEMPTION_VALUE_IDR = 1000;
export declare const SPEND_PER_POINT_IDR = 10000;
export interface LoyaltyRates {
    spendPerPoint: number;
    pointValue: number;
}
export declare class PosLoyaltyService {
    private readonly prisma;
    constructor(prisma: PrismaService);
    rates(tenantId: string, companyId: string): Promise<LoyaltyRates>;
    private uses;
    getPrograms(tenantId: string, companyId: string): Promise<PosLoyaltyProgramDto[]>;
    validateCoupon(tenantId: string, companyId: string, dto: ValidateCouponDto): Promise<CouponValidationResultDto>;
    calculateRewards(tenantId: string, companyId: string, dto: CalculateRewardsDto): Promise<CalculateRewardsResultDto>;
}
