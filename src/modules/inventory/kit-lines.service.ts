import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { KitRecipeService } from '../../core/events/kit-recipe.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { ZERO, ceilToPrecision, fromBaseQuantity, toBaseQuantity } from './inventory.constants';

type Tx = Prisma.TransactionClient;
/** The order line the components belong to */
const LINE = { sales: 'salesOrderLineId', purchase: 'purchaseOrderLineId' } as const;
type Kind = keyof typeof LINE;

interface OrderGoodsLine {
  id: string;
  productId: string | null;
  uomId: string | null;
  quantity: Prisma.Decimal;
  uom: { conversionFactor: Prisma.Decimal } | null;
  product: { baseUom: { conversionFactor: Prisma.Decimal } } | null;
}

/** What a stock document of an order has to move for one order line: the product itself, or one component of a kit */
export interface StockDemand {
  /** The same key as `StockLedgerRepository.postedForOrderLines` */
  key: string;
  lineId: string;
  productId: string;
  uomId: string;
  uomFactor: Prisma.Decimal;
  baseFactor: Prisma.Decimal;
  quantity: Prisma.Decimal;
  baseQuantity: Prisma.Decimal;
}

/**
 * What `kits` base units of a kit take of one component, in the unit of the component. Up to what that unit can count (Odoo
 * bom.explode): half a screw more rather than half a screw short.
 */
export function kitPartQuantity(part: { baseQuantity: Prisma.Decimal; kitQuantity: Prisma.Decimal; uom: { conversionFactor: Prisma.Decimal; roundingPrecision: Prisma.Decimal } }, kits: Prisma.Decimal, baseFactor: Prisma.Decimal): Prisma.Decimal {
  return ceilToPrecision(fromBaseQuantity(part.baseQuantity.mul(kits).div(part.kitQuantity), part.uom.conversionFactor, baseFactor), part.uom.roundingPrecision);
}

/** Kits on orders (Odoo sale_mrp, purchase_mrp): a kit is never stocked, so its components are delivered and received instead. */
@Injectable()
export class KitLinesService {
  constructor(private readonly recipes: KitRecipeService) {}

  /**
   * Copy the recipe of every kit onto its order line. A line that already moved goods keeps the recipe it was shipped with; `refresh`
   * (a document made anew) takes today's recipe for the others, without it only a line that has none yet gets one.
   */
  async freeze(tx: Tx, scope: { tenantId: string; companyId: string }, kind: Kind, lines: Array<Pick<OrderGoodsLine, 'id' | 'productId'>>, refresh: boolean): Promise<void> {
    const col = LINE[kind];
    const ofLines = { [col]: { in: lines.map((l) => l.id) } };
    const moved = await tx.stockOperationLine.findMany({ where: { ...ofLines, movement: { isNot: null } }, select: { salesOrderLineId: true, purchaseOrderLineId: true } });
    const started = new Set(moved.map((m) => m[col]));
    const copied = refresh ? [] : await tx.orderLineKitComponent.findMany({ where: ofLines, select: { salesOrderLineId: true, purchaseOrderLineId: true, kitProductId: true } });
    const open = lines.filter((l) => l.productId && !started.has(l.id) && !copied.some((c) => c[col] === l.id && c.kitProductId === l.productId));
    if (open.length === 0) return;
    const recipes = await this.recipes.resolve(tx, scope, Array.from(new Set(open.map((l) => l.productId!))));
    await tx.orderLineKitComponent.deleteMany({ where: { [col]: { in: open.map((l) => l.id) } } });
    await tx.orderLineKitComponent.createMany({
      data: open.flatMap((l) => {
        const recipe = recipes.get(l.productId!);
        return recipe ? recipe.components.map((c, i) => ({ ...c, [col]: l.id, kitProductId: l.productId!, sequence: i + 1, kitQuantity: recipe.kitQuantity })) : [];
      }),
    });
  }

