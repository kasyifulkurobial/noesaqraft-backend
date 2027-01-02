import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PaginatedResult, QualityCheckDto, QualityCountsDto, QualityOfDocumentDto } from '@nusa-erp/core-manifest';
import { readDataUri, readImageUpload } from '../../common/uploads';
import { AuditService } from '../../core/audit/audit.service';
import { ProductionSupplyService, type ProductionDocument } from '../../core/events/production-supply.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { InventoryActor } from './inventory-access';
import { ZERO, formatQuantity } from './inventory.constants';
import { QualityAlertsService } from './quality-alerts.service';
import { CHECKED_TYPES, QualityGateService, nextQualityNumber } from './quality-gate.service';
import { QualityPointsService } from './quality-points.service';
import { quantityToTest, withinTolerance } from './quality-rules';
import { QualitySetupService } from './quality-setup.service';
import { StockOperationsService, canReject } from './stock-operations.service';
import type { CreateQualityCheckDto, QualityCheckResultDto, QualityCountsQueryDto, QualityDocumentDto, QueryQualityChecksDto } from './dto/quality.dto';

type Tx = Prisma.TransactionClient;

const include = {
  point: { select: { number: true } },
  operation: { select: { documentNumber: true, type: true, status: true, returnOfId: true, partner: { select: { name: true } } } },
  operationLine: { select: { lot: { select: { id: true, lotNumber: true } }, lotNumberSnapshot: true } },
  product: { select: { name: true } },
  lot: { select: { lotNumber: true } },
  team: { select: { name: true } },
  responsible: { select: { fullName: true } },
  checkedBy: { select: { fullName: true } },
  failureLocation: { select: { code: true } },
  picture: { select: { checkId: true } },
  _count: { select: { alerts: true } },
} satisfies Prisma.QualityCheckInclude;
type Row = Prisma.QualityCheckGetPayload<{ include: typeof include }>;

const isOpen = (status: string) => status === 'DRAFT' || status === 'READY';
const text = (v: Prisma.Decimal | null) => v && formatQuantity(v);
/** The checks about a lot: the lot itself, the line it is on, or the product on a transfer that carries it */
const ofLot = (lotId: string, productId: string | undefined): Prisma.QualityCheckWhereInput => ({
  OR: [{ lotId }, { operationLine: { lotId } }, ...(productId ? [{ controlPer: 'PRODUCT' as const, productId, operation: { lines: { some: { lotId } } } }] : [])],
});

