import { endOfLocalDay } from '../../common/date-range';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { lockNames, sameName } from '../../common/unique-name';
import { OrderInvoicingService } from '../../modules/invoicing/order-invoicing.service';
import { DEFAULT_CLOSE_REASONS, DEFAULT_SUBSCRIPTION_PLANS } from '../../common/subscription-defaults';
import {
  calculateMrr,
  computeNextInvoiceDate,
  type BillingPeriodUnit,
  type SubscriptionState,
  type SubscriptionListItemDto,
  type SubscriptionSummaryKpiDto,
  type ProcessRecurringInvoicesResultDto,
} from '@nusa-erp/core-manifest';
import {
  CreateSubscriptionPlanDto,
  UpdateSubscriptionPlanDto,
  CreateSubscriptionCloseReasonDto,
  UpdateSubscriptionCloseReasonDto,
  QuerySubscriptionsDto,
  CloseSubscriptionDto,
  UpdateSubscriptionSettingsDto,
  BILLING_PERIOD_VALUE_MAX,
  CLOSE_REASON_NAME_MAX,
  PLAN_NAME_MAX,
} from './dto/subscriptions.dto';

/** subscriptions read per round trip by the recurring invoicing run */
const DUE_SUBSCRIPTIONS_BATCH = 100;

/** The DTO checks these first; they stay here for callers that reach the service without it */
function assertPlanValues(dto: UpdateSubscriptionPlanDto): void {
  if (dto.name !== undefined && (!dto.name.trim() || dto.name.trim().length > PLAN_NAME_MAX)) {
    throw new BadRequestException(`Plan name is required and must be at most ${PLAN_NAME_MAX} characters`);
  }
  if (dto.billingPeriodValue !== undefined && (!Number.isInteger(dto.billingPeriodValue) || dto.billingPeriodValue < 1 || dto.billingPeriodValue > BILLING_PERIOD_VALUE_MAX)) {
    throw new BadRequestException(`Billing period must be a whole number between 1 and ${BILLING_PERIOD_VALUE_MAX}`);
  }
}

function assertCloseReasonName(name: string): void {
  if (!name.trim() || name.trim().length > CLOSE_REASON_NAME_MAX) {
    throw new BadRequestException(`Close reason name is required and must be at most ${CLOSE_REASON_NAME_MAX} characters`);
  }
}

