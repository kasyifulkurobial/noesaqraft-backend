import { validateDistribution, distributionJson, readDistribution } from '../../core/analytics/analytic-distribution';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { type SalesOrderLine, Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { addressLine, pickAddress } from '../../common/contact-address';
import { assertActiveContactLocked } from '../../common/sql/contact-lock';
import { AuditService } from '../../core/audit/audit.service';
import { SalesOrderStatusCountsDto, SalesRepository } from './sales.repository';
import {
  CreateSalesOrderDto,
  UpdateSalesOrderDto,
  CancelSalesOrderDto,
  QuerySalesOrderDto,
  CreateSalesOrderLineDto,
  SendOrderEmailDto,
  PriceSalesLinesDto,
} from './dto/sales.dto';
import {
  calculateMrr,
  SalesOrderDetailDto,
  PaginatedSalesOrdersResponse,
  SalesDashboardMetricsDto,
  SalesOrderStatus,
} from '@nusa-erp/core-manifest';

import { PdfService } from '../../common/pdf/pdf.service.js';
import { MailService } from '../../common/mail/mail.service.js';
import { CompanyProfileService } from '../../core/companies/company-profile.service.js';
import { DomainEventsService } from '../../core/events/domain-events.service';
import { OrderLineChange, PostingHooksService, SalesOrderConfirmContext } from '../../core/events/posting-hooks.service';
import { assertOwned } from '../../core/commercial/ownership';
import { TaxesService } from '../../core/taxes/taxes.service';
import { lineUntaxed, taxFieldsOf, taxedLine } from '../../core/taxes/tax-amounts';
import { ComputedOrderLine, clampMarginPercent, orderTotalsOf } from './sales-totals';
import { REWARD_NAME_PREFIX, SalesRewardsService } from './sales-rewards.service';
import { taxRowsFor } from '../../common/pdf/pdf.service.js';
import { endOfLocalDay, jakartaDay, startOfLocalDay } from '../../common/date-range';

/** Why a price list cannot price a document dated `refDay` (YYYY-MM-DD), or null when it can */
function priceListProblem(
  list: { name: string; isActive?: boolean; startDate: Date | null; endDate: Date | null },
  refDay: string,
): string | null {
  if (list.isActive === false) return `The price list "${list.name}" is inactive: choose an active one`;
  const startDay = list.startDate ? list.startDate.toISOString().slice(0, 10) : null;
  const endDay = list.endDate ? list.endDate.toISOString().slice(0, 10) : null;
  if (startDay && refDay < startDay) return `The price list "${list.name}" is valid from ${startDay}, not on ${refDay}`;
  if (endDay && refDay > endDay) return `The price list "${list.name}" expired on ${endDay}: choose another one`;
  return null;
}

/** The price (per unit of the product) and discount of the best price list rule; the sale price when no rule fits */
function priceFromList(
  items: any[],
  product: { id: string; templateId: string | null; categoryId: string | null; salePrice: Prisma.Decimal | null; purchasePrice: Prisma.Decimal | null },
  baseQuantity: Prisma.Decimal,
  refDay: string,
): { price: Prisma.Decimal; discount: Prisma.Decimal | null } {
  const scopeOf = (i: any) => i.applyOn || (i.productId ? 'PRODUCT' : i.templateId ? 'TEMPLATE' : i.categoryId ? 'CATEGORY' : 'ALL');
  const rank = (i: any) => ({ PRODUCT: 4, TEMPLATE: 3, CATEGORY: 2 } as Record<string, number>)[scopeOf(i)] ?? 1;
  const [rule] = items
    .filter((i) => {
      if (i.startDate && refDay < i.startDate.toISOString().slice(0, 10)) return false;
      if (i.endDate && refDay > i.endDate.toISOString().slice(0, 10)) return false;
      if (!baseQuantity.gte(new Prisma.Decimal(i.minQuantity ?? 1))) return false;
      const scope = scopeOf(i);
      if (scope === 'PRODUCT') return i.productId === product.id;
      if (scope === 'TEMPLATE') return Boolean(product.templateId && i.templateId === product.templateId);
      if (scope === 'CATEGORY') return Boolean(product.categoryId && i.categoryId === product.categoryId);
      return scope === 'ALL';
    })
    .sort((a, b) => rank(b) - rank(a) || Number(b.minQuantity || 1) - Number(a.minQuantity || 1));
  const salePrice = new Prisma.Decimal(product.salePrice ?? 0);
  if (!rule) return { price: salePrice, discount: null };
  const compute = rule.computePrice || (rule.fixedPrice !== null ? 'FIXED' : 'DISCOUNT');
  if (compute === 'FIXED') return { price: new Prisma.Decimal(rule.fixedPrice ?? salePrice), discount: null };
  if (compute === 'FORMULA') {
    const base = rule.base === 'STANDARD_PRICE' ? new Prisma.Decimal(product.purchasePrice ?? 0) : salePrice;
    let computed = base.mul(new Prisma.Decimal(100).sub(rule.discountPercent ?? 0)).div(100);
    const round = rule.priceRound ? new Prisma.Decimal(rule.priceRound) : new Prisma.Decimal(0);
    if (round.gt(0)) {
      computed = computed.div(round).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).mul(round);
    }
    const price = computed.add(rule.priceSurcharge ?? 0).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    return { price: Prisma.Decimal.max(0, price), discount: null };
  }
  return { price: salePrice, discount: rule.discountPercent === null ? null : new Prisma.Decimal(rule.discountPercent) };
}

/** The delivery method of an order, with the service at its courier */
export type OrderShipping = Pick<Prisma.SalesOrderUncheckedUpdateInput, 'carrierId' | 'courierService' | 'courierServiceName'>;

/** A saved line as the editor would send it back */
export const lineInput = (l: SalesOrderLine) => ({
  sequence: l.sequence,
  lineType: l.lineType,
  isOptional: l.isOptional,
  supplyRoute: l.supplyRoute,
  routeId: l.routeId,
  productId: l.productId,
  productNameSnapshot: l.productNameSnapshot,
  description: l.description,
  quantity: Number(l.quantity),
  uomId: l.uomId,
  unitPrice: Number(l.unitPrice),
  discountPercent: Number(l.discountPercent),
  taxCodeId: l.taxCodeId,
  analyticDistribution: readDistribution(l.analyticDistribution),
});

@Injectable()
export class SalesService {
  private readonly logger = new Logger(SalesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly salesRepository: SalesRepository,
    private readonly pdfService: PdfService,
    private readonly mailService: MailService,
    private readonly domainEvents: DomainEventsService,
    private readonly companyProfile: CompanyProfileService,
    private readonly taxes: TaxesService,
    private readonly hooks: PostingHooksService,
    private readonly rewards: SalesRewardsService,
  ) { }

  private async assertModuleActive(tenantId: string): Promise<void> {
    const install = await this.prisma.moduleInstallation.findFirst({
      where: { tenantId, moduleId: 'sales', status: 'INSTALLED' },
    });
    if (!install) {
      throw new ForbiddenException(
        'The Sales module is not installed or is disabled for this company',
      );
    }
  }

  async findQuotations(
    tenantId: string,
    companyId: string,
    query: QuerySalesOrderDto,
  ): Promise<PaginatedSalesOrdersResponse> {
    await this.assertModuleActive(tenantId);
    const statuses: ('DRAFT' | 'SENT' | 'CONFIRMED')[] = query.includeOrders
      ? ['DRAFT', 'SENT', 'CONFIRMED']
      : ['DRAFT', 'SENT'];
    return this.salesRepository.findMany(tenantId, companyId, query, statuses);
  }

  async quotationStatusCounts(tenantId: string, companyId: string, query: QuerySalesOrderDto): Promise<SalesOrderStatusCountsDto> {
    await this.assertModuleActive(tenantId);
    return this.salesRepository.statusCounts(tenantId, companyId, query, ['DRAFT', 'SENT']);
  }

  async orderStatusCounts(tenantId: string, companyId: string, query: QuerySalesOrderDto): Promise<SalesOrderStatusCountsDto> {
    await this.assertModuleActive(tenantId);
    return this.salesRepository.statusCounts(tenantId, companyId, query, ['CONFIRMED', 'CANCELLED']);
  }

  async findOrders(
    tenantId: string,
    companyId: string,
    query: QuerySalesOrderDto,
  ): Promise<PaginatedSalesOrdersResponse> {
    await this.assertModuleActive(tenantId);
    return this.salesRepository.findMany(tenantId, companyId, query, [
      'CONFIRMED',
      'CANCELLED',
    ]);
  }

  async findById(
    tenantId: string,
    companyId: string,
    id: string,
  ): Promise<SalesOrderDetailDto> {
    await this.assertModuleActive(tenantId);
    const order = await this.salesRepository.findById(tenantId, companyId, id);
    if (!order) {
      throw new NotFoundException(
        `Sales document "${id}" not found in the active company`,
      );
    }
    return order;
  }

  async getDashboardMetrics(
    tenantId: string,
    companyId: string,
    query: { startDate?: string; endDate?: string } = {},
  ): Promise<SalesDashboardMetricsDto> {
    await this.assertModuleActive(tenantId);
    if (query.startDate && query.endDate && startOfLocalDay(query.startDate) > endOfLocalDay(query.endDate)) {
      throw new BadRequestException('The start date cannot be after the end date');
    }
    return this.salesRepository.getDashboardMetrics(tenantId, companyId, query);
  }

  /** Price lists a quotation may use on `date` (today by default): active, started and not ended */
  async findAvailablePriceLists(tenantId: string, companyId: string, date?: string) {
    await this.assertModuleActive(tenantId);
    const day = date ? new Date(date) : new Date();
    if (Number.isNaN(day.getTime())) throw new BadRequestException('The date is not a valid date');
    const refDay = jakartaDay(day).toISOString().slice(0, 10);
    const lists = await this.prisma.priceList.findMany({
      // The quotation form only writes IDR documents
      where: { tenantId, companyId, isActive: true, currencyCode: 'IDR' },
      select: { id: true, name: true, currencyCode: true, startDate: true, endDate: true },
      orderBy: [{ priority: 'desc' }, { name: 'asc' }],
    });
    return lists
      .filter((l) => !priceListProblem(l, refDay))
      .map((l) => ({
        id: l.id,
        name: l.name,
        currencyCode: l.currencyCode,
        startDate: l.startDate ? l.startDate.toISOString().slice(0, 10) : null,
        endDate: l.endDate ? l.endDate.toISOString().slice(0, 10) : null,
      }));
  }

