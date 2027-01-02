import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PackageTypeDto, PaginatedResult, StockOperationDetailDto, StockPackageDetailDto, StockPackageListItemDto, UnpackResultDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { addressLine, pickAddress } from '../../common/contact-address';
import { nextCompanySequence } from '../../common/sql/company-sequence';
import { formatQuantity, toBaseQuantity } from './inventory.constants';
import { splitLine } from './line-split';
import type { AddPackageDto, ContainPackagesDto, PackOperationDto, PackageLabelsDto, QueryPackagesDto, SavePackageTypeDto, UnpackOperationLinesDto, UpdateStockPackageDto } from './dto/inventory.dto';
import { StockLedgerRepository, type PackagedRow } from './stock-ledger.repository';
import { StockOperationsRepository } from './stock-operations.repository';
import { CONCURRENCY_MESSAGE, OUTGOING_TYPES, StockOperationsService, type InventoryActor } from './stock-operations.service';

const ZERO = new Prisma.Decimal(0);
const OPEN = ['DRAFT', 'READY'] as const;
const packageInclude = { packageType: { select: { name: true, baseWeight: true, maxWeight: true, length: true, width: true, height: true } }, parent: { select: { number: true } } } satisfies Prisma.StockPackageInclude;
type PackageRow = Prisma.StockPackageGetPayload<{ include: typeof packageInclude }>;

/** What is printed on the sticker of a package */
export interface PackageLabel {
  number: string;
  typeName: string | null;
  containerNumber: string | null;
  packageCount: number;
  packDate: Date;
  weight: Prisma.Decimal;
  /** Centimetres, when the package type has them */
  size: { length: number; width: number; height: number } | null;
  documentNumber: string | null;
  recipient: { name: string; address: string | null; phone: string | null } | null;
  contents: Array<{ name: string; lotNumber: string | null; quantity: Prisma.Decimal; uom: string }>;
}

function sizeOf(type: PackageRow['packageType']): PackageLabel['size'] {
  const cm = (mm: Prisma.Decimal) => mm.div(10).ceil().toNumber();
  return type && type.length.gt(0) && type.width.gt(0) && type.height.gt(0) ? { length: cm(type.length), width: cm(type.width), height: cm(type.height) } : null;
}

