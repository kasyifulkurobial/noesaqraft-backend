export declare class GarmentModelDto {
    code: string;
    name: string;
    templateId: string;
    sizeAttributeId: string;
    colorAttributeId?: string | null;
    notes?: string | null;
}
export declare class MatrixCellDto {
    productId: string;
    quantity: number;
}
export declare class SizePriceDto {
    sizeValueId: string;
    unitPrice: number;
}
export declare class MatrixOrderDto {
    requestKey: string;
    customerId: string;
    notes?: string | null;
    cells: MatrixCellDto[];
    sizePrices?: SizePriceDto[];
}
export declare class WorkOrderLineDto {
    productId: string;
    plannedQuantity: number;
}
export declare class WorkOrderDto {
    modelId: string;
    salesOrderId?: string | null;
    responsibleId?: string | null;
    dueDate?: string | null;
    notes?: string | null;
    lines: WorkOrderLineDto[];
}
export declare class WorkOrderStatusDto {
    version: number;
    status: 'DRAFT' | 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
}
export declare class ProgressLineDto {
    lineId: string;
    quantity: number;
}
export declare class WorkOrderProgressDto {
    version: number;
    note: string;
    lines: ProgressLineDto[];
}
export declare class QueryWorkOrdersDto {
    status?: 'DRAFT' | 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
    salesOrderId?: string;
    modelId?: string;
    page?: number;
    limit?: number;
}
