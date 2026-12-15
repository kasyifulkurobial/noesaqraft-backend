export declare class ReconcileModelLineDto {
    accountId: string;
    label?: string | null;
    amountType: 'PERCENTAGE' | 'FIXED';
    amount: number;
}
export declare class CreateReconcileModelDto {
    name: string;
    journalId?: string | null;
    lines: ReconcileModelLineDto[];
}
export declare class UpdateReconcileModelDto {
    name?: string;
    isActive?: boolean;
    journalId?: string | null;
    lines?: ReconcileModelLineDto[];
}
export declare class ApplyReconcileModelDto {
    modelId: string;
}
export declare class UpdateLockDatesDto {
    fiscalLockDate?: string | null;
    taxLockDate?: string | null;
    saleLockDate?: string | null;
    purchaseLockDate?: string | null;
    hardLockDate?: string | null;
}
export declare class AutoMatchDto {
    journalId: string;
}
