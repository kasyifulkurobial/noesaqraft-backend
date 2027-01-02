import { AuditService, changesOf } from '../../core/audit/audit.service';
import { validateDistribution, distributionJson, readDistribution } from '../../core/analytics/analytic-distribution';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { OrderLineChange, PostingHooksService } from '../../core/events/posting-hooks.service';
import { PurchaseRepository } from './purchase.repository.js';
import { PdfService } from '../../common/pdf/pdf.service.js';
import { MailService } from '../../common/mail/mail.service.js';
import { CompanyProfileService } from '../../core/companies/company-profile.service.js';
import { TaxesService } from '../../core/taxes/taxes.service';
import { documentTotals, taxFieldsOf, taxRuleOfLine, taxedLine, taxedLineAmounts, withholdingRuleOfLine } from '../../core/taxes/tax-amounts';
import { taxRowsFor } from '../../common/pdf/pdf.service.js';
import { DomainEventsService } from '../../core/events/domain-events.service.js';
import { assertOwned } from '../../core/commercial/ownership';
import { addressLine, pickAddress } from '../../common/contact-address';
import { assertActiveContactLocked } from '../../common/sql/contact-lock';
import { Prisma, PurchaseOrderInvoiceStatus, PurchaseOrderReceiptStatus, PurchaseOrderStatus } from '@prisma/client';
import type {
  CreatePurchaseOrderPayload,
  UpdatePurchaseOrderPayload,
  CreateVendorProductPricePayload,
  UpdateVendorProductPricePayload,
  PurchaseOrderDetailDto,
  PurchaseOrderListItemDto,
  VendorProductPriceDto,
  PurchaseOverviewKpiDto,
  PriceComparisonGroupDto,
  PurchaseSettingsDto,
  PurchaseAnalysisDto,
  PurchaseAnalysisGroupBy,
  PurchasePivotDimension,
  PurchasePivotReportDto,
  PurchaseReportDateField,
  PurchaseReportLinesResponseDto,
  PurchaseReportScope,
  PurchaseBulkAction,
  PurchaseBulkActionResultDto,
} from '@nusa-erp/core-manifest';
import { randomUUID } from 'node:crypto';
import { assertValidityRange, currencyOf, documentDateOf } from './purchase-input';
import type { SendPurchaseOrderEmailDto } from './dto/purchase.dto.js';

/** Money columns are Decimal(15,2): the largest amount they hold, plus one cent */
const MONEY_LIMIT = new Prisma.Decimal('10000000000000');

function assertFitsMoney(values: Array<Prisma.Decimal.Value | null | undefined>, what: string): void {
  if (values.some((v) => new Prisma.Decimal(v ?? 0).abs().gte(MONEY_LIMIT))) {
    throw new BadRequestException(`The ${what} is too large. Reduce the quantity or the unit price`);
  }
}

/** Document totals from the shared calculator, refused (400) when they no longer fit the amount columns instead of failing in the database */
function totalsOf(lines: Parameters<typeof documentTotals>[0]) {
  const totals = documentTotals(lines);
  assertFitsMoney([totals.subtotal, totals.discountTotal, totals.taxTotal, totals.withholdingTaxTotal, totals.totalAmount], 'order total');
  return totals;
}

const idDate = (d: Date | string) => new Date(d).toLocaleDateString('id-ID', { year: 'numeric', month: 'long', day: 'numeric' });

/** The standard mail to a vendor (Indonesian, like the printed documents): an RFQ asks for a quotation, a confirmed order for its confirmation */
function orderEmailBody(order: PurchaseOrderDetailDto, isRfq: boolean, companyName: string): string {
  const total = new Intl.NumberFormat('id-ID', { style: 'currency', currency: order.currencyCode || 'IDR', maximumFractionDigits: 0 }).format(Number(order.totalAmount) || 0);
  const details = [
    `- No. Dokumen: ${order.documentNumber}`,
    `- Tanggal: ${idDate(order.orderDate)}`,
    ...(order.expectedArrivalDate ? [`- Perkiraan Tanggal Tiba: ${idDate(order.expectedArrivalDate)}`] : []),
    `- Total Nilai: ${total}`,
  ].join('\n');
  const intro = isRfq
    ? 'Dengan hormat, kami mengajukan permintaan penawaran harga (RFQ) dengan rincian berikut. Dokumen lengkap terlampir.'
    : 'Dengan hormat, kami menyampaikan pesanan pembelian (Purchase Order) dengan rincian berikut. Dokumen lengkap terlampir.';
  const request = isRfq
    ? 'Mohon kirimkan penawaran harga terbaik Anda beserta waktu pengiriman.'
    : 'Mohon konfirmasi penerimaan pesanan ini beserta jadwal pengiriman.';
  return `Yth. Bapak/Ibu ${order.vendorNameSnapshot},\n\n${intro}\n${details}\n\n${request}\n\nSalam hormat,\n${companyName}`;
}

/** An RFQ for the goods of a sales order, which the vendor may ship to the customer. Set by Inventory; the API only takes the address. */
export interface DropshipLink {
  salesOrderId: string;
  /** Null: received in our own warehouse */
  dropshipContactId: string | null;
  /** Per order line, in the order of the payload */
  salesOrderLineIds: string[];
}

