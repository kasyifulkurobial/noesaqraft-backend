import { Prisma, StockLocationType, StockOperationType } from '@prisma/client';
export declare const INVENTORY_MODULE_ID = "inventory";
export declare const OWNED_LOCATION_TYPES: StockLocationType[];
export declare const QUANTITY_DECIMALS = 4;
export declare const BASE_QUANTITY_DECIMALS = 6;
export declare const VIRTUAL_LOCATIONS: Array<{
    code: string;
    name: string;
    type: StockLocationType;
}>;
export declare const OPERATION_SEQUENCE: Record<StockOperationType, {
    sequenceType: string;
    prefix: string;
}>;
export type OperationAction = 'create' | 'validate' | 'cancel';
export declare const OPERATION_PERMISSIONS: Record<StockOperationType, Record<OperationAction, string>>;
declare const ZERO: Prisma.Decimal;
export { ZERO };
export declare function lotDatesFor(product: {
    useExpirationDate?: boolean | null;
    useTimeDays?: number | null;
    removalTimeDays?: number | null;
    alertTimeDays?: number | null;
}, expirationDate: Date | null): {
    useDate: Date | null;
    removalDate: Date | null;
    alertDate: Date | null;
};
export declare function roundToPrecision(quantity: Prisma.Decimal, precision: Prisma.Decimal | null | undefined): Prisma.Decimal;
export declare function toBaseQuantity(quantity: Prisma.Decimal, lineFactor: Prisma.Decimal, baseFactor: Prisma.Decimal): Prisma.Decimal;
export declare function fromBaseQuantity(baseQuantity: Prisma.Decimal, lineFactor: Prisma.Decimal, baseFactor: Prisma.Decimal): Prisma.Decimal;
export declare function formatQuantity(value: Prisma.Decimal): string;
