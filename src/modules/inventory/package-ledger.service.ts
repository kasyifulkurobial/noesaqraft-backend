import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, type StockOperationType } from '@prisma/client';
import { formatQuantity } from './inventory.constants';
import { StockLedgerRepository, packageKey } from './stock-ledger.repository';

const ZERO = new Prisma.Decimal(0);

type Movement = Prisma.StockMovementCreateManyInput;
interface SettledOperation {
  id: string;
  type: StockOperationType;
  ownerId: string | null;
  lines: Array<{ id: string; resultPackageId: string | null; product: { name: string } }>;
}

/** What a validation does to packages (Odoo stock.move.line package_id / result_package_id) */
@Injectable()
export class PackageLedgerService {
  constructor(private readonly ledger: StockLedgerRepository) {}

  /**
   * Checks what the movements take out of packages and sets the package each of them ends up in: the one chosen on the line, the
   * same package when it moves as a whole, none otherwise. Changes `movements` in place, before they are written.
   */
  async settle(tx: Prisma.TransactionClient, companyId: string, op: SettledOperation, movements: Movement[]): Promise<void> {
    const lineOf = new Map(op.lines.map((l) => [l.id, l]));
    const sources = Array.from(new Set(movements.flatMap((m) => m.packageId ?? [])));
    const used = Array.from(new Set([...sources, ...op.lines.flatMap((l) => l.resultPackageId ?? [])]));
    // Two documents can fill or empty one package (or one container) with different products, which the product locks do not see
    const touched = Array.from(new Set((await this.ledger.packageTree(tx, companyId, 'around', used)).map((p) => p.id))).sort();
    if (touched.length > 0) await tx.$queryRaw`SELECT id FROM mod_inventory_packages WHERE "companyId" = ${companyId} AND id IN (${Prisma.join(touched)}) ORDER BY id FOR UPDATE`;

    const contents = await this.ledger.packaged(tx, companyId, { packageIds: sources });
    const reserved = await this.ledger.reservedInPackages(tx, companyId, sources, op.id);
    const taken = new Map<string, Prisma.Decimal>();
    for (const m of movements) {
      if (!m.packageId) continue;
      const key = packageKey({ packageId: m.packageId, locationId: m.sourceLocationId, productId: m.productId, lotId: m.lotId ?? null, ownerId: op.ownerId });
      const total = (taken.get(key) ?? ZERO).add(m.baseQuantity as Prisma.Decimal);
      const held = contents.find((c) => packageKey(c) === key)?.quantity ?? ZERO;
      const free = Prisma.Decimal.max(ZERO, held.sub(reserved.get(key) ?? 0));
      if (total.gt(free)) {
        const pkg = await tx.stockPackage.findUniqueOrThrow({ where: { id: m.packageId }, select: { number: true } });
        throw new BadRequestException(`Package ${pkg.number} has only ${formatQuantity(free)} of "${lineOf.get(m.operationLineId)?.product.name}" left to take`);
      }
      taken.set(key, total);
    }

    for (const m of movements) {
      const chosen = lineOf.get(m.operationLineId)?.resultPackageId ?? null;
      const inside = contents.filter((c) => c.packageId === m.packageId);
      const whole =
        m.packageId &&
        inside.every((c) => (taken.get(packageKey(c)) ?? ZERO).eq(c.quantity)) &&
        new Set(movements.filter((x) => x.packageId === m.packageId).map((x) => x.destinationLocationId)).size === 1;
      m.resultPackageId = op.type === 'ADJUSTMENT' ? null : chosen ?? (whole ? m.packageId : null);
    }
    if (op.type !== 'RECEIPT' && op.type !== 'DROPSHIP' && op.type !== 'ADJUSTMENT') await this.assertLoose(tx, companyId, op, movements);
  }

