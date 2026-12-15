declare const PAYMENT_TYPES: readonly ["CASH", "BANK_TRANSFER", "QRIS"];
declare const ORDER_STATUSES: readonly ["DRAFT", "COMPLETED", "CANCELLED", "PARTIALLY_REFUNDED", "REFUNDED"];
export declare class RegisterDto {
    code: string;
    name: string;
    warehouseId: string;
    stockLocationId: string;
    cashJournalId: string;
    defaultCustomerId?: string | null;
    differenceAccountId?: string | null;
    maxDiscountPercent: number;
    cashRoundingStep?: number;
    isActive?: boolean;
}
export declare class PaymentMethodDto {
    name: string;
    type: (typeof PAYMENT_TYPES)[number];
    journalId?: string | null;
    sequence?: number;
    isActive?: boolean;
}
export declare class OpenSessionDto {
    registerId: string;
    openingCash: number;
}
export declare class SessionVersionDto {
    version: number;
}
export declare class CloseSessionDto extends SessionVersionDto {
    countedCash: number;
    differenceReason?: string | null;
}
export declare class QuerySessionsDto {
    registerId?: string;
    status?: 'OPEN' | 'CLOSING' | 'CLOSED';
    page?: number;
    limit?: number;
}
export declare class QueryCatalogDto {
    search?: string;
    categoryId?: string;
}
export declare class LookupDto {
    code: string;
}
export declare class CheckoutLineDto {
    productId: string;
    quantity: number;
    uomId?: string;
    lotId?: string;
    discountPercent?: number;
}
export declare class CheckoutPaymentDto {
    paymentMethodId: string;
    amount: number;
    reference?: string | null;
    verified?: boolean;
}
export declare class CheckoutDto {
    idempotencyKey: string;
    sessionId: string;
    customerId?: string | null;
    lines: CheckoutLineDto[];
    payments: CheckoutPaymentDto[];
    loyaltyProgramId?: string | null;
    couponCode?: string | null;
    loyaltyPointsSpent?: number;
    loyaltyDiscountAmount?: number;
}
export declare class ValidateCouponDto {
    promoCode: string;
    subtotal: number;
    customerId?: string | null;
}
export declare class CalculateRewardsDto {
    subtotal: number;
    customerId?: string | null;
    promoCode?: string | null;
    pointsToRedeem?: number;
}
export declare class VerifyPaymentDto {
    version: number;
    reference: string;
}
export declare class CancelOrderDto {
    version: number;
    reason: string;
}
export declare class QueryOrdersDto {
    status?: (typeof ORDER_STATUSES)[number];
    sessionId?: string;
    registerId?: string;
    customerId?: string;
    productId?: string;
    search?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
}
export declare class QueryPaymentsDto {
    methodType?: (typeof PAYMENT_TYPES)[number];
    verificationStatus?: 'PENDING' | 'VERIFIED';
    sessionId?: string;
    page?: number;
    limit?: number;
}
export declare class RefundLineDto {
    orderLineId: string;
    quantity: number;
    restock: boolean;
}
export declare class RefundDto {
    idempotencyKey: string;
    paymentMethodId: string;
    sessionId?: string | null;
    reason: string;
    reference?: string | null;
    confirmed: boolean;
    lines: RefundLineDto[];
}
export declare class QueryReportDto {
    dateFrom?: string;
    dateTo?: string;
    registerId?: string;
}
export declare class LoyaltyProgramDto {
    name: string;
    programType: 'LOYALTY_CARD' | 'PROMOTION' | 'COUPON';
    rewardType: 'PERCENT' | 'FIXED' | 'POINTS';
    rewardValue: number;
    minPurchase: number;
    promoCode?: string | null;
    usageLimit?: number | null;
    perCustomerLimit?: number | null;
    spendPerPoint?: number;
    pointValue?: number;
    startDate?: string | null;
    endDate?: string | null;
    isActive: boolean;
}
export {};