  /**
   * The items of the price list of a document on its date. A list that is inactive or outside its dates is refused (strict), so a
   * price taken from it can never be saved on the document; a confirmed order being edited only stops using it.
   */
  private async priceListItemsFor(
    tenantId: string,
    companyId: string,
    priceListId: string,
    currencyCode: string,
    orderDate: Date | null | undefined,
    strict: boolean,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const priceList = await db.priceList.findFirst({ where: { id: priceListId, tenantId, companyId }, include: { items: true } });
    if (!priceList) {
      if (strict) throw new BadRequestException('The price list was not found in the active company');
      return [];
    }
    // There are no exchange rates: a price in another currency would be saved as the same number
    const problem =
      priceList.currencyCode !== currencyCode
        ? `The price list is in ${priceList.currencyCode}, the document is in ${currencyCode}`
        : priceListProblem(priceList, jakartaDay(orderDate ?? new Date()).toISOString().slice(0, 10));
    if (problem) {
      if (strict) throw new BadRequestException(problem);
      return [];
    }
    return priceList.items;
  }

  /** The unit price and discount a new line gets, per unit of the line: the same calculation that prices a saved line without one */
  async priceLines(tenantId: string, companyId: string, dto: PriceSalesLinesDto): Promise<Array<{ unitPrice: number; discountPercent: number | null }>> {
    await this.assertModuleActive(tenantId);
    const date = dto.date ? new Date(dto.date) : new Date();
    const items = dto.priceListId ? await this.priceListItemsFor(tenantId, companyId, dto.priceListId, 'IDR', date, false) : [];
    const products = await this.prisma.product.findMany({
      where: { id: { in: dto.lines.map((l) => l.productId) }, tenantId, companyId, isActive: true },
      include: { baseUom: true },
    });
    const uoms = await this.prisma.uom.findMany({ where: { id: { in: dto.lines.flatMap((l) => (l.uomId ? [l.uomId] : [])) }, tenantId } });
    return dto.lines.map((line) => {
      const product = products.find((p) => p.id === line.productId);
      if (!product) throw new BadRequestException(`Product "${line.productId}" not found or inactive`);
      const uom = line.uomId ? uoms.find((u) => u.id === line.uomId) : product.baseUom;
      if (!uom || uom.categoryId !== product.baseUom.categoryId) throw new BadRequestException(`The unit of measure is not compatible with product "${product.name}"`);
      const ratio = new Prisma.Decimal(uom.conversionFactor).div(product.baseUom.conversionFactor);
      const listed = priceFromList(items, product, new Prisma.Decimal(line.quantity).mul(ratio), jakartaDay(date).toISOString().slice(0, 10));
      return {
        unitPrice: listed.price.mul(ratio).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toNumber(),
        discountPercent: listed.discount?.toNumber() ?? null,
      };
    });
  }

  async createSalesOrder(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: CreateSalesOrderDto,
  ): Promise<SalesOrderDetailDto> {
    await this.assertModuleActive(tenantId);

    // A reward line is the server's: whatever the client sends of it is ignored
    let lines = dto.lines.filter((l) => l.lineType !== 'REWARD');
    let expirationDate = dto.expirationDate ? new Date(dto.expirationDate) : null;
    let termsAndConditions = dto.termsAndConditions || null;
    let notes = dto.notes || null;
    let subscriptionPlanId = dto.subscriptionPlanId || null;

    if (dto.templateId) {
      const template = await this.prisma.quotationTemplate.findFirst({
        where: { id: dto.templateId, tenantId, companyId },
        include: { lines: { orderBy: { sequence: 'asc' } } },
      });
      if (template) {
        if (lines.length === 0 && template.lines.length > 0) {
          lines = template.lines.map((tl) => ({
            sequence: tl.sequence,
            lineType: tl.lineType as any,
            isOptional: tl.isOptional,
            productId: tl.productId,
            name: tl.name,
            productNameSnapshot: tl.name,
            quantity: Number(tl.quantity) || 1,
            uomId: tl.uomId,
            unitPrice: tl.unitPrice ? Number(tl.unitPrice) : undefined,
            discountPercent: tl.discountPercent && Number(tl.discountPercent) > 0 ? Number(tl.discountPercent) : undefined,
          }));
        }
        if (!expirationDate && template.validityDays > 0) {
          const baseDate = dto.quotationDate ? new Date(dto.quotationDate) : new Date();
          expirationDate = new Date(baseDate.getTime() + template.validityDays * 86400000);
        }
        if (!termsAndConditions && template.termsAndConditions) {
          termsAndConditions = template.termsAndConditions;
        }
        if (!notes && template.notes) {
          notes = template.notes;
        }
        if (!subscriptionPlanId && template.subscriptionPlanId) {
          subscriptionPlanId = template.subscriptionPlanId;
        }
      }
    }

    if (!lines || lines.length === 0) {
      throw new BadRequestException('A sales document needs at least one product line');
    }

    const customer = await this.prisma.contact.findFirst({
      where: { id: dto.customerId, tenantId, companyId, isActive: true },
      include: {
        addresses: { orderBy: { isPrimary: 'desc' } },
      },
    });
    if (!customer) {
      throw new BadRequestException(
        'The customer is invalid, inactive or not registered in this company',
      );
    }

    // The customer address is the main one; invoices and deliveries go to the addresses typed for them when the customer has some
    const customerAddressSnapshot = addressLine(pickAddress(customer.addresses, 'CONTACT'));
    const invoiceAddressDefault = addressLine(pickAddress(customer.addresses, 'INVOICE'));
    const deliveryAddressDefault = addressLine(pickAddress(customer.addresses, 'DELIVERY'));

    if (dto.opportunityId) {
      const opp = await this.prisma.crmRecord.findFirst({
        where: {
          id: dto.opportunityId,
          tenantId,
          companyId,
          recordType: 'OPPORTUNITY',
        },
      });
      if (!opp) {
        throw new BadRequestException(
          'The linked CRM opportunity was not found in the active company',
        );
      }
    }

    // Every id the client sent must belong to this company (a foreign price list would price the order, a foreign contact would leak)
    await assertOwned(this.prisma, { tenantId, companyId }, {
      priceList: [dto.priceListId],
      paymentTerm: [dto.paymentTermId],
      quotationTemplate: [(dto as { templateId?: string | null }).templateId],
      subscriptionPlan: [subscriptionPlanId],
      warehouse: [dto.warehouseId],
      salesTeam: [dto.teamId],
      user: [dto.salespersonId],
      tag: dto.tagIds,
      utmCampaign: [dto.utmCampaignId],
      utmMedium: [dto.utmMediumId],
      utmSource: [dto.utmSourceId],
    });

    const effectiveOrderDate = dto.quotationDate ? new Date(dto.quotationDate) : new Date();
    const { computedLines, docSubtotal, docDiscountTotal, docTaxTotal, docTotalAmount, docMargin, docMarginPercent } =
      await this.computeOrderLines(tenantId, companyId, lines, dto.priceListId, dto.currencyCode || 'IDR', effectiveOrderDate);

    let recurringMonthly: number | null = null;
    const isSubscription = dto.isSubscription ?? Boolean(subscriptionPlanId);
    if (subscriptionPlanId) {
      const plan = await this.prisma.subscriptionPlan.findFirst({
        where: { id: subscriptionPlanId, tenantId, companyId, isActive: true },
      });
      if (plan) {
        recurringMonthly = calculateMrr(Number(docSubtotal), plan.billingPeriodValue, plan.billingPeriodUnit);
      }
    }

    const currentYear = dto.quotationDate
      ? new Date(dto.quotationDate).getFullYear()
      : new Date().getFullYear();

    const createdOrder = await this.prisma.$transaction(async (tx) => {
      await assertActiveContactLocked(
        tx,
        tenantId,
        companyId,
        customer.id,
        'The customer is invalid, inactive or not registered in this company',
      );
      const documentNumber = await this.salesRepository.generateDocumentNumber(
        tenantId,
        companyId,
        currentYear,
        tx,
      );

      const order = await tx.salesOrder.create({
        data: {
          tenantId,
          companyId,
          documentNumber,
          customerId: customer.id,
          opportunityId: dto.opportunityId || null,
          templateId: dto.templateId || null,
          salespersonId: dto.salespersonId || null,
          teamId: dto.teamId || null,
          customerReference: dto.customerReference || null,
          invoiceAddressSnapshot: dto.invoiceAddressSnapshot || invoiceAddressDefault,
          deliveryAddressSnapshot: dto.deliveryAddressSnapshot || deliveryAddressDefault,
          paymentTermId: dto.paymentTermId || null,
          priceListId: dto.priceListId || null,
          warehouseId: dto.warehouseId || null,
          deliveryDate: dto.deliveryDate ? new Date(dto.deliveryDate) : null,
          sourceDocument: dto.sourceDocument || null,
          utmCampaignId: dto.utmCampaignId || null,
          utmMediumId: dto.utmMediumId || null,
          utmSourceId: dto.utmSourceId || null,
          status: 'DRAFT',
          invoiceStatus: 'NOTHING',
          isLocked: false,
          quotationDate: dto.quotationDate ? new Date(dto.quotationDate) : new Date(),
          expirationDate,
          currencyCode: dto.currencyCode || 'IDR',
          customerNameSnapshot: customer.name,
          customerAddressSnapshot,
          customerPhoneSnapshot: customer.phone || customer.mobile || null,
          customerEmailSnapshot: customer.email || null,
          subtotal: docSubtotal,
          discountTotal: docDiscountTotal,
          taxTotal: docTaxTotal,
          totalAmount: docTotalAmount,
          margin: docMargin,
          marginPercent: docMarginPercent,
          notes,
          termsAndConditions,
          isSubscription,
          subscriptionPlanId,
          subscriptionState: isSubscription ? ('DRAFT' as any) : null,
          recurringMonthly: recurringMonthly ? new Prisma.Decimal(recurringMonthly) : undefined,
          createdById: userId,
          lines: {
            create: computedLines.map((line, idx) => ({
              tenantId,
              companyId,
              sequence: line.sequence ?? (idx + 1) * 10,
              lineType: line.lineType || 'PRODUCT',
              isOptional: line.isOptional ?? false,
              supplyRoute: line.supplyRoute ?? null,
            routeId: line.routeId ?? null,
              productId: line.productId,
              productNameSnapshot: line.productNameSnapshot,
              productSkuSnapshot: line.productSkuSnapshot,
              description: line.description,
              quantity: line.quantity,
              uomId: line.uomId,
              uomNameSnapshot: line.uomNameSnapshot,
              unitPrice: line.unitPrice,
              discountPercent: line.discountPercent,
              costPrice: line.costPrice,
              margin: line.margin,
              marginPercent: line.marginPercent,
              subtotal: line.subtotal,
              discountAmount: line.discountAmount,
              totalAmount: line.totalAmount,
              analyticDistribution: distributionJson(line.analyticDistribution),
              ...taxFieldsOf(line),
            })),
          },
          ...(dto.tagIds && dto.tagIds.length > 0
            ? {
              tags: {
                create: dto.tagIds.map((tagId) => ({
                  tagId,
                })),
              },
            }
            : {}),
        },
      });

      return order;
    });

    await this.auditService.log({
      tenantId,
      companyId,
      userId,
      action: 'sales.order.created',
      entity: 'SalesOrder',
      entityId: createdOrder.id,
      payload: {
        documentNumber: createdOrder.documentNumber,
        customerName: customer.name,
        totalAmount: docTotalAmount.toString(),
      },
    });

    const result = await this.findById(tenantId, companyId, createdOrder.id);
    return result;
  }

