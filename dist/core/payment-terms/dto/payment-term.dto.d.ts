import type { PaymentTermValueType } from '@nusa-erp/core-manifest';
export declare class PaymentTermLineInputDto {
    valueType: PaymentTermValueType;
    value: number;
    days: number;
    endOfMonth?: boolean;
    sequence?: number;
}
export declare class CreatePaymentTermDto {
    name: string;
    note?: string | null;
    sequence?: number;
    isActive?: boolean;
    lines: PaymentTermLineInputDto[];
}
export declare class UpdatePaymentTermDto {
    name?: string;
    note?: string | null;
    sequence?: number;
    isActive?: boolean;
    lines?: PaymentTermLineInputDto[];
}
