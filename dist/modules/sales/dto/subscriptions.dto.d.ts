export declare enum BillingPeriodUnitDto {
    WEEK = "WEEK",
    MONTH = "MONTH",
    YEAR = "YEAR"
}
export declare enum SubscriptionStateDto {
    DRAFT = "DRAFT",
    IN_PROGRESS = "IN_PROGRESS",
    PAUSED = "PAUSED",
    CLOSED = "CLOSED",
    RENEWED = "RENEWED"
}
export declare class CreateSubscriptionPlanDto {
    name: string;
    billingPeriodValue?: number;
    billingPeriodUnit?: BillingPeriodUnitDto;
    autoCloseLimit?: number;
    sequence?: number;
    isActive?: boolean;
}
export declare class UpdateSubscriptionPlanDto {
    name?: string;
    billingPeriodValue?: number;
    billingPeriodUnit?: BillingPeriodUnitDto;
    autoCloseLimit?: number;
    sequence?: number;
    isActive?: boolean;
}
export declare class CreateSubscriptionCloseReasonDto {
    name: string;
    sequence?: number;
    isActive?: boolean;
}
export declare class UpdateSubscriptionCloseReasonDto {
    name?: string;
    sequence?: number;
    isActive?: boolean;
}
export declare class QuerySubscriptionsDto {
    page?: number;
    limit?: number;
    search?: string;
    status?: SubscriptionStateDto;
    subscriptionState?: SubscriptionStateDto;
    planId?: string;
    customerId?: string;
}
export declare class CloseSubscriptionDto {
    closeReasonId: string;
    closeReasonDetail?: string;
}
export declare class UpdateSubscriptionSettingsDto {
    planId?: string;
    nextInvoiceDate?: string;
    subscriptionEndDate?: string;
}
