import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { TaxesService } from '../../core/taxes/taxes.service';
import { readDistribution } from '../../core/analytics/analytic-distribution';
import type { OrderLinesUpdateContext } from '../../core/events/posting-hooks.service';
import { PurchaseService } from '../purchase/purchase.service';
import { ZERO, fromBaseQuantity, toBaseQuantity } from './inventory.constants';
import type { InventoryActor } from './stock-operations.service';

type Db = Prisma.TransactionClient | PrismaService;

const productSelect = { name: true, purchasePrice: true, purchaseTaxCodeId: true, baseUomId: true, baseUom: { select: { conversionFactor: true } } } satisfies Prisma.ProductSelect;
const salesLineInclude = {
  uom: { select: { conversionFactor: true } },
  product: { select: productSelect },
  purchaseOrderLines: {
    where: { purchaseOrder: { status: { not: 'CANCELLED' } } },
    include: { uom: { select: { conversionFactor: true } }, purchaseOrder: { select: { id: true, status: true, alternativeGroupId: true } } },
    orderBy: { createdAt: 'asc' },
  },
  stockSupplies: { where: { action: 'BUY' }, include: { product: { select: productSelect } } },
} satisfies Prisma.SalesOrderLineInclude;

type SupplyLine = Prisma.SalesOrderLineGetPayload<{ include: typeof salesLineInclude }>;

/** What has to be bought for one sales line: the line itself when the vendor ships it, else what its route orders (a component, for a kit) */
interface Need {
  line: SupplyLine;
  productId: string;
  product: Prisma.ProductGetPayload<{ select: typeof productSelect }>;
  uomId: string;
  uomFactor: Prisma.Decimal;
  /** In base units */
  quantity: Prisma.Decimal;
  /** Null: shipped to the customer by the vendor */
  supply: { warehouseId: string; neededAt: Date | null } | null;
}

function needsOf(line: SupplyLine): Need[] {
  if (line.isDropship) {
    const uomFactor = line.uom!.conversionFactor;
    return [{ line, productId: line.productId!, product: line.product!, uomId: line.uomId!, uomFactor, quantity: toBaseQuantity(line.quantity, uomFactor, line.product!.baseUom.conversionFactor), supply: null }];
  }
  return line.stockSupplies.map((s) => {
    const own = s.productId === line.productId;
    return { line, productId: s.productId, product: s.product, uomId: own ? line.uomId! : s.product.baseUomId, uomFactor: own ? line.uom!.conversionFactor : s.product.baseUom.conversionFactor, quantity: s.orderQuantity, supply: s };
  });
}

/** Alternative requests ask several vendors for the same goods: only the confirmed ones count, or the oldest while none is confirmed */
function countedLines<T extends { purchaseOrder: { status: string; alternativeGroupId: string | null } }>(lines: T[]): T[] {
  return lines.filter((l, i) => {
    const group = l.purchaseOrder.alternativeGroupId;
    if (!group || l.purchaseOrder.status === 'CONFIRMED') return true;
    return !lines.some((x, j) => x.purchaseOrder.alternativeGroupId === group && (x.purchaseOrder.status === 'CONFIRMED' || j < i));
  });
}

/**
 * What is bought for a sale: dropshipped lines, which the vendor ships straight to the customer (Odoo stock_dropshipping), and lines
 * whose route buys them to order (`StockSupply`). Sales and Purchase know nothing about it; Inventory listens to their events.
 */