  /** Stock that is packed leaves with its package named: what a line takes without one has to be there loose */
  private async assertLoose(tx: Prisma.TransactionClient, companyId: string, op: SettledOperation, movements: Movement[]): Promise<void> {
    const loose = new Map<string, { line: Movement; base: Prisma.Decimal }>();
    for (const m of movements) {
      if (m.packageId) continue;
      const key = [m.sourceLocationId, m.productId, m.lotId ?? ''].join('|');
      loose.set(key, { line: m, base: (loose.get(key)?.base ?? ZERO).add(m.baseQuantity as Prisma.Decimal) });
    }
    const packed = await this.ledger.packaged(tx, companyId, {
      locationIds: Array.from(new Set(movements.map((m) => m.sourceLocationId))),
      productIds: Array.from(new Set(movements.map((m) => m.productId))),
    });
    for (const { line: m, base } of loose.values()) {
      const inPackages = packed
        .filter((c) => c.locationId === m.sourceLocationId && c.productId === m.productId && c.lotId === (m.lotId ?? null) && c.ownerId === op.ownerId)
        .reduce((sum, c) => sum.add(c.quantity), ZERO);
      if (inPackages.isZero()) continue;
      const opts = { exact: true, ownerId: op.ownerId };
      const onHand = m.lotId
        ? (await this.ledger.onHandOfLots(tx, companyId, m.sourceLocationId, [m.lotId], opts)).get(m.lotId)
        : (await this.ledger.onHandAtLocation(tx, companyId, m.sourceLocationId, [m.productId], opts)).get(m.productId);
      const free = Prisma.Decimal.max(ZERO, (onHand ?? ZERO).sub(inPackages));
      if (base.gt(free)) {
        const name = op.lines.find((l) => l.id === m.operationLineId)?.product.name;
        throw new BadRequestException(`Only ${formatQuantity(free)} of "${name}" is outside a package. Check availability again, choose the package on the line, or unpack it first.`);
      }
    }
  }

  /** A package is one box: after the movements are written everything in it is at one location */
  async assertOnePlace(tx: Prisma.TransactionClient, companyId: string, movements: Movement[]): Promise<void> {
    const ids = Array.from(new Set(movements.flatMap((m) => [m.packageId, m.resultPackageId]).filter((v): v is string => Boolean(v))));
    const places = new Map<string, Set<string>>();
    for (const c of await this.ledger.packaged(tx, companyId, { packageIds: ids })) places.set(c.packageId, (places.get(c.packageId) ?? new Set()).add(c.locationId));
    const torn = Array.from(places).find(([, at]) => at.size > 1);
    if (!torn) return this.leaveContainers(tx, companyId, movements);
    const [pkg, locations] = await Promise.all([
      tx.stockPackage.findUniqueOrThrow({ where: { id: torn[0] }, select: { number: true } }),
      tx.stockLocation.findMany({ where: { id: { in: Array.from(torn[1]) } }, select: { code: true }, orderBy: { code: 'asc' } }),
    ]);
    throw new BadRequestException(`Package ${pkg.number} would be in ${locations.length} places at once (${locations.map((l) => l.code).join(', ')}). Move all of it, or put these goods in another package.`);
  }

  /** The outermost container of each package: a loaded pallet is stored as one thing */
  async outermost(tx: Prisma.TransactionClient, companyId: string, ids: string[]): Promise<Map<string, string>> {
    const around = await this.ledger.packageTree(tx, companyId, 'around', Array.from(new Set(ids)));
    return new Map(around.filter((p) => !p.parentId).map((p) => [p.of, p.id]));
  }

  /** A package that moved without its container, or that was emptied, is not in that container any more */
  private async leaveContainers(tx: Prisma.TransactionClient, companyId: string, movements: Movement[]): Promise<void> {
    const moved = new Set(movements.flatMap((m) => m.resultPackageId ?? []));
    const opened = new Set(movements.flatMap((m) => m.packageId ?? []));
    const tops = Array.from(new Set((await this.outermost(tx, companyId, [...moved, ...opened])).values()));
    const tree = await this.ledger.packageTree(tx, companyId, 'inside', tops);
    if (tree.length === tops.length) return;
    const places = new Map((await this.ledger.packaged(tx, companyId, { packageIds: tree.map((p) => p.id) })).map((c) => [c.packageId, c.locationId]));

    const left: string[] = [];
    // A container is where its own goods are, else where the packages are that stayed, else where all of them went
    const visit = (id: string): { at: string | null; moved: boolean } => {
      const inside = tree.filter((p) => p.parentId === id).map((p) => ({ id: p.id, ...visit(p.id) }));
      const goneTo = new Set(inside.flatMap((p) => p.at ?? []));
      const at = places.get(id) ?? inside.find((p) => p.at && !p.moved)?.at ?? (goneTo.size === 1 ? Array.from(goneTo)[0]! : null);
      left.push(...inside.filter((p) => (p.at ? p.at !== at : opened.has(p.id))).map((p) => p.id));
      const kept = inside.filter((p) => p.at && p.at === at);
      return { at, moved: places.has(id) || kept.length === 0 ? moved.has(id) : kept.every((p) => p.moved) };
    };
    for (const id of tops) visit(id);
    if (left.length > 0) await tx.stockPackage.updateMany({ where: { id: { in: left }, companyId }, data: { parentId: null } });
  }
}
