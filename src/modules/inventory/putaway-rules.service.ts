import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PaginatedResult, PutawayRuleDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { StockLedgerRepository } from './stock-ledger.repository';
import type { InventoryActor } from './stock-operations.service';
import { CreatePutawayRuleDto, QueryPutawayRulesDto, UpdatePutawayRuleDto } from './dto/putaway.dto';

type Db = Prisma.TransactionClient | PrismaService;
const ZERO = new Prisma.Decimal(0);

/** What is stored in one go: loose goods, or a package with everything in it (base units by product) */
export interface PutawayGoods {
  packageTypeId: string | null;
  contents: Map<string, Prisma.Decimal>;
}
export type PutawayPending = Map<string, PutawayGoods[]>;

/**
 * Putaway rules (Odoo stock.putaway.rule): goods that arrive at a location, or below it, are stored where the rule says. A rule
 * names one product, a product category, or neither (every product), and may be for some package types only. The closest location with
 * a matching rule wins, and within it the package type beats the product beats the category beats "any product", then the sequence.
 */
@Injectable()
export class PutawayRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: StockLedgerRepository,
  ) {}

  async list(actor: InventoryActor, q: QueryPutawayRulesDto): Promise<PaginatedResult<PutawayRuleDto>> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 50;
    const search = q.search?.trim();
    const [products, categories, locations] = await Promise.all([
      search ? this.prisma.product.findMany({ where: { companyId: actor.companyId, OR: [{ name: { contains: search, mode: 'insensitive' } }, { internalReference: { contains: search, mode: 'insensitive' } }] }, select: { id: true } }) : [],
      search ? this.prisma.productCategory.findMany({ where: { companyId: actor.companyId, name: { contains: search, mode: 'insensitive' } }, select: { id: true } }) : [],
      search ? this.prisma.stockLocation.findMany({ where: { companyId: actor.companyId, OR: [{ code: { contains: search, mode: 'insensitive' } }, { name: { contains: search, mode: 'insensitive' } }] }, select: { id: true } }) : [],
    ]);
    const where: Prisma.PutawayRuleWhereInput = {
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      ...(q.includeInactive ? {} : { isActive: true }),
      ...(q.locationInId ? { locationInId: q.locationInId } : {}),
      ...(q.productId ? { productId: q.productId } : {}),
      ...(search
        ? {
            OR: [
              { productId: { in: products.map((p) => p.id) } },
              { categoryId: { in: categories.map((c) => c.id) } },
              { locationInId: { in: locations.map((l) => l.id) } },
              { locationOutId: { in: locations.map((l) => l.id) } },
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.putawayRule.count({ where }),
      this.prisma.putawayRule.findMany({ where, orderBy: [{ locationInId: 'asc' }, { sequence: 'asc' }, { createdAt: 'asc' }], skip: (page - 1) * limit, take: limit }),
    ]);
    return { items: await this.toDtos(actor.companyId, rows), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async get(actor: InventoryActor, id: string): Promise<PutawayRuleDto> {
    const row = await this.prisma.putawayRule.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!row) throw new NotFoundException('Putaway rule not found');
    return (await this.toDtos(actor.companyId, [row]))[0]!;
  }

  async create(actor: InventoryActor, dto: CreatePutawayRuleDto): Promise<PutawayRuleDto> {
    const place = { sublocation: dto.sublocation ?? 'NO', storageCategoryId: dto.sublocation === 'CLOSEST' ? dto.storageCategoryId ?? null : null, packageTypeIds: dto.packageTypeIds ?? [] };
    await this.validate(actor, { locationInId: dto.locationInId, locationOutId: dto.locationOutId, productId: dto.productId ?? null, categoryId: dto.categoryId ?? null, ...place });
    const created = await this.prisma.putawayRule.create({
      data: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        locationInId: dto.locationInId,
        locationOutId: dto.locationOutId,
        // A rule is for a product or for a category, not both (Odoo: the product wins and the category is cleared)
        productId: dto.productId ?? null,
        categoryId: dto.productId ? null : (dto.categoryId ?? null),
        ...place,
        sequence: dto.sequence ?? 10,
        isActive: dto.isActive ?? true,
      },
    });
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'inventory.putaway_rule.created', entity: 'PutawayRule', entityId: created.id, payload: { locationInId: dto.locationInId, locationOutId: dto.locationOutId, productId: dto.productId ?? null, categoryId: dto.categoryId ?? null } });
    return this.get(actor, created.id);
  }

  async update(actor: InventoryActor, id: string, dto: UpdatePutawayRuleDto): Promise<PutawayRuleDto> {
    const existing = await this.prisma.putawayRule.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!existing) throw new NotFoundException('Putaway rule not found');
    const locationInId = dto.locationInId ?? existing.locationInId;
    const locationOutId = dto.locationOutId ?? existing.locationOutId;
    const productId = dto.productId !== undefined ? dto.productId : existing.productId;
    const categoryId = dto.categoryId !== undefined ? dto.categoryId : existing.categoryId;
    const sublocation = dto.sublocation ?? existing.sublocation;
    const storageCategoryId = sublocation !== 'CLOSEST' ? null : dto.storageCategoryId !== undefined ? dto.storageCategoryId : existing.storageCategoryId;
    const packageTypeIds = dto.packageTypeIds ?? existing.packageTypeIds;
    await this.validate(actor, { locationInId, locationOutId, productId, categoryId, sublocation, storageCategoryId, packageTypeIds });
    await this.prisma.putawayRule.update({
      where: { id },
      data: { locationInId, locationOutId, productId, categoryId: productId ? null : categoryId, sublocation, storageCategoryId, packageTypeIds, sequence: dto.sequence, isActive: dto.isActive },
    });
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'inventory.putaway_rule.updated', entity: 'PutawayRule', entityId: id, payload: { ...dto } });
    return this.get(actor, id);
  }

  async remove(actor: InventoryActor, id: string): Promise<{ deleted: true }> {
    const existing = await this.prisma.putawayRule.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
    if (!existing) throw new NotFoundException('Putaway rule not found');
    await this.prisma.putawayRule.delete({ where: { id } });
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'inventory.putaway_rule.deleted', entity: 'PutawayRule', entityId: id, payload: {} });
    return { deleted: true };
  }

  /**
   * Where goods arriving at `locationId` are stored: the rules of the location, then of the locations above it (Odoo:
   * `_get_putaway_strategy` walks up the parents), the first rule with a place that can take the goods (its storage category: the
   * capacity of the product or of the package type, and whether another product may be put there). Null when no rule applies, the
   * goods stay where the operation sends them. `pending` is what the lines of the same document already sent to each location.
   */
  async resolve(db: Db, companyId: string, locationId: string, product: { id: string; categoryId: string | null }, goods: PutawayGoods, pending: PutawayPending): Promise<string | null> {
    const all = await db.putawayRule.findMany({ where: { companyId, isActive: true }, orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }] });
    const rules = all.filter((r) => r.packageTypeIds.length === 0 || (goods.packageTypeId && r.packageTypeIds.includes(goods.packageTypeId)));
    if (rules.length === 0) return null;
    const chain = await this.ancestry(db, companyId, locationId);
    // The category of the product and the ones above it: the closest category wins
    const categoryChain: string[] = [];
    if (product.categoryId) {
      const categories = await db.productCategory.findMany({ where: { companyId }, select: { id: true, parentId: true } });
      const byId = new Map(categories.map((c) => [c.id, c.parentId]));
      for (let id: string | null | undefined = product.categoryId; id && categoryChain.length < 12 && !categoryChain.includes(id); id = byId.get(id)) categoryChain.push(id);
    }
    // Best first: closest location, then a rule for the package type, then product, category (closest), any product; each by sequence
    const rank = (r: (typeof rules)[number]): number => {
      const what = r.productId ? (r.productId === product.id ? 0 : -1) : r.categoryId ? (categoryChain.includes(r.categoryId) ? 1 + categoryChain.indexOf(r.categoryId) : -1) : 20;
      return what < 0 || !chain.includes(r.locationInId) ? -1 : chain.indexOf(r.locationInId) * 100 + (r.packageTypeIds.length > 0 ? 0 : 50) + what;
    };
    const ranked = rules.map((rule) => ({ rule, rank: rank(rule) })).filter((r) => r.rank >= 0).sort((x, y) => x.rank - y.rank);
    const full = new Set<string>();
    for (const { rule } of ranked) {
      for (const at of await this.placesOf(db, companyId, rule, product.id, goods.packageTypeId)) {
        if (full.has(at)) continue;
        if (!(await this.fits(db, companyId, at, goods, pending))) {
          full.add(at);
          continue;
        }
        pending.set(at, [...(pending.get(at) ?? []), goods]);
        return at;
      }
    }
    return null;
  }

  /** The places a rule names, in the order to try them (Odoo sublocation) */
  private async placesOf(db: Db, companyId: string, rule: Prisma.PutawayRuleGetPayload<object>, productId: string, packageTypeId: string | null): Promise<string[]> {
    if (rule.sublocation === 'NO') return [rule.locationOutId];
    const below = await this.ledger.subtreeIds(db, companyId, rule.locationOutId);
    if (rule.sublocation === 'LAST_USED') {
      const last = await db.stockMovement.findFirst({ where: { companyId, productId, destinationLocationId: { in: below } }, orderBy: [{ effectiveAt: 'desc' }, { createdAt: 'desc' }], select: { destinationLocationId: true } });
      return [last?.destinationLocationId ?? rule.locationOutId];
    }
    const places = await db.stockLocation.findMany({ where: { id: { in: below.filter((id) => id !== rule.locationOutId) }, isActive: true, storageCategoryId: rule.storageCategoryId }, select: { id: true }, orderBy: { code: 'asc' } });
    // Where the same product, or the same kind of package, is stored already comes first
    const having = new Set(packageTypeId ? (await this.outerPackages(db, companyId, below)).filter((p) => p.typeId === packageTypeId).map((p) => p.locationId) : await this.holding(db, companyId, productId, below));
    // shortcut: every place is checked with queries of its own until one has room, load them together when a zone has hundreds of full places
    return [...places.filter((p) => having.has(p.id)), ...places.filter((p) => !having.has(p.id))].map((p) => p.id);
  }

  /** Whether the storage category of a location (Odoo stock.storage.category) lets the goods in */
  private async fits(db: Db, companyId: string, locationId: string, goods: PutawayGoods, pending: PutawayPending): Promise<boolean> {
    const location = await db.stockLocation.findFirst({ where: { id: locationId, companyId }, select: { storageCategoryId: true } });
    if (!location?.storageCategoryId) return true;
    const category = await db.storageCategory.findFirst({ where: { id: location.storageCategoryId, companyId, isActive: true } });
    if (!category) return true;
    const coming = pending.get(locationId) ?? [];
    const stock = await this.stockAt(db, companyId, locationId);
    const add = (quantities: Map<string, Prisma.Decimal>) => quantities.forEach((qty, id) => stock.set(id, (stock.get(id) ?? ZERO).add(qty)));
    for (const c of coming) add(c.contents);
    const inside = Array.from(stock).filter(([, qty]) => qty.gt(0));
    if (category.allowNewProduct === 'EMPTY' && inside.length > 0) return false;
    if (category.allowNewProduct === 'SAME' && inside.some(([id]) => !goods.contents.has(id))) return false;
    add(goods.contents);

    const capacities = await db.storageCapacity.findMany({ where: { storageCategoryId: category.id, OR: [{ productId: { in: Array.from(goods.contents.keys()) } }, { packageTypeId: goods.packageTypeId ?? '' }] } });
    const packages = capacities.find((c) => c.packageTypeId);
    // A package of a known type takes the room of a package, whatever is in it
    if (packages) {
      const there = (await this.packagesAt(db, companyId, locationId)).get(goods.packageTypeId!) ?? 0;
      if (packages.quantity.lt(there + coming.filter((c) => c.packageTypeId === goods.packageTypeId).length + 1)) return false;
    } else if (capacities.some((c) => stock.get(c.productId!)!.gt(c.quantity))) {
      return false;
    }
    if (category.maxWeight) {
      const products = await db.product.findMany({ where: { id: { in: Array.from(stock.keys()) }, companyId }, select: { id: true, weight: true } });
      const types = await db.packageType.findMany({ where: { companyId, baseWeight: { gt: 0 } }, select: { id: true, baseWeight: true } });
      const empty = await this.packagesAt(db, companyId, locationId);
      for (const c of [...coming, goods]) if (c.packageTypeId) empty.set(c.packageTypeId, (empty.get(c.packageTypeId) ?? 0) + 1);
      const load = products.reduce((kg, p) => kg.add(p.weight.mul(stock.get(p.id)!)), types.reduce((kg, t) => kg.add(t.baseWeight.mul(empty.get(t.id) ?? 0)), ZERO));
      if (load.gt(category.maxWeight)) return false;
    }
    return true;
  }

  /** The locations among `ids` that hold the product */
  private async holding(db: Db, companyId: string, productId: string, ids: string[]): Promise<string[]> {
    const [into, out] = await Promise.all([
      db.stockMovement.groupBy({ by: ['destinationLocationId'], where: { companyId, productId, destinationLocationId: { in: ids } }, _sum: { baseQuantity: true } }),
      db.stockMovement.groupBy({ by: ['sourceLocationId'], where: { companyId, productId, sourceLocationId: { in: ids } }, _sum: { baseQuantity: true } }),
    ]);
    const gone = new Map(out.map((r) => [r.sourceLocationId, r._sum.baseQuantity ?? ZERO]));
    return into.filter((r) => (r._sum.baseQuantity ?? ZERO).gt(gone.get(r.destinationLocationId) ?? ZERO)).map((r) => r.destinationLocationId);
  }

  /** The packages that stand at the locations; one that is on a pallet counts as part of the pallet */
  private async outerPackages(db: Db, companyId: string, locationIds: string[]): Promise<Array<{ id: string; locationId: string; typeId: string | null }>> {
    const inside = await this.ledger.packaged(db, companyId, { locationIds });
    const at = new Map(inside.map((p) => [p.packageId, p.locationId]));
    const outer = new Map((await this.ledger.packageTree(db, companyId, 'around', Array.from(at.keys()))).filter((p) => !p.parentId).map((p) => [p.id, at.get(p.of)!]));
    const types = await db.stockPackage.findMany({ where: { id: { in: Array.from(outer.keys()) } }, select: { id: true, packageTypeId: true } });
    return types.map((p) => ({ id: p.id, locationId: outer.get(p.id)!, typeId: p.packageTypeId }));
  }

  /** How many packages of each type stand at a location or below it */
  private async packagesAt(db: Db, companyId: string, locationId: string): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    for (const p of await this.outerPackages(db, companyId, await this.ledger.subtreeIds(db, companyId, locationId))) if (p.typeId) counts.set(p.typeId, (counts.get(p.typeId) ?? 0) + 1);
    return counts;
  }

  /** What a location holds now, with the locations below it, per product (base unit) */
  private async stockAt(db: Db, companyId: string, locationId: string): Promise<Map<string, Prisma.Decimal>> {
    const ids = await this.ledger.subtreeIds(db, companyId, locationId);
    const rows = await db.$queryRaw<Array<{ productId: string; qty: Prisma.Decimal | null }>>`
      SELECT "productId", SUM(q) AS qty FROM (
        SELECT "productId", "baseQuantity" AS q FROM mod_inventory_movements WHERE "companyId" = ${companyId} AND "destinationLocationId" IN (${Prisma.join(ids)})
        UNION ALL
        SELECT "productId", -"baseQuantity" AS q FROM mod_inventory_movements WHERE "companyId" = ${companyId} AND "sourceLocationId" IN (${Prisma.join(ids)})
      ) t GROUP BY "productId"`;
    return new Map(rows.map((r) => [r.productId, new Prisma.Decimal(r.qty ?? 0)]));
  }

  /** The location and every location above it, the location first */
  private async ancestry(db: Db, companyId: string, locationId: string): Promise<string[]> {
    const rows = await db.$queryRaw<Array<{ id: string }>>`
      WITH RECURSIVE up AS (
        SELECT id, "parentId", 0 AS depth FROM mod_inventory_locations WHERE id = ${locationId} AND "companyId" = ${companyId}
        UNION ALL
        SELECT p.id, p."parentId", u.depth + 1 FROM mod_inventory_locations p JOIN up u ON p.id = u."parentId"
        WHERE p."companyId" = ${companyId} AND u.depth < 8
      )
      SELECT id FROM up ORDER BY depth`;
    return rows.length > 0 ? rows.map((r) => r.id) : [locationId];
  }

  private async validate(actor: InventoryActor, rule: Pick<Prisma.PutawayRuleGetPayload<object>, 'locationInId' | 'locationOutId' | 'productId' | 'categoryId' | 'sublocation' | 'storageCategoryId' | 'packageTypeIds'>): Promise<void> {
    const { locationInId, locationOutId, productId, categoryId } = rule;
    const same = locationInId === locationOutId;
    if (same && rule.sublocation === 'NO') throw new BadRequestException('A putaway rule has to send the goods to another location than the one they arrive at');
    const own = { tenantId: actor.tenantId, companyId: actor.companyId };
    if (rule.sublocation === 'CLOSEST' && !(rule.storageCategoryId && (await this.prisma.storageCategory.count({ where: { id: rule.storageCategoryId, ...own, isActive: true } })))) throw new BadRequestException('Choose the storage category of the places to fill');
    if (rule.packageTypeIds.length > 0 && (await this.prisma.packageType.count({ where: { id: { in: rule.packageTypeIds }, ...own } })) !== new Set(rule.packageTypeIds).size) throw new BadRequestException('Package type not found');
    const locations = await this.prisma.stockLocation.findMany({ where: { id: { in: [locationInId, locationOutId] }, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, type: 'INTERNAL' }, select: { id: true } });
    if (locations.length !== (same ? 1 : 2)) throw new BadRequestException('Both locations must be active internal locations of this company');
    // The goods have to stay inside the location they arrive at (Odoo: the destination is a child of the location in), so a rule
    // cannot send them to somewhere that would be a way out
    const ids = await this.ledger.subtreeIds(this.prisma, actor.companyId, locationInId);
    if (!ids.includes(locationOutId)) throw new BadRequestException('The location to store at has to be inside the location the goods arrive at (a sub-location of it)');
    if (productId && !(await this.prisma.product.findFirst({ where: { id: productId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } }))) throw new BadRequestException('Product not found');
    if (categoryId && !(await this.prisma.productCategory.findFirst({ where: { id: categoryId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } }))) throw new BadRequestException('Product category not found');
  }

  private async toDtos(companyId: string, rows: Prisma.PutawayRuleGetPayload<object>[]): Promise<PutawayRuleDto[]> {
    const [types, storage, locations, products, categories] = await Promise.all([
      this.prisma.packageType.findMany({ where: { id: { in: rows.flatMap((r) => r.packageTypeIds) }, companyId }, select: { id: true, name: true } }),
      this.prisma.storageCategory.findMany({ where: { id: { in: rows.flatMap((r) => r.storageCategoryId ?? []) }, companyId }, select: { id: true, name: true } }),
      this.prisma.stockLocation.findMany({ where: { id: { in: rows.flatMap((r) => [r.locationInId, r.locationOutId]) }, companyId }, select: { id: true, code: true, name: true } }),
      this.prisma.product.findMany({ where: { id: { in: rows.map((r) => r.productId).filter((x): x is string => Boolean(x)) }, companyId }, select: { id: true, name: true, internalReference: true } }),
      this.prisma.productCategory.findMany({ where: { id: { in: rows.map((r) => r.categoryId).filter((x): x is string => Boolean(x)) }, companyId }, select: { id: true, name: true } }),
    ]);
    return rows.map((r) => ({
      id: r.id,
      locationInId: r.locationInId,
      locationInCode: locations.find((l) => l.id === r.locationInId)?.code ?? '',
      locationOutId: r.locationOutId,
      locationOutCode: locations.find((l) => l.id === r.locationOutId)?.code ?? '',
      productId: r.productId,
      productName: products.find((p) => p.id === r.productId)?.name ?? null,
      productSku: products.find((p) => p.id === r.productId)?.internalReference ?? null,
      categoryId: r.categoryId,
      categoryName: categories.find((c) => c.id === r.categoryId)?.name ?? null,
      packageTypes: types.filter((t) => r.packageTypeIds.includes(t.id)),
      sublocation: r.sublocation as PutawayRuleDto['sublocation'],
      storageCategoryId: r.storageCategoryId,
      storageCategoryName: storage.find((c) => c.id === r.storageCategoryId)?.name ?? null,
      sequence: r.sequence,
      isActive: r.isActive,
    }));
  }
}