  /** The goods lines of an order as what has to be moved, kits replaced by their components */
  async demands(tx: Tx, kind: Kind, lines: OrderGoodsLine[]): Promise<StockDemand[]> {
    const col = LINE[kind];
    const components = await tx.orderLineKitComponent.findMany({
      where: { [col]: { in: lines.map((l) => l.id) } },
      orderBy: { sequence: 'asc' },
      include: { uom: { select: { conversionFactor: true, roundingPrecision: true } }, product: { select: { baseUom: { select: { conversionFactor: true } } } } },
    });
    return lines.flatMap((l): StockDemand[] => {
      const kitFactor = l.product!.baseUom.conversionFactor;
      const ordered = toBaseQuantity(l.quantity, l.uom!.conversionFactor, kitFactor);
      const parts = components.filter((c) => c[col] === l.id);
      if (parts.length === 0) {
        return [{ key: l.id, lineId: l.id, productId: l.productId!, uomId: l.uomId!, uomFactor: l.uom!.conversionFactor, baseFactor: kitFactor, quantity: l.quantity, baseQuantity: ordered }];
      }
      return parts.map((c) => {
        const baseFactor = c.product.baseUom.conversionFactor;
        const quantity = kitPartQuantity(c, ordered, baseFactor);
        return { key: `${l.id}|${c.productId}`, lineId: l.id, productId: c.productId, uomId: c.uomId, uomFactor: c.uom.conversionFactor, baseFactor, quantity, baseQuantity: toBaseQuantity(quantity, c.uom.conversionFactor, baseFactor) };
      });
    });
  }

  /** How many of each kit the free stock of its components is enough for; products that are no kit are absent */
  async available(db: PrismaService, scope: { tenantId: string; companyId: string }, productIds: string[], freeOf: (productIds: string[]) => Promise<Map<string, Prisma.Decimal>>): Promise<Map<string, Prisma.Decimal>> {
    const recipes = await this.recipes.resolve(db, scope, productIds);
    const result = new Map<string, Prisma.Decimal>();
    if (recipes.size === 0) return result;
    const [free, products] = await Promise.all([
      freeOf(Array.from(new Set(Array.from(recipes.values()).flatMap((r) => r.components.map((c) => c.productId))))),
      db.product.findMany({ where: { id: { in: Array.from(recipes.keys()) } }, select: { id: true, baseUom: { select: { roundingPrecision: true } } } }),
    ]);
    for (const { id, baseUom } of products) {
      const recipe = recipes.get(id)!;
      const least = Prisma.Decimal.min(...recipe.components.map((c) => (free.get(c.productId) ?? ZERO).mul(recipe.kitQuantity).div(c.baseQuantity)));
      const step = baseUom.roundingPrecision.gt(0) ? baseUom.roundingPrecision : new Prisma.Decimal(1);
      result.set(id, Prisma.Decimal.max(ZERO, least.div(step).toDecimalPlaces(0, Prisma.Decimal.ROUND_FLOOR).mul(step)));
    }
    return result;
  }

  /** Lines of a transfer made by hand, or of a sale at the register: a kit is replaced by its components */
  async expand<T extends { productId: string; uomId: string; plannedQuantity: number; doneQuantity?: number }>(tx: Tx, scope: { tenantId: string; companyId: string }, input: T[]): Promise<T[]> {
    const recipes = await this.recipes.resolve(tx, scope, Array.from(new Set(input.map((l) => l.productId))));
    if (recipes.size === 0) return input;
    const uomIds = [...input.map((l) => l.uomId), ...Array.from(recipes.values()).flatMap((r) => r.components.map((c) => c.uomId))];
    const productIds = [...recipes.keys(), ...Array.from(recipes.values()).flatMap((r) => r.components.map((c) => c.productId))];
    const [uoms, products] = await Promise.all([
      tx.uom.findMany({ where: { id: { in: uomIds }, tenantId: scope.tenantId }, select: { id: true, categoryId: true, conversionFactor: true, roundingPrecision: true } }),
      tx.product.findMany({ where: { id: { in: productIds }, ...scope }, select: { id: true, baseUom: { select: { categoryId: true, conversionFactor: true } } } }),
    ]);
    const uomOf = new Map(uoms.map((u) => [u.id, u]));
    const baseOf = new Map(products.map((p) => [p.id, p.baseUom]));
    return input.flatMap((l) => {
      const recipe = recipes.get(l.productId);
      const unit = uomOf.get(l.uomId);
      const kitUnit = baseOf.get(l.productId);
      // A wrong unit is refused by the check every line goes through
      if (!recipe || !unit || !kitUnit || unit.categoryId !== kitUnit.categoryId) return [l];
      return recipe.components.map((c) => {
        const uom = uomOf.get(c.uomId)!;
        const needed = (kits: number) =>
          kitPartQuantity({ baseQuantity: c.baseQuantity, kitQuantity: recipe.kitQuantity, uom }, toBaseQuantity(new Prisma.Decimal(kits), unit.conversionFactor, kitUnit.conversionFactor), baseOf.get(c.productId)!.conversionFactor).toNumber();
        return { ...l, productId: c.productId, uomId: c.uomId, plannedQuantity: needed(l.plannedQuantity), doneQuantity: needed(l.doneQuantity ?? 0), lotId: undefined, lotNumber: undefined, packageId: undefined };
      });
    });
  }
}
