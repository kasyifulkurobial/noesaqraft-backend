import { BadRequestException, HttpException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { DomainEventsService, OrderLifecycleEvent, OrderOperationEvent } from '../../core/events/domain-events.service';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import { INVENTORY_MODULE_ID } from './inventory.constants';
import { DropshipService } from './dropship.service';
import { InventoryActor, OrderKind, StockOperationsService } from './stock-operations.service';
import { StockSupplyService } from './stock-supply.service';

/**
 * Reacts to Sales/Purchase lifecycle events. Sales and Purchase never import Inventory;
 * when Inventory is not installed for the tenant these handlers are no-ops.
 */
@Injectable()
export class InventoryIntegrationListener implements OnModuleInit {
  private readonly logger = new Logger(InventoryIntegrationListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventsService,
    private readonly operations: StockOperationsService,
    private readonly hooks: PostingHooksService,
    private readonly dropship: DropshipService,
    private readonly supplies: StockSupplyService,
  ) {}

  onModuleInit(): void {
    this.events.on('sales.order.confirmed', (e) => this.onConfirmed('sales', e));
    this.events.on('purchase.order.confirmed', (e) => this.onConfirmed('purchase', e));
    this.events.on('sales.order.cancelled', (e) => this.onCancelled('sales', e));
    this.events.on('purchase.order.cancelled', (e) => this.onCancelled('purchase', e));
    this.events.on('order.lines-updated', (e) => this.onLinesUpdated(e));
    this.events.on('sales.order.shipping-chosen', (e) => this.operations.followShipping(e, e.orderId));

    // A purchase order with a receipt (even a cancelled one) cannot be deleted: Inventory owns those documents
    this.hooks.register('purchase-order.before-delete', async (tx, ctx) => {
      const receipts = await tx.stockOperation.count({ where: { tenantId: ctx.tenantId, companyId: ctx.companyId, purchaseOrderId: ctx.documentId } });
      if (receipts > 0) throw new BadRequestException('This purchase document has linked receipts or vendor bills and cannot be deleted.');
      await this.supplies.purchaseCancelled(tx, ctx.companyId, ctx.documentId);
    });

    this.hooks.register('sales-order.before-confirm', async (tx, ctx) => {
      if (ctx.isEdit) return;
      await this.dropship.markLines(tx, ctx, ctx.documentId, true);
      await this.supplies.planOrder(tx, ctx, ctx.documentId, null);
    });
    this.hooks.register('sales-order.before-cancel', (tx, ctx) => this.dropship.assertCancellable(tx, ctx.companyId, ctx.documentId));

    // A line removed from a confirmed order leaves the open stock documents with it, and the cancelled ones forget it: the lines
    // of the order are deleted right after this hook and stock lines point at them (the foreign key restricts). A line that
    // already moved stock cannot be removed: Invoicing refuses it first.
    this.hooks.register('order.before-lines-update', async (tx, ctx) => {
      await this.dropship.assertEditable(tx, ctx);
      const removed = ctx.changes.filter((c) => c.removed).map((c) => c.lineId);
      if (removed.length === 0) return;
      const col = ctx.kind === 'sales' ? 'salesOrderLineId' : 'purchaseOrderLineId';
      const link = ctx.kind === 'sales' ? { salesOrderId: ctx.documentId } : { purchaseOrderId: ctx.documentId };
      const open = await tx.stockOperation.findMany({ where: { companyId: ctx.companyId, ...link, status: { in: ['DRAFT', 'READY'] } }, select: { id: true } });
      await tx.stockOperationLine.deleteMany({ where: { [col]: { in: removed }, operationId: { in: open.map((o) => o.id) } } });
      await tx.stockOperationLine.updateMany({ where: { [col]: { in: removed } }, data: { [col]: null } });
    });
  }

  private async onLinesUpdated(e: OrderOperationEvent): Promise<void> {
    if (!(await this.isInstalled(e.tenantId))) return;
    const actor = { tenantId: e.tenantId, companyId: e.companyId, userId: e.userId };
    const lineIds = e.lineIds ?? [];
    if (e.kind === 'sales' && lineIds.length > 0) {
      await this.dropship.markLines(this.prisma, actor, e.orderId, false, lineIds);
      await this.prisma.$transaction((tx) => this.supplies.planOrder(tx, actor, e.orderId, lineIds));
    }
    await this.operations.syncOpenOperationsWithOrder(actor, e.kind, e.orderId, lineIds);
    if (e.kind === 'sales' && lineIds.length > 0) await this.orderDropships(actor, e.orderId);
  }

  /** The order stays as it is when its goods cannot be ordered now: the button on the order tries again */
  private async orderDropships(actor: InventoryActor, orderId: string): Promise<void> {
    try {
      await this.dropship.syncOrder(actor, orderId);
    } catch (err) {
      if (!(err instanceof HttpException)) throw err;
      this.logger.warn(`Dropship purchase for sales order ${orderId} was not created: ${err.message}`);
    }
  }

  private async onConfirmed(kind: OrderKind, e: OrderLifecycleEvent): Promise<void> {
    if (!(await this.isInstalled(e.tenantId))) return;
    try {
      await this.operations.ensureOperationForOrder({ tenantId: e.tenantId, companyId: e.companyId, userId: e.userId }, kind, e.orderId);
    } catch (err) {
      // Typically "no active warehouse": the order stays confirmed and the user can generate the document later
      if (err instanceof HttpException) {
        this.logger.warn(`Stock document for ${kind} order ${e.orderId} was not created: ${err.message}`);
      } else {
        throw err;
      }
    }
    if (kind === 'sales') await this.orderDropships({ tenantId: e.tenantId, companyId: e.companyId, userId: e.userId }, e.orderId);
  }

  private async onCancelled(kind: OrderKind, e: OrderLifecycleEvent): Promise<void> {
    if (!(await this.isInstalled(e.tenantId))) return;
    const actor = { tenantId: e.tenantId, companyId: e.companyId, userId: e.userId };
    await this.operations.cancelOpenOperationsForOrder(actor, kind, e.orderId);
    if (kind === 'sales') return this.dropship.cancelDrafts(actor, e.orderId);
    const freed = await this.supplies.purchaseCancelled(this.prisma, e.companyId, e.orderId);
    await this.operations.assignWaiting(actor, freed.map((f) => f.locationId), freed.map((f) => f.productId));
  }

  private async isInstalled(tenantId: string): Promise<boolean> {
    const inst = await this.prisma.moduleInstallation.findUnique({
      where: { tenantId_moduleId: { tenantId, moduleId: INVENTORY_MODULE_ID } },
      select: { status: true },
    });
    return inst?.status === 'INSTALLED';
  }
}
