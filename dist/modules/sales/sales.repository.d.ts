import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { SalesOrderDetailDto, PaginatedSalesOrdersResponse, SalesDashboardMetricsDto, SalesOrderStatus } from '@nusa-erp/core-manifest';
import { QuerySalesOrderDto } from './dto/sales.dto';
export declare class SalesRepository {
    private readonly prisma;
    constructor(prisma: PrismaService);
    generateDocumentNumber(tenantId: string, companyId: string, year: number, tx?: Prisma.TransactionClient): Promise<string>;
    findById(tenantId: string, companyId: string, id: string): Promise<SalesOrderDetailDto | null>;
    findMany(tenantId: string, companyId: string, query: QuerySalesOrderDto, statusesAllowed?: SalesOrderStatus[]): Promise<PaginatedSalesOrdersResponse>;
    getDashboardMetrics(tenantId: string, companyId: string): Promise<SalesDashboardMetricsDto>;
    private mapToDetailDto;
    findSalesCustomers(tenantId: string, companyId: string, query: {
        search?: string;
        hasOrdersOnly?: boolean;
        page?: number;
        limit?: number;
    }): Promise<{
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
    getReportingBreakdown(tenantId: string, companyId: string, query: {
        groupBy?: 'sales' | 'salesperson' | 'product' | 'customer';
        startDate?: string;
        endDate?: string;
    }): Promise<{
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
    findLoyaltyPrograms(tenantId: string, companyId: string, query?: {
        search?: string;
        programType?: any;
        isActive?: boolean;
    }): Promise<{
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
        spendPerPoint: Prisma.Decimal;
        pointValue: Prisma.Decimal;
    }[]>;
    createLoyaltyProgram(tenantId: string, companyId: string, data: {
        name: string;
        programType: any;
        rewardType: any;
        rewardValue: number;
        minPurchase: number;
        promoCode?: string;
        isActive?: boolean;
        startDate?: string;
        endDate?: string;
    }): Promise<{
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
        rewardValue: Prisma.Decimal;
        minPurchase: Prisma.Decimal;
        promoCode: string | null;
        endDate: Date | null;
        usageLimit: number | null;
        perCustomerLimit: number | null;
        spendPerPoint: Prisma.Decimal;
        pointValue: Prisma.Decimal;
    }>;
    deleteLoyaltyProgram(tenantId: string, companyId: string, id: string): Promise<Prisma.BatchPayload>;
}