/** Packages and package types (Odoo stock.package, stock.package.type) */
@Injectable()
export class PackagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: StockLedgerRepository,
    private readonly repo: StockOperationsRepository,
    private readonly operations: StockOperationsService,
  ) {}

  // ------------------------------------------------------------ Package types

  async listTypes(actor: InventoryActor, includeInactive = false): Promise<PackageTypeDto[]> {
    const rows = await this.prisma.packageType.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, ...(includeInactive ? {} : { isActive: true }) },
      include: { _count: { select: { packages: true } } },
      orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      sequence: r.sequence,
      barcode: r.barcode,
      length: r.length.toString(),
      width: r.width.toString(),
      height: r.height.toString(),
      baseWeight: r.baseWeight.toString(),
      maxWeight: r.maxWeight.toString(),
      isActive: r.isActive,
      packageCount: r._count.packages,
      version: r.version,
    }));
  }

  async createType(actor: InventoryActor, dto: SavePackageTypeDto): Promise<PackageTypeDto[]> {
    const { version: _version, name, ...data } = dto;
    if (!name) throw new BadRequestException('Enter a name');
    const row = await this.namedOnce(name, () => this.prisma.packageType.create({ data: { ...data, name, tenantId: actor.tenantId, companyId: actor.companyId } }));
    await this.log(actor, 'inventory.package_type.created', 'PackageType', row.id, { name });
    return this.listTypes(actor, true);
  }

  async updateType(actor: InventoryActor, id: string, dto: SavePackageTypeDto): Promise<PackageTypeDto[]> {
    const { version, ...data } = dto;
    const done = await this.namedOnce(data.name ?? '', () =>
      this.prisma.packageType.updateMany({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId, version: version ?? -1 }, data: { ...data, version: { increment: 1 } } }),
    );
    if (done.count === 0) throw new ConflictException(CONCURRENCY_MESSAGE);
    await this.log(actor, 'inventory.package_type.updated', 'PackageType', id, { ...data });
    return this.listTypes(actor, true);
  }

  async removeType(actor: InventoryActor, id: string): Promise<{ deleted: true }> {
    const type = await this.prisma.packageType.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: { _count: { select: { packages: true } } } });
    if (!type) throw new NotFoundException('Package type not found');
    if (type._count.packages > 0) throw new BadRequestException(`${type._count.packages} package(s) use "${type.name}": archive it instead`);
    const [rules, capacities] = await Promise.all([this.prisma.putawayRule.count({ where: { companyId: actor.companyId, packageTypeIds: { has: id } } }), this.prisma.storageCapacity.count({ where: { companyId: actor.companyId, packageTypeId: id } })]);
    if (rules + capacities > 0) throw new BadRequestException(`Putaway rules or storage categories use "${type.name}": archive it instead`);
    await this.prisma.packageType.delete({ where: { id } });
    await this.log(actor, 'inventory.package_type.deleted', 'PackageType', id, { name: type.name });
    return { deleted: true };
  }

  private async namedOnce<T>(name: string, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(`A package type named "${name}" already exists`);
      throw err;
    }
  }

  // ------------------------------------------------------------ Packages

  async list(actor: InventoryActor, q: QueryPackagesDto): Promise<PaginatedResult<StockPackageListItemDto>> {
    const { companyId } = actor;
    const limit = q.limit ?? 20;
    const page = q.page ?? 1;
    const at = q.locationId ? await this.ledger.subtreeIds(this.prisma, companyId, q.locationId) : null;
    const like = `%${(q.search ?? '').trim().replace(/[\\%_]/g, '\\$&')}%`;
    const where = Prisma.sql`p."companyId" = ${companyId}
      ${q.packageTypeId ? Prisma.sql`AND p."packageTypeId" = ${q.packageTypeId}` : Prisma.empty}
      ${at ? Prisma.sql`AND i.loc IN (${Prisma.join(at)})` : Prisma.empty}
      ${q.operationId ? Prisma.sql`AND EXISTS (SELECT 1 FROM mod_inventory_operation_lines x JOIN around a ON a.id = x."packageId" OR a.id = x."resultPackageId" WHERE x."companyId" = ${companyId} AND x."operationId" = ${q.operationId} AND a.container = p.id)` : Prisma.empty}
      ${q.productId ? Prisma.sql`AND ${q.productId} = ANY(i.products)` : Prisma.empty}
      ${q.state === 'in-stock' ? Prisma.sql`AND l.type IN ('INTERNAL', 'TRANSIT')` : q.state === 'shipped' ? Prisma.sql`AND l.type IN ('CUSTOMER', 'SUPPLIER')` : q.state === 'empty' ? Prisma.sql`AND i.pkg IS NULL` : Prisma.empty}
      ${q.search?.trim() ? Prisma.sql`AND (p.number ILIKE ${like} OR p.notes ILIKE ${like} OR EXISTS (SELECT 1 FROM mod_products x WHERE x.id = ANY(i.products) AND x.name ILIKE ${like}))` : Prisma.empty}`;
    const rows = await this.prisma.$queryRaw<Array<{ id: string; total: bigint }>>`
      WITH RECURSIVE around AS (
        SELECT id, id AS container FROM mod_inventory_packages WHERE "companyId" = ${companyId}
        UNION
        SELECT a.id, c."parentId" FROM around a JOIN mod_inventory_packages c ON c.id = a.container WHERE c."parentId" IS NOT NULL
      ), inside AS (
        SELECT a.container AS pkg, MIN(loc) AS loc, ARRAY_AGG(DISTINCT "productId") AS products FROM (
          SELECT t.pkg, t.loc, t."productId" FROM (
            SELECT "resultPackageId" AS pkg, "destinationLocationId" AS loc, "productId", "lotId", "baseQuantity" AS q FROM mod_inventory_movements WHERE "companyId" = ${companyId} AND "resultPackageId" IS NOT NULL
            UNION ALL
            SELECT "packageId", "sourceLocationId", "productId", "lotId", -"baseQuantity" FROM mod_inventory_movements WHERE "companyId" = ${companyId} AND "packageId" IS NOT NULL
          ) t GROUP BY t.pkg, t.loc, t."productId", t."lotId" HAVING SUM(t.q) > 0
        ) x JOIN around a ON a.id = x.pkg GROUP BY a.container
      )
      SELECT p.id, COUNT(*) OVER () AS total
      FROM mod_inventory_packages p
      LEFT JOIN inside i ON i.pkg = p.id
      LEFT JOIN mod_inventory_locations l ON l.id = i.loc
      WHERE ${where}
      ORDER BY p."createdAt" DESC, p.id
      LIMIT ${limit} OFFSET ${(page - 1) * limit}`;
    const ids = rows.map((r) => r.id);
    const packages = await this.prisma.stockPackage.findMany({ where: { id: { in: ids } }, include: packageInclude });
    const details = await this.describe(actor, packages);
    const total = Number(rows[0]?.total ?? 0);
    return { items: ids.map((id) => details.get(id)!.item), total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async get(actor: InventoryActor, id: string): Promise<StockPackageDetailDto> {
    const pkg = await this.find(actor, id);
    const { item, rows, products, lots, tree, nodes, weightOf } = (await this.describe(actor, [pkg])).get(id)!;
    const children = nodes.filter((n) => n.parentId === id).sort((a, b) => a.number.localeCompare(b.number));
    const inside = await this.describe(actor, children);
    const [reserved, moves] = await Promise.all([
      this.ledger.reservedInPackages(this.prisma, actor.companyId, [id]),
      this.prisma.stockMovement.findMany({
        where: { companyId: actor.companyId, OR: [{ packageId: id }, { resultPackageId: id }] },
        distinct: ['operationId'],
        orderBy: { effectiveAt: 'desc' },
        take: 50,
        select: { effectiveAt: true, operation: { select: { id: true, documentNumber: true, status: true, type: true } }, sourceLocation: { select: { code: true } }, destinationLocation: { select: { code: true } } },
      }),
    ]);
    return {
      ...item,
      notes: pkg.notes,
      shippingWeight: pkg.shippingWeight?.toString() ?? null,
      computedWeight: weightOf(pkg, tree).toDecimalPlaces(4).toString(),
      maxWeight: (pkg.packageType?.maxWeight ?? ZERO).toString(),
      version: pkg.version,
      contents: rows.map((r) => {
        const p = products.get(r.productId)!;
        return {
          productId: r.productId,
          productName: p.name,
          productSku: p.internalReference,
          lotId: r.lotId,
          lotNumber: r.lotId ? (lots.get(r.lotId) ?? null) : null,
          ownerId: r.ownerId,
          quantity: r.quantity.toString(),
          reserved: (reserved.get([r.packageId, r.locationId, r.productId, r.lotId ?? '', r.ownerId ?? ''].join('|')) ?? ZERO).toString(),
          baseUomId: p.baseUom.id,
          baseUomSymbol: p.baseUom.symbol,
        };
      }),
      packages: children.map((c) => inside.get(c.id)!.item),
      transfers: moves.map((m) => ({ ...m.operation, date: m.effectiveAt.toISOString(), sourceLocationCode: m.sourceLocation.code, destinationLocationCode: m.destinationLocation.code })),
    };
  }

  async update(actor: InventoryActor, id: string, dto: UpdateStockPackageDto): Promise<StockPackageDetailDto> {
    const { version, packDate, ...data } = dto;
    if (data.packageTypeId) await this.assertType(this.prisma, actor, data.packageTypeId);
    const done = await this.prisma.stockPackage.updateMany({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId, version },
      data: { ...data, ...(packDate ? { packDate: new Date(packDate) } : {}), version: { increment: 1 } },
    });
    if (done.count === 0) {
      await this.find(actor, id);
      throw new ConflictException(CONCURRENCY_MESSAGE);
    }
    await this.log(actor, 'inventory.package.updated', 'StockPackage', id, { ...data });
    return this.get(actor, id);
  }

  /** Odoo "Unpack": the goods stay where they are and are no longer in the package. Written as a done transfer on the spot. */
  async unpack(actor: InventoryActor, id: string): Promise<UnpackResultDto> {
    const { tenantId, companyId } = actor;
    const pkg = await this.find(actor, id);
    const op = await this.prisma.$transaction(async (tx) => {
      const before = await this.ledger.packaged(tx, companyId, { packageIds: [id] });
      await this.ledger.lockProducts(tx, companyId, before.map((r) => r.productId));
      const tree = await this.lockTree(tx, companyId, [id]);
      // The packages in it come out as they are: they move nothing, so they need no document
      const children = tree.filter((p) => p.parentId === id).map((p) => p.id);
      await this.placeOf(tx, companyId, tree.map((p) => p.id));
      await tx.stockPackage.updateMany({ where: { companyId, parentId: id }, data: { parentId: null } });
      const rows = await this.ledger.packaged(tx, companyId, { packageIds: [id] });
      if (rows.length === 0 && children.length > 0) return null;
      if (rows.length === 0) throw new BadRequestException(`Package ${pkg.number} is empty`);
      const location = await tx.stockLocation.findUniqueOrThrow({ where: { id: rows[0]!.locationId }, select: { id: true, warehouseId: true } });
      if ((await this.ledger.reservedInPackages(tx, companyId, [id])).size > 0) throw new BadRequestException(`A transfer has reserved goods in package ${pkg.number}. Unreserve it first.`);

      const now = new Date();
      const config = await this.repo.typeConfigOf(tx, { companyId, type: 'INTERNAL_TRANSFER', warehouseId: location.warehouseId, operationTypeId: null });
      const products = new Map((await tx.product.findMany({ where: { id: { in: rows.map((r) => r.productId) } }, select: { id: true, baseUomId: true } })).map((p) => [p.id, p.baseUomId]));
      const lots = await this.lotNumbers(tx, rows);
      // One document has one owner
      let first: UnpackResultDto['operation'] = null;
      for (const ownerId of new Set(rows.map((r) => r.ownerId))) {
        const mine = rows.filter((r) => r.ownerId === ownerId);
        const created = await tx.stockOperation.create({
          data: {
            tenantId,
            companyId,
            documentNumber: await this.repo.generateDocumentNumber(tx, tenantId, companyId, 'INTERNAL_TRANSFER', config?.sequencePrefix),
            type: 'INTERNAL_TRANSFER',
            operationTypeId: config?.id ?? null,
            status: 'DONE',
            warehouseId: location.warehouseId,
            sourceLocationId: location.id,
            destinationLocationId: location.id,
            ownerId,
            origin: `Unpack ${pkg.number}`,
            validatedAt: now,
            createdById: actor.userId,
            validatedById: actor.userId,
            lines: {
              create: mine.map((r, i) => ({
                tenantId, companyId, sequence: i + 1, productId: r.productId, uomId: products.get(r.productId)!, plannedQuantity: r.quantity, doneQuantity: r.quantity,
                lotId: r.lotId, lotNumberSnapshot: r.lotId ? lots.get(r.lotId) : null, packageId: id,
              })),
            },
          },
          include: { lines: { orderBy: { sequence: 'asc' } } },
        });
        await tx.stockMovement.createMany({
          data: created.lines.map((l) => ({
            tenantId, companyId, operationId: created.id, operationLineId: l.id, productId: l.productId, sourceLocationId: location.id, destinationLocationId: location.id,
            quantity: l.doneQuantity, uomId: l.uomId, baseQuantity: l.doneQuantity, lotId: l.lotId, lotNumberSnapshot: l.lotNumberSnapshot, ownerId, packageId: id, effectiveAt: now, createdById: actor.userId,
          })),
        });
        first ??= { id: created.id, documentNumber: created.documentNumber, status: created.status, type: created.type };
      }
      // Drafts that were going to take goods out of this package take them loose now
      await tx.stockOperationLine.updateMany({ where: { companyId, packageId: id, operation: { status: { in: [...OPEN] } } }, data: { packageId: null } });
      await tx.stockPackage.update({ where: { id }, data: { parentId: null } });
      return first;
    });
    await this.log(actor, 'inventory.package.unpacked', 'StockPackage', id, { number: pkg.number, documentNumber: op?.documentNumber ?? null });
    return { operation: op };
  }

  /** Odoo "Put in Pack" on packages: they go into a container (pallet, crate), or out of the one they are in */
  async contain(actor: InventoryActor, dto: ContainPackagesDto): Promise<{ container: { id: string; number: string } | null }> {
    const { tenantId, companyId } = actor;
    const ids = Array.from(new Set(dto.packageIds));
    const container = await this.prisma.$transaction(async (tx) => {
      const wanted = dto.to === 'existing' ? [...ids, dto.containerId!] : ids;
      if ((await tx.stockPackage.count({ where: { id: { in: wanted }, tenantId, companyId } })) !== new Set(wanted).size) throw new NotFoundException('Package not found');
      const tree = await this.lockTree(tx, companyId, wanted);
      if (dto.to === 'existing' && tree.some((p) => p.id === dto.containerId && ids.includes(p.of))) {
        throw new BadRequestException('A package cannot go into itself or into a package that is inside it');
      }
      await this.placeOf(tx, companyId, tree.map((p) => p.id));
      const target =
        dto.to === 'none' ? null
        : dto.to === 'existing' ? await tx.stockPackage.findUniqueOrThrow({ where: { id: dto.containerId! }, select: { id: true, number: true } })
        : await this.createPackage(tx, actor, dto);
      await tx.stockPackage.updateMany({ where: { id: { in: ids }, companyId }, data: { parentId: target?.id ?? null } });
      return target;
    });
    await this.log(actor, container ? 'inventory.package.contained' : 'inventory.package.taken_out', 'StockPackage', container?.id ?? ids[0]!, { container: container?.number ?? null, packages: ids.length });
    return { container };
  }

  /** What to print on the labels: of these packages, or of everything packed on a transfer with the containers around it */
  async labels(actor: InventoryActor, dto: PackageLabelsDto): Promise<PackageLabel[]> {
    const { tenantId, companyId } = actor;
    let ids = dto.ids ?? [];
    if (dto.operationId) {
      const packed = await this.prisma.stockOperationLine.findMany({ where: { operationId: dto.operationId, tenantId, companyId }, select: { packageId: true, resultPackageId: true } });
      ids = (await this.ledger.packageTree(this.prisma, companyId, 'around', packed.flatMap((l) => l.resultPackageId ?? l.packageId ?? []))).map((p) => p.id);
      if (ids.length === 0) throw new BadRequestException('Nothing on this transfer is in a package yet');
    }
    const packages = await this.prisma.stockPackage.findMany({ where: { id: { in: ids }, tenantId, companyId }, include: packageInclude, orderBy: { number: 'asc' } });
    if (packages.length === 0) throw new NotFoundException('Package not found');
    const details = await this.describe(actor, packages);

    // The label is stuck on before the transfer is validated: what is planned to go in counts as inside
    const all = Array.from(new Set(Array.from(details.values()).flatMap((d) => d.nodes.map((n) => n.id))));
    const lines = await this.prisma.stockOperationLine.findMany({
      where: { companyId, OR: [{ resultPackageId: { in: all } }, { packageId: { in: all } }], operation: { status: { not: 'CANCELLED' }, ...(dto.operationId ? { id: dto.operationId } : {}) } },
      orderBy: { operation: { createdAt: 'desc' } },
      select: {
        packageId: true,
        resultPackageId: true,
        plannedQuantity: true,
        lotNumberSnapshot: true,
        uom: { select: { conversionFactor: true } },
        product: { select: { name: true, weight: true, baseUom: { select: { symbol: true, conversionFactor: true } } } },
        operation: { select: { status: true, type: true, documentNumber: true, partnerId: true, purchaseOrder: { select: { dropshipContactId: true } } } },
      },
    });
    const sentTo = (o: (typeof lines)[number]['operation']) => (o.type === 'DELIVERY' ? o.partnerId : o.type === 'DROPSHIP' ? (o.purchaseOrder?.dropshipContactId ?? null) : null);
    const contacts = new Map(
      (await this.prisma.contact.findMany({ where: { tenantId, companyId, id: { in: lines.flatMap((l) => sentTo(l.operation) ?? []) } }, select: { id: true, name: true, phone: true, mobile: true, addresses: true } })).map((c) => [c.id, c]),
    );

    return packages.map((p) => {
      const { item, tree, nodes, weightOf, products, lots } = details.get(p.id)!;
      const inside = new Set(nodes.map((n) => n.id));
      const planned = lines.filter((l) => l.resultPackageId && inside.has(l.resultPackageId) && l.resultPackageId !== l.packageId && (l.operation.status === 'DRAFT' || l.operation.status === 'READY'));
      const contents = [
        ...tree.map((r) => ({ name: products.get(r.productId)!.name, lotNumber: r.lotId ? (lots.get(r.lotId) ?? null) : null, quantity: r.quantity, uom: products.get(r.productId)!.baseUom.symbol })),
        ...planned.map((l) => ({ name: l.product.name, lotNumber: l.lotNumberSnapshot, quantity: toBaseQuantity(l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor), uom: l.product.baseUom.symbol })),
      ];
      const merged = new Map<string, PackageLabel['contents'][number]>();
      for (const c of contents) {
        const key = `${c.name}|${c.lotNumber ?? ''}|${c.uom}`;
        merged.set(key, { ...c, quantity: c.quantity.add(merged.get(key)?.quantity ?? 0) });
      }
      const last = lines.find((l) => inside.has(l.resultPackageId ?? l.packageId!))?.operation;
      const contact = last ? contacts.get(sentTo(last) ?? '') : undefined;
      const weighed = new Set(nodes.filter((n) => n.shippingWeight !== null).map((n) => n.id));
      const plannedWeight = planned.filter((l) => !weighed.has(l.resultPackageId!)).reduce((sum, l) => sum.add(toBaseQuantity(l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor).mul(l.product.weight)), ZERO);
      return {
        number: p.number,
        typeName: item.packageTypeName,
        containerNumber: item.containerNumber,
        packageCount: item.packageCount,
        packDate: p.packDate,
        weight: p.shippingWeight ?? weightOf(p, tree).add(plannedWeight),
        size: sizeOf(p.packageType),
        documentNumber: last?.documentNumber ?? null,
        recipient: contact ? { name: contact.name, address: addressLine(pickAddress(contact.addresses, 'DELIVERY')), phone: contact.phone ?? contact.mobile } : null,
        contents: Array.from(merged.values()),
      };
    });
  }

  // ------------------------------------------------------------ Packages on a transfer

  /** Odoo "Put in Pack": the chosen quantities go into one package. A line packed in part is split; its reservation splits with it. */
  async pack(actor: InventoryActor, operationId: string, dto: PackOperationDto): Promise<StockOperationDetailDto> {
    const { tenantId, companyId } = actor;
    if (new Set(dto.lines.map((l) => l.lineId)).size !== dto.lines.length) throw new BadRequestException('A line is listed twice');
    const number = await this.prisma.$transaction(async (tx) => {
      const op = await this.lockOpen(tx, actor, operationId, dto.version);
      let pkg: { id: string; number: string };
      if (dto.packageId) {
        const found = await tx.stockPackage.findFirst({ where: { id: dto.packageId, tenantId, companyId }, select: { id: true, number: true } });
        if (!found) throw new NotFoundException('Package not found');
        pkg = found;
      } else {
        pkg = await this.createPackage(tx, actor, dto);
      }
      let sequence = Math.max(0, ...op.lines.map((l) => l.sequence));
      for (const want of dto.lines) {
        const line = op.lines.find((l) => l.id === want.lineId);
        if (!line) throw new BadRequestException('Operation line not found on this document');
        const quantity = new Prisma.Decimal(want.quantity);
        if (quantity.gt(line.plannedQuantity)) throw new BadRequestException(`Only ${formatQuantity(line.plannedQuantity)} ${line.uom.symbol} of "${line.product.name}" is on this line`);
        await splitLine(tx, line, quantity, { resultPackageId: pkg.id }, ++sequence);
      }
      await tx.stockOperation.update({ where: { id: operationId }, data: { version: { increment: 1 } } });
      return pkg.number;
    });
    await this.log(actor, 'inventory.operation.packed', 'StockOperation', operationId, { package: number, lines: dto.lines.length });
    return this.operations.getOperation(actor, operationId);
  }

  async takeOut(actor: InventoryActor, operationId: string, dto: UnpackOperationLinesDto): Promise<StockOperationDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      const op = await this.lockOpen(tx, actor, operationId, dto.version);
      const lines = op.lines.filter((l) => dto.lineIds.includes(l.id) && l.resultPackageId);
      if (lines.length === 0) throw new BadRequestException('These lines are not in a package');
      await tx.stockOperationLine.updateMany({ where: { id: { in: lines.map((l) => l.id) } }, data: { resultPackageId: null } });
      // A package made on this document that nothing uses any more would only be an empty row in the list
      await tx.stockPackage.deleteMany({
        where: { id: { in: lines.map((l) => l.resultPackageId!) }, companyId: actor.companyId, movementsIn: { none: {} }, resultLines: { none: {} }, sourceLines: { none: {} }, children: { none: {} } },
      });
      await tx.stockOperation.update({ where: { id: operationId }, data: { version: { increment: 1 } } });
    });
    await this.log(actor, 'inventory.operation.taken_out_of_pack', 'StockOperation', operationId, { lines: dto.lineIds.length });
    return this.operations.getOperation(actor, operationId);
  }

  /** Odoo "Add entire packs": everything that is in the package becomes lines of the transfer */
  async addToOperation(actor: InventoryActor, operationId: string, dto: AddPackageDto): Promise<StockOperationDetailDto> {
    const { tenantId, companyId } = actor;
    const pkg = await this.find(actor, dto.packageId);
    await this.prisma.$transaction(async (tx) => {
      const op = await this.lockOpen(tx, actor, operationId, dto.version);
      if (op.status !== 'DRAFT') throw new BadRequestException('Unreserve the transfer before adding a package');
      if (!OUTGOING_TYPES.includes(op.type)) throw new BadRequestException('Only a delivery or an internal transfer can take a whole package');
      if (op.salesOrderId || op.purchaseOrderId || op.returnOfId) throw new BadRequestException('This transfer follows an order: what it moves is decided there');
      const inside = (await this.ledger.packageTree(tx, companyId, 'inside', [pkg.id])).map((p) => p.id);
      if (op.lines.some((l) => l.packageId && inside.includes(l.packageId))) throw new BadRequestException(`Package ${pkg.number} is already on this transfer`);
      const rows = await this.ledger.packaged(tx, companyId, { packageIds: inside, locationIds: await this.ledger.subtreeIds(tx, companyId, op.sourceLocationId) });
      if (rows.length === 0) throw new BadRequestException(`Package ${pkg.number} is not at the source location of this transfer`);
      if (rows.some((r) => r.ownerId !== op.ownerId)) throw new BadRequestException(`What is in package ${pkg.number} has another owner than this transfer`);
      const products = new Map((await tx.product.findMany({ where: { id: { in: rows.map((r) => r.productId) } }, select: { id: true, baseUomId: true } })).map((p) => [p.id, p.baseUomId]));
      const lots = await this.lotNumbers(tx, rows);
      const from = Math.max(0, ...op.lines.map((l) => l.sequence));
      await tx.stockOperationLine.createMany({
        data: rows.map((r, i) => ({
          tenantId, companyId, operationId, sequence: from + i + 1, productId: r.productId, uomId: products.get(r.productId)!, plannedQuantity: r.quantity,
          lotId: r.lotId, lotNumberSnapshot: r.lotId ? lots.get(r.lotId) : null, packageId: r.packageId,
        })),
      });
      await tx.stockOperation.update({ where: { id: operationId }, data: { version: { increment: 1 } } });
    });
    await this.log(actor, 'inventory.operation.package_added', 'StockOperation', operationId, { package: pkg.number });
    return this.operations.getOperation(actor, operationId);
  }

  // ------------------------------------------------------------ Helpers

  private async lockOpen(tx: Prisma.TransactionClient, actor: InventoryActor, id: string, version: number) {
    if (!(await this.ledger.lockOperation(tx, actor.tenantId, actor.companyId, id))) throw new NotFoundException('Stock operation not found');
    const op = await tx.stockOperation.findUniqueOrThrow({
      where: { id },
      include: {
        lines: {
          include: { uom: { select: { symbol: true, conversionFactor: true } }, product: { select: { name: true, baseUom: { select: { conversionFactor: true } } } }, reservation: true },
          orderBy: { sequence: 'asc' },
        },
      },
    });
    if (op.version !== version) throw new ConflictException(CONCURRENCY_MESSAGE);
    if (op.status !== 'DRAFT' && op.status !== 'READY') throw new BadRequestException('This transfer is finished: its packages cannot change any more');
    if (op.type === 'ADJUSTMENT' || op.type === 'PRODUCTION') throw new BadRequestException('Only a receipt, delivery, transfer or dropship can use packages');
    return op;
  }

  async createPackage(tx: Prisma.TransactionClient, actor: InventoryActor, of: { packageTypeId?: string | null; shippingWeight?: number | null }): Promise<{ id: string; number: string }> {
    const { tenantId, companyId } = actor;
    if (of.packageTypeId) await this.assertType(tx, actor, of.packageTypeId);
    const next = await nextCompanySequence(tx, tenantId, companyId, 'STOCK_PACKAGE', 0);
    return tx.stockPackage.create({
      data: { tenantId, companyId, number: `PACK${String(next).padStart(7, '0')}`, packageTypeId: of.packageTypeId ?? null, shippingWeight: of.shippingWeight ?? null, createdById: actor.userId },
      select: { id: true, number: true },
    });
  }

  /** Two changes of containers at once could put A into B and B into A; a validation takes the same rows before it moves a package */
  private async lockTree(tx: Prisma.TransactionClient, companyId: string, ids: string[]): Promise<Array<{ of: string; id: string; parentId: string | null }>> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`package-containers:${companyId}`}))`;
    const around = await this.ledger.packageTree(tx, companyId, 'around', ids);
    const rows = Array.from(new Set(around.map((p) => p.id))).sort();
    if (rows.length > 0) await tx.$queryRaw`SELECT id FROM mod_inventory_packages WHERE id IN (${Prisma.join(rows)}) ORDER BY id FOR UPDATE`;
    return this.ledger.packageTree(tx, companyId, 'inside', ids);
  }

  /** Packages can only be put together or apart in our own warehouse, in one place; a package that is still to be filled is nowhere yet */
  private async placeOf(tx: Prisma.TransactionClient, companyId: string, packageIds: string[]): Promise<void> {
    const rows = await this.ledger.packaged(tx, companyId, { packageIds: Array.from(new Set(packageIds)) });
    const places = await tx.stockLocation.findMany({ where: { id: { in: rows.map((r) => r.locationId) } }, select: { code: true, type: true }, orderBy: { code: 'asc' } });
    if (places.some((l) => l.type !== 'INTERNAL' && l.type !== 'TRANSIT')) throw new BadRequestException('A package that has left the warehouse cannot be packed or unpacked here');
    if (places.length > 1) throw new BadRequestException(`These packages are in different places (${places.map((l) => l.code).join(', ')}). Move them together first`);
  }

  private async find(actor: InventoryActor, id: string): Promise<PackageRow> {
    const pkg = await this.prisma.stockPackage.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: packageInclude });
    if (!pkg) throw new NotFoundException('Package not found');
    return pkg;
  }

  private async assertType(db: Prisma.TransactionClient, actor: InventoryActor, id: string): Promise<void> {
    if (!(await db.packageType.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } }))) throw new BadRequestException('Package type not found');
  }

  private async lotNumbers(db: Prisma.TransactionClient, rows: PackagedRow[]): Promise<Map<string, string>> {
    const ids = rows.flatMap((r) => r.lotId ?? []);
    return ids.length === 0 ? new Map() : new Map((await db.lotSerial.findMany({ where: { id: { in: ids } }, select: { id: true, lotNumber: true } })).map((l) => [l.id, l.lotNumber]));
  }

  private async describe(actor: InventoryActor, packages: PackageRow[]) {
    const family = await this.ledger.packageTree(this.prisma, actor.companyId, 'inside', packages.map((p) => p.id));
    const ids = Array.from(new Set(family.map((f) => f.id)));
    const [all, known] = await Promise.all([
      this.ledger.packaged(this.prisma, actor.companyId, { packageIds: ids }),
      this.prisma.stockPackage.findMany({ where: { id: { in: ids } }, include: packageInclude }),
    ]);
    const [products, locations, owners, lots] = await Promise.all([
      this.prisma.product.findMany({ where: { id: { in: all.map((r) => r.productId) } }, select: { id: true, name: true, internalReference: true, weight: true, baseUom: { select: { id: true, symbol: true } } } }),
      this.prisma.stockLocation.findMany({ where: { id: { in: all.map((r) => r.locationId) } }, select: { id: true, code: true, type: true } }),
      this.prisma.contact.findMany({ where: { id: { in: all.flatMap((r) => r.ownerId ?? []) } }, select: { id: true, name: true } }),
      this.lotNumbers(this.prisma, all),
    ]);
    const productOf = new Map(products.map((p) => [p.id, p]));
    /** What is inside, the empty box, and the packages in it as they were weighed or else calculated */
    const weightOf = (p: PackageRow, rows: PackagedRow[]): Prisma.Decimal =>
      rows
        .filter((r) => r.packageId === p.id)
        .reduce((sum, r) => sum.add(r.quantity.mul(productOf.get(r.productId)!.weight)), p.packageType?.baseWeight ?? ZERO)
        .add(known.filter((k) => k.parentId === p.id).reduce((sum, k) => sum.add(k.shippingWeight ?? weightOf(k, rows)), ZERO));
    return new Map(
      packages.map((p) => {
        const inside = new Set(family.filter((f) => f.of === p.id).map((f) => f.id));
        const nodes = known.filter((k) => inside.has(k.id));
        const tree = all.filter((r) => inside.has(r.packageId));
        const rows = tree.filter((r) => r.packageId === p.id);
        const location = locations.find((l) => l.id === tree[0]?.locationId);
        const totals = new Map<string, Prisma.Decimal>();
        for (const r of tree) totals.set(r.productId, (totals.get(r.productId) ?? ZERO).add(r.quantity));
        const item: StockPackageListItemDto = {
          id: p.id,
          number: p.number,
          packageTypeId: p.packageTypeId,
          packageTypeName: p.packageType?.name ?? null,
          packDate: p.packDate.toISOString(),
          locationId: location?.id ?? null,
          locationCode: location?.code ?? null,
          locationType: location?.type ?? null,
          ownerName: Array.from(new Set(tree.flatMap((r) => owners.find((o) => o.id === r.ownerId)?.name ?? []))).join(', ') || null,
          contentSummary: Array.from(totals).map(([id, q]) => `${productOf.get(id)!.name} × ${formatQuantity(q)}`).join(', '),
          productCount: totals.size,
          containerId: p.parentId,
          containerNumber: p.parent?.number ?? null,
          packageCount: nodes.filter((n) => n.parentId === p.id).length,
        };
        return [p.id, { item, rows, tree, nodes, weightOf, products: productOf, lots }] as const;
      }),
    );
  }

  private async log(actor: InventoryActor, action: string, entity: string, entityId: string, payload: Record<string, unknown>): Promise<void> {
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity, entityId, payload });
  }
}
