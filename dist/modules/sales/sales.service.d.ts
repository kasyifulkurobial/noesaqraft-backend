import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { SalesRepository } from './sales.repository';
import { CreateSalesOrderDto, UpdateSalesOrderDto, CancelSalesOrderDto, QuerySalesOrderDto, SendOrderEmailDto } from './dto/sales.dto';
import { SalesOrderDetailDto, PaginatedSalesOrdersResponse, SalesDashboardMetricsDto } from '@nusa-erp/core-manifest';
import { PdfService } from '../../common/pdf/pdf.service.js';
import { MailService } from '../../common/mail/mail.service.js';
import { CompanyProfileService } from '../../core/companies/company-profile.service.js';
import { DomainEventsService } from '../../core/events/domain-events.service';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import { TaxesService } from '../../core/taxes/taxes.service';
export declare class SalesService {
    private readonly prisma;
    private readonly auditService;
    private readonly salesRepository;
    private readonly pdfService;
    private readonly mailService;
    private readonly domainEvents;
    private readonly companyProfile;
    private readonly taxes;
    private readonly hooks;
    private readonly logger;
    constructor(prisma: PrismaService, auditService: AuditService, salesRepository: SalesRepository, pdfService: PdfService, mailService: MailService, domainEvents: DomainEventsService, companyProfile: CompanyProfileService, taxes: TaxesService, hooks: PostingHooksService);
    private assertModuleActive;
    findQuotations(tenantId: string, companyId: string, query: QuerySalesOrderDto): Promise<PaginatedSalesOrdersResponse>;
    findOrders(tenantId: string, companyId: string, query: QuerySalesOrderDto): Promise<PaginatedSalesOrdersResponse>;
    findById(tenantId: string, companyId: string, id: string): Promise<SalesOrderDetailDto>;
    getDashboardMetrics(tenantId: string, companyId: string): Promise<SalesDashboardMetricsDto>;
    createSalesOrder(tenantId: string, companyId: string, userId: string, dto: CreateSalesOrderDto): Promise<SalesOrderDetailDto>;
    updateSalesOrder(tenantId: string, companyId: string, userId: string, id: string, dto: UpdateSalesOrderDto): Promise<SalesOrderDetailDto>;
    private updateConfirmedOrder;
    markAsSent(tenantId: string, companyId: string, userId: string, id: string): Promise<SalesOrderDetailDto>;
    confirmOrder(tenantId: string, companyId: string, userId: string, id: string): Promise<SalesOrderDetailDto>;
    cancelOrder(tenantId: string, companyId: string, userId: string, id: string, dto: CancelSalesOrderDto): Promise<SalesOrderDetailDto>;
    private computeOrderLines;
    generateOrderPdf(tenantId: string, companyId: string, id: string, type: 'quotation' | 'order'): Promise<Buffer>;
    lockOrder(tenantId: string, companyId: string, userId: string, id: string): Promise<SalesOrderDetailDto>;
    unlockOrder(tenantId: string, companyId: string, userId: string, id: string): Promise<SalesOrderDetailDto>;
    setToQuotation(tenantId: string, companyId: string, userId: string, id: string, canCancel?: boolean): Promise<SalesOrderDetailDto>;
    sendOrderEmail(tenantId: string, companyId: string, userId: string, id: string, dto: SendOrderEmailDto): Promise<{
        success: boolean;
        mailLogId: string;
        message: string;
        sentAt: string;
    }>;
    getWhatsAppShare(tenantId: string, companyId: string, id: string): Promise<{
        customerPhone: string | null;
        customerName: string;
        documentNumber: string;
        totalAmount: string;
        messageText: string;
        whatsappUrl: string;
    }>;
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
    createLoyaltyProgram(tenantId: string, companyId: string, userId: string, data: any): Promise<{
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
    deleteLoyaltyProgram(tenantId: string, companyId: string, userId: string, id: string): Promise<{
        deleted: boolean;
    }>;
}
