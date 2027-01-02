import { randomUUID } from 'crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma, type QualityPoint, type StockOperationType } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { nextCompanySequence } from '../../common/sql/company-sequence';
import { toBaseQuantity } from './inventory.constants';
import { drawn, periodStart, subjectsOf, type CheckLine, type CheckSubject } from './quality-rules';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;
type Scope = { tenantId: string; companyId: string };

/** The documents that can ask for a check. A count, a scrap and a document that is posted at once never wait for one. */
export const CHECKED_TYPES: StockOperationType[] = ['RECEIPT', 'DELIVERY', 'INTERNAL_TRANSFER', 'DROPSHIP'];
const OPEN: Prisma.EnumStockOperationStatusFilter = { in: ['DRAFT', 'READY'] };
/** Added by hand: kept until the document is closed, whatever the control points say */
const MANUAL = 'M:';

/** What a check copies from its control point */
export function askedBy(p: QualityPoint) {
  const { controlPer, testType, title, instructions, failureMessage, failureLocationIds, norm, toleranceMin, toleranceMax, normUnit, lotTestPercent, teamId, responsibleId } = p;
  return { controlPer, testType, title, instructions, failureMessage, failureLocationIds, norm, toleranceMin, toleranceMax, normUnit, lotTestPercent, teamId, responsibleId };
}

export async function nextQualityNumber(tx: Tx, scope: Scope, kind: 'QCP' | 'QC' | 'QA'): Promise<string> {
  // One series for good, not one per year: these numbers are written on labels and reports
  return `${kind}${String(await nextCompanySequence(tx, scope.tenantId, scope.companyId, `QUALITY_${kind}`, 0)).padStart(5, '0')}`;
}

/**
 * Keeps the quality checks of open documents in step with the control points, and holds a document back until they are done
 * (Odoo quality_control, quality_mrp). Stock documents are made in many places, so nobody has to remember to ask for checks:
 * they are made when somebody looks at them, or validates the document.
 */
