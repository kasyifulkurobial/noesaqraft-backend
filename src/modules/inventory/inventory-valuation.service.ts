import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, StockLocationType } from '@prisma/client';
import type {
  PaginatedResult,
  StockValuationLayerDto,
  StockValuationResponseDto,
  StockValuationRowDto,
} from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { utcTimestamp } from '../../common/sql/utc-timestamp';
import { AccountRole, ZERO, money } from '../invoicing/invoicing.constants';
import { LedgerService, PostingLine } from '../invoicing/ledger.service';
import { OWNED_LOCATION_TYPES, toBaseQuantity } from './inventory.constants';
import { kitPartQuantity } from './kit-lines.service';
import { QueryValuationDto, QueryValuationLayersDto } from './dto/inventory.dto';
import type { InventoryActor } from './stock-operations.service';

/** Stock value columns are Decimal(15,2): the largest value they hold, plus one cent */
const STOCK_VALUE_LIMIT = new Prisma.Decimal('10000000000000');

/** Refuses (400) a movement or layer value that no longer fits its column, instead of failing in the database (500) */
export function assertStockValueFits(value: Prisma.Decimal.Value, productName: string): void {
  if (new Prisma.Decimal(value).abs().gte(STOCK_VALUE_LIMIT)) {
    throw new BadRequestException(`The stock value of "${productName}" is too large. Reduce the quantity or the unit cost`);
  }
}

const isOwned = (type: StockLocationType): boolean => OWNED_LOCATION_TYPES.includes(type);

function counterpartRoleForExternalLocation(externalType: StockLocationType): AccountRole {
  if (externalType === 'SUPPLIER') return 'STOCK_PURCHASE_CLEARING';
  if (externalType === 'CUSTOMER') return 'COGS';
  if (externalType === 'PRODUCTION') return 'WIP';
  return 'INVENTORY_ADJUSTMENT';
}

const valuedMovementInclude = {
  sourceLocation: { select: { id: true, type: true, code: true } },
  destinationLocation: { select: { id: true, type: true, code: true } },
  operation: {
    select: {
      id: true,
      documentNumber: true,
      type: true,
      partnerId: true,
      validatedAt: true,
      returnOfId: true,
    },
  },
  operationLine: {
    select: {
      id: true,
      returnOfLineId: true,
      purchaseOrderLine: {
        select: {
          unitPrice: true,
          discountPercent: true,
          quantity: true,
          totalAmount: true,
          taxAmount: true,
          taxPriceIncluded: true,
          uom: { select: { conversionFactor: true } },
          product: { select: { baseUom: { select: { conversionFactor: true } } } },
          kitComponents: { select: { productId: true, baseQuantity: true, kitQuantity: true, costShare: true, uom: { select: { conversionFactor: true, roundingPrecision: true } } } },
        },
      },
    },
  },
  product: {
    select: {
      id: true,
      name: true,
      internalReference: true,
      purchasePrice: true,
      averageCost: true,
      baseUom: { select: { symbol: true, conversionFactor: true } },
      category: { select: { costingMethod: true, valuationMode: true } },
    },
  },
} satisfies Prisma.StockMovementInclude;

type ValuedMovement = Prisma.StockMovementGetPayload<{ include: typeof valuedMovementInclude }>;

/**
 * What one base unit costs on a purchase order line, or null without one. A component of a purchased kit costs its share of the price
 * of the kit, spread over the quantity the order receives of it (Odoo purchase_mrp).
 */
function purchaseUnitCost({ productId, product, operationLine: { purchaseOrderLine: line } }: ValuedMovement): Prisma.Decimal | null {
  if (!line?.uom || !line.uom.conversionFactor.gt(0)) return null;
  const baseFactor = product.baseUom.conversionFactor;
  // A price that includes PPN is valued without it (Odoo purchase_stock: price_subtotal / qty): the tax is not a cost of the goods
  const net =
    line.taxPriceIncluded && line.quantity.gt(0)
      ? line.totalAmount.sub(line.taxAmount ?? 0).div(line.quantity)
      : line.unitPrice.mul(new Prisma.Decimal(100).sub(line.discountPercent ?? 0)).div(100);
  const part = line.kitComponents.find((c) => c.productId === productId);
  if (part && line.product) {
    const kits = toBaseQuantity(line.quantity, line.uom.conversionFactor, line.product.baseUom.conversionFactor);
    const received = toBaseQuantity(kitPartQuantity(part, kits, baseFactor), part.uom.conversionFactor, baseFactor);
    return received.gt(0) ? net.mul(line.quantity).mul(part.costShare).div(received).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP) : null;
  }
  return net.mul(baseFactor).div(line.uom.conversionFactor).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
}

