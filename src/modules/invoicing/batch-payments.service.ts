import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { BatchPaymentDetailDto, BatchPaymentListItemDto, BatchPaymentState, PaginatedResult } from '@nusa-erp/core-manifest';
import { jakartaDay } from '../../common/date-range';
import { documentDateOf } from '../../common/document-date';
import { AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CreateBatchPaymentDto, QueryBatchPaymentsDto, UpdateBatchPaymentDto } from './dto/invoicing.dto';
import { InvoicingRepository, paymentListInclude, paymentStateWhere, toPaymentListDto } from './invoicing.repository';
import { CONCURRENCY_MESSAGE, InvoicingActor, TX_OPTIONS } from './invoices.service';
import { ZERO } from './invoicing.constants';

const listInclude = {
  journal: { select: { code: true, name: true } },
  payments: { where: { status: { not: 'CANCELLED' } }, select: { id: true, amount: true, sentAt: true } },
} satisfies Prisma.BatchPaymentInclude;

type BatchRow = Prisma.BatchPaymentGetPayload<{ include: typeof listInclude }>;
type Header = { direction: 'INBOUND' | 'OUTBOUND'; journalId: string; methodLine: string };

/**
 * Bank payments that are handed to the bank as one list (Odoo Batch Payments). A batch books nothing: its payments are already in the
 * ledger, and its state (new, sent, reconciled) is read from them.
 */
