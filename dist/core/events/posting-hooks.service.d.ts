import { Prisma } from '@prisma/client';
export interface DocumentPostingContext {
    tenantId: string;
    companyId: string;
    documentId: string;
    userId?: string | null;
}
export interface OrderLineChange {
    lineId: string;
    oldQuantity: string;
    newQuantity: string | null;
    removed: boolean;
    productChanged: boolean;
    priceChanged: boolean;
    productName: string;
}
export interface OrderLinesUpdateContext {
    tenantId: string;
    companyId: string;
    kind: 'sales' | 'purchase';
    documentId: string;
    userId?: string | null;
    changes: OrderLineChange[];
}
export interface ProductStructureChangeContext {
    tenantId: string;
    companyId: string;
    productId: string;
    changes: string[];
}
export interface UomFactorChangeContext {
    tenantId: string;
    uomId: string;
}
export interface ProductLifecycleContext {
    tenantId: string;
    companyId: string;
    productId: string;
}
export interface ProductCostChangeContext {
    tenantId: string;
    companyId: string;
    productId: string;
    userId?: string | null;
    previousPurchasePrice: string;
    previousCategoryId: string | null;
}
export interface CategoryCostMethodChangeContext {
    tenantId: string;
    companyId: string;
    categoryId: string;
    userId?: string | null;
    previousCostingMethod: 'AVCO' | 'FIFO' | 'STANDARD';
}
export interface CategoryValuationModeChangeContext {
    tenantId: string;
    companyId: string;
    categoryId: string;
    userId?: string | null;
    previousValuationMode: 'AUTOMATED' | 'MANUAL';
}
export interface PostingHookMap {
    'product.cost-changed': ProductCostChangeContext;
    'product-category.cost-method-changed': CategoryCostMethodChangeContext;
    'product-category.valuation-mode-changed': CategoryValuationModeChangeContext;
    'product.before-structure-change': ProductStructureChangeContext;
    'product.before-delete': ProductLifecycleContext;
    'product.before-archive': ProductLifecycleContext;
    'uom.before-factor-change': UomFactorChangeContext;
    'vendor-bill.before-post': DocumentPostingContext;
    'stock-receipt.validated': DocumentPostingContext;
    'purchase-order.before-cancel': DocumentPostingContext;
    'sales-order.before-cancel': DocumentPostingContext;
    'order.before-lines-update': OrderLinesUpdateContext;
}
export interface ReturnRoute {
    destinationLocationId: string;
}
export interface ReturnRouteContext {
    tenantId: string;
    companyId: string;
    operationId: string;
    productIds: string[];
    userId?: string | null;
}
type PostingHook<K extends keyof PostingHookMap> = (tx: Prisma.TransactionClient, ctx: PostingHookMap[K]) => Promise<void>;
export declare class PostingHooksService {
    private readonly hooks;
    register<K extends keyof PostingHookMap>(name: K, hook: PostingHook<K>): void;
    private readonly returnRoutes;
    registerReturnRoute(fn: (tx: Prisma.TransactionClient, ctx: ReturnRouteContext) => Promise<ReturnRoute | null>): void;
    returnRoute(tx: Prisma.TransactionClient, ctx: ReturnRouteContext): Promise<ReturnRoute | null>;
    run<K extends keyof PostingHookMap>(name: K, tx: Prisma.TransactionClient, ctx: PostingHookMap[K]): Promise<void>;
}
export {};