@Injectable()
export class InventoryValuationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerService: LedgerService,
  ) { }

  /**
   * Value all boundary-crossing movements created for `operationId`, record `StockValuationLayer` rows,
   * update `Product.averageCost` (and FIFO `remainingQty`), and post an automatic `STK` JournalEntry
   * when the product category's `valuationMode === 'AUTOMATED'` and Invoicing/Accounting is installed.
   */
  async recordOperationValuation(
    tx: Prisma.TransactionClient,
    actor: InventoryActor,
    operationId: string,
  ): Promise<void> {
    const { tenantId, companyId } = actor;

    const movements = await tx.stockMovement.findMany({
      // Goods of others (consignment) are counted, never valued
      where: { operationId, tenantId, companyId, ownerId: null },
      orderBy: [{ operationLine: { sequence: 'asc' } }, { id: 'asc' }],
      include: valuedMovementInclude,
    });

    if (movements[0]?.operation.type === 'DROPSHIP') {
      await this.recordDropshipValue(tx, actor, movements);
      return;
    }

    const boundaryMovements = movements.filter(
      (m) => isOwned(m.sourceLocation.type) !== isOwned(m.destinationLocation.type),
    );
    if (boundaryMovements.length === 0) return;

    const productIds = Array.from(new Set(boundaryMovements.map((m) => m.productId)));
    const onHandMap = await this.onHandBeforeOperation(tx, companyId, operationId, productIds);
    const avgCostMap = new Map<string, Prisma.Decimal>();
    for (const m of boundaryMovements) {
      if (!avgCostMap.has(m.productId)) {
        avgCostMap.set(m.productId, new Prisma.Decimal(m.product.averageCost ?? 0));
      }
    }

    const createdLayers: Array<{
      layerId: string;
      movementId: string;
      productName: string;
      direction: 'IN' | 'OUT';
      externalType: StockLocationType;
      valuationMode: 'AUTOMATED' | 'MANUAL';
      absValue: Prisma.Decimal;
    }> = [];

    for (const m of boundaryMovements) {
      const dstOwned = isOwned(m.destinationLocation.type);
      const direction: 'IN' | 'OUT' = dstOwned ? 'IN' : 'OUT';
      const externalType = dstOwned ? m.sourceLocation.type : m.destinationLocation.type;
      const costingMethod = m.product.category?.costingMethod ?? 'AVCO';
      // Movements to/from the Production location always journal through WIP, so it nets to zero whatever the category says
      const valuationMode = externalType === 'PRODUCTION' ? 'AUTOMATED' : (m.product.category?.valuationMode ?? 'AUTOMATED');
      const baseQty = new Prisma.Decimal(m.baseQuantity);
      const oldQty = onHandMap.get(m.productId) ?? ZERO;
      const oldAvg = avgCostMap.get(m.productId) ?? ZERO;
      const fallbackCost = oldAvg.gt(0) ? oldAvg : new Prisma.Decimal(m.product.purchasePrice ?? 0);

      const poBaseUnitCost = purchaseUnitCost(m);
      const originUnit = m.operation.returnOfId ? await this.originUnitCost(tx, m.operationLine.returnOfLineId) : null;

      let unitCost = ZERO;
      let absValue = ZERO;
      let remainingQty = ZERO;
      // Finished goods of a manufacturing order enter stock at the cost the order accumulated (components + work orders)
      const productionCost = externalType === 'PRODUCTION' && direction === 'IN' ? { unitCost: new Prisma.Decimal(m.unitCost), total: new Prisma.Decimal(m.totalValue) } : null;

      if (productionCost) {
        unitCost = productionCost.unitCost;
        absValue = money(productionCost.total);
        remainingQty = baseQty;
        if (costingMethod === 'AVCO') {
          const newAvg = oldQty.gt(0)
            ? (oldAvg.gt(0) ? oldAvg : unitCost).mul(oldQty).add(absValue).div(oldQty.add(baseQty)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
            : unitCost.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          avgCostMap.set(m.productId, newAvg);
          await tx.product.update({ where: { id: m.productId }, data: { averageCost: newAvg } });
        }
        onHandMap.set(m.productId, oldQty.add(baseQty));
      } else if (costingMethod === 'STANDARD') {
        unitCost = new Prisma.Decimal(m.product.purchasePrice ?? 0).toDecimalPlaces(
          4,
          Prisma.Decimal.ROUND_HALF_UP,
        );
        absValue = money(baseQty.mul(unitCost));
        remainingQty = direction === 'IN' ? baseQty : ZERO;
        if (oldAvg.lte(0) && unitCost.gt(0)) {
          const stdAvg = unitCost.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          avgCostMap.set(m.productId, stdAvg);
          await tx.product.update({ where: { id: m.productId }, data: { averageCost: stdAvg } });
        }
      } else if (costingMethod === 'AVCO') {
        if (direction === 'IN') {
          const incomingUnit =
            originUnit ?? (externalType === 'SUPPLIER' ? (poBaseUnitCost ?? fallbackCost) : fallbackCost);
          unitCost = incomingUnit.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
          absValue = money(baseQty.mul(unitCost));
          remainingQty = baseQty;

          let newAvg: Prisma.Decimal;
          if (oldQty.gt(0)) {
            const oldTotalValue = (oldAvg.gt(0) ? oldAvg : unitCost).mul(oldQty);
            newAvg = oldTotalValue
              .add(absValue)
              .div(oldQty.add(baseQty))
              .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          } else {
            newAvg = unitCost.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
          }
          avgCostMap.set(m.productId, newAvg);
          onHandMap.set(m.productId, oldQty.add(baseQty));
          await tx.product.update({ where: { id: m.productId }, data: { averageCost: newAvg } });
        } else {
          unitCost = (originUnit ?? fallbackCost).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
          absValue = money(baseQty.mul(unitCost));
          remainingQty = ZERO;
          onHandMap.set(m.productId, oldQty.sub(baseQty));
          // Goods leaving at their origin cost (a vendor return) change the value of what stays: re-average so that
          // average cost x quantity keeps matching the books
          if (originUnit && oldQty.sub(baseQty).gt(0)) {
            const reAveraged = oldAvg.mul(oldQty).sub(absValue).div(oldQty.sub(baseQty));
            if (reAveraged.gt(0)) {
              const newAvg = reAveraged.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
              avgCostMap.set(m.productId, newAvg);
              await tx.product.update({ where: { id: m.productId }, data: { averageCost: newAvg } });
            }
          }
        }
      } else {
        if (direction === 'IN') {
          const incomingUnit =
            originUnit ?? (externalType === 'SUPPLIER' ? (poBaseUnitCost ?? fallbackCost) : fallbackCost);
          unitCost = incomingUnit.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
          absValue = money(baseQty.mul(unitCost));
          remainingQty = baseQty;
          onHandMap.set(m.productId, oldQty.add(baseQty));
        } else {
          const openLayers = await tx.stockValuationLayer.findMany({
            where: {
              companyId,
              productId: m.productId,
              remainingQty: { gt: 0 },
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          });

          let need = baseQty;
          let accumulatedCost = ZERO;
          for (const layer of openLayers) {
            if (need.lte(0)) break;
            const take = Prisma.Decimal.min(need, layer.remainingQty);
            accumulatedCost = accumulatedCost.add(take.mul(layer.unitCost));
            need = need.sub(take);
            await tx.stockValuationLayer.update({
              where: { id: layer.id },
              data: { remainingQty: layer.remainingQty.sub(take) },
            });
          }
          if (need.gt(0)) {
            accumulatedCost = accumulatedCost.add(need.mul(fallbackCost));
          }
          absValue = money(accumulatedCost);
          unitCost = baseQty.gt(0)
            ? accumulatedCost.div(baseQty).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP)
            : fallbackCost.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
          remainingQty = ZERO;
          onHandMap.set(m.productId, oldQty.sub(baseQty));
        }
      }

      assertStockValueFits(absValue, m.product.name);
      const signedQty = direction === 'IN' ? baseQty : baseQty.neg();
      const signedValue = direction === 'IN' ? absValue : absValue.neg();

      await tx.stockMovement.update({
        where: { id: m.id },
        data: { unitCost, totalValue: absValue },
      });

      const layer = await tx.stockValuationLayer.create({
        data: {
          tenantId,
          companyId,
          productId: m.productId,
          operationId: m.operationId,
          movementId: m.id,
          quantity: signedQty,
          remainingQty,
          unitCost,
          totalValue: signedValue,
          description: `${m.operation.documentNumber} — ${m.product.name}`,
        },
      });

      if (costingMethod === 'FIFO') {
        await this.refreshFifoAverageCost(tx, companyId, m.productId, unitCost);
      }

      createdLayers.push({
        layerId: layer.id,
        movementId: m.id,
        productName: m.product.name,
        direction,
        externalType,
        valuationMode,
        absValue,
      });
    }

    // Post automatic perpetual inventory journal entry if invoicing is installed
    const automatedLayers = createdLayers.filter(
      (l) => l.valuationMode === 'AUTOMATED' && l.absValue.gt(0),
    );
    if (automatedLayers.length === 0) return;

    const invoicingInstalled = await tx.moduleInstallation.findUnique({
      where: { tenantId_moduleId: { tenantId, moduleId: 'invoicing' } },
      select: { status: true },
    });
    if (invoicingInstalled?.status !== 'INSTALLED') return;

    await this.ledgerService.ensureDefaults(tenantId, companyId, tx);
    const [stkJournal, inventoryAccount] = await Promise.all([
      this.ledgerService.journalByCode(tx, companyId, 'STK'),
      this.ledgerService.accountByRole(tx, companyId, 'INVENTORY_ASSET'),
    ]);

    const op = boundaryMovements[0]!.operation;
    const postingLines: PostingLine[] = [];

    for (const item of automatedLayers) {
      const counterpartRole = counterpartRoleForExternalLocation(item.externalType);
      const counterpartAccount = await this.ledgerService.accountByRole(
        tx,
        companyId,
        counterpartRole,
      );
      const label = `${op.documentNumber} — ${item.productName}`;

      if (item.direction === 'IN') {
        postingLines.push(
          {
            accountId: inventoryAccount.id,
            partnerId: op.partnerId,
            label,
            debit: item.absValue,
          },
          {
            accountId: counterpartAccount.id,
            partnerId: op.partnerId,
            label,
            credit: item.absValue,
          },
        );
      } else {
        postingLines.push(
          {
            accountId: counterpartAccount.id,
            partnerId: op.partnerId,
            label,
            debit: item.absValue,
          },
          {
            accountId: inventoryAccount.id,
            partnerId: op.partnerId,
            label,
            credit: item.absValue,
          },
        );
      }
    }

    if (postingLines.length >= 2) {
      const journalEntryId = await this.ledgerService.post(tx, {
        tenantId,
        companyId,
        journalId: stkJournal.id,
        sourceKey: `stock-op:${op.id}`,
        date: op.validatedAt ?? new Date(),
        reference: op.documentNumber,
        createdById: actor.userId,
        lines: postingLines,
      });

      await tx.stockOperation.update({
        where: { id: op.id },
        data: { journalEntryId },
      });

      await tx.stockValuationLayer.updateMany({
        where: { id: { in: automatedLayers.map((l) => l.layerId) } },
        data: { journalEntryId },
      });
    }
  }

  /**
   * A return is valued at what the goods cost on the movement it returns (Odoo: origin_returned_move_id), not at the average cost of
   * today: otherwise COGS (or the vendor clearing) drifts from the entry the original movement made.
   */
  private async originUnitCost(tx: Prisma.TransactionClient, returnOfLineId: string | null): Promise<Prisma.Decimal | null> {
    if (!returnOfLineId) return null;
    const { _sum } = await tx.stockMovement.aggregate({ where: { operationLineId: returnOfLineId }, _sum: { totalValue: true, baseQuantity: true } });
    if (!_sum.baseQuantity?.gt(0) || !_sum.totalValue?.gt(0)) return null;
    return _sum.totalValue.div(_sum.baseQuantity).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
  }

  /**
   * Dropshipped goods never enter our stock, so they get no valuation layer and leave the average cost alone (Odoo nets its two
   * layers to zero). They are bought and sold at once: Dr COGS / Cr purchase clearing, at the price of the purchase order.
   */
  private async recordDropshipValue(tx: Prisma.TransactionClient, actor: InventoryActor, movements: ValuedMovement[]): Promise<void> {
    const { tenantId, companyId } = actor;
    const op = movements[0]!.operation;
    const values: Array<{ name: string; value: Prisma.Decimal }> = [];
    for (const m of movements) {
      const standard = m.product.category?.costingMethod === 'STANDARD';
      const origin = op.returnOfId ? await this.originUnitCost(tx, m.operationLine.returnOfLineId) : null;
      const unitCost =
        origin ?? (standard ? null : purchaseUnitCost(m)) ?? new Prisma.Decimal(m.product.purchasePrice ?? 0);
      const value = money(m.baseQuantity.mul(unitCost));
      assertStockValueFits(value, m.product.name);
      await tx.stockMovement.update({ where: { id: m.id }, data: { unitCost, totalValue: value } });
      if ((m.product.category?.valuationMode ?? 'AUTOMATED') === 'AUTOMATED' && value.gt(0)) values.push({ name: m.product.name, value });
    }
    if (values.length === 0) return;
    const invoicing = await tx.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId, moduleId: 'invoicing' } }, select: { status: true } });
    if (invoicing?.status !== 'INSTALLED') return;

    await this.ledgerService.ensureDefaults(tenantId, companyId, tx);
    const [journal, cogs, clearing] = await Promise.all([
      this.ledgerService.journalByCode(tx, companyId, 'STK'),
      this.ledgerService.accountByRole(tx, companyId, 'COGS'),
      this.ledgerService.accountByRole(tx, companyId, 'STOCK_PURCHASE_CLEARING'),
    ]);
    const [debit, credit] = op.returnOfId ? [clearing, cogs] : [cogs, clearing];
    const journalEntryId = await this.ledgerService.post(tx, {
      tenantId,
      companyId,
      journalId: journal.id,
      sourceKey: `stock-op:${op.id}`,
      date: op.validatedAt ?? new Date(),
      reference: op.documentNumber,
      createdById: actor.userId,
      lines: values.flatMap(({ name, value }) => {
        const label = `${op.documentNumber} — ${name}`;
        return [
          { accountId: debit.id, partnerId: op.partnerId, label, debit: value },
          { accountId: credit.id, partnerId: op.partnerId, label, credit: value },
        ];
      }),
    });
    await tx.stockOperation.update({ where: { id: op.id }, data: { journalEntryId } });
  }

  private async onHandBeforeOperation(
    tx: Prisma.TransactionClient,
    companyId: string,
    excludeOperationId: string,
    productIds: string[],
  ): Promise<Map<string, Prisma.Decimal>> {
    const result = new Map<string, Prisma.Decimal>();
    if (productIds.length === 0) return result;
    const ids = Prisma.join(productIds);
    const rows = await tx.$queryRaw<Array<{ productId: string; qty: Prisma.Decimal }>>`
      SELECT m."productId",
        SUM(CASE WHEN d.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END)
        - SUM(CASE WHEN s.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END) AS qty
      FROM mod_inventory_movements m
      JOIN mod_inventory_locations s ON s.id = m."sourceLocationId"
      JOIN mod_inventory_locations d ON d.id = m."destinationLocationId"
      WHERE m."companyId" = ${companyId}
        AND m."operationId" <> ${excludeOperationId}
        AND m."productId" IN (${ids}) AND m."ownerId" IS NULL
      GROUP BY m."productId"`;
    for (const r of rows) {
      result.set(r.productId, new Prisma.Decimal(r.qty ?? 0));
    }
    return result;
  }

  private async refreshFifoAverageCost(
    tx: Prisma.TransactionClient,
    companyId: string,
    productId: string,
    fallbackUnitCost: Prisma.Decimal,
  ): Promise<void> {
    const openLayers = await tx.stockValuationLayer.findMany({
      where: { companyId, productId, remainingQty: { gt: 0 } },
      select: { remainingQty: true, unitCost: true },
    });
    let totalQty = ZERO;
    let totalVal = ZERO;
    for (const l of openLayers) {
      totalQty = totalQty.add(l.remainingQty);
      totalVal = totalVal.add(l.remainingQty.mul(l.unitCost));
    }
    const newAvg = totalQty.gt(0)
      ? totalVal.div(totalQty).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
      : fallbackUnitCost.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    await tx.product.update({
      where: { id: productId },
      data: { averageCost: newAvg },
    });
  }

  /**
   * Subcontracting (Odoo mrp_subcontracting_account): the receipt of subcontracted goods was valued at the vendor's price
   * (the service). The components that were consumed at the subcontractor are added to that receipt layer, so the goods are
   * worth service + components: Dr Inventory / Cr WIP (the consumption debited WIP). Returns what the layer was worth before.
   */
  async addValueToReceiptLine(
    tx: Prisma.TransactionClient,
    actor: InventoryActor,
    req: { operationId: string; operationLineId: string; amount: Prisma.Decimal; consumeOperationId: string; reference: string },
  ): Promise<{ serviceValue: Prisma.Decimal }> {
    const { tenantId, companyId } = actor;
    const movement = await tx.stockMovement.findFirst({ where: { operationId: req.operationId, operationLineId: req.operationLineId, tenantId, companyId } });
    const layer = movement ? await tx.stockValuationLayer.findUnique({ where: { movementId: movement.id } }) : null;
    if (!movement || !layer) return { serviceValue: ZERO };
    const amount = money(req.amount);
    const total = layer.totalValue.add(amount);
    const unitCost = layer.quantity.gt(0) ? total.div(layer.quantity).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP) : layer.unitCost;
    await tx.stockValuationLayer.update({ where: { id: layer.id }, data: { totalValue: total, unitCost } });
    await tx.stockMovement.update({ where: { id: movement.id }, data: { unitCost, totalValue: total } });

    // Average cost: the receipt just moved it with the service price only; add the components over the stock on hand
    const product = await tx.product.findUniqueOrThrow({ where: { id: layer.productId }, select: { averageCost: true, category: { select: { costingMethod: true } } } });
    if ((product.category?.costingMethod ?? 'AVCO') === 'AVCO') {
      const onHand = (await tx.stockValuationLayer.aggregate({ where: { tenantId, companyId, productId: layer.productId }, _sum: { quantity: true } }))._sum.quantity ?? ZERO;
      if (new Prisma.Decimal(onHand).gt(0)) {
        const avg = new Prisma.Decimal(product.averageCost ?? 0).mul(onHand).add(amount).div(onHand).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        await tx.product.update({ where: { id: layer.productId }, data: { averageCost: avg } });
      }
    }

    const installed = await tx.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId, moduleId: 'invoicing' } }, select: { status: true } });
    if (installed?.status === 'INSTALLED' && amount.gt(0)) {
      await this.ledgerService.ensureDefaults(tenantId, companyId, tx);
      const [journal, inventory, wip] = await Promise.all([
        this.ledgerService.journalByCode(tx, companyId, 'STK'),
        this.ledgerService.accountByRole(tx, companyId, 'INVENTORY_ASSET'),
        this.ledgerService.accountByRole(tx, companyId, 'WIP'),
      ]);
      await this.ledgerService.post(tx, {
        tenantId,
        companyId,
        journalId: journal.id,
        sourceKey: `mrp:subcontract:${req.consumeOperationId}:${req.operationLineId}`,
        date: new Date(),
        reference: req.reference,
        createdById: actor.userId,
        lines: [
          { accountId: inventory.id, label: `Komponen subkontrak ${req.reference}`, debit: amount },
          { accountId: wip.id, label: `Komponen subkontrak ${req.reference}`, credit: amount },
        ],
      });
    }
    return { serviceValue: layer.totalValue };
  }

  /**
   * Work-order cost of a manufacturing order: Dr WIP / Cr Production Absorbed. Returns the entry id, or null when
   * Invoicing is not installed (the cost is still carried by the finished goods' valuation layer).
   */
  async postProductionLabor(tx: Prisma.TransactionClient, actor: InventoryActor, operationId: string, reference: string, amount: Prisma.Decimal): Promise<string | null> {
    const { tenantId, companyId } = actor;
    const installed = await tx.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId, moduleId: 'invoicing' } }, select: { status: true } });
    if (installed?.status !== 'INSTALLED') return null;
    await this.ledgerService.ensureDefaults(tenantId, companyId, tx);
    const [journal, wip, absorbed] = await Promise.all([
      this.ledgerService.journalByCode(tx, companyId, 'STK'),
      this.ledgerService.accountByRole(tx, companyId, 'WIP'),
      this.ledgerService.accountByRole(tx, companyId, 'PRODUCTION_ABSORBED'),
    ]);
    return this.ledgerService.post(tx, {
      tenantId,
      companyId,
      journalId: journal.id,
      sourceKey: `mrp:labor:${operationId}`,
      date: new Date(),
      reference,
      createdById: actor.userId,
      lines: [
        { accountId: wip.id, label: `Biaya produksi ${reference}`, debit: amount },
        { accountId: absorbed.id, label: `Biaya produksi dibebankan ${reference}`, credit: amount },
      ],
    });
  }

  private costOf(
    p: { averageCost: Prisma.Decimal; purchasePrice: Prisma.Decimal },
    costingMethod: string,
    onHand: Prisma.Decimal,
    fifo: { qty: Prisma.Decimal; value: Prisma.Decimal } | undefined,
  ): { unitCost: Prisma.Decimal; totalValue: Prisma.Decimal } {
    const avgOrPurchase = p.averageCost.gt(0) ? p.averageCost : p.purchasePrice;
    const unitCost = costingMethod === 'STANDARD' ? p.purchasePrice : avgOrPurchase;
    if (!onHand.gt(0)) return { unitCost, totalValue: ZERO };
    if (costingMethod === 'FIFO' && fifo && fifo.qty.gt(0)) {
      const extraQty = Prisma.Decimal.max(onHand.sub(fifo.qty), ZERO);
      const totalValue = money(fifo.value.add(extraQty.mul(avgOrPurchase)));
      return { unitCost: totalValue.div(onHand).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP), totalValue };
    }
    return { unitCost, totalValue: money(onHand.mul(unitCost)) };
  }

  /** Unit cost of each product as the valuation report values it (a FIFO product: the average of its open layers). */
  async unitCosts(tenantId: string, companyId: string, productIds: string[]): Promise<Map<string, Prisma.Decimal>> {
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds }, tenantId, companyId },
      select: { id: true, averageCost: true, purchasePrice: true, category: { select: { costingMethod: true } } },
    });
    const onHand = await this.currentOwnedOnHand(companyId, productIds);
    const fifo = await this.openFifoValueByProduct(companyId, products.filter((p) => p.category?.costingMethod === 'FIFO').map((p) => p.id));
    return new Map(products.map((p) => [p.id, this.costOf(p, p.category?.costingMethod ?? 'AVCO', onHand.get(p.id) ?? ZERO, fifo.get(p.id)).unitCost]));
  }

  /** What one base unit was worth in the books at a past moment: the value posted until then over the quantity until then */
  async unitCostsAt(companyId: string, productIds: string[], at: Date): Promise<Map<string, Prisma.Decimal>> {
    if (productIds.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<Array<{ id: string; qty: Prisma.Decimal; value: Prisma.Decimal }>>`
      SELECT t.id, SUM(t.qty) AS qty, SUM(t.value) AS value FROM (
        SELECT v."productId" AS id, v.quantity AS qty, v."totalValue" AS value
        FROM mod_inventory_valuation_layers v JOIN mod_inventory_movements m ON m.id = v."movementId"
        WHERE v."companyId" = ${companyId} AND v."productId" IN (${Prisma.join(productIds)}) AND m."effectiveAt" <= ${utcTimestamp(at)}
        UNION ALL
        SELECT r."productId", 0, r.difference FROM mod_inventory_revaluations r
        WHERE r."companyId" = ${companyId} AND r."productId" IN (${Prisma.join(productIds)}) AND r."createdAt" <= ${utcTimestamp(at)}
      ) t GROUP BY t.id`;
    return new Map(rows.map((r) => [r.id, new Prisma.Decimal(r.qty).gt(0) ? new Prisma.Decimal(r.value).div(r.qty) : ZERO]));
  }

  async getValuationReport(
    tenantId: string,
    companyId: string,
    q: QueryValuationDto,
  ): Promise<StockValuationResponseDto> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 50;
    const search = q.search?.trim();

    const where: Prisma.ProductWhereInput = {
      tenantId,
      companyId,
      productType: 'GOODS',
      isActive: true,
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.costingMethod ? { category: { costingMethod: q.costingMethod } } : {}),
      ...(search
        ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { internalReference: { contains: search, mode: 'insensitive' } },
          ],
        }
        : {}),
    };

    const allProducts = await this.prisma.product.findMany({
      where,
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        internalReference: true,
        categoryId: true,
        purchasePrice: true,
        averageCost: true,
        baseUom: { select: { symbol: true } },
        category: { select: { id: true, name: true, costingMethod: true, valuationMode: true } },
      },
    });

    const productIds = allProducts.map((p) => p.id);
    const onHandMap = await this.currentOwnedOnHand(companyId, productIds);
    const fifoProductIds = allProducts
      .filter((p) => (p.category?.costingMethod ?? 'AVCO') === 'FIFO')
      .map((p) => p.id);
    const fifoLayersMap = await this.openFifoValueByProduct(companyId, fifoProductIds);

    let totalInventoryValue = ZERO;
    const allRows: StockValuationRowDto[] = allProducts.map((p) => {
      const costingMethod = p.category?.costingMethod ?? 'AVCO';
      const valuationMode = p.category?.valuationMode ?? 'AUTOMATED';
      const onHand = onHandMap.get(p.id) ?? ZERO;
      const { unitCost, totalValue } = this.costOf(p, costingMethod, onHand, fifoLayersMap.get(p.id));

      totalInventoryValue = totalInventoryValue.add(totalValue);

      return {
        productId: p.id,
        productName: p.name,
        productSku: p.internalReference,
        categoryId: p.categoryId,
        categoryName: p.category?.name ?? null,
        costingMethod,
        valuationMode,
        baseUomSymbol: p.baseUom.symbol,
        onHand: onHand.toString(),
        unitCost: unitCost.toFixed(2),
        totalValue: totalValue.toFixed(2),
      };
    });

    const total = allRows.length;
    const items = allRows.slice((page - 1) * limit, page * limit);

    return {
      items,
      totalInventoryValue: totalInventoryValue.toFixed(2),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async getValuationLayers(
    tenantId: string,
    companyId: string,
    q: QueryValuationLayersDto,
  ): Promise<PaginatedResult<StockValuationLayerDto>> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 50;
    const search = q.search?.trim();

    const where: Prisma.StockValuationLayerWhereInput = {
      tenantId,
      companyId,
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.operationId ? { operationId: q.operationId } : {}),
      ...(search
        ? {
          OR: [
            { product: { name: { contains: search, mode: 'insensitive' } } },
            { product: { internalReference: { contains: search, mode: 'insensitive' } } },
            { operation: { documentNumber: { contains: search, mode: 'insensitive' } } },
          ],
        }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.stockValuationLayer.count({ where }),
      this.prisma.stockValuationLayer.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          product: {
            select: {
              name: true,
              internalReference: true,
              baseUom: { select: { symbol: true } },
            },
          },
          operation: { select: { documentNumber: true, type: true } },
          journalEntry: { select: { entryNumber: true } },
        },
      }),
    ]);

    return {
      items: rows.map((r) => ({
        id: r.id,
        createdAt: r.createdAt.toISOString(),
        productId: r.productId,
        productName: r.product.name,
        productSku: r.product.internalReference,
        baseUomSymbol: r.product.baseUom.symbol,
        operationId: r.operationId,
        operationNumber: r.operation.documentNumber,
        operationType: r.operation.type,
        quantity: r.quantity.toString(),
        remainingQty: r.remainingQty.toString(),
        unitCost: r.unitCost.toFixed(2),
        totalValue: r.totalValue.toFixed(2),
        journalEntryId: r.journalEntryId,
        journalEntryNumber: r.journalEntry?.entryNumber ?? null,
        description: r.description,
      })),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  private async currentOwnedOnHand(
    companyId: string,
    productIds: string[],
  ): Promise<Map<string, Prisma.Decimal>> {
    const result = new Map<string, Prisma.Decimal>();
    if (productIds.length === 0) return result;
    const ids = Prisma.join(productIds);
    const rows = await this.prisma.$queryRaw<Array<{ productId: string; qty: Prisma.Decimal }>>`
      SELECT m."productId",
        SUM(CASE WHEN d.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END)
        - SUM(CASE WHEN s.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END) AS qty
      FROM mod_inventory_movements m
      JOIN mod_inventory_locations s ON s.id = m."sourceLocationId"
      JOIN mod_inventory_locations d ON d.id = m."destinationLocationId"
      WHERE m."companyId" = ${companyId} AND m."productId" IN (${ids}) AND m."ownerId" IS NULL
      GROUP BY m."productId"`;
    for (const r of rows) {
      result.set(r.productId, new Prisma.Decimal(r.qty ?? 0));
    }
    return result;
  }

  private async openFifoValueByProduct(
    companyId: string,
    productIds: string[],
  ): Promise<Map<string, { qty: Prisma.Decimal; value: Prisma.Decimal }>> {
    const result = new Map<string, { qty: Prisma.Decimal; value: Prisma.Decimal }>();
    if (productIds.length === 0) return result;
    const layers = await this.prisma.stockValuationLayer.findMany({
      where: { companyId, productId: { in: productIds }, remainingQty: { gt: 0 } },
      select: { productId: true, remainingQty: true, unitCost: true },
    });
    for (const l of layers) {
      const cur = result.get(l.productId) ?? { qty: ZERO, value: ZERO };
      result.set(l.productId, {
        qty: cur.qty.add(l.remainingQty),
        value: cur.value.add(l.remainingQty.mul(l.unitCost)),
      });
    }
    return result;
  }
}