@Injectable()
export class BatchPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: InvoicingRepository,
    private readonly audit: AuditService,
  ) {}

  async list(actor: InvoicingActor, q: QueryBatchPaymentsDto): Promise<PaginatedResult<BatchPaymentListItemDto>> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const accounting = await this.repo.hasAccounting(this.prisma, actor.tenantId);
    const where: Prisma.BatchPaymentWhereInput = {
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      ...(q.direction ? { direction: q.direction } : {}),
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { payments: { some: { partner: { name: { contains: q.search, mode: 'insensitive' } } } } }] } : {}),
      ...(q.state ? { AND: [batchStateWhere(q.state, accounting)] } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.batchPayment.count({ where }),
      this.prisma.batchPayment.findMany({ where, include: listInclude, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * limit, take: limit }),
    ]);
    const paid = await this.repo.paidPaymentIds(this.prisma, actor.tenantId, rows.flatMap((r) => r.payments.map((p) => p.id)));
    return { items: rows.map((r) => toDto(r, paid)), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async get(actor: InvoicingActor, id: string): Promise<BatchPaymentDetailDto> {
    const row = await this.prisma.batchPayment.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { journal: listInclude.journal, createdBy: { select: { fullName: true } }, payments: { include: paymentListInclude, orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }] } },
    });
    if (!row) throw new NotFoundException('Batch payment not found');
    const paid = await this.repo.paidPaymentIds(this.prisma, actor.tenantId, row.payments.map((p) => p.id));
    return {
      ...toDto({ ...row, payments: row.payments.filter((p) => p.status !== 'CANCELLED') }, paid),
      version: row.version,
      createdByName: row.createdBy?.fullName ?? null,
      createdAt: row.createdAt.toISOString(),
      payments: row.payments.map((p) => toPaymentListDto(p, paid)),
    };
  }

  async create(actor: InvoicingActor, dto: CreateBatchPaymentDto): Promise<BatchPaymentDetailDto> {
    const date = dto.date ? documentDateOf(dto.date, 'batch date') : jakartaDay();
    const id = await this.saving(dto.name, () =>
      this.prisma.$transaction(async (tx) => {
        await this.assertJournal(tx, actor, dto);
        const name = dto.name?.trim() || (await this.repo.generateNumber(tx, actor.tenantId, actor.companyId, `BATCH_${dto.direction}`, dto.direction === 'INBOUND' ? 'BATCH/IN' : 'BATCH/OUT', date));
        const batch = await tx.batchPayment.create({
          data: { tenantId: actor.tenantId, companyId: actor.companyId, name, direction: dto.direction, journalId: dto.journalId, methodLine: dto.methodLine, date, createdById: actor.userId },
        });
        await this.addPayments(tx, actor, batch.id, dto, dto.paymentIds);
        await this.logIn(tx, actor, 'invoicing.batch.created', batch.id, { name, payments: dto.paymentIds.length });
        return batch.id;
      }, TX_OPTIONS),
    );
    return this.get(actor, id);
  }

  /** One batch for bank payments just made together; those already in a batch (a repeated request) give that batch back */
  async createFor(actor: InvoicingActor, paymentIds: string[]): Promise<{ id: string; name: string } | null> {
    const payments = await this.prisma.payment.findMany({ where: { id: { in: paymentIds }, companyId: actor.companyId, journal: { type: 'BANK' } }, include: { batch: { select: { id: true, name: true } } } });
    const made = payments.find((p) => p.batch)?.batch;
    const first = payments[0];
    if (made || !first?.methodLine) return made ?? null;
    const batch = await this.create(actor, { direction: first.direction, journalId: first.journalId, methodLine: first.methodLine, date: first.paymentDate.toISOString(), paymentIds: payments.map((p) => p.id) });
    return { id: batch.id, name: batch.name };
  }

  async update(actor: InvoicingActor, id: string, dto: UpdateBatchPaymentDto): Promise<BatchPaymentDetailDto> {
    const date = dto.date ? documentDateOf(dto.date, 'batch date') : undefined;
    await this.saving(dto.name, () =>
      this.prisma.$transaction(async (tx) => {
        const batch = await this.lock(tx, actor, id, dto.version);
        if (batch.payments.some((p) => p.status !== 'CANCELLED' && p.sentAt)) throw new BadRequestException('A batch that was sent to the bank cannot be changed. Take it back first.');
        const header: Header = { direction: batch.direction, journalId: dto.journalId ?? batch.journalId, methodLine: dto.methodLine ?? batch.methodLine };
        await this.assertJournal(tx, actor, header);
        const current = batch.payments.filter((p) => p.status !== 'CANCELLED').map((p) => p.id);
        const wanted = dto.paymentIds ?? current;
        const headerChanged = header.journalId !== batch.journalId || header.methodLine !== batch.methodLine;
        // All of one journal and method: after changing either, the payments that stay are checked again
        await tx.payment.updateMany({ where: { batchId: id, status: { not: 'CANCELLED' }, ...(headerChanged ? {} : { id: { notIn: wanted } }) }, data: { batchId: null } });
        await this.addPayments(tx, actor, id, header, headerChanged ? wanted : wanted.filter((p) => !current.includes(p)));
        await tx.batchPayment.update({ where: { id }, data: { journalId: header.journalId, methodLine: header.methodLine, date, name: dto.name?.trim() || undefined, version: { increment: 1 } } });
        await this.logIn(tx, actor, 'invoicing.batch.updated', id, { name: batch.name, payments: wanted.length });
      }, TX_OPTIONS),
    );
    return this.get(actor, id);
  }

  /** Validate: the list goes to the bank, so its payments are sent. `sent` false takes it back while the bank has confirmed none. */
  async setSent(actor: InvoicingActor, id: string, version: number, sent: boolean): Promise<BatchPaymentDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      const batch = await this.lock(tx, actor, id, version);
      const active = batch.payments.filter((p) => p.status !== 'CANCELLED');
      if (active.length === 0) throw new BadRequestException('Add at least one payment to the batch first');
      if (sent === active.every((p) => p.sentAt)) throw new ConflictException(sent ? 'This batch was already sent' : 'This batch was not sent yet');
      if (!sent && (await tx.bankReconciliationMatch.count({ where: { status: 'ACTIVE', entryLine: { entry: { payment: { batchId: id } } } } })) > 0) {
        throw new BadRequestException('A payment of this batch is already matched with a bank statement line');
      }
      await tx.payment.updateMany({ where: { id: { in: active.map((p) => p.id) } }, data: { sentAt: sent ? new Date() : null } });
      await tx.batchPayment.update({ where: { id }, data: { version: { increment: 1 } } });
      await this.logIn(tx, actor, sent ? 'invoicing.batch.sent' : 'invoicing.batch.taken_back', id, { name: batch.name, payments: active.length });
    }, TX_OPTIONS);
    return this.get(actor, id);
  }

  /** Only the list goes: its payments stay as they are, in no batch */
  async remove(actor: InvoicingActor, id: string): Promise<{ id: string; deleted: true }> {
    await this.prisma.$transaction(async (tx) => {
      const batch = await this.lock(tx, actor, id);
      await tx.batchPayment.delete({ where: { id } });
      await this.logIn(tx, actor, 'invoicing.batch.deleted', id, { name: batch.name, payments: batch.payments.map((p) => p.paymentNumber) });
    }, TX_OPTIONS);
    return { id, deleted: true };
  }

  private async lock(tx: Prisma.TransactionClient, actor: InvoicingActor, id: string, version?: number) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM mod_invoicing_batch_payments WHERE id = ${id} AND "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId} FOR UPDATE`;
    if (rows.length === 0) throw new NotFoundException('Batch payment not found');
    const batch = await tx.batchPayment.findUniqueOrThrow({ where: { id }, include: { payments: { select: { id: true, paymentNumber: true, status: true, sentAt: true } } } });
    if (version !== undefined && batch.version !== version) throw new ConflictException(CONCURRENCY_MESSAGE);
    return batch;
  }

  private async assertJournal(tx: Prisma.TransactionClient, actor: InvoicingActor, h: Header): Promise<void> {
    const journal = await tx.financialJournal.findFirst({ where: { id: h.journalId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, type: 'BANK' } });
    if (!journal) throw new BadRequestException('A batch payment needs an active bank journal of this company');
    if (!(h.direction === 'INBOUND' ? journal.inboundMethods : journal.outboundMethods).includes(h.methodLine)) {
      throw new BadRequestException(`Journal ${journal.code} has no payment method "${h.methodLine}" for ${h.direction === 'INBOUND' ? 'incoming' : 'outgoing'} payments`);
    }
  }

  /** The conditional update claims each payment, so two batches made at the same time cannot both take one */
  private async addPayments(tx: Prisma.TransactionClient, actor: InvoicingActor, batchId: string, h: Header, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const res = await tx.payment.updateMany({
      where: { id: { in: ids }, tenantId: actor.tenantId, companyId: actor.companyId, status: 'POSTED', batchId: null, sentAt: null, direction: h.direction, journalId: h.journalId, methodLine: h.methodLine },
      data: { batchId },
    });
    if (res.count !== ids.length) {
      throw new BadRequestException('Every payment of a batch must be confirmed, not sent yet, in no other batch, and use the same bank, direction and payment method');
    }
  }

  private async saving<T>(name: string | undefined, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(`The batch reference "${name?.trim() ?? ''}" is already used`);
      throw err;
    }
  }

  private async logIn(tx: Prisma.TransactionClient, actor: InvoicingActor, action: string, entityId: string, payload: Record<string, unknown>) {
    await this.audit.logIn(tx, { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'BatchPayment', entityId, payload });
  }
}