  async updateSalesOrder(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: UpdateSalesOrderDto,
    shipping?: OrderShipping,
  ): Promise<SalesOrderDetailDto> {
    await this.assertModuleActive(tenantId);

    const existing = await this.prisma.salesOrder.findFirst({
      where: { id, tenantId, companyId },
    });
    if (!existing) {
      throw new NotFoundException(
        `Sales document "${id}" not found`,
      );
    }

    if (existing.isLocked) {
      throw new BadRequestException(
        'Sales order is locked and cannot be edited. Please unlock it first.',
      );
    }

    // The editor sends the version it loaded: someone who saved in the meantime is not overwritten
    if (dto.version !== undefined && dto.version !== existing.version) {
      throw new ConflictException('This document was changed by another user. Reload and try again');
    }

    // A confirmed order can still be edited (quantities, new lines, notes), within what was delivered and invoiced already
    if (existing.status === 'CONFIRMED') {
      return this.updateConfirmedOrder(tenantId, companyId, userId, existing, dto, Boolean(dto.overrideCreditLimit), shipping);
    }

    if (existing.status !== 'DRAFT' && existing.status !== 'SENT') {
      throw new BadRequestException(
        'Only DRAFT or SENT quotations can be edited',
      );
    }

    // Customer validation if changed
    let customerNameSnapshot = existing.customerNameSnapshot;
    let customerAddressSnapshot = existing.customerAddressSnapshot;
    let customerPhoneSnapshot = existing.customerPhoneSnapshot;
    let customerEmailSnapshot = existing.customerEmailSnapshot;
    // A new customer brings its own invoice and delivery addresses (the old ones belong to the previous customer)
    let customerInvoiceDefault: string | null | undefined;
    let customerDeliveryDefault: string | null | undefined;

    if (dto.customerId && dto.customerId !== existing.customerId) {
      const customer = await this.prisma.contact.findFirst({
        where: { id: dto.customerId, tenantId, companyId, isActive: true },
        include: { addresses: { orderBy: { isPrimary: 'desc' } } },
      });
      if (!customer) {
        throw new BadRequestException('The customer is invalid or inactive');
      }
      customerNameSnapshot = customer.name;
      customerAddressSnapshot = addressLine(pickAddress(customer.addresses, 'CONTACT'));
      customerInvoiceDefault = addressLine(pickAddress(customer.addresses, 'INVOICE'));
      customerDeliveryDefault = addressLine(pickAddress(customer.addresses, 'DELIVERY'));
      customerPhoneSnapshot = customer.phone || customer.mobile || null;
      customerEmailSnapshot = customer.email || null;
    }

    if (dto.opportunityId) {
      const opp = await this.prisma.crmRecord.findFirst({
        where: { id: dto.opportunityId, tenantId, companyId, recordType: 'OPPORTUNITY' },
      });
      if (!opp) {
        throw new BadRequestException('Invalid CRM opportunity');
      }
    }

    await assertOwned(this.prisma, { tenantId, companyId }, {
      priceList: [dto.priceListId],
      paymentTerm: [dto.paymentTermId],
      quotationTemplate: [(dto as { templateId?: string | null }).templateId],
      subscriptionPlan: [(dto as { subscriptionPlanId?: string | null }).subscriptionPlanId],
      warehouse: [dto.warehouseId],
      salesTeam: [dto.teamId],
      user: [dto.salespersonId],
      tag: dto.tagIds,
      utmCampaign: [dto.utmCampaignId],
      utmMedium: [dto.utmMediumId],
      utmSource: [dto.utmSourceId],
    });

    if (dto.priceListId && dto.priceListId !== existing.priceListId) {
      await this.priceListItemsFor(tenantId, companyId, dto.priceListId, dto.currencyCode ?? existing.currencyCode, dto.quotationDate ? new Date(dto.quotationDate) : existing.quotationDate, true);
    }

    await this.prisma.$transaction(async (tx) => {
      // The status and lock were checked on a copy read before this transaction: claim the row on exactly that state, so a
      // confirm, a lock or another edit in between cannot be overwritten (the lines below would change a confirmed order)
      const claimed = await tx.salesOrder.updateMany({
        where: { id, tenantId, companyId, status: existing.status, isLocked: false, version: existing.version },
        data: { updatedById: userId },
      });
      if (claimed.count === 0) {
        throw new ConflictException('This document was changed by another user. Reload and try again');
      }
      if (dto.customerId && dto.customerId !== existing.customerId) {
        await assertActiveContactLocked(tx, tenantId, companyId, dto.customerId, 'The customer is invalid or inactive');
      }

      let docSubtotal = existing.subtotal;
      let docDiscountTotal = existing.discountTotal;
      let docTotalAmount = existing.totalAmount;
      let docTaxTotal = existing.taxTotal;
      let docMargin = existing.margin;
      let docMarginPercent = existing.marginPercent;

      const priceListIdToUse = dto.priceListId !== undefined ? dto.priceListId : existing.priceListId;
      const effectiveDate = dto.quotationDate ? new Date(dto.quotationDate) : existing.quotationDate;
      const nextIsSubscription = Boolean(
        (dto.isSubscription !== undefined ? dto.isSubscription : existing.isSubscription) ||
        (dto.subscriptionPlanId !== undefined ? dto.subscriptionPlanId : existing.subscriptionPlanId),
      );
      const nextSubscriptionPlanId =
        dto.subscriptionPlanId !== undefined ? (dto.subscriptionPlanId || null) : existing.subscriptionPlanId;
      const rewardFacts = {
        tenantId,
        companyId,
        priceListId: priceListIdToUse ?? null,
        day: jakartaDay(effectiveDate).toISOString().slice(0, 10),
        isSubscription: nextIsSubscription,
      };
      const rewardProgramIds = await this.rewards.appliedProgramIds(tx, id);

      if (dto.lines) {
        const userLines = dto.lines.filter((l) => l.lineType !== 'REWARD');
        if (userLines.length === 0) {
          throw new BadRequestException('A sales document needs at least one line');
        }

        const comp = await this.computeOrderLines(
          tenantId,
          companyId,
          userLines,
          priceListIdToUse,
          dto.currencyCode ?? existing.currencyCode,
          effectiveDate,
          true,
          (productLines) => this.rewards.rebuild(tx, rewardFacts, rewardProgramIds, productLines),
          tx,
        );
        docSubtotal = comp.docSubtotal;
        docDiscountTotal = comp.docDiscountTotal;
        docTaxTotal = comp.docTaxTotal;
        docTotalAmount = comp.docTotalAmount;
        docMargin = comp.docMargin;
        docMarginPercent = comp.docMarginPercent;

        await tx.salesOrderLine.deleteMany({
          where: { salesOrderId: id },
        });

        await tx.salesOrderLine.createMany({
          data: comp.computedLines.map((line, idx) => ({
            tenantId,
            companyId,
            salesOrderId: id,
            sequence: line.sequence ?? (idx + 1) * 10,
            lineType: line.lineType || 'PRODUCT',
            isOptional: line.isOptional ?? false,
            supplyRoute: line.supplyRoute ?? null,
            routeId: line.routeId ?? null,
            productId: line.productId,
            productNameSnapshot: line.productNameSnapshot,
            productSkuSnapshot: line.productSkuSnapshot,
            description: line.description,
            quantity: line.quantity,
            uomId: line.uomId,
            uomNameSnapshot: line.uomNameSnapshot,
            unitPrice: line.unitPrice,
            discountPercent: line.discountPercent,
            costPrice: line.costPrice,
            margin: line.margin,
            marginPercent: line.marginPercent,
            subtotal: line.subtotal,
            discountAmount: line.discountAmount,
            totalAmount: line.totalAmount,
            loyaltyProgramId: line.loyaltyProgramId ?? null,
            analyticDistribution: distributionJson(line.analyticDistribution),
            ...taxFieldsOf(line),
          })),
        });
      } else if (
        rewardProgramIds.length > 0 &&
        (dto.quotationDate !== undefined ||
          dto.priceListId !== undefined ||
          dto.isSubscription !== undefined ||
          dto.subscriptionPlanId !== undefined)
      ) {
        const currentNonReward = await tx.salesOrderLine.findMany({
          where: { salesOrderId: id, lineType: { not: 'REWARD' } },
          orderBy: { sequence: 'asc' },
        });
        const rebuiltRewards = await this.rewards.rebuild(tx, rewardFacts, rewardProgramIds, currentNonReward);
        await tx.salesOrderLine.deleteMany({ where: { salesOrderId: id, lineType: 'REWARD' } });
        if (rebuiltRewards.length > 0) {
          await tx.salesOrderLine.createMany({
            data: rebuiltRewards.map((line, idx) => ({
              tenantId,
              companyId,
              salesOrderId: id,
              sequence: line.sequence ?? (idx + 1) * 10,
              lineType: line.lineType,
              isOptional: false,
              productNameSnapshot: line.productNameSnapshot,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              discountPercent: line.discountPercent,
              costPrice: line.costPrice,
              margin: line.margin,
              marginPercent: line.marginPercent,
              subtotal: line.subtotal,
              discountAmount: line.discountAmount,
              totalAmount: line.totalAmount,
              loyaltyProgramId: line.loyaltyProgramId ?? null,
              ...taxFieldsOf(line),
            })),
          });
        }
        const refreshed = await tx.salesOrderLine.findMany({ where: { salesOrderId: id } });
        const totals = orderTotalsOf(refreshed);
        docSubtotal = totals.docSubtotal;
        docDiscountTotal = totals.docDiscountTotal;
        docTaxTotal = totals.docTaxTotal;
        docTotalAmount = totals.docTotalAmount;
        docMargin = totals.docMargin;
        docMarginPercent = totals.docMarginPercent;
      }

      let nextRecurringMonthly = existing.recurringMonthly;
      if (nextIsSubscription && nextSubscriptionPlanId) {
        const plan = await tx.subscriptionPlan.findFirst({
          where: { id: nextSubscriptionPlanId, tenantId, companyId },
          select: { billingPeriodValue: true, billingPeriodUnit: true },
        });
        if (plan) {
          nextRecurringMonthly = new Prisma.Decimal(
            calculateMrr(Number(docSubtotal), plan.billingPeriodValue, plan.billingPeriodUnit),
          );
        }
      } else if (!nextIsSubscription) {
        nextRecurringMonthly = new Prisma.Decimal(0);
      }

      if (dto.tagIds !== undefined) {
        await tx.salesOrderTag.deleteMany({ where: { salesOrderId: id } });
        if (dto.tagIds.length > 0) {
          await tx.salesOrderTag.createMany({
            data: dto.tagIds.map((tagId) => ({ salesOrderId: id, tagId })),
          });
        }
      }

      await tx.salesOrder.update({
        where: { id },
        data: {
          customerId: dto.customerId ?? existing.customerId,
          opportunityId: dto.opportunityId !== undefined ? dto.opportunityId : existing.opportunityId,
          salespersonId: dto.salespersonId !== undefined ? dto.salespersonId : existing.salespersonId,
          teamId: dto.teamId !== undefined ? dto.teamId : existing.teamId,
          customerReference: dto.customerReference !== undefined ? dto.customerReference : existing.customerReference,
          invoiceAddressSnapshot: dto.invoiceAddressSnapshot !== undefined ? dto.invoiceAddressSnapshot : (customerInvoiceDefault !== undefined ? customerInvoiceDefault : existing.invoiceAddressSnapshot),
          deliveryAddressSnapshot: dto.deliveryAddressSnapshot !== undefined ? dto.deliveryAddressSnapshot : (customerDeliveryDefault !== undefined ? customerDeliveryDefault : existing.deliveryAddressSnapshot),
          paymentTermId: dto.paymentTermId !== undefined ? dto.paymentTermId : existing.paymentTermId,
          priceListId: dto.priceListId !== undefined ? dto.priceListId : existing.priceListId,
          warehouseId: dto.warehouseId !== undefined ? dto.warehouseId : existing.warehouseId,
          deliveryDate: dto.deliveryDate !== undefined ? (dto.deliveryDate ? new Date(dto.deliveryDate) : null) : existing.deliveryDate,
          ...(await this.shippingAfter(tx, existing, dto, shipping)),
          sourceDocument: dto.sourceDocument !== undefined ? dto.sourceDocument : existing.sourceDocument,
          utmCampaignId: dto.utmCampaignId !== undefined ? dto.utmCampaignId : existing.utmCampaignId,
          utmMediumId: dto.utmMediumId !== undefined ? dto.utmMediumId : existing.utmMediumId,
          utmSourceId: dto.utmSourceId !== undefined ? dto.utmSourceId : existing.utmSourceId,
          quotationDate: dto.quotationDate ? new Date(dto.quotationDate) : existing.quotationDate,
          expirationDate: dto.expirationDate !== undefined ? (dto.expirationDate ? new Date(dto.expirationDate) : null) : existing.expirationDate,
          currencyCode: dto.currencyCode ?? existing.currencyCode,
          customerNameSnapshot,
          customerAddressSnapshot,
          customerPhoneSnapshot,
          customerEmailSnapshot,
          subtotal: docSubtotal,
          discountTotal: docDiscountTotal,
          taxTotal: docTaxTotal,
          totalAmount: docTotalAmount,
          margin: docMargin,
          marginPercent: docMarginPercent,
          templateId: dto.templateId !== undefined ? (dto.templateId || null) : existing.templateId,
          isSubscription: nextIsSubscription,
          subscriptionPlanId: nextSubscriptionPlanId,
          subscriptionState: nextIsSubscription ? existing.subscriptionState : null,
          recurringMonthly: nextRecurringMonthly,
          notes: dto.notes !== undefined ? dto.notes : existing.notes,
          termsAndConditions: dto.termsAndConditions !== undefined ? dto.termsAndConditions : existing.termsAndConditions,
          updatedById: userId,
          version: { increment: 1 },
        },
      });
    });

    await this.auditService.log({
      tenantId,
      companyId,
      userId,
      action: 'sales.order.updated',
      entity: 'SalesOrder',
      entityId: id,
      payload: {
        documentNumber: existing.documentNumber,
      },
    });

    return this.findById(tenantId, companyId, id);
  }