@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly orderInvoicingService: OrderInvoicingService,
  ) {}

  // ---------------------------------------------------------------------------
  // 1. SUBSCRIPTION PLANS
  // ---------------------------------------------------------------------------

  async getPlans(tenantId: string, companyId: string) {
    let plans = await this.prisma.subscriptionPlan.findMany({
      where: { tenantId, companyId },
      orderBy: { sequence: 'asc' },
      include: {
        company: { select: { name: true } },
        _count: {
          select: { salesOrders: true },
        },
      },
    });

    if (plans.length === 0) {
      await this.seedDefaultPlans(tenantId, companyId);
      plans = await this.prisma.subscriptionPlan.findMany({
        where: { tenantId, companyId },
        orderBy: { sequence: 'asc' },
        include: {
          company: { select: { name: true } },
          _count: {
            select: { salesOrders: true },
          },
        },
      });
    }

    return plans.map((p) => ({
      id: p.id,
      companyId: p.companyId,
      companyName: p.company?.name ?? null,
      name: p.name,
      billingPeriodValue: p.billingPeriodValue,
      billingPeriodUnit: p.billingPeriodUnit as BillingPeriodUnit,
      autoCloseLimit: p.autoCloseLimit,
      userClosable: p.userClosable ?? true,
      sequence: p.sequence,
      isActive: p.isActive,
      subscriptionsCount: p._count.salesOrders,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    }));
  }

  private async assertPlanNameFree(tx: Prisma.TransactionClient, companyId: string, name: string, exceptId?: string) {
    await lockNames(tx, 'subscription-plan', companyId);
    const clash = await tx.subscriptionPlan.findFirst({ where: { companyId, name: sameName(name), ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (clash) throw new ConflictException(`Subscription plan "${name}" already exists`);
  }

  private async assertCloseReasonNameFree(tx: Prisma.TransactionClient, companyId: string, name: string, exceptId?: string) {
    await lockNames(tx, 'subscription-close-reason', companyId);
    const clash = await tx.subscriptionCloseReason.findFirst({ where: { companyId, name: sameName(name), ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (clash) throw new ConflictException(`Close reason "${name}" already exists`);
  }

  async createPlan(tenantId: string, companyId: string, dto: CreateSubscriptionPlanDto) {
    assertPlanValues(dto);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Plan name is required');
    return this.prisma.$transaction(async (tx) => {
      await this.assertPlanNameFree(tx, companyId, name);
      return tx.subscriptionPlan.create({
        data: {
          tenantId,
          companyId,
          name,
          billingPeriodValue: dto.billingPeriodValue || 1,
          billingPeriodUnit: (dto.billingPeriodUnit || 'MONTH') as any,
          autoCloseLimit: dto.autoCloseLimit ?? 15,
          userClosable: dto.userClosable !== undefined ? dto.userClosable : true,
          sequence: dto.sequence ?? 10,
          isActive: dto.isActive !== undefined ? dto.isActive : true,
        },
      });
    });
  }

  async updatePlan(tenantId: string, companyId: string, id: string, dto: UpdateSubscriptionPlanDto) {
    const existing = await this.prisma.subscriptionPlan.findFirst({
      where: { id, tenantId, companyId },
    });
    if (!existing) {
      throw new NotFoundException(`Subscription plan not found`);
    }
    assertPlanValues(dto);
    return this.prisma.$transaction(async (tx) => {
      if (dto.name !== undefined) await this.assertPlanNameFree(tx, companyId, dto.name.trim(), id);
      return tx.subscriptionPlan.update({
        where: { id },
        data: {
          name: dto.name !== undefined ? dto.name.trim() : undefined,
          billingPeriodValue: dto.billingPeriodValue !== undefined ? dto.billingPeriodValue : undefined,
          billingPeriodUnit: dto.billingPeriodUnit !== undefined ? (dto.billingPeriodUnit as any) : undefined,
          autoCloseLimit: dto.autoCloseLimit !== undefined ? dto.autoCloseLimit : undefined,
          userClosable: dto.userClosable !== undefined ? dto.userClosable : undefined,
          sequence: dto.sequence !== undefined ? dto.sequence : undefined,
          isActive: dto.isActive !== undefined ? dto.isActive : undefined,
        },
      });
    });
  }

  async deletePlan(tenantId: string, companyId: string, id: string) {
    const plan = await this.prisma.subscriptionPlan.findFirst({
      where: { id, tenantId, companyId },
      include: { _count: { select: { salesOrders: true } } },
    });
    if (!plan) throw new NotFoundException(`Subscription plan not found`);

    if (plan._count.salesOrders > 0) {
      throw new BadRequestException(
        `Cannot delete plan "${plan.name}" because it is used by ${plan._count.salesOrders} subscription(s). Archive it instead.`,
      );
    }

    await this.prisma.subscriptionPlan.delete({ where: { id } });
    return { success: true };
  }

  private async seedDefaultPlans(tenantId: string, companyId: string) {
    await this.prisma.subscriptionPlan.createMany({
      data: DEFAULT_SUBSCRIPTION_PLANS.map((item) => ({
        tenantId,
        companyId,
        name: item.name,
        billingPeriodValue: item.billingPeriodValue,
        billingPeriodUnit: item.billingPeriodUnit,
        autoCloseLimit: item.autoCloseLimit,
        sequence: item.sequence,
        isActive: true,
      })),
      skipDuplicates: true,
    });
  }

  // ---------------------------------------------------------------------------
  // 2. SUBSCRIPTION CLOSE REASONS
  // ---------------------------------------------------------------------------

  async getCloseReasons(tenantId: string, companyId: string) {
    let reasons = await this.prisma.subscriptionCloseReason.findMany({
      where: { tenantId, companyId },
      orderBy: { sequence: 'asc' },
    });

    if (reasons.length === 0) {
      await this.seedDefaultCloseReasons(tenantId, companyId);
      reasons = await this.prisma.subscriptionCloseReason.findMany({
        where: { tenantId, companyId },
        orderBy: { sequence: 'asc' },
      });
    }

    return reasons.map((r) => ({
      id: r.id,
      companyId: r.companyId,
      name: r.name,
      sequence: r.sequence,
      isActive: r.isActive,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async createCloseReason(tenantId: string, companyId: string, dto: CreateSubscriptionCloseReasonDto) {
    assertCloseReasonName(dto.name);
    const name = dto.name.trim();
    return this.prisma.$transaction(async (tx) => {
      await this.assertCloseReasonNameFree(tx, companyId, name);
      return tx.subscriptionCloseReason.create({
        data: {
          tenantId,
          companyId,
          name,
          sequence: dto.sequence ?? 10,
          isActive: dto.isActive !== undefined ? dto.isActive : true,
        },
      });
    });
  }

  async updateCloseReason(tenantId: string, companyId: string, id: string, dto: UpdateSubscriptionCloseReasonDto) {
    const existing = await this.prisma.subscriptionCloseReason.findFirst({
      where: { id, tenantId, companyId },
    });
    if (!existing) throw new NotFoundException(`Close reason not found`);
    if (dto.name !== undefined) assertCloseReasonName(dto.name);

    return this.prisma.$transaction(async (tx) => {
      if (dto.name !== undefined) await this.assertCloseReasonNameFree(tx, companyId, dto.name.trim(), id);
      return tx.subscriptionCloseReason.update({
        where: { id },
        data: {
          name: dto.name !== undefined ? dto.name.trim() : undefined,
          sequence: dto.sequence !== undefined ? dto.sequence : undefined,
          isActive: dto.isActive !== undefined ? dto.isActive : undefined,
        },
      });
    });
  }

  async deleteCloseReason(tenantId: string, companyId: string, id: string) {
    const reason = await this.prisma.subscriptionCloseReason.findFirst({
      where: { id, tenantId, companyId },
      include: { _count: { select: { salesOrders: true } } },
    });
    if (!reason) throw new NotFoundException(`Close reason not found`);

    if (reason._count.salesOrders > 0) {
      throw new BadRequestException(
        `Cannot delete reason "${reason.name}" because it is linked to ${reason._count.salesOrders} closed subscription(s).`,
      );
    }

    await this.prisma.subscriptionCloseReason.delete({ where: { id } });
    return { success: true };
  }

  private async seedDefaultCloseReasons(tenantId: string, companyId: string) {
    await this.prisma.subscriptionCloseReason.createMany({
      data: DEFAULT_CLOSE_REASONS.map((item) => ({
        tenantId,
        companyId,
        name: item.name,
        sequence: item.sequence,
        isActive: true,
      })),
      skipDuplicates: true,
    });
  }

  // ---------------------------------------------------------------------------
  // 3. SUBSCRIPTIONS MANAGEMENT & KPIS
  // ---------------------------------------------------------------------------

  async findSubscriptions(tenantId: string, companyId: string, query: QuerySubscriptionsDto) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const where: Prisma.SalesOrderWhereInput = {
      tenantId,
      companyId,
      isSubscription: true,
    };

    const statusVal = query.status || query.subscriptionState;
    if (statusVal) {
      where.subscriptionState = statusVal as any;
    }

    if (query.planId) {
      where.subscriptionPlanId = query.planId;
    }

    if (query.customerId) {
      where.customerId = query.customerId;
    }

    if (query.search) {
      where.OR = [
        { documentNumber: { contains: query.search, mode: 'insensitive' } },
        { customerNameSnapshot: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const [total, orders] = await Promise.all([
      this.prisma.salesOrder.count({ where }),
      this.prisma.salesOrder.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          subscriptionPlan: {
            select: { name: true, billingPeriodValue: true, billingPeriodUnit: true },
          },
          salesperson: { select: { fullName: true } },
          _count: { select: { invoices: true } },
        },
      }),
    ]);

    const data: SubscriptionListItemDto[] = orders.map((o) => ({
      id: o.id,
      documentNumber: o.documentNumber,
      customerId: o.customerId,
      customerName: o.customerNameSnapshot,
      planId: o.subscriptionPlanId,
      planName: o.subscriptionPlan?.name || null,
      billingPeriodValue: o.subscriptionPlan?.billingPeriodValue || 1,
      billingPeriodUnit: (o.subscriptionPlan?.billingPeriodUnit || 'MONTH') as BillingPeriodUnit,
      subscriptionState: (o.subscriptionState || 'DRAFT') as SubscriptionState,
      subscriptionStartDate: o.subscriptionStartDate ? o.subscriptionStartDate.toISOString() : null,
      nextInvoiceDate: o.nextInvoiceDate ? o.nextInvoiceDate.toISOString() : null,
      subscriptionEndDate: o.subscriptionEndDate ? o.subscriptionEndDate.toISOString() : null,
      recurringMonthly: Number(o.recurringMonthly || 0).toFixed(2),
      totalAmount: Number(o.totalAmount || 0).toFixed(2),
      currencyCode: o.currencyCode,
      salespersonName: o.salesperson?.fullName || null,
      invoicesCount: o._count.invoices,
      createdAt: o.createdAt.toISOString(),
    }));

    return {
      data,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  async getSubscriptionKpis(tenantId: string, companyId: string): Promise<SubscriptionSummaryKpiDto> {
    const whereBase: Prisma.SalesOrderWhereInput = {
      tenantId,
      companyId,
      isSubscription: true,
    };

    const [activeOrders, churnedCount, pausedCount] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where: { ...whereBase, subscriptionState: 'IN_PROGRESS' },
        select: { recurringMonthly: true, currencyCode: true },
      }),
      this.prisma.salesOrder.count({
        where: { ...whereBase, subscriptionState: 'CLOSED' },
      }),
      this.prisma.salesOrder.count({
        where: { ...whereBase, subscriptionState: 'PAUSED' },
      }),
    ]);

    const activeCount = activeOrders.length;
    // No exchange rates: only Rupiah contracts add up to MRR
    const totalMrrNum = activeOrders.reduce((sum, o) => sum + (o.currencyCode === 'IDR' ? Number(o.recurringMonthly || 0) : 0), 0);
    const totalArrNum = totalMrrNum * 12;

    return {
      activeSubscriptionsCount: activeCount,
      totalMrr: totalMrrNum.toFixed(2),
      totalArr: totalArrNum.toFixed(2),
      churnedSubscriptionsCount: churnedCount,
      pausedSubscriptionsCount: pausedCount,
    };
  }

  /**
   * Changes the subscription state only if the order is still confirmed and in the state the caller read.
   * A pause, resume or close that lost a race with another one (or with a cancel) is a 409, never a silent overwrite.
   */
  private async moveSubscription(
    tenantId: string,
    companyId: string,
    orderId: string,
    fromState: string | null,
    data: Prisma.SalesOrderUncheckedUpdateManyInput,
  ) {
    const { count } = await this.prisma.salesOrder.updateMany({
      where: { id: orderId, tenantId, companyId, isSubscription: true, status: 'CONFIRMED', subscriptionState: fromState as never },
      data,
    });
    if (count === 0) throw new ConflictException('The subscription was changed by someone else. Reload it and try again.');
    return this.prisma.salesOrder.findFirstOrThrow({ where: { id: orderId, tenantId, companyId } });
  }

  async pauseSubscription(tenantId: string, companyId: string, orderId: string, actorId?: string) {
    const order = await this.prisma.salesOrder.findFirst({
      where: { id: orderId, tenantId, companyId, isSubscription: true },
    });
    if (!order) throw new NotFoundException('Subscription order not found');

    if (order.status !== 'CONFIRMED') {
      throw new BadRequestException('Only the subscription of a confirmed order can be paused');
    }
    if (order.subscriptionState !== 'IN_PROGRESS') {
      throw new BadRequestException('Only active in-progress subscriptions can be paused');
    }

    const updated = await this.moveSubscription(tenantId, companyId, orderId, 'IN_PROGRESS', {
      subscriptionState: 'PAUSED',
      updatedById: actorId || null,
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId: actorId,
      action: 'SUBSCRIPTION_PAUSED',
      entity: 'SalesOrder',
      entityId: orderId,
      payload: { documentNumber: order.documentNumber },
    });

    return {
      success: true,
      subscriptionState: updated.subscriptionState,
      closeReasonId: updated.closeReasonId,
      closeReasonDetail: updated.closeReasonDetail,
      subscriptionEndDate: updated.subscriptionEndDate ? updated.subscriptionEndDate.toISOString() : null,
    };
  }

  async resumeSubscription(tenantId: string, companyId: string, orderId: string, actorId?: string) {
    const order = await this.prisma.salesOrder.findFirst({
      where: { id: orderId, tenantId, companyId, isSubscription: true },
    });
    if (!order) throw new NotFoundException('Subscription order not found');

    if (order.status !== 'CONFIRMED') {
      throw new BadRequestException('Only the subscription of a confirmed order can be resumed');
    }
    if (order.subscriptionState !== 'PAUSED') {
      throw new BadRequestException('Only paused subscriptions can be resumed');
    }

    const updated = await this.moveSubscription(tenantId, companyId, orderId, 'PAUSED', {
      subscriptionState: 'IN_PROGRESS',
      updatedById: actorId || null,
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId: actorId,
      action: 'SUBSCRIPTION_RESUMED',
      entity: 'SalesOrder',
      entityId: orderId,
      payload: { documentNumber: order.documentNumber },
    });

    return {
      success: true,
      subscriptionState: updated.subscriptionState,
      closeReasonId: updated.closeReasonId,
      closeReasonDetail: updated.closeReasonDetail,
      subscriptionEndDate: updated.subscriptionEndDate ? updated.subscriptionEndDate.toISOString() : null,
    };
  }

  async closeSubscription(tenantId: string, companyId: string, orderId: string, dto: CloseSubscriptionDto, actorId?: string) {
    const order = await this.prisma.salesOrder.findFirst({
      where: { id: orderId, tenantId, companyId, isSubscription: true },
    });
    if (!order) throw new NotFoundException('Subscription order not found');
    // A draft or cancelled order has no running subscription, and a closed one keeps its end date
    if (order.status !== 'CONFIRMED') {
      throw new BadRequestException('Only the subscription of a confirmed order can be closed');
    }
    if (order.subscriptionState === 'CLOSED') {
      throw new BadRequestException('This subscription is already closed');
    }

    const closeReason = await this.prisma.subscriptionCloseReason.findFirst({
      where: { id: dto.closeReasonId, tenantId, companyId },
    });
    if (!closeReason) throw new NotFoundException('Close reason not found');

    const updated = await this.moveSubscription(tenantId, companyId, orderId, order.subscriptionState, {
      subscriptionState: 'CLOSED',
      closeReasonId: dto.closeReasonId,
      closeReasonDetail: dto.closeReasonDetail || null,
      subscriptionEndDate: new Date(),
      updatedById: actorId || null,
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId: actorId,
      action: 'SUBSCRIPTION_CLOSED',
      entity: 'SalesOrder',
      entityId: orderId,
      payload: {
        documentNumber: order.documentNumber,
        closeReason: closeReason.name,
        closeReasonDetail: dto.closeReasonDetail,
      },
    });

    return {
      success: true,
      subscriptionState: updated.subscriptionState,
      closeReasonId: updated.closeReasonId,
      closeReasonDetail: updated.closeReasonDetail,
      subscriptionEndDate: updated.subscriptionEndDate ? updated.subscriptionEndDate.toISOString() : null,
    };
  }

  async renewSubscription(tenantId: string, companyId: string, orderId: string, actorId?: string) {
    const order = await this.prisma.salesOrder.findFirst({
      where: { id: orderId, tenantId, companyId, isSubscription: true },
      include: { lines: true, subscriptionPlan: true },
    });
    if (!order) throw new NotFoundException('Subscription order not found');
    if (order.status !== 'CONFIRMED' || !order.subscriptionState || order.subscriptionState === 'DRAFT') {
      throw new BadRequestException('Only a running, paused or closed subscription can be renewed');
    }

    // Number, guard and copy are one transaction: lock per source subscription so double-clicks cannot create duplicate renewals
    const renewal = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`sub-renew:${order.id}`}, 0))::text AS locked`;
      const open = await tx.salesOrder.findFirst({
        where: { tenantId, companyId, subscriptionParentId: order.id, status: { in: ['DRAFT', 'SENT', 'CONFIRMED'] } },
        select: { documentNumber: true },
      });
      if (open) throw new ConflictException(`A renewal quote already exists for this subscription (${open.documentNumber})`);

      // Generate new document number atomically via companyDocumentSequence
      const currentYear = new Date().getFullYear();
      const seq = await tx.companyDocumentSequence.upsert({
        where: { companyId_type_year: { companyId, type: 'SALES_ORDER', year: currentYear } },
        create: { tenantId, companyId, type: 'SALES_ORDER', year: currentYear, lastNumber: 1 },
        update: { lastNumber: { increment: 1 } },
      });
      const renewalDocNumber = `SO/${currentYear}/${String(seq.lastNumber).padStart(6, '0')}`;

      const copyLines = order.lines.filter((l) => l.lineType !== 'REWARD');
      const totalUntaxed = copyLines
        .filter((l) => !l.isOptional && l.lineType !== 'SECTION' && l.lineType !== 'NOTE')
        .reduce((sum, l) => sum.add(l.taxPriceIncluded ? l.totalAmount.sub(l.taxAmount) : l.totalAmount), new Prisma.Decimal(0));
      const mrr = order.subscriptionPlan
        ? calculateMrr(Number(totalUntaxed), order.subscriptionPlan.billingPeriodValue, order.subscriptionPlan.billingPeriodUnit as BillingPeriodUnit)
        : Number(order.recurringMonthly ?? 0);

      return tx.salesOrder.create({
        data: {
          tenantId,
          companyId,
          documentNumber: renewalDocNumber,
          customerId: order.customerId,
          customerNameSnapshot: order.customerNameSnapshot,
          customerAddressSnapshot: order.customerAddressSnapshot,
          customerPhoneSnapshot: order.customerPhoneSnapshot,
          customerEmailSnapshot: order.customerEmailSnapshot,
          salespersonId: order.salespersonId,
          teamId: order.teamId,
          paymentTermId: order.paymentTermId,
          priceListId: order.priceListId,
          warehouseId: order.warehouseId,
          currencyCode: order.currencyCode,
          isSubscription: true,
          subscriptionPlanId: order.subscriptionPlanId,
          subscriptionState: 'DRAFT',
          subscriptionParentId: order.id,
          subtotal: order.subtotal,
          discountTotal: order.discountTotal,
          taxTotal: order.taxTotal,
          totalAmount: order.totalAmount,
          margin: order.margin,
          marginPercent: order.marginPercent,
          recurringMonthly: new Prisma.Decimal(mrr),
          status: 'DRAFT',
          invoiceStatus: 'NOTHING',
          createdById: actorId || null,
          // Every stored product/section/note line comes along (reward lines are excluded)
          lines: {
            create: copyLines.map(({ id: _id, salesOrderId: _orderId, createdAt: _createdAt, updatedAt: _updatedAt, analyticDistribution, ...line }) => ({
              ...line,
              analyticDistribution: analyticDistribution === null ? Prisma.DbNull : (analyticDistribution as Prisma.InputJsonValue),
            })),
          },
        },
      });
    });
    await this.audit.log({
      tenantId,
      companyId,
      userId: actorId,
      action: 'SUBSCRIPTION_RENEWAL_CREATED',
      entity: 'SalesOrder',
      entityId: renewal.id,
      payload: {
        originalDocumentNumber: order.documentNumber,
        renewalDocumentNumber: renewal.documentNumber,
      },
    });

    return {
      ...renewal,
      linesCount: order.lines.length,
    };
  }

  async updateSubscriptionSettings(
    tenantId: string,
    companyId: string,
    orderId: string,
    dto: UpdateSubscriptionSettingsDto,
    actorId?: string,
  ) {
    const order = await this.prisma.salesOrder.findFirst({
      where: { id: orderId, tenantId, companyId, isSubscription: true },
      include: { subscriptionPlan: true },
    });
    if (!order) throw new NotFoundException('Subscription order not found');
    if (order.status !== 'CONFIRMED' || order.subscriptionState === 'CLOSED') {
      throw new BadRequestException('Only active or paused confirmed subscriptions can update billing settings');
    }

    let plan = order.subscriptionPlan;
    if (dto.planId && dto.planId !== order.subscriptionPlanId) {
      plan = await this.prisma.subscriptionPlan.findFirst({
        where: { id: dto.planId, tenantId, companyId, isActive: true },
      });
      if (!plan) throw new BadRequestException('Selected subscription plan is invalid or inactive');
    }

    const nextDate = dto.nextInvoiceDate ? new Date(dto.nextInvoiceDate) : order.nextInvoiceDate;
    const endDate = dto.subscriptionEndDate ? new Date(dto.subscriptionEndDate) : order.subscriptionEndDate;
    if (nextDate && endDate && endDate < nextDate) {
      throw new BadRequestException('Subscription end date cannot be before next invoice date');
    }

    let recurringMonthly = order.recurringMonthly;
    if (plan) {
      const subtotalNum = Number(order.subtotal || 0);
      const mrr = calculateMrr(subtotalNum, plan.billingPeriodValue, plan.billingPeriodUnit as BillingPeriodUnit);
      recurringMonthly = new Prisma.Decimal(mrr);
    }

    await this.prisma.salesOrder.updateMany({
      where: { id: orderId, tenantId, companyId, status: 'CONFIRMED' },
      data: {
        subscriptionPlanId: dto.planId || undefined,
        nextInvoiceDate: dto.nextInvoiceDate ? new Date(dto.nextInvoiceDate) : undefined,
        subscriptionEndDate: dto.subscriptionEndDate ? new Date(dto.subscriptionEndDate) : undefined,
        recurringMonthly,
        updatedById: actorId || null,
        version: { increment: 1 },
      },
    });

    return this.prisma.salesOrder.findFirstOrThrow({ where: { id: orderId, tenantId, companyId } });
  }

  async generateInvoice(tenantId: string, companyId: string, orderId: string, actor: any) {
    const order = await this.prisma.salesOrder.findFirst({
      where: { id: orderId, tenantId, companyId, isSubscription: true },
      include: { subscriptionPlan: true },
    });
    if (!order) throw new NotFoundException('Subscription order not found');

    if (order.subscriptionState !== 'IN_PROGRESS') {
      throw new BadRequestException('Cannot generate recurring invoice for non-active subscriptions');
    }

    if (!order.nextInvoiceDate || order.nextInvoiceDate > endOfLocalDay(new Date())) {
      throw new ConflictException(
        order.nextInvoiceDate
          ? `The current period is already invoiced: the next period starts on ${order.nextInvoiceDate.toISOString().slice(0, 10)}`
          : 'This subscription has no period to invoice',
      );
    }
    if (order.subscriptionEndDate && order.nextInvoiceDate > order.subscriptionEndDate) {
      throw new ConflictException('This subscription has reached its end date and will not generate further invoices');
    }

    const { result, nextInvoiceDate } = await this.invoicePeriod(order, actor);
    return {
      invoice: result.invoice,
      created: result.created,
      nextInvoiceDate: nextInvoiceDate.toISOString(),
    };
  }

  /**
   * Invoices the period that `nextInvoiceDate` opens (the first one starts at the subscription start date) and moves
   * `nextInvoiceDate` to the next period, both in one transaction guarded by the date that was read: a repeated or concurrent
   * call is refused with a 409, a period is never billed twice and never skipped.
   */
  private async invoicePeriod(
    order: { id: string; nextInvoiceDate: Date | null; subscriptionStartDate: Date | null; subscriptionPlan: { billingPeriodValue: number; billingPeriodUnit: string } | null },
    actor: any,
  ) {
    const start = order.nextInvoiceDate!;
    const plan = order.subscriptionPlan;
    const unit = (plan?.billingPeriodUnit ?? 'MONTH') as BillingPeriodUnit;
    const next = computeNextInvoiceDate(start, plan?.billingPeriodValue ?? 1, unit);
    // A contract of the 31st billed on 28 February goes back to the 31st: a date shortened by its month takes the day of the start
    const anchor = order.subscriptionStartDate?.getUTCDate() ?? 0;
    const lastDayOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    if (unit !== 'WEEK' && anchor > start.getUTCDate() && start.getUTCDate() === lastDayOf(start)) next.setUTCDate(Math.min(anchor, lastDayOf(next)));
    const result = await this.orderInvoicingService.recurringFromSalesOrder(actor, order.id, { start, next });
    return { result, nextInvoiceDate: next };
  }

  /**
   * Invoices every subscription that is due, one period each. The due ones are read in batches (a cursor on the id), so a company
   * with thousands of subscriptions never loads them all at once; a subscription that fails stays due and is reported as skipped.
   */
  async processDueSubscriptions(tenantId: string, companyId: string, actor: any): Promise<ProcessRecurringInvoicesResultDto> {
    // Due means due today in Jakarta, also before 07:00 there (the UTC day has not changed yet)
    const now = endOfLocalDay(new Date());
    const generatedInvoiceIds: string[] = [];
    let skippedCount = 0;
    let cursor: string | undefined;

    for (;;) {
      const batch = await this.prisma.salesOrder.findMany({
        where: {
          tenantId,
          companyId,
          isSubscription: true,
          subscriptionState: 'IN_PROGRESS',
          nextInvoiceDate: { lte: now },
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        include: { subscriptionPlan: true },
        orderBy: { id: 'asc' },
        take: DUE_SUBSCRIPTIONS_BATCH,
      });
      if (batch.length === 0) break;

      for (const sub of batch) {
        if (sub.subscriptionEndDate && sub.nextInvoiceDate && sub.nextInvoiceDate > sub.subscriptionEndDate) {
          skippedCount++;
          continue;
        }
        try {
          const { result } = await this.invoicePeriod(sub, actor);
          if (result.created && result.invoice?.id) {
            generatedInvoiceIds.push(result.invoice.id);
          }
        } catch (err) {
          skippedCount++;
          this.logger.warn(`Subscription ${sub.id} was not invoiced: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      cursor = batch[batch.length - 1].id;
      if (batch.length < DUE_SUBSCRIPTIONS_BATCH) break;
    }

    return {
      processedCount: generatedInvoiceIds.length,
      generatedInvoiceIds,
      skippedCount,
    };
  }
}
