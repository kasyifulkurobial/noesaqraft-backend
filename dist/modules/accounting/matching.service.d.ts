import { OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BillMatchDto, BillMatchPolicyDto, PageResult, PurchaseOrderMatchDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import { OrderQuantitiesService } from '../invoicing/order-quantities.service';
import { AccountingActor, AccountsService } from './accounts.service';
import { ApproveMatchDto, QueryMatchingBillsDto, UpdateMatchPolicyDto } from './dto/accounting.dto';
type Db = Prisma.TransactionClient | PrismaService;
interface Policy {
    quantityTolerancePercent: Prisma.Decimal;
    priceTolerancePercent: Prisma.Decimal;
    blockPosting: boolean;
    requirePurchaseOrder: boolean;
}
export declare class MatchingService implements OnModuleInit {
    private readonly prisma;
    private readonly hooks;
    private readonly quantities;
    private readonly accounts;
    constructor(prisma: PrismaService, hooks: PostingHooksService, quantities: OrderQuantitiesService, accounts: AccountsService);
    onModuleInit(): void;
    policy(db: Db, companyId: string): Promise<Policy>;
    getPolicy(actor: AccountingActor): Promise<BillMatchPolicyDto>;
    updatePolicy(actor: AccountingActor, dto: UpdateMatchPolicyDto): Promise<BillMatchPolicyDto>;
    evaluate(db: Db, tenantId: string, companyId: string, invoiceId: string, policy?: Policy): Promise<BillMatchDto>;
    private receivedBefore;
    private billedBefore;
    getBill(actor: AccountingActor, invoiceId: string): Promise<BillMatchDto>;
    listBills(actor: AccountingActor, query: QueryMatchingBillsDto): Promise<PageResult<BillMatchDto>>;
    countDraftsNeedingReview(actor: AccountingActor): Promise<number>;
    approve(actor: AccountingActor, dto: ApproveMatchDto): Promise<BillMatchDto>;
    purchaseOrder(actor: AccountingActor, purchaseOrderId: string): Promise<PurchaseOrderMatchDto>;
}
export {};
