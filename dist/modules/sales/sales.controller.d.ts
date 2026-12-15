import { CreateLoyaltyProgramDto, QueryLoyaltyProgramDto } from './dto/loyalty-program.dto';
import type { Response } from 'express';
import { TenantContext } from '@nusa-erp/core-manifest';
import { SalesService } from './sales.service';
import { CreateSalesOrderDto, UpdateSalesOrderDto, CancelSalesOrderDto, QuerySalesOrderDto, SendOrderEmailDto } from './dto/sales.dto';
export declare class SalesController {
    private readonly salesService;
    constructor(salesService: SalesService);
    private getActiveCompanyId;
    getDashboard(user: TenantContext): Promise<import("@nusa-erp/core-manifest").SalesDashboardMetricsDto>;
    findQuotations(user: TenantContext, query: QuerySalesOrderDto): Promise<import("@nusa-erp/core-manifest").PaginatedSalesOrdersResponse>;
    findOrders(user: TenantContext, query: QuerySalesOrderDto): Promise<import("@nusa-erp/core-manifest").PaginatedSalesOrdersResponse>;
    findSalesCustomers(user: TenantContext, search?: string, hasOrdersOnly?: string, page?: string, limit?: string): Promise<{
        data: {
            id: string;
            name: string;
            email: string | null;
            phone: string | null;
            type: import("@prisma/client").$Enums.ContactType;
            quotationsCount: number;
            ordersCount: number;
            totalSales: number;
            lastOrderDate: string | null;
            isActive: boolean;
        }[];
        meta: {
            page: number;
            limit: number;
            total: number;
            totalPages: number;
        };
    }>;
    findOrdersToUpsell(user: TenantContext, query: QuerySalesOrderDto): Promise<import("@nusa-erp/core-manifest").PaginatedSalesOrdersResponse>;
    findLoyaltyPrograms(user: TenantContext, query: QueryLoyaltyProgramDto): Promise<{
        rewardValue: number;
        minPurchase: number;
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        isActive: boolean;
        startDate: Date | null;
        programType: import("@prisma/client").$Enums.LoyaltyProgramType;
        rewardType: import("@prisma/client").$Enums.LoyaltyRewardType;
        promoCode: string | null;
        endDate: Date | null;
        usageLimit: number | null;
        perCustomerLimit: number | null;
        spendPerPoint: import("@prisma/client/runtime/library").Decimal;
        pointValue: import("@prisma/client/runtime/library").Decimal;
    }[]>;
    createLoyaltyProgram(user: TenantContext, dto: CreateLoyaltyProgramDto): Promise<{
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        isActive: boolean;
        startDate: Date | null;
        programType: import("@prisma/client").$Enums.LoyaltyProgramType;
        rewardType: import("@prisma/client").$Enums.LoyaltyRewardType;
        rewardValue: import("@prisma/client/runtime/library").Decimal;
        minPurchase: import("@prisma/client/runtime/library").Decimal;
        promoCode: string | null;
        endDate: Date | null;
        usageLimit: number | null;
        perCustomerLimit: number | null;
        spendPerPoint: import("@prisma/client/runtime/library").Decimal;
        pointValue: import("@prisma/client/runtime/library").Decimal;
    }>;
    deleteLoyaltyProgram(user: TenantContext, id: string): Promise<{
        deleted: boolean;
    }>;
    getReportingBreakdown(user: TenantContext, groupBy?: 'sales' | 'salesperson' | 'product' | 'customer', startDate?: string, endDate?: string): Promise<{
        groupBy: "salesperson";
        rows: {
            avgDealSize: number;
            id: string;
            name: string;
            email: string;
            orderCount: number;
            totalRevenue: number;
        }[];
    } | {
        groupBy: "product";
        rows: {
            id: string;
            name: string;
            sku: string;
            uom: string;
            unitsSold: number;
            totalRevenue: number;
            ordersCount: number;
        }[];
    } | {
        groupBy: "customer";
        rows: {
            id: string;
            name: string;
            email: string;
            phone: string;
            quotationCount: number;
            orderCount: number;
            totalRevenue: number;
            lastOrderDate: string | null;
        }[];
    } | {
        groupBy: string;
        rows: {
            month: string;
            quotationCount: number;
            orderCount: number;
            revenue: number;
        }[];
    }>;
    findOrdersToInvoice(user: TenantContext, query: QuerySalesOrderDto): Promise<import("@nusa-erp/core-manifest").PaginatedSalesOrdersResponse>;
    findById(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").SalesOrderDetailDto>;
    createSalesOrder(user: TenantContext, dto: CreateSalesOrderDto): Promise<import("@nusa-erp/core-manifest").SalesOrderDetailDto>;
    updateSalesOrder(user: TenantContext, id: string, dto: UpdateSalesOrderDto): Promise<import("@nusa-erp/core-manifest").SalesOrderDetailDto>;
    markAsSent(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").SalesOrderDetailDto>;
    confirmOrder(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").SalesOrderDetailDto>;
    cancelOrder(user: TenantContext, id: string, dto: CancelSalesOrderDto): Promise<import("@nusa-erp/core-manifest").SalesOrderDetailDto>;
    getOrderPdf(user: TenantContext, id: string, type: 'quotation' | 'order', res: Response): Promise<void>;
    lockOrder(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").SalesOrderDetailDto>;
    unlockOrder(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").SalesOrderDetailDto>;
    setToQuotation(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").SalesOrderDetailDto>;
    sendOrderEmail(user: TenantContext, id: string, dto: SendOrderEmailDto): Promise<{
        success: boolean;
        mailLogId: string;
        message: string;
        sentAt: string;
    }>;
    getWhatsAppShare(user: TenantContext, id: string): Promise<{
        customerPhone: string | null;
        customerName: string;
        documentNumber: string;
        totalAmount: string;
        messageText: string;
        whatsappUrl: string;
    }>;
}
