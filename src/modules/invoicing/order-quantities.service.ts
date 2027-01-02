import { readDistribution } from '../../core/analytics/analytic-distribution';
import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { Invoice, InvoiceLine, Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { utcTimestamp } from '../../common/sql/utc-timestamp';
import { InvoicingRepository } from './invoicing.repository';
import { OrderFulfilmentService, PurchaseLineQuantities, SalesLineQuantities } from '../../core/events/order-fulfilment.service';
import { ZERO, formatIdr } from './invoicing.constants';
import { TaxSnapshot, documentTotals, snapshotOfLine } from '../../core/taxes/tax-amounts';

type Db = Prisma.TransactionClient | PrismaService;
export type OrderKind = 'sales' | 'purchase';

export interface OrderLineInfo {
  id: string;
  productId: string | null;
  productName: string;
  productSku: string | null;
  productType: string | null;
  purchasePolicy: 'ORDERED' | 'RECEIVED';
  salesInvoicePolicy: 'ORDERED' | 'DELIVERED';
  description: string | null;
  quantity: Prisma.Decimal;
  uomId: string;
  uomName: string;
  unitPrice: Prisma.Decimal;
  discountPercent: Prisma.Decimal;
  uomFactor: Prisma.Decimal;
  baseFactor: Prisma.Decimal | null;
  /** What the base unit of the product can be counted in */
  basePrecision: Prisma.Decimal | null;
  /** The order line's tax snapshot, carried onto invoice lines */
  tax: TaxSnapshot;
  /** Analytic tags of a purchase order line, copied onto the vendor bill line */
  analyticDistribution: Record<string, number> | null;
}

const LINE_INCLUDE = {
  product: {
    select: {
      productType: true,
      purchasePolicy: true,
      salesInvoicePolicy: true,
      baseUom: { select: { conversionFactor: true, roundingPrecision: true } },
    },
  },
  uom: { select: { conversionFactor: true } },
} as const;

const ACTIVE = ['DRAFT', 'POSTED'] as const;
const POSTED = ['POSTED'] as const;

/**
 * Order-linked quantity and amount rules shared by draft generation and posting.
 * Reads Sales/Purchase/Inventory tables; the one thing it writes is the invoicing status of a sales order
 * (refreshSalesInvoiceStatus), which only these rules can know.
 */
@Injectable()
export class OrderQuantitiesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: InvoicingRepository,
    private readonly fulfilment: OrderFulfilmentService,
  ) {}

  onModuleInit(): void {
    // Purchase shows what was received and billed per line through the core registry; it never reads these tables itself
    this.fulfilment.registerPurchaseQuantities((db, q) => this.purchaseLineQuantities(db, q.tenantId, q.lineIds));
    this.fulfilment.registerSalesQuantities((db, q) => this.salesLineQuantities(db, q.tenantId, q.lineIds));
  }

  /** Delivered, returned (completed Inventory operations) and invoiced (customer invoices and credit notes) quantity of sales order lines */
  async salesLineQuantities(db: Db, tenantId: string, lineIds: string[]): Promise<Map<string, SalesLineQuantities>> {
    const installations = await db.moduleInstallation.findMany({
      where: { tenantId, moduleId: { in: ['inventory', 'invoicing'] }, status: 'INSTALLED' },
      select: { moduleId: true },
    });
    const installed = new Set(installations.map((i) => i.moduleId));
    const lines = await db.salesOrderLine.findMany({ where: { id: { in: lineIds }, tenantId, lineType: 'PRODUCT' }, include: LINE_INCLUDE });
    const infos = lines.filter((l) => l.uomId && l.uom).map((l) => this.infoOfLine(l));
    const stocked = installed.has('inventory') ? infos.filter((l) => l.productType === 'GOODS' && l.baseFactor) : [];
    const delivered = await this.movedQuantities(db, 'sales', stocked, 'NET');
    const returned = await this.movedQuantities(db, 'sales', stocked, 'RETURNED');
    const invoiced = installed.has('invoicing') ? await this.invoicedQuantities(db, 'sales', infos.map((l) => l.id), ACTIVE) : new Map<string, Prisma.Decimal>();
    const stockedIds = new Set(stocked.map((l) => l.id));
    return new Map(
      infos.map((l) => [
        l.id,
        {
          delivered: stockedIds.has(l.id) ? delivered.get(l.id) ?? ZERO : null,
          returned: stockedIds.has(l.id) ? returned.get(l.id) ?? ZERO : null,
          invoiced: invoiced.get(l.id) ?? ZERO,
        },
      ]),
    );
  }

  /** Received (completed Inventory receipts and returns) and billed (vendor bills and credit notes) quantity of purchase order lines */
  async purchaseLineQuantities(db: Db, tenantId: string, lineIds: string[]): Promise<PurchaseLineQuantities> {
    const installations = await db.moduleInstallation.findMany({
      where: { tenantId, moduleId: { in: ['inventory', 'invoicing'] }, status: 'INSTALLED' },
      select: { moduleId: true },
    });
    const installed = new Set(installations.map((i) => i.moduleId));
    let received = new Map<string, Prisma.Decimal>();
    let billed = new Map<string, Prisma.Decimal>();
    if (installed.has('inventory')) {
      const lines = await db.purchaseOrderLine.findMany({ where: { id: { in: lineIds }, tenantId }, include: LINE_INCLUDE });
      received = await this.shippedQuantities(db, 'purchase', lines.filter((l) => l.uomId && l.uom).map((l) => this.infoOfLine(l)));
    }
    if (installed.has('invoicing')) billed = await this.invoicedQuantities(db, 'purchase', lineIds, ['DRAFT', 'POSTED']);
    return { received, billed };
  }

  private infoOfLine(l: any): OrderLineInfo {
    return {
      id: l.id,
      productId: l.productId,
      productName: l.productNameSnapshot,
      productSku: l.productSkuSnapshot,
      productType: l.product?.productType ?? null,
      purchasePolicy: (l.product?.purchasePolicy ?? 'ORDERED') as 'ORDERED' | 'RECEIVED',
      salesInvoicePolicy: (l.product?.salesInvoicePolicy ?? 'ORDERED') as 'ORDERED' | 'DELIVERED',
      description: l.description,
      quantity: l.quantity,
      uomId: l.uomId!,
      uomName: l.uomNameSnapshot ?? '',
      unitPrice: l.unitPrice,
      discountPercent: l.discountPercent,
      uomFactor: l.uom!.conversionFactor,
      baseFactor: l.product?.baseUom.conversionFactor ?? null,
      basePrecision: l.product?.baseUom.roundingPrecision ?? null,
      tax: snapshotOfLine(l),
      analyticDistribution: readDistribution(l.analyticDistribution),
    };
  }

  async orderLines(db: Db, kind: OrderKind, orderId: string): Promise<OrderLineInfo[]> {
    const include = LINE_INCLUDE;
    const lines = kind === 'sales'
      ? await db.salesOrderLine.findMany({ where: { salesOrderId: orderId, lineType: 'PRODUCT', isOptional: false }, include, orderBy: { sequence: 'asc' } })
      : await db.purchaseOrderLine.findMany({ where: { purchaseOrderId: orderId }, include, orderBy: { sequence: 'asc' } });
    return lines.filter((l: any) => l.uomId && l.uom).map((l: any) => this.infoOfLine(l));
  }

  /**
   * Keeps the invoicing status of a confirmed sales order in step with its documents (Odoo invoice_status): TO_INVOICE while
   * what is invoiced (draft and posted invoices minus posted credit notes) is below the order total, INVOICED once it reaches it,
   * UPSELLING when it is invoiced in full but more was delivered than was ordered. Called whenever an invoice of the order is
   * created, posted or cancelled and when a credit note is posted, inside that transaction. Down payments do not count.
   */
  async refreshSalesInvoiceStatus(tx: Prisma.TransactionClient, salesOrderId: string): Promise<void> {
    const order = await tx.salesOrder.findUnique({ where: { id: salesOrderId }, select: { tenantId: true, status: true, invoiceStatus: true, isSubscription: true } });
    if (!order || order.status !== 'CONFIRMED') return;
    // A subscription is billed again every period, so it is never "invoiced in full": it stays to invoice while it runs
    if (order.isSubscription) {
      if (order.invoiceStatus !== 'TO_INVOICE') await tx.salesOrder.update({ where: { id: salesOrderId }, data: { invoiceStatus: 'TO_INVOICE' } });
      return;
    }
    // By quantity, like Odoo (sale.order.line._compute_invoice_status & sale.order._compute_invoice_status):
    // ORDERED products are invoiceable up to ordered qty; DELIVERED goods products are invoiceable only up to delivered qty.
    const lines = await this.orderLines(tx, 'sales', salesOrderId);
    const invoicedQty = await this.invoicedQuantities(tx, 'sales', lines.map((l) => l.id), ACTIVE);
    const invInstalled = await this.inventoryInstalled(tx, order.tenantId);
    const shipped = invInstalled ? await this.shippedQuantities(tx, 'sales', lines) : new Map<string, Prisma.Decimal>();

    const lineStatuses = lines.map((l) => {
      const invoiced = invoicedQty.get(l.id) ?? ZERO;
      const delivered = shipped.get(l.id) ?? ZERO;
      const onDelivered = invInstalled && l.productType === 'GOODS' && l.salesInvoicePolicy === 'DELIVERED';
      const qtyToInvoice = onDelivered ? delivered.sub(invoiced) : l.quantity.sub(invoiced);
      // Odoo: any quantity to invoice, a negative one too (invoiced more than delivered after a return): the credit note is still due
      if (!qtyToInvoice.isZero()) return 'TO_INVOICE' as const;
      if (!onDelivered && invInstalled && delivered.gt(l.quantity)) return 'UPSELLING' as const;
      if (invoiced.gte(l.quantity)) return 'INVOICED' as const;
      return 'NOTHING' as const;
    });

    let next: 'NOTHING' | 'TO_INVOICE' | 'INVOICED' | 'UPSELLING' = 'NOTHING';
    if (lineStatuses.some((s) => s === 'TO_INVOICE')) {
      next = 'TO_INVOICE';
    } else if (lineStatuses.length > 0 && lineStatuses.every((s) => s === 'INVOICED')) {
      next = 'INVOICED';
    } else if (lineStatuses.length > 0 && lineStatuses.every((s) => s === 'INVOICED' || s === 'UPSELLING')) {
      next = 'UPSELLING';
    }
    if (next !== order.invoiceStatus) await tx.salesOrder.update({ where: { id: salesOrderId }, data: { invoiceStatus: next } });
  }

  /**
   * Keeps the billing and receipt status of a purchase order in step with its documents (Odoo invoice_status and receipt_status).
   * Receipt: PENDING until something is received, PARTIAL while some line is short, FULL once every goods line is received in full
   * (NOTHING without goods lines or without Inventory). Billing: TO_INVOICE while some line has a quantity left to bill (what was
   * ordered, or only what was received for a product billed on receipt), INVOICED once everything that can be billed is, NOTHING
   * while nothing can be billed yet. A cancelled or unconfirmed order has neither. Runs inside the transaction that changed the
   * bills, or after the one that validated a receipt.
   */
  async refreshPurchaseStatus(db: Db, purchaseOrderId: string): Promise<void> {
    const order = await db.purchaseOrder.findUnique({ where: { id: purchaseOrderId }, select: { tenantId: true, status: true, invoiceStatus: true, receiptStatus: true } });
    if (!order) return;
    let invoiceStatus: 'NOTHING' | 'TO_INVOICE' | 'INVOICED' = 'NOTHING';
    let receiptStatus: 'NOTHING' | 'PENDING' | 'PARTIAL' | 'FULL' = 'NOTHING';
    if (order.status === 'CONFIRMED') {
      // Include non-catalog lines (productId = null) for billing status; only GOODS catalog lines track receipts
      const lines = await this.orderLines(db, 'purchase', purchaseOrderId);
      const invInstalled = await this.inventoryInstalled(db, order.tenantId);
      const received = invInstalled ? await this.shippedQuantities(db, 'purchase', lines) : new Map<string, Prisma.Decimal>();
      const billed = await this.invoicedQuantities(db, 'purchase', lines.map((l) => l.id), ACTIVE);
      const goods = invInstalled ? lines.filter((l) => l.productId && l.productType === 'GOODS') : [];
      if (goods.length > 0) {
        const total = goods.reduce((sum, l) => sum.add(received.get(l.id) ?? ZERO), ZERO);
        receiptStatus = total.lte(0) ? 'PENDING' : goods.every((l) => (received.get(l.id) ?? ZERO).gte(l.quantity)) ? 'FULL' : 'PARTIAL';
      }
      let anyBilled = false;
      let anyToBill = false;
      for (const l of lines) {
        const billedQty = billed.get(l.id) ?? ZERO;
        if (billedQty.gt(0)) anyBilled = true;
        const billable = invInstalled && l.productType === 'GOODS' && l.purchasePolicy === 'RECEIVED' ? received.get(l.id) ?? ZERO : l.quantity;
        if (billable.gt(billedQty)) anyToBill = true;
      }
      invoiceStatus = anyToBill ? 'TO_INVOICE' : anyBilled ? 'INVOICED' : 'NOTHING';
    }
    if (invoiceStatus !== order.invoiceStatus || receiptStatus !== order.receiptStatus) {
      await db.purchaseOrder.update({ where: { id: purchaseOrderId }, data: { invoiceStatus, receiptStatus } });
    }
  }

  /** Invoiced quantity per order line: regular documents in `statuses` minus posted credit notes. */
  async invoicedQuantities(db: Db, kind: OrderKind, lineIds: string[], statuses: readonly ('DRAFT' | 'POSTED')[], excludeInvoiceId?: string) {
    const [invoiceType, creditType] = kind === 'sales' ? (['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE'] as const) : (['VENDOR_BILL', 'VENDOR_CREDIT_NOTE'] as const);
    const result = new Map<string, Prisma.Decimal>();
    if (lineIds.length === 0) return result;
    const lineFilter: Prisma.InvoiceLineWhereInput = kind === 'sales' ? { salesOrderLineId: { in: lineIds } } : { purchaseOrderLineId: { in: lineIds } };
    const rows = await db.invoiceLine.findMany({
      where: {
        ...lineFilter,
        lineKind: 'PRODUCT',
        ...(excludeInvoiceId ? { invoiceId: { not: excludeInvoiceId } } : {}),
        OR: [
          { invoice: { documentType: invoiceType, isDownPayment: false, status: { in: [...statuses] } } },
          { invoice: { documentType: creditType, isDownPayment: false, status: 'POSTED' } },
        ],
      },
      select: { salesOrderLineId: true, purchaseOrderLineId: true, quantity: true, invoice: { select: { documentType: true } } },
    });
    for (const r of rows) {
      const key = (kind === 'sales' ? r.salesOrderLineId : r.purchaseOrderLineId)!;
      const signed = r.invoice.documentType === creditType ? r.quantity.neg() : r.quantity;
      result.set(key, (result.get(key) ?? ZERO).add(signed));
    }
    return result;
  }

  /**
   * Quantity actually delivered/received by completed Inventory operations (returns taken off), in the order line's unit. A kit counts
   * once all its components moved; STARTED counts it from the first one, for what may no longer change on the order. `before`: only what
   * moved up to that moment.
   */
  async shippedQuantities(db: Db, kind: OrderKind, lines: OrderLineInfo[], mode: 'NET' | 'STARTED' = 'NET', before: Date | null = null): Promise<Map<string, Prisma.Decimal>> {
    return this.movedQuantities(db, kind, lines.filter((l) => l.productType === 'GOODS' && l.baseFactor), mode, before);
  }

  /** NET: deliveries/receipts minus their returns; RETURNED: only what the returns took back */
  private async movedQuantities(db: Db, kind: OrderKind, goods: OrderLineInfo[], mode: 'NET' | 'RETURNED' | 'STARTED', before: Date | null = null): Promise<Map<string, Prisma.Decimal>> {
    const result = new Map<string, Prisma.Decimal>();
    if (goods.length === 0) return result;
    const link = kind === 'sales' ? ('salesOrderLineId' as const) : ('purchaseOrderLineId' as const);
    const col = Prisma.raw(`l."${link}"`);
    const rows = await db.$queryRaw<Array<{ lineId: string; productId: string; sent: Prisma.Decimal; returned: Prisma.Decimal }>>`
      SELECT ${col} AS "lineId", l."productId",
        SUM(CASE WHEN o."returnOfId" IS NULL THEN m."baseQuantity" ELSE 0 END) AS sent,
        SUM(CASE WHEN o."returnOfId" IS NOT NULL THEN m."baseQuantity" ELSE 0 END) AS returned
      FROM mod_inventory_movements m
      JOIN mod_inventory_operation_lines l ON l.id = m."operationLineId"
      JOIN mod_inventory_operations o ON o.id = m."operationId"
      -- only the documents that move goods to or from the outside (and their returns): the internal steps of a multi-step route (pick,
      -- pack, store) carry the same order line and would count the same goods once per step
      WHERE ${col} IN (${Prisma.join(goods.map((g) => g.id))}) AND (o.type IN ('DELIVERY', 'RECEIPT', 'DROPSHIP') OR (o."returnOfId" IS NOT NULL AND EXISTS (SELECT 1 FROM mod_inventory_operations src WHERE src.id = o."returnOfId" AND src.type IN ('DELIVERY', 'RECEIPT', 'DROPSHIP'))))
        ${before ? Prisma.sql`AND m."effectiveAt" < ${utcTimestamp(before)}` : Prisma.empty}
      GROUP BY ${col}, l."productId"`;
    const kits = await db.orderLineKitComponent.findMany({ where: { [link]: { in: goods.map((g) => g.id) } } });
    for (const line of goods) {
      const own = rows.filter((r) => r.lineId === line.id).map((r) => ({ productId: r.productId, sent: new Prisma.Decimal(r.sent), returned: new Prisma.Decimal(r.returned) }));
      if (own.length === 0) continue;
      const parts = kits.filter((k) => k[link] === line.id);
      let base: Prisma.Decimal;
      if (parts.length === 0) {
        const total = (of: 'sent' | 'returned') => own.reduce((acc, r) => acc.add(r[of]), ZERO);
        base = mode === 'RETURNED' ? total('returned') : total('sent').sub(total('returned'));
      } else {
        // Odoo _compute_kit_quantities: how many kits each component is enough for; the scarcest decides, and only whole kits count
        const ordered = line.quantity.mul(line.uomFactor).div(line.baseFactor!);
        const step = line.basePrecision?.gt(0) ? line.basePrecision : new Prisma.Decimal(1);
        const kitsOf = (moved: (r: (typeof own)[number]) => Prisma.Decimal) =>
          parts.map((p) => own.filter((r) => r.productId === p.productId).reduce((acc, r) => acc.add(moved(r)), ZERO).mul(p.kitQuantity).div(p.baseQuantity));
        const whole = (kitCounts: Prisma.Decimal[]) => {
          const least = Prisma.Decimal.min(...kitCounts);
          // A component is rounded up to its unit, so it can be enough for more kits than were sold
          return least.gte(ordered) ? ordered : least.div(step).toDecimalPlaces(0, Prisma.Decimal.ROUND_FLOOR).mul(step);
        };
        const net = kitsOf((r) => r.sent.sub(r.returned));
        base = mode === 'NET' ? whole(net) : mode === 'RETURNED' ? whole(kitsOf((r) => r.sent)).sub(whole(net)) : Prisma.Decimal.min(ordered, Prisma.Decimal.max(...net).div(step).toDecimalPlaces(0, Prisma.Decimal.ROUND_CEIL).mul(step));
      }
      result.set(line.id, base.mul(line.baseFactor!).div(line.uomFactor).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP));
    }
    return result;
  }

  async inventoryInstalled(db: Db, tenantId: string): Promise<boolean> {
    const inst = await db.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId, moduleId: 'inventory' } }, select: { status: true } });
    return inst?.status === 'INSTALLED';
  }

  /**
   * Product amount of the regular customer invoices of a sales order (credit notes subtracted), in the units of the order total:
   * untaxed amount plus PPN minus PPh. Summing the priced line amounts alone would leave the tax of every line out of it and
   * never reach the total of an order that carries PPN.
   */
  async regularInvoicedAmount(db: Db, salesOrderId: string, statuses: readonly ('DRAFT' | 'POSTED')[], excludeInvoiceId?: string) {
    const rows = await db.invoiceLine.findMany({
      where: {
        lineKind: 'PRODUCT',
        invoice: {
          salesOrderId,
          isDownPayment: false,
          OR: [
            { documentType: 'CUSTOMER_INVOICE', status: { in: [...statuses] }, ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}) },
            { documentType: 'CUSTOMER_CREDIT_NOTE', status: 'POSTED' },
          ],
        },
      },
      select: { totalAmount: true, taxAmount: true, taxPriceIncluded: true, withholdingTaxAmount: true, invoice: { select: { documentType: true } } },
    });
    let total = ZERO;
    for (const r of rows) {
      const amount = documentTotals([r]).totalAmount;
      total = r.invoice.documentType === 'CUSTOMER_CREDIT_NOTE' ? total.sub(amount) : total.add(amount);
    }
    return total;
  }

  /** Posted credit notes of a document, the amount they take back from it. */
  async creditedAmount(db: Db, invoiceId: string): Promise<Prisma.Decimal> {
    const credited = await db.invoice.aggregate({ where: { reversedInvoiceId: invoiceId, status: 'POSTED' }, _sum: { totalAmount: true } });
    return credited._sum.totalAmount ?? ZERO;
  }

  /** Net down-payment amount invoiced for a sales order. */
  async downPaymentAmount(db: Db, salesOrderId: string, statuses: readonly ('DRAFT' | 'POSTED')[], excludeInvoiceId?: string) {
    const [invoiced, credited] = await Promise.all([
      db.invoice.aggregate({
        where: { salesOrderId, documentType: 'CUSTOMER_INVOICE', isDownPayment: true, status: { in: [...statuses] }, ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}) },
        _sum: { totalAmount: true },
      }),
      db.invoice.aggregate({ where: { salesOrderId, documentType: 'CUSTOMER_CREDIT_NOTE', isDownPayment: true, status: 'POSTED' }, _sum: { totalAmount: true } }),
    ]);
    return (invoiced._sum.totalAmount ?? ZERO).sub(credited._sum.totalAmount ?? ZERO);
  }

  /**
   * Down-payment value still standing on the order: each active DP minus its posted credit notes
   * and minus what final invoices already deducted (deducted amounts are counted in regular invoices).
   */
  async undeductedDownPayments(db: Db, salesOrderId: string, statuses: readonly ('DRAFT' | 'POSTED')[], excludeInvoiceId?: string) {
    const dps = await db.invoice.findMany({
      where: { salesOrderId, documentType: 'CUSTOMER_INVOICE', isDownPayment: true, status: { in: [...statuses] }, ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}) },
      select: { id: true, totalAmount: true },
    });
    let total = ZERO;
    for (const dp of dps) {
      total = total.add(dp.totalAmount.sub(await this.creditedAmount(db, dp.id)).sub(await this.deductedAmount(db, dp.id)));
    }
    return total;
  }

  /** Amount of a down payment already deducted by non-cancelled invoices (net of posted credit notes). */
  async deductedAmount(db: Db, downPaymentId: string, excludeInvoiceId?: string) {
    const rows = await db.invoiceLine.findMany({
      where: {
        downPaymentInvoiceId: downPaymentId,
        lineKind: 'DOWN_PAYMENT_DEDUCTION',
        ...(excludeInvoiceId ? { invoiceId: { not: excludeInvoiceId } } : {}),
        OR: [
          { invoice: { documentType: 'CUSTOMER_INVOICE', status: { in: [...ACTIVE] } } },
          { invoice: { documentType: 'CUSTOMER_CREDIT_NOTE', status: 'POSTED' } },
        ],
      },
      select: { totalAmount: true, invoice: { select: { documentType: true } } },
    });
    // Deduction lines are negative on invoices; a posted credit note gives the deduction back
    return rows.reduce((acc, r) => (r.invoice.documentType === 'CUSTOMER_INVOICE' ? acc.sub(r.totalAmount) : acc.add(r.totalAmount)), ZERO);
  }

  /** Re-validate order-linked rules at posting time. The caller holds the invoice lock; this locks the order. */
  async assertPostable(tx: Prisma.TransactionClient, actor: { tenantId: string; companyId: string }, inv: Invoice & { lines: InvoiceLine[] }) {
    const kind: OrderKind = inv.salesOrderId ? 'sales' : 'purchase';
    const orderId = (inv.salesOrderId ?? inv.purchaseOrderId)!;
    const isCredit = inv.documentType === 'CUSTOMER_CREDIT_NOTE' || inv.documentType === 'VENDOR_CREDIT_NOTE';
    const order = await this.repo.lockOrder(tx, kind, actor.tenantId, actor.companyId, orderId);
    if (!order) throw new BadRequestException('Source order not found');
    if (isCredit) return;
    if (order.status !== 'CONFIRMED') throw new BadRequestException('The source order is no longer CONFIRMED');

    if (inv.isDownPayment) {
      const so = await tx.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { totalAmount: true } });
      const others = (await this.undeductedDownPayments(tx, orderId, POSTED, inv.id)).add(await this.regularInvoicedAmount(tx, orderId, POSTED));
      if (others.add(inv.totalAmount).gt(so.totalAmount)) {
        throw new BadRequestException(`The down payment ${formatIdr(inv.totalAmount)} exceeds the order amount not yet invoiced ${formatIdr(so.totalAmount.sub(others))}`);
      }
      return;
    }

    const lines = await this.orderLines(tx, kind, orderId);
    // A recurring (subscription) invoice bills the whole order every period: earlier periods do not use up the quantity, so the
    // only rule is that one period does not bill more than the order says
    if (inv.invoicingBasis === 'RECURRING') {
      const perLine = new Map<string, Prisma.Decimal>();
      for (const l of inv.lines) {
        const key = kind === 'sales' ? l.salesOrderLineId : l.purchaseOrderLineId;
        if (key && l.lineKind === 'PRODUCT') perLine.set(key, (perLine.get(key) ?? ZERO).add(l.quantity));
      }
      for (const [lineId, qty] of perLine) {
        const orderLine = lines.find((l) => l.id === lineId);
        if (!orderLine) throw new BadRequestException('Source order line not found');
        if (qty.gt(orderLine.quantity)) {
          throw new BadRequestException(`The quantity of "${orderLine.productName}" exceeds the subscription quantity: ${orderLine.quantity.toString()} ${orderLine.uomName} per period, ${qty.toString()} invoiced`);
        }
      }
      return;
    }
    const linked = inv.lines.filter((l) => (kind === 'sales' ? l.salesOrderLineId : l.purchaseOrderLineId));
    const lineIds = linked.map((l) => (kind === 'sales' ? l.salesOrderLineId : l.purchaseOrderLineId)!);
    const invoiced = await this.invoicedQuantities(tx, kind, lineIds, POSTED, inv.id);
    // The discount lines of an order (loyalty rewards) are billed once, whole: they are not goods and have no unit or delivery
    const rewards = new Map((kind === 'sales' ? await tx.salesOrderLine.findMany({ where: { id: { in: lineIds }, lineType: 'REWARD' }, select: { id: true, quantity: true, productNameSnapshot: true } }) : []).map((r) => [r.id, r]));
    const invInstalled = await this.inventoryInstalled(tx, actor.tenantId);
    const needsShipped =
      (inv.invoicingBasis && inv.invoicingBasis !== 'ORDERED') ||
      (kind === 'purchase' && invInstalled && lines.some((l) => l.productType === 'GOODS' && l.purchasePolicy === 'RECEIVED'));
    const shipped = needsShipped ? await this.shippedQuantities(tx, kind, lines) : null;
    const thisDoc = new Map<string, Prisma.Decimal>();
    for (const l of linked) {
      const key = (kind === 'sales' ? l.salesOrderLineId : l.purchaseOrderLineId)!;
      thisDoc.set(key, (thisDoc.get(key) ?? ZERO).add(l.quantity));
    }
    for (const [lineId, qty] of thisDoc) {
      const reward = rewards.get(lineId);
      if (reward) {
        if (qty.gt(reward.quantity.sub(invoiced.get(lineId) ?? ZERO))) throw new BadRequestException(`The discount "${reward.productNameSnapshot}" is already invoiced`);
        continue;
      }
      const orderLine = lines.find((l) => l.id === lineId);
      if (!orderLine) throw new BadRequestException('Source order line not found');
      const useShippedForLine =
        orderLine.productType === 'GOODS' &&
        ((inv.invoicingBasis && inv.invoicingBasis !== 'ORDERED') ||
          (kind === 'purchase' && invInstalled && orderLine.purchasePolicy === 'RECEIVED'));
      // Billing what was delivered is not capped at what was ordered (Odoo bills qty_delivered): the excess of an upsell is invoiced
      const cap =
        shipped && useShippedForLine
          ? kind === 'sales'
            ? shipped.get(lineId) ?? ZERO
            : Prisma.Decimal.min(orderLine.quantity, shipped.get(lineId) ?? ZERO)
          : orderLine.quantity;
      const remaining = cap.sub(invoiced.get(lineId) ?? ZERO);
      if (qty.gt(remaining)) {
        throw new BadRequestException(
          `The quantity of "${orderLine.productName}" exceeds what is left to invoice: ${remaining.toString()} ${orderLine.uomName} left, ${qty.toString()} invoiced`,
        );
      }
    }

    for (const d of inv.lines.filter((l) => l.lineKind === 'DOWN_PAYMENT_DEDUCTION')) {
      const dp = await tx.invoice.findUnique({ where: { id: d.downPaymentInvoiceId! } });
      if (!dp || dp.status !== 'POSTED' || !dp.isDownPayment || dp.salesOrderId !== inv.salesOrderId) {
        throw new BadRequestException('The deducted down payment is invalid or not posted');
      }
      const deducted = await this.deductedAmount(tx, dp.id, inv.id);
      // A down payment that was credited (refunded) has nothing left to deduct
      if (deducted.add(d.totalAmount.neg()).gt(dp.totalAmount.sub(await this.creditedAmount(tx, dp.id)))) {
        throw new BadRequestException(`The deduction of down payment ${dp.documentNumber} exceeds the remaining down payment amount`);
      }
    }
  }
}