  /** Taking the shipping line off the order takes its delivery method off too (Odoo: unlinking the delivery line) */
  private async shippingAfter(tx: Prisma.TransactionClient, existing: { carrierId: string | null }, dto: UpdateSalesOrderDto, shipping?: OrderShipping): Promise<OrderShipping> {
    if (shipping) return shipping;
    if (!existing.carrierId || !dto.lines) return {};
    const carrier = await tx.deliveryCarrier.findUnique({ where: { id: existing.carrierId }, select: { productId: true } });
    return dto.lines.some((l) => l.productId === carrier?.productId) ? {} : { carrierId: null, courierService: null, courierServiceName: null };
  }

  /**
   * Editing a CONFIRMED order (Odoo lets a sales order be changed after confirmation). The lines are edited in place by id, so the
   * stock documents and invoices that point at them keep their link: a line with an id is updated, one without is new, one that is
   * left out is removed. Invoicing refuses what would go below what is delivered or invoiced (hook order.before-lines-update);
   * Inventory then adjusts the open delivery to what is still outstanding and Invoicing refreshes the invoicing status (event
   * order.lines-updated). The customer, currency, price list, warehouse and payment term are fixed once the order is confirmed.
   */
  private async updateConfirmedOrder(
    tenantId: string,
    companyId: string,
    userId: string,
    existing: Prisma.SalesOrderGetPayload<object>,
    dto: UpdateSalesOrderDto,
    overrideCreditLimit = false,
    shipping?: OrderShipping,
  ): Promise<SalesOrderDetailDto> {
    const id = existing.id;
    if (existing.isSubscription) {
      throw new BadRequestException('The lines of a subscription cannot be edited once it is confirmed');
    }
    const fixed: Array<[string, unknown, unknown]> = [
      ['customer', dto.customerId, existing.customerId],
      ['currency', dto.currencyCode, existing.currencyCode],
      ['price list', dto.priceListId, existing.priceListId],
      ['warehouse', dto.warehouseId, existing.warehouseId],
      ['payment term', dto.paymentTermId, existing.paymentTermId],
    ];
    for (const [label, given, current] of fixed) {
      if (given !== undefined && given !== null && given !== current) {
        throw new BadRequestException(`The ${label} cannot be changed once the order is confirmed`);
      }
    }

    // The rewards of the order are the server's: they are not part of what the form edits and stay as they were given
    const allLines = await this.prisma.salesOrderLine.findMany({ where: { salesOrderId: id }, orderBy: { sequence: 'asc' } });
    const current = allLines.filter((l) => l.lineType !== 'REWARD');
    const keptRewards = allLines.filter((l) => l.lineType === 'REWARD');
    const userLines = dto.lines?.filter((l) => l.lineType !== 'REWARD');
    let changes: OrderLineChange[] = [];
    let comp: Awaited<ReturnType<SalesService['computeOrderLines']>> | null = null;
    let totals: ReturnType<typeof orderTotalsOf> | null = null;
    const byId = new Map(current.map((l) => [l.id, l]));
    if (userLines) {
      if (userLines.length === 0) throw new BadRequestException('A sales document needs at least one line');
      for (const l of userLines) {
        if (l.id && !byId.has(l.id)) throw new BadRequestException('A line to edit does not belong to this order');
      }
      const ids = userLines.map((l) => l.id).filter(Boolean);
      if (new Set(ids).size !== ids.length) throw new BadRequestException('A line is listed twice');
      comp = await this.computeOrderLines(tenantId, companyId, userLines, existing.priceListId, existing.currencyCode, existing.quotationDate, false);
      if (!comp.computedLines.some((l) => l.lineType === 'PRODUCT' && !l.isOptional)) {
        throw new BadRequestException('A confirmed order must keep at least one billable product line');
      }
      totals = orderTotalsOf([...comp.computedLines, ...keptRewards]);
      if (totals.docTotalAmount.lt(0)) {
        throw new BadRequestException('Order total cannot become negative after applying existing rewards');
      }

      const kept = new Set(ids);
      for (const old of current) {
        if (kept.has(old.id)) continue;
        changes.push({ lineId: old.id, oldQuantity: old.quantity.toString(), newQuantity: null, removed: true, productChanged: false, priceChanged: false, productName: old.productNameSnapshot || old.description || 'line' });
      }
      comp.computedLines.forEach((line, idx) => {
        const old = userLines![idx]!.id ? byId.get(userLines![idx]!.id!) : undefined;
        // An optional line is an offer of the quotation (not delivered, not invoiced, not in the total). Making a line of a confirmed order
        // optional would drop a delivered or invoiced line out of the total and every quantity guard (and the floor hook never sees it)
        if (old && old.lineType === 'PRODUCT' && old.isOptional !== Boolean(line.isOptional)) {
          throw new BadRequestException('A line of a confirmed order cannot be made optional or required again: optional lines belong to the quotation');
        }
        const given = userLines![idx]!;
        if (old && ((given.supplyRoute !== undefined && (given.supplyRoute ?? null) !== old.supplyRoute) || (given.routeId !== undefined && (given.routeId ?? null) !== old.routeId))) {
          throw new BadRequestException(`The route of "${old.productNameSnapshot}" cannot be changed once the order is confirmed. Add a new line instead`);
        }
        if (!old || old.lineType !== 'PRODUCT') return;
        const quantity = new Prisma.Decimal(line.quantity ?? 0);
        const productChanged = old.productId !== (line.productId ?? null) || old.uomId !== (line.uomId ?? null);
        const priceChanged =
          !new Prisma.Decimal(old.unitPrice).equals(line.unitPrice ?? 0) ||
          !new Prisma.Decimal(old.discountPercent).equals(line.discountPercent ?? 0) ||
          (old.taxCodeId ?? null) !== (taxFieldsOf(line).taxCodeId ?? null);
        if (!quantity.equals(old.quantity) || productChanged || priceChanged) {
          changes.push({ lineId: old.id, oldQuantity: old.quantity.toString(), newQuantity: quantity.toString(), removed: false, productChanged, priceChanged, productName: old.productNameSnapshot || 'line' });
        }
      });
    }

    const createdLineIds: string[] = [];
    // Set by the credit-limit hook when an override let a raised order through
    const creditCheck: SalesOrderConfirmContext = {
      tenantId,
      companyId,
      documentId: id,
      customerId: existing.customerId,
      orderAmount: totals ? totals.docTotalAmount.toString() : existing.totalAmount.toString(),
      userId,
      overrideCreditLimit,
      isEdit: true,
    };
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.salesOrder.updateMany({
        where: { id, tenantId, companyId, status: 'CONFIRMED', isLocked: false, version: existing.version },
        data: { updatedById: userId },
      });
      if (claimed.count === 0) throw new ConflictException('This document was changed by another user. Reload and try again');

      if (changes.length > 0) {
        await this.hooks.run('order.before-lines-update', tx, { tenantId, companyId, kind: 'sales', documentId: id, userId, changes });
      }
      if (comp) {
        const removedIds = changes.filter((c) => c.removed).map((c) => c.lineId);
        if (removedIds.length > 0) await tx.salesOrderLine.deleteMany({ where: { id: { in: removedIds } } });
        for (const [idx, line] of comp.computedLines.entries()) {
          const lineId = userLines![idx]!.id;
          const data = {
            sequence: line.sequence ?? (idx + 1) * 10,
            lineType: line.lineType || 'PRODUCT',
            isOptional: line.isOptional ?? false,
            // Its documents are running already: the route of an existing line stays
            supplyRoute: lineId ? byId.get(lineId)!.supplyRoute : (line.supplyRoute ?? null),
            routeId: lineId ? byId.get(lineId)!.routeId : (line.routeId ?? null),
            productId: line.productId,
            productNameSnapshot: line.productNameSnapshot,
            productSkuSnapshot: line.productSkuSnapshot,
            description: line.description,
            quantity: line.quantity,
            uomId: line.uomId,
            uomNameSnapshot: line.uomNameSnapshot,
            unitPrice: line.unitPrice,
            discountPercent: line.discountPercent,
            costPrice: line.costPrice,
            margin: line.margin,
            marginPercent: line.marginPercent,
            subtotal: line.subtotal,
            discountAmount: line.discountAmount,
            totalAmount: line.totalAmount,
            analyticDistribution: distributionJson(line.analyticDistribution),
            ...taxFieldsOf(line),
          };
          if (lineId) await tx.salesOrderLine.update({ where: { id: lineId }, data });
          else createdLineIds.push((await tx.salesOrderLine.create({ data: { ...data, tenantId, companyId, salesOrderId: id } })).id);
        }
      }
      await tx.salesOrder.update({
        where: { id },
        data: {
          ...(totals
            ? {
              subtotal: totals.docSubtotal,
              discountTotal: totals.docDiscountTotal,
              taxTotal: totals.docTaxTotal,
              totalAmount: totals.docTotalAmount,
              margin: totals.docMargin,
              marginPercent: totals.docMarginPercent,
            }
            : {}),
          customerReference: dto.customerReference !== undefined ? dto.customerReference : existing.customerReference,
          deliveryDate: dto.deliveryDate !== undefined ? (dto.deliveryDate ? new Date(dto.deliveryDate) : null) : existing.deliveryDate,
          ...(await this.shippingAfter(tx, existing, dto, shipping)),
          notes: dto.notes !== undefined ? dto.notes : existing.notes,
          termsAndConditions: dto.termsAndConditions !== undefined ? dto.termsAndConditions : existing.termsAndConditions,
          updatedById: userId,
          version: { increment: 1 },
        },
      });
      // Raising the amount of a confirmed order is a new commitment of the customer: the credit limit is checked as at confirmation.
      // Lowering it, or editing without a change of amount, never needs it (a customer already over the limit can still correct an order down)
      if (totals && totals.docTotalAmount.gt(existing.totalAmount)) {
        await this.hooks.run('sales-order.before-confirm', tx, creditCheck);
      }
    }, { maxWait: 15_000, timeout: 30_000 });

    if (creditCheck.creditOverride) {
      await this.auditService.log({
        tenantId,
        companyId,
        userId,
        action: 'sales.order.credit_limit_overridden',
        entity: 'SalesOrder',
        entityId: id,
        payload: {
          documentNumber: existing.documentNumber,
          customerId: existing.customerId,
          creditLimit: creditCheck.creditOverride.creditLimit,
          exposure: creditCheck.creditOverride.exposure,
          via: 'lines-edit',
        },
      });
    }

    await this.auditService.log({
      tenantId,
      companyId,
      userId,
      action: 'sales.order.lines-edited',
      entity: 'SalesOrder',
      entityId: id,
      payload: { documentNumber: existing.documentNumber, changedLines: changes.length },
    });
    if (comp) {
      // Only a changed quantity or product reaches the stock documents; a price edit never does
      const lineIds = [...changes.filter((c) => !c.removed && (c.productChanged || !new Prisma.Decimal(c.oldQuantity).equals(c.newQuantity ?? c.oldQuantity))).map((c) => c.lineId), ...createdLineIds];
      await this.domainEvents.emit('order.lines-updated', { tenantId, companyId, userId, orderId: id, kind: 'sales', lineIds });
    }

    return this.findById(tenantId, companyId, id);
  }

  /** A new draft with the customer, terms and lines of the document: new number, today's dates, no link to deliveries or invoices */
  async duplicateOrder(tenantId: string, companyId: string, userId: string, id: string): Promise<SalesOrderDetailDto & { skippedRewards: string[] }> {
    await this.assertModuleActive(tenantId);
    const source = await this.prisma.salesOrder.findFirst({
      where: { id, tenantId, companyId },
      include: { lines: { orderBy: { sequence: 'asc' } }, tags: true },
    });
    if (!source) throw new NotFoundException('Sales document not found');

    const today = new Date();
    const validityMs = source.expirationDate ? source.expirationDate.getTime() - source.quotationDate.getTime() : null;
    // The price list is kept only while it can still price a document of today; the line prices are copied as they are anyway
    let priceListId = source.priceListId;
    if (priceListId) {
      const list = await this.prisma.priceList.findFirst({ where: { id: priceListId, tenantId, companyId } });
      if (!list || list.currencyCode !== source.currencyCode || priceListProblem(list, jakartaDay(today).toISOString().slice(0, 10))) priceListId = null;
    }

    const created = await this.createSalesOrder(tenantId, companyId, userId, {
      customerId: source.customerId,
      salespersonId: source.salespersonId,
      teamId: source.teamId,
      paymentTermId: source.paymentTermId,
      priceListId,
      warehouseId: source.warehouseId,
      currencyCode: source.currencyCode,
      quotationDate: today.toISOString(),
      expirationDate: validityMs !== null && validityMs > 0 ? new Date(today.getTime() + validityMs).toISOString() : null,
      notes: source.notes,
      termsAndConditions: source.termsAndConditions,
      tagIds: source.tags.map((t) => t.tagId),
      isSubscription: source.isSubscription,
      subscriptionPlanId: source.subscriptionPlanId,
      // Reward lines are not copied: carryOver works them out again below, for the copy's own date and lines
      lines: source.lines.filter((l) => l.lineType !== 'REWARD').map(lineInput),
    });
    if (source.carrierId) {
      await this.prisma.salesOrder.update({ where: { id: created.id }, data: { carrierId: source.carrierId, courierService: source.courierService, courierServiceName: source.courierServiceName } });
    }

    await this.auditService.log({
      tenantId,
      companyId,
      userId,
      action: 'sales.order.duplicated',
      entity: 'SalesOrder',
      entityId: created.id,
      payload: { documentNumber: created.documentNumber, sourceId: source.id, sourceDocumentNumber: source.documentNumber },
    });
    const programIds = await this.rewards.appliedProgramIds(this.prisma, source.id);
    if (programIds.length === 0) return { ...(source.carrierId ? await this.findById(tenantId, companyId, created.id) : created), skippedRewards: [] };
    const skippedRewards = await this.rewards.carryOver({ tenantId, companyId, userId }, created.id, programIds);
    return { ...(await this.findById(tenantId, companyId, created.id)), skippedRewards };
  }

  /** Odoo unlinks only draft and cancelled orders, and never one that left deliveries or invoices behind */
  async deleteOrder(tenantId: string, companyId: string, userId: string, id: string): Promise<{ deleted: true }> {
    await this.assertModuleActive(tenantId);
    const order = await this.prisma.salesOrder.findFirst({
      where: { id, tenantId, companyId },
      select: {
        id: true,
        documentNumber: true,
        status: true,
        totalAmount: true,
        _count: { select: { invoices: true, stockOperations: { where: { status: { not: 'CANCELLED' } } } } },
      },
    });
    if (!order) throw new NotFoundException('Sales document not found');
    if (order.status !== 'DRAFT' && order.status !== 'CANCELLED') {
      throw new ConflictException('Only a draft or a cancelled document can be deleted: cancel it first');
    }
    if (order._count.invoices > 0 || order._count.stockOperations > 0) {
      throw new ConflictException(`${order.documentNumber} has deliveries or invoices and cannot be deleted`);
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        // The delivery documents the cancellation left behind never moved goods
        await tx.stockOperationLine.deleteMany({ where: { operation: { salesOrderId: id, status: 'CANCELLED' } } });
        await tx.stockOperation.deleteMany({ where: { salesOrderId: id, status: 'CANCELLED' } });
        const where = { tenantId, companyId, documentType: 'SALES_ORDER', documentId: id };
        await tx.chatterAttachment.deleteMany({ where });
        await tx.chatterMessage.deleteMany({ where });
        await tx.recordActivity.deleteMany({ where });
        const gone = await tx.salesOrder.deleteMany({ where: { id, tenantId, companyId, status: order.status } });
        if (gone.count === 0) throw new ConflictException('This document was changed by another user. Reload and try again');
        await this.auditService.logIn(tx, {
          tenantId,
          companyId,
          userId,
          action: 'sales.order.deleted',
          entity: 'SalesOrder',
          entityId: id,
          payload: { documentNumber: order.documentNumber, status: order.status, totalAmount: order.totalAmount.toString() },
        });
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
        throw new ConflictException(`${order.documentNumber} is used by another document and cannot be deleted`);
      }
      throw err;
    }
    return { deleted: true };
  }

  async markAsSent(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ): Promise<SalesOrderDetailDto> {
    await this.assertModuleActive(tenantId);

    const existing = await this.prisma.salesOrder.findFirst({
      where: { id, tenantId, companyId },
    });
    if (!existing) {
      throw new NotFoundException(`Sales document not found`);
    }

    if (existing.status !== 'DRAFT') {
      throw new BadRequestException(
        `Only DRAFT documents can be marked as sent. Current status: ${existing.status}`,
      );
    }

    // Conditional on the state that was checked: a confirm or cancel in between is never overwritten
    const marked = await this.prisma.salesOrder.updateMany({
      where: { id, tenantId, companyId, status: 'DRAFT', version: existing.version },
      data: {
        status: 'SENT',
        updatedById: userId,
        version: { increment: 1 },
      },
    });
    if (marked.count === 0) {
      throw new ConflictException('This document was changed by another user. Reload and try again');
    }

    await this.auditService.log({
      tenantId,
      companyId,
      userId,
      action: 'sales.order.sent',
      entity: 'SalesOrder',
      entityId: id,
      payload: { documentNumber: existing.documentNumber },
    });

    return this.findById(tenantId, companyId, id);
  }

  async confirmOrder(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    overrideCreditLimit = false,
  ): Promise<SalesOrderDetailDto> {
    await this.assertModuleActive(tenantId);

    const existing = await this.prisma.salesOrder.findFirst({
      where: { id, tenantId, companyId },
      include: {
        lines: {
          include: {
            product: { select: { productType: true, salesInvoicePolicy: true } },
          },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException(`Sales document not found`);
    }

    if (existing.status !== 'DRAFT' && existing.status !== 'SENT') {
      throw new BadRequestException(
        `Only DRAFT or SENT quotations can be confirmed as sales orders. Current status: ${existing.status}`,
      );
    }

    const billableLines = existing.lines.filter(
      (l) => l.lineType === 'PRODUCT' && !l.isOptional,
    );
    if (billableLines.length === 0) {
      throw new BadRequestException('An order cannot be confirmed without at least one billable product line');
    }
    if (existing.priceListId) {
      await this.priceListItemsFor(tenantId, companyId, existing.priceListId, existing.currencyCode, existing.quotationDate, true);
    }

    const isSubOrder = Boolean(existing.isSubscription || existing.subscriptionPlanId);
    let initialInvoiceStatus: 'TO_INVOICE' | 'NOTHING' = 'TO_INVOICE';
    if (!isSubOrder) {
      const invInst = await this.prisma.moduleInstallation.findUnique({
        where: { tenantId_moduleId: { tenantId, moduleId: 'inventory' } },
        select: { status: true },
      });
      const invInstalled = invInst?.status === 'INSTALLED';
      if (
        invInstalled &&
        billableLines.every(
          (l) => l.product?.productType === 'GOODS' && l.product?.salesInvoicePolicy === 'DELIVERED',
        )
      ) {
        initialInvoiceStatus = 'NOTHING';
      }
    }

    let subscriptionStateUpdate: any = undefined;
    let subscriptionStartDateUpdate: any = undefined;
    let nextInvoiceDateUpdate: any = undefined;
    let recurringMonthlyUpdate: any = undefined;

    if (existing.isSubscription || existing.subscriptionPlanId) {
      subscriptionStateUpdate = 'IN_PROGRESS';
      const startDate = existing.subscriptionStartDate || new Date();
      subscriptionStartDateUpdate = startDate;
      // The first period starts at the start date: it is the first one to invoice (Odoo sale_subscription)
      nextInvoiceDateUpdate = startDate;
      if (existing.subscriptionPlanId) {
        const plan = await this.prisma.subscriptionPlan.findFirst({
          where: { id: existing.subscriptionPlanId, tenantId, companyId },
        });
        if (plan) {
          const mrr = calculateMrr(
            Number(existing.subtotal),
            plan.billingPeriodValue,
            plan.billingPeriodUnit,
          );
          recurringMonthlyUpdate = new Prisma.Decimal(mrr);
        }
      }
    }

    // Atomic update with optimistic concurrency control; the credit limit of the customer is checked in the same transaction, so an
    // order over the limit is refused (and stays a quotation) rather than confirmed and then undone
    const creditCheck: SalesOrderConfirmContext = {
      tenantId,
      companyId,
      documentId: id,
      customerId: existing.customerId,
      orderAmount: existing.totalAmount.toString(),
      userId,
      overrideCreditLimit,
    };
    await this.prisma.$transaction(async (tx) => {
      await assertActiveContactLocked(
        tx,
        tenantId,
        companyId,
        existing.customerId,
        'The customer is inactive or has been archived',
      );
      await this.rewards.assertConfirmable(tx, existing);
      if (subscriptionStateUpdate && existing.subscriptionParentId) {
        const start = await this.endRenewedSubscription(tx, tenantId, companyId, existing.subscriptionParentId, existing.subscriptionStartDate);
        if (start) subscriptionStartDateUpdate = nextInvoiceDateUpdate = start;
      }
      const updated = await tx.salesOrder.updateMany({
        where: {
          id,
          tenantId,
          companyId,
          status: existing.status,
          version: existing.version,
        },
        data: {
          status: 'CONFIRMED',
          confirmedAt: new Date(),
          invoiceStatus: initialInvoiceStatus,
          subscriptionState: subscriptionStateUpdate,
          subscriptionStartDate: subscriptionStartDateUpdate,
          nextInvoiceDate: nextInvoiceDateUpdate,
          recurringMonthly: recurringMonthlyUpdate,
          updatedById: userId,
          version: { increment: 1 },
        },
      });

      if (updated.count === 0) {
        throw new ConflictException(
          'This document was changed by another user. Reload and try again',
        );
      }
      await this.hooks.run('sales-order.before-confirm', tx, creditCheck);
    }, { maxWait: 15_000, timeout: 30_000 });

    if (creditCheck.creditOverride) {
      await this.auditService.log({
        tenantId,
        companyId,
        userId,
        action: 'sales.order.credit_limit_overridden',
        entity: 'SalesOrder',
        entityId: id,
        payload: {
          documentNumber: existing.documentNumber,
          customerId: existing.customerId,
          creditLimit: creditCheck.creditOverride.creditLimit,
          exposure: creditCheck.creditOverride.exposure,
        },
      });
    }

    await this.auditService.log({
      tenantId,
      companyId,
      userId,
      action: 'sales.order.confirmed',
      entity: 'SalesOrder',
      entityId: id,
      payload: {
        documentNumber: existing.documentNumber,
        totalAmount: existing.totalAmount.toString(),
      },
    });

    await this.domainEvents.emit('sales.order.confirmed', { tenantId, companyId, userId, orderId: id });

    return this.findById(tenantId, companyId, id);
  }

  private async endRenewedSubscription(
    tx: Prisma.TransactionClient,
    tenantId: string,
    companyId: string,
    parentId: string,
    requestedStart: string | Date | null | undefined,
  ): Promise<Date | null> {
    const parent = await tx.salesOrder.findFirst({ where: { id: parentId, tenantId, companyId, isSubscription: true } });
    if (!parent || (parent.subscriptionState !== 'IN_PROGRESS' && parent.subscriptionState !== 'PAUSED')) return null;
    const billedUntil = parent.nextInvoiceDate;
    let start = requestedStart ? new Date(requestedStart) : (billedUntil ?? new Date());
    if (billedUntil && jakartaDay(start) < jakartaDay(billedUntil)) {
      throw new BadRequestException(
        `A renewal cannot start before ${jakartaDay(billedUntil).toISOString().slice(0, 10)}: the contract ${parent.documentNumber} is billed until then`,
      );
    }
    if (billedUntil && start < billedUntil) start = billedUntil;
    // Guarded by the date that was read: a period invoiced meanwhile is never billed again by the renewal
    const { count } = await tx.salesOrder.updateMany({
      where: { id: parent.id, tenantId, companyId, subscriptionState: parent.subscriptionState, nextInvoiceDate: billedUntil },
      data: { subscriptionState: 'RENEWED', subscriptionEndDate: start, version: { increment: 1 } },
    });
    if (count === 0) throw new ConflictException('The renewed subscription was changed by another user. Reload and try again');
    return start;
  }

  async cancelOrder(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: CancelSalesOrderDto,
  ): Promise<SalesOrderDetailDto> {
    await this.assertModuleActive(tenantId);

    const existing = await this.prisma.salesOrder.findFirst({
      where: { id, tenantId, companyId },
    });
    if (!existing) {
      throw new NotFoundException(`Sales document not found`);
    }

    if (existing.status === 'CANCELLED') {
      throw new BadRequestException('This sales document is already cancelled');
    }
    // Odoo sale.order.action_cancel: a locked order must be unlocked first (cancelling used to unlock it silently)
    if (existing.isLocked) {
      throw new BadRequestException('You cannot cancel a locked order. Please unlock it first.');
    }

    // One transaction, conditional on the status that was checked: a concurrent cancel/confirm/lock cannot slip in between,
    // and the draft invoices of the order are cancelled with it (Odoo _action_cancel)
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.salesOrder.updateMany({
        where: { id, tenantId, companyId, status: existing.status, isLocked: false },
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelReason: dto.reason,
          invoiceStatus: 'NOTHING',
          // Only a confirmed recurring subscription counts as closed churn; cancelled quotations remain draft/non-active
          ...(existing.isSubscription && existing.status === 'CONFIRMED'
            ? { subscriptionState: 'CLOSED' as const, subscriptionEndDate: new Date() }
            : {}),
          updatedById: userId,
          version: { increment: 1 },
        },
      });
      if (changed.count === 0) {
        throw new ConflictException('This document was changed by another user. Reload and try again');
      }
      await this.hooks.run('sales-order.before-cancel', tx, { tenantId, companyId, documentId: id, userId });
    });

    await this.auditService.log({
      tenantId,
      companyId,
      userId,
      action: 'sales.order.cancelled',
      entity: 'SalesOrder',
      entityId: id,
      payload: {
        documentNumber: existing.documentNumber,
        reason: dto.reason,
      },
    });

    await this.domainEvents.emit('sales.order.cancelled', { tenantId, companyId, userId, orderId: id });

    return this.findById(tenantId, companyId, id);
  }

  private async computeOrderLines(
    tenantId: string,
    companyId: string,
    lines: CreateSalesOrderLineDto[],
    priceListId: string | null | undefined,
    currencyCode: string,
    orderDate?: Date | null,
    strictPriceList = true,
    rewards?: (productLines: ComputedOrderLine[]) => Promise<ComputedOrderLine[]>,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    await assertOwned(db, { tenantId, companyId }, { stockRoute: lines.map((l) => l.routeId) });
    const taxCodes = await this.taxes.resolveForLines(
      db as PrismaService,
      tenantId,
      companyId,
      lines.map((l) => l.taxCodeId).filter((v): v is string => Boolean(v)),
      'SALE',
    );

    const distributions = await Promise.all(lines.map((l) => validateDistribution(db as PrismaService, tenantId, companyId, l.analyticDistribution)));

    const priceListItems = priceListId ? await this.priceListItemsFor(tenantId, companyId, priceListId, currencyCode, orderDate, strictPriceList, db) : [];

    // The products and units of every line are read once, not once per line (a 500-line order was ~1000 queries)
    const productIds = [...new Set(lines.filter((l) => (l.lineType || 'PRODUCT') === 'PRODUCT' && l.productId).map((l) => l.productId as string))];
    const productById = new Map(
      (productIds.length > 0
        ? await db.product.findMany({ where: { id: { in: productIds }, tenantId, companyId, isActive: true }, include: { baseUom: true } })
        : []
      ).map((p) => [p.id, p]),
    );
    const uomIds = new Set<string>();
    for (const l of lines) {
      if ((l.lineType || 'PRODUCT') !== 'PRODUCT') continue;
      if (l.uomId) uomIds.add(l.uomId);
      else if (l.productId && productById.get(l.productId)) uomIds.add(productById.get(l.productId)!.baseUomId);
    }
    const uomById = new Map(
      (uomIds.size > 0 ? await db.uom.findMany({ where: { id: { in: [...uomIds] }, tenantId, isActive: true } }) : []).map((u) => [u.id, u]),
    );

    const computedLines: ComputedOrderLine[] = [];

    for (const [lineIndex, line] of lines.entries()) {
      const lineType = line.lineType || 'PRODUCT';
      const isOptional = Boolean(line.isOptional);

      if (lineType === 'SECTION' || lineType === 'NOTE') {
        const title = (line.productNameSnapshot?.trim() || line.description?.trim() || '').slice(0, 255);
        if (!title) {
          throw new BadRequestException(`Line ${lineIndex + 1}: enter the text of the ${lineType === 'SECTION' ? 'section' : 'note'}`);
        }
        computedLines.push({
          sequence: line.sequence,
          lineType,
          isOptional: false,
          productId: null,
          productNameSnapshot: title,
          productSkuSnapshot: null,
          description: line.description || null,
          quantity: new Prisma.Decimal(0),
          uomId: null,
          uomNameSnapshot: null,
          unitPrice: new Prisma.Decimal(0),
          discountPercent: new Prisma.Decimal(0),
          costPrice: new Prisma.Decimal(0),
          margin: new Prisma.Decimal(0),
          marginPercent: new Prisma.Decimal(0),
          subtotal: new Prisma.Decimal(0),
          discountAmount: new Prisma.Decimal(0),
          totalAmount: new Prisma.Decimal(0),
          taxCodeId: null,
          taxNameSnapshot: null,
          taxRate: new Prisma.Decimal(0),
          taxDppNumerator: 1,
          taxDppDenominator: 1,
          taxPriceIncluded: false,
          taxBase: new Prisma.Decimal(0),
          taxAmount: new Prisma.Decimal(0),
          analyticDistribution: null as Record<string, number> | null,
        });
        continue;
      }

      if (!line.productId) {
        throw new BadRequestException(`Line ${lineIndex + 1}: choose a product`);
      }
      let productName = '';
      let productSku: string | null = null;
      let uomName = '';
      let resolvedUomId = line.uomId || null;

      let resolvedPrice: Prisma.Decimal | null =
        line.unitPrice !== undefined && line.unitPrice !== null ? new Prisma.Decimal(line.unitPrice) : null;
      // A price the catalog gives (sale price, price list) is per unit of the product: it is converted to the unit of the line.
      // A price typed on the line is what the user wants and is left alone.
      const priceFromCatalog = resolvedPrice === null;
      let uomRatio = new Prisma.Decimal(1);
      let resolvedDiscount: Prisma.Decimal =
        line.discountPercent !== undefined && line.discountPercent !== null
          ? new Prisma.Decimal(line.discountPercent)
          : new Prisma.Decimal(0);

      const product = productById.get(line.productId);
      if (!product) {
        throw new BadRequestException(
          `Product "${line.productId}" not found or inactive`,
        );
      }

      if (!product.canBeSold) {
        throw new BadRequestException(
          `Product "${product.name}" cannot be sold (canBeSold = false)`,
        );
      }

      resolvedUomId = line.uomId || product.baseUomId;

      // Validate UoM Category compatibility before pricelist tier check (tiers are in product base UoM)
      const selectedUom = uomById.get(resolvedUomId as string);
      if (!selectedUom) {
        throw new BadRequestException('The unit of measure is invalid or inactive');
      }

      if (selectedUom.categoryId !== product.baseUom.categoryId) {
        throw new BadRequestException(
          `Unit "${selectedUom.name}" is not compatible with the unit category of product "${product.name}"`,
        );
      }
      // One line unit is worth this many units of the product (a dozen of a product priced per piece = 12)
      uomRatio = new Prisma.Decimal(selectedUom.conversionFactor).div(product.baseUom.conversionFactor);
      const baseQuantity = new Prisma.Decimal(line.quantity ?? 1).mul(uomRatio);

      const listed = priceFromList(priceListItems, product, baseQuantity, jakartaDay(orderDate ?? new Date()).toISOString().slice(0, 10));
      if (resolvedPrice === null) resolvedPrice = listed.price;
      if ((line.discountPercent === undefined || line.discountPercent === null) && listed.discount) resolvedDiscount = listed.discount;

      if (resolvedPrice === null) {
        resolvedPrice = new Prisma.Decimal(product.salePrice);
      }

      productName = product.name;
      productSku = product.internalReference;
      uomName = selectedUom.name;

      if (priceFromCatalog) resolvedPrice = resolvedPrice.mul(uomRatio).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

      // Calculations with explicit Decimal precision
      const qty = new Prisma.Decimal(line.quantity ?? 1);
      const unitPrice = resolvedPrice;
      const discountPercent = resolvedDiscount;

      if (qty.lte(0)) {
        throw new BadRequestException('Quantity must be greater than 0');
      }
      if (unitPrice.lt(0)) {
        throw new BadRequestException('Unit price cannot be negative');
      }
      if (discountPercent.lt(0) || discountPercent.gt(100)) {
        throw new BadRequestException('Discount must be between 0% and 100%');
      }

      // Amounts and PPN from the shared calculator (2-decimal lines, whole-Rupiah tax)
      const amounts = taxedLine(qty, unitPrice, discountPercent, line.taxCodeId ? taxCodes.get(line.taxCodeId)! : null);

      // Margin calculation (Odoo 19 sale_margin parity)
      let lineCostPrice = new Prisma.Decimal(0);
      if (line.costPrice !== undefined && line.costPrice !== null) {
        lineCostPrice = new Prisma.Decimal(line.costPrice);
      } else if (product.averageCost && Number(product.averageCost) > 0) {
        // The cost of the product is per product unit: per line unit it is multiplied by the same ratio as the price
        lineCostPrice = new Prisma.Decimal(product.averageCost).mul(uomRatio);
      } else if (product.purchasePrice) {
        lineCostPrice = new Prisma.Decimal(product.purchasePrice).mul(uomRatio);
      }

      // Margin = untaxed amount after the discount minus the cost (Odoo sale_margin: price_subtotal - purchase_price * qty)
      const lineNet = lineUntaxed(amounts);
      const lineMargin = lineNet.sub(lineCostPrice.mul(qty));
      const lineMarginPercent = clampMarginPercent(
        lineNet.gt(0) ? lineMargin.div(lineNet).mul(100) : new Prisma.Decimal(0),
      );

      computedLines.push({
        sequence: line.sequence,
        lineType,
        isOptional,
        supplyRoute: product.productType === 'GOODS' ? (line.supplyRoute ?? null) : null,
        routeId: product.productType === 'GOODS' && !line.supplyRoute ? (line.routeId ?? null) : null,
        productId: line.productId || null,
        productNameSnapshot: productName,
        productSkuSnapshot: productSku,
        description: line.description || null,
        quantity: qty,
        uomId: resolvedUomId,
        uomNameSnapshot: uomName,
        unitPrice,
        discountPercent,
        costPrice: lineCostPrice,
        margin: lineMargin,
        marginPercent: lineMarginPercent,
        analyticDistribution: distributions[lineIndex] ?? null,
        ...amounts,
      });
    }

    // The rewards of the order are worked out on the product lines just computed (the server owns them)
    const allLines = rewards ? [...computedLines, ...(await rewards(computedLines))] : computedLines;
    return { computedLines: allLines, ...orderTotalsOf(allLines) };
  }

  async generateOrderPdf(
    tenantId: string,
    companyId: string,
    id: string,
    type: 'quotation' | 'order',
  ): Promise<Buffer> {
    await this.assertModuleActive(tenantId);
    const order = await this.salesRepository.findById(tenantId, companyId, id);
    if (!order) {
      throw new NotFoundException('Sales document not found');
    }

    const company = await this.companyProfile.documentHeader(tenantId, companyId);

    const isQuotation = type === 'quotation' || order.status === 'DRAFT' || order.status === 'SENT';

    return this.pdfService.generateCommercialDocumentPdf({
      documentType: isQuotation ? 'QUOTATION' : 'SALES_ORDER',
      documentTitle: isQuotation
        ? 'PENAWARAN HARGA (QUOTATION)'
        : 'SURAT PESANAN PENJUALAN (SALES ORDER)',
      documentNumber: order.documentNumber,
      date: new Date(order.quotationDate).toLocaleDateString('id-ID', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }),
      validOrArrivalDateLabel: 'Berlaku Hingga',
      validOrArrivalDate: order.expirationDate
        ? new Date(order.expirationDate).toLocaleDateString('id-ID', {
          year: 'numeric',
          month: 'long',
          day: 'numeric',
        })
        : null,
      company: {
        name: company.name,
        code: company.code,
        address: company.address,
        phone: company.phone,
        email: company.email,
        npwp: company.npwp,
        logo: company.logo,
      },
      partner: {
        label: 'Pelanggan',
        name: order.customerName,
        address: order.customerAddressSnapshot,
        phone: order.customerPhoneSnapshot,
        email: order.customerEmailSnapshot,
      },
      creatorName: order.salespersonName || order.creatorName,
      paymentTermName: order.paymentTermName,
      currencyCode: order.currencyCode,
      lines: order.lines.map((l) => ({
        lineType: l.lineType,
        sequence: l.sequence,
        productName: l.lineType === 'REWARD' ? l.productNameSnapshot.replace(REWARD_NAME_PREFIX, 'Diskon - ') : l.productNameSnapshot,
        sku: l.lineType === 'SECTION' || l.lineType === 'NOTE' ? '' : (l.productSkuSnapshot || ''),
        description: l.description,
        quantity: Number(l.quantity),
        uom: l.uomNameSnapshot || '',
        unitPrice: Number(l.unitPrice),
        discountPercent: Number(l.discountPercent),
        totalAmount: Number(l.totalAmount),
      })),
      // The totals leave optional lines out: so does the tax summary
      taxRows: taxRowsFor(order.lines.filter((l) => !l.isOptional), order.untaxedTotal),
      subtotal: Number(order.subtotal),
      discountTotal: Number(order.discountTotal),
      totalAmount: Number(order.totalAmount),
      notes: order.notes,
      termsAndConditions: order.termsAndConditions,
    });
  }

  async lockOrder(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ): Promise<SalesOrderDetailDto> {
    await this.assertModuleActive(tenantId);
    const existing = await this.prisma.salesOrder.findFirst({
      where: { id, tenantId, companyId },
    });
    if (!existing) {
      throw new NotFoundException(`Sales document not found`);
    }
    if (existing.status !== 'CONFIRMED') {
      throw new BadRequestException('Only confirmed orders can be locked');
    }
    if (existing.isLocked) {
      return this.findById(tenantId, companyId, id);
    }
    const locked = await this.prisma.salesOrder.updateMany({
      where: { id, tenantId, companyId, status: 'CONFIRMED', isLocked: false },
      data: {
        isLocked: true,
        lockedAt: new Date(),
        lockedById: userId,
        updatedById: userId,
        version: { increment: 1 },
      },
    });
    if (locked.count === 0) {
      throw new ConflictException('This document was changed by another user. Reload and try again');
    }
    await this.auditService.log({
      tenantId,
      companyId,
      userId,
      action: 'sales.order.locked',
      entity: 'SalesOrder',
      entityId: id,
      payload: { documentNumber: existing.documentNumber },
    });
    return this.findById(tenantId, companyId, id);
  }

  async unlockOrder(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ): Promise<SalesOrderDetailDto> {
    await this.assertModuleActive(tenantId);
    const existing = await this.prisma.salesOrder.findFirst({
      where: { id, tenantId, companyId },
    });
    if (!existing) {
      throw new NotFoundException(`Sales document not found`);
    }
    if (!existing.isLocked) {
      return this.findById(tenantId, companyId, id);
    }
    const unlocked = await this.prisma.salesOrder.updateMany({
      where: { id, tenantId, companyId, isLocked: true },
      data: {
        isLocked: false,
        lockedAt: null,
        lockedById: null,
        updatedById: userId,
        version: { increment: 1 },
      },
    });
    if (unlocked.count === 0) {
      throw new ConflictException('This document was changed by another user. Reload and try again');
    }
    await this.auditService.log({
      tenantId,
      companyId,
      userId,
      action: 'sales.order.unlocked',
      entity: 'SalesOrder',
      entityId: id,
      payload: { documentNumber: existing.documentNumber },
    });
    return this.findById(tenantId, companyId, id);
  }

  async setToQuotation(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    canCancel = true,
  ): Promise<SalesOrderDetailDto> {
    await this.assertModuleActive(tenantId);
    const existing = await this.prisma.salesOrder.findFirst({
      where: { id, tenantId, companyId },
      include: {
        invoices: {
          where: { status: { not: 'CANCELLED' } },
        },
        stockOperations: {
          where: { status: 'DONE' },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException(`Sales document not found`);
    }
    if (existing.status !== 'CONFIRMED' && existing.status !== 'CANCELLED') {
      throw new BadRequestException('Only confirmed or cancelled orders can be set back to quotation');
    }
    // The lock protects a confirmed order from being changed or cancelled by anyone but a sales manager (who unlocks it first)
    if (existing.isLocked) {
      throw new BadRequestException('You cannot set a locked order back to quotation. Please unlock it first.');
    }
    // Taking a confirmed order back to quotation cancels its delivery documents: that is a cancellation and needs sales.cancel
    if (existing.status === 'CONFIRMED' && !canCancel) {
      throw new ForbiddenException('Setting a confirmed order back to quotation needs the permission to cancel orders (sales.cancel)');
    }
    // Claim the order first: the update locks its row, which invoicing also locks, so no invoice can appear after the count.
    // A refusal below rolls everything back.
    await this.prisma.$transaction(async (tx) => {
      const reset = await tx.salesOrder.updateMany({
        where: { id, tenantId, companyId, status: existing.status, version: existing.version, isLocked: false },
        data: {
          status: 'DRAFT',
          confirmedAt: null,
          cancelledAt: null,
          cancelReason: null,
          invoiceStatus: 'NOTHING',
          isLocked: false,
          lockedAt: null,
          lockedById: null,
          // A quotation is not a running or closed subscription: clear all subscription billing/close state
          ...(existing.isSubscription
            ? {
              subscriptionState: 'DRAFT' as const,
              nextInvoiceDate: null,
              subscriptionStartDate: null,
              subscriptionEndDate: null,
              closeReasonId: null,
              closeReasonDetail: null,
            }
            : {}),
          updatedById: userId,
          version: { increment: 1 },
        },
      });
      if (reset.count === 0) throw new ConflictException('This document was changed by another user. Reload and try again');

      await tx.stockOperation.updateMany({
        where: {
          salesOrderId: id,
          status: { in: ['DRAFT', 'READY'] },
        },
        data: {
          status: 'CANCELLED',
        },
      });

      const [activeInvoices, doneDeliveries] = await Promise.all([
        tx.invoice.count({ where: { salesOrderId: id, tenantId, companyId, status: { not: 'CANCELLED' } } }),
        tx.stockOperation.count({ where: { salesOrderId: id, tenantId, companyId, status: 'DONE' } }),
      ]);
      const bought = await tx.purchaseOrder.findFirst({ where: { salesOrderId: id, tenantId, companyId, status: { not: 'CANCELLED' }, dropshipContactId: { not: null } }, select: { documentNumber: true } });
      if (bought) {
        throw new BadRequestException(`Cannot set order ${existing.documentNumber} to quotation because purchase order ${bought.documentNumber} buys its goods for dropshipping. Cancel it first.`);
      }
      if (activeInvoices > 0) {
        throw new BadRequestException(
          `Cannot set order ${existing.documentNumber} to quotation because ${activeInvoices} active invoice(s) exist. Please cancel the invoices first.`,
        );
      }
      if (doneDeliveries > 0) {
        throw new BadRequestException(
          `Cannot set order ${existing.documentNumber} to quotation because completed delivery operations exist.`,
        );
      }
    });

    await this.auditService.log({
      tenantId,
      companyId,
      userId,
      action: 'sales.order.reset_to_quotation',
      entity: 'SalesOrder',
      entityId: id,
      payload: { documentNumber: existing.documentNumber },
    });

    return this.findById(tenantId, companyId, id);
  }

  async sendOrderEmail(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: SendOrderEmailDto,
  ) {
    await this.assertModuleActive(tenantId);
    const order = await this.findById(tenantId, companyId, id);
    if (!order) {
      throw new NotFoundException('Sales document not found');
    }
    if (order.status === 'CANCELLED') {
      throw new BadRequestException('A cancelled document cannot be sent to the customer');
    }

    let attachment: { buffer: Buffer; filename: string } | null = null;
    if (dto.attachPdf !== false) {
      const docType = order.status === 'CONFIRMED' ? 'order' : 'quotation';
      const pdfBuffer = await this.generateOrderPdf(tenantId, companyId, id, docType);
      attachment = {
        buffer: pdfBuffer,
        filename: `${order.documentNumber.replace(/\//g, '-')}.pdf`,
      };
    }

    const result = await this.mailService.sendDocumentEmail(
      { tenantId, companyId, userId },
      {
        recipientEmail: dto.recipientEmail,
        recipientName: dto.recipientName || order.customerName,
        subject: dto.subject,
        bodyText: dto.bodyText,
        documentType: 'SALES_ORDER',
        documentId: id,
        documentNumber: order.documentNumber,
        attachment,
      },
    );

    // The history of the document shows who sent what to whom (the mail log alone is not part of the history)
    await this.prisma.chatterMessage.create({
      data: {
        tenantId,
        companyId,
        documentType: 'SALES_ORDER',
        documentId: id,
        messageType: 'MESSAGE',
        body: `${order.status === 'CONFIRMED' ? 'Sales order' : 'Quotation'} sent by email to ${dto.recipientName || order.customerName} <${dto.recipientEmail}>\nSubject: ${dto.subject}\nRecipients: ${dto.recipientEmail}${attachment ? `\nAttachment: ${attachment.filename}` : ''}`,
        authorId: userId,
      },
    });

    // Advance DRAFT quotation to SENT
    // Conditional on DRAFT: the PDF and the mail took time, and an order confirmed meanwhile must not go back to SENT
    if (order.status === 'DRAFT') {
      await this.prisma.salesOrder.updateMany({
        where: { id, tenantId, companyId, status: 'DRAFT' },
        data: {
          status: 'SENT',
          updatedById: userId,
          version: { increment: 1 },
        },
      });
    }

    return {
      success: true,
      mailLogId: result.id,
      message: `Email successfully dispatched to ${dto.recipientEmail}`,
      sentAt: result.sentAt,
    };
  }

  async getWhatsAppShare(
    tenantId: string,
    companyId: string,
    id: string,
  ) {
    await this.assertModuleActive(tenantId);
    const order = await this.findById(tenantId, companyId, id);
    if (!order) {
      throw new NotFoundException('Sales document not found');
    }

    const phone = order.customerPhoneSnapshot || order.customer?.phone || '';
    let cleanPhone = phone.replace(/[^0-9]/g, '');
    if (cleanPhone.startsWith('0')) {
      cleanPhone = '62' + cleanPhone.slice(1);
    }

    const header = await this.companyProfile.documentHeader(tenantId, companyId);
    const companyName = header?.name || 'Perusahaan Kami';

    const formattedTotal = new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0,
    }).format(parseFloat(order.totalAmount) || 0);

    const docType = order.status === 'CONFIRMED' ? 'Pesanan Penjualan (Sales Order)' : 'Surat Penawaran Harga (Quotation)';

    const messageText = `Yth. Bapak/Ibu ${order.customerName},\n\nTerima kasih atas kepercayaannya. Berikut kami sampaikan rincian ${docType}:\n• No. Dokumen: ${order.documentNumber}\n• Tanggal: ${new Date(order.quotationDate).toLocaleDateString('id-ID')}\n• Total Nilai: ${formattedTotal}\n\nSilakan konfirmasi pesanan atau hubungi kami apabila memerlukan penyesuaian.\n\nSalam hormat,\n${companyName}`;

    const whatsappUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(messageText)}`;

    return {
      customerPhone: phone || null,
      customerName: order.customerName,
      documentNumber: order.documentNumber,
      totalAmount: order.totalAmount,
      messageText,
      whatsappUrl,
    };
  }

  async findSalesCustomers(
    tenantId: string,
    companyId: string,
    query: {
      search?: string;
      hasOrdersOnly?: boolean;
      page?: number;
      limit?: number;
    },
  ) {
    await this.assertModuleActive(tenantId);
    return this.salesRepository.findSalesCustomers(tenantId, companyId, query);
  }

  async getReportingBreakdown(
    tenantId: string,
    companyId: string,
    query: {
      groupBy?: 'sales' | 'salesperson' | 'product' | 'customer';
      startDate?: string;
      endDate?: string;
    },
  ) {
    await this.assertModuleActive(tenantId);
    if (query.startDate && query.endDate && startOfLocalDay(query.startDate) > endOfLocalDay(query.endDate)) {
      throw new BadRequestException('The start date cannot be after the end date');
    }
    return this.salesRepository.getReportingBreakdown(tenantId, companyId, query);
  }

  async getProductSalesStats(
    tenantId: string,
    companyId: string,
    targetId: string,
    scope: 'product' | 'template' = 'product',
  ): Promise<{ soldQuantity: number; orderCount: number }> {
    await this.assertModuleActive(tenantId);
    const rows = await this.prisma.$queryRaw<Array<{ soldQuantity: Prisma.Decimal | null; orderCount: bigint }>>(
      scope === 'template'
        ? Prisma.sql`
            SELECT COALESCE(SUM(l."quantity"), 0) AS "soldQuantity",
                   COUNT(DISTINCT l."salesOrderId") AS "orderCount"
            FROM mod_sales_order_lines l
            INNER JOIN mod_sales_orders o ON o.id = l."salesOrderId"
            INNER JOIN mod_products p ON p.id = l."productId"
            WHERE o."tenantId" = ${tenantId}
              AND o."companyId" = ${companyId}
              AND o."status" = 'CONFIRMED'
              AND l."lineType" = 'PRODUCT'
              AND l."isOptional" = false
              AND p."templateId" = ${targetId}
          `
        : Prisma.sql`
            SELECT COALESCE(SUM(l."quantity"), 0) AS "soldQuantity",
                   COUNT(DISTINCT l."salesOrderId") AS "orderCount"
            FROM mod_sales_order_lines l
            INNER JOIN mod_sales_orders o ON o.id = l."salesOrderId"
            WHERE o."tenantId" = ${tenantId}
              AND o."companyId" = ${companyId}
              AND o."status" = 'CONFIRMED'
              AND l."lineType" = 'PRODUCT'
              AND l."isOptional" = false
              AND l."productId" = ${targetId}
          `,
    );
    const row = rows[0];
    return {
      soldQuantity: Number(row?.soldQuantity ?? 0),
      orderCount: Number(row?.orderCount ?? 0),
    };
  }
}
