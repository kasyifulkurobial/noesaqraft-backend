import { PrismaService } from '../../core/prisma/prisma.service.js';
import { Prisma, PurchaseOrderInvoiceStatus, PurchaseOrderReceiptStatus, PurchaseOrderStatus } from '@prisma/client';
import type { PurchaseOrderDetailDto, PurchaseOrderListItemDto, VendorProductPriceDto, PurchaseOverviewKpiDto, PriceComparisonGroupDto, PurchaseSettingsDto, PurchaseAnalysisDto, PurchaseAnalysisGroupBy } from '@nusa-erp/core-manifest';
export declare class PurchaseRepository {
    private readonly prisma;
    constructor(prisma: PrismaService);
    generateDocumentNumber(tenantId: string, companyId: string, year: number, tx?: Prisma.TransactionClient): Promise<string>;
    findById(tenantId: string, companyId: string, id: string): Promise<PurchaseOrderDetailDto | null>;
    findMany(tenantId: string, companyId: string, params: {
        page?: number;
        limit?: number;
        status?: PurchaseOrderStatus;
        vendorId?: string;
        alternativeGroupId?: string;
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
    create(tenantId: string, companyId: string, data: Omit<Prisma.PurchaseOrderUncheckedCreateInput, 'tenantId' | 'companyId'>, lines: Prisma.PurchaseOrderLineUncheckedCreateWithoutPurchaseOrderInput[], tx?: Prisma.TransactionClient): Promise<any>;
    update(tenantId: string, companyId: string, id: string, data: Prisma.PurchaseOrderUncheckedUpdateInput, lines?: Prisma.PurchaseOrderLineUncheckedCreateWithoutPurchaseOrderInput[], tx?: Prisma.TransactionClient): Promise<any>;
    transition(tenantId: string, companyId: string, id: string, from: PurchaseOrderStatus[], to: PurchaseOrderStatus, extraFields?: {
        confirmedAt?: Date | null;
        cancelledAt?: Date | null;
        cancelReason?: string | null;
        approvalRequestedAt?: Date | null;
        approvedAt?: Date | null;
        approvedById?: string | null;
        isLocked?: boolean;
        updatedById?: string;
    }, expectedVersion?: number): Promise<boolean>;
    updateStatus(tenantId: string, companyId: string, id: string, status: PurchaseOrderStatus, extraFields?: {
        confirmedAt?: Date;
        cancelledAt?: Date;
        cancelReason?: string;
        approvalRequestedAt?: Date;
        approvedAt?: Date;
        approvedById?: string;
        updatedById?: string;
    }, tx?: Prisma.TransactionClient): Promise<any>;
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
    getKpis(tenantId: string, companyId: string): Promise<PurchaseOverviewKpiDto>;
    findVendorPrices(tenantId: string, companyId: string, params: {
        vendorId?: string;
        productId?: string;
    }): Promise<VendorProductPriceDto[]>;
    findApplicableVendorPrice(tenantId: string, companyId: string, vendorId: string, productId: string, quantity: number, opts?: {
        uomId?: string | null;
        date?: Date;
        currencyCode?: string;
    }): Promise<VendorProductPriceDto | null>;
    createVendorPrice(tenantId: string, companyId: string, data: Omit<Prisma.VendorProductPriceUncheckedCreateInput, 'tenantId' | 'companyId'>): Promise<any>;
    updateVendorPrice(tenantId: string, companyId: string, id: string, data: Prisma.VendorProductPriceUncheckedUpdateInput): Promise<any>;
    deleteVendorPrice(tenantId: string, companyId: string, id: string): Promise<any>;
    getPriceComparison(tenantId: string, companyId: string, alternativeGroupId: string): Promise<PriceComparisonGroupDto>;
}