const ACTIVE = { status: { not: 'CANCELLED' as const } };

/** The same rules as `stateOf`, for the list filter */
function batchStateWhere(state: BatchPaymentState | 'OPEN', accounting: boolean): Prisma.BatchPaymentWhereInput {
  const allSent: Prisma.BatchPaymentWhereInput = { payments: { some: ACTIVE, none: { ...ACTIVE, sentAt: null } } };
  const reconciled: Prisma.BatchPaymentWhereInput = { AND: [allSent, { payments: { none: { ...ACTIVE, NOT: paymentStateWhere('PAID', accounting) } } }] };
  if (state === 'NEW') return { NOT: allSent };
  if (state === 'RECONCILED') return reconciled;
  return state === 'SENT' ? { AND: [allSent, { NOT: reconciled }] } : { NOT: reconciled };
}

function stateOf(payments: Array<{ id: string; sentAt: Date | null }>, paid: Set<string>): BatchPaymentState {
  if (payments.length === 0 || payments.some((p) => !p.sentAt)) return 'NEW';
  return payments.every((p) => paid.has(p.id)) ? 'RECONCILED' : 'SENT';
}

function toDto(b: Omit<BatchRow, 'payments'> & { payments: Array<{ id: string; amount: Prisma.Decimal; sentAt: Date | null }> }, paid: Set<string>): BatchPaymentListItemDto {
  return {
    id: b.id,
    name: b.name,
    direction: b.direction,
    journalId: b.journalId,
    journalCode: b.journal.code,
    journalName: b.journal.name,
    methodLine: b.methodLine,
    date: b.date.toISOString(),
    paymentCount: b.payments.length,
    amount: b.payments.reduce((s, p) => s.add(p.amount), ZERO).toFixed(2),
    state: stateOf(b.payments, paid),
  };
}
