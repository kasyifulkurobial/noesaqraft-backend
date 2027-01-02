import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { KitRecipe } from '../../core/events/kit-recipe.service';
import type { PrismaService } from '../../core/prisma/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;

export interface RecipeLine {
  componentId: string;
  quantity: Prisma.Decimal;
  uomId: string;
  /** Part of the cost of what is exploded (1 = all of it); followed through nested kits when the caller sets it */
  share?: Prisma.Decimal;
}

const MAX_DEPTH = 5;
/** Most kit lines one explosion may expand (all levels together): a legal but wide tree of kits would otherwise build millions of lines */
export const MAX_KIT_EXPANSION = 20_000;

/** What is left of the expansion allowance; one object can be shared by several explosions (a list of BOMs) */
export interface KitBudget {
  left: number;
}

const add = (a: RecipeLine, b: RecipeLine): RecipeLine => ({ ...a, quantity: a.quantity.add(b.quantity), ...(a.share && b.share ? { share: a.share.add(b.share) } : {}) });

/** What each line of a kit carries of its cost (Odoo _get_cost_share): the percentage typed on it, or the same for all when none is */
function shareOf(kit: { lines: Array<{ costShare: Prisma.Decimal }> }, line: { costShare: Prisma.Decimal }): Prisma.Decimal {
  return kit.lines.some((l) => l.costShare.gt(0)) ? line.costShare.div(100) : new Prisma.Decimal(1).div(kit.lines.length);
}

/** Same component and unit twice: add the quantities, keep the first position. */
function merge(lines: RecipeLine[]): RecipeLine[] {
  const out = new Map<string, RecipeLine>();
  for (const l of lines) {
    const key = `${l.componentId}|${l.uomId}`;
    const seen = out.get(key);
    out.set(key, seen ? add(seen, l) : l);
  }
  return Array.from(out.values());
}

/**
 * Replace every component that is a kit (it has an active PHANTOM bill of materials) by the components of the kit,
 * scaled to the quantity needed, down to real components. A kit is never built or stocked.
 */
export async function explodeKits(
  db: Db,
  tenantId: string,
  companyId: string,
  lines: RecipeLine[],
  depth = 0,
  budget: KitBudget = { left: MAX_KIT_EXPANSION },
): Promise<RecipeLine[]> {
  if (depth > MAX_DEPTH) throw new BadRequestException('A kit contains itself, directly or through other kits');
  // The same component twice is one line: the working set of a level is its distinct components, not the paths that lead to them
  lines = merge(lines);
  const ids = Array.from(new Set(lines.map((l) => l.componentId)));
  const kits = await db.mrpBom.findMany({
    where: { tenantId, companyId, isActive: true, type: 'PHANTOM', productId: { in: ids } },
    orderBy: { createdAt: 'desc' },
    include: { lines: { orderBy: { sequence: 'asc' } }, uom: { select: { conversionFactor: true } } },
  });
  if (kits.length === 0) return merge(lines);
  const kitOf = new Map<string, (typeof kits)[number]>();
  for (const k of kits) if (!kitOf.has(k.productId)) kitOf.set(k.productId, k);
  const uoms = await db.uom.findMany({ where: { id: { in: lines.map((l) => l.uomId) } }, select: { id: true, conversionFactor: true } });

  const plain: RecipeLine[] = [];
  const inner = new Map<string, RecipeLine>();
  for (const l of lines) {
    const kit = kitOf.get(l.componentId);
    if (!kit) {
      plain.push(l);
      continue;
    }
    const factor = uoms.find((u) => u.id === l.uomId)?.conversionFactor ?? kit.uom.conversionFactor;
    // How many runs of the kit recipe the line asks for, whatever unit the line uses
    const runs = l.quantity.mul(factor).div(kit.uom.conversionFactor).div(kit.quantity);
    budget.left -= kit.lines.length;
    if (budget.left < 0) throw new BadRequestException('The kits of this bill of materials expand into too many lines (nested kits are too wide)');
    for (const kl of kit.lines) {
      const part: RecipeLine = { componentId: kl.componentId, quantity: kl.quantity.mul(runs).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP), uomId: kl.uomId, ...(l.share ? { share: l.share.mul(shareOf(kit, kl)) } : {}) };
      const key = `${kl.componentId}|${kl.uomId}`;
      const seen = inner.get(key);
      inner.set(key, seen ? add(seen, part) : part);
    }
  }
  const expanded = inner.size ? await explodeKits(db, tenantId, companyId, Array.from(inner.values()), depth + 1, budget) : [];
  return merge([...plain, ...expanded]);
}

/** What is in each of the products that are kits, per run of the recipe and in base units, down to real components */
export async function kitRecipes(db: Db, { tenantId, companyId }: { tenantId: string; companyId: string }, productIds: string[]): Promise<Map<string, KitRecipe>> {
  const result = new Map<string, KitRecipe>();
  const kits = await db.mrpBom.findMany({
    where: { tenantId, companyId, isActive: true, type: 'PHANTOM', productId: { in: productIds } },
    orderBy: { createdAt: 'desc' },
    select: { productId: true, quantity: true, uomId: true, uom: { select: { conversionFactor: true } }, product: { select: { baseUom: { select: { conversionFactor: true } } } } },
  });
  for (const kit of kits) {
    if (result.has(kit.productId)) continue;
    const parts = await explodeKits(db, tenantId, companyId, [{ componentId: kit.productId, quantity: kit.quantity, uomId: kit.uomId, share: new Prisma.Decimal(1) }]);
    const [uoms, products] = await Promise.all([
      db.uom.findMany({ where: { id: { in: parts.map((p) => p.uomId) } }, select: { id: true, conversionFactor: true } }),
      db.product.findMany({ where: { id: { in: parts.map((p) => p.componentId) } }, select: { id: true, baseUom: { select: { conversionFactor: true } } } }),
    ]);
    const components = new Map<string, KitRecipe['components'][number]>();
    for (const p of parts) {
      if (!p.quantity.gt(0)) continue;
      const factor = uoms.find((u) => u.id === p.uomId)!.conversionFactor.div(products.find((x) => x.id === p.componentId)!.baseUom.conversionFactor);
      const seen = components.get(p.componentId);
      components.set(p.componentId, { productId: p.componentId, uomId: seen?.uomId ?? p.uomId, baseQuantity: p.quantity.mul(factor).add(seen?.baseQuantity ?? 0).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP), costShare: p.share!.add(seen?.costShare ?? 0).toDecimalPlaces(8, Prisma.Decimal.ROUND_HALF_UP) });
    }
    if (components.size === 0) continue;
    // Thirds never add up: the component that carries most takes the rest, so the whole price of a kit reaches the stock
    const list = Array.from(components.values());
    const heaviest = list.reduce((a, b) => (b.costShare.gt(a.costShare) ? b : a));
    heaviest.costShare = heaviest.costShare.add(new Prisma.Decimal(1).sub(list.reduce((sum, c) => sum.add(c.costShare), new Prisma.Decimal(0))));
    result.set(kit.productId, { kitQuantity: kit.quantity.mul(kit.uom.conversionFactor).div(kit.product.baseUom.conversionFactor).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP), components: list });
  }
  return result;
}
