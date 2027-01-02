import { BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StockOperationType } from '@prisma/client';
import type { PaginatedResult, StockBatchDetailDto, StockBatchListItemDto, StockBatchProductDto, ValidateStockBatchResult, WaveCandidateLineDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { assertOwned } from '../../core/commercial/ownership';
import { nextBatchNumber } from './auto-batch.service';
import { StockOperationsRepository } from './stock-operations.repository';
import { InventoryActor, StockOperationsService } from './stock-operations.service';
import { CreateStockBatchDto, QueryBatchesDto, QueryWaveLinesDto, SaveStockBatchDto, ValidateStockBatchDto } from './dto/inventory.dto';

const BATCH_TYPES: StockOperationType[] = ['RECEIPT', 'DELIVERY', 'INTERNAL_TRANSFER'];
const OPEN = { in: ['DRAFT', 'READY'] as Array<'DRAFT' | 'READY'> };

const listInclude = {
  warehouse: { select: { code: true } },
  responsible: { select: { fullName: true } },
  operations: { select: { status: true } },
} satisfies Prisma.StockBatchInclude;

@Injectable()
export class StockBatchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly operations: StockOperationsService,
    private readonly repo: StockOperationsRepository,
  ) {}

  async list(actor: InventoryActor, q: QueryBatchesDto): Promise<PaginatedResult<StockBatchListItemDto>> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const term = q.search?.trim();
    const contains = { contains: term, mode: 'insensitive' as const };
    const where: Prisma.StockBatchWhereInput = {
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      isWave: q.isWave ?? false,
      ...(q.status ? { status: q.status } : {}),
      ...(term ? { OR: [{ documentNumber: contains }, { responsible: { fullName: contains } }, { operations: { some: { OR: [{ documentNumber: contains }, { partner: { name: contains } }] } } }] } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.stockBatch.count({ where }),
      this.prisma.stockBatch.findMany({ where, include: listInclude, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit }),
    ]);
    return { items: rows.map(toListDto), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async get(actor: InventoryActor, id: string): Promise<StockBatchDetailDto> {
    const batch = await this.prisma.stockBatch.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: listInclude });
    if (!batch) throw new NotFoundException('Batch not found');
    const [operations, lines] = await Promise.all([
      this.repo.findOfBatch(actor.tenantId, actor.companyId, id),
      this.prisma.stockOperationLine.findMany({
        where: { companyId: actor.companyId, operation: { batchId: id, status: { not: 'CANCELLED' } } },
        include: {
          product: { select: { name: true, internalReference: true } },
          uom: { select: { symbol: true } },
          package: { select: { number: true } },
          reservation: { select: { status: true, package: { select: { number: true } } } },
          operation: { select: { documentNumber: true, status: true, sourceLocationId: true, destinationLocationId: true } },
        },
        orderBy: [{ product: { name: 'asc' } }, { sequence: 'asc' }],
      }),
    ]);
    const ids = new Set(lines.flatMap((l) => [l.sourceLocationId ?? l.operation.sourceLocationId, l.destinationLocationId ?? l.operation.destinationLocationId]));
    const codeOf = new Map((await this.prisma.stockLocation.findMany({ where: { id: { in: [...ids] } }, select: { id: true, code: true } })).map((l) => [l.id, l.code]));
    const products = new Map<string, Omit<StockBatchProductDto, 'quantity'> & { total: Prisma.Decimal }>();
    for (const l of lines) {
      const from = l.sourceLocationId ?? l.operation.sourceLocationId;
      const to = l.destinationLocationId ?? l.operation.destinationLocationId;
      const packageNumber = l.package?.number ?? (l.reservation?.status === 'ACTIVE' ? l.reservation.package?.number : null) ?? null;
      const key = [l.productId, l.lotNumberSnapshot, packageNumber, from, to, l.uomId].join('|');
      const row = products.get(key) ?? {
        productId: l.productId,
        productName: l.product.name,
        productSku: l.product.internalReference,
        lotNumber: l.lotNumberSnapshot,
        packageNumber,
        sourceLocationCode: codeOf.get(from) ?? '',
        destinationLocationCode: codeOf.get(to) ?? '',
        uomSymbol: l.uom.symbol,
        operations: [],
        total: new Prisma.Decimal(0),
      };
      row.total = row.total.add(l.operation.status === 'DONE' ? l.doneQuantity : l.plannedQuantity);
      if (!row.operations.includes(l.operation.documentNumber)) row.operations.push(l.operation.documentNumber);
      products.set(key, row);
    }
    return {
      ...toListDto(batch),
      notes: batch.notes,
      operations,
      products: [...products.values()].map(({ total, ...p }) => ({ ...p, quantity: total.toString() })),
    };
  }

  /** The kind of transfer a batch or a selection holds: the caller checks the permission for it */
  async typeOf(actor: InventoryActor, ref: { batchId?: string; operationIds?: string[]; lineIds?: string[] }): Promise<StockOperationType> {
    const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
    if (ref.batchId) {
      const batch = await this.prisma.stockBatch.findFirst({ where: { id: ref.batchId, ...scope }, select: { type: true } });
      if (!batch) throw new NotFoundException('Batch not found');
      return batch.type;
    }
    const op = await this.prisma.stockOperation.findFirst({ where: { ...scope, ...(ref.operationIds?.length ? { id: { in: ref.operationIds } } : { lines: { some: { id: { in: ref.lineIds ?? [] } } } }) }, select: { type: true } });
    if (!op) throw new BadRequestException('Select at least one transfer');
    return op.type;
  }

  async create(actor: InventoryActor, dto: CreateStockBatchDto): Promise<StockBatchDetailDto> {
    await assertOwned(this.prisma, actor, { user: [dto.responsibleId] });
    const isWave = !dto.operationIds?.length;
    if (isWave && !dto.lineIds?.length) throw new BadRequestException('Select at least one transfer');
    const id = await this.prisma.$transaction(async (tx) => {
      const operationIds = isWave ? await this.operations.takeLines(tx, actor, dto.lineIds!) : Array.from(new Set(dto.operationIds));
      const first = await this.checkedTransfers(tx, actor, operationIds);
      const batch = await tx.stockBatch.create({
        data: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          documentNumber: await nextBatchNumber(tx, actor.tenantId, actor.companyId, isWave),
          isWave,
          type: first.type,
          warehouseId: first.warehouseId,
          operationTypeId: first.operationTypeId,
          responsibleId: dto.responsibleId || null,
          scheduledDate: dto.scheduledDate ? new Date(dto.scheduledDate) : null,
          notes: dto.notes?.trim() || null,
          createdById: actor.userId,
        },
      });
      await this.assign(tx, batch, operationIds);
      return batch.id;
    }, { timeout: 20000, maxWait: 10000 });
    await this.log(actor, 'created', id, { isWave });
    return this.get(actor, id);
  }

  async update(actor: InventoryActor, id: string, dto: SaveStockBatchDto): Promise<StockBatchDetailDto> {
    await assertOwned(this.prisma, actor, { user: [dto.responsibleId] });
    await this.prisma.$transaction(async (tx) => {
      const batch = await this.lockOpen(tx, actor, id);
      await tx.stockBatch.update({
        where: { id },
        data: {
          responsibleId: dto.responsibleId === undefined ? undefined : dto.responsibleId || null,
          scheduledDate: dto.scheduledDate === undefined ? undefined : dto.scheduledDate ? new Date(dto.scheduledDate) : null,
          notes: dto.notes === undefined ? undefined : dto.notes?.trim() || null,
        },
      });
      // Odoo assign_batch_user: the transfers of the batch get its responsible
      if (dto.responsibleId !== undefined && (dto.responsibleId || null) !== batch.responsibleId) {
        await tx.stockOperation.updateMany({ where: { batchId: id, status: OPEN }, data: { responsibleId: dto.responsibleId || null } });
      }
    });
    await this.log(actor, 'updated', id, { ...dto });
    return this.get(actor, id);
  }

  async add(actor: InventoryActor, id: string, selection: { operationIds?: string[]; lineIds?: string[] }): Promise<StockBatchDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      const batch = await this.lockOpen(tx, actor, id);
      const operationIds = selection.lineIds ? await this.operations.takeLines(tx, actor, selection.lineIds) : Array.from(new Set(selection.operationIds));
      await this.checkedTransfers(tx, actor, operationIds, batch);
      await this.assign(tx, batch, operationIds);
    }, { timeout: 20000, maxWait: 10000 });
    await this.log(actor, 'transfers_added', id, { ...selection });
    return this.get(actor, id);
  }

  async removeTransfers(actor: InventoryActor, id: string, operationIds: string[]): Promise<StockBatchDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockOpen(tx, actor, id);
      await tx.stockOperation.updateMany({ where: { id: { in: operationIds }, batchId: id, status: OPEN }, data: { batchId: null } });
    });
    await this.log(actor, 'transfers_removed', id, { operationIds });
    return this.get(actor, id);
  }

  async confirm(actor: InventoryActor, id: string): Promise<StockBatchDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      const batch = await this.lockOpen(tx, actor, id);
      if (batch.status !== 'DRAFT') throw new BadRequestException('The batch is already in progress');
      if ((await tx.stockOperation.count({ where: { batchId: id } })) === 0) throw new BadRequestException('Add at least one transfer first');
      await tx.stockBatch.update({ where: { id }, data: { status: 'IN_PROGRESS' } });
    });
    await this.log(actor, 'confirmed', id, {});
    return this.get(actor, id);
  }

  /** Check availability for every transfer that is not ready yet */
  async reserve(actor: InventoryActor, id: string): Promise<StockBatchDetailDto> {
    const drafts = await this.prisma.stockOperation.findMany({ where: { batchId: id, tenantId: actor.tenantId, companyId: actor.companyId, status: 'DRAFT' }, select: { id: true, version: true }, orderBy: [{ isUrgent: 'desc' }, { scheduledDate: 'asc' }] });
    for (const o of drafts) await this.operations.markReady(actor, o.id, o.version);
    return this.get(actor, id);
  }

  /**
   * Validates the transfers one after the other, each in its own transaction: one that cannot be validated (no stock, a lot is
   * missing) does not hold back the rest and is reported with its reason; it stays in the batch to be finished.
   */
  async validate(actor: InventoryActor, id: string, dto: ValidateStockBatchDto): Promise<ValidateStockBatchResult> {
    const batch = await this.prisma.stockBatch.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { status: true } });
    if (!batch) throw new NotFoundException('Batch not found');
    if (batch.status === 'DONE' || batch.status === 'CANCELLED') throw new BadRequestException(`The batch is already ${batch.status.toLowerCase()}`);
    const open = await this.prisma.stockOperation.findMany({ where: { batchId: id, companyId: actor.companyId, status: OPEN }, select: { id: true, documentNumber: true, version: true }, orderBy: [{ isUrgent: 'desc' }, { scheduledDate: 'asc' }, { id: 'asc' }] });
    if (open.length === 0) throw new BadRequestException('The batch has no open transfer');
    const results: ValidateStockBatchResult['results'] = [];
    for (const o of open) {
      try {
        const { backorder } = await this.operations.validate(actor, o.id, { version: o.version, createBackorder: dto.createBackorder, confirmExpired: dto.confirmExpired });
        results.push({ operationId: o.id, documentNumber: o.documentNumber, ok: true, message: null, backorderNumber: backorder?.documentNumber ?? null });
      } catch (err) {
        if (!(err instanceof HttpException)) throw err;
        results.push({ operationId: o.id, documentNumber: o.documentNumber, ok: false, message: err.message, backorderNumber: null });
      }
    }
    await this.prisma.stockBatch.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'IN_PROGRESS' } });
    await this.log(actor, 'validated', id, { done: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length });
    return { batch: await this.get(actor, id), results };
  }

  /** Cancels the grouping only: the open transfers go back to the list and can be handled on their own */
  async cancel(actor: InventoryActor, id: string): Promise<StockBatchDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      await this.lockOpen(tx, actor, id);
      await tx.stockOperation.updateMany({ where: { batchId: id, status: OPEN }, data: { batchId: null } });
      await tx.stockBatch.update({ where: { id }, data: { status: 'CANCELLED' } });
    });
    await this.log(actor, 'cancelled', id, {});
    return this.get(actor, id);
  }

  /** Lines of open transfers that are in no batch or wave yet */
  async waveLines(actor: InventoryActor, q: QueryWaveLinesDto): Promise<WaveCandidateLineDto[]> {
    const term = q.search?.trim();
    const contains = { contains: term, mode: 'insensitive' as const };
    const lines = await this.prisma.stockOperationLine.findMany({
      where: {
        companyId: actor.companyId,
        operation: { tenantId: actor.tenantId, companyId: actor.companyId, type: q.type, status: OPEN, batchId: null, ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}), chainedSuccessors: { none: {} } },
        ...(term ? { OR: [{ product: { name: contains } }, { product: { internalReference: contains } }, { lotNumberSnapshot: contains }, { operation: { documentNumber: contains } }, { operation: { partner: { name: contains } } }] } : {}),
      },
      include: {
        product: { select: { name: true, internalReference: true, category: { select: { name: true } } } },
        uom: { select: { symbol: true } },
        operation: { select: { documentNumber: true, scheduledDate: true, partner: { select: { name: true } }, sourceLocation: { select: { code: true } }, destinationLocation: { select: { code: true } } } },
      },
      orderBy: [{ product: { name: 'asc' } }, { operation: { scheduledDate: 'asc' } }, { id: 'asc' }],
      // shortcut: the first 300 lines, the search narrows them down; page them when a warehouse has more open lines than that
      take: 300,
    });
    const pinned = lines.flatMap((l) => (l.sourceLocationId ? [l.sourceLocationId] : []));
    const codeOf = new Map((await this.prisma.stockLocation.findMany({ where: { id: { in: pinned } }, select: { id: true, code: true } })).map((l) => [l.id, l.code]));
    return lines.map((l) => ({
      lineId: l.id,
      operationId: l.operationId,
      documentNumber: l.operation.documentNumber,
      partnerName: l.operation.partner?.name ?? null,
      scheduledDate: l.operation.scheduledDate.toISOString(),
      productId: l.productId,
      productName: l.product.name,
      productSku: l.product.internalReference,
      categoryName: l.product.category?.name ?? null,
      lotNumber: l.lotNumberSnapshot,
      sourceLocationCode: codeOf.get(l.sourceLocationId ?? '') ?? l.operation.sourceLocation.code,
      destinationLocationCode: l.operation.destinationLocation.code,
      quantity: l.plannedQuantity.toString(),
      uomSymbol: l.uom.symbol,
    }));
  }

  private async lockOpen(tx: Prisma.TransactionClient, actor: InventoryActor, id: string) {
    await tx.$queryRaw`SELECT id FROM mod_inventory_batches WHERE id = ${id} AND "companyId" = ${actor.companyId} FOR UPDATE`;
    const batch = await tx.stockBatch.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!batch) throw new NotFoundException('Batch not found');
    if (batch.status === 'DONE' || batch.status === 'CANCELLED') throw new BadRequestException(`The batch is already ${batch.status.toLowerCase()}`);
    return batch;
  }

  /** A batch is one kind of work in one warehouse: only open transfers of the same kind that are in no other batch */
  private async checkedTransfers(tx: Prisma.TransactionClient, actor: InventoryActor, ids: string[], batch?: { id: string; type: StockOperationType; warehouseId: string | null }) {
    const ops = await tx.stockOperation.findMany({
      where: { id: { in: ids }, tenantId: actor.tenantId, companyId: actor.companyId },
      select: { id: true, documentNumber: true, type: true, status: true, warehouseId: true, operationTypeId: true, batchId: true, batch: { select: { documentNumber: true } } },
    });
    if (ops.length !== ids.length || ops.length === 0) throw new BadRequestException('A selected transfer was not found');
    const like = batch ?? ops[0]!;
    for (const o of ops) {
      if (!BATCH_TYPES.includes(o.type)) throw new BadRequestException('Only receipts, deliveries and internal transfers can be handled together');
      if (o.status !== 'DRAFT' && o.status !== 'READY') throw new BadRequestException(`${o.documentNumber} is already ${o.status.toLowerCase()}`);
      if (o.type !== like.type || o.warehouseId !== like.warehouseId) throw new BadRequestException('Transfers that are handled together must be of the same kind and warehouse');
      if (o.batchId && o.batchId !== batch?.id) throw new BadRequestException(`${o.documentNumber} is already in ${o.batch?.documentNumber}`);
    }
    return { type: like.type, warehouseId: like.warehouseId, operationTypeId: ops.every((o) => o.operationTypeId === ops[0]!.operationTypeId) ? ops[0]!.operationTypeId : null };
  }

  private async assign(tx: Prisma.TransactionClient, batch: { id: string; responsibleId: string | null }, ids: string[]) {
    const { count } = await tx.stockOperation.updateMany({ where: { id: { in: ids }, batchId: null, status: OPEN }, data: { batchId: batch.id, ...(batch.responsibleId ? { responsibleId: batch.responsibleId } : {}) } });
    const already = await tx.stockOperation.count({ where: { id: { in: ids }, batchId: batch.id } });
    if (count !== ids.length && already !== ids.length) throw new BadRequestException('A selected transfer was taken by another batch. Reload and try again.');
  }

  private log(actor: InventoryActor, action: string, entityId: string, payload: Record<string, unknown>) {
    return this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: `inventory.batch.${action}`, entity: 'StockBatch', entityId, payload });
  }
}

function toListDto(b: Prisma.StockBatchGetPayload<{ include: typeof listInclude }>): StockBatchListItemDto {
  return {
    id: b.id,
    documentNumber: b.documentNumber,
    isWave: b.isWave,
    status: b.status,
    type: b.type,
    warehouseId: b.warehouseId,
    warehouseCode: b.warehouse?.code ?? null,
    responsibleId: b.responsibleId,
    responsibleName: b.responsible?.fullName ?? null,
    scheduledDate: b.scheduledDate?.toISOString() ?? null,
    transferCount: b.operations.length,
    doneCount: b.operations.filter((o) => o.status === 'DONE').length,
    readyCount: b.operations.filter((o) => o.status === 'READY').length,
    createdAt: b.createdAt.toISOString(),
  };
}
