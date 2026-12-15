import type { Response } from 'express';
import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { PosConfigService } from './pos-config.service';
import { PosSessionsService } from './pos-sessions.service';
import { PosOrdersService } from './pos-orders.service';
import { PosRefundsService } from './pos-refunds.service';
import { PosReportsService } from './pos-reports.service';
import { PosLoyaltyService } from './pos-loyalty.service';
import { PosLoyaltyAdminService } from './pos-loyalty-admin.service';
import { CalculateRewardsDto, LoyaltyProgramDto, CancelOrderDto, CheckoutDto, CloseSessionDto, LookupDto, OpenSessionDto, PaymentMethodDto, QueryCatalogDto, QueryOrdersDto, QueryPaymentsDto, QueryReportDto, QuerySessionsDto, RefundDto, RegisterDto, SessionVersionDto, ValidateCouponDto, VerifyPaymentDto } from './dto/pos.dto';
type User = AuthenticatedRequestUser;
export declare class PosController {
    private readonly config;
    private readonly sessions;
    private readonly orders;
    private readonly refunds;
    private readonly reports;
    private readonly loyalty;
    private readonly loyaltyAdmin;
    constructor(config: PosConfigService, sessions: PosSessionsService, orders: PosOrdersService, refunds: PosRefundsService, reports: PosReportsService, loyalty: PosLoyaltyService, loyaltyAdmin: PosLoyaltyAdminService);
    overview(user: User): Promise<import("@nusa-erp/core-manifest").PosOverviewDto>;
    registers(user: User): Promise<import("@nusa-erp/core-manifest").PosRegisterDto[]>;
    register(user: User, id: string): Promise<import("@nusa-erp/core-manifest").PosRegisterDto>;
    createRegister(user: User, dto: RegisterDto): Promise<import("@nusa-erp/core-manifest").PosRegisterDto>;
    updateRegister(user: User, id: string, dto: RegisterDto): Promise<import("@nusa-erp/core-manifest").PosRegisterDto>;
    catalog(user: User, id: string, q: QueryCatalogDto): Promise<import("@nusa-erp/core-manifest").PosCatalogDto>;
    lots(user: User, id: string, productId: string): Promise<{
        lotId: string;
        lotNumber: string;
        quantity: string;
        expirationDate: string | null;
    }[]>;
    lookup(user: User, id: string, q: LookupDto): Promise<import("@nusa-erp/core-manifest").PosCatalogItemDto>;
    paymentMethods(user: User): Promise<import("@nusa-erp/core-manifest").PosPaymentMethodDto[]>;
    createPaymentMethod(user: User, dto: PaymentMethodDto): Promise<import("@nusa-erp/core-manifest").PosPaymentMethodDto[]>;
    updatePaymentMethod(user: User, id: string, dto: PaymentMethodDto): Promise<import("@nusa-erp/core-manifest").PosPaymentMethodDto[]>;
    loyaltyPrograms(user: User): Promise<import("@nusa-erp/core-manifest").PosLoyaltyProgramDto[]>;
    manageList(user: User): Promise<(import("@nusa-erp/core-manifest").PosLoyaltyProgramDto & {
        uses: number;
    })[]>;
    manageGet(user: User, id: string): Promise<import("@nusa-erp/core-manifest").PosLoyaltyProgramDto>;
    manageCreate(user: User, dto: LoyaltyProgramDto): Promise<import("@nusa-erp/core-manifest").PosLoyaltyProgramDto>;
    manageUpdate(user: User, id: string, dto: LoyaltyProgramDto): Promise<import("@nusa-erp/core-manifest").PosLoyaltyProgramDto>;
    validateCoupon(user: User, dto: ValidateCouponDto): Promise<import("@nusa-erp/core-manifest").CouponValidationResultDto>;
    calculateRewards(user: User, dto: CalculateRewardsDto): Promise<import("@nusa-erp/core-manifest").CalculateRewardsResultDto>;
    listSessions(user: User, q: QuerySessionsDto): Promise<import("@nusa-erp/core-manifest").PageResult<import("@nusa-erp/core-manifest").PosSessionDto>>;
    session(user: User, id: string): Promise<import("@nusa-erp/core-manifest").PosSessionSummaryDto>;
    openSession(user: User, dto: OpenSessionDto): Promise<import("@nusa-erp/core-manifest").PosSessionSummaryDto>;
    startClosing(user: User, id: string, dto: SessionVersionDto): Promise<import("@nusa-erp/core-manifest").PosSessionSummaryDto>;
    resume(user: User, id: string, dto: SessionVersionDto): Promise<import("@nusa-erp/core-manifest").PosSessionSummaryDto>;
    closeSession(user: User, id: string, dto: CloseSessionDto): Promise<import("@nusa-erp/core-manifest").PosSessionSummaryDto>;
    listOrders(user: User, q: QueryOrdersDto): Promise<import("@nusa-erp/core-manifest").PageResult<import("@nusa-erp/core-manifest").PosOrderListItemDto>>;
    orderByKey(user: User, key: string): Promise<import("@nusa-erp/core-manifest").PosOrderDetailDto>;
    order(user: User, id: string): Promise<import("@nusa-erp/core-manifest").PosOrderDetailDto>;
    receiptPdf(user: User, id: string, res: Response): Promise<void>;
    checkout(user: User, dto: CheckoutDto): Promise<import("@nusa-erp/core-manifest").PosOrderDetailDto>;
    verifyPayment(user: User, id: string, paymentId: string, dto: VerifyPaymentDto): Promise<import("@nusa-erp/core-manifest").PosOrderDetailDto>;
    cancelOrder(user: User, id: string, dto: CancelOrderDto): Promise<import("@nusa-erp/core-manifest").PosOrderDetailDto>;
    refund(user: User, id: string, dto: RefundDto): Promise<import("@nusa-erp/core-manifest").PosOrderDetailDto>;
    payments(user: User, q: QueryPaymentsDto): Promise<import("@nusa-erp/core-manifest").PageResult<import("@nusa-erp/core-manifest").PosPaymentDto>>;
    report(user: User, q: QueryReportDto): Promise<import("@nusa-erp/core-manifest").PosReportDto>;
    productOrders(user: User, id: string): Promise<{
        count: number;
    }>;
    contactOrders(user: User, id: string): Promise<{
        count: number;
    }>;
}
export {};
