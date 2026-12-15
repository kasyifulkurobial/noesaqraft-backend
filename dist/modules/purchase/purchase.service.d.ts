import { AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import { PurchaseRepository } from './purchase.repository.js';
import { PdfService } from '../../common/pdf/pdf.service.js';
import { CompanyProfileService } from '../../core/companies/company-profile.service.js';
import { TaxesService } from '../../core/taxes/taxes.service';
import { DomainEventsService } from '../../core/events/domain-events.service.js';
import { PurchaseOrderInvoiceStatus, PurchaseOrderReceiptStatus, PurchaseOrderStatus } from '@prisma/client';
import type { CreatePurchaseOrderPayload, UpdatePurchaseOrderPayload, CreateVendorProductPricePayload, UpdateVendorProductPricePayload, PurchaseOrderDetailDto, PurchaseOrderListItemDto, VendorProductPriceDto, PurchaseOverviewKpiDto, PriceComparisonGroupDto, PurchaseSettingsDto, PurchaseAnalysisDto, PurchaseAnalysisGroupBy, PurchaseBulkAction, PurchaseBulkActionResultDto } from '@nusa-erp/core-manifest';
export declare class PurchaseService {
    private readonly prisma;
    private readonly purchaseRepository;
    private readonly pdfService;
    private readonly domainEvents;
    private readonly companyProfile;
    private readonly taxes;
    private readonly hooks;
    private readonly audit;
    constructor(prisma: PrismaService, purchaseRepository: PurchaseRepository, pdfService: PdfService, domainEvents: DomainEventsService, companyProfile: CompanyProfileService, taxes: TaxesService, hooks: PostingHooksService, audit: AuditService);
    private trace;
    createOrder(tenantId: string, companyId: string, userId: string, payload: CreatePurchaseOrderPayload): Promise<PurchaseOrderDetailDto>;
    updateOrder(tenantId: string, companyId: string, userId: string, id: string, payload: UpdatePurchaseOrderPayload, canApprove?: boolean): Promise<PurchaseOrderDetailDto>;
    private updateConfirmedOrder;
    markAsSent(tenantId: string, companyId: string, userId: string, id: string): Promise<PurchaseOrderDetailDto>;
    confirmOrder(tenantId: string, companyId: string, userId: string, id: string, canApprove?: boolean, options?: {
        cancelAlternatives?: boolean;
    }): Promise<PurchaseOrderDetailDto>;
    private assertMoved;
    approveOrder(tenantId: string, companyId: string, userId: string, id: string): Promise<PurchaseOrderDetailDto>;
    private finalizeConfirmation;
    private addSupplierToProducts;
    lockOrder(tenantId: string, companyId: string, userId: string, id: string): Promise<PurchaseOrderDetailDto>;
    unlockOrder(tenantId: string, companyId: string, userId: string, id: string): Promise<PurchaseOrderDetailDto>;
    resetToDraft(tenantId: string, companyId: string, userId: string, id: string): Promise<PurchaseOrderDetailDto>;
    duplicateOrder(tenantId: string, companyId: string, userId: string, id: string): Promise<PurchaseOrderDetailDto>;
    deleteOrder(tenantId: string, companyId: string, userId: string, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
    getSettings(tenantId: string, companyId: string): Promise<PurchaseSettingsDto>;
    saveSettings(tenantId: string, companyId: string, userId: string, data: {
        doubleValidation: boolean;
        doubleValidationAmount: number;
        lockConfirmedOrders?: boolean;
    }): Promise<PurchaseSettingsDto>;
    getAnalysis(tenantId: string, companyId: string, query: {
        groupBy?: PurchaseAnalysisGroupBy;
        startDate?: string;
        endDate?: string;
    }): Promise<PurchaseAnalysisDto>;
    bulkAction(tenantId: string, companyId: string, userId: string, action: PurchaseBulkAction, ids: string[], options: {
        reason?: string;
        canApprove: boolean;
    }): Promise<PurchaseBulkActionResultDto>;
    cancelOrder(tenantId: string, companyId: string, userId: string, id: string, reason: string): Promise<PurchaseOrderDetailDto>;
    getOrderById(tenantId: string, companyId: string, id: string): Promise<PurchaseOrderDetailDto>;
    getOrders(tenantId: string, companyId: string, query: {
        page?: number;
        limit?: number;
        status?: PurchaseOrderStatus;
        vendorId?: string;
        search?: string;
        isRfq?: boolean;
        receiptStatuses?: PurchaseOrderReceiptStatus[];
        invoiceStatuses?: PurchaseOrderInvoiceStatus[];
        startDate?: string;
        endDate?: string;
        sortBy?: string;
        sortOrder?: string;
    }): Promise<{
        items: PurchaseOrderListItemDto[];
        total: number;
        page: number;
        limit: number;
        totalPages: number;
    }>;
    getKpis(tenantId: string, companyId: string): Promise<PurchaseOverviewKpiDto>;
    getVendorPrices(tenantId: string, companyId: string, query: {
        vendorId?: string;
        productId?: string;
    }): Promise<VendorProductPriceDto[]>;
    createVendorPrice(tenantId: string, companyId: string, userId: string, payload: CreateVendorProductPricePayload): Promise<any>;
    updateVendorPrice(tenantId: string, companyId: string, userId: string, id: string, payload: UpdateVendorProductPricePayload): Promise<any>;
    deleteVendorPrice(tenantId: string, companyId: string, userId: string, id: string): Promise<any>;
    getSuggestedVendorPrice(tenantId: string, companyId: string, vendorId: string, productId: string, quantity: number, opts?: {
        uomId?: string | null;
        date?: Date;
        currencyCode?: string;
    }): Promise<VendorProductPriceDto | null>;
    createAlternativeRfq(tenantId: string, companyId: string, userId: string, payload: {
        sourceRfqId: string;
        targetVendorId: string;
        notes?: string;
    }): Promise<PurchaseOrderDetailDto>;
    getPriceComparison(tenantId: string, companyId: string, alternativeGroupId: string): Promise<PriceComparisonGroupDto>;
    generateOrderPdf(tenantId: string, companyId: string, id: string, type: 'rfq' | 'po'): Promise<Buffer>;
    private validateAndCalculateLines;
}
