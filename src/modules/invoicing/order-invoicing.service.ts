import { jakartaDay } from '../../common/date-range';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ContactInvoicingSummaryDto, GeneratedInvoiceResult, OrderInvoicingSummaryDto } from '@nusa-erp/core-manifest';
import { computePaymentSchedule } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { assertActiveContactLocked } from '../../common/sql/contact-lock';
import { InvoicingRepository, invoiceRefSelect, toRef } from './invoicing.repository';
import { LedgerService } from './ledger.service';
import { InvoicePartner, InvoicesService, InvoicingActor, LineCreate, TX_OPTIONS, partnerSnapshot, totalsOf } from './invoices.service';
import { OrderKind, OrderLineInfo, OrderQuantitiesService } from './order-quantities.service';
import { ZERO, formatIdr, money } from './invoicing.constants';
import { TaxSnapshot, snapshotOfLine, taxRuleOfLine, taxedLineAmounts, withTaxDiscount, withholdingRuleOfLine } from '../../core/taxes/tax-amounts';
import { CreateFromPurchaseOrderDto, CreateFromSalesOrderDto } from './dto/invoicing.dto';

const ACTIVE = ['DRAFT', 'POSTED'] as const;

@Injectable()
export class OrderInvoicingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: InvoicingRepository,
    private readonly ledger: LedgerService,
    private readonly invoices: InvoicesService,
    private readonly quantities: OrderQuantitiesService,
  ) { }

  // GENERATION (drafts only — never posted automatically)

  async fromSalesOrder(actor: InvoicingActor, salesOrderId: string, dto: CreateFromSalesOrderDto): Promise<GeneratedInvoiceResult> {
    const replay = await this.byRequestKey(actor, dto.requestKey, { salesOrderId, isDownPayment: dto.kind !== 'REGULAR' });
    if (replay) return replay;
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
    if (dto.basis === 'DELIVERED' && !(await this.quantities.inventoryInstalled(this.prisma, actor.tenantId))) {
      throw new BadRequestException('Penagihan berdasarkan pengiriman membutuhkan modul Inventory');
    }

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        await this.lockConfirmed(tx, actor, 'sales', salesOrderId);
        const so = await tx.salesOrder.findUniqueOrThrow({
          where: { id: salesOrderId },
          select: { customerId: true, documentNumber: true, totalAmount: true, paymentTermId: true },
        });
        const partner = await this.invoices.resolvePartner(actor, so.customerId, 'CUSTOMER');

        if (dto.kind === 'REGULAR') {
          const existing = await tx.invoice.findFirst({
            where: { salesOrderId, documentType: { in: ['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE'] }, isDownPayment: false, status: 'DRAFT' },
            select: invoiceRefSelect,
          });
          if (existing) return { invoice: toRef(existing), created: false };

          const basis = dto.basis ?? 'ORDERED';
          const { deltas, usingShipped } = await this.lineDeltas(tx, actor, 'sales', salesOrderId, basis);
          const lines = this.linesOf(actor, 'sales', deltas, 'INVOICE');
          // A discount (loyalty reward) of the order goes along with the first product lines billed; on its own it is never an invoice
          if (lines.length > 0) lines.push(...(await this.rewardLines(tx, actor, salesOrderId, lines.length)));
          if (lines.length === 0) {
            // Odoo qty_to_invoice < 0: more was invoiced than delivered (a return after invoicing); the excess is credited
            const creditLines = this.linesOf(actor, 'sales', deltas, 'CREDIT');
            if (creditLines.length === 0) throw this.nothingToInvoice('sales', usingShipped);
            return this.createDraft(tx, actor, {
              documentType: 'CUSTOMER_CREDIT_NOTE',
              partner,
              salesOrderId,
              basis,
              requestKey: dto.requestKey,
              notes: `Credit for the excess invoiced quantities of ${so.documentNumber}`,
              lines: creditLines,
            });
          }
          const productTotal = totalsOf(lines).totalAmount;
          lines.push(...(await this.downPaymentDeductions(tx, actor, salesOrderId, productTotal, lines.length)));
          return this.createDraft(tx, actor, {
            documentType: 'CUSTOMER_INVOICE',
            partner,
            salesOrderId,
            paymentTermId: so.paymentTermId,
            basis,
            requestKey: dto.requestKey,
            notes: `Ditagih dari ${so.documentNumber}`,
            lines,
          });
        }

        // Down payment: a liability until the final invoice deducts it, never revenue on its own
        const amount = dto.kind === 'DOWN_PAYMENT_PERCENT'
          ? money(so.totalAmount.mul(this.required(dto.percent, 'The down payment percentage is required')).div(100))
          : money(this.required(dto.amount, 'The down payment amount is required'));
        if (!amount.gt(0)) throw new BadRequestException('The down payment amount must be greater than 0');
        const committed = (await this.quantities.undeductedDownPayments(tx, salesOrderId, ACTIVE)).add(await this.quantities.regularInvoicedAmount(tx, salesOrderId, ACTIVE));
        const remaining = so.totalAmount.sub(committed);
        if (amount.gt(remaining)) {
          throw new BadRequestException(`The down payment ${formatIdr(amount)} exceeds the order amount not yet invoiced ${formatIdr(Prisma.Decimal.max(remaining, ZERO))}`);
        }
        const label = dto.kind === 'DOWN_PAYMENT_PERCENT' ? `Uang muka ${new Prisma.Decimal(dto.percent!).toString()}% untuk ${so.documentNumber}` : `Uang muka untuk ${so.documentNumber}`;
        const one = new Prisma.Decimal(1);
        const dpTax = await this.downPaymentTax(tx, salesOrderId);
        return this.createDraft(tx, actor, {
          documentType: 'CUSTOMER_INVOICE',
          isDownPayment: true,
          partner,
          salesOrderId,
          paymentTermId: so.paymentTermId,
          requestKey: dto.requestKey,
          notes: label,
          lines: [
            {
              tenantId: actor.tenantId,
              companyId: actor.companyId,
              sequence: 1,
              lineKind: 'DOWN_PAYMENT',
              productNameSnapshot: label,
              quantity: one,
              unitPrice: amount,
              discountPercent: ZERO,
              ...dpTax,
              ...taxedLineAmounts(one, amount, ZERO, taxRuleOfLine(dpTax)),
            },
          ],
        });
      }, TX_OPTIONS);
      await this.afterGenerate(actor, result, { salesOrderId, kind: dto.kind });
      return result;
    } catch (err) {
      return this.replayOnRace(actor, dto.requestKey, err, { salesOrderId, isDownPayment: dto.kind !== 'REGULAR' });
    }
  }

  /**
   * The invoice of one subscription period (Sales > Subscriptions). The whole order is billed every period. The invoice and the move of
   * the order's next invoice date to `period.next` are one transaction under the order row lock: the date must still be the start of
   * the period that was read, otherwise somebody billed it already (409), so a repeated or concurrent call never bills a period twice
   * and a crash never leaves a billed period with a date that has not moved. The request key (order + period) keeps a draft left by
   * an older run from being duplicated: that run is only completed by moving the date.
   */
  async recurringFromSalesOrder(actor: InvoicingActor, salesOrderId: string, period: { start: Date; next: Date }): Promise<GeneratedInvoiceResult> {
    const periodKey = period.start.toISOString().slice(0, 10);
    const requestKey = `sub-${salesOrderId}-${periodKey}`;
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockConfirmed(tx, actor, 'sales', salesOrderId);
      const so = await tx.salesOrder.findUniqueOrThrow({
        where: { id: salesOrderId },
        select: { customerId: true, documentNumber: true, paymentTermId: true, subscriptionState: true, nextInvoiceDate: true },
      });
      if (so.subscriptionState !== 'IN_PROGRESS' || so.nextInvoiceDate?.getTime() !== period.start.getTime()) {
        throw new ConflictException('This subscription period was already invoiced or the subscription changed. Reload it and try again.');
      }
      const moveDate = () => tx.salesOrder.update({ where: { id: salesOrderId }, data: { nextInvoiceDate: period.next } });

      const earlier = await tx.invoice.findUnique({
        where: { companyId_requestKey: { companyId: actor.companyId, requestKey } },
        select: { ...invoiceRefSelect, salesOrderId: true },
      });
      if (earlier) {
        if (earlier.salesOrderId !== salesOrderId) throw new ConflictException('This request key was already used for another invoice');
        await moveDate();
        return { invoice: toRef(earlier), created: false };
      }

      const partner = await this.invoices.resolvePartner(actor, so.customerId, 'CUSTOMER');
      const lines = await this.invoiceableLines(tx, actor, 'sales', salesOrderId, 'RECURRING');
      const created = await this.createDraft(tx, actor, {
        documentType: 'CUSTOMER_INVOICE',
        partner,
        salesOrderId,
        paymentTermId: so.paymentTermId,
        basis: 'RECURRING',
        requestKey,
        notes: `Langganan ${so.documentNumber}, periode ${periodKey}`,
        lines,
        keepOrderStatus: true,
      });
      await moveDate();
      return created;
    }, TX_OPTIONS);
    await this.afterGenerate(actor, result, { salesOrderId, kind: 'RECURRING', period: periodKey });
    return result;
  }

  async fromPurchaseOrder(actor: InvoicingActor, purchaseOrderId: string, dto: CreateFromPurchaseOrderDto): Promise<GeneratedInvoiceResult> {
    const replay = await this.byRequestKey(actor, dto.requestKey, { purchaseOrderId });
    if (replay) return replay;
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
    if (dto.basis === 'RECEIVED' && !(await this.quantities.inventoryInstalled(this.prisma, actor.tenantId))) {
      throw new BadRequestException('Penagihan berdasarkan penerimaan membutuhkan modul Inventory');
    }
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        await this.lockConfirmed(tx, actor, 'purchase', purchaseOrderId);
        const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: purchaseOrderId }, select: { vendorId: true, documentNumber: true, paymentTermId: true } });
        const partner = await this.invoices.resolvePartner(actor, po.vendorId, 'VENDOR');
        const existing = await tx.invoice.findFirst({ where: { purchaseOrderId, documentType: 'VENDOR_BILL', status: 'DRAFT' }, select: invoiceRefSelect });
        if (existing) return { invoice: toRef(existing), created: false };
        const lines = await this.invoiceableLines(tx, actor, 'purchase', purchaseOrderId, dto.basis ?? 'ORDERED');
        return this.createDraft(tx, actor, {
          documentType: 'VENDOR_BILL',
          partner,
          purchaseOrderId,
          paymentTermId: po.paymentTermId,
          basis: dto.basis ?? 'ORDERED',
          requestKey: dto.requestKey,
          notes: `Ditagih dari ${po.documentNumber}`,
          lines,
        });
      }, TX_OPTIONS);
      await this.afterGenerate(actor, result, { purchaseOrderId });
      return result;
    } catch (err) {
      return this.replayOnRace(actor, dto.requestKey, err, { purchaseOrderId });
    }
  }

  async orderSummary(actor: InvoicingActor, kind: OrderKind, orderId: string): Promise<OrderInvoicingSummaryDto> {
    const link = kind === 'sales' ? { salesOrderId: orderId } : { purchaseOrderId: orderId };
    const order = kind === 'sales'
      ? await this.prisma.salesOrder.findFirst({ where: { id: orderId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { totalAmount: true } })
      : await this.prisma.purchaseOrder.findFirst({ where: { id: orderId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { totalAmount: true } });
    if (!order) throw new NotFoundException('Order not found');
    const docs = await this.prisma.invoice.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId, ...link }, select: invoiceRefSelect, orderBy: { createdAt: 'asc' } });
    const refs = docs.map(toRef);
    const isCredit = (t: string) => t.endsWith('CREDIT_NOTE');
    const live = docs.filter((d) => d.status !== 'CANCELLED');
    const net = (filter: (d: (typeof docs)[number]) => boolean) =>
      live.filter(filter).reduce((acc, d) => (isCredit(d.documentType) ? acc.sub(d.totalAmount) : acc.add(d.totalAmount)), ZERO);

    let downPaymentUndeducted = ZERO;
    if (kind === 'sales') {
      for (const dp of docs.filter((d) => d.isDownPayment && d.status === 'POSTED' && !isCredit(d.documentType))) {
        const remaining = dp.totalAmount.sub(await this.quantities.creditedAmount(this.prisma, dp.id)).sub(await this.quantities.deductedAmount(this.prisma, dp.id));
        if (remaining.gt(ZERO)) downPaymentUndeducted = downPaymentUndeducted.add(remaining);
      }
    }
    return {
      orderTotal: order.totalAmount.toFixed(2),
      invoicedAmount: (kind === 'sales' ? await this.quantities.regularInvoicedAmount(this.prisma, orderId, ACTIVE) : net((d) => !d.isDownPayment)).toFixed(2),
      downPaymentTotal: net((d) => d.isDownPayment).toFixed(2),
      downPaymentUndeducted: downPaymentUndeducted.toFixed(2),
      invoices: refs.filter((r) => !r.isDownPayment && !isCredit(r.documentType)),
      downPayments: refs.filter((r) => r.isDownPayment && !isCredit(r.documentType)),
      creditNotes: refs.filter((r) => isCredit(r.documentType)),
    };
  }

  /** `db` is the caller's transaction when it has one: the credit check runs inside the confirm transaction and must not take a second connection */
  async contactSummary(actor: InvoicingActor, contactId: string, db: Prisma.TransactionClient | PrismaService = this.prisma): Promise<ContactInvoicingSummaryDto> {
    const base = { tenantId: actor.tenantId, companyId: actor.companyId, partnerId: contactId };
    // Open (unapplied) credit notes net against what the partner owes, as in the aged balances
    const due = async (documentType: 'CUSTOMER_INVOICE' | 'VENDOR_BILL') => {
      const open = async (type: 'CUSTOMER_INVOICE' | 'VENDOR_BILL' | 'CUSTOMER_CREDIT_NOTE' | 'VENDOR_CREDIT_NOTE') => {
        const agg = await db.invoice.aggregate({ where: { ...base, documentType: type, status: 'POSTED' }, _sum: { totalAmount: true, amountPaid: true } });
        return (agg._sum.totalAmount ?? ZERO).sub(agg._sum.amountPaid ?? ZERO);
      };
      const [invoiced, credited] = await Promise.all([open(documentType), open(documentType === 'CUSTOMER_INVOICE' ? 'CUSTOMER_CREDIT_NOTE' : 'VENDOR_CREDIT_NOTE')]);
      return invoiced.sub(credited);
    };
    const [customerInvoices, vendorBills, payments, receivableDueGross, payableDueGross, contact, invoicedByType] = await Promise.all([
      db.invoice.count({ where: { ...base, documentType: 'CUSTOMER_INVOICE' } }),
      db.invoice.count({ where: { ...base, documentType: 'VENDOR_BILL' } }),
      db.payment.count({ where: base }),
      due('CUSTOMER_INVOICE'),
      due('VENDOR_BILL'),
      db.contact.findFirst({
        where: { id: contactId, tenantId: actor.tenantId, companyId: actor.companyId },
        select: { creditLimit: true },
      }),
      db.invoice.groupBy({ by: ['documentType'], where: { ...base, documentType: { in: ['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE'] }, status: 'POSTED' }, _sum: { totalAmount: true }, _min: { invoiceDate: true } }),
    ]);

    // What the customer paid ahead or over is not owed: the credit limit works on the net balance (Odoo counts the open credits too)
    const customerCredit = (await this.repo.unallocatedPayments(db, actor.tenantId, actor.companyId, { partnerId: contactId, partnerType: 'CUSTOMER', direction: 'INBOUND' })).reduce((s, r) => s.add(r.unallocated), ZERO);
    const vendorCredit = (await this.repo.unallocatedPayments(db, actor.tenantId, actor.companyId, { partnerId: contactId, partnerType: 'VENDOR', direction: 'OUTBOUND' })).reduce((s, r) => s.add(r.unallocated), ZERO);
    const receivableDueDec = receivableDueGross.sub(customerCredit);
    const payableDueDec = payableDueGross.sub(vendorCredit);
    const creditLimitDec = contact?.creditLimit ?? ZERO;
    const creditLimit = creditLimitDec.toFixed(2);
    const availableCredit = creditLimitDec.gt(0)
      ? Prisma.Decimal.max(ZERO, creditLimitDec.sub(receivableDueDec)).toFixed(2)
      : '0.00';
    const creditExceeded = creditLimitDec.gt(0) && receivableDueDec.gt(creditLimitDec);

    const invoicedOf = (type: string) => invoicedByType.find((r) => r.documentType === type);
    const totalInvoiced = (invoicedOf('CUSTOMER_INVOICE')?._sum.totalAmount ?? ZERO).sub(invoicedOf('CUSTOMER_CREDIT_NOTE')?._sum.totalAmount ?? ZERO);
    const firstInvoice = invoicedOf('CUSTOMER_INVOICE')?._min.invoiceDate;
    const daysSince = firstInvoice ? Math.max(0, Math.floor((Date.now() - firstInvoice.getTime()) / 86_400_000)) : 0;

    return {
      totalInvoiced: totalInvoiced.toFixed(2),
      daysSalesOutstanding: totalInvoiced.gt(0) && receivableDueDec.gt(0) ? receivableDueDec.div(totalInvoiced).mul(daysSince).round().toNumber() : 0,
      customerInvoices,
      vendorBills,
      payments,
      receivableDue: receivableDueDec.toFixed(2),
      payableDue: payableDueDec.toFixed(2),
      customerCredit: customerCredit.toFixed(2),
      vendorCredit: vendorCredit.toFixed(2),
      creditLimit,
      availableCredit,
      creditExceeded,
    };
  }

  /** The quantity of every order line still to bill: positive to invoice, negative (invoiced more than delivered) to credit */
  private async lineDeltas(tx: Prisma.TransactionClient, actor: InvoicingActor, kind: OrderKind, orderId: string, basis: string) {
    const orderLines = await this.quantities.orderLines(tx, kind, orderId);
    const invoiced = await this.quantities.invoicedQuantities(tx, kind, orderLines.map((l) => l.id), ACTIVE);
    const invInstalled = await this.quantities.inventoryInstalled(tx, actor.tenantId);
    // A subscription invoice bills the whole order every period: what earlier periods billed is not deducted (Odoo recurring invoices)
    const recurring = basis === 'RECURRING';
    const byOrder = basis === 'ORDERED' || recurring;
    const hasReceivedPolicyLine =
      !recurring &&
      kind === 'purchase' &&
      invInstalled &&
      orderLines.some((l) => l.productType === 'GOODS' && l.purchasePolicy === 'RECEIVED');
    const hasDeliveredPolicyLine =
      !recurring &&
      kind === 'sales' &&
      invInstalled &&
      orderLines.some((l) => l.productType === 'GOODS' && l.salesInvoicePolicy === 'DELIVERED');
    const usingShipped = !byOrder || hasReceivedPolicyLine || hasDeliveredPolicyLine;
    const shipped = usingShipped ? await this.quantities.shippedQuantities(tx, kind, orderLines) : null;
    const deltas: Array<{ line: OrderLineInfo; quantity: Prisma.Decimal }> = [];
    for (const l of orderLines) {
      const useShippedForLine =
        l.productType === 'GOODS' &&
        (!byOrder ||
          (!recurring && kind === 'purchase' && invInstalled && l.purchasePolicy === 'RECEIVED') ||
          (!recurring && kind === 'sales' && invInstalled && l.salesInvoicePolicy === 'DELIVERED'));
      // Billing what was delivered is not capped at what was ordered (Odoo bills qty_delivered): the excess of an upsell is invoiced
      const cap = shipped && useShippedForLine ? (kind === 'sales' ? shipped.get(l.id) ?? ZERO : Prisma.Decimal.min(l.quantity, shipped.get(l.id) ?? ZERO)) : l.quantity;
      const quantity = recurring ? cap : cap.sub(invoiced.get(l.id) ?? ZERO);
      if (!quantity.isZero()) deltas.push({ line: l, quantity });
    }
    return { deltas, usingShipped };
  }

  /** Invoice lines for the lines to bill (INVOICE), or credit note lines for the quantities billed in excess (CREDIT) */
  private linesOf(actor: InvoicingActor, kind: OrderKind, deltas: Array<{ line: OrderLineInfo; quantity: Prisma.Decimal }>, direction: 'INVOICE' | 'CREDIT'): LineCreate[] {
    const lines: LineCreate[] = [];
    for (const { line: l, quantity: signed } of deltas) {
      if (direction === 'INVOICE' ? signed.lte(0) : signed.gte(0)) continue;
      const quantity = direction === 'INVOICE' ? signed : signed.neg();
      lines.push({
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        sequence: lines.length + 1,
        lineKind: 'PRODUCT',
        productId: l.productId,
        productNameSnapshot: l.productName,
        productSkuSnapshot: l.productSku,
        productTypeSnapshot: l.productType,
        description: l.description,
        quantity,
        uomId: l.uomId,
        uomNameSnapshot: l.uomName,
        unitPrice: l.unitPrice,
        discountPercent: l.discountPercent,
        ...l.tax,
        ...(l.analyticDistribution ? { analyticDistribution: l.analyticDistribution } : {}),
        ...taxedLineAmounts(quantity, l.unitPrice, l.discountPercent, taxRuleOfLine(l.tax), withholdingRuleOfLine(l.tax)),
        ...(kind === 'sales' ? { salesOrderLineId: l.id } : { purchaseOrderLineId: l.id }),
      });
    }
    return lines;
  }

  /** The discount lines (Discount & Loyalty rewards) of a sales order that no invoice carries yet, as negative invoice lines with the order line's tax snapshot */
  private async rewardLines(tx: Prisma.TransactionClient, actor: InvoicingActor, salesOrderId: string, offset: number): Promise<LineCreate[]> {
    const rewards = await tx.salesOrderLine.findMany({ where: { salesOrderId, lineType: 'REWARD' }, orderBy: { sequence: 'asc' } });
    const invoiced = await this.quantities.invoicedQuantities(tx, 'sales', rewards.map((r) => r.id), ACTIVE);
    return rewards
      .filter((r) => (invoiced.get(r.id) ?? ZERO).lt(r.quantity))
      .map((r, i) => ({
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        sequence: offset + i + 1,
        lineKind: 'PRODUCT' as const,
        productNameSnapshot: r.productNameSnapshot,
        quantity: r.quantity,
        unitPrice: r.unitPrice,
        discountPercent: ZERO,
        ...snapshotOfLine(r),
        ...taxedLineAmounts(r.quantity, r.unitPrice, ZERO, taxRuleOfLine(r)),
        salesOrderLineId: r.id,
      }));
  }

  private nothingToInvoice(kind: OrderKind, usingShipped: boolean): BadRequestException {
    return new BadRequestException(
      !usingShipped
        ? 'Nothing to invoice: all order lines are already invoiced'
        : `Nothing to invoice: no ${kind === 'sales' ? 'delivered' : 'received'} quantity exceeds the quantity already invoiced`,
    );
  }

  private async invoiceableLines(tx: Prisma.TransactionClient, actor: InvoicingActor, kind: OrderKind, orderId: string, basis: string): Promise<LineCreate[]> {
    const { deltas, usingShipped } = await this.lineDeltas(tx, actor, kind, orderId, basis);
    const lines = this.linesOf(actor, kind, deltas, 'INVOICE');
    if (lines.length === 0) throw this.nothingToInvoice(kind, usingShipped);
    return lines;
  }

  /**
   * PPN of a down payment (Faktur Pajak uang muka): the order's tax applied to the paid amount, which includes the tax.
   * Orders whose lines carry different taxes (or a mix of taxed and untaxed lines) cannot be split fairly here.
   */
  private async downPaymentTax(tx: Prisma.TransactionClient, salesOrderId: string): Promise<TaxSnapshot> {
    // Sections, notes and optional lines carry no tax of the order: only the lines that are sold count
    const lines = await tx.salesOrderLine.findMany({ where: { salesOrderId, lineType: 'PRODUCT', isOptional: false } });
    const key = (l: TaxSnapshot) => (l.taxCodeId ? `${l.taxCodeId}|${l.taxRate.toFixed(2)}|${l.taxDppNumerator}/${l.taxDppDenominator}` : 'none');
    const kinds = new Set(lines.map(key));
    if (kinds.size > 1) {
      throw new BadRequestException('A down payment cannot be created for an order with different taxes on its lines. Use the same tax on all lines or invoice without a down payment.');
    }
    const first = lines[0];
    if (!first || !first.taxCodeId) return emptySnapshot;
    return { ...snapshotOfLine(first), taxPriceIncluded: true };
  }

  /** Negative lines deducting posted down payments, capped so the final invoice never goes below zero. */
  private async downPaymentDeductions(tx: Prisma.TransactionClient, actor: InvoicingActor, salesOrderId: string, productTotal: Prisma.Decimal, offset: number): Promise<LineCreate[]> {
    const dps = await tx.invoice.findMany({
      where: { salesOrderId, documentType: 'CUSTOMER_INVOICE', isDownPayment: true, status: 'POSTED' },
      orderBy: { postedAt: 'asc' },
      include: { lines: { where: { lineKind: 'DOWN_PAYMENT' }, take: 1 } },
    });
    const result: LineCreate[] = [];
    let room = productTotal;
    for (const dp of dps) {
      if (!room.gt(0)) break;
      // A down payment that was credited (refunded) has nothing left to deduct
      const remaining = dp.totalAmount.sub(await this.quantities.creditedAmount(tx, dp.id)).sub(await this.quantities.deductedAmount(tx, dp.id));
      const amount = money(Prisma.Decimal.min(remaining, room));
      if (!amount.gt(0)) continue;
      room = room.sub(amount);
      const one = new Prisma.Decimal(1);
      result.push({
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        sequence: offset + result.length + 1,
        lineKind: 'DOWN_PAYMENT_DEDUCTION',
        productNameSnapshot: `Pengurangan uang muka ${dp.documentNumber}`,
        quantity: one,
        unitPrice: amount.neg(),
        discountPercent: ZERO,
        // Deducting the down payment also reverses the PPN it carried (same snapshot, tax-inclusive amount)
        ...(dp.lines[0] ? snapshotOfLine(dp.lines[0]) : {}),
        ...taxedLineAmounts(one, amount.neg(), ZERO, dp.lines[0] ? taxRuleOfLine(dp.lines[0]) : null),
        downPaymentInvoiceId: dp.id,
      });
    }
    return result;
  }

  private async createDraft(
    tx: Prisma.TransactionClient,
    actor: InvoicingActor,
    d: {
      documentType: 'CUSTOMER_INVOICE' | 'CUSTOMER_CREDIT_NOTE' | 'VENDOR_BILL';
      isDownPayment?: boolean;
      partner: InvoicePartner;
      salesOrderId?: string;
      purchaseOrderId?: string;
      paymentTermId?: string | null;
      basis?: string;
      requestKey: string;
      notes: string;
      lines: LineCreate[];
      /** A subscription period: the order stays "to invoice", the next period bills it again */
      keepOrderStatus?: boolean;
    },
  ): Promise<GeneratedInvoiceResult> {
    let dueDate: Date | null = null;
    let taxDiscountPercent: Prisma.Decimal.Value = 0;
    let lines = d.lines;
    if (d.paymentTermId) {
      const term = await tx.paymentTerm.findFirst({
        where: { id: d.paymentTermId, tenantId: actor.tenantId, companyId: actor.companyId },
        include: { lines: { orderBy: { sequence: 'asc' } } },
      });
      // Early payment discount "Always (upon invoice)": taxes are computed on the discounted amount
      if (term?.earlyDiscount && term.discountComputation === 'mixed' && !d.isDownPayment && d.documentType !== 'CUSTOMER_CREDIT_NOTE') {
        taxDiscountPercent = term.discountPercent;
        lines = withTaxDiscount(d.lines, taxDiscountPercent);
      }
      if (term && term.lines.length > 0) {
        const docTotals = totalsOf(lines);
        const schedule = computePaymentSchedule(
          term as any,
          Number(docTotals.totalAmount),
          jakartaDay(),
        );
        if (schedule.length > 0) {
          dueDate = new Date(schedule.map((s) => s.dueDate).sort().at(-1)!);
        }
      }
    }

    await assertActiveContactLocked(tx, actor.tenantId, actor.companyId, d.partner.id, 'Partner not found, inactive, or belongs to another company');
    const so = d.salesOrderId ? await tx.salesOrder.findUniqueOrThrow({ where: { id: d.salesOrderId }, select: { customerReference: true, deliveryAddressSnapshot: true, deliveryDate: true, salespersonId: true } }) : null;
    const salespersonId = so ? await this.invoices.salespersonOf(actor, so.salespersonId, d.partner.salespersonId, actor.userId) : null;
    const created = await tx.invoice.create({
      data: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        documentType: d.documentType,
        vendorReference: so?.customerReference,
        deliveryAddress: (so ? so.deliveryAddressSnapshot : d.partner.deliveryAddress)?.slice(0, 500),
        deliveryDate: so?.deliveryDate,
        salespersonId,
        isDownPayment: d.isDownPayment ?? false,
        ...partnerSnapshot(d.partner),
        salesOrderId: d.salesOrderId,
        purchaseOrderId: d.purchaseOrderId,
        paymentTermId: d.paymentTermId ?? null,
        dueDate,
        invoicingBasis: d.basis ?? null,
        requestKey: d.requestKey,
        notes: d.notes,
        ...totalsOf(lines),
        taxDiscountPercent,
        createdById: actor.userId,
        lines: { create: lines },
      },
      select: invoiceRefSelect,
    });

    if (d.salesOrderId && !d.isDownPayment && !d.keepOrderStatus) {
      await this.quantities.refreshSalesInvoiceStatus(tx, d.salesOrderId);
    }
    if (d.purchaseOrderId && !d.isDownPayment) await this.quantities.refreshPurchaseStatus(tx, d.purchaseOrderId);

    return { invoice: toRef(created), created: true };
  }

  private async lockConfirmed(tx: Prisma.TransactionClient, actor: InvoicingActor, kind: OrderKind, orderId: string) {
    const order = await this.repo.lockOrder(tx, kind, actor.tenantId, actor.companyId, orderId);
    if (!order) throw new NotFoundException(kind === 'sales' ? 'Sales order not found' : 'Purchase order not found');
    if (order.status !== 'CONFIRMED') throw new BadRequestException('An invoice can only be created from a CONFIRMED order');
    return order;
  }

  /**
   * A request key returns the draft it created. It is only the same request when the stored document belongs to the same order and is
   * of the same kind (a down payment or a regular invoice): a key reused for another document is refused, never answered with it.
   */
  private async byRequestKey(actor: InvoicingActor, requestKey: string, expect: { salesOrderId?: string; purchaseOrderId?: string; isDownPayment?: boolean }): Promise<GeneratedInvoiceResult | null> {
    const existing = await this.prisma.invoice.findUnique({
      where: { companyId_requestKey: { companyId: actor.companyId, requestKey } },
      select: { ...invoiceRefSelect, salesOrderId: true, purchaseOrderId: true, isDownPayment: true },
    });
    if (!existing) return null;
    const sameOrder = (expect.salesOrderId === undefined || existing.salesOrderId === expect.salesOrderId) && (expect.purchaseOrderId === undefined || existing.purchaseOrderId === expect.purchaseOrderId);
    const sameKind = expect.isDownPayment === undefined || existing.isDownPayment === expect.isDownPayment;
    if (!sameOrder || !sameKind) throw new ConflictException('This request key was already used for another invoice');
    return { invoice: toRef(existing), created: false };
  }

  /** Two identical concurrent requests: the loser of the unique requestKey race returns the winner's draft. */
  private async replayOnRace(actor: InvoicingActor, requestKey: string, err: unknown, expect: { salesOrderId?: string; purchaseOrderId?: string; isDownPayment?: boolean }): Promise<GeneratedInvoiceResult> {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const replay = await this.byRequestKey(actor, requestKey, expect);
      if (replay) return replay;
    }
    throw err;
  }

  private async afterGenerate(actor: InvoicingActor, result: GeneratedInvoiceResult, payload: Record<string, unknown>) {
    if (result.created) await this.invoices.log(actor, 'invoicing.document.generated', result.invoice.id, payload);
  }

  private required(value: number | undefined, message: string): Prisma.Decimal {
    if (value === undefined || value === null) throw new BadRequestException(message);
    return new Prisma.Decimal(value);
  }
}

const emptySnapshot: TaxSnapshot = {
  taxCodeId: null,
  taxNameSnapshot: null,
  taxRate: new Prisma.Decimal(0),
  taxDppNumerator: 1,
  taxDppDenominator: 1,
  taxPriceIncluded: false,
  withholdingTaxCodeId: null,
  withholdingTaxNameSnapshot: null,
  withholdingTaxType: null,
  withholdingTaxObjectCode: null,
  withholdingTaxRate: new Prisma.Decimal(0),
};
