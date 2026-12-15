import type { OperationScheduleBucket, OperationTypeCardDto, StockOperationType } from '@nusa-erp/core-manifest';
export declare const SCHEDULE_BUCKET_KEYS: OperationScheduleBucket[];
export declare function startOfDay(now?: Date): Date;
export declare function scheduleBucketRange(bucket: OperationScheduleBucket, startToday: Date): {
    gte?: Date;
    lt?: Date;
};
export declare function scheduleBucketOf(date: Date, startToday: Date): OperationScheduleBucket;
export interface DashboardWarehouse {
    id: string | null;
    name: string;
    code: string;
}
export interface DashboardOperationTypeConfig {
    id: string;
    warehouseId: string | null;
    warehouseName: string | null;
    warehouseCode: string | null;
    type: StockOperationType;
    name: string;
    sequencePrefix: string;
    showOnDashboard: boolean;
    sequence: number;
}
export interface DashboardOperation {
    type: StockOperationType;
    status: string;
    warehouseId: string | null;
    operationTypeId?: string | null;
    scheduledDate: Date;
    backorderOfId: string | null;
}
export declare function buildOperationCards(warehouses: DashboardWarehouse[], openOperations: DashboardOperation[], configs?: DashboardOperationTypeConfig[], now?: Date): OperationTypeCardDto[];
