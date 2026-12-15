import type { Response } from 'express';
import { TenantContext } from '@nusa-erp/core-manifest';
import { PurchaseService } from './purchase.service.js';
import { CreatePurchaseOrderDto, UpdatePurchaseOrderDto, ConfirmPurchaseOrderDto, CancelPurchaseOrderDto, PurchaseSettingsDto, PurchaseBulkActionDto, CreateAlternativeRfqDto, CreateVendorProductPriceDto, UpdateVendorProductPriceDto } from './dto/purchase.dto.js';
export declare const PurchaseActiveGuard: import("@nestjs/common").Type<import("@nestjs/common").CanActivate>;
export declare class PurchaseController {
    private readonly purchaseService;
    constructor(purchaseService: PurchaseService);
    private getActiveCompanyId;
    private hasPermission;
    private canApprove;
    getKpis(user: TenantContext): Promise<import("@nusa-erp/core-manifest").PurchaseOverviewKpiDto>;
    getOrders(user: TenantContext, page?: string, limit?: string, status?: string, vendorId?: string, search?: string, isRfq?: string, receiptStatus?: string, invoiceStatus?: string, startDate?: string, endDate?: string, sortBy?: string, sortOrder?: string): Promise<{
        items: import("@nusa-erp/core-manifest").PurchaseOrderListItemDto[];
        total: number;
        page: number;
        limit: number;
        totalPages: number;
    }>;
    createOrder(user: TenantContext, body: CreatePurchaseOrderDto): Promise<import("@nusa-erp/core-manifest").PurchaseOrderDetailDto>;
    getOrder(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").PurchaseOrderDetailDto>;
    updateOrder(user: TenantContext, id: string, body: UpdatePurchaseOrderDto): Promise<import("@nusa-erp/core-manifest").PurchaseOrderDetailDto>;
    markAsSent(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").PurchaseOrderDetailDto>;
    confirmOrder(user: TenantContext, id: string, body?: ConfirmPurchaseOrderDto): Promise<import("@nusa-erp/core-manifest").PurchaseOrderDetailDto>;
    approveOrder(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").PurchaseOrderDetailDto>;
    lockOrder(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").PurchaseOrderDetailDto>;
    unlockOrder(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").PurchaseOrderDetailDto>;
    resetToDraft(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").PurchaseOrderDetailDto>;
    duplicateOrder(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").PurchaseOrderDetailDto>;
    deleteOrder(user: TenantContext, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
    bulkAction(user: TenantContext, action: string, body: PurchaseBulkActionDto): Promise<import("@nusa-erp/core-manifest").PurchaseBulkActionResultDto>;
    getSettings(user: TenantContext): Promise<import("@nusa-erp/core-manifest").PurchaseSettingsDto>;
    saveSettings(user: TenantContext, body: PurchaseSettingsDto): Promise<import("@nusa-erp/core-manifest").PurchaseSettingsDto>;
    getAnalysis(user: TenantContext, groupBy?: 'purchase' | 'vendor' | 'product' | 'buyer', startDate?: string, endDate?: string): Promise<import("@nusa-erp/core-manifest").PurchaseAnalysisDto>;
    cancelOrder(user: TenantContext, id: string, body: CancelPurchaseOrderDto): Promise<import("@nusa-erp/core-manifest").PurchaseOrderDetailDto>;
    getOrderPdf(user: TenantContext, id: string, type: 'rfq' | 'po', res: Response): Promise<void>;
    getVendorPrices(user: TenantContext, vendorId?: string, productId?: string): Promise<import("@nusa-erp/core-manifest").VendorProductPriceDto[]>;
    createVendorPrice(user: TenantContext, body: CreateVendorProductPriceDto): Promise<any>;
    updateVendorPrice(user: TenantContext, id: string, body: UpdateVendorProductPriceDto): Promise<any>;
    deleteVendorPrice(user: TenantContext, id: string): Promise<any>;
    getSuggestedPrice(user: TenantContext, vendorId: string, productId: string, quantity?: string, uomId?: string, date?: string, currencyCode?: string): Promise<import("@nusa-erp/core-manifest").VendorProductPriceDto | null>;
    createAlternative(user: TenantContext, body: CreateAlternativeRfqDto): Promise<import("@nusa-erp/core-manifest").PurchaseOrderDetailDto>;
    getPriceComparison(user: TenantContext, alternativeGroupId: string): Promise<import("@nusa-erp/core-manifest").PriceComparisonGroupDto>;
}
