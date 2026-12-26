import { PAYMENT_JOURNAL_TYPES } from '../../common/journal-settings';
import { createHash } from 'node:crypto';
import { jakartaDay } from '../../common/date-range';
import { documentDateOf } from '../../common/document-date';
import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { DocumentAllocation, Prisma, FinancialJournal, Invoice, Payment } from '@prisma/client';
import { taxPostings } from '../../core/taxes/tax-distribution';
import type { BulkPaymentResult, PaginatedResult, PaymentDetailDto, PaymentListItemDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { InvoicingRepository } from './invoicing.repository';
import { LedgerService } from './ledger.service';
import { CONCURRENCY_MESSAGE, InvoicesService, InvoicingActor, TX_OPTIONS } from './invoices.service';
import { DOCUMENT_TYPES, formatIdr, isControlRole, money, sum } from './invoicing.constants';
import { AuditService } from '../../core/audit/audit.service';
import { BulkPaymentDto, CancelPaymentDto, QueryPaymentsDto, RefundPaymentDto, RegisterPaymentDto, UpdateDraftPaymentDto } from './dto/invoicing.dto';

/** Supports a single company currency (IDR). */
const PAYMENT_CURRENCY = 'IDR';

/** What a payment request asks for, as a hash: a retry repeats it exactly, so another request under the same key is a mistake */
function fingerprint(kind: 'payment' | 'refund', parts: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify({ kind, ...parts })).digest('hex');
}

/** A payment made before the hash existed has none: its replay is answered as before */
function assertSameRequest(stored: string | null, hash: string): void {
  if (stored && stored !== hash) throw new ConflictException(KEY_REUSED_MESSAGE);
}

const KEY_REUSED_MESSAGE = 'This idempotency key was already used for a different payment request. Use a new key for a new payment.';

/** The journal's payment method for this direction: the one asked for, otherwise the first */
function methodOf(journal: FinancialJournal, direction: 'INBOUND' | 'OUTBOUND', wanted?: string): string {
  const lines = direction === 'INBOUND' ? journal.inboundMethods : journal.outboundMethods;
  const found = wanted ? lines.find((l) => l === wanted) : lines[0];
  if (!found) throw new BadRequestException(`Journal ${journal.code} has no ${wanted ? `payment method "${wanted}"` : 'payment method'} for ${direction === 'INBOUND' ? 'incoming' : 'outgoing'} payments`);
  return found;
}

type PaymentRequest = Omit<RegisterPaymentDto, 'idempotencyKey' | 'draft'>;

