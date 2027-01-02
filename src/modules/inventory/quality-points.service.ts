import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type QualityPoint } from '@prisma/client';
import type { PaginatedResult, QualityPointDetailDto, QualityPointDto } from '@nusa-erp/core-manifest';
import { AuditService } from '../../core/audit/audit.service';
import { assertOwned } from '../../core/commercial/ownership';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { InventoryActor } from './inventory-access';
import { formatQuantity } from './inventory.constants';
import { CHECKED_TYPES, QualityGateService, askedBy, nextQualityNumber } from './quality-gate.service';
import { spread } from './quality-rules';
import { QualitySetupService } from './quality-setup.service';
import type { QueryQualityPointsDto, SaveQualityPointDto } from './dto/quality.dto';

type Row = QualityPoint & { team: { name: string }; responsible: { fullName: string } | null };
const names = { team: { select: { name: true } }, responsible: { select: { fullName: true } } } as const;
/** How many measures the chart of a control point shows */
const CHART_POINTS = 60;

/** Control points (Odoo quality.point): which goods are checked, when, and how */
@Injectable()
export class QualityPointsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly gate: QualityGateService,
    private readonly setup: QualitySetupService,
  ) {}

  async list(actor: InventoryActor, q: QueryQualityPointsDto): Promise<PaginatedResult<QualityPointDto>> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 50;
    const where: Prisma.QualityPointWhereInput = {
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      ...(q.includeInactive ? {} : { isActive: true }),
      ...(q.teamId ? { teamId: q.teamId } : {}),
      ...(q.productId ? { AND: [await this.forProduct(actor, q.productId)] } : {}),
      ...(q.search?.trim() ? { OR: [{ title: { contains: q.search.trim(), mode: 'insensitive' } }, { number: { contains: q.search.trim(), mode: 'insensitive' } }] } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.qualityPoint.count({ where }),
      this.prisma.qualityPoint.findMany({ where, include: names, orderBy: [{ sequence: 'asc' }, { number: 'asc' }], skip: (page - 1) * limit, take: limit }),
    ]);
    return { items: await this.toDtos(actor, rows), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async get(actor: InventoryActor, id: string): Promise<QualityPointDetailDto> {
    const row = await this.find(actor, id);
    const measured = row.testType === 'MEASURE'
      ? await this.prisma.qualityCheck.findMany({ where: { pointId: id, status: { not: 'TODO' }, measure: { not: null } }, orderBy: { checkedAt: 'desc' }, select: { id: true, number: true, measure: true, status: true, checkedAt: true } })
      : [];
    return {
      ...(await this.toDtos(actor, [row]))[0]!,
      ...spread(measured.map((c) => c.measure!.toNumber())),
      measures: measured.slice(0, CHART_POINTS).reverse().map((c) => ({ checkId: c.id, number: c.number, value: c.measure!.toNumber(), status: c.status, checkedAt: c.checkedAt!.toISOString() })),
    };
  }

  async create(actor: InventoryActor, dto: SaveQualityPointDto): Promise<QualityPointDetailDto> {
    await this.setup.ensureDefaults(actor);
    const data = await this.checked(actor, dto);
    const id = await this.prisma.$transaction(async (tx) => {
      const row = await tx.qualityPoint.create({ data: { tenantId: actor.tenantId, companyId: actor.companyId, number: await nextQualityNumber(tx, actor, 'QCP'), ...data }, select: { id: true } });
      return row.id;
    });
    await this.log(actor, 'created', id, dto);
    return this.get(actor, id);
  }

  /** Checks that are still to do ask for what the control point says now; finished ones keep what they were judged by */
  async update(actor: InventoryActor, id: string, dto: SaveQualityPointDto): Promise<QualityPointDetailDto> {
    await this.find(actor, id);
    const data = await this.checked(actor, dto);
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.qualityPoint.update({ where: { id }, data });
      // What a check is about cannot change: a check per product is not one per line. The next sync makes the right ones.
      await tx.qualityCheck.deleteMany({ where: { pointId: id, status: 'TODO', controlPer: { not: row.controlPer }, operationId: { not: null }, NOT: { key: { startsWith: 'M:' } } } });
      const { controlPer: _per, ...asked } = askedBy(row);
      await tx.qualityCheck.updateMany({ where: { pointId: id, status: 'TODO' }, data: asked });
    });
    await this.log(actor, 'updated', id, dto);
    return this.get(actor, id);
  }

  async remove(actor: InventoryActor, id: string): Promise<void> {
    const row = await this.find(actor, id);
    if ((await this.prisma.qualityCheck.count({ where: { pointId: id, status: { not: 'TODO' } } })) > 0) {
      throw new BadRequestException(`${row.number} has finished checks: archive it instead, so their history stays`);
    }
    await this.prisma.$transaction([this.prisma.qualityCheck.deleteMany({ where: { pointId: id } }), this.prisma.qualityPoint.delete({ where: { id } })]);
    await this.log(actor, 'deleted', id, { number: row.number });
  }

  /** The control points that check this product, by itself, by its category, or because they check everything */
  async forProduct(actor: InventoryActor, productId: string): Promise<Prisma.QualityPointWhereInput> {
    const product = await this.prisma.product.findFirst({ where: { id: productId, companyId: actor.companyId }, select: { categoryId: true } });
    const above: string[] = [];
    for (let at = product?.categoryId ?? null; at && !above.includes(at); ) {
      above.push(at);
      at = (await this.prisma.productCategory.findUnique({ where: { id: at }, select: { parentId: true } }))?.parentId ?? null;
    }
    return { OR: [{ productIds: { has: productId } }, { categoryIds: { hasSome: above } }, { productIds: { isEmpty: true }, categoryIds: { isEmpty: true } }] };
  }

  private async find(actor: InventoryActor, id: string): Promise<Row> {
    const row = await this.prisma.qualityPoint.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: names });
    if (!row) throw new NotFoundException('Control point not found');
    return row;
  }

  /** Everything a client points at belongs to this company, and the test can be judged */
  private async checked(actor: InventoryActor, dto: SaveQualityPointDto) {
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
    const unique = (ids?: string[]) => Array.from(new Set(ids ?? []));
    const operationTypeIds = unique(dto.operationTypeIds);
    const productIds = unique(dto.productIds);
    const categoryIds = unique(dto.categoryIds);
    const failureLocationIds = dto.testType === 'INSTRUCTIONS' || dto.testType === 'PICTURE' ? [] : unique(dto.failureLocationIds);
    if (operationTypeIds.length === 0 && !dto.forProduction) throw new BadRequestException('Choose at least one operation that is checked');
    await assertOwned(this.prisma, scope, { user: [dto.responsibleId] });
    const [team, types, products, categories, locations] = await Promise.all([
      this.prisma.qualityTeam.count({ where: { ...scope, id: dto.teamId } }),
      this.prisma.operationTypeConfig.count({ where: { ...scope, id: { in: operationTypeIds }, type: { in: CHECKED_TYPES } } }),
      this.prisma.product.count({ where: { ...scope, id: { in: productIds } } }),
      this.prisma.productCategory.count({ where: { ...scope, id: { in: categoryIds } } }),
      this.prisma.stockLocation.count({ where: { ...scope, id: { in: failureLocationIds }, type: 'INTERNAL', isActive: true } }),
    ]);
    if (team !== 1) throw new BadRequestException('The selected team was not found');
    if (types !== operationTypeIds.length) throw new BadRequestException('Only receipts, deliveries, internal transfers and dropships can be checked');
    if (products !== productIds.length) throw new BadRequestException('A selected product was not found');
    if (categories !== categoryIds.length) throw new BadRequestException('A selected category was not found');
    if (locations !== failureLocationIds.length) throw new BadRequestException('Failed goods can only go to an active internal location');
    const measures = dto.testType === 'MEASURE';
    const [norm, toleranceMin, toleranceMax] = measures ? [dto.norm ?? null, dto.toleranceMin ?? null, dto.toleranceMax ?? null] : [null, null, null];
    if (measures && toleranceMin === null && toleranceMax === null) throw new BadRequestException('Enter the smallest or the largest measure that is still good');
    if (toleranceMin !== null && toleranceMax !== null && toleranceMin > toleranceMax) throw new BadRequestException('The smallest good measure is above the largest one');
    if (norm !== null && ((toleranceMin !== null && norm < toleranceMin) || (toleranceMax !== null && norm > toleranceMax))) throw new BadRequestException('The norm is outside its own tolerance');
    return {
      title: dto.title,
      sequence: dto.sequence ?? 10,
      isActive: dto.isActive ?? true,
      teamId: dto.teamId,
      responsibleId: dto.responsibleId || null,
      operationTypeIds,
      forProduction: dto.forProduction ?? false,
      productIds,
      categoryIds,
      controlPer: dto.controlPer,
      frequency: dto.frequency,
      randomPercent: dto.randomPercent ?? 10,
      everyValue: dto.everyValue ?? 1,
      everyUnit: dto.everyUnit ?? 'DAY',
      testType: dto.testType,
      lotTestPercent: dto.controlPer === 'OPERATION' ? 100 : (dto.lotTestPercent ?? 100),
      norm,
      toleranceMin,
      toleranceMax,
      normUnit: dto.normUnit || 'mm',
      instructions: dto.instructions ?? null,
      failureMessage: dto.failureMessage ?? null,
      failureLocationIds,
      notes: dto.notes ?? null,
    };
  }

  private async toDtos(actor: InventoryActor, rows: Row[]): Promise<QualityPointDto[]> {
    const ids = (pick: (r: Row) => string[]) => ({ id: { in: Array.from(new Set(rows.flatMap(pick))) }, companyId: actor.companyId });
    const [types, products, categories, locations, counts] = await Promise.all([
      this.prisma.operationTypeConfig.findMany({ where: ids((r) => r.operationTypeIds), select: { id: true, name: true, warehouse: { select: { name: true } } } }),
      this.prisma.product.findMany({ where: ids((r) => r.productIds), select: { id: true, name: true, internalReference: true } }),
      this.prisma.productCategory.findMany({ where: ids((r) => r.categoryIds), select: { id: true, name: true } }),
      this.prisma.stockLocation.findMany({ where: ids((r) => r.failureLocationIds), select: { id: true, code: true } }),
      this.prisma.qualityCheck.groupBy({ by: ['pointId', 'status'], where: { pointId: { in: rows.map((r) => r.id) } }, _count: true }),
    ]);
    const typeNames = types.map((t) => ({ id: t.id, name: t.warehouse ? `${t.warehouse.name}: ${t.name}` : t.name }));
    const skus = products.map((p) => ({ id: p.id, name: p.name, sku: p.internalReference }));
    const among = <T extends { id: string }>(all: T[], chosen: string[]) => all.filter((x) => chosen.includes(x.id));
    return rows.map((r) => {
      const count = (status: string) => counts.find((c) => c.pointId === r.id && c.status === status)?._count ?? 0;
      return {
        id: r.id,
        number: r.number,
        title: r.title,
        sequence: r.sequence,
        isActive: r.isActive,
        teamId: r.teamId,
        teamName: r.team.name,
        responsibleId: r.responsibleId,
        responsibleName: r.responsible?.fullName ?? null,
        operationTypes: among(typeNames, r.operationTypeIds),
        forProduction: r.forProduction,
        products: among(skus, r.productIds),
        categories: among(categories, r.categoryIds),
        controlPer: r.controlPer,
        frequency: r.frequency,
        randomPercent: r.randomPercent.toString(),
        everyValue: r.everyValue,
        everyUnit: r.everyUnit as QualityPointDto['everyUnit'],
        testType: r.testType,
        lotTestPercent: r.lotTestPercent.toString(),
        norm: r.norm && formatQuantity(r.norm),
        toleranceMin: r.toleranceMin && formatQuantity(r.toleranceMin),
        toleranceMax: r.toleranceMax && formatQuantity(r.toleranceMax),
        normUnit: r.normUnit,
        instructions: r.instructions,
        failureMessage: r.failureMessage,
        failureLocations: among(locations, r.failureLocationIds),
        notes: r.notes,
        checksToDo: count('TODO'),
        passed: count('PASSED'),
        failed: count('FAILED'),
      };
    });
  }

  private async log(actor: InventoryActor, action: string, id: string, payload: object): Promise<void> {
    await this.audit.log({ ...actor, action: `inventory.quality-point.${action}`, entity: 'QualityPoint', entityId: id, payload: { ...payload } });
  }
}
