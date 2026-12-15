declare const STATUSES: readonly ["DRAFT", "CONFIRMED", "IN_PROGRESS", "DONE", "CANCELLED"];
export declare class WorkCenterDto {
    code: string;
    name: string;
    costPerHour: number;
    isActive?: boolean;
    version?: number;
}
export declare class BomLineDto {
    componentId: string;
    quantity: number;
    uomId: string;
}
export declare class BomOperationDto {
    name: string;
    workCenterId: string;
    minutes: number;
}
export declare class BomByProductDto {
    productId: string;
    quantity: number;
    uomId: string;
    costShare: number;
}
export declare class BomDto {
    code: string;
    productId: string;
    quantity: number;
    uomId: string;
    notes?: string | null;
    isActive?: boolean;
    type?: 'NORMAL' | 'PHANTOM' | 'SUBCONTRACT';
    subcontractorIds?: string[];
    makeToOrder?: boolean;
    autoResupply?: boolean;
    version?: number;
    lines: BomLineDto[];
    operations?: BomOperationDto[];
    byProducts?: BomByProductDto[];
}
export declare class QueryBomsDto {
    search?: string;
    productId?: string;
    includeArchived?: boolean;
}
export declare class CreateProductionDto {
    productId: string;
    bomId?: string | null;
    quantity: number;
    componentLocationId: string;
    finishedLocationId: string;
    scheduledDate?: string | null;
    notes?: string | null;
}
export declare class UpdateProductionDto extends CreateProductionDto {
    version: number;
}
export declare class VersionDto {
    version: number;
}
export declare class CancelProductionDto extends VersionDto {
    reason: string;
}
export declare class ConsumedComponentDto {
    id: string;
    consumedQuantity: number;
}
export declare class LotQuantityDto {
    lotId: string;
    quantity: number;
}
export declare class ComponentLotsDto {
    componentId: string;
    lots: LotQuantityDto[];
}
export declare class DoneProductionDto extends VersionDto {
    finishedLotNumber?: string;
    lots?: ComponentLotsDto[];
    createBackorder?: boolean;
    producedQuantity?: number;
    components?: ConsumedComponentDto[];
}
export declare class WorkOrderActionDto extends VersionDto {
    actualMinutes?: number;
}
export declare class QueryProductionsDto {
    status?: (typeof STATUSES)[number];
    search?: string;
    productId?: string;
    page?: number;
    limit?: number;
}
export declare class ScrapDto {
    productId: string;
    quantity: number;
    lotId?: string | null;
    reason?: string | null;
}
export declare class ResupplyDto {
    bomId: string;
    subcontractorId: string;
    quantity: number;
    sourceLocationId: string;
}
export {};