@Injectable()
export class PurchaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly purchaseRepository: PurchaseRepository,
    private readonly pdfService: PdfService,
    private readonly domainEvents: DomainEventsService,
    private readonly companyProfile: CompanyProfileService,
    private readonly taxes: TaxesService,
    private readonly hooks: PostingHooksService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) { }

  /** Audit trail of the purchase documents and of the settings that gate them (who confirmed, who approved, who changed the threshold). */
  private trace(tenantId: string, companyId: string, userId: string | null, action: string, entity: string, entityId: string | null, payload: Record<string, unknown>): Promise<void> {
    return this.audit.log({ tenantId, companyId, userId, action, entity, entityId, payload });
  }

  async createOrder(
    tenantId: string,
    companyId: string,
    userId: string,
    payload: CreatePurchaseOrderPayload,
    dropship?: DropshipLink,
  ): Promise<PurchaseOrderDetailDto> {
    if (!payload.lines || payload.lines.length === 0) {
      throw new BadRequestException('A purchase order needs at least one line');
    }

    const vendor = await this.prisma.contact.findFirst({
      where: {
        id: payload.vendorId,
        tenantId,
        companyId,
        isActive: true,
      },
      include: {
        addresses: {
          where: { isPrimary: true },
          take: 1,
        },
      },
    });

    if (!vendor) {
      throw new NotFoundException('Vendor not found or inactive');
    }

    const primaryAddress = vendor.addresses[0];
    const vendorAddressSnapshot = primaryAddress
      ? [primaryAddress.street, primaryAddress.city, primaryAddress.postalCode]
        .filter(Boolean)
        .join(', ')
      : null;

    const validatedLines = await this.validateAndCalculateLines(
      tenantId,
      companyId,
      payload.lines,
    );

    const { subtotal, discountTotal, taxTotal, withholdingTaxTotal, totalAmount } = totalsOf(validatedLines);

    await this.validateOrderRefs(tenantId, companyId, payload);

    const createdId = await this.prisma.$transaction(async (tx) => {
      await assertActiveContactLocked(tx, tenantId, companyId, vendor.id, 'Vendor not found or inactive');
      const year = new Date().getFullYear();
      const documentNumber = await this.purchaseRepository.generateDocumentNumber(
        tenantId,
        companyId,
        year,
        tx,
      );

      const created = await this.purchaseRepository.create(
        tenantId,
        companyId,
        {
          documentNumber,
          vendorId: vendor.id,
          vendorReference: payload.vendorReference?.trim() || null,
          priority: payload.priority === 1 ? 1 : 0,
          status: 'DRAFT',
          orderDate: payload.orderDate ? documentDateOf(payload.orderDate, 'order date') : new Date(),
          expectedArrivalDate: payload.expectedArrivalDate
            ? documentDateOf(payload.expectedArrivalDate, 'expected arrival date')
            : null,
          receiptReminderEmail: payload.receiptReminderEmail ?? vendor.receiptReminderEmail ?? false,
          reminderDateBeforeReceipt: payload.reminderDateBeforeReceipt ?? vendor.reminderDateBeforeReceipt ?? 1,
          warehouseId: payload.warehouseId || null,
          paymentTermId: payload.paymentTermId ?? vendor.vendorPaymentTermId ?? null,
          fiscalPositionId: payload.fiscalPositionId ?? vendor.fiscalPositionId ?? null,
          buyerId: payload.buyerId ?? vendor.buyerId ?? userId,
          origin: payload.origin?.trim() || null,
          incotermCode: payload.incotermCode?.trim().toUpperCase() || null,
          incotermLocation: payload.incotermLocation?.trim() || null,
          agreementId: payload.agreementId ?? null,
          currencyCode: currencyOf(payload.currencyCode),
          vendorNameSnapshot: vendor.name,
          vendorAddressSnapshot,
          vendorPhoneSnapshot: vendor.phone || vendor.mobile || null,
          vendorEmailSnapshot: vendor.email || null,
          subtotal,
          discountTotal,
          taxTotal,
          withholdingTaxTotal,
          totalAmount,
          notes: payload.notes?.trim() || null,
          termsAndConditions: payload.termsAndConditions?.trim() || null,
          alternativeGroupId: payload.alternativeGroupId || null,
          salesOrderId: dropship?.salesOrderId ?? null,
          dropshipContactId: dropship?.dropshipContactId ?? payload.dropshipContactId ?? null,
          createdById: userId,
        },
        validatedLines.map((l, idx) => ({
          tenantId,
          companyId,
          sequence: idx + 1,
          salesOrderLineId: dropship?.salesOrderLineIds[idx] ?? null,
          productId: l.productId || null,
          productNameSnapshot: l.productNameSnapshot,
          productSkuSnapshot: l.productSkuSnapshot,
          description: l.description,
          quantity: l.quantity,
          uomId: l.uomId,
          uomNameSnapshot: l.uomNameSnapshot,
          unitPrice: l.unitPrice,
          discountPercent: l.discountPercent,
          subtotal: l.subtotal,
          discountAmount: l.discountAmount,
          totalAmount: l.totalAmount,
          leadTimeDays: l.leadTimeDays,
          analyticDistribution: distributionJson(l.analyticDistribution ?? null),
          ...taxFieldsOf(l),
        })),
        tx,
      );

      return created.id;
    });

    const result = await this.purchaseRepository.findById(tenantId, companyId, createdId);
    if (!result) throw new NotFoundException('The order could not be loaded after it was created');
    await this.trace(tenantId, companyId, userId, 'purchase.order.created', 'PurchaseOrder', createdId, { documentNumber: result.documentNumber, totalAmount: result.totalAmount });
    return result;
  }

  async updateOrder(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    payload: UpdatePurchaseOrderPayload,
    canApprove = true,
  ): Promise<PurchaseOrderDetailDto> {
    const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!existing) {
      throw new NotFoundException('Purchase order not found');
    }

    // The editor sends the version it loaded: someone who saved in the meantime is not overwritten
    if (payload.version !== undefined && payload.version !== existing.version) {
      throw new ConflictException('This document was changed by another user. Reload and try again');
    }

    if (existing.isLocked) {
      throw new BadRequestException('Locked purchase orders cannot be modified. Unlock it first.');
    }

    // A confirmed order can still be edited (quantities, new lines, notes), within what was received and billed already
    if (existing.status === 'CONFIRMED') {
      const editedConfirmed = await this.updateConfirmedOrder(tenantId, companyId, userId, id, existing, payload, canApprove);
      await this.trace(tenantId, companyId, userId, 'purchase.order.updated', 'PurchaseOrder', id, { documentNumber: editedConfirmed.documentNumber, status: 'CONFIRMED', totalFrom: existing.totalAmount, totalTo: editedConfirmed.totalAmount });
      return editedConfirmed;
    }
    if (existing.status !== 'DRAFT' && existing.status !== 'RFQ_SENT') {
      throw new BadRequestException(
        `An order with status "${existing.status}" can no longer be edited`,
      );
    }

    if (existing.salesOrderId && !existing.dropshipContactId && payload.warehouseId !== undefined && (payload.warehouseId ?? null) !== (existing.warehouseId ?? null)) {
      throw new BadRequestException('These goods are bought for a sales order that ships from this warehouse: the warehouse cannot be changed');
    }
    if (existing.salesOrderId && payload.dropshipContactId !== undefined && (payload.dropshipContactId ?? null) !== (existing.dropshipContactId ?? null)) {
      throw new BadRequestException(`These goods are bought for sales order ${existing.salesOrderNumber}: they can only be shipped to its customer`);
    }
    await this.validateOrderRefs(tenantId, companyId, payload);

    let vendorSnapshots: {
      vendorId?: string;
      vendorNameSnapshot?: string;
      vendorAddressSnapshot?: string | null;
      vendorPhoneSnapshot?: string | null;
      vendorEmailSnapshot?: string | null;
    } = {};

    if (payload.vendorId && payload.vendorId !== existing.vendorId) {
      const vendor = await this.prisma.contact.findFirst({
        where: { id: payload.vendorId, tenantId, companyId, isActive: true },
        include: { addresses: { where: { isPrimary: true }, take: 1 } },
      });
      if (!vendor) throw new NotFoundException('The new vendor was not found');

      const primaryAddress = vendor.addresses[0];
      vendorSnapshots = {
        vendorId: vendor.id,
        vendorNameSnapshot: vendor.name,
        vendorAddressSnapshot: primaryAddress
          ? [primaryAddress.street, primaryAddress.city, primaryAddress.postalCode]
            .filter(Boolean)
            .join(', ')
          : null,
        vendorPhoneSnapshot: vendor.phone || vendor.mobile || null,
        vendorEmailSnapshot: vendor.email || null,
      };
    }

    let lineCreates: Prisma.PurchaseOrderLineUncheckedCreateWithoutPurchaseOrderInput[] | undefined;
    let subtotal = new Prisma.Decimal(Number(existing.subtotal));
    let discountTotal = new Prisma.Decimal(Number(existing.discountTotal));
    let totalAmount = new Prisma.Decimal(Number(existing.totalAmount));
    let taxTotal = new Prisma.Decimal(Number(existing.taxTotal));
    let withholdingTaxTotal = new Prisma.Decimal(Number(existing.withholdingTaxTotal ?? 0));

    if (payload.lines !== undefined) {
      if (payload.lines.length === 0) {
        throw new BadRequestException('A purchase order needs at least one line');
      }
      const validatedLines = await this.validateAndCalculateLines(
        tenantId,
        companyId,
        payload.lines,
      );

      ({ subtotal, discountTotal, taxTotal, withholdingTaxTotal, totalAmount } = totalsOf(validatedLines));

      // The lines of a draft are replaced: each keeps the sales order line it is dropshipped for
      const linked = await this.prisma.purchaseOrderLine.findMany({ where: { purchaseOrderId: id, salesOrderLineId: { not: null } }, select: { id: true, productId: true, salesOrderLineId: true } });
      const salesLineOf = (l: { id?: string; productId?: string | null }): string | null => {
        const at = linked.findIndex((x) => x.productId === l.productId && (!l.id || x.id === l.id));
        return at < 0 ? null : linked.splice(at, 1)[0]!.salesOrderLineId;
      };
      const payloadLines = payload.lines;

      lineCreates = validatedLines.map((l, idx) => ({
        tenantId,
        companyId,
        sequence: idx + 1,
        salesOrderLineId: salesLineOf(payloadLines[idx]!),
        productId: l.productId || null,
        productNameSnapshot: l.productNameSnapshot,
        productSkuSnapshot: l.productSkuSnapshot,
        description: l.description,
        quantity: l.quantity,
        uomId: l.uomId,
        uomNameSnapshot: l.uomNameSnapshot,
        unitPrice: l.unitPrice,
        discountPercent: l.discountPercent,
        subtotal: l.subtotal,
        discountAmount: l.discountAmount,
        totalAmount: l.totalAmount,
        leadTimeDays: l.leadTimeDays,
        analyticDistribution: distributionJson(l.analyticDistribution ?? null),
        ...taxFieldsOf(l),
      }));
    }

    // Replacing the lines and updating the header is one transaction: a failure in between must not leave an order without lines
    await this.prisma.$transaction(async (tx) => {
      // The status and version were checked on a copy read before this transaction: claim the row on exactly that state, so a
      // confirmation or another edit in between cannot be overwritten (the lines below would be replaced on a confirmed order)
      const claimed = await tx.purchaseOrder.updateMany({
        where: { id, tenantId, companyId, status: existing.status as PurchaseOrderStatus, version: existing.version },
        data: { updatedById: userId },
      });
      if (claimed.count === 0) throw new ConflictException('This document was changed by another user. Reload and try again');
      if (vendorSnapshots.vendorId) {
        await assertActiveContactLocked(tx, tenantId, companyId, vendorSnapshots.vendorId, 'The new vendor was not found or is inactive');
      }
      return this.purchaseRepository.update(
        tenantId,
        companyId,
        id,
        {
          ...vendorSnapshots,
          vendorReference:
            payload.vendorReference !== undefined
              ? payload.vendorReference?.trim() || null
              : undefined,
          priority: payload.priority !== undefined ? (payload.priority === 1 ? 1 : 0) : undefined,
          orderDate: payload.orderDate ? documentDateOf(payload.orderDate, 'order date') : undefined,
          expectedArrivalDate:
            payload.expectedArrivalDate !== undefined
              ? payload.expectedArrivalDate
                ? documentDateOf(payload.expectedArrivalDate, 'expected arrival date')
                : null
              : undefined,
          receiptReminderEmail: payload.receiptReminderEmail !== undefined ? payload.receiptReminderEmail : undefined,
          reminderDateBeforeReceipt:
            payload.reminderDateBeforeReceipt !== undefined ? payload.reminderDateBeforeReceipt : undefined,
          warehouseId: payload.warehouseId !== undefined ? payload.warehouseId || null : undefined,
          dropshipContactId: payload.dropshipContactId !== undefined ? payload.dropshipContactId || null : undefined,
          paymentTermId: payload.paymentTermId !== undefined ? payload.paymentTermId || null : undefined,
          fiscalPositionId: payload.fiscalPositionId !== undefined ? payload.fiscalPositionId || null : undefined,
          buyerId: payload.buyerId !== undefined ? payload.buyerId || null : undefined,
          origin: payload.origin !== undefined ? payload.origin?.trim() || null : undefined,
          incotermCode:
            payload.incotermCode !== undefined ? payload.incotermCode?.trim().toUpperCase() || null : undefined,
          incotermLocation:
            payload.incotermLocation !== undefined ? payload.incotermLocation?.trim() || null : undefined,
          agreementId: payload.agreementId !== undefined ? payload.agreementId || null : undefined,
          currencyCode: payload.currencyCode !== undefined ? currencyOf(payload.currencyCode) : undefined,
          notes: payload.notes !== undefined ? payload.notes?.trim() || null : undefined,
          termsAndConditions:
            payload.termsAndConditions !== undefined
              ? payload.termsAndConditions?.trim() || null
              : undefined,
          subtotal,
          discountTotal,
          taxTotal,
          withholdingTaxTotal,
          totalAmount,
          updatedById: userId,
        },
        lineCreates,
        tx,
      );
    });

    const updated = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!updated) throw new NotFoundException('The order could not be loaded after it was updated');
    await this.trace(tenantId, companyId, userId, 'purchase.order.updated', 'PurchaseOrder', id, { documentNumber: updated.documentNumber, totalFrom: existing.totalAmount, totalTo: updated.totalAmount });
    return updated;
  }

  /**
   * Editing a CONFIRMED purchase order (Odoo lets a purchase order be changed after confirmation). The lines are edited in place by
   * id so the receipts and bills that point at them keep their link: a line with an id is updated, one without is new, one that is
   * left out is removed. Invoicing refuses what would go below what is received or billed (hook order.before-lines-update);
   * Inventory then adjusts the open receipt to what is still outstanding and Invoicing refreshes the billing and receipt status
   * (event order.lines-updated). The vendor, warehouse and date are fixed once the order is confirmed.
   */
  private async updateConfirmedOrder(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    existing: PurchaseOrderDetailDto,
    payload: UpdatePurchaseOrderPayload,
    canApprove = true,
  ): Promise<PurchaseOrderDetailDto> {
    const fixed: Array<[string, unknown, unknown]> = [
      ['vendor', payload.vendorId, existing.vendorId],
      ['warehouse', payload.warehouseId, existing.warehouseId ?? null],
      ['dropship customer', payload.dropshipContactId, existing.dropshipContactId ?? null],
      ['payment term', payload.paymentTermId, existing.paymentTermId ?? null],
      ['currency', payload.currencyCode ? currencyOf(payload.currencyCode) : undefined, existing.currencyCode],
    ];
    for (const [label, given, current] of fixed) {
      if (given !== undefined && given !== null && given !== current) {
        throw new BadRequestException(`The ${label} cannot be changed once the order is confirmed`);
      }
    }

    const current = await this.prisma.purchaseOrderLine.findMany({ where: { purchaseOrderId: id }, orderBy: { sequence: 'asc' } });
    const byId = new Map(current.map((l) => [l.id, l]));
    const changes: OrderLineChange[] = [];
    let validated: Awaited<ReturnType<PurchaseService['validateAndCalculateLines']>> | null = null;
    if (payload.lines) {
      if (payload.lines.length === 0) throw new BadRequestException('A purchase order needs at least one line');
      for (const l of payload.lines) {
        if (l.id && !byId.has(l.id)) throw new BadRequestException('A line to edit does not belong to this order');
      }
      const ids = payload.lines.map((l) => l.id).filter(Boolean);
      if (new Set(ids).size !== ids.length) throw new BadRequestException('A line is listed twice');
      validated = await this.validateAndCalculateLines(tenantId, companyId, payload.lines);

      const kept = new Set(ids);
      for (const old of current) {
        if (kept.has(old.id)) continue;
        changes.push({ lineId: old.id, oldQuantity: old.quantity.toString(), newQuantity: null, removed: true, productChanged: false, priceChanged: false, productName: old.productNameSnapshot || old.description || 'line' });
      }
      validated.forEach((line, idx) => {
        const old = payload.lines![idx]!.id ? byId.get(payload.lines![idx]!.id!) : undefined;
        if (!old) return;
        const quantity = new Prisma.Decimal(line.quantity);
        const productChanged = (old.productId ?? null) !== (line.productId || null) || old.uomId !== line.uomId;
        const priceChanged =
          !new Prisma.Decimal(old.unitPrice).equals(line.unitPrice) ||
          !new Prisma.Decimal(old.discountPercent).equals(line.discountPercent) ||
          (old.taxCodeId ?? null) !== (taxFieldsOf(line).taxCodeId ?? null);
        if (!quantity.equals(old.quantity) || productChanged || priceChanged) {
          changes.push({ lineId: old.id, oldQuantity: old.quantity.toString(), newQuantity: quantity.toString(), removed: false, productChanged, priceChanged, productName: old.productNameSnapshot || old.description || 'line' });
        }
      });
    }

    // The approval settings are read before the transaction opens: reading them inside through the pool would need a second connection
    // while this one holds the order row (parallel edits of one order would then starve the pool)
    const settingsForRaise = !canApprove && validated ? await this.purchaseRepository.getSettings(tenantId, companyId) : null;
    const createdLineIds: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.purchaseOrder.updateMany({
        where: { id, tenantId, companyId, status: 'CONFIRMED', version: existing.version },
        data: { updatedById: userId },
      });
      if (claimed.count === 0) throw new ConflictException('This document was changed by another user. Reload and try again');

      if (changes.length > 0) {
        await this.hooks.run('order.before-lines-update', tx, { tenantId, companyId, kind: 'purchase', documentId: id, userId, changes });
      }
      let totals: ReturnType<typeof totalsOf> | null = null;
      if (validated) {
        totals = totalsOf(validated);
        if (settingsForRaise && new Prisma.Decimal(totals.totalAmount).gt(existing.totalAmount)) {
          // The approval threshold applies when the order is confirmed: raising a confirmed order to or above it would skip it
          const settings = settingsForRaise;
          if (settings.doubleValidation && Number(totals.totalAmount) >= Number(settings.doubleValidationAmount)) {
            throw new ForbiddenException('Raising a confirmed order to this amount needs approval (purchase.approve), because it is above the double validation threshold');
          }
        }
        const removedIds = changes.filter((c) => c.removed).map((c) => c.lineId);
        if (removedIds.length > 0) await tx.purchaseOrderLine.deleteMany({ where: { id: { in: removedIds } } });
        for (const [idx, l] of validated.entries()) {
          const lineId = payload.lines![idx]!.id;
          const data = {
            sequence: idx + 1,
            productId: l.productId || null,
            productNameSnapshot: l.productNameSnapshot,
            productSkuSnapshot: l.productSkuSnapshot,
            description: l.description,
            quantity: l.quantity,
            uomId: l.uomId,
            uomNameSnapshot: l.uomNameSnapshot,
            unitPrice: l.unitPrice,
            discountPercent: l.discountPercent,
            subtotal: l.subtotal,
            discountAmount: l.discountAmount,
            totalAmount: l.totalAmount,
            leadTimeDays: l.leadTimeDays,
            analyticDistribution: distributionJson(l.analyticDistribution ?? null),
            ...taxFieldsOf(l),
          };
          if (lineId) await tx.purchaseOrderLine.update({ where: { id: lineId, purchaseOrderId: id, tenantId }, data });
          else createdLineIds.push((await tx.purchaseOrderLine.create({ data: { ...data, tenantId, companyId, purchaseOrderId: id } })).id);
        }
      }
      await tx.purchaseOrder.update({
        where: { id, tenantId, companyId },
        data: {
          ...(totals
            ? { subtotal: totals.subtotal, discountTotal: totals.discountTotal, taxTotal: totals.taxTotal, withholdingTaxTotal: totals.withholdingTaxTotal, totalAmount: totals.totalAmount }
            : {}),
          vendorReference: payload.vendorReference !== undefined ? payload.vendorReference?.trim() || null : undefined,
          priority: payload.priority !== undefined ? (payload.priority === 1 ? 1 : 0) : undefined,
          expectedArrivalDate: payload.expectedArrivalDate !== undefined ? (payload.expectedArrivalDate ? documentDateOf(payload.expectedArrivalDate, 'expected arrival date') : null) : undefined,
          receiptReminderEmail: payload.receiptReminderEmail !== undefined ? payload.receiptReminderEmail : undefined,
          reminderDateBeforeReceipt:
            payload.reminderDateBeforeReceipt !== undefined ? payload.reminderDateBeforeReceipt : undefined,
          buyerId: payload.buyerId !== undefined ? payload.buyerId || null : undefined,
          origin: payload.origin !== undefined ? payload.origin?.trim() || null : undefined,
          fiscalPositionId:
            payload.fiscalPositionId !== undefined && existing.invoiceStatus !== 'INVOICED'
              ? payload.fiscalPositionId || null
              : undefined,
          incotermCode:
            payload.incotermCode !== undefined ? payload.incotermCode?.trim().toUpperCase() || null : undefined,
          incotermLocation:
            payload.incotermLocation !== undefined ? payload.incotermLocation?.trim() || null : undefined,
          notes: payload.notes !== undefined ? payload.notes?.trim() || null : undefined,
          termsAndConditions: payload.termsAndConditions !== undefined ? payload.termsAndConditions?.trim() || null : undefined,
          updatedById: userId,
          version: { increment: 1 },
        },
      });
    });

    if (validated) {
      // Only a changed quantity or product reaches the stock documents; a price edit never does
      const lineIds = [...changes.filter((c) => !c.removed && (c.productChanged || !new Prisma.Decimal(c.oldQuantity).equals(c.newQuantity ?? c.oldQuantity))).map((c) => c.lineId), ...createdLineIds];
      await this.domainEvents.emit('order.lines-updated', { tenantId, companyId, userId, orderId: id, kind: 'purchase', lineIds });
    }
    const updated = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!updated) throw new NotFoundException('The order could not be loaded after it was updated');
    return updated;
  }

  async markAsSent(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ): Promise<PurchaseOrderDetailDto> {
    const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!existing) throw new NotFoundException('RFQ not found');

    if (existing.status !== 'DRAFT') {
      throw new BadRequestException('Only a draft RFQ can be marked as sent');
    }

    this.assertMoved(await this.purchaseRepository.transition(tenantId, companyId, id, ['DRAFT'], 'RFQ_SENT', { updatedById: userId }));
    await this.trace(tenantId, companyId, userId, 'purchase.order.sent', 'PurchaseOrder', id, { documentNumber: existing.documentNumber });

    const updated = await this.purchaseRepository.findById(tenantId, companyId, id);
    return updated!;
  }

  /**
   * Confirm an RFQ. With two-step approval enabled (Odoo "Purchase Order Approval"), an order at or
   * above the company threshold goes to TO_APPROVE unless the user may approve (`purchase.approve`).
   */
  async confirmOrder(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    canApprove = true,
    options: { cancelAlternatives?: boolean; version?: number } = {},
  ): Promise<PurchaseOrderDetailDto> {
    const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!existing) throw new NotFoundException('Purchase order not found');

    if (options.version !== undefined && options.version !== existing.version) {
      throw new ConflictException('This document was changed by another user. Reload and try again');
    }

    if (existing.status !== 'DRAFT' && existing.status !== 'RFQ_SENT') {
      throw new BadRequestException(
        `An order with status "${existing.status}" cannot be confirmed`,
      );
    }

    if (!existing.lines || existing.lines.length === 0) {
      throw new BadRequestException('An order needs at least one line to be confirmed');
    }

    const settings = await this.purchaseRepository.getSettings(tenantId, companyId);
    const needsApproval =
      settings.doubleValidation &&
      !canApprove &&
      Number(existing.totalAmount) >= Number(settings.doubleValidationAmount);

    if (needsApproval) {
      this.assertMoved(
        await this.purchaseRepository.transition(tenantId, companyId, id, ['DRAFT', 'RFQ_SENT'], 'TO_APPROVE', { approvalRequestedAt: new Date(), updatedById: userId }, existing.version),
      );
      await this.trace(tenantId, companyId, userId, 'purchase.order.approval_requested', 'PurchaseOrder', id, { documentNumber: existing.documentNumber, totalAmount: existing.totalAmount, threshold: String(settings.doubleValidationAmount) });
      await this.domainEvents.emit('purchase.order.approval-requested', { tenantId, companyId, userId, orderId: id });
      return (await this.purchaseRepository.findById(tenantId, companyId, id))!;
    }

    // The threshold was judged on the total read above: confirm only that version (an edit raising the total in between is a 409)
    return this.finalizeConfirmation(
      tenantId,
      companyId,
      userId,
      id,
      canApprove && settings.doubleValidation,
      ['DRAFT', 'RFQ_SENT'],
      existing.version,
      { lockConfirmedOrders: settings.lockConfirmedOrders, cancelAlternatives: options.cancelAlternatives },
    );
  }

  /** The status was checked on a copy that may be stale: a lost race is a 409, never a silent overwrite (CANCELLED -> CONFIRMED). */
  private assertMoved(moved: boolean): void {
    if (!moved) throw new ConflictException('This document was changed by another user. Reload and try again');
  }

  async approveOrder(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ): Promise<PurchaseOrderDetailDto> {
    const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!existing) throw new NotFoundException('Purchase order not found');
    if (existing.status !== 'TO_APPROVE') {
      throw new BadRequestException('Only an order waiting for approval can be approved');
    }
    const settings = await this.purchaseRepository.getSettings(tenantId, companyId);
    return this.finalizeConfirmation(tenantId, companyId, userId, id, true, ['TO_APPROVE'], existing.version, {
      lockConfirmedOrders: settings.lockConfirmedOrders,
    });
  }

  private async finalizeConfirmation(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    recordApproval: boolean,
    from: Array<'DRAFT' | 'RFQ_SENT' | 'TO_APPROVE'>,
    expectedVersion?: number,
    opts: { lockConfirmedOrders?: boolean; cancelAlternatives?: boolean } = {},
  ): Promise<PurchaseOrderDetailDto> {
    const now = new Date();
    this.assertMoved(
      await this.purchaseRepository.transition(tenantId, companyId, id, from, 'CONFIRMED', {
        confirmedAt: now,
        ...(recordApproval ? { approvedAt: now, approvedById: userId } : {}),
        ...(opts.lockConfirmedOrders ? { isLocked: true } : {}),
        updatedById: userId,
      }, expectedVersion),
    );

    const confirmedMeta = (await this.purchaseRepository.findById(tenantId, companyId, id))!;
    // Odoo _add_supplier_to_product: register vendor price on product if not already present (max 10 per product)
    await this.addSupplierToProducts(tenantId, companyId, confirmedMeta);

    // Odoo purchase_requisition: optionally cancel competing open RFQs in the same alternative group
    if (opts.cancelAlternatives && confirmedMeta.alternativeGroupId) {
      const siblings = await this.prisma.purchaseOrder.findMany({
        where: {
          tenantId,
          companyId,
          alternativeGroupId: confirmedMeta.alternativeGroupId,
          id: { not: id },
          status: { in: ['DRAFT', 'RFQ_SENT', 'TO_APPROVE'] },
        },
        select: { id: true },
      });
      for (const alt of siblings) {
        try {
          await this.cancelOrder(tenantId, companyId, userId, alt.id, `Alternative RFQ ${confirmedMeta.documentNumber} was confirmed`);
        } catch {
          // Best-effort: never fail confirmation of the winning PO if a sibling raced
        }
      }
    }

    // Who confirmed, and who approved it (an order at or above the approval threshold is confirmed by an approver)
    await this.trace(tenantId, companyId, userId, from.includes('TO_APPROVE') ? 'purchase.order.approved' : 'purchase.order.confirmed', 'PurchaseOrder', id, {
      documentNumber: confirmedMeta.documentNumber,
      totalAmount: confirmedMeta.totalAmount,
      approvedByConfirmer: recordApproval,
      autoLocked: Boolean(opts.lockConfirmedOrders),
    });
    // Emit domain events BEFORE loading the final DTO so receiptStatus & invoiceStatus are fresh
    await this.domainEvents.emit('purchase.order.confirmed', { tenantId, companyId, userId, orderId: id });
    return (await this.purchaseRepository.findById(tenantId, companyId, id))!;
  }

  /** Odoo purchase_order._add_supplier_to_product: auto-register vendor on product pricelist (up to 10 vendors/product). */
  private async addSupplierToProducts(tenantId: string, companyId: string, order: PurchaseOrderDetailDto): Promise<void> {
    const productLines = order.lines.filter((l) => l.productId);
    if (productLines.length === 0) return;
    const seen = new Set<string>();
    for (const line of productLines) {
      const productId = line.productId!;
      if (seen.has(productId)) continue;
      seen.add(productId);
      await this.prisma.$transaction(async (tx) => {
        await this.lockVendorPrices(tx, companyId, productId);
        const existingPrices = await tx.vendorProductPrice.findMany({
          where: { tenantId, companyId, productId, isActive: true },
          select: { vendorId: true },
        });
        if (existingPrices.length >= 10 || existingPrices.some((p) => p.vendorId === order.vendorId)) return;
        await tx.vendorProductPrice.create({
          data: {
            tenantId,
            companyId,
            vendorId: order.vendorId,
            productId,
            minQuantity: new Prisma.Decimal(1),
            uomId: line.uomId,
            currencyCode: order.currencyCode || 'IDR',
            unitPrice: new Prisma.Decimal(line.unitPrice || '0'),
            leadTimeDays: line.leadTimeDays ?? 1,
            isActive: true,
          },
        });
      });
    }
  }

  /** Serializes every write of one product's vendor prices (manual create/edit and the automatic price of a confirmation) */
  private async lockVendorPrices(tx: Prisma.TransactionClient, companyId: string, productId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`vendor-price:${companyId}:${productId}`}))`;
  }

  /** Lock a confirmed PO to prevent edits or cancellation until unlocked (Odoo button_lock). */
  async lockOrder(tenantId: string, companyId: string, userId: string, id: string): Promise<PurchaseOrderDetailDto> {
    const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!existing) throw new NotFoundException('Purchase order not found');
    if (existing.status !== 'CONFIRMED') {
      throw new BadRequestException('Only confirmed purchase orders can be locked');
    }
    if (existing.isLocked) return existing;
    const res = await this.prisma.purchaseOrder.updateMany({
      where: { id, tenantId, companyId, status: 'CONFIRMED', isLocked: false },
      data: { isLocked: true, updatedById: userId, version: { increment: 1 } },
    });
    this.assertMoved(res.count > 0);
    await this.trace(tenantId, companyId, userId, 'purchase.order.locked', 'PurchaseOrder', id, { documentNumber: existing.documentNumber });
    return (await this.purchaseRepository.findById(tenantId, companyId, id))!;
  }

  /** Shared reference validation for create & update so warehouse, payment term, buyer, and fiscal position checks stay DRY. */
  private async validateOrderRefs(
    tenantId: string,
    companyId: string,
    payload: { warehouseId?: string | null; dropshipContactId?: string | null; paymentTermId?: string | null; fiscalPositionId?: string | null; buyerId?: string | null; agreementId?: string | null },
  ): Promise<void> {
    await assertOwned(this.prisma, { tenantId, companyId }, { warehouse: [payload.warehouseId], contact: [payload.dropshipContactId] });
    if (payload.paymentTermId) {
      const term = await this.prisma.paymentTerm.findFirst({
        where: { id: payload.paymentTermId, tenantId, companyId, isActive: true },
        select: { id: true },
      });
      if (!term) throw new NotFoundException('Payment term not found or inactive');
    }
    if (payload.fiscalPositionId) {
      const fp = await this.prisma.fiscalPosition.findFirst({
        where: { id: payload.fiscalPositionId, tenantId, companyId, isActive: true },
        select: { id: true },
      });
      if (!fp) throw new NotFoundException('Fiscal position not found or inactive');
    }
    if (payload.buyerId) {
      const buyer = await this.prisma.user.findFirst({
        where: { id: payload.buyerId, tenantId, isActive: true },
        select: { id: true },
      });
      if (!buyer) throw new NotFoundException('Buyer user not found or inactive');
    }
    if (payload.agreementId) {
      const ag = await this.prisma.purchaseAgreement.findFirst({
        where: { id: payload.agreementId, tenantId, companyId },
        select: { id: true },
      });
      if (!ag) throw new NotFoundException('Purchase agreement not found');
    }
  }

  /** Toggle urgent star priority on an RFQ/PO (Odoo purchase.order.priority). */
  async setOrderPriority(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    priority: number,
  ): Promise<PurchaseOrderDetailDto> {
    const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!existing) throw new NotFoundException('Purchase order not found');
    const next = priority === 1 ? 1 : 0;
    await this.prisma.purchaseOrder.updateMany({
      where: { id, tenantId, companyId },
      data: { priority: next, updatedById: userId, version: { increment: 1 } },
    });
    return (await this.purchaseRepository.findById(tenantId, companyId, id))!;
  }

  /** Mark a confirmed PO as acknowledged by the vendor (Odoo action_acknowledge). */
  async acknowledgeOrder(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ): Promise<PurchaseOrderDetailDto> {
    const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!existing) throw new NotFoundException('Purchase order not found');
    if (existing.status !== 'CONFIRMED') {
      throw new BadRequestException('Only confirmed purchase orders can be acknowledged');
    }
    if (existing.acknowledged) return existing;
    const res = await this.prisma.purchaseOrder.updateMany({
      where: { id, tenantId, companyId, status: 'CONFIRMED', acknowledged: false },
      data: { acknowledged: true, acknowledgedAt: new Date(), updatedById: userId, version: { increment: 1 } },
    });
    this.assertMoved(res.count > 0);
    await this.trace(tenantId, companyId, userId, 'purchase.order.acknowledged', 'PurchaseOrder', id, {
      documentNumber: existing.documentNumber,
    });
    return (await this.purchaseRepository.findById(tenantId, companyId, id))!;
  }

  /** Unlock a locked confirmed PO (Odoo button_unlock). */
  async unlockOrder(tenantId: string, companyId: string, userId: string, id: string): Promise<PurchaseOrderDetailDto> {
    const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!existing) throw new NotFoundException('Purchase order not found');
    if (!existing.isLocked) return existing;
    const res = await this.prisma.purchaseOrder.updateMany({
      where: { id, tenantId, companyId, isLocked: true },
      data: { isLocked: false, updatedById: userId, version: { increment: 1 } },
    });
    this.assertMoved(res.count > 0);
    await this.trace(tenantId, companyId, userId, 'purchase.order.unlocked', 'PurchaseOrder', id, { documentNumber: existing.documentNumber });
    return (await this.purchaseRepository.findById(tenantId, companyId, id))!;
  }

  async resetToDraft(tenantId: string, companyId: string, userId: string, id: string): Promise<PurchaseOrderDetailDto> {
    const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!existing) throw new NotFoundException('Purchase order not found');
    if (existing.status !== 'CANCELLED') {
      throw new BadRequestException('Only cancelled purchase documents can be reset to draft');
    }
    this.assertMoved(
      await this.purchaseRepository.transition(tenantId, companyId, id, ['CANCELLED'], 'DRAFT', {
        cancelledAt: null,
        cancelReason: null,
        confirmedAt: null,
        approvalRequestedAt: null,
        approvedAt: null,
        approvedById: null,
        isLocked: false,
        updatedById: userId,
      }, existing.version),
    );
    await this.trace(tenantId, companyId, userId, 'purchase.order.reset_to_draft', 'PurchaseOrder', id, { documentNumber: existing.documentNumber });
    return (await this.purchaseRepository.findById(tenantId, companyId, id))!;
  }

  /** Duplicate any RFQ or PO into a fresh Draft RFQ (Odoo copy). */
  async duplicateOrder(tenantId: string, companyId: string, userId: string, id: string): Promise<PurchaseOrderDetailDto> {
    const source = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!source) throw new NotFoundException('Purchase order not found');
    return this.createOrder(tenantId, companyId, userId, {
      vendorId: source.vendorId,
      vendorReference: null,
      priority: source.priority ?? 0,
      orderDate: new Date().toISOString(),
      expectedArrivalDate: source.expectedArrivalDate,
      receiptReminderEmail: source.receiptReminderEmail ?? false,
      reminderDateBeforeReceipt: source.reminderDateBeforeReceipt ?? 1,
      warehouseId: source.warehouseId ?? null,
      dropshipContactId: source.dropshipContactId ?? null,
      paymentTermId: source.paymentTermId ?? null,
      fiscalPositionId: source.fiscalPositionId ?? null,
      buyerId: source.buyerId ?? null,
      origin: source.origin ?? null,
      incotermCode: source.incotermCode ?? null,
      incotermLocation: source.incotermLocation ?? null,
      currencyCode: source.currencyCode,
      notes: source.notes,
      termsAndConditions: source.termsAndConditions,
      lines: source.lines.map((l) => ({
        productId: l.productId,
        description: l.description,
        quantity: Number(l.quantity),
        uomId: l.uomId,
        unitPrice: Number(l.unitPrice),
        discountPercent: Number(l.discountPercent),
        leadTimeDays: l.leadTimeDays ?? 1,
        taxCodeId: l.taxCodeId ?? null,
        withholdingTaxCodeId: l.withholdingTaxCodeId ?? null,
        analyticDistribution: l.analyticDistribution ?? null,
      })),
    });
  }

  /** Delete a Draft or Cancelled RFQ/PO with no linked receipts or bills (Odoo _unlink_if_cancelled). */
  async deleteOrder(tenantId: string, companyId: string, userId: string, id: string): Promise<{ success: boolean; message: string }> {
    const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!existing) throw new NotFoundException('Purchase order not found');
    if (existing.status !== 'DRAFT' && existing.status !== 'CANCELLED') {
      throw new BadRequestException('In order to delete a purchase order, you must cancel it first.');
    }
    // Receipts and vendor bills belong to Inventory and Invoicing: their hooks refuse inside the same transaction as the delete
    await this.prisma.$transaction(async (tx) => {
      await this.hooks.run('purchase-order.before-delete', tx, { tenantId, companyId, documentId: id, userId });
      const deleted = await tx.purchaseOrder.deleteMany({
        where: { id, tenantId, companyId, status: { in: ['DRAFT', 'CANCELLED'] } },
      });
      this.assertMoved(deleted.count > 0);
    });
    await this.trace(tenantId, companyId, userId, 'purchase.order.deleted', 'PurchaseOrder', id, { documentNumber: existing.documentNumber, status: existing.status });
    return { success: true, message: `Document ${existing.documentNumber} deleted` };
  }

  async getSettings(tenantId: string, companyId: string): Promise<PurchaseSettingsDto> {
    return this.purchaseRepository.getSettings(tenantId, companyId);
  }

  async saveSettings(
    tenantId: string,
    companyId: string,
    userId: string,
    data: {
      doubleValidation: boolean;
      doubleValidationAmount: number;
      lockConfirmedOrders?: boolean;
      orderWarnings?: boolean;
      purchaseAgreementsEnabled?: boolean;
      compareAlternativesEnabled?: boolean;
      receiptReminderEnabled?: boolean;
      receiptReminderDaysBefore?: number;
      threeWayMatching?: boolean;
      defaultBillingPolicy?: 'ORDERED' | 'RECEIVED';
      variantGridEntry?: boolean;
    },
  ): Promise<PurchaseSettingsDto> {
    const before = await this.purchaseRepository.getSettings(tenantId, companyId);
    const saved = await this.purchaseRepository.saveSettings(tenantId, companyId, userId, data);
    // The approval threshold gates large orders: a change (and the value it replaced) must leave a trace
    await this.trace(tenantId, companyId, userId, 'purchase.settings.updated', 'PurchaseSettings', null, changesOf(before as unknown as Record<string, unknown>, data, [
      'doubleValidation',
      'doubleValidationAmount',
      'lockConfirmedOrders',
      'orderWarnings',
      'purchaseAgreementsEnabled',
      'compareAlternativesEnabled',
      'receiptReminderEnabled',
      'receiptReminderDaysBefore',
      'threeWayMatching',
      'defaultBillingPolicy',
      'variantGridEntry',
    ]));
    return saved;
  }

  async getAnalysis(
    tenantId: string,
    companyId: string,
    query: { groupBy?: PurchaseAnalysisGroupBy; startDate?: string; endDate?: string },
  ): Promise<PurchaseAnalysisDto> {
    return this.purchaseRepository.getAnalysis(tenantId, companyId, query);
  }

  async getPivotReport(
    tenantId: string,
    companyId: string,
    query: {
      rowBy?: PurchasePivotDimension;
      colBy?: PurchasePivotDimension;
      scope?: PurchaseReportScope;
      dateField?: PurchaseReportDateField;
      dateFrom?: string;
      dateTo?: string;
      vendorId?: string;
      buyerId?: string;
      productId?: string;
      categoryId?: string;
      search?: string;
    },
  ): Promise<PurchasePivotReportDto> {
    if (query.colBy && query.colBy === (query.rowBy ?? 'confirmationDay')) {
      throw new BadRequestException('colBy must differ from rowBy');
    }
    if (query.dateFrom && query.dateTo && query.dateFrom.slice(0, 10) > query.dateTo.slice(0, 10)) {
      throw new BadRequestException('dateFrom must not be after dateTo');
    }
    return this.purchaseRepository.getPivotReport(tenantId, companyId, query);
  }

  async getReportLines(
    tenantId: string,
    companyId: string,
    query: {
      scope?: PurchaseReportScope;
      dateField?: PurchaseReportDateField;
      dateFrom?: string;
      dateTo?: string;
      vendorId?: string;
      buyerId?: string;
      productId?: string;
      categoryId?: string;
      search?: string;
      page?: number;
      limit?: number;
    },
  ): Promise<PurchaseReportLinesResponseDto> {
    if (query.dateFrom && query.dateTo && query.dateFrom.slice(0, 10) > query.dateTo.slice(0, 10)) {
      throw new BadRequestException('dateFrom must not be after dateTo');
    }
    return this.purchaseRepository.getReportLines(tenantId, companyId, query);
  }

  /**
   * Mass action on several orders (Odoo list "Actions"). Each order runs on its own so one failure
   * does not block the others; the caller gets a per-order result.
   */
  async bulkAction(
    tenantId: string,
    companyId: string,
    userId: string,
    action: PurchaseBulkAction,
    ids: string[],
    options: { reason?: string; canApprove: boolean },
  ): Promise<PurchaseBulkActionResultDto> {
    const result: PurchaseBulkActionResultDto = { action, succeeded: [], failed: [] };
    for (const id of [...new Set(ids)]) {
      const current = await this.purchaseRepository.findById(tenantId, companyId, id);
      try {
        if (!current) throw new NotFoundException('Purchase order not found');
        let updated: PurchaseOrderDetailDto;
        if (action === 'send') updated = await this.markAsSent(tenantId, companyId, userId, id);
        else if (action === 'confirm') updated = await this.confirmOrder(tenantId, companyId, userId, id, options.canApprove);
        else if (action === 'approve') updated = await this.approveOrder(tenantId, companyId, userId, id);
        else updated = await this.cancelOrder(tenantId, companyId, userId, id, options.reason ?? '');
        result.succeeded.push({ id, documentNumber: updated.documentNumber, status: updated.status });
      } catch (e: any) {
        result.failed.push({
          id,
          documentNumber: current?.documentNumber ?? null,
          message: e?.response?.message ?? e?.message ?? 'The action failed',
        });
      }
    }
    return result;
  }

  async cancelOrder(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    reason: string,
  ): Promise<PurchaseOrderDetailDto> {
    const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!existing) throw new NotFoundException('Purchase order not found');

    if (existing.isLocked) {
      throw new BadRequestException('Unable to cancel a locked purchase order. Unlock it first.');
    }

    if (existing.status === 'CANCELLED') {
      throw new BadRequestException('The document is already cancelled');
    }

    if (!reason || reason.trim().length < 3) {
      throw new BadRequestException('The cancellation reason must be at least 3 characters');
    }

    // One transaction: the status change and the veto of a posted vendor bill (Odoo button_cancel) stand or fall together,
    // and a concurrent cancel/confirm cannot flip the status the check was made on
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.purchaseOrder.updateMany({
        where: { id, tenantId, companyId, status: { not: 'CANCELLED' }, isLocked: false },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason.trim(), updatedById: userId, version: { increment: 1 } },
      });
      if (changed.count === 0) throw new ConflictException('This document was changed by another user. Reload and try again');
      await this.hooks.run('purchase-order.before-cancel', tx, { tenantId, companyId, documentId: id, userId });
      await this.audit.logIn(tx, { tenantId, companyId, userId, action: 'purchase.order.cancelled', entity: 'PurchaseOrder', entityId: id, payload: { documentNumber: existing.documentNumber, from: existing.status, reason: reason.trim() } });
    });

    await this.domainEvents.emit('purchase.order.cancelled', { tenantId, companyId, userId, orderId: id });

    const updated = await this.purchaseRepository.findById(tenantId, companyId, id);
    return updated!;
  }

  async getOrderById(
    tenantId: string,
    companyId: string,
    id: string,
  ): Promise<PurchaseOrderDetailDto> {
    const order = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!order) throw new NotFoundException('Purchase order not found');
    return order;
  }

  async getOrders(
    tenantId: string,
    companyId: string,
    query: {
      page?: number;
      limit?: number;
      status?: PurchaseOrderStatus;
      vendorId?: string;
      buyerId?: string;
      salesOrderId?: string;
      agreementId?: string;
      priority?: number;
      lateRfq?: boolean;
      notAcknowledged?: boolean;
      lateReceipt?: boolean;
      search?: string;
      isRfq?: boolean;
      receiptStatuses?: PurchaseOrderReceiptStatus[];
      invoiceStatuses?: PurchaseOrderInvoiceStatus[];
      startDate?: string;
      endDate?: string;
      sortBy?: string;
      sortOrder?: string;
    },
  ): Promise<{ items: PurchaseOrderListItemDto[]; total: number; page: number; limit: number; totalPages: number }> {
    return this.purchaseRepository.findMany(tenantId, companyId, query);
  }

  async getKpis(tenantId: string, companyId: string): Promise<PurchaseOverviewKpiDto> {
    return this.purchaseRepository.getKpis(tenantId, companyId);
  }

  async getVendorPrices(
    tenantId: string,
    companyId: string,
    query: { vendorId?: string; productId?: string },
  ): Promise<VendorProductPriceDto[]> {
    return this.purchaseRepository.findVendorPrices(tenantId, companyId, query);
  }

  async createVendorPrice(
    tenantId: string,
    companyId: string,
    userId: string,
    payload: CreateVendorProductPricePayload,
  ): Promise<any> {
    const [vendor, product, uom] = await Promise.all([
      this.prisma.contact.findFirst({
        where: { id: payload.vendorId, tenantId, companyId, isActive: true },
      }),
      this.prisma.product.findFirst({
        where: { id: payload.productId, tenantId, companyId, isActive: true },
        include: { baseUom: { select: { categoryId: true } } },
      }),
      this.prisma.uom.findFirst({
        where: { id: payload.uomId, tenantId, isActive: true },
      }),
    ]);

    if (!vendor) throw new NotFoundException('Vendor not found');
    if (!product) throw new NotFoundException('Product not found');
    if (!uom) throw new NotFoundException('Invalid unit of measure');
    // A price per kilogram for a product counted in pieces would be converted across unit categories
    if (uom.categoryId !== product.baseUom.categoryId) {
      throw new BadRequestException(`Unit "${uom.name}" is not compatible with the unit category of product "${product.name}"`);
    }

    const currencyCode = currencyOf(payload.currencyCode);
    const validFrom = payload.validFrom ? documentDateOf(payload.validFrom, 'valid-from date') : null;
    const validTo = payload.validTo ? documentDateOf(payload.validTo, 'valid-to date') : null;
    assertValidityRange(validFrom, validTo);
    const minQuantity = new Prisma.Decimal(payload.minQuantity ?? 1);
    // The duplicate check and the write share one transaction under the product's vendor-price lock (the lock the
    // automatic price of a PO confirmation takes): two identical prices sent at once cannot both pass the check
    const created = await this.prisma.$transaction(async (tx) => {
      await this.lockVendorPrices(tx, companyId, payload.productId);
      await this.assertNoIdenticalPrice(tenantId, companyId, { vendorId: payload.vendorId, productId: payload.productId, uomId: payload.uomId, minQuantity, currencyCode, validFrom, validTo }, undefined, tx);
      return this.purchaseRepository.createVendorPrice(tenantId, companyId, {
        vendorId: payload.vendorId,
        productId: payload.productId,
        vendorProductName: payload.vendorProductName?.trim() || null,
        vendorProductCode: payload.vendorProductCode?.trim() || null,
        agreementReference: payload.agreementReference?.trim() || null,
        sequence: payload.sequence ?? 10,
        minQuantity,
        uomId: payload.uomId,
        currencyCode,
        unitPrice: new Prisma.Decimal(payload.unitPrice),
        discountPercent: new Prisma.Decimal(payload.discountPercent ?? 0),
        leadTimeDays: payload.leadTimeDays ?? 1,
        validFrom,
        validTo,
        isActive: payload.isActive !== undefined ? payload.isActive : true,
      }, tx);
    });
    await this.trace(tenantId, companyId, userId, 'purchase.vendor_price.created', 'VendorProductPrice', (created as { id?: string })?.id ?? null, {
      vendorId: payload.vendorId,
      productId: payload.productId,
      unitPrice: String(payload.unitPrice),
      minQuantity: String(payload.minQuantity ?? 1),
      currencyCode,
    });
    return created;
  }

  async updateVendorPrice(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    payload: UpdateVendorProductPricePayload,
  ): Promise<any> {
    const existing = await this.prisma.vendorProductPrice.findFirst({
      where: { id, tenantId, companyId },
    });
    if (!existing) throw new NotFoundException('Vendor price not found');

    const finalVendorId = payload.vendorId ?? existing.vendorId;
    const finalProductId = payload.productId ?? existing.productId;
    const finalUomId = payload.uomId ?? existing.uomId;

    if (payload.vendorId && payload.vendorId !== existing.vendorId) {
      const vendor = await this.prisma.contact.findFirst({
        where: { id: payload.vendorId, tenantId, companyId, isActive: true },
        select: { id: true },
      });
      if (!vendor) throw new NotFoundException('Vendor not found');
    }

    if ((payload.productId && payload.productId !== existing.productId) || (payload.uomId && payload.uomId !== existing.uomId)) {
      const [uom, product] = await Promise.all([
        this.prisma.uom.findFirst({ where: { id: finalUomId, tenantId, isActive: true } }),
        this.prisma.product.findFirst({ where: { id: finalProductId, tenantId, companyId, isActive: true }, include: { baseUom: { select: { categoryId: true } } } }),
      ]);
      if (!product) throw new NotFoundException('Product not found');
      if (!uom) throw new NotFoundException('Invalid unit of measure');
      if (uom.categoryId !== product.baseUom.categoryId) {
        throw new BadRequestException(`Unit "${uom.name}" is not compatible with the unit category of product "${product.name}"`);
      }
    }

    const currencyCode = payload.currencyCode !== undefined ? currencyOf(payload.currencyCode) : undefined;
    const validFrom = payload.validFrom !== undefined ? (payload.validFrom ? documentDateOf(payload.validFrom, 'valid-from date') : null) : undefined;
    const validTo = payload.validTo !== undefined ? (payload.validTo ? documentDateOf(payload.validTo, 'valid-to date') : null) : undefined;
    // The range is judged on the values the price will have after the edit
    const finalFrom = validFrom !== undefined ? validFrom : existing.validFrom;
    const finalTo = validTo !== undefined ? validTo : existing.validTo;
    assertValidityRange(finalFrom, finalTo);
    const minQuantity = payload.minQuantity !== undefined ? new Prisma.Decimal(payload.minQuantity) : undefined;
    const updatedPrice = await this.prisma.$transaction(async (tx) => {
      await this.lockVendorPrices(tx, companyId, finalProductId);
      await this.assertNoIdenticalPrice(
        tenantId,
        companyId,
        { vendorId: finalVendorId, productId: finalProductId, uomId: finalUomId, minQuantity: minQuantity ?? existing.minQuantity, currencyCode: currencyCode ?? existing.currencyCode, validFrom: finalFrom, validTo: finalTo },
        id,
        tx,
      );
      return this.purchaseRepository.updateVendorPrice(tenantId, companyId, id, {
        ...(payload.vendorId ? { vendorId: payload.vendorId } : {}),
        ...(payload.productId ? { productId: payload.productId } : {}),
        ...(payload.vendorProductName !== undefined ? { vendorProductName: payload.vendorProductName?.trim() || null } : {}),
        ...(payload.vendorProductCode !== undefined ? { vendorProductCode: payload.vendorProductCode?.trim() || null } : {}),
        ...(payload.agreementReference !== undefined ? { agreementReference: payload.agreementReference?.trim() || null } : {}),
        sequence: payload.sequence,
        minQuantity,
        uomId: payload.uomId,
        currencyCode,
        unitPrice: payload.unitPrice !== undefined ? new Prisma.Decimal(payload.unitPrice) : undefined,
        discountPercent: payload.discountPercent !== undefined ? new Prisma.Decimal(payload.discountPercent) : undefined,
        leadTimeDays: payload.leadTimeDays,
        validFrom,
        validTo,
        isActive: payload.isActive,
      }, tx);
    });
    await this.trace(tenantId, companyId, userId, 'purchase.vendor_price.updated', 'VendorProductPrice', id, {
      vendorId: finalVendorId,
      productId: finalProductId,
      ...changesOf(existing as unknown as Record<string, unknown>, payload as unknown as Record<string, unknown>, [
        'vendorId',
        'productId',
        'vendorProductName',
        'vendorProductCode',
        'sequence',
        'unitPrice',
        'discountPercent',
        'minQuantity',
        'uomId',
        'currencyCode',
        'leadTimeDays',
        'validFrom',
        'validTo',
        'isActive',
      ]),
    });
    return updatedPrice;
  }

  /** Two prices of the same vendor, product, unit, tier, currency and period are one price entered twice (a different period or tier is a different price) */
  private async assertNoIdenticalPrice(
    tenantId: string,
    companyId: string,
    key: { vendorId: string; productId: string; uomId: string; minQuantity: Prisma.Decimal; currencyCode: string; validFrom: Date | null; validTo: Date | null },
    excludeId?: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<void> {
    const same = await db.vendorProductPrice.findFirst({
      where: { tenantId, companyId, ...key, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { id: true },
    });
    if (same) throw new ConflictException('This vendor already has a price for this product, unit, minimum quantity, currency and period');
  }

  async deleteVendorPrice(tenantId: string, companyId: string, userId: string, id: string): Promise<any> {
    const existing = await this.prisma.vendorProductPrice.findFirst({
      where: { id, tenantId, companyId },
    });
    if (!existing) throw new NotFoundException('Vendor price not found');
    const removed = await this.purchaseRepository.deleteVendorPrice(tenantId, companyId, id);
    await this.trace(tenantId, companyId, userId, 'purchase.vendor_price.deleted', 'VendorProductPrice', id, {
      vendorId: existing.vendorId,
      productId: existing.productId,
      unitPrice: existing.unitPrice.toString(),
      minQuantity: existing.minQuantity.toString(),
    });
    return removed;
  }

  async getSuggestedVendorPrice(
    tenantId: string,
    companyId: string,
    vendorId: string,
    productId: string,
    quantity: number,
    opts: { uomId?: string | null; date?: Date; currencyCode?: string } = {},
  ): Promise<VendorProductPriceDto | null> {
    return this.purchaseRepository.findApplicableVendorPrice(
      tenantId,
      companyId,
      vendorId,
      productId,
      quantity,
      opts,
    );
  }

  async createAlternativeRfq(
    tenantId: string,
    companyId: string,
    userId: string,
    payload: { sourceRfqId: string; targetVendorId: string; notes?: string },
  ): Promise<PurchaseOrderDetailDto> {
    const source = await this.purchaseRepository.findById(tenantId, companyId, payload.sourceRfqId);
    if (!source) throw new NotFoundException('The source RFQ was not found');

    if (source.vendorId === payload.targetVendorId) {
      throw new BadRequestException('The alternative vendor must differ from the original vendor');
    }
    if (!['DRAFT', 'RFQ_SENT', 'TO_APPROVE'].includes(source.status)) {
      throw new BadRequestException('An alternative can only be made from an open RFQ (not a confirmed or cancelled order)');
    }

    // Validate target vendor before anything is written
    const vendor = await this.prisma.contact.findFirst({
      where: { id: payload.targetVendorId, tenantId, companyId, isActive: true },
      include: { addresses: { where: { isPrimary: true }, take: 1 } },
    });
    if (!vendor) throw new NotFoundException('The alternative vendor was not found');

    let groupId = source.alternativeGroupId;
    if (!groupId) {
      // Give the source its group only if it still has none: of several alternatives made at once the first claims the group and
      // the others join it, instead of each writing its own and leaving the alternatives spread over different groups
      await this.prisma.purchaseOrder.updateMany({
        where: { id: source.id, tenantId, companyId, alternativeGroupId: null },
        data: { alternativeGroupId: randomUUID() },
      });
      const claimed = await this.prisma.purchaseOrder.findFirst({
        where: { id: source.id, tenantId, companyId },
        select: { alternativeGroupId: true },
      });
      groupId = claimed?.alternativeGroupId ?? null;
      if (!groupId) throw new ConflictException('This document was changed by another user. Reload and try again');
    }

    const primaryAddress = vendor.addresses[0];
    const vendorAddressSnapshot = primaryAddress
      ? [primaryAddress.street, primaryAddress.city, primaryAddress.postalCode]
        .filter(Boolean)
        .join(', ')
      : null;

    // Check if target vendor has price lists for these products
    const linesToClone = await Promise.all(
      source.lines.map(async (l) => {
        let unitPrice = Number(l.unitPrice);
        let leadTimeDays = l.leadTimeDays ?? 1;

        if (l.productId) {
          const suggested = await this.purchaseRepository.findApplicableVendorPrice(
            tenantId,
            companyId,
            vendor.id,
            l.productId,
            Number(l.quantity),
            { uomId: l.uomId, date: new Date(), currencyCode: source.currencyCode },
          );
          if (suggested) {
            unitPrice = Number(suggested.unitPrice);
            leadTimeDays = suggested.leadTimeDays;
          }
        }

        const qtyDecimal = new Prisma.Decimal(Number(l.quantity));
        const priceDecimal = new Prisma.Decimal(unitPrice);
        const discPercentDecimal = new Prisma.Decimal(Number(l.discountPercent) || 0);
        const tax = {
          taxCodeId: l.taxCodeId,
          taxNameSnapshot: l.taxName,
          taxRate: new Prisma.Decimal(l.taxRate),
          taxDppNumerator: l.taxDppNumerator,
          taxDppDenominator: l.taxDppDenominator,
          taxPriceIncluded: l.taxPriceIncluded,
          withholdingTaxCodeId: l.withholdingTaxCodeId,
          analyticDistribution: readDistribution(l.analyticDistribution),
          withholdingTaxNameSnapshot: l.withholdingTaxName,
          withholdingTaxType: l.withholdingTaxType,
          withholdingTaxObjectCode: l.withholdingTaxObjectCode,
          withholdingTaxRate: new Prisma.Decimal(l.withholdingTaxRate ?? 0),
        };
        const { subtotal, discountAmount, totalAmount, taxBase, taxAmount, withholdingTaxAmount } = taxedLineAmounts(
          qtyDecimal,
          priceDecimal,
          discPercentDecimal,
          taxRuleOfLine(tax),
          withholdingRuleOfLine(tax),
        );

        return {
          ...tax,
          taxBase,
          taxAmount,
          withholdingTaxAmount,
          productId: l.productId,
          productNameSnapshot: l.productNameSnapshot,
          productSkuSnapshot: l.productSkuSnapshot,
          description: l.description,
          quantity: qtyDecimal,
          uomId: l.uomId,
          uomNameSnapshot: l.uomNameSnapshot,
          unitPrice: priceDecimal,
          discountPercent: discPercentDecimal,
          subtotal,
          discountAmount,
          totalAmount,
          leadTimeDays,
        };
      }),
    );

    const { subtotal, discountTotal, taxTotal, withholdingTaxTotal, totalAmount } = totalsOf(linesToClone);
    const salesLines = new Map(
      (await this.prisma.purchaseOrderLine.findMany({ where: { purchaseOrderId: source.id }, select: { id: true, salesOrderLineId: true } })).map((l) => [l.id, l.salesOrderLineId]),
    );

    const createdId = await this.prisma.$transaction(async (tx) => {
      const year = new Date().getFullYear();
      const documentNumber = await this.purchaseRepository.generateDocumentNumber(
        tenantId,
        companyId,
        year,
        tx,
      );

      const created = await this.purchaseRepository.create(
        tenantId,
        companyId,
        {
          documentNumber,
          vendorId: vendor.id,
          vendorReference: null,
          status: 'DRAFT',
          orderDate: new Date(),
          expectedArrivalDate: source.expectedArrivalDate
            ? new Date(source.expectedArrivalDate)
            : null,
          warehouseId: source.warehouseId,
          salesOrderId: source.salesOrderId ?? null,
          dropshipContactId: source.dropshipContactId ?? null,
          paymentTermId: source.paymentTermId ?? null,
          currencyCode: source.currencyCode,
          vendorNameSnapshot: vendor.name,
          vendorAddressSnapshot,
          vendorPhoneSnapshot: vendor.phone || vendor.mobile || null,
          vendorEmailSnapshot: vendor.email || null,
          subtotal,
          discountTotal,
          taxTotal,
          withholdingTaxTotal,
          totalAmount,
          notes: payload.notes?.trim() || `Alternative quotation for ${source.documentNumber}`,
          termsAndConditions: source.termsAndConditions,
          alternativeGroupId: groupId,
          createdById: userId,
        },
        linesToClone.map((l, idx) => ({
          tenantId,
          companyId,
          sequence: idx + 1,
          salesOrderLineId: salesLines.get(source.lines[idx]!.id) ?? null,
          productId: l.productId || null,
          productNameSnapshot: l.productNameSnapshot,
          productSkuSnapshot: l.productSkuSnapshot,
          description: l.description,
          quantity: l.quantity,
          uomId: l.uomId,
          uomNameSnapshot: l.uomNameSnapshot,
          unitPrice: l.unitPrice,
          discountPercent: l.discountPercent,
          subtotal: l.subtotal,
          discountAmount: l.discountAmount,
          totalAmount: l.totalAmount,
          leadTimeDays: l.leadTimeDays,
          analyticDistribution: distributionJson(l.analyticDistribution ?? null),
          ...taxFieldsOf(l),
        })),
        tx,
      );

      return created.id;
    });

    const result = await this.purchaseRepository.findById(tenantId, companyId, createdId);
    if (!result) throw new NotFoundException('The order could not be loaded after it was created');
    await this.trace(tenantId, companyId, userId, 'purchase.order.created', 'PurchaseOrder', createdId, { documentNumber: result.documentNumber, totalAmount: result.totalAmount });
    return result;
  }

  async getPriceComparison(
    tenantId: string,
    companyId: string,
    alternativeGroupId: string,
  ): Promise<PriceComparisonGroupDto> {
    return this.purchaseRepository.getPriceComparison(tenantId, companyId, alternativeGroupId);
  }

  async generateOrderPdf(
    tenantId: string,
    companyId: string,
    id: string,
    type: 'rfq' | 'po',
  ): Promise<Buffer> {
    const order = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!order) throw new NotFoundException('Purchase order not found');

    const company = await this.companyProfile.documentHeader(tenantId, companyId);

    const shipTo = order.dropshipContactId
      ? await this.prisma.contact.findFirst({ where: { id: order.dropshipContactId, tenantId, companyId }, select: { name: true, phone: true, mobile: true, addresses: true } })
      : null;

    const isRfq = type === 'rfq' || order.status === 'DRAFT' || order.status === 'RFQ_SENT' || order.status === 'TO_APPROVE';

    return this.pdfService.generateCommercialDocumentPdf({
      documentType: isRfq ? 'RFQ' : 'PURCHASE_ORDER',
      documentTitle: isRfq
        ? 'PERMINTAAN PENAWARAN HARGA (RFQ)'
        : 'SURAT PESANAN PEMBELIAN (PURCHASE ORDER)',
      documentNumber: order.documentNumber,
      date: new Date(order.orderDate).toLocaleDateString('id-ID', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }),
      validOrArrivalDateLabel: 'Perkiraan Tanggal Tiba',
      validOrArrivalDate: order.expectedArrivalDate
        ? new Date(order.expectedArrivalDate).toLocaleDateString('id-ID', {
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
        label: 'Vendor / Pemasok',
        name: order.vendorNameSnapshot,
        address: order.vendorAddressSnapshot,
        phone: order.vendorPhoneSnapshot,
        email: order.vendorEmailSnapshot,
        reference: order.vendorReference,
      },
      shipTo: shipTo && { name: shipTo.name, address: addressLine(pickAddress(shipTo.addresses, 'DELIVERY')), phone: shipTo.phone ?? shipTo.mobile },
      creatorName: order.creatorName,
      currencyCode: order.currencyCode,
      lines: order.lines.map((l) => ({
        sequence: l.sequence,
        productName: l.productNameSnapshot,
        sku: l.productSkuSnapshot,
        description: l.description,
        quantity: Number(l.quantity),
        uom: l.uomNameSnapshot,
        unitPrice: Number(l.unitPrice),
        discountPercent: Number(l.discountPercent),
        totalAmount: Number(l.totalAmount),
      })),
      taxRows: taxRowsFor(order.lines, order.untaxedTotal),
      subtotal: Number(order.subtotal),
      discountTotal: Number(order.discountTotal),
      totalAmount: Number(order.totalAmount),
      notes: order.notes,
      termsAndConditions: order.termsAndConditions,
    });
  }

  // EMAIL (Odoo "Send by Email": RFQ before confirmation, purchase order after)

  async sendOrderEmail(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: SendPurchaseOrderEmailDto,
  ): Promise<{ success: true; mailLogId: string; recipientEmail: string; sentAt: string; order: PurchaseOrderDetailDto }> {
    const order = await this.purchaseRepository.findById(tenantId, companyId, id);
    if (!order) throw new NotFoundException('Purchase order not found');
    if (order.status === 'CANCELLED') throw new BadRequestException('A cancelled order cannot be sent to the vendor');

    const isRfq = order.status === 'DRAFT' || order.status === 'RFQ_SENT' || order.status === 'TO_APPROVE';
    const vendor = await this.prisma.contact.findFirst({ where: { id: order.vendorId, tenantId, companyId }, select: { email: true } });
    const recipientEmail = dto.recipientEmail?.trim() || vendor?.email?.trim() || order.vendorEmailSnapshot?.trim();
    if (!recipientEmail) throw new BadRequestException('The vendor has no email address. Enter a recipient or add an email to the vendor');

    const header = await this.companyProfile.documentHeader(tenantId, companyId);
    const attachment = dto.attachPdf === false
      ? null
      : { buffer: await this.generateOrderPdf(tenantId, companyId, id, isRfq ? 'rfq' : 'po'), filename: `${order.documentNumber.replace(/\//g, '-')}.pdf` };

    const sent = await this.mail.sendDocumentEmail(
      { tenantId, companyId, userId },
      {
        recipientEmail,
        recipientName: dto.recipientName?.trim() || order.vendorNameSnapshot,
        subject: dto.subject?.trim() || `${isRfq ? 'Request for Quotation' : 'Purchase Order'} ${order.documentNumber}`,
        bodyText: dto.bodyText?.trim() || orderEmailBody(order, isRfq, header.name),
        documentType: 'PURCHASE_ORDER',
        documentId: id,
        documentNumber: order.documentNumber,
        attachment,
      },
    );

    // Conditional on DRAFT: the PDF and the mail took time, and an RFQ confirmed meanwhile must not go back to sent
    if (order.status === 'DRAFT') await this.purchaseRepository.transition(tenantId, companyId, id, ['DRAFT'], 'RFQ_SENT', { updatedById: userId });
    await this.trace(tenantId, companyId, userId, 'purchase.order.emailed', 'PurchaseOrder', id, { documentNumber: order.documentNumber, recipientEmail });

    const updated = await this.purchaseRepository.findById(tenantId, companyId, id);
    return { success: true, mailLogId: sent.id, recipientEmail, sentAt: sent.sentAt, order: updated! };
  }

  private async validateAndCalculateLines(
    tenantId: string,
    companyId: string,
    lines: Array<{
      productId?: string | null;
      description?: string | null;
      quantity: number;
      uomId: string;
      unitPrice: number;
      discountPercent?: number;
      leadTimeDays?: number;
      taxCodeId?: string | null;
      withholdingTaxCodeId?: string | null;
      analyticDistribution?: Record<string, number> | null;
    }>,
  ) {
    const [taxCodes, withholdingCodes] = await Promise.all([
      this.taxes.resolveForLines(
        this.prisma,
        tenantId,
        companyId,
        lines.map((l) => l.taxCodeId).filter((v): v is string => Boolean(v)),
        'PURCHASE',
      ),
      this.taxes.resolveWithholdingForLines(
        this.prisma,
        tenantId,
        companyId,
        lines.map((l) => l.withholdingTaxCodeId).filter((v): v is string => Boolean(v)),
        'PURCHASE',
      ),
    ]);
    const productIds = lines.map((l) => l.productId).filter(Boolean) as string[];
    const uomIds = lines.map((l) => l.uomId);

    const [products, uoms] = await Promise.all([
      productIds.length > 0
        ? this.prisma.product.findMany({
          where: { id: { in: productIds }, tenantId, companyId, isActive: true },
          include: { baseUom: true },
        })
        : [],
      this.prisma.uom.findMany({
        where: { id: { in: uomIds }, tenantId, isActive: true },
      }),
    ]);

    const productMap = new Map(products.map((p) => [p.id, p]));
    const uomMap = new Map(uoms.map((u) => [u.id, u]));
    const distributions = await Promise.all(lines.map((l) => validateDistribution(this.prisma, tenantId, companyId, l.analyticDistribution)));

    return lines.map((l, lineIndex) => {
      let productName = 'Barang / Jasa Non-Katalog';
      let productSku: string | null = null;

      if (l.productId) {
        const prod = productMap.get(l.productId);
        if (!prod) {
          throw new NotFoundException(`Product with ID "${l.productId}" not found or inactive`);
        }
        if (!prod.canBePurchased) {
          throw new BadRequestException(`Product "${prod.name}" cannot be purchased (canBePurchased = false)`);
        }

        productName = prod.name;
        productSku = prod.internalReference;
      }

      const uom = uomMap.get(l.uomId);
      if (!uom) {
        throw new NotFoundException(`Unit of measure with ID "${l.uomId}" is invalid`);
      }

      // If product has a baseUom, ensure line UoM belongs to the same category
      if (l.productId) {
        const prod = productMap.get(l.productId);
        if (prod && prod.baseUom && prod.baseUom.categoryId !== uom.categoryId) {
          throw new BadRequestException(
            `Unit "${uom.name}" does not match the unit category of product "${prod.name}"`,
          );
        }
      }

      const qtyDecimal = new Prisma.Decimal(l.quantity);
      const priceDecimal = new Prisma.Decimal(l.unitPrice);
      const discPercentDecimal = new Prisma.Decimal(l.discountPercent || 0);

      // Amounts, PPN, and PPh withholding from the shared calculator (2-decimal lines, whole-Rupiah tax)
      const amounts = taxedLine(
        qtyDecimal,
        priceDecimal,
        discPercentDecimal,
        l.taxCodeId ? taxCodes.get(l.taxCodeId)! : null,
        l.withholdingTaxCodeId ? withholdingCodes.get(l.withholdingTaxCodeId)! : null,
      );

      assertFitsMoney([amounts.subtotal, amounts.discountAmount, amounts.totalAmount, amounts.taxAmount, amounts.withholdingTaxAmount], `amount of line ${lineIndex + 1}`);

      return {
        ...amounts,
        productId: l.productId || null,
        productNameSnapshot: productName,
        productSkuSnapshot: productSku,
        description: l.description?.trim() || null,
        quantity: qtyDecimal,
        uomId: uom.id,
        uomNameSnapshot: uom.name,
        unitPrice: priceDecimal,
        discountPercent: discPercentDecimal,
        leadTimeDays: l.leadTimeDays ?? 1,
        analyticDistribution: distributions[lineIndex] ?? null,
      };
    });
  }
}
