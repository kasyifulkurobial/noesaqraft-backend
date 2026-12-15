import { CheckoutPaymentDto } from '../../pos/dto/pos.dto';
export declare class AreaDto {
    name: string;
    sequence?: number;
}
export declare class TableDto {
    areaId: string;
    name: string;
    capacity: number;
    isActive?: boolean;
}
export declare class CreateOrderDto {
    type: 'DINE_IN' | 'TAKEAWAY';
    registerId: string;
    tableId?: string | null;
    guestCount?: number;
    customerName?: string | null;
}
export declare class OrderLineInputDto {
    id?: string;
    productId: string;
    quantity: number;
    note?: string | null;
}
export declare class OrderLinesDto {
    version: number;
    lines: OrderLineInputDto[];
}
export declare class SendToKitchenDto {
    version: number;
    sendKey: string;
}
export declare class TicketStatusDto {
    version: number;
    status: 'PREPARING' | 'READY' | 'SERVED' | 'CANCELLED';
}
export declare class PayOrderDto {
    version: number;
    customerId?: string | null;
    couponCode?: string | null;
    loyaltyPointsSpent?: number;
    sessionId: string;
    payments: CheckoutPaymentDto[];
}
export declare class CancelRestaurantOrderDto {
    version: number;
    reason: string;
}
export declare class QueryRestaurantOrdersDto {
    status?: 'OPEN' | 'PAID' | 'CANCELLED';
    page?: number;
    limit?: number;
}
export declare class TransferTableDto {
    version: number;
    tableId: string;
}
export declare class SplitLineDto {
    lineId: string;
    quantity: number;
}
export declare class SplitOrderDto {
    version: number;
    mode: 'LINES' | 'EQUAL';
    lines?: SplitLineDto[];
    parts?: number;
}
export declare class MergeOrderDto {
    version: number;
    sourceId: string;
}