@Injectable()
export class QualityGateService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Makes the checks the open transfers still miss and drops the unfinished ones nothing asks for any more.
   * shortcut: reads every open transfer of a controlled type when no ids are given; keep a "synced at" mark on the transfer once that is thousands
   */
  async sync(scope: Scope, operationIds?: string[]): Promise<void> {
    const { tenantId, companyId } = scope;
    const mine = operationIds ? { operationId: { in: operationIds } } : {};
    const [points, existing] = await Promise.all([
      this.prisma.qualityPoint.findMany({ where: { tenantId, companyId, isActive: true, frequency: { not: 'ON_DEMAND' }, operationTypeIds: { isEmpty: false } }, orderBy: [{ sequence: 'asc' }, { number: 'asc' }] }),
      this.prisma.qualityCheck.findMany({ where: { tenantId, companyId, ...mine, operation: { status: OPEN } }, select: { id: true, key: true, status: true, quantity: true } }),
      // A closed document asks for nothing; a check whose document was deleted has nothing left to check
      this.prisma.qualityCheck.deleteMany({
        where: { tenantId, companyId, status: 'TODO', OR: [{ ...mine, operation: { status: { in: ['DONE', 'CANCELLED'] } } }, { operationId: null, productionId: null, NOT: { key: { startsWith: MANUAL } } }] },
      }),
    ]);
    const wanted = points.length > 0 ? await this.wantedBy(scope, points, operationIds) : new Map<string, CheckSubject & { point: QualityPoint; operationId: string }>();
    const have = new Map(existing.map((c) => [c.key, c]));
    const todo = existing.filter((c) => c.status === 'TODO' && !c.key.startsWith(MANUAL));
    const stale = todo.filter((c) => !wanted.has(c.key)).map((c) => c.id);
    const resized = todo.filter((c) => { const now = wanted.get(c.key)?.quantity; return now && !now.equals(c.quantity ?? -1); });
    const missing = [...wanted.values()].filter((w) => !have.has(w.key) && (w.point.frequency !== 'RANDOM' || drawn(w.point.randomPercent.toNumber(), w.key)));
    const due = missing.length > 0 ? await this.duePeriods(this.prisma, missing.map((w) => w.point)) : new Set<string>();
    if (stale.length === 0 && resized.length === 0 && !missing.some((w) => w.point.frequency !== 'PERIODICAL' || due.has(w.point.id))) return;

    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, companyId);
      if (stale.length > 0) await tx.qualityCheck.deleteMany({ where: { id: { in: stale }, status: 'TODO' } });
      for (const c of resized) await tx.qualityCheck.updateMany({ where: { id: c.id, status: 'TODO' }, data: { quantity: wanted.get(c.key)!.quantity } });
      await this.make(tx, scope, missing.map(({ point, ...subject }) => ({ point, subject })));
    }, { timeout: 20000, maxWait: 10000 });
  }

  /** Refuses to go on while a check of what is processed is not done. Checks of goods that stay behind move to the backorder. */
  async assertChecked(tx: Tx, operationId: string, done: { lineIds: Set<string>; productIds: Set<string> }): Promise<void> {
    const todo = await tx.qualityCheck.findMany({ where: { operationId, status: 'TODO' }, orderBy: { number: 'asc' }, select: { title: true, productId: true, operationLineId: true, product: { select: { name: true } } } });
    this.refuse(todo.filter((c) => (c.operationLineId ? done.lineIds.has(c.operationLineId) : !c.productId || done.productIds.has(c.productId))));
  }

  /** The goods were processed: a finished check counts those, not what was planned. The rest is checked again on the backorder. */
  async settle(tx: Tx, operationId: string, moved: Array<Pick<Prisma.StockMovementCreateManyInput, 'operationLineId' | 'productId' | 'quantity' | 'baseQuantity'>>): Promise<void> {
    const sum = (of: typeof moved, unit: 'quantity' | 'baseQuantity') => of.reduce((a, m) => a.add(m[unit] as Prisma.Decimal), new Prisma.Decimal(0));
    const checks = await tx.qualityCheck.findMany({ where: { operationId, status: { not: 'TODO' }, quantity: { not: null } }, select: { id: true, productId: true, operationLineId: true, quantity: true, quantityTested: true, quantityFailed: true } });
    for (const c of checks) {
      const now = c.operationLineId ? sum(moved.filter((m) => m.operationLineId === c.operationLineId), 'quantity') : sum(moved.filter((m) => m.productId === c.productId), 'baseQuantity');
      if (now.isZero() || now.gte(c.quantity!)) continue;
      const atMost = (q: Prisma.Decimal | null) => q && Prisma.Decimal.min(q, now);
      await tx.qualityCheck.update({ where: { id: c.id }, data: { quantity: now, quantityTested: atMost(c.quantityTested), quantityFailed: atMost(c.quantityFailed) } });
    }
  }

  // ------------------------------------------------------------ Manufacturing orders (called by Manufacturing, which owns them)

  /** A manufacturing order was confirmed: the control points for production ask for their checks */
  async openProduction(tx: Tx, scope: Scope, production: { id: string; number: string; productId: string; uomId: string; quantity: Prisma.Decimal }): Promise<void> {
    const points = await tx.qualityPoint.findMany({ where: { tenantId: scope.tenantId, companyId: scope.companyId, isActive: true, forProduction: true, frequency: { not: 'ON_DEMAND' } }, orderBy: [{ sequence: 'asc' }, { number: 'asc' }] });
    if (points.length === 0) return;
    await this.lock(tx, scope.companyId);
    const made = await this.productionSubjects(tx, scope, points, production);
    await this.make(tx, scope, made.filter(({ point, subject }) => point.frequency !== 'RANDOM' || drawn(point.randomPercent.toNumber(), subject.key)));
  }

  async productionSubjects(tx: Db, scope: Scope, points: QualityPoint[], production: { id: string; number: string; productId: string; uomId: string; quantity: Prisma.Decimal }) {
    const [product, uom, categories] = await Promise.all([
      tx.product.findUniqueOrThrow({ where: { id: production.productId }, select: { categoryId: true, baseUom: { select: { symbol: true, conversionFactor: true } } } }),
      tx.uom.findUniqueOrThrow({ where: { id: production.uomId }, select: { symbol: true, conversionFactor: true } }),
      this.categoriesBelow(tx, scope, points),
    ]);
    const line: CheckLine = {
      id: production.id, productId: production.productId, categoryId: product.categoryId, quantity: production.quantity, uomSymbol: uom.symbol,
      baseQuantity: toBaseQuantity(production.quantity, uom.conversionFactor, product.baseUom.conversionFactor), baseSymbol: product.baseUom.symbol,
    };
    return points.flatMap((point) =>
      // The line of a manufacturing order is the order itself, so "per quantity" is the same as "per product" here
      subjectsOf({ ...point, controlPer: point.controlPer === 'QUANTITY' ? 'PRODUCT' : point.controlPer, categoryIds: point.categoryIds.flatMap((c) => categories.get(c) ?? [c]) }, production.id, [line])
        .map((subject) => ({ point, subject: { ...subject, operationId: null, productionId: production.id, productionNumber: production.number } })),
    );
  }

  /** Before an order is finished. Returns where the goods go instead of the shelf when a check failed. */
  async assertProductionChecked(tx: Tx, productionId: string): Promise<string | null> {
    const checks = await tx.qualityCheck.findMany({ where: { productionId }, orderBy: { checkedAt: 'desc' }, select: { status: true, title: true, failureLocationId: true, product: { select: { name: true } } } });
    this.refuse(checks.filter((c) => c.status === 'TODO'));
    return checks.find((c) => c.status === 'FAILED' && c.failureLocationId)?.failureLocationId ?? null;
  }

  async cancelProduction(tx: Tx, productionId: string): Promise<void> {
    await tx.qualityCheck.deleteMany({ where: { productionId, status: 'TODO' } });
  }

  // ------------------------------------------------------------ Making checks

  /** Skips what is there already, and a periodical control that was done recently. Call with the lock. */
  async make(tx: Tx, scope: Scope, asked: Array<{ point: QualityPoint; subject: CheckSubject & { operationId: string | null; productionId?: string; productionNumber?: string } }>, manual = false): Promise<string[]> {
    const there = new Set((await tx.qualityCheck.findMany({ where: { key: { in: asked.map((a) => a.subject.key) } }, select: { key: true } })).map((c) => c.key));
    const due = manual ? new Set<string>() : await this.duePeriods(tx, asked.map((a) => a.point));
    const ids: string[] = [];
    for (const { point, subject } of asked) {
      if (!manual && (there.has(subject.key) || (point.frequency === 'PERIODICAL' && !due.delete(point.id)))) continue;
      const row = await tx.qualityCheck.create({
        data: { tenantId: scope.tenantId, companyId: scope.companyId, number: await nextQualityNumber(tx, scope, 'QC'), pointId: point.id, ...askedBy(point), ...subject, ...(manual ? { key: this.manualKey() } : {}) },
        select: { id: true },
      });
      ids.push(row.id);
    }
    return ids;
  }

  manualKey(): string {
    return `${MANUAL}${randomUUID()}`;
  }

  /** One at a time per company, or two people opening the same transfer would both make its checks */
  async lock(tx: Tx, companyId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`quality:${companyId}`}))`;
  }

  /** What the points ask for on the open transfers, by key */
  async wantedBy(scope: Scope, points: QualityPoint[], operationIds?: string[]) {
    const { tenantId, companyId } = scope;
    const [types, categories] = await Promise.all([
      this.prisma.operationTypeConfig.findMany({ where: { tenantId, companyId, type: { in: CHECKED_TYPES } }, orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], select: { id: true, type: true, warehouseId: true, isActive: true } }),
      this.categoriesBelow(this.prisma, scope, points),
    ]);
    const controlled = types.filter((t) => points.some((p) => p.operationTypeIds.includes(t.id)));
    const operations = await this.prisma.stockOperation.findMany({
      where: { tenantId, companyId, status: OPEN, type: { in: Array.from(new Set(controlled.map((t) => t.type))) }, ...(operationIds ? { id: { in: operationIds } } : {}) },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true, type: true, warehouseId: true, operationTypeId: true,
        lines: { orderBy: { sequence: 'asc' }, select: { id: true, productId: true, plannedQuantity: true, uom: { select: { symbol: true, conversionFactor: true } }, product: { select: { categoryId: true, baseUom: { select: { symbol: true, conversionFactor: true } } } } } },
      },
    });
    const wanted = new Map<string, CheckSubject & { point: QualityPoint; operationId: string }>();
    const scoped = points.map((p) => ({ ...p, categoryIds: p.categoryIds.flatMap((c) => categories.get(c) ?? [c]) }));
    for (const op of operations) {
      // A transfer without a type of its own follows the first one of its kind and warehouse
      const typeId = op.operationTypeId ?? types.find((t) => t.isActive && t.type === op.type && (!op.warehouseId || t.warehouseId === op.warehouseId))?.id;
      if (!typeId) continue;
      const lines: CheckLine[] = op.lines.map((l) => ({
        id: l.id, productId: l.productId, categoryId: l.product.categoryId, quantity: l.plannedQuantity, uomSymbol: l.uom.symbol,
        baseQuantity: toBaseQuantity(l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor), baseSymbol: l.product.baseUom.symbol,
      }));
      scoped.forEach((rule, i) => {
        if (!rule.operationTypeIds.includes(typeId)) return;
        for (const subject of subjectsOf(rule, op.id, lines)) wanted.set(subject.key, { ...subject, operationId: op.id, point: points[i]! });
      });
    }
    return wanted;
  }

  /** The periodical points whose last check is too long ago (or was never made) */
  private async duePeriods(db: Db, points: QualityPoint[]): Promise<Set<string>> {
    const periodical = new Map(points.filter((p) => p.frequency === 'PERIODICAL').map((p) => [p.id, p]));
    if (periodical.size === 0) return new Set();
    const last = new Map((await db.qualityCheck.groupBy({ by: ['pointId'], where: { pointId: { in: [...periodical.keys()] } }, _max: { createdAt: true } })).map((r) => [r.pointId, r._max.createdAt]));
    const now = new Date();
    return new Set([...periodical.values()].filter((p) => { const at = last.get(p.id); return !at || at < periodStart(p.everyValue, p.everyUnit, now); }).map((p) => p.id));
  }

  /** Each category the points name, with the categories below it */
  private async categoriesBelow(db: Db, scope: Scope, points: QualityPoint[]): Promise<Map<string, string[]>> {
    const named = new Set(points.flatMap((p) => p.categoryIds));
    if (named.size === 0) return new Map();
    const all = await db.productCategory.findMany({ where: { tenantId: scope.tenantId, companyId: scope.companyId }, select: { id: true, parentId: true } });
    const parentOf = new Map(all.map((c) => [c.id, c.parentId]));
    const below = new Map<string, string[]>([...named].map((id) => [id, []]));
    for (const { id } of all) {
      const seen = new Set<string>();
      for (let at: string | null | undefined = id; at && !seen.has(at); at = parentOf.get(at)) {
        seen.add(at);
        below.get(at)?.push(id);
      }
    }
    return below;
  }

  private refuse(todo: Array<{ title: string; product: { name: string } | null }>): void {
    if (todo.length === 0) return;
    const names = Array.from(new Set(todo.map((c) => (c.product ? `${c.title} (${c.product.name})` : c.title))));
    throw new ConflictException({
      error: 'QUALITY_CHECKS',
      message: `You still need to do ${todo.length === 1 ? 'a quality check' : `${todo.length} quality checks`}: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}`,
    });
  }
}
