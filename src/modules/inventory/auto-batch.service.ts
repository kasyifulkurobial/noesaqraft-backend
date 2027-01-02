import { Injectable, Logger } from '@nestjs/common';
import { Prisma, StockBatchStatus } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { jakartaDay } from '../../common/date-range';
import { nextCompanySequence } from '../../common/sql/company-sequence';

export async function nextBatchNumber(tx: Prisma.TransactionClient, tenantId: string, companyId: string, isWave: boolean): Promise<string> {
  const year = jakartaDay().getUTCFullYear();
  const number = await nextCompanySequence(tx, tenantId, companyId, isWave ? 'STOCK_WAVE' : 'STOCK_BATCH', year);
  return `${isWave ? 'WAVE' : 'BATCH'}/${year}/${String(number).padStart(5, '0')}`;
}

const transferSelect = {
  id: true,
  partnerId: true,
  partner: { select: { addresses: { where: { isPrimary: true }, select: { countryCode: true }, take: 1 } } },
  sourceLocationId: true,
  destinationLocationId: true,
  _count: { select: { lines: true } },
} satisfies Prisma.StockOperationSelect;
type Transfer = Prisma.StockOperationGetPayload<{ select: typeof transferSelect }>;

/** Odoo auto_batch: ready transfers join a draft batch of the same group by themselves. */
@Injectable()
export class AutoBatchService {
  private readonly logger = new Logger(AutoBatchService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Groups the ready transfers of every operation type that asks for it. Runs after the work that made them ready; a failure never fails the caller. */
  async run(tenantId: string, companyId: string): Promise<void> {
    try {
      const wanted = await this.prisma.operationTypeConfig.count({ where: { companyId, autoBatch: true, isActive: true } });
      if (wanted === 0) return;
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`auto-batch:${companyId}`}))`;
        const types = await tx.operationTypeConfig.findMany({ where: { companyId, isActive: true }, orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] });
        for (const type of types.filter((t) => t.autoBatch)) {
          // An operation without its own type follows the first one of its kind and warehouse, as everywhere else
          const isDefault = types.find((t) => t.type === type.type && t.warehouseId === type.warehouseId)?.id === type.id;
          const ready = await tx.stockOperation.findMany({
            where: {
              companyId,
              status: 'READY',
              batchId: null,
              OR: [{ operationTypeId: type.id }, ...(isDefault ? [{ operationTypeId: null, type: type.type, ...(type.warehouseId ? { warehouseId: type.warehouseId } : {}) }] : [])],
            },
            select: transferSelect,
            orderBy: [{ isUrgent: 'desc' }, { scheduledDate: 'asc' }, { id: 'asc' }],
            take: 200,
          });
          if (ready.length === 0) continue;
          const keyOf = (o: Transfer) =>
            [
              type.batchGroupBy.includes('PARTNER') ? o.partnerId : '',
              type.batchGroupBy.includes('COUNTRY') ? o.partner?.addresses[0]?.countryCode : '',
              type.batchGroupBy.includes('SOURCE') ? o.sourceLocationId : '',
              type.batchGroupBy.includes('DESTINATION') ? o.destinationLocationId : '',
            ].join('|');
          const open = (
            await tx.stockBatch.findMany({
              where: { companyId, status: 'DRAFT', isWave: false, operationTypeId: type.id },
              select: { id: true, operations: { select: transferSelect } },
              orderBy: { createdAt: 'asc' },
            })
          )
            .filter((b) => b.operations.length > 0)
            .map((b) => ({ id: b.id, key: keyOf(b.operations[0]!), transfers: b.operations.length, lines: b.operations.reduce((n, o) => n + o._count.lines, 0) }));
          for (const o of ready) {
            const key = keyOf(o);
            const fits = (b: (typeof open)[number]) =>
              b.key === key && (!type.batchMaxTransfers || b.transfers < type.batchMaxTransfers) && (!type.batchMaxLines || b.lines + o._count.lines <= type.batchMaxLines);
            let batch = open.find(fits);
            if (!batch) {
              const created = await tx.stockBatch.create({
                data: { tenantId, companyId, documentNumber: await nextBatchNumber(tx, tenantId, companyId, false), type: type.type, warehouseId: type.warehouseId, operationTypeId: type.id },
                select: { id: true },
              });
              batch = { id: created.id, key, transfers: 0, lines: 0 };
              open.push(batch);
            }
            await tx.stockOperation.update({ where: { id: o.id }, data: { batchId: batch.id } });
            batch.transfers += 1;
            batch.lines += o._count.lines;
          }
        }
      }, { timeout: 20000, maxWait: 10000 });
    } catch (err) {
      this.logger.warn(`Could not group ready transfers: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** A batch follows its transfers: done when all of them are closed and something was moved, cancelled when all were cancelled. */
  async settle(operationId: string): Promise<void> {
    const op = await this.prisma.stockOperation.findUnique({ where: { id: operationId }, select: { batchId: true } });
    if (!op?.batchId) return;
    const statuses = (await this.prisma.stockOperation.findMany({ where: { batchId: op.batchId }, select: { status: true } })).map((o) => o.status);
    if (statuses.some((s) => s === 'DRAFT' || s === 'READY')) return;
    const status: StockBatchStatus = statuses.includes('DONE') ? 'DONE' : 'CANCELLED';
    await this.prisma.stockBatch.updateMany({ where: { id: op.batchId, status: { in: ['DRAFT', 'IN_PROGRESS'] } }, data: { status } });
  }
}