/** What a payment that goes back to draft will register again: its own fields, and the documents it paid when it was posted or cancelled */
function requestOf(p: Payment & { allocations: DocumentAllocation[] }): PaymentRequest {
  const stored = p.draftRequest as unknown as PaymentRequest | null;
  // An advance, or a draft that was cancelled: nothing was applied since, so the request says it all
  if (stored && p.allocations.length === 0) return stored;
  // Cancelling a payment releases its documents in the same transaction; what was taken off before that stays off
  const cancelling = (p.cancelledAt?.getTime() ?? 0) - TX_OPTIONS.timeout;
  const applied = new Map<string, Prisma.Decimal>();
  for (const a of p.allocations) {
    if (p.status === 'POSTED' ? a.status === 'ACTIVE' : a.updatedAt.getTime() >= cancelling) applied.set(a.invoiceId, a.amount.add(applied.get(a.invoiceId) ?? 0));
  }
  const allocated = sum([...applied.values()]);
  const settled = stored?.differenceHandling && stored.differenceHandling !== 'OPEN' && allocated.eq(sum((stored.allocations ?? []).map((a) => money(a.amount)))) ? stored : null;
  if (!settled && (p.writtenOffAmount.gt(0) || p.amount.lt(allocated))) {
    throw new BadRequestException('How this payment settled its difference is not known any more. Cancel it and register a new payment instead.');
  }
  if (applied.size === 0 && (p.partnerType === 'CUSTOMER') !== (p.direction === 'INBOUND')) {
    throw new BadRequestException('This payment gave money back for documents it no longer belongs to. Cancel it and register a new payment instead.');
  }
  return {
    journalId: p.journalId,
    method: p.method as PaymentRequest['method'],
    methodLine: p.methodLine ?? undefined,
    paymentDate: p.paymentDate.toISOString(),
    reference: p.reference ?? undefined,
    partnerBankAccountId: p.partnerBankAccountId ?? undefined,
    partnerId: p.partnerId,
    partnerType: p.partnerType as PaymentRequest['partnerType'],
    ...(applied.size > 0 && p.amount.eq(allocated) ? {} : { amount: Number(p.amount) }),
    allocations: [...applied].map(([invoiceId, amount]) => ({ invoiceId, amount: Number(amount) })),
    ...(settled ? { differenceHandling: settled.differenceHandling, writeoffAccountId: settled.writeoffAccountId, writeoffLabel: settled.writeoffLabel } : {}),
  };
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: InvoicingRepository,
    private readonly ledger: LedgerService,
    private readonly invoices: InvoicesService,
    private readonly audit: AuditService,
  ) {}

  async get(actor: InvoicingActor, id: string): Promise<PaymentDetailDto> {
    const p = await this.repo.findPayment(this.prisma, actor.tenantId, actor.companyId, id);
    if (!p) throw new NotFoundException('Payment not found');
    return p;
  }

  list(actor: InvoicingActor, q: QueryPaymentsDto): Promise<PaginatedResult<PaymentListItemDto>> {
    return this.repo.findPayments(actor.tenantId, actor.companyId, q);
  }

  /**
   * Register and post a payment (Odoo Register Payment / Payments > New). It settles the documents it is allocated to, all of one
   * partner. An amount above the allocations leaves the rest open as a credit of the partner (Odoo "Keep open"): it sits on the
   * receivable (or payable) account with the partner, like the unreconciled line of an Odoo payment, and is applied to a document
   * later with `InvoicesService.applyCredit` (an allocation, no entry). A payment without any document is an advance payment.
   *
   * With `draft` the request goes through the same checks and is only kept; `confirm` registers it later.
   */
  async register(actor: InvoicingActor, dto: RegisterPaymentDto): Promise<PaymentDetailDto> {
    const hash = fingerprint('payment', {
      journalId: dto.journalId,
      method: dto.method,
      // Only when sent, so that requests made before it existed keep their fingerprint
      ...(dto.methodLine ? { methodLine: dto.methodLine } : {}),
      ...(dto.partnerBankAccountId ? { partnerBankAccountId: dto.partnerBankAccountId } : {}),
      ...(dto.draft ? { draft: true } : {}),
      paymentDate: dto.paymentDate ?? null,
      reference: dto.reference?.trim() || null,
      amount: dto.amount === undefined ? null : money(dto.amount).toFixed(2),
      partnerId: dto.partnerId ?? null,
      partnerType: dto.partnerType ?? null,
      differenceHandling: dto.differenceHandling ?? 'OPEN',
      writeoffAccountId: dto.writeoffAccountId ?? null,
      writeoffLabel: dto.writeoffLabel?.trim() || null,
      allocations: (dto.allocations ?? []).map((a) => [a.invoiceId, money(a.amount).toFixed(2)]).sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    });
    const replay = await this.byKey(actor, dto.idempotencyKey, hash);
    if (replay) return replay;
    return this.write(actor, dto, hash);
  }

  /** Change a draft: the whole request again */
  async updateDraft(actor: InvoicingActor, id: string, dto: UpdateDraftPaymentDto): Promise<PaymentDetailDto> {
    return this.write(actor, { ...dto, draft: true }, null, { id, version: dto.version });
  }

  /** Register a draft: everything is checked again, as the documents may have been paid or cancelled since */
  async confirm(actor: InvoicingActor, id: string, version: number): Promise<PaymentDetailDto> {
    const draft = await this.prisma.payment.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { status: true, draftRequest: true, idempotencyKey: true } });
    if (!draft) throw new NotFoundException('Payment not found');
    if (draft.status !== 'DRAFT' || !draft.draftRequest) throw new ConflictException('Only a draft payment can be confirmed');
    const request = draft.draftRequest as unknown as PaymentRequest;
    return this.write(actor, { ...request, idempotencyKey: draft.idempotencyKey, draft: false }, null, { id, version });
  }

  /** A draft that was never confirmed booked nothing, so it is simply removed */
  async deleteDraft(actor: InvoicingActor, id: string): Promise<{ id: string; deleted: true }> {
    await this.prisma.$transaction(async (tx) => {
      const draft = await tx.payment.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { status: true, amount: true, partnerId: true, paymentNumber: true } });
      if (!draft) throw new NotFoundException('Payment not found');
      if (draft.status === 'DRAFT' && draft.paymentNumber) throw new BadRequestException(`${draft.paymentNumber} was confirmed before and has journal entries. Cancel it instead of deleting it.`);
      const res = await tx.payment.deleteMany({ where: { id, companyId: actor.companyId, status: 'DRAFT', paymentNumber: null } });
      if (res.count === 0) throw new BadRequestException('Only a draft payment can be deleted. Cancel a confirmed payment instead.');
      await this.logIn(tx, actor, 'invoicing.payment.draft_deleted', id, { amount: draft.amount.toFixed(2), partnerId: draft.partnerId });
    }, TX_OPTIONS);
    return { id, deleted: true };
  }

  /** Handed to the bank by hand, or not after all. A payment in a batch follows the batch. */
  async setSent(actor: InvoicingActor, id: string, sent: boolean): Promise<PaymentDetailDto> {
    const res = await this.prisma.payment.updateMany({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId, status: 'POSTED', batchId: null, journal: { type: { not: 'CASH' } } },
      data: { sentAt: sent ? new Date() : null },
    });
    if (res.count === 0) throw new BadRequestException('Only a confirmed bank payment that is in no batch can be marked as sent');
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: sent ? 'invoicing.payment.sent' : 'invoicing.payment.unsent', entity: 'Payment', entityId: id, payload: {} });
    return this.get(actor, id);
  }

  /**
   * Pay what is due on several documents: one payment per partner (or per document). Every payment is its own transaction with a key
   * made from the request's key, so one that fails does not undo the others and sending the request again only makes the missing ones.
   */
  async registerMany(actor: InvoicingActor, dto: BulkPaymentDto): Promise<Omit<BulkPaymentResult, 'batch'>> {
    const docs = await this.prisma.invoice.findMany({
      where: { id: { in: dto.invoiceIds }, tenantId: actor.tenantId, companyId: actor.companyId },
      select: { id: true, partnerId: true, partnerNameSnapshot: true, documentNumber: true, documentType: true, totalAmount: true, amountPaid: true, partnerBankAccountId: true },
      orderBy: [{ partnerNameSnapshot: 'asc' }, { invoiceDate: 'asc' }],
    });
    if (docs.length !== dto.invoiceIds.length) throw new BadRequestException('Document not found or belongs to another company');
    if (new Set(docs.map((d) => DOCUMENT_TYPES[d.documentType].settlementDirection)).size > 1) throw new BadRequestException('Select only documents we pay, or only documents we are paid for');
    const journal = await this.prisma.financialJournal.findFirst({ where: { id: dto.journalId, companyId: actor.companyId }, select: { type: true } });

    const groups = new Map<string, typeof docs>();
    for (const d of docs) {
      const key = dto.groupByPartner === false ? d.id : d.partnerId;
      groups.set(key, [...(groups.get(key) ?? []), d]);
    }
    const result: Omit<BulkPaymentResult, 'batch'> = { payments: [], failed: [] };
    for (const [key, group] of groups) {
      try {
        // On a repeated request the documents are paid already: the first answer comes back by its key
        const idempotencyKey = `${dto.idempotencyKey}-${key}`;
        const done = await this.prisma.payment.findUnique({ where: { companyId_idempotencyKey: { companyId: actor.companyId, idempotencyKey } }, select: { id: true } });
        const accounts = new Set(group.map((d) => d.partnerBankAccountId));
        const [account] = accounts;
        const payment = done
          ? await this.get(actor, done.id)
          : await this.register(actor, {
              idempotencyKey,
              journalId: dto.journalId,
              method: dto.method,
              methodLine: dto.methodLine,
              paymentDate: dto.paymentDate,
              reference: dto.reference?.trim() || group.map((d) => d.documentNumber).join(', ').slice(0, 255),
              // Documents that name different accounts leave the choice to whoever sends the payment
              ...(accounts.size === 1 && account && journal?.type !== 'CASH' ? { partnerBankAccountId: account } : {}),
              allocations: group.map((d) => ({ invoiceId: d.id, amount: Number(d.totalAmount.sub(d.amountPaid)) })),
            });
        result.payments.push({ id: payment.id, paymentNumber: payment.paymentNumber, partnerName: payment.partnerName, amount: payment.amount });
      } catch (err) {
        if (!(err instanceof HttpException)) throw err;
        result.failed.push({ partnerName: group[0]!.partnerNameSnapshot, documents: group.map((d) => d.documentNumber ?? 'draft'), message: err.message });
      }
    }
    return result;
  }

  private async write(actor: InvoicingActor, dto: RegisterPaymentDto, hash: string | null, draft?: { id: string; version: number }): Promise<PaymentDetailDto> {
    if (dto.paymentDate) documentDateOf(dto.paymentDate, 'payment date');
    const allocationInputs = dto.allocations ?? [];
    const ids = allocationInputs.map((a) => a.invoiceId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Each document can be allocated only once per payment');
    if (ids.length === 0 && dto.amount === undefined) throw new BadRequestException('A payment needs documents to allocate to, or an amount');
    if (ids.length === 0 && (!dto.partnerId || !dto.partnerType)) throw new BadRequestException('A payment without documents needs the partner and whether it is a customer or a vendor');
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);

    let paymentId: string;
    try {
      paymentId = await this.prisma.$transaction(async (tx) => {
        const journal = await tx.financialJournal.findFirst({
          where: { id: dto.journalId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, type: { in: PAYMENT_JOURNAL_TYPES } },
        });
        if (!journal?.defaultAccountId) throw new BadRequestException('The payment journal must be an active cash, bank or credit card journal of this company');

        if ((await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, ids)) !== ids.length) {
          throw new BadRequestException('Document not found or belongs to another company');
        }
        let numbered: string | null = null;
        if (draft) {
          const rows = await tx.$queryRaw<Array<{ status: string; version: number; paymentNumber: string | null }>>`
            SELECT status::text AS status, version, "paymentNumber" FROM mod_invoicing_payments WHERE id = ${draft.id} AND "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId} FOR UPDATE`;
          if (!rows[0]) throw new NotFoundException('Payment not found');
          if (rows[0].status !== 'DRAFT') throw new ConflictException('This payment is not a draft any more');
          if (rows[0].version !== draft.version) throw new ConflictException(CONCURRENCY_MESSAGE);
          numbered = rows[0].paymentNumber;
        } else {
          // A concurrent retry with the same key may have committed while this request waited on the lock
          const duplicate = await tx.payment.findUnique({
            where: { companyId_idempotencyKey: { companyId: actor.companyId, idempotencyKey: dto.idempotencyKey } },
            select: { id: true, requestHash: true },
          });
          if (duplicate) {
            assertSameRequest(duplicate.requestHash, hash!);
            return duplicate.id;
          }
        }
        const docs = ids.length > 0 ? await tx.invoice.findMany({ where: { id: { in: ids } } }) : [];
        let partner: { id: string; name: string };
        let meta: { side: 'CUSTOMER' | 'VENDOR'; settlementDirection: 'INBOUND' | 'OUTBOUND' };
        if (docs.length > 0) {
          const first = docs[0]!;
          meta = DOCUMENT_TYPES[first.documentType];
          partner = { id: first.partnerId, name: first.partnerNameSnapshot };
          if (dto.partnerId && dto.partnerId !== first.partnerId) throw new BadRequestException('The documents belong to another partner');
        } else {
          // An advance payment: customers pay us, we pay vendors
          const contact = await tx.contact.findFirst({ where: { id: dto.partnerId!, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true, name: true, isCustomer: true, isVendor: true } });
          if (!contact) throw new BadRequestException('Partner not found');
          if (dto.partnerType === 'CUSTOMER' ? !contact.isCustomer : !contact.isVendor) {
            throw new BadRequestException(`${contact.name} is not a ${dto.partnerType === 'CUSTOMER' ? 'customer' : 'vendor'}`);
          }
          meta = { side: dto.partnerType!, settlementDirection: dto.partnerType === 'CUSTOMER' ? 'INBOUND' : 'OUTBOUND' };
          partner = { id: contact.id, name: contact.name };
        }

        const allocations = allocationInputs.map((a) => {
          const doc = docs.find((d) => d.id === a.invoiceId)!;
          const label = doc.documentNumber ?? 'draft';
          if (doc.status !== 'POSTED') throw new BadRequestException(`Document ${label} is not posted or is cancelled`);
          if (doc.paymentBlocked) throw new BadRequestException(`Payment of ${label} is on hold. Release it on the bill first.`);
          if (doc.partnerId !== partner.id) throw new BadRequestException('All documents in one payment must belong to the same partner');
          const docMeta = DOCUMENT_TYPES[doc.documentType];
          if (docMeta.side !== meta.side || docMeta.settlementDirection !== meta.settlementDirection) {
            throw new BadRequestException('Documents with different payment directions cannot be combined in one payment');
          }
          if (doc.currencyCode !== PAYMENT_CURRENCY) throw new BadRequestException('The document currency is not supported for this payment');
          const amount = money(a.amount);
          const due = doc.totalAmount.sub(doc.amountPaid);
          if (amount.gt(due)) {
            throw new BadRequestException(`The allocation ${formatIdr(amount)} exceeds the amount due on ${label} of ${formatIdr(due)}`);
          }
          return { doc, amount };
        });
        const allocated = sum(allocations.map((a) => a.amount));
        const total = dto.amount !== undefined ? money(dto.amount) : allocated;
        // Payment difference handling (Odoo): "Keep open" leaves an overpayment as a credit; "Mark as fully paid" posts the
        // difference, short or over, to the difference account so that the documents are paid in full
        const difference = total.sub(allocated);
        const writeOff = dto.differenceHandling === 'WRITE_OFF' && !difference.isZero();
        let writeoffAccountId: string | null = null;
        if (writeOff) {
          if (allocations.length === 0) throw new BadRequestException('A difference can only be written off against documents');
          if (!dto.writeoffAccountId) throw new BadRequestException('Choose the difference account to write the difference off to');
          const account = await tx.financialAccount.findFirst({ where: { id: dto.writeoffAccountId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true } });
          if (!account) throw new BadRequestException('The difference account was not found or is inactive');
          if (isControlRole(account.role)) throw new BadRequestException('The difference cannot be written off to a receivable or payable account');
          writeoffAccountId = account.id;
        } else if (dto.differenceHandling !== 'EARLY_DISCOUNT' && total.lt(allocated)) {
          throw new BadRequestException(`The amount ${formatIdr(total)} is less than the documents it is allocated to (${formatIdr(allocated)}). Mark the difference as written off, or allocate less.`);
        }
        const paymentDate = dto.paymentDate ? new Date(dto.paymentDate) : jakartaDay();
        // Early payment discount (Odoo): the documents are paid in full with less money, the server books the difference
        const early = dto.differenceHandling === 'EARLY_DISCOUNT';
        const discounted = early
          ? allocations.filter((a) => a.doc.earlyDiscountDate && a.doc.earlyDiscountAmount && a.doc.amountPaid.isZero() && a.amount.eq(a.doc.totalAmount) && jakartaDay(paymentDate) <= jakartaDay(a.doc.earlyDiscountDate))
          : [];
        if (early) {
          if (!discounted.length) throw new BadRequestException('No document of this payment has an early payment discount available on that date (it must be unpaid and paid in full)');
          const expected = allocated.sub(sum(discounted.map((a) => a.doc.earlyDiscountAmount!)));
          if (!total.eq(expected)) throw new BadRequestException(`With the early payment discount the amount is ${formatIdr(expected)}`);
        }
        // "Keep open": what is not allocated stays on the partner as a credit to apply later
        const remainder = writeOff || early ? new Prisma.Decimal(0) : difference;
        const direction = meta.settlementDirection;
        const methodLine = methodOf(journal, direction, dto.methodLine);
        if (dto.partnerBankAccountId) {
          if (direction !== 'OUTBOUND' || journal.type === 'CASH') throw new BadRequestException('A bank account to pay to is only for outgoing bank payments');
          const account = await tx.contactBankAccount.count({ where: { id: dto.partnerBankAccountId, contactId: partner.id, companyId: actor.companyId } });
          if (!account) throw new BadRequestException(`The bank account does not belong to ${partner.name}`);
        }
        const header = {
          direction,
          partnerType: meta.side,
          partnerId: partner.id,
          journalId: journal.id,
          method: dto.method,
          methodLine,
          paymentDate,
          amount: total,
          reference: dto.reference?.trim() || null,
          partnerBankAccountId: dto.partnerBankAccountId ?? null,
        };
        const identity = { tenantId: actor.tenantId, companyId: actor.companyId, idempotencyKey: dto.idempotencyKey, requestHash: hash, createdById: actor.userId };
        const { idempotencyKey: _key, draft: _draft, version: _version, ...request } = dto as RegisterPaymentDto & { version?: number };
        // The day it is confirmed is not the day it was drafted: the date is part of what is kept
        const draftRequest = { ...request, methodLine, paymentDate: paymentDate.toISOString() } as unknown as Prisma.InputJsonValue;
        if (dto.draft) {
          const data = { ...header, draftRequest };
          const saved = draft
            ? await tx.payment.update({ where: { id: draft.id }, data: { ...data, version: { increment: 1 } } })
            : await tx.payment.create({ data: { ...identity, ...data, status: 'DRAFT' } });
          await this.logIn(tx, actor, draft ? 'invoicing.payment.draft_updated' : 'invoicing.payment.drafted', saved.id, { amount: total.toFixed(2), documents: ids });
          return saved.id;
        }
        const paymentNumber = await this.paymentNumber(tx, actor, journal, direction, paymentDate, numbered);

        const posted = {
          ...header,
          draftRequest,
          paymentNumber,
          writtenOffAmount: writeOff && difference.gt(0) ? difference : new Prisma.Decimal(0),
          allocations: {
            create: allocations.map((a) => ({ tenantId: actor.tenantId, companyId: actor.companyId, invoiceId: a.doc.id, amount: a.amount })),
          },
        };
        const payment = draft
          ? await tx.payment.update({ where: { id: draft.id }, data: { ...posted, status: 'POSTED', postedAt: new Date(), version: { increment: 1 } } })
          : await tx.payment.create({ data: { ...identity, ...posted } });
        for (const a of allocations) await this.invoices.adjustPaid(tx, a.doc.id, a.amount, { userId: actor.userId, date: paymentDate });

        // Inbound: cash/bank up, receivable (or payable refund) down. Outbound is the mirror.
        const partnerAccount = await this.ledger.accountByRole(tx, actor.companyId, meta.side === 'CUSTOMER' ? 'RECEIVABLE' : 'PAYABLE');
        const inbound = direction === 'INBOUND';
        const discountLines = await this.earlyDiscountLines(tx, actor.companyId, meta.side, inbound, discounted.map((a) => a.doc));
        // A payment that went back to draft was posted before: every posting has a key of its own
        const before = numbered ? await tx.journalEntry.count({ where: { paymentId: payment.id, reversalOfId: null } }) : 0;
        await this.ledger.post(tx, {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          journalId: journal.id,
          sourceKey: `payment:${payment.id}:post${before ? `:${before + 1}` : ''}`,
          date: paymentDate,
          reference: `${paymentNumber} · ${partner.name}`,
          paymentId: payment.id,
          createdById: actor.userId,
          lines: [
            { accountId: journal.defaultAccountId, partnerId: partner.id, label: `Pembayaran ${paymentNumber}`, ...(inbound ? { debit: total } : { credit: total }) },
            ...allocations.map((a) => ({
              accountId: partnerAccount.id,
              partnerId: partner.id,
              label: `Pelunasan ${a.doc.documentNumber}`,
              ...(inbound ? { credit: a.amount } : { debit: a.amount }),
            })),
            ...discountLines.map((l) => ({ ...l, partnerId: partner.id })),
            ...(writeOff && writeoffAccountId
              ? [{
                  accountId: writeoffAccountId,
                  partnerId: partner.id,
                  label: dto.writeoffLabel?.trim() || `Selisih pembayaran ${paymentNumber}`,
                  // Inbound: more cash than the documents is a gain (credit), less is a loss (debit); outbound is the mirror
                  ...((inbound ? difference.gt(0) : difference.lt(0)) ? { credit: difference.abs() } : { debit: difference.abs() }),
                }]
              : []),
            ...(remainder.gt(0)
              ? [{
                  accountId: partnerAccount.id,
                  partnerId: partner.id,
                  label: allocations.length > 0 ? `Kelebihan bayar ${paymentNumber}` : `Uang muka ${paymentNumber}`,
                  ...(inbound ? { credit: remainder } : { debit: remainder }),
                }]
              : []),
          ],
        });
        // The trace is written in the same transaction: money moved, so the record of who moved it cannot be lost to a failed insert
        await this.logIn(tx, actor, 'invoicing.payment.registered', payment.id, {
          paymentNumber,
          amount: total.toFixed(2),
          documents: ids,
          differenceHandling: early ? 'EARLY_DISCOUNT' : writeOff ? 'WRITE_OFF' : 'KEEP_OPEN',
          earlyDiscountDocuments: discounted.map((a) => a.doc.documentNumber),
          writtenOffAmount: payment.writtenOffAmount.toFixed(2),
          writeoffAccountId,
          unallocatedAmount: remainder.toFixed(2),
        });
        return payment.id;
      }, TX_OPTIONS);
    } catch (err) {
      // Same idempotency key submitted concurrently: return the payment that won
      if (hash && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.byKey(actor, dto.idempotencyKey, hash);
        if (existing) return existing;
      }
      throw err;
    }

    return this.get(actor, paymentId);
  }

  /**
   * Journal items of an early payment discount (Odoo cash discount write-off). "On early payment" also takes back the tax share
   * from the tax accounts; the other computations book the whole discount on the cash discount account.
   */
  private async earlyDiscountLines(tx: Prisma.TransactionClient, companyId: string, side: 'CUSTOMER' | 'VENDOR', inbound: boolean, docs: Invoice[]) {
    const lines: Array<{ accountId: string; label: string; debit?: Prisma.Decimal; credit?: Prisma.Decimal }> = [];
    const entry = (accountId: string, label: string, amount: Prisma.Decimal) => {
      // Money received short is a debit, money paid short a credit
      if (!amount.isZero()) lines.push({ accountId, label, ...(inbound ? { debit: amount } : { credit: amount }) });
    };
    for (const doc of docs) {
      let base = doc.earlyDiscountAmount!;
      if (doc.earlyDiscountComputation === 'included' && !doc.taxTotal.isZero()) {
        const docLines = await tx.invoiceLine.findMany({ where: { invoiceId: doc.id } });
        for (const part of await taxPostings(tx, companyId, docLines, 'invoice')) {
          const share = money(part.amount.mul(doc.earlyDiscountAmount!).div(doc.totalAmount));
          const account = part.accountId ?? (await this.ledger.accountByRole(tx, companyId, side === 'CUSTOMER' ? 'VAT_OUTPUT' : 'VAT_INPUT')).id;
          entry(account, `Potongan PPN ${doc.documentNumber}`, share);
          base = base.sub(share);
        }
      }
      const discountAccount = await this.ledger.accountByRole(tx, companyId, side === 'CUSTOMER' ? 'CASH_DISCOUNT_LOSS' : 'CASH_DISCOUNT_GAIN');
      entry(discountAccount.id, `Diskon bayar lebih awal ${doc.documentNumber}`, base);
    }
    return lines;
  }

  /**
   * Give back the open credit of a payment (an advance or an overpayment): an outgoing payment to the customer, an incoming one
   * from the vendor. It takes the amount off the credit of the payment it refunds and posts the cash against the partner's
   * receivable (payable) account, so the credit and the refund cancel each other there.
   */
  async refund(actor: InvoicingActor, sourceId: string, dto: RefundPaymentDto): Promise<PaymentDetailDto> {
    if (dto.paymentDate) documentDateOf(dto.paymentDate, 'payment date');
    const hash = fingerprint('refund', {
      sourceId,
      journalId: dto.journalId,
      method: dto.method,
      // Only when sent, so that requests made before it existed keep their fingerprint
      ...(dto.methodLine ? { methodLine: dto.methodLine } : {}),
      paymentDate: dto.paymentDate ?? null,
      reference: dto.reference?.trim() || null,
      amount: dto.amount === undefined ? null : money(dto.amount).toFixed(2),
    });
    const replay = await this.byKey(actor, dto.idempotencyKey, hash);
    if (replay) return replay;
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);

    let paymentId: string;
    try {
      paymentId = await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM mod_invoicing_payments WHERE id = ${sourceId} AND "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId} FOR UPDATE`;
        if (locked.length === 0) throw new NotFoundException('Payment not found');
        const duplicate = await tx.payment.findUnique({ where: { companyId_idempotencyKey: { companyId: actor.companyId, idempotencyKey: dto.idempotencyKey } }, select: { id: true, requestHash: true } });
        if (duplicate) {
          assertSameRequest(duplicate.requestHash, hash);
          return duplicate.id;
        }
        const source = await tx.payment.findUniqueOrThrow({ where: { id: sourceId }, include: { partner: { select: { name: true } } } });
        const normal = (source.partnerType === 'CUSTOMER' && source.direction === 'INBOUND') || (source.partnerType === 'VENDOR' && source.direction === 'OUTBOUND');
        if (source.status !== 'POSTED' || source.refundOfId || !normal) {
          throw new BadRequestException('Only a posted payment received from a customer or made to a vendor holds a credit that can be refunded');
        }
        const [row] = await this.repo.unallocatedPayments(tx, actor.tenantId, actor.companyId, { paymentId: sourceId });
        const available = row?.unallocated ?? new Prisma.Decimal(0);
        if (!available.gt(0)) throw new BadRequestException('This payment has no open credit left to refund');
        const amount = dto.amount !== undefined ? money(dto.amount) : available;
        if (amount.gt(available)) throw new BadRequestException(`The refund ${formatIdr(amount)} exceeds the open credit of ${source.paymentNumber} (${formatIdr(available)})`);

        const journal = await tx.financialJournal.findFirst({
          where: { id: dto.journalId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, type: { in: PAYMENT_JOURNAL_TYPES } },
        });
        if (!journal?.defaultAccountId) throw new BadRequestException('The payment journal must be an active cash, bank or credit card journal of this company');
        const paymentDate = dto.paymentDate ? new Date(dto.paymentDate) : jakartaDay();
        // The mirror of the payment: a customer's credit goes back out, a vendor's advance comes back in
        const direction = source.direction === 'INBOUND' ? ('OUTBOUND' as const) : ('INBOUND' as const);
        const methodLine = methodOf(journal, direction, dto.methodLine);
        const paymentNumber = await this.paymentNumber(tx, actor, journal, direction, paymentDate);
        const payment = await tx.payment.create({
          data: {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            paymentNumber,
            direction,
            partnerType: source.partnerType,
            partnerId: source.partnerId,
            journalId: journal.id,
            method: dto.method,
            methodLine,
            paymentDate,
            amount,
            reference: dto.reference?.trim() || `Pengembalian ${source.paymentNumber}`,
            idempotencyKey: dto.idempotencyKey,
            requestHash: hash,
            refundOfId: source.id,
            createdById: actor.userId,
          },
        });
        const partnerAccount = await this.ledger.accountByRole(tx, actor.companyId, source.partnerType === 'CUSTOMER' ? 'RECEIVABLE' : 'PAYABLE');
        const inbound = direction === 'INBOUND';
        await this.ledger.post(tx, {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          journalId: journal.id,
          sourceKey: `payment:${payment.id}:post`,
          date: paymentDate,
          reference: `${paymentNumber} · ${source.partner.name}`,
          paymentId: payment.id,
          createdById: actor.userId,
          lines: [
            { accountId: journal.defaultAccountId, partnerId: source.partnerId, label: `Pengembalian ${source.paymentNumber}`, ...(inbound ? { debit: amount } : { credit: amount }) },
            { accountId: partnerAccount.id, partnerId: source.partnerId, label: `Pengembalian kredit ${source.paymentNumber}`, ...(inbound ? { credit: amount } : { debit: amount }) },
          ],
        });
        await this.logIn(tx, actor, 'invoicing.payment.refunded', payment.id, { paymentNumber, refundOf: source.paymentNumber, amount: amount.toFixed(2) });
        return payment.id;
      }, TX_OPTIONS);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await this.byKey(actor, dto.idempotencyKey, hash);
        if (existing) return existing;
      }
      throw err;
    }
    return this.get(actor, paymentId);
  }

  /** A journal with its own payment sequence numbers its payments apart from the rest (Odoo "Dedicated Payment Sequence") */
  private async paymentNumber(tx: Prisma.TransactionClient, actor: InvoicingActor, journal: FinancialJournal, direction: 'INBOUND' | 'OUTBOUND', date: Date, current: string | null = null): Promise<string> {
    const [sequenceType, prefix] = journal.paymentSequence ? [`PAY:${journal.id}`, `P${journal.code}`] : [`PAYMENT_${direction}`, direction === 'INBOUND' ? 'PAY/IN' : 'PAY/OUT'];
    // Confirmed again after "Reset to draft": the number stays while the journal, direction and year do
    if (current?.startsWith(`${prefix}/${jakartaDay(date).getUTCFullYear()}/`)) return current;
    return this.repo.generateNumber(tx, actor.tenantId, actor.companyId, sequenceType, prefix, date);
  }

  async cancel(actor: InvoicingActor, id: string, dto: CancelPaymentDto): Promise<PaymentDetailDto> {
    const reason = dto.reason.trim();
    await this.prisma.$transaction(async (tx) => {
      const payment = await this.lockPayment(tx, actor, id);
      if (payment.status === 'CANCELLED') throw new ConflictException('The payment is already cancelled');
      if (payment.status === 'DRAFT' && !payment.paymentNumber) throw new ConflictException('A draft payment is deleted, not cancelled');
      if (dto.rejected && !payment.sentAt) throw new BadRequestException('Only a payment that was sent to the bank can be rejected');
      if (payment.version !== dto.version) throw new ConflictException(CONCURRENCY_MESSAGE);
      if (payment.status === 'POSTED') await this.undo(tx, actor, payment, reason);

      const res = await tx.payment.updateMany({
        where: { id, version: dto.version, status: payment.status },
        data: { status: 'CANCELLED', rejected: dto.rejected ?? false, cancelledAt: new Date(), cancelReason: reason, version: { increment: 1 } },
      });
      if (res.count === 0) throw new ConflictException(CONCURRENCY_MESSAGE);
      await this.logIn(tx, actor, dto.rejected ? 'invoicing.payment.rejected' : 'invoicing.payment.cancelled', id, { paymentNumber: payment.paymentNumber, amount: payment.amount.toFixed(2), reason });
    }, TX_OPTIONS);

    return this.get(actor, id);
  }

  /**
   * Odoo's "Reset to draft": the documents are due again, the entries are reversed on their own day, and the same payment becomes a
   * draft that can be changed and confirmed again. It keeps its number.
   */
  async resetToDraft(actor: InvoicingActor, id: string, version: number): Promise<PaymentDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      const payment = await this.lockPayment(tx, actor, id);
      if (payment.status === 'DRAFT') throw new ConflictException('This payment is already a draft');
      if (payment.version !== version) throw new ConflictException(CONCURRENCY_MESSAGE);
      if (payment.refundOfId) throw new BadRequestException('A refund gives back the credit of another payment and cannot go back to draft. Cancel it and make the refund again.');
      if (payment.status === 'POSTED' && payment.batchId) throw new BadRequestException('This payment is in a batch payment. Take it out of the batch first.');
      const draftRequest = requestOf(payment) as unknown as Prisma.InputJsonValue;
      if (payment.status === 'POSTED') await this.undo(tx, actor, payment, 'Reset to draft', true);
      // A draft has paid nothing: the reports would still count what is only marked as reversed
      await tx.documentAllocation.deleteMany({ where: { paymentId: id } });
      await tx.payment.update({
        where: { id },
        data: { status: 'DRAFT', draftRequest, writtenOffAmount: 0, sentAt: null, batchId: null, rejected: false, cancelledAt: null, cancelReason: null, version: { increment: 1 } },
      });
      await this.logIn(tx, actor, 'invoicing.payment.reset_to_draft', id, {
        paymentNumber: payment.paymentNumber,
        amount: payment.amount.toFixed(2),
        from: payment.status,
        documents: payment.allocations.map((a) => ({ invoiceId: a.invoiceId, amount: a.amount.toFixed(2), status: a.status })),
      });
    }, TX_OPTIONS);
    return this.get(actor, id);
  }

  private async lockPayment(tx: Prisma.TransactionClient, actor: InvoicingActor, id: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM mod_invoicing_payments WHERE id = ${id} AND "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId} FOR UPDATE`;
    if (rows.length === 0) throw new NotFoundException('Payment not found');
    return tx.payment.findUniqueOrThrow({ where: { id }, include: { allocations: true } });
  }

  /** Take a posted payment out of the documents and the ledger. `startsOver`: it goes back to draft, so it is undone on its own day instead of today. */
  private async undo(tx: Prisma.TransactionClient, actor: InvoicingActor, payment: Payment & { allocations: DocumentAllocation[] }, reason: string, startsOver = false): Promise<void> {
    const entries = { tenantId: actor.tenantId, companyId: actor.companyId, where: { paymentId: payment.id } };
    // A payment whose credit was given back is undone after the refund
    const refunds = await tx.payment.count({ where: { refundOfId: payment.id, status: 'POSTED' } });
    if (refunds > 0) throw new BadRequestException('Part of this payment was refunded. Cancel the refund payments first.');

    // A payment matched with a bank statement line must be unmatched first, or the line would stay reconciled against a reversed entry.
    // The entries are locked first: a match that is being made right now either finishes before this count or waits and sees the reversal.
    await this.ledger.lockEntries(tx, entries);
    const matched = await tx.bankReconciliationMatch.count({ where: { status: 'ACTIVE', entryLine: { entry: { paymentId: payment.id } } } });
    if (matched > 0) throw new BadRequestException('This payment is reconciled with a bank statement line. Remove the match first.');
    await this.ledger.assertOriginalsInOpenPeriod(tx, { ...entries, what: 'This payment' });

    const active = payment.allocations.filter((a) => a.status === 'ACTIVE');
    const invoiceIds = active.map((a) => a.invoiceId);
    await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, invoiceIds);
    for (const a of active) await this.invoices.reverseAllocation(tx, a.id, a.invoiceId, null, a.amount, actor.userId, startsOver ? payment.paymentDate : undefined);
    // The documents are due again: posted credit notes that settled nothing while they were paid settle them now
    await this.invoices.reapplyCreditNotes(tx, actor, invoiceIds);
    await this.ledger.reverseEntries(tx, { ...entries, reason, createdById: actor.userId, date: startsOver ? undefined : jakartaDay() });
  }

  private async byKey(actor: InvoicingActor, idempotencyKey: string, hash: string): Promise<PaymentDetailDto | null> {
    const existing = await this.prisma.payment.findUnique({ where: { companyId_idempotencyKey: { companyId: actor.companyId, idempotencyKey } }, select: { id: true, requestHash: true } });
    if (!existing) return null;
    assertSameRequest(existing.requestHash, hash);
    return this.get(actor, existing.id);
  }

  private async logIn(tx: Prisma.TransactionClient, actor: InvoicingActor, action: string, entityId: string, payload: Record<string, unknown>) {
    await this.audit.logIn(tx, { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'Payment', entityId, payload });
  }
}
