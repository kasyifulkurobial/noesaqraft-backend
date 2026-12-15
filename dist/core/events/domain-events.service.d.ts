export interface OrderLifecycleEvent {
    tenantId: string;
    companyId: string;
    userId: string | null;
    orderId: string;
}
export interface OrderOperationEvent extends OrderLifecycleEvent {
    kind: 'sales' | 'purchase';
    lineIds?: string[];
}
export interface DomainEventMap {
    'sales.order.confirmed': OrderLifecycleEvent;
    'sales.order.cancelled': OrderLifecycleEvent;
    'purchase.order.confirmed': OrderLifecycleEvent;
    'purchase.order.approval-requested': OrderLifecycleEvent;
    'purchase.order.cancelled': OrderLifecycleEvent;
    'inventory.order-operation.validated': OrderOperationEvent;
    'order.lines-updated': OrderOperationEvent;
    'pos.order.completed': OrderLifecycleEvent;
    'pos.order.cancelled': OrderLifecycleEvent;
}
export type DomainEventName = keyof DomainEventMap;
type DomainEventHandler<E extends DomainEventName> = (payload: DomainEventMap[E]) => Promise<void>;
export declare class DomainEventsService {
    private readonly logger;
    private readonly handlers;
    on<E extends DomainEventName>(event: E, handler: DomainEventHandler<E>): void;
    emit<E extends DomainEventName>(event: E, payload: DomainEventMap[E]): Promise<void>;
}
export {};