/** Doing quality checks (Odoo quality.check): the verdict, and what happens to goods that fail */
@Injectable()
export class QualityChecksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly gate: QualityGateService,
    private readonly setup: QualitySetupService,
    private readonly points: QualityPointsService,
    private readonly alerts: QualityAlertsService,
    private readonly operations: StockOperationsService,
    private readonly productions: ProductionSupplyService,
  ) {}

  async list(actor: InventoryActor, q: QueryQualityChecksDto): Promise<PaginatedResult<QualityCheckDto>> {
    if (!q.status || q.status === 'TODO') await this.gate.sync(actor);
    const page = q.page ?? 1;
    const limit = q.limit ?? 50;
    const search = q.search?.trim();
    const contains = { contains: search, mode: 'insensitive' as const };
    const where: Prisma.QualityCheckWhereInput = {
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      ...(q.status ? { status: q.status } : {}),
      ...(q.teamId ? { teamId: q.teamId } : {}),
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.pointId ? { pointId: q.pointId } : {}),
      ...(q.mine ? { responsibleId: actor.userId ?? '' } : {}),
      AND: [
        ...(q.lotId ? [ofLot(q.lotId, await this.productOfLot(actor, q.lotId))] : []),
        ...(search ? [{ OR: [{ number: contains }, { title: contains }, { productionNumber: contains }, { product: { name: contains } }, { operation: { documentNumber: contains } }, { operation: { partner: { name: contains } } }] }] : []),
      ],
    };
    const [total, rows] = await Promise.all([
      this.prisma.qualityCheck.count({ where }),
      this.prisma.qualityCheck.findMany({ where, include, orderBy: q.status === 'TODO' ? [{ createdAt: 'asc' }, { number: 'asc' }] : [{ createdAt: 'desc' }, { number: 'desc' }], skip: (page - 1) * limit, take: limit }),
    ]);
    return { items: await this.toDtos(actor, rows), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async get(actor: InventoryActor, id: string): Promise<QualityCheckDto> {
    return (await this.toDtos(actor, [await this.find(actor, id)]))[0]!;
  }

  /** What belongs to the check, for the permission of whoever wants to change it */
  async documentOf(actor: InventoryActor, id: string): Promise<{ operationId: string | null; productionId: string | null }> {
    const { operationId, productionId } = await this.find(actor, id);
    return { operationId, productionId };
  }

  async ofDocument(actor: InventoryActor, ref: QualityDocumentDto): Promise<QualityOfDocumentDto> {
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
    if (!ref.operationId && !ref.batchId && !ref.productionId) throw new BadRequestException('Which document?');
    await this.setup.ensureDefaults(scope);
    const operations = ref.productionId ? [] : await this.prisma.stockOperation.findMany({
      where: { ...scope, ...(ref.batchId ? { batchId: ref.batchId } : { id: ref.operationId }) },
      select: { id: true, type: true, status: true, warehouseId: true, operationTypeId: true },
    });
    const ids = operations.map((o) => o.id);
    if (ids.length > 0) await this.gate.sync(scope, ids);
    const production = ref.productionId ? (await this.productions.documents(this.prisma, scope, [ref.productionId]))[0] : undefined;
    const where = { ...scope, ...(ref.productionId ? { productionId: ref.productionId } : { operationId: { in: ids } }) };
    const [checks, alerts] = await Promise.all([
      this.prisma.qualityCheck.findMany({ where, include, orderBy: [{ operationId: 'asc' }, { number: 'asc' }] }),
      this.alerts.ofDocument(where),
    ]);
    // Adding a check by hand is for one document: a batch is looked at as a whole
    const only = operations.length === 1 && !ref.batchId ? operations[0]! : null;
    const open = production?.isOpen ?? (only !== null && isOpen(only.status) && CHECKED_TYPES.includes(only.type));
    return { checks: await this.toDtos(actor, checks), alerts, onDemand: open ? await this.onDemand(actor, only, production) : [], isOpen: open };
  }

  /** The control points "on demand" that fit the document */
  private async onDemand(actor: InventoryActor, op: { id: string } | null, production: ProductionDocument | undefined) {
    const points = await this.prisma.qualityPoint.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, frequency: 'ON_DEMAND', ...(production ? { forProduction: true } : { operationTypeIds: { isEmpty: false } }) }, orderBy: [{ sequence: 'asc' }, { number: 'asc' }] });
    if (points.length === 0) return [];
    const fits = production
      ? new Set((await this.gate.productionSubjects(this.prisma, actor, points, production)).map((s) => s.point.id))
      : new Set([...(await this.gate.wantedBy(actor, points, [op!.id])).values()].map((w) => w.point.id));
    return points.filter((p) => fits.has(p.id)).map(({ id, number, title }) => ({ id, number, title }));
  }

  /** A check by hand: for a control point (on demand), or described on the spot */
  async create(actor: InventoryActor, dto: CreateQualityCheckDto): Promise<QualityCheckDto[]> {
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
    await this.setup.ensureDefaults(scope);
    const op = dto.operationId ? await this.prisma.stockOperation.findFirst({ where: { ...scope, id: dto.operationId }, select: { id: true, type: true, status: true, lines: { select: { productId: true } } } }) : null;
    if (dto.operationId && (!op || !isOpen(op.status) || !CHECKED_TYPES.includes(op.type))) throw new BadRequestException('A check can only be added to an open transfer');
    const production = dto.productionId ? (await this.productions.documents(this.prisma, scope, [dto.productionId]))[0] : undefined;
    if (dto.productionId && !production?.isOpen) throw new BadRequestException('A check can only be added to an open manufacturing order');

    if (dto.pointId) {
      const point = await this.prisma.qualityPoint.findFirst({ where: { ...scope, id: dto.pointId, isActive: true } });
      if (!point) throw new NotFoundException('Control point not found');
      const subjects = production
        ? (await this.gate.productionSubjects(this.prisma, scope, [point], production)).map((s) => s.subject)
        : op ? [...(await this.gate.wantedBy(scope, [point], [op.id])).values()].map(({ point: _point, ...subject }) => subject) : [];
      const asked = subjects.filter((s) => !dto.productId || !s.productId || s.productId === dto.productId);
      if (asked.length === 0) throw new BadRequestException(`"${point.title}" does not check anything here`);
      const ids = await this.prisma.$transaction(async (tx) => {
        await this.gate.lock(tx, scope.companyId);
        return this.gate.make(tx, scope, asked.map((subject) => ({ point, subject })), true);
      });
      return this.added(actor, ids);
    }

    const title = dto.title?.trim();
    if (!title) throw new BadRequestException('Say what has to be checked');
    const productId = dto.productId ?? production?.productId ?? null;
    if (op && productId && !op.lines.some((l) => l.productId === productId)) throw new BadRequestException('This product is not on the transfer');
    if (productId && (await this.prisma.product.count({ where: { ...scope, id: productId } })) === 0) throw new BadRequestException('Product not found');
    if (dto.lotId && (await this.prisma.lotSerial.count({ where: { ...scope, id: dto.lotId, ...(productId ? { productId } : {}) } })) === 0) throw new BadRequestException('The lot does not belong to this product');
    const team = await this.prisma.qualityTeam.findFirst({ where: { ...scope, ...(dto.teamId ? { id: dto.teamId } : {}) }, orderBy: { sequence: 'asc' }, select: { id: true } });
    if (!team) throw new BadRequestException('The selected team was not found');
    const testType = dto.testType ?? 'PASS_FAIL';
    const [min, max] = testType === 'MEASURE' ? [dto.toleranceMin ?? null, dto.toleranceMax ?? null] : [null, null];
    if (testType === 'MEASURE' && min === null && max === null) throw new BadRequestException('Enter the smallest or the largest measure that is still good');
    if (min !== null && max !== null && min > max) throw new BadRequestException('The smallest good measure is above the largest one');
    const id = await this.prisma.$transaction(async (tx) => {
      const row = await tx.qualityCheck.create({
        data: {
          ...scope, number: await nextQualityNumber(tx, scope, 'QC'), key: this.gate.manualKey(), title, testType, instructions: dto.instructions ?? null,
          operationId: op?.id ?? null, productionId: production?.id ?? null, productionNumber: production?.number ?? null, productId, lotId: dto.lotId ?? null,
          controlPer: productId ? 'PRODUCT' : 'OPERATION', toleranceMin: min, toleranceMax: max, normUnit: dto.normUnit || 'mm', teamId: team.id, responsibleId: actor.userId,
        },
        select: { id: true },
      });
      return row.id;
    });
    return this.added(actor, [id]);
  }

  private async added(actor: InventoryActor, ids: string[]): Promise<QualityCheckDto[]> {
    const rows = await this.prisma.qualityCheck.findMany({ where: { id: { in: ids } }, include, orderBy: { number: 'asc' } });
    for (const r of rows) await this.log(actor, 'created', r.id, { number: r.number, title: r.title });
    return this.toDtos(actor, rows);
  }

  async remove(actor: InventoryActor, id: string): Promise<void> {
    const check = await this.find(actor, id);
    if (check.status !== 'TODO') throw new BadRequestException('A finished check stays: it is part of the history of the goods');
    if (!this.isManual(check)) throw new BadRequestException(`${check.point?.number ?? 'A control point'} asks for this check: change the control point instead`);
    await this.prisma.qualityCheck.deleteMany({ where: { id, status: 'TODO' } });
    await this.log(actor, 'deleted', id, { number: check.number });
  }

  /** The verdict of a check. Failed goods go to the failure location that was chosen; without one they stay on the document. */
  async complete(actor: InventoryActor, id: string, dto: QualityCheckResultDto): Promise<QualityCheckDto> {
    const check = await this.find(actor, id);
    const status = this.verdict(check, dto);
    const picture = dto.picture ? await readImageUpload(readDataUri(dto.picture).data, 'picture') : null;
    if (check.testType === 'PICTURE' && !picture) throw new BadRequestException('Take or upload a picture first');
    const quantity = check.quantity;
    const tested = quantity && (dto.quantityTested === undefined ? quantityToTest(quantity, check.lotTestPercent) : new Prisma.Decimal(dto.quantityTested));
    if (tested && tested.gt(quantity)) throw new BadRequestException(`Only ${formatQuantity(quantity)} ${check.uomSymbol ?? ''} can be tested`);
    // Only a check per quantity can fail for a part (Odoo): the others judge the product, or the whole document
    const failed = status === 'PASSED' || !quantity ? null : check.controlPer === 'QUANTITY' && dto.quantityFailed !== undefined ? new Prisma.Decimal(dto.quantityFailed) : quantity;
    if (failed && failed.gt(quantity!)) throw new BadRequestException(`Only ${formatQuantity(quantity!)} ${check.uomSymbol ?? ''} can fail`);
    const locationId = status === 'FAILED' ? dto.failureLocationId || null : null;
    if (locationId && !check.failureLocationIds.includes(locationId)) throw new BadRequestException('Choose one of the failure locations of this check');
    if (locationId && (await this.prisma.stockLocation.count({ where: { id: locationId, companyId: actor.companyId, isActive: true, type: 'INTERNAL' } })) === 0) throw new BadRequestException('This failure location is not in use any more');

    const reorder = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.qualityCheck.updateMany({
        where: { id, status: 'TODO' },
        data: {
          status, measure: check.testType === 'MEASURE' ? dto.measure : null, quantityTested: tested, quantityFailed: failed, failureLocationId: locationId,
          note: dto.note ?? null, checkedAt: new Date(), checkedById: actor.userId, lotId: check.lotId ?? check.operationLine?.lot?.id ?? null,
        },
      });
      if (claimed.count === 0) throw new ConflictException('This check is done already. Reload to see its result.');
      if (picture) await tx.qualityCheckPicture.create({ data: { checkId: id, mimeType: picture.mimeType, image: picture.data } });
      if (!check.operationId) return null;
      const op = await tx.stockOperation.findUnique({ where: { id: check.operationId }, select: { status: true } });
      if (op && !isOpen(op.status)) throw new ConflictException('The transfer is finished: its checks cannot be changed any more');
      return locationId ? this.sendAway(tx, actor, { ...check, operationId: check.operationId }, failed, locationId) : null;
    }, { timeout: 20000, maxWait: 10000 });
    if (reorder) await this.operations.ensureOperationForOrder(actor, 'sales', reorder.salesOrderId, reorder.quantities);
    if (check.operationId) await this.gate.sync(actor, [check.operationId]);
    await this.log(actor, status === 'PASSED' ? 'passed' : 'failed', id, { number: check.number, measure: dto.measure ?? null, quantityFailed: failed?.toString() ?? null, failureLocationId: locationId });
    return this.get(actor, id);
  }

  /** "Correct": the check is to do again, and failed goods take their normal way again */
  async correct(actor: InventoryActor, id: string): Promise<QualityCheckDto> {
    const check = await this.find(actor, id);
    const [current] = await this.toDtos(actor, [check]);
    if (check.status === 'TODO') return current!;
    if (!current!.canCorrect) throw new BadRequestException(current!.rejectOperationNumber ? `The failed goods were taken away by ${current!.rejectOperationNumber}: bring them back with a transfer and add a new check` : 'The document is finished: its checks cannot be changed any more');
    await this.prisma.$transaction(async (tx) => {
      const back = await tx.qualityCheck.updateMany({
        where: { id, status: check.status },
        data: { status: 'TODO', measure: null, quantityTested: null, quantityFailed: null, failureLocationId: null, note: null, checkedAt: null, checkedById: null },
      });
      if (back.count === 0) throw new ConflictException('This check was just changed by someone else. Reload and try again.');
      await tx.qualityCheckPicture.deleteMany({ where: { checkId: id } });
      if (!check.operationId || !check.failureLocationId) return;
      await tx.stockOperationLine.updateMany({ where: { ...this.linesOf({ ...check, operationId: check.operationId }), destinationLocationId: check.failureLocationId }, data: { destinationLocationId: null } });
      await tx.stockOperation.update({ where: { id: check.operationId }, data: { version: { increment: 1 } } });
    });
    await this.log(actor, 'corrected', id, { number: check.number, was: check.status });
    return this.get(actor, id);
  }

  async picture(actor: InventoryActor, id: string): Promise<{ mimeType: string; image: Buffer }> {
    const row = await this.prisma.qualityCheckPicture.findFirst({ where: { checkId: id, check: { tenantId: actor.tenantId, companyId: actor.companyId } } });
    if (!row) throw new NotFoundException('This check has no picture');
    return { mimeType: row.mimeType, image: Buffer.from(row.image) };
  }

  async counts(actor: InventoryActor, q: QualityCountsQueryDto): Promise<QualityCountsDto> {
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
    const productId = q.productId ?? (q.lotId ? await this.productOfLot(actor, q.lotId) : undefined);
    if (!productId) throw new NotFoundException('Product not found');
    await this.gate.sync(scope);
    const [points, byStatus, alerts] = await Promise.all([
      this.prisma.qualityPoint.count({ where: { ...scope, isActive: true, ...(await this.points.forProduct(actor, productId)) } }),
      this.prisma.qualityCheck.groupBy({ by: ['status'], where: { ...scope, ...(q.lotId ? ofLot(q.lotId, productId) : { productId }) }, _count: true }),
      this.prisma.qualityAlert.count({ where: { ...scope, ...(q.lotId ? { lotId: q.lotId } : { productId }) } }),
    ]);
    const count = (status: string) => byStatus.find((c) => c.status === status)?._count ?? 0;
    return { points, passed: count('PASSED'), failed: count('FAILED'), todo: count('TODO'), alerts };
  }

  // ------------------------------------------------------------ Inside

  private verdict(check: Row, dto: QualityCheckResultDto): 'PASSED' | 'FAILED' {
    if (check.testType === 'MEASURE') {
      if (dto.measure === undefined) throw new BadRequestException('Enter the measure');
      return withinTolerance(new Prisma.Decimal(dto.measure), check.toleranceMin, check.toleranceMax) ? 'PASSED' : 'FAILED';
    }
    // Instructions are read and a picture is taken: there is nothing that could fail
    if (check.testType !== 'PASS_FAIL') return 'PASSED';
    if (!dto.result) throw new BadRequestException('Did it pass or fail?');
    return dto.result;
  }

  /** The lines a check judges */
  private linesOf(check: { operationId: string; controlPer: string; productId: string | null; operationLineId: string | null }): Prisma.StockOperationLineWhereInput {
    if (check.controlPer === 'QUANTITY') return { operationId: check.operationId, id: check.operationLineId ?? '' };
    return { operationId: check.operationId, ...(check.productId ? { productId: check.productId } : {}) };
  }

  /**
   * Moves the failed goods, and keeps every line with the checks that are true for it: what is left of a line that was cut passed, and
   * goods that take the place of failed ones have not been checked at all.
   */
  private async sendAway(tx: Tx, actor: InventoryActor, check: Row & { operationId: string }, failed: Prisma.Decimal | null, locationId: string) {
    const lines = await tx.stockOperationLine.findMany({ where: this.linesOf(check), select: { id: true, productId: true } });
    if (lines.length === 0) throw new ConflictException('These goods are not on the transfer any more. Reload and try again.');
    const partly = check.controlPer === 'QUANTITY' && failed && failed.lt(check.quantity!) ? failed : null;
    const { transfer, rest, reorder } = await this.operations.rejectGoods(tx, actor, check.operationId, lines.map((l) => ({ lineId: l.id, quantity: partly })), locationId, check.number);

    const done = await tx.qualityCheck.findMany({
      where: { operationId: check.operationId, status: { not: 'TODO' }, OR: [{ id: check.id }, { operationLineId: { in: lines.map((l) => l.id) } }, { controlPer: 'PRODUCT', productId: { in: lines.map((l) => l.productId) } }] },
    });
    if (transfer) {
      await tx.qualityCheck.update({ where: { id: check.id }, data: { rejectOperationId: transfer.id } });
      // Their keys are given free, so the goods that come instead are asked for the same checks
      for (const c of done) await tx.qualityCheck.update({ where: { id: c.id }, data: { key: `X:${randomUUID()}`, operationLineId: null } });
    }
    for (const c of done) {
      const cutOff = c.operationLineId && rest.get(c.operationLineId);
      if (!cutOff) continue;
      const { id: _id, createdAt: _created, updatedAt: _updated, ...same } = c;
      const isThis = c.id === check.id;
      await tx.qualityCheck.create({
        data: {
          ...same,
          number: await nextQualityNumber(tx, actor, 'QC'),
          key: c.pointId ? `${c.pointId}:${check.operationId}:${cutOff}` : this.gate.manualKey(),
          operationLineId: cutOff,
          quantity: check.quantity!.sub(failed ?? ZERO),
          ...(isThis ? { status: 'PASSED' as const, quantityTested: Prisma.Decimal.max(ZERO, (c.quantityTested ?? ZERO).sub(failed ?? ZERO)), quantityFailed: null, failureLocationId: null, rejectOperationId: null } : {}),
        },
      });
    }
    if (rest.size > 0) await tx.qualityCheck.update({ where: { id: check.id }, data: { quantity: failed, quantityTested: failed } });
    return reorder;
  }

  private async find(actor: InventoryActor, id: string): Promise<Row> {
    const row = await this.prisma.qualityCheck.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include });
    if (!row) throw new NotFoundException('Quality check not found');
    return row;
  }

  private async productOfLot(actor: InventoryActor, lotId: string): Promise<string | undefined> {
    return (await this.prisma.lotSerial.findFirst({ where: { id: lotId, companyId: actor.companyId }, select: { productId: true } }))?.productId;
  }

  private isManual(check: { key: string }): boolean {
    return check.key.startsWith('M:');
  }

  private async toDtos(actor: InventoryActor, rows: Row[]): Promise<QualityCheckDto[]> {
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
    const some = (pick: (r: Row) => string | null | string[]) => Array.from(new Set(rows.flatMap((r) => pick(r) ?? [])));
    const [locations, transfers, productions] = await Promise.all([
      this.prisma.stockLocation.findMany({ where: { companyId: actor.companyId, id: { in: some((r) => r.failureLocationIds) }, isActive: true }, select: { id: true, code: true } }),
      this.prisma.stockOperation.findMany({ where: { companyId: actor.companyId, id: { in: some((r) => r.rejectOperationId) } }, select: { id: true, documentNumber: true } }),
      this.productions.documents(this.prisma, scope, some((r) => r.productionId)),
    ]);
    return rows.map((r) => {
      const lot = r.operationLine?.lot ?? null;
      const open = r.productionId ? (productions.find((p) => p.id === r.productionId)?.isOpen ?? false) : !r.operation || isOpen(r.operation.status);
      const isDone = r.status !== 'TODO';
      return {
        id: r.id,
        number: r.number,
        status: r.status,
        title: r.title,
        controlPer: r.controlPer,
        testType: r.testType,
        instructions: r.instructions,
        failureMessage: r.failureMessage,
        norm: text(r.norm),
        toleranceMin: text(r.toleranceMin),
        toleranceMax: text(r.toleranceMax),
        normUnit: r.normUnit,
        lotTestPercent: r.lotTestPercent.toString(),
        teamId: r.teamId,
        teamName: r.team.name,
        responsibleId: r.responsibleId,
        responsibleName: r.responsible?.fullName ?? null,
        failureLocations: locations.filter((l) => r.failureLocationIds.includes(l.id)),
        pointId: r.pointId,
        pointNumber: r.point?.number ?? null,
        operationId: r.operationId,
        operationNumber: r.operation?.documentNumber ?? null,
        operationType: r.operation?.type ?? null,
        partnerName: r.operation?.partner?.name ?? null,
        productionId: r.productionId,
        productionNumber: r.productionNumber,
        productId: r.productId,
        productName: r.product?.name ?? null,
        lotId: r.lotId ?? lot?.id ?? null,
        lotNumber: r.lot?.lotNumber ?? lot?.lotNumber ?? r.operationLine?.lotNumberSnapshot ?? null,
        quantity: text(r.quantity),
        quantityToTest: r.quantity && formatQuantity(quantityToTest(r.quantity, r.lotTestPercent)),
        quantityTested: text(r.quantityTested),
        quantityFailed: text(r.quantityFailed),
        uomSymbol: r.uomSymbol,
        measure: text(r.measure),
        hasPicture: r.picture !== null,
        note: r.note,
        checkedAt: r.checkedAt?.toISOString() ?? null,
        checkedByName: r.checkedBy?.fullName ?? null,
        failureLocationCode: r.failureLocation?.code ?? null,
        rejectOperationId: r.rejectOperationId,
        rejectOperationNumber: transfers.find((t) => t.id === r.rejectOperationId)?.documentNumber ?? null,
        canCorrect: isDone && open && !r.rejectOperationId,
        canMoveFailed: r.productionId !== null || (r.operation !== null && canReject(r.operation)),
        canRemove: !isDone && this.isManual(r),
        alertCount: r._count.alerts,
        createdAt: r.createdAt.toISOString(),
      };
    });
  }

  private async log(actor: InventoryActor, action: string, id: string, payload: Prisma.InputJsonObject): Promise<void> {
    await this.audit.log({ ...actor, action: `inventory.quality-check.${action}`, entity: 'QualityCheck', entityId: id, payload });
  }
}
