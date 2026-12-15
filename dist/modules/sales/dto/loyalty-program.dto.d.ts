export declare enum LoyaltyProgramTypeDto {
    PROMOTION = "PROMOTION",
    COUPON = "COUPON",
    LOYALTY_CARD = "LOYALTY_CARD",
    EWALLET = "EWALLET"
}
export declare enum LoyaltyRewardTypeDto {
    PERCENT = "PERCENT",
    FIXED = "FIXED",
    POINTS = "POINTS"
}
export declare class CreateLoyaltyProgramDto {
    name: string;
    programType: LoyaltyProgramTypeDto;
    rewardType: LoyaltyRewardTypeDto;
    rewardValue: number;
    minPurchase: number;
    promoCode?: string;
    isActive?: boolean;
    startDate?: string;
    endDate?: string;
}
export declare class QueryLoyaltyProgramDto {
    search?: string;
    programType?: LoyaltyProgramTypeDto;
    isActive?: boolean;
}
