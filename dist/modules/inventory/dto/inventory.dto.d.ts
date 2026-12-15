declare const LOCATION_TYPES: readonly ["INTERNAL", "TRANSIT", "SUPPLIER", "CUSTOMER", "INVENTORY_ADJUSTMENT"];
declare const OPERATION_TYPES: readonly ["RECEIPT", "DELIVERY", "INTERNAL_TRANSFER", "ADJUSTMENT"];
declare const QUERY_OPERATION_TYPES: readonly ["RECEIPT", "DELIVERY", "INTERNAL_TRANSFER", "ADJUSTMENT", "PRODUCTION"];
declare const OPERATION_STATUSES: readonly ["DRAFT", "READY", "DONE", "CANCELLED"];
declare const ADJUSTMENT_REASONS: readonly ["INITIAL_STOCK", "COUNT_CORRECTION", "DAMAGED", "LOSS", "OTHER"];
declare const SCHEDULE_BUCKETS: readonly ["before", "yesterday", "today", "day_1", "day_2", "after"];
export declare class CreateWarehouseDto {
    name: string;
    code: string;
    address?: string | null;
    receptionSteps?: 'one_step' | 'two_steps' | 'three_steps';
    deliverySteps?: 'ship_only' | 'pick_ship' | 'pick_pack_ship';
}
export declare class UpdateWarehouseDto {
    name?: string;
    address?: string | null;
    isActive?: boolean;
    receptionSteps?: 'one_step' | 'two_steps' | 'three_steps';
    deliverySteps?: 'ship_only' | 'pick_ship' | 'pick_pack_ship';
}
export declare class CreateStockLocationDto {
    name: string;
    code: string;
    type: (typeof LOCATION_TYPES)[number];
    warehouseId?: string | null;
    parentId?: string | null;
    storageCategoryId?: string | null;
}
export declare class UpdateStockLocationDto {
    name?: string;
    parentId?: string | null;
    storageCategoryId?: string | null;
    isActive?: boolean;
}
export declare class QueryLocationsDto {
    type?: (typeof LOCATION_TYPES)[number];
    warehouseId?: string;
    search?: string;
    includeInactive?: boolean;
}
export declare class StockOperationLineDto {
    productId: string;
    uomId: string;
    plannedQuantity: number;
    doneQuantity?: number;
    countedQuantity?: number;
    lotId?: string | null;
    lotNumber?: string | null;
    expirationDate?: string | null;
}
export declare class CreateStockOperationDto {
    type: (typeof OPERATION_TYPES)[number];
    warehouseId?: string | null;
    operationTypeId?: string | null;
    sourceLocationId?: string;
    destinationLocationId?: string;
    partnerId?: string | null;
    scheduledDate?: string;
    adjustmentReason?: (typeof ADJUSTMENT_REASONS)[number];
    notes?: string | null;
    lines: StockOperationLineDto[];
}
export declare class UpdateStockOperationDto {
    version: number;
    sourceLocationId?: string;
    destinationLocationId?: string;
    partnerId?: string | null;
    scheduledDate?: string;
    adjustmentReason?: (typeof ADJUSTMENT_REASONS)[number];
    notes?: string | null;
    lines?: StockOperationLineDto[];
}
export declare class OperationVersionDto {
    version: number;
}
export declare class DoneQuantityDto {
    lineId: string;
    doneQuantity: number;
    lotId?: string | null;
    lotNumber?: string | null;
    expirationDate?: string | null;
}
export declare class ValidateStockOperationDto extends OperationVersionDto {
    lines?: DoneQuantityDto[];
    createBackorder?: boolean;
    confirmExpired?: boolean;
}
export declare class CancelStockOperationDto extends OperationVersionDto {
    reason: string;
}
export declare class QueryOperationsDto {
    type?: (typeof QUERY_OPERATION_TYPES)[number];
    operationTypeId?: string;
    status?: (typeof OPERATION_STATUSES)[number];
    warehouseId?: string;
    late?: boolean;
    backorders?: boolean;
    scheduleBucket?: (typeof SCHEDULE_BUCKETS)[number];
    search?: string;
    salesOrderId?: string;
    purchaseOrderId?: string;
    returnOfId?: string;
    productId?: string;
    page?: number;
    limit?: number;
}
export declare class QueryMovementsDto {
    productId?: string;
    locationId?: string;
    warehouseId?: string;
    operationId?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
}
export declare class QueryStockDto {
    groupBy?: 'product' | 'warehouse' | 'location';
    warehouseId?: string;
    locationId?: string;
    productId?: string;
    search?: string;
    page?: number;
    limit?: number;
}
export declare class QueryValuationDto {
    categoryId?: string;
    costingMethod?: 'AVCO' | 'FIFO' | 'STANDARD';
    search?: string;
    page?: number;
    limit?: number;
}
export declare class QueryValuationLayersDto {
    productId?: string;
    operationId?: string;
    search?: string;
    page?: number;
    limit?: number;
}
export declare const LOT_EXPIRATION_STATUSES: readonly ["GOOD", "EXPIRING_SOON", "EXPIRED", "NO_EXPIRY"];
export declare class QueryLotsDto {
    productId?: string;
    search?: string;
    expirationStatus?: (typeof LOT_EXPIRATION_STATUSES)[number];
    page?: number;
    limit?: number;
}
export declare class CreateLotSerialDto {
    productId: string;
    lotNumber: string;
    expirationDate?: string | null;
    useDate?: string | null;
    removalDate?: string | null;
    alertDate?: string | null;
    notes?: string | null;
}
export declare class UpdateLotSerialDto {
    expirationDate?: string | null;
    useDate?: string | null;
    removalDate?: string | null;
    alertDate?: string | null;
    notes?: string | null;
}
export declare class QueryReorderingRulesDto {
    productId?: string;
    locationId?: string;
    warehouseId?: string;
    search?: string;
    isActive?: boolean;
    page?: number;
    limit?: number;
}
export declare class CreateReorderingRuleDto {
    productId: string;
    locationId: string;
    warehouseId?: string | null;
    vendorId?: string | null;
    minQuantity: number;
    maxQuantity: number;
    multipleQuantity?: number;
    leadTimeDays?: number;
}
export declare class UpdateReorderingRuleDto {
    vendorId?: string | null;
    minQuantity?: number;
    maxQuantity?: number;
    multipleQuantity?: number;
    leadTimeDays?: number;
    isActive?: boolean;
}
export declare class ReplenishmentItemDto {
    ruleId: string;
    quantity?: number;
    vendorId?: string | null;
}
export declare class RunReplenishmentDto {
    items: ReplenishmentItemDto[];
}
export declare class QueryScrapOrdersDto {
    search?: string;
    status?: 'DRAFT' | 'VALIDATED' | 'CANCELLED';
    productId?: string;
    locationId?: string;
    page?: number;
    limit?: number;
}
export declare class CreateScrapOrderDto {
    productId: string;
    lotId?: string | null;
    sourceLocationId?: string | null;
    scrapLocationId?: string | null;
    quantity: number;
    uomId?: string | null;
    reason?: string | null;
    origin?: string | null;
    autoValidate?: boolean;
}
export declare class ValidateScrapOrderDto {
    reason?: string | null;
}
export declare class CreateReturnLineDto {
    lineId: string;
    quantity: number;
    lotNumber?: string | null;
}
export declare class CreateReturnOperationDto {
    lines: CreateReturnLineDto[];
    notes?: string | null;
}
declare const BACKORDER_POLICIES: readonly ["ASK", "ALWAYS", "NEVER"];
declare const RESERVATION_METHODS: readonly ["AT_CONFIRM", "MANUAL", "BY_DATE"];
export declare class QueryOperationTypesDto {
    warehouseId?: string;
    type?: (typeof OPERATION_TYPES)[number];
    includeInactive?: boolean;
    search?: string;
}
export declare class CreateOperationTypeConfigDto {
    warehouseId?: string | null;
    type: (typeof OPERATION_TYPES)[number];
    name: string;
    sequencePrefix: string;
    defaultSourceLocationId?: string | null;
    defaultDestinationLocationId?: string | null;
    createBackorder?: (typeof BACKORDER_POLICIES)[number];
    reservationMethod?: (typeof RESERVATION_METHODS)[number];
    reservationDaysBefore?: number;
    useCreateLots?: boolean;
    useExistingLots?: boolean;
    showOnDashboard?: boolean;
    sequence?: number;
    isActive?: boolean;
}
export declare class UpdateOperationTypeConfigDto {
    name?: string;
    sequencePrefix?: string;
    defaultSourceLocationId?: string | null;
    defaultDestinationLocationId?: string | null;
    createBackorder?: (typeof BACKORDER_POLICIES)[number];
    reservationMethod?: (typeof RESERVATION_METHODS)[number];
    reservationDaysBefore?: number;
    useCreateLots?: boolean;
    useExistingLots?: boolean;
    showOnDashboard?: boolean;
    isActive?: boolean;
    sequence?: number;
}
export declare class QueryMovesAnalysisDto {
    startDate?: string;
    endDate?: string;
    warehouseId?: string;
    categoryId?: string;
    groupBy?: 'month' | 'category' | 'warehouse' | 'product';
}
export declare class QueryFefoDto {
    productId: string;
    locationId: string;
    quantity: number;
    includeExpired?: boolean;
}
export {};