@Injectable()
export class DropshipService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly purchase: PurchaseService,
    private readonly taxes: TaxesService,
  ) {}

  /**
   * Decides which lines the vendor ships. It is stored on the line, so switching the product later never changes an order that runs.
   * The route chosen on the line wins over the switch of the product. At confirmation (`strict`) a product without a vendor is refused.
   * On a line added later to a confirmed order the switch then gives way to stock; a route chosen by hand waits for a vendor.
   */
  async markLines(db: Db, scope: { tenantId: string; companyId: string }, orderId: string, strict: boolean, lineIds?: string[]): Promise<void> {
    const installed = await db.moduleInstallation.count({ where: { tenantId: scope.tenantId, moduleId: { in: ['inventory', 'purchase'] }, status: 'INSTALLED' } });
    const lines = installed < 2 ? [] : await db.salesOrderLine.findMany({
      where: {
        salesOrderId: orderId,
        companyId: scope.companyId,
        lineType: 'PRODUCT',
        isOptional: false,
        product: { productType: 'GOODS' },
        OR: [{ supplyRoute: 'DROPSHIP' }, { supplyRoute: null, product: { isDropship: true } }],
        // A line of a running order that already goes through the warehouse stays there
        ...(lineIds ? { id: { in: lineIds }, stockOperationLines: { none: { operation: { status: { not: 'CANCELLED' } } } } } : {}),
      },
      select: { id: true, productId: true, supplyRoute: true, product: { select: { name: true } } },
    });
    const vendors = await db.vendorProductPrice.findMany({
      where: { companyId: scope.companyId, isActive: true, productId: { in: lines.map((l) => l.productId!) }, vendor: { isActive: true } },
      select: { productId: true },
    });
    const bought = new Set(vendors.map((v) => v.productId));
    const orphan = lines.find((l) => !bought.has(l.productId!));
    if (strict && orphan) {
      throw new BadRequestException(`"${orphan.product!.name}" is dropshipped but has no vendor. Add a vendor price on the product, or ship the line from stock.`);
    }
    if (strict) await db.salesOrderLine.updateMany({ where: { salesOrderId: orderId, isDropship: true }, data: { isDropship: false } });
    await db.salesOrderLine.updateMany({ where: { id: { in: lines.filter((l) => l.supplyRoute || bought.has(l.productId!)).map((l) => l.id) } }, data: { isDropship: true } });
  }

  /**
   * Brings the draft RFQs of an order to what its lines still need to buy: a new need gets an RFQ per vendor, a changed quantity
   * changes the draft. A confirmed purchase order is an agreement with the vendor and is left alone.
   */
  async syncOrder(actor: InventoryActor, orderId: string): Promise<{ created: string[] }> {
    const { tenantId, companyId } = actor;
    return this.prisma.$transaction(
      async (tx) => {
        // Two events of one order at once would both buy the same goods
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`dropship:${orderId}`}))`;
        const order = await tx.salesOrder.findFirst({
          where: { id: orderId, tenantId, companyId, status: 'CONFIRMED' },
          select: { documentNumber: true, customerId: true, createdById: true, deliveryDate: true },
        });
        const userId = actor.userId ?? order?.createdById;
        if (!order || !userId) return { created: [] };
        const lines = await tx.salesOrderLine.findMany({ where: { salesOrderId: orderId, OR: [{ isDropship: true }, { stockSupplies: { some: { action: 'BUY' } } }] }, include: salesLineInclude, orderBy: { sequence: 'asc' } });

        const needed = new Map<string, { vendorId: string; items: { need: Need; quantity: Prisma.Decimal }[] }>();
        const drafts = new Map<string, Map<string, Prisma.Decimal>>();
        for (const need of lines.flatMap(needsOf)) {
          const baseFactor = need.product.baseUom.conversionFactor;
          const bought = need.line.purchaseOrderLines.filter((l) => !need.supply || l.productId === need.productId);
          const counted = countedLines(bought);
          const ordered = counted.reduce((sum, l) => sum.add(toBaseQuantity(l.quantity, l.uom.conversionFactor, baseFactor)), ZERO);
          let delta = need.quantity.sub(ordered);
          if (delta.isZero()) continue;
          const open = counted.filter((l) => l.purchaseOrder.status !== 'CONFIRMED');
          for (const l of [...open].reverse()) {
            if (delta.isZero()) break;
            const has = toBaseQuantity(l.quantity, l.uom.conversionFactor, baseFactor);
            const next = Prisma.Decimal.max(has.add(delta), ZERO);
            delta = delta.sub(next.sub(has));
            // The other vendors of the same request are asked for the same quantity
            const group = l.purchaseOrder.alternativeGroupId;
            for (const same of bought.filter((x) => x.id === l.id || (group && x.purchaseOrder.alternativeGroupId === group))) {
              const changes = drafts.get(same.purchaseOrderId) ?? new Map<string, Prisma.Decimal>();
              drafts.set(same.purchaseOrderId, changes.set(same.id, fromBaseQuantity(next, same.uom.conversionFactor, baseFactor)));
            }
          }
          if (!delta.gt(0)) continue;
          const quantity = fromBaseQuantity(delta, need.uomFactor, baseFactor);
          const vendorId = await this.vendorFor(tx, actor, need, quantity);
          const key = `${vendorId}|${need.supply?.warehouseId ?? ''}`;
          needed.set(key, { vendorId, items: [...(needed.get(key)?.items ?? []), { need, quantity }] });
        }

        for (const [purchaseOrderId, quantities] of drafts) await this.changeDraft(actor, userId, purchaseOrderId, quantities);

        const created: string[] = [];
        for (const { vendorId, items } of needed.values()) {
          const supply = items[0]!.need.supply;
          const { map: fiscal } = await this.taxes.fiscalMapper(tenantId, companyId, vendorId);
          const taxCodes = await tx.taxCode.findMany({ where: { companyId, id: { in: items.flatMap((i) => i.need.product.purchaseTaxCodeId ?? []) } } });
          const orderLines = [];
          for (const { need, quantity } of items) {
            const { productId, product, uomId } = need;
            const price = await this.purchase.getSuggestedVendorPrice(tenantId, companyId, vendorId, productId, quantity.toNumber(), { uomId });
            orderLines.push({
              productId,
              uomId,
              quantity: quantity.toNumber(),
              unitPrice: price ? Number(price.unitPrice) : product.purchasePrice.mul(need.uomFactor).div(product.baseUom.conversionFactor).toDecimalPlaces(2).toNumber(),
              discountPercent: 0,
              leadTimeDays: price?.leadTimeDays ?? 1,
              taxCodeId: fiscal(taxCodes.find((c) => c.id === product.purchaseTaxCodeId) ?? null)?.id ?? null,
              analyticDistribution: readDistribution(need.line.analyticDistribution),
            });
          }
          const leadDays = Math.max(...orderLines.map((l) => l.leadTimeDays));
          const rfq = await this.purchase.createOrder(
            tenantId,
            companyId,
            userId,
            {
              vendorId,
              origin: order.documentNumber,
              expectedArrivalDate: ((supply ? supply.neededAt : order.deliveryDate) ?? new Date(Date.now() + leadDays * 86_400_000)).toISOString(),
              ...(supply ? { warehouseId: supply.warehouseId } : {}),
              lines: orderLines,
            },
            { salesOrderId: orderId, dropshipContactId: supply ? null : order.customerId, salesOrderLineIds: items.map((i) => i.need.line.id) },
          );
          created.push(rfq.documentNumber);
        }
        return { created };
      },
      { timeout: 60_000, maxWait: 15_000 },
    );
  }

  /**
   * The sale was cancelled: what was only asked for is not needed any more. An agreement with a vendor stays (the goods come as free
   * stock), and its buyer finds a note on it.
   */
  async cancelDrafts(actor: InventoryActor, orderId: string): Promise<void> {
    const drafts = await this.prisma.purchaseOrder.findMany({
      where: { companyId: actor.companyId, salesOrderId: orderId, status: { notIn: ['CANCELLED', 'CONFIRMED'] }, isLocked: false },
      select: { id: true, createdById: true },
    });
    for (const d of drafts) await this.purchase.cancelOrder(actor.tenantId, actor.companyId, actor.userId ?? d.createdById!, d.id, 'The sales order was cancelled');
    const agreed = await this.prisma.purchaseOrder.findMany({ where: { companyId: actor.companyId, salesOrderId: orderId, status: 'CONFIRMED', dropshipContactId: null }, select: { id: true, salesOrder: { select: { documentNumber: true } } } });
    await this.prisma.chatterMessage.createMany({
      data: agreed.map((p) => ({ tenantId: actor.tenantId, companyId: actor.companyId, documentType: 'PURCHASE_ORDER', documentId: p.id, messageType: 'NOTE' as const, body: `Sales order ${p.salesOrder!.documentNumber}, which these goods were bought for, was cancelled. Cancel this order too, or receive the goods as free stock.`, authorId: null })),
    });
  }

  async assertCancellable(tx: Prisma.TransactionClient, companyId: string, orderId: string): Promise<void> {
    const bought = await tx.purchaseOrder.findFirst({ where: { companyId, salesOrderId: orderId, status: 'CONFIRMED', dropshipContactId: { not: null } }, select: { documentNumber: true } });
    if (bought) throw new BadRequestException(`The goods of this order are dropshipped with purchase order ${bought.documentNumber}. Cancel that order first.`);
  }

  /** Both orders describe the same goods: a line that is being bought cannot change into something else or disappear */
  async assertEditable(tx: Prisma.TransactionClient, ctx: OrderLinesUpdateContext): Promise<void> {
    const changed = ctx.changes.filter((c) => c.productChanged || (c.removed && ctx.kind === 'sales'));
    if (changed.length === 0) return;
    const ids = changed.map((c) => c.lineId);
    const linked = await tx.purchaseOrderLine.findFirst({
      where: {
        ...(ctx.kind === 'sales' ? { salesOrderLineId: { in: ids } } : { id: { in: ids }, salesOrderLineId: { not: null } }),
        purchaseOrder: { companyId: ctx.companyId, status: { not: 'CANCELLED' } },
      },
      select: { productNameSnapshot: true, purchaseOrder: { select: { documentNumber: true, dropshipContactId: true } } },
    });
    if (!linked) return;
    throw new BadRequestException(
      ctx.kind === 'sales'
        ? `"${linked.productNameSnapshot}" is ${linked.purchaseOrder.dropshipContactId ? 'dropshipped' : 'bought for this order'} with purchase order ${linked.purchaseOrder.documentNumber}. Remove it there or cancel that order first.`
        : `"${linked.productNameSnapshot}" is bought for a sales order: its product or unit cannot be changed here.`,
    );
  }

  /** The first vendor of the product (by sequence) whose price covers the quantity, else the first vendor */
  private async vendorFor(tx: Prisma.TransactionClient, { tenantId, companyId }: InventoryActor, need: Need, quantity: Prisma.Decimal): Promise<string> {
    const prices = await tx.vendorProductPrice.findMany({
      where: { tenantId, companyId, productId: need.productId, isActive: true, vendor: { isActive: true } },
      select: { vendorId: true },
      orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
    });
    const vendors = [...new Set(prices.map((p) => p.vendorId))];
    if (vendors.length === 0) throw new BadRequestException(`"${need.product.name}" has no vendor to buy it from. Add a vendor price on the product.`);
    for (const vendorId of vendors) {
      if (await this.purchase.getSuggestedVendorPrice(tenantId, companyId, vendorId, need.productId, quantity.toNumber(), { uomId: need.uomId })) return vendorId;
    }
    return vendors[0]!;
  }

  private async changeDraft(actor: InventoryActor, userId: string, purchaseOrderId: string, quantities: Map<string, Prisma.Decimal>): Promise<void> {
    const lines = await this.prisma.purchaseOrderLine.findMany({ where: { purchaseOrderId }, orderBy: { sequence: 'asc' } });
    const kept = lines.filter((l) => !quantities.get(l.id)?.isZero());
    if (kept.length === 0) {
      await this.purchase.cancelOrder(actor.tenantId, actor.companyId, userId, purchaseOrderId, 'The sales order no longer needs it');
      return;
    }
    await this.purchase.updateOrder(actor.tenantId, actor.companyId, userId, purchaseOrderId, {
      lines: kept.map((l) => ({
        id: l.id,
        productId: l.productId,
        description: l.description,
        quantity: (quantities.get(l.id) ?? l.quantity).toNumber(),
        uomId: l.uomId,
        unitPrice: l.unitPrice.toNumber(),
        discountPercent: l.discountPercent.toNumber(),
        leadTimeDays: l.leadTimeDays ?? undefined,
        taxCodeId: l.taxCodeId,
        withholdingTaxCodeId: l.withholdingTaxCodeId,
        analyticDistribution: readDistribution(l.analyticDistribution),
      })),
    });
  }
}
