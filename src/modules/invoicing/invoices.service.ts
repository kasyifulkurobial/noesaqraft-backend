import type { JournalReferenceModel, JournalReferenceType } from '@nusa-erp/core-manifest';
import { DomainEventsService } from '../../core/events/domain-events.service';
import { paymentReference } from './payment-reference';
import { randomUUID } from 'node:crypto';
import { jakartaDay } from '../../common/date-range';
import { documentDateOf } from '../../common/document-date';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { Invoice, InvoiceDocumentType, InvoiceLine, Prisma, TaxIdType, WithholdingTaxType } from '@prisma/client';
import type { AutoPostMode, CreditNoteResult, DocumentsSummaryDto, InvoiceDetailDto, InvoiceListItemDto, InvoiceListTotals, InvoiceRef, OutstandingCreditDto, PaginatedResult } from '@nusa-erp/core-manifest';
import { cashRoundingDifference, computePaymentSchedule, earlyDiscountAmount, type CashRoundingMethod, type EarlyDiscountComputation } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { assertOwned } from '../../core/commercial/ownership';
import { assertCompanyUser, companyUsers } from '../../core/modules/company-users';
import { addressLine, pickAddress } from '../../common/contact-address';
import { assertActiveContactLocked } from '../../common/sql/contact-lock';
import { AuditService } from '../../core/audit/audit.service';
import { InvoicingRepository, invoiceRefSelect, toRef } from './invoicing.repository';
import { LedgerService, PostingLine } from './ledger.service';
import { AccountRole, DOCUMENT_TYPES, INVOICING_MODULE_ID, ONE, ZERO, creditNoteTypeFor, formatIdr, lineUntaxed, money, sum, taxedLineAmounts } from './invoicing.constants';
import { TaxesService, taxRuleOfLine, taxSnapshotOf, withholdingRuleOfLine } from '../../core/taxes/taxes.service';
import { documentTotals, withTaxDiscount } from '../../core/taxes/tax-amounts';
import { ApplyCreditDto, CancelDto, CreateCreditNoteDto, CreateInvoiceDto, DocumentOtherInfoDto, InvoiceLineDto, QueryInvoicesDto, UpdateInvoiceDto } from './dto/invoicing.dto';
import { privatePart } from './deferral-schedule';
import { DeferralsService } from './deferrals.service';
import { OrderQuantitiesService } from './order-quantities.service';
import { validateDistribution, distributionJson, readDistribution } from '../../core/analytics/analytic-distribution';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import { taxPostings } from '../../core/taxes/tax-distribution';

export interface InvoicingActor {
  tenantId: string;
  companyId: string;
  userId: string | null;
  /** false: the user behind the request may not post documents (absent on internal calls) */
  canPost?: boolean;
  /** Documents this user posts need no review by someone else */
  canReview?: boolean;
}

export type LineCreate = Omit<Prisma.InvoiceLineUncheckedCreateInput, 'invoiceId'>;

export const CONCURRENCY_MESSAGE = 'Concurrency conflict: the document was changed by another user. Reload the data and try again.';
export const TX_OPTIONS = { timeout: 20000, maxWait: 10000 };

export function paymentStateFor(total: Prisma.Decimal, paid: Prisma.Decimal): 'NOT_PAID' | 'PARTIAL' | 'PAID' {
  if (paid.gte(total) && total.gt(0)) return 'PAID';
  return paid.gt(0) ? 'PARTIAL' : 'NOT_PAID';
}

type Amount = Prisma.Decimal | Prisma.DecimalJsLike | string | number;

/** Document totals: untaxed amounts plus line taxes minus withholding taxes (shared with Sales and Purchase). */
export const totalsOf = documentTotals;

type Totals = ReturnType<typeof totalsOf>;
type Rounded = { cashRoundingId: string | null; cashRoundingStrategy: string | null; cashRoundingAmount: Prisma.Decimal };

/** Document totals with a cash rounding difference added, on the total and (for "Modify tax amount") on the tax */
function withRounding(totals: Totals, { cashRoundingId, cashRoundingStrategy, cashRoundingAmount }: Rounded): Totals & Rounded {
  // Only these three are taken: a whole document may be passed in
  const r = { cashRoundingId, cashRoundingStrategy, cashRoundingAmount };
  return {
    ...totals,
    taxTotal: r.cashRoundingStrategy === 'biggest_tax' ? totals.taxTotal.add(r.cashRoundingAmount) : totals.taxTotal,
    totalAmount: totals.totalAmount.add(r.cashRoundingAmount),
    ...r,
  };
}

/** The largest amount a Decimal(15,2) column holds; line and document amounts above it cannot be stored. */
const MAX_STORED_AMOUNT = new Prisma.Decimal('9999999999999.99');
const LINE_AMOUNT_FIELDS = ['subtotal', 'discountAmount', 'totalAmount', 'taxBase', 'taxAmount', 'withholdingTaxAmount'] as const;

/**
 * Quantity x price can exceed what the amount columns store (the DTO limits each field, not the product). Reject it with a
 * clear message instead of letting the insert fail with a 500. Checks every amount of each line and the document totals.
 */
export function assertAmountsFit(lines: LineCreate[]): void {
  const tooLarge = (v: unknown) => v !== undefined && v !== null && new Prisma.Decimal(v as Prisma.Decimal.Value).abs().gt(MAX_STORED_AMOUNT);
  const totals = totalsOf(lines as Parameters<typeof totalsOf>[0]);
  const lineTooLarge = lines.some((l) => LINE_AMOUNT_FIELDS.some((k) => tooLarge((l as Record<string, unknown>)[k])));
  if (lineTooLarge || Object.values(totals).some(tooLarge)) {
    throw new BadRequestException('The amount of this document is too large. A line or the document total cannot exceed Rp 9.999.999.999.999,99.');
  }
}

const REPEAT_MONTHS: Partial<Record<AutoPostMode, number>> = { monthly: 1, quarterly: 3, yearly: 12 };

/** The same day `months` later, or the last day of that month when it is shorter (31 January + 1 month = 28 February) */
export function addMonths(date: Date, months: number): Date {
  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return first;
}

const MAX_DEFERRAL_MONTHS = 240;

/** The deferral period of a line, and the business share of a vendor line; what the request leaves out keeps its value */
function deferralFields(l: InvoiceLineDto, onStock: boolean) {
  const share = l.deductiblePercent === undefined ? undefined : new Prisma.Decimal(l.deductiblePercent);
  if (onStock && (l.deferredStartDate || l.deferredEndDate || (share && !share.eq(100)))) throw new BadRequestException(EXPENSE_LINES_ONLY);
  if (l.deferredStartDate === undefined && l.deferredEndDate === undefined) return { deductiblePercent: share };
  if (!l.deferredStartDate !== !l.deferredEndDate) throw new BadRequestException('A deferred date needs both a start and an end');
  if (!l.deferredStartDate || !l.deferredEndDate) return { deductiblePercent: share, deferredStartDate: null, deferredEndDate: null };
  const [start, end] = [documentDateOf(l.deferredStartDate, 'deferral start date'), documentDateOf(l.deferredEndDate, 'deferral end date')].map((d) => jakartaDay(d));
  if (end! < start!) throw new BadRequestException('The deferral cannot end before it starts');
  if (addMonths(start!, MAX_DEFERRAL_MONTHS) < end!) throw new BadRequestException(`A deferral can run for at most ${MAX_DEFERRAL_MONTHS / 12} years`);
  return { deductiblePercent: share, deferredStartDate: start!, deferredEndDate: end! };
}
/** Customer lines are never partly private */
const revenueDeferral = (l: InvoiceLineDto) => deferralFields({ ...l, deductiblePercent: undefined }, false);
const EXPENSE_LINES_ONLY = 'Deferred dates and Professional % are for expenses: stock products and landed costs keep their full value';

/** What a copy of a line takes along; its account is worked out when the copy is posted */
const copyLine = ({ id: _id, invoiceId: _invoiceId, accountId: _accountId, ...line }: InvoiceLine) => ({ ...line, analyticDistribution: line.analyticDistribution ?? Prisma.DbNull });

/** What every copy of a document takes along; the caller decides on the dates, the links and the automatic posting */
const copyOf = (inv: Invoice & { lines: InvoiceLine[] }) => ({
  tenantId: inv.tenantId,
  companyId: inv.companyId,
  documentType: inv.documentType,
  partnerId: inv.partnerId,
  partnerNameSnapshot: inv.partnerNameSnapshot,
  partnerAddressSnapshot: inv.partnerAddressSnapshot,
  partnerTaxIdTypeSnapshot: inv.partnerTaxIdTypeSnapshot,
  partnerTaxIdSnapshot: inv.partnerTaxIdSnapshot,
  partnerNitkuSnapshot: inv.partnerNitkuSnapshot,
  currencyCode: inv.currencyCode,
  paymentTermId: inv.paymentTermId,
  taxDiscountPercent: inv.taxDiscountPercent,
  notes: inv.notes,
  partnerBankAccountId: inv.partnerBankAccountId,
  preferredMethod: inv.preferredMethod,
  fiscalPositionId: inv.fiscalPositionId,
  incoterm: inv.incoterm,
  incotermLocation: inv.incotermLocation,
  deliveryAddress: inv.deliveryAddress,
  isReceipt: inv.isReceipt,
  journalId: inv.journalId,
  salespersonId: inv.salespersonId,
  ...withRounding(totalsOf(inv.lines), inv),
});

/** One waiting PPN amount: transition account → PPN account; credit is signed as it was posted on `from`. */
interface CashBasisPart {
  from: string;
  to: string;
  credit: string;
}

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly repo: InvoicingRepository,
    private readonly ledger: LedgerService,
    private readonly quantities: OrderQuantitiesService,
    private readonly hooks: PostingHooksService,
    private readonly taxes: TaxesService,
    private readonly events: DomainEventsService,
    private readonly deferrals: DeferralsService,
  ) {}
  async get(actor: InvoicingActor, id: string): Promise<InvoiceDetailDto> {
    const inv = await this.repo.findDetail(this.prisma, actor.tenantId, actor.companyId, id);
    if (!inv) throw new NotFoundException('Document not found');
    return inv;
  }

  list(actor: InvoicingActor, q: QueryInvoicesDto): Promise<PaginatedResult<InvoiceListItemDto> & { totals: InvoiceListTotals }> {
    return this.repo.findMany(actor.tenantId, actor.companyId, q);
  }

  documentsSummary(actor: InvoicingActor, documentType: InvoiceDocumentType): Promise<DocumentsSummaryDto> {
    return this.repo.documentsSummary(actor.tenantId, actor.companyId, documentType);
  }
  /** requestKey makes a creation that may be retried (incoming mail) happen once */
  async create(actor: InvoicingActor, dto: CreateInvoiceDto, requestKey?: string): Promise<InvoiceDetailDto> {
    if (dto.invoiceDate) documentDateOf(dto.invoiceDate, 'invoice date');
    if (dto.dueDate) documentDateOf(dto.dueDate, 'due date');
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
    const meta = DOCUMENT_TYPES[dto.documentType];
    const partner = await this.resolvePartner(actor, dto.partnerId, meta.side);
    const vendorReference = dto.vendorReference?.trim() || null;
    const uniqueReference = meta.side === 'VENDOR' && vendorReference;
    if (uniqueReference) await this.assertUniqueVendorReference(this.prisma, actor, partner.id, vendorReference, dto.documentType);
    const otherInfo = await this.otherInfo(actor, partner.id, dto, dto.documentType);
    const salespersonId = meta.side === 'CUSTOMER' && dto.salespersonId === undefined ? await this.salespersonOf(actor, partner.salespersonId, actor.userId) : null;
    await assertOwned(this.prisma, actor, { paymentTerm: [dto.paymentTermId] });
    // An early payment discount belongs to what we pay, not to what the vendor gives back
    const taxDiscountPercent = meta.isCreditNote ? ZERO : await this.taxDiscountPercent(actor, dto.paymentTermId);
    const lines = withTaxDiscount(await this.buildManualLines(actor, dto.lines, meta.side), taxDiscountPercent);
    assertAmountsFit(lines);
    const totals = await this.totalsWithRounding(actor, totalsOf(lines), dto.cashRoundingId);

    let dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
    if (!dueDate && dto.paymentTermId) {
      const term = await this.prisma.paymentTerm.findFirst({
        where: { id: dto.paymentTermId, tenantId: actor.tenantId, companyId: actor.companyId },
        include: { lines: { orderBy: { sequence: 'asc' } } },
      });
      if (term && term.lines.length > 0) {
        const docTotals = totalsOf(lines);
        const schedule = computePaymentSchedule(
          term as any,
          Number(docTotals.totalAmount),
          dto.invoiceDate ? new Date(dto.invoiceDate) : jakartaDay(),
        );
        if (schedule.length > 0) {
          dueDate = new Date(schedule.map((s) => s.dueDate).sort().at(-1)!);
        }
      }
    }

    const invoiceDay = dto.invoiceDate ? new Date(dto.invoiceDate) : jakartaDay();
    if (dueDate && jakartaDay(dueDate).getTime() < jakartaDay(invoiceDay).getTime()) {
      throw new BadRequestException('The due date cannot be before the invoice date');
    }

    const created = await this.prisma.$transaction(async (tx) => {
      await assertActiveContactLocked(tx, actor.tenantId, actor.companyId, partner.id, 'Partner not found, inactive, or belongs to another company');
      // The check above is a quick answer; this one is the guard: parallel requests with the same reference queue on the lock
      if (uniqueReference) await this.lockAndCheckVendorReference(tx, actor, partner.id, uniqueReference, dto.documentType);
      return tx.invoice.create({
        data: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          documentType: dto.documentType,
          ...partnerSnapshot(partner),
          vendorReference,
          paymentTermId: dto.paymentTermId || null,
          taxDiscountPercent,
          invoiceDate: dto.invoiceDate ? new Date(dto.invoiceDate) : jakartaDay(),
          dueDate,
          notes: dto.notes?.trim() || null,
          // Nobody chose one: the goods go to the delivery address of the customer
          ...(meta.side === 'CUSTOMER' && dto.deliveryAddress === undefined ? { deliveryAddress: partner.deliveryAddress } : {}),
          salespersonId,
          ...otherInfo,
          requestKey,
          ...totals,
          createdById: actor.userId,
          lines: { create: lines },
        },
      });
    }, TX_OPTIONS);
    await this.log(actor, 'invoicing.document.created', created.id, { documentType: dto.documentType, totalAmount: created.totalAmount.toFixed(2) });
    return this.get(actor, created.id);
  }

  async update(actor: InvoicingActor, id: string, dto: UpdateInvoiceDto): Promise<InvoiceDetailDto> {
    if (dto.invoiceDate) documentDateOf(dto.invoiceDate, 'invoice date');
    if (dto.dueDate) documentDateOf(dto.dueDate, 'due date');
    const existing = await this.prisma.invoice.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { lines: { orderBy: { sequence: 'asc' } } },
    });
    if (!existing) throw new NotFoundException('Document not found');
    if (existing.status !== 'DRAFT') throw new BadRequestException('A posted document cannot be edited. Use a credit note for corrections.');
    if (existing.version !== dto.version) throw new ConflictException(CONCURRENCY_MESSAGE);

    const meta = DOCUMENT_TYPES[existing.documentType];
    const isLinked = Boolean(existing.salesOrderId || existing.purchaseOrderId || existing.reversedInvoiceId || existing.isDownPayment);

    let partner: InvoicePartner | undefined;
    if (dto.partnerId && dto.partnerId !== existing.partnerId) {
      if (isLinked) throw new BadRequestException('The partner of a document created from an order or an origin invoice cannot be changed');
      partner = await this.resolvePartner(actor, dto.partnerId, meta.side);
    }
    const vendorReference = dto.vendorReference !== undefined ? dto.vendorReference?.trim() || null : undefined;
    const uniqueReference = meta.side === 'VENDOR' && vendorReference;
    if (uniqueReference) await this.assertUniqueVendorReference(this.prisma, actor, partner?.id ?? existing.partnerId, vendorReference, existing.documentType, id);
    const otherInfo = await this.otherInfo(actor, partner?.id ?? existing.partnerId, dto, existing.documentType, existing, isLinked);

    let lines: LineCreate[] | undefined;
    if (dto.lines) {
      const givenBack = isLinked && existing.reversedInvoiceId ? await this.deductionsGivenBack(existing, dto.lines) : undefined;
      lines = isLinked ? await this.applyLinkedLineEdits(actor, existing.lines, dto.lines, meta.side, givenBack) : await this.buildManualLines(actor, dto.lines, meta.side);
      assertAmountsFit(lines);
    }

    // "Always (upon invoice)": the line taxes follow the payment term. A credit note keeps what its invoice had
    let taxDiscountPercent = existing.taxDiscountPercent;
    const isCreditNote = meta.isCreditNote;
    if (!isCreditNote && !existing.isDownPayment && (lines || dto.paymentTermId !== undefined)) {
      taxDiscountPercent = await this.taxDiscountPercent(actor, dto.paymentTermId !== undefined ? dto.paymentTermId : existing.paymentTermId);
    }
    if (!lines && !taxDiscountPercent.eq(existing.taxDiscountPercent)) {
      lines = existing.lines.map(({ id: _id, invoiceId: _invoiceId, ...line }) => ({ ...line, analyticDistribution: line.analyticDistribution ?? Prisma.DbNull }));
    }
    if (lines) lines = withTaxDiscount(lines, taxDiscountPercent);

    // The rounding follows the lines: worked out again when either of them changes
    let totals: (Totals & Rounded) | undefined;
    if (lines || dto.cashRoundingId !== undefined) {
      const roundingId = dto.cashRoundingId !== undefined ? dto.cashRoundingId : existing.cashRoundingId;
      if (roundingId && existing.isDownPayment) throw new BadRequestException('A down payment invoice cannot be cash rounded');
      totals = await this.totalsWithRounding(actor, totalsOf((lines ?? existing.lines) as Parameters<typeof totalsOf>[0]), roundingId);
    }

    let dueDate = dto.dueDate !== undefined ? (dto.dueDate ? new Date(dto.dueDate) : null) : undefined;
    // The due date follows the payment term from the invoice date: a new term or a new invoice date works it out again
    const invoiceDate = dto.invoiceDate ? new Date(dto.invoiceDate) : existing.invoiceDate;
    const termId = dto.paymentTermId !== undefined ? dto.paymentTermId : existing.paymentTermId;
    const termChanged = Boolean(dto.paymentTermId) && dto.paymentTermId !== existing.paymentTermId;
    if (termChanged) await assertOwned(this.prisma, actor, { paymentTerm: [dto.paymentTermId] });
    const dateChanged = Boolean(dto.invoiceDate) && jakartaDay(invoiceDate).getTime() !== jakartaDay(existing.invoiceDate).getTime();
    if (dueDate === undefined && termId && (termChanged || dateChanged)) {
      const term = await this.prisma.paymentTerm.findFirst({
        where: { id: termId, tenantId: actor.tenantId, companyId: actor.companyId },
        include: { lines: { orderBy: { sequence: 'asc' } } },
      });
      if (term && term.lines.length > 0) {
        const total = lines ? totalsOf(lines).totalAmount : existing.totalAmount;
        const schedule = computePaymentSchedule(term as any, Number(total), invoiceDate);
        if (schedule.length > 0) {
          dueDate = new Date(schedule.map((s) => s.dueDate).sort().at(-1)!);
        }
      }
    }
    if (dto.invoiceDate || dto.dueDate !== undefined) {
      const finalDue = dueDate !== undefined ? dueDate : existing.dueDate;
      if (finalDue && jakartaDay(finalDue).getTime() < jakartaDay(invoiceDate).getTime()) {
        throw new BadRequestException('The due date cannot be before the invoice date');
      }
    }

    await this.prisma.$transaction(async (tx) => {
      if (partner) {
        await assertActiveContactLocked(tx, actor.tenantId, actor.companyId, partner.id, 'Partner not found, inactive, or belongs to another company');
      }
      if (uniqueReference) await this.lockAndCheckVendorReference(tx, actor, partner?.id ?? existing.partnerId, uniqueReference, existing.documentType, id);
      const res = await tx.invoice.updateMany({
        where: { id, companyId: actor.companyId, version: dto.version, status: 'DRAFT' },
        data: {
          ...(partner ? partnerSnapshot(partner) : {}),
          vendorReference,
          paymentTermId: dto.paymentTermId !== undefined ? dto.paymentTermId || null : undefined,
          taxDiscountPercent,
          invoiceDate: dto.invoiceDate ? new Date(dto.invoiceDate) : undefined,
          dueDate,
          notes: dto.notes !== undefined ? dto.notes?.trim() || null : undefined,
          ...(partner && meta.side === 'CUSTOMER' && dto.deliveryAddress === undefined ? { deliveryAddress: partner.deliveryAddress } : {}),
          ...otherInfo,
          ...totals,
          updatedById: actor.userId,
          version: { increment: 1 },
        },
      });
      if (res.count === 0) throw new ConflictException(CONCURRENCY_MESSAGE);
      if (lines) {
        await tx.invoiceLine.deleteMany({ where: { invoiceId: id } });
        await tx.invoiceLine.createMany({ data: lines.map((l) => ({ ...l, invoiceId: id })) });
      }
    }, TX_OPTIONS);

    await this.log(actor, 'invoicing.document.updated', id, {});
    return this.get(actor, id);
  }

  /** Delete a draft: it never reached the ledger, so nothing else refers to it */
  async deleteDraft(actor: InvoicingActor, id: string): Promise<{ id: string; deleted: true }> {
    await this.prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
      if (!inv) throw new NotFoundException('Document not found');
      if (inv.status !== 'DRAFT') throw new BadRequestException('Only draft documents can be deleted. Cancel a posted document or issue a credit note instead.');
      const res = await tx.invoice.deleteMany({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId, status: 'DRAFT' } });
      if (res.count === 0) throw new ConflictException(CONCURRENCY_MESSAGE);
      if (!inv.isDownPayment) await this.refreshOrderStatus(tx, inv);
      await this.logIn(tx, actor, 'invoicing.document.deleted', id, { documentType: inv.documentType, partner: inv.partnerNameSnapshot, totalAmount: inv.totalAmount.toFixed(2) });
    }, TX_OPTIONS);
    return { id, deleted: true };
  }

  /**
   * New draft with the same partner, payment term, notes and product lines, dated today. It carries no order, posting,
   * down-payment, vendor reference or e-Faktur link, and its taxes are resolved again with the current tax codes.
   */
  async duplicate(actor: InvoicingActor, id: string): Promise<InvoiceDetailDto> {
    const src = await this.prisma.invoice.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { lines: { orderBy: { sequence: 'asc' } }, journal: { select: { isActive: true } } },
    });
    if (!src) throw new NotFoundException('Document not found');
    // A credit note entered on its own stands by itself; one made from a document does not
    if (src.reversedInvoiceId) {
      throw new BadRequestException('A credit note belongs to its origin document and cannot be duplicated');
    }
    const lines = src.lines.filter((l) => l.lineKind === 'PRODUCT');
    if (lines.length === 0) throw new BadRequestException('This document has no lines that can be duplicated');
    const created = await this.create(actor, {
      documentType: src.documentType,
      partnerId: src.partnerId,
      paymentTermId: src.paymentTermId,
      notes: src.notes,
      cashRoundingId: src.cashRoundingId,
      partnerBankAccountId: src.partnerBankAccountId,
      preferredMethod: src.preferredMethod,
      fiscalPositionId: src.fiscalPositionId,
      incoterm: src.incoterm,
      incotermLocation: src.incotermLocation,
      deliveryAddress: src.deliveryAddress,
      isReceipt: src.isReceipt,
      journalId: src.journal?.isActive ? src.journalId : null,
      // Somebody who left the company is replaced like on a new document
      salespersonId: (await this.salespersonOf(actor, src.salespersonId)) ?? undefined,
      lines: lines.map((l) => ({
        productId: l.productId,
        description: l.description ?? (l.productId ? null : l.productNameSnapshot),
        quantity: Number(l.quantity),
        uomId: l.uomId,
        unitPrice: Number(l.unitPrice),
        discountPercent: Number(l.discountPercent),
        taxCodeId: l.taxCodeId,
        withholdingTaxCodeId: l.withholdingTaxCodeId,
        analyticDistribution: readDistribution(l.analyticDistribution),
        deferredStartDate: l.deferredStartDate?.toISOString(),
        deferredEndDate: l.deferredEndDate?.toISOString(),
        deductiblePercent: Number(l.deductiblePercent),
      })),
    });
    await this.log(actor, 'invoicing.document.duplicated', created.id, { sourceId: id });
    return created;
  }

  /**
   * A cancelled draft goes back to draft. A document that was posted and then cancelled keeps its reversed ledger entries (the
   * posting key is unique), so it cannot be reopened: duplicate it instead. An e-Faktur number or export blocks it too.
   */
  async resetToDraft(actor: InvoicingActor, id: string, version?: number): Promise<InvoiceDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      const head = await tx.invoice.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { reversedInvoiceId: true } });
      if (!head) throw new NotFoundException('Document not found');
      await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, [id, ...(head.reversedInvoiceId ? [head.reversedInvoiceId] : [])]);
      const inv = await tx.invoice.findUniqueOrThrow({ where: { id } });
      if (inv.status !== 'CANCELLED') throw new BadRequestException('Only cancelled documents can be reset to draft');
      if (version !== undefined && inv.version !== version) throw new ConflictException(CONCURRENCY_MESSAGE);
      if (inv.efakturExportedAt || inv.taxInvoiceNumber) {
        throw new BadRequestException('This document already has an e-Faktur tax invoice number or was exported (Coretax) and cannot be reopened. Issue a credit note instead.');
      }
      if (inv.postedAt || inv.documentNumber) {
        throw new BadRequestException('A document that was posted and then cancelled has reversed ledger entries and cannot be reopened. Duplicate it to start a new draft.');
      }
      const res = await tx.invoice.updateMany({
        where: { id, version: inv.version, status: 'CANCELLED' },
        data: { status: 'DRAFT', cancelledAt: null, cancelReason: null, updatedById: actor.userId, version: { increment: 1 } },
      });
      if (res.count === 0) throw new ConflictException(CONCURRENCY_MESSAGE);
      if (!inv.isDownPayment) await this.refreshOrderStatus(tx, inv);
      await this.logIn(tx, actor, 'invoicing.document.reset_to_draft', id, { documentType: inv.documentType });
    }, TX_OPTIONS);
    return this.get(actor, id);
  }
  async post(actor: InvoicingActor, id: string, version: number): Promise<InvoiceDetailDto> {
    await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
    await this.prisma.$transaction((tx) => this.postIn(tx, actor, id, version), TX_OPTIONS);
    await this.emitPosted(actor, id);
    return this.get(actor, id);
  }

  private async emitPosted(actor: InvoicingActor, id: string): Promise<void> {
    await this.events.emit('invoicing.document.posted', { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId ?? null, orderId: id });
  }

  private async postIn(tx: Prisma.TransactionClient, actor: InvoicingActor, id: string, version: number): Promise<void> {
    const head = await tx.invoice.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { reversedInvoiceId: true } });
    if (!head) throw new NotFoundException('Document not found');
    await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, [id, ...(head.reversedInvoiceId ? [head.reversedInvoiceId] : [])]);
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { sequence: 'asc' } } } });
    if (inv.status !== 'DRAFT') throw new ConflictException(`The document is already ${inv.status} and cannot be posted again`);
    if (inv.version !== version) throw new ConflictException(CONCURRENCY_MESSAGE);
    const meta = DOCUMENT_TYPES[inv.documentType];
    // A final invoice that a down payment covers in full totals 0: its goods are billed and the whole amount is settled by the deposit
    // (the deposit liability is released against revenue). Any other document has to be worth something.
    const settledByDownPayment = inv.totalAmount.isZero() && !meta.isCreditNote && !inv.isDownPayment && inv.lines.some((l) => l.lineKind === 'DOWN_PAYMENT_DEDUCTION') && inv.lines.some((l) => l.lineKind === 'PRODUCT');
    if (!inv.totalAmount.gt(0) && !settledByDownPayment) throw new BadRequestException('The document total must be greater than 0 to post it');

    await assertActiveContactLocked(tx, actor.tenantId, actor.companyId, inv.partnerId, 'The document partner is inactive or not found');
    const partner = await tx.contact.findFirst({
      where: { id: inv.partnerId, companyId: actor.companyId, isActive: true },
      select: { id: true, taxIdType: true, taxIdNumber: true, nitku: true },
    });
    if (!partner) throw new BadRequestException('The document partner is inactive or not found');
    if (inv.vendorReference && meta.side === 'VENDOR') await this.assertUniqueVendorReference(tx, actor, inv.partnerId, inv.vendorReference, inv.documentType, inv.id);
    if (!meta.isCreditNote && inv.lines.some((l) => l.taxCodeId)) {
      const company = await tx.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { isPkp: true } });
      if (!company.isPkp) throw new BadRequestException('The company is no longer a PKP; documents with tax cannot be posted');
    }

    // Re-validate every cross-document rule under lock
    if (inv.salesOrderId || inv.purchaseOrderId) await this.quantities.assertPostable(tx, actor, inv);
    if (meta.isCreditNote) {
      await this.assertCreditNoteWithinOriginal(tx, inv);
      await this.assertCreditNoteLinesWithinOriginal(tx, inv);
    }
    // Optional modules (Accounting three-way matching) may veto a vendor bill inside this transaction
    if (inv.documentType === 'VENDOR_BILL') {
      await this.hooks.run('vendor-bill.before-post', tx, { tenantId: actor.tenantId, companyId: actor.companyId, documentId: inv.id });
    }

    const { entryLines, lineAccounts, cashBasis } = await this.buildEntryLines(tx, actor.companyId, inv);
    const chosen = inv.journalId ? await tx.financialJournal.findUniqueOrThrow({ where: { id: inv.journalId }, select: { code: true } }) : null;
    const journal = await this.ledger.journalByCode(tx, actor.companyId, chosen?.code ?? meta.journalCode);
    // The journal decides how the document is numbered: credit notes may share the invoice sequence, documents may run per partner (self billing)
    const sharedSequence = meta.isCreditNote && !journal.refundSequence;
    const numbering = sharedSequence ? DOCUMENT_TYPES[meta.side === 'CUSTOMER' ? 'CUSTOMER_INVOICE' : 'VENDOR_BILL'] : meta;
    let prefix = inv.isDownPayment ? (numbering.isCreditNote ? 'RDP' : 'DP') : numbering.prefix;
    let sequenceType = numbering.sequenceType;
    if (journal.selfBilling) {
      prefix += inv.partnerId.slice(0, 8).toUpperCase();
      sequenceType = `${meta.side === 'VENDOR' ? 'SB' : 'SI'}${numbering.isCreditNote ? 'R' : ''}:${inv.partnerId}`;
    }
    if (journal.code !== meta.journalCode) {
      // Every other journal counts on its own and shows its code: INV/EXP/2026/000001
      prefix += `/${journal.code}`;
      sequenceType = `J${numbering.isCreditNote ? 'R' : ''}:${journal.id}${journal.selfBilling ? `:${inv.partnerId.slice(0, 8)}` : ''}`;
    }
    const bookingDate = inv.accountingDate ?? inv.invoiceDate;
    const documentNumber = await this.repo.generateNumber(tx, actor.tenantId, actor.companyId, sequenceType, prefix, bookingDate);

    await this.ledger.post(tx, {
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      journalId: journal.id,
      sourceKey: `invoice:${inv.id}:post`,
      date: bookingDate,
      reference: `${documentNumber} · ${inv.partnerNameSnapshot}`,
      invoiceId: inv.id,
      createdById: actor.userId,
      lines: entryLines,
    });
    for (const [lineId, accountId] of lineAccounts) {
      await tx.invoiceLine.update({ where: { id: lineId }, data: { accountId } });
    }
    const deferralDue = await this.deferrals.start(tx, { ...inv, lines: inv.lines.map((l) => ({ ...l, accountId: lineAccounts.get(l.id) ?? null })) }, documentNumber, actor.userId);

    const res = await tx.invoice.updateMany({
      where: { id, version, status: 'DRAFT' },
      data: {
        status: 'POSTED',
        documentNumber,
        paymentReference:
          inv.documentType === 'CUSTOMER_INVOICE'
            ? paymentReference(journal.referenceType as JournalReferenceType, journal.referenceModel as JournalReferenceModel, documentNumber, inv.partnerId)
            : inv.paymentReference,
        autoPostError: null,
        reviewed: Boolean(actor.canReview || inv.reviewed),
        deferralDue,
        postedAt: new Date(),
        ...(await this.earlyDiscountSnapshot(tx, inv)),
        cashBasis: cashBasis.length ? (cashBasis as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        ...(settledByDownPayment ? { paymentState: 'PAID' as const } : {}),
        // Tax identity as of posting (the legal moment), frozen afterwards; credit notes keep the original's
        ...(inv.reversedInvoiceId ? {} : taxSnapshot(partner)),
        updatedById: actor.userId,
        version: { increment: 1 },
      },
    });
    if (res.count === 0) throw new ConflictException(CONCURRENCY_MESSAGE);

    // Bukti Potong certificates for documents that carry PPh withholding; a credit note issues a correction
    // certificate with negative amounts for what it takes back
    await this.generateWithholdingCertificates(tx, actor, inv, documentNumber, partner);

    let applied = ZERO;
    if (meta.isCreditNote && inv.reversedInvoiceId) applied = await this.applyCreditNote(tx, actor, inv.id, inv.reversedInvoiceId, inv.totalAmount);
    // What is invoiced of the order changed: its invoicing status follows
    if (!inv.isDownPayment) await this.refreshOrderStatus(tx, inv);
    await this.createNextRepeat(tx, actor, inv);
    // Posting books the ledger entry: the trace is written in the same transaction
    await this.logIn(tx, actor, 'invoicing.document.posted', id, { documentNumber, totalAmount: inv.totalAmount.toFixed(2), appliedCredit: applied.toFixed(2) });
  }

  /** The next draft of a repeating document, made in the transaction that posts this one, so it exists exactly once */
  private async createNextRepeat(tx: Prisma.TransactionClient, actor: InvoicingActor, inv: Invoice & { lines: InvoiceLine[] }): Promise<void> {
    const months = REPEAT_MONTHS[inv.autoPost as AutoPostMode];
    if (!months) return;
    const next = (d: Date | null) => (d ? addMonths(d, months) : null);
    if (inv.autoPostUntil && next(inv.accountingDate ?? inv.invoiceDate)! > inv.autoPostUntil) return;
    const copy = await tx.invoice.create({
      data: {
        ...copyOf(inv),
        invoiceDate: next(inv.invoiceDate)!,
        accountingDate: next(inv.accountingDate),
        dueDate: next(inv.dueDate),
        paymentReference: inv.paymentReference,
        autoPost: inv.autoPost,
        autoPostUntil: inv.autoPostUntil,
        requestKey: `autopost:${inv.id}`,
        createdById: inv.createdById,
        lines: {
          create: inv.lines.map((line) => ({
            ...copyLine(line),
            deferredStartDate: next(line.deferredStartDate),
            // Counted from the day after, so that a period up to a month end stays up to a month end
            deferredEndDate: line.deferredEndDate ? new Date(addMonths(new Date(line.deferredEndDate.getTime() + 86_400_000), months).getTime() - 86_400_000) : null,
          })),
        },
      },
    });
    await this.logIn(tx, actor, 'invoicing.document.repeated', copy.id, { sourceId: inv.id });
  }

  /** Post the drafts whose date has come (called by the timer); one that fails keeps the reason and the others go on */
  async postDue(): Promise<number> {
    const tomorrow = new Date(jakartaDay().getTime() + 86_400_000);
    const due = await this.prisma.invoice.findMany({
      where: {
        status: 'DRAFT',
        autoPost: { not: 'no' },
        OR: [{ accountingDate: { lt: tomorrow } }, { accountingDate: null, invoiceDate: { lt: tomorrow } }],
        tenant: { moduleInstallations: { some: { moduleId: INVOICING_MODULE_ID, status: 'INSTALLED' } } },
      },
      select: { id: true, tenantId: true, companyId: true, version: true },
      // A failed one is touched and goes to the back of the queue
      orderBy: { updatedAt: 'asc' },
      take: 200,
    });
    let posted = 0;
    for (const d of due) {
      try {
        await this.post({ tenantId: d.tenantId, companyId: d.companyId, userId: null }, d.id, d.version);
        posted++;
      } catch (err) {
        const reason = err instanceof HttpException ? err.message : 'Unexpected error';
        await this.prisma.invoice.updateMany({ where: { id: d.id, status: 'DRAFT', version: d.version }, data: { autoPostError: reason.slice(0, 500) } });
      }
    }
    return posted;
  }

  /** Mark a posted document as checked by a second person, or not */
  async setReviewed(actor: InvoicingActor, id: string, reviewed: boolean): Promise<InvoiceDetailDto> {
    const res = await this.prisma.invoice.updateMany({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId, status: 'POSTED' }, data: { reviewed } });
    if (res.count === 0) throw new BadRequestException('Only a posted document of this company can be reviewed');
    await this.log(actor, reviewed ? 'invoicing.document.reviewed' : 'invoicing.document.review_removed', id, {});
    return this.get(actor, id);
  }

  /** Hold the payment of a posted vendor bill (a dispute, missing goods) or release it */
  async setPaymentBlocked(actor: InvoicingActor, id: string, blocked: boolean): Promise<InvoiceDetailDto> {
    const res = await this.prisma.invoice.updateMany({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId, status: 'POSTED', documentType: 'VENDOR_BILL', ...(blocked ? { paymentState: { not: 'PAID' } } : {}) },
      data: { paymentBlocked: blocked },
    });
    if (res.count === 0) throw new BadRequestException('Only a posted vendor bill that is not fully paid can be blocked');
    await this.log(actor, blocked ? 'invoicing.document.payment_blocked' : 'invoicing.document.payment_unblocked', id, {});
    return this.get(actor, id);
  }

  /** A vendor draft entered as the wrong kind: a bill becomes a refund and the other way round */
  async switchType(actor: InvoicingActor, id: string, version: number): Promise<InvoiceDetailDto> {
    const type = await this.prisma.$transaction(async (tx) => {
      await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, [id]);
      const inv = await tx.invoice.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
      if (!inv) throw new NotFoundException('Document not found');
      if (inv.status !== 'DRAFT' || DOCUMENT_TYPES[inv.documentType].side !== 'VENDOR') throw new BadRequestException('Only a draft vendor bill or refund can be switched');
      if (inv.version !== version) throw new ConflictException(CONCURRENCY_MESSAGE);
      if (inv.purchaseOrderId || inv.reversedInvoiceId) throw new BadRequestException('A document made from an order or another document keeps its type');
      if (inv.taxDiscountPercent.gt(0)) throw new BadRequestException('The taxes of this bill follow the early payment discount of its payment term. Change the payment term first.');
      const documentType = inv.documentType === 'VENDOR_BILL' ? ('VENDOR_CREDIT_NOTE' as const) : ('VENDOR_BILL' as const);
      if (inv.vendorReference) await this.lockAndCheckVendorReference(tx, actor, inv.partnerId, inv.vendorReference, documentType, id);
      await tx.invoice.update({ where: { id }, data: { documentType, isReceipt: false, updatedById: actor.userId, version: { increment: 1 } } });
      await this.logIn(tx, actor, 'invoicing.document.type_switched', id, { from: inv.documentType, to: documentType });
      return { documentType, paymentTermId: inv.paymentTermId, version: inv.version + 1 };
    }, TX_OPTIONS);
    // Setting its payment term again works out what the term changes on a bill
    if (type.documentType === 'VENDOR_BILL' && type.paymentTermId) return this.update(actor, id, { version: type.version, paymentTermId: type.paymentTermId });
    return this.get(actor, id);
  }

  async cancel(actor: InvoicingActor, id: string, dto: CancelDto): Promise<InvoiceDetailDto> {
    await this.prisma.$transaction((tx) => this.cancelIn(tx, actor, id, dto), TX_OPTIONS);
    return this.get(actor, id);
  }

  /**
   * Odoo's "Reset to draft" on a posted document. Our ledger only takes corrections, so the document is cancelled with reversal
   * entries and a new draft takes over its content, dates and links; it gets a number of its own when it is posted.
   */
  async redraft(actor: InvoicingActor, id: string, version: number): Promise<InvoiceDetailDto> {
    const draft = await this.prisma.$transaction(async (tx) => {
      const src = await tx.invoice.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: { lines: { orderBy: { sequence: 'asc' } } } });
      if (!src) throw new NotFoundException('Document not found');
      if (src.status !== 'POSTED') throw new BadRequestException('Only a posted document can be replaced by a new draft');
      await this.cancelIn(tx, actor, id, { version, reason: 'Reset to draft' }, true);
      return this.copyAsDraft(tx, actor, src, { invoiceDate: src.invoiceDate, vendorReference: src.vendorReference, reversedInvoiceId: src.reversedInvoiceId });
    }, TX_OPTIONS);
    return this.get(actor, draft.id);
  }

  /** A draft with the content of `src` and its order links: it takes the place of a document that is cancelled or credited */
  private async copyAsDraft(
    tx: Prisma.TransactionClient,
    actor: InvoicingActor,
    src: Invoice & { lines: InvoiceLine[] },
    over: { invoiceDate: Date; vendorReference: string | null; reversedInvoiceId: string | null },
  ): Promise<InvoiceRef> {
    const moved = over.invoiceDate.getTime() - src.invoiceDate.getTime();
    const draft = await tx.invoice.create({
      data: {
        ...copyOf(src),
        ...over,
        // The payment term gives the same number of days again
        dueDate: src.dueDate && new Date(src.dueDate.getTime() + moved),
        accountingDate: moved ? null : src.accountingDate,
        deliveryDate: src.deliveryDate,
        isDownPayment: src.isDownPayment,
        salesOrderId: src.salesOrderId,
        purchaseOrderId: src.purchaseOrderId,
        invoicingBasis: src.invoicingBasis,
        taxTransactionCode: src.taxTransactionCode,
        ...(DOCUMENT_TYPES[src.documentType].side === 'VENDOR' ? { paymentReference: src.paymentReference } : {}),
        createdById: actor.userId,
        lines: { create: src.lines.map(copyLine) },
      },
      select: { ...invoiceRefSelect, salesOrderId: true, purchaseOrderId: true, reversedInvoiceId: true },
    });
    if (!draft.isDownPayment) await this.refreshOrderStatus(tx, draft);
    await this.logIn(tx, actor, 'invoicing.document.replaced', draft.id, { sourceId: src.id, sourceNumber: src.documentNumber });
    const { salesOrderId: _so, purchaseOrderId: _po, reversedInvoiceId: _ri, ...ref } = draft;
    return toRef(ref);
  }

  /** `startsOver`: a new draft takes its place, so the reversals are dated like the entries they undo */
  private async cancelIn(tx: Prisma.TransactionClient, actor: InvoicingActor, id: string, dto: CancelDto, startsOver = false): Promise<void> {
    const reason = dto.reason.trim();
    const head = await tx.invoice.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { reversedInvoiceId: true } });
    if (!head) throw new NotFoundException('Document not found');
    await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, [id, ...(head.reversedInvoiceId ? [head.reversedInvoiceId] : [])]);
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id } });
    if (inv.status === 'CANCELLED') throw new ConflictException('The document is already cancelled');
    if (inv.version !== dto.version) throw new ConflictException(CONCURRENCY_MESSAGE);

    if (inv.status === 'POSTED') {
      // The tax office already has it: a correction goes through a credit note (retur), not through erasing the invoice
      if (inv.documentType === 'CUSTOMER_INVOICE' && (inv.efakturExportedAt || inv.taxInvoiceNumber)) {
        throw new BadRequestException('This invoice already has an e-Faktur tax invoice number or was exported (Coretax). Issue a credit note to correct it instead of cancelling it.');
      }
      const payments = await tx.documentAllocation.count({ where: { invoiceId: id, status: 'ACTIVE', paymentId: { not: null } } });
      if (payments > 0) throw new BadRequestException('The document has active payments. Cancel the payments first.');
      const creditsApplied = await tx.documentAllocation.count({ where: { invoiceId: id, status: 'ACTIVE', creditNoteId: { not: null } } });
      if (creditsApplied > 0) throw new BadRequestException('The document was credited by a credit note. Cancel the credit note first.');
      // A posted credit note that settled nothing yet (the document was paid when it was issued) still belongs to this document
      const creditNotes = await tx.invoice.count({ where: { reversedInvoiceId: id, status: 'POSTED' } });
      if (creditNotes > 0) throw new BadRequestException('The document has credit notes. Cancel the credit notes first.');
      const ownEntries: Prisma.JournalEntryWhereInput = { invoiceId: id, NOT: { sourceKey: { startsWith: 'cashbasis:' } } };
      await this.ledger.assertOriginalsInOpenPeriod(tx, { tenantId: actor.tenantId, companyId: actor.companyId, where: ownEntries, what: 'This document' });
      if (inv.isDownPayment) {
        const deducted = await tx.invoiceLine.count({ where: { downPaymentInvoiceId: id, invoice: { status: { not: 'CANCELLED' } } } });
        if (deducted > 0) throw new BadRequestException('This down payment was already deducted on another invoice. Cancel that invoice first.');
      }
      // A cancelled credit note gives back what it had settled on the original document
      const ownApplications = await tx.documentAllocation.findMany({ where: { creditNoteId: id, status: 'ACTIVE' } });
      for (const a of ownApplications) await this.reverseAllocation(tx, a.id, a.invoiceId, id, a.amount, actor.userId);

      await this.ledger.reverseEntries(tx, {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        where: ownEntries,
        reason,
        createdById: actor.userId,
        date: startsOver ? undefined : jakartaDay(),
      });

      // A certificate that was already settled or reported to the tax office stays: cancel it there first
      const issued = await tx.withholdingCertificate.findFirst({
        where: { invoiceId: id, status: { in: ['SETTLED', 'REPORTED'] } },
        select: { certificateNumber: true, status: true },
      });
      if (issued) {
        throw new BadRequestException(`The withholding certificate ${issued.certificateNumber} is already ${issued.status.toLowerCase()}: it must be cancelled before this document can be`);
      }
      // Cancel any Bukti Potong certificates generated for this invoice/bill
      await tx.withholdingCertificate.updateMany({
        where: { invoiceId: id, status: { not: 'CANCELLED' } },
        data: { status: 'CANCELLED' },
      });
    }

    const res = await tx.invoice.updateMany({
      where: { id, version: dto.version, status: { not: 'CANCELLED' } },
      data: { status: 'CANCELLED', deferralDue: null, cancelledAt: new Date(), cancelReason: reason, updatedById: actor.userId, version: { increment: 1 } },
    });
    if (res.count === 0) throw new ConflictException(CONCURRENCY_MESSAGE);
    if (!inv.isDownPayment) await this.refreshOrderStatus(tx, inv);
    // Cancelling a posted document reverses ledger entries: its trace is written in the same transaction
    await this.logIn(tx, actor, 'invoicing.document.cancelled', id, { documentNumber: inv.documentNumber, totalAmount: inv.totalAmount.toFixed(2), wasPosted: inv.status === 'POSTED', reason });
  }

  /**
   * Draft credit note copying the original lines. Idempotent while a draft exists. `reinvoice` posts it at once and opens a new
   * draft of the original to correct (Odoo "Reverse and Create Invoice"); all of it happens, or nothing.
   */
  async createCreditNote(actor: InvoicingActor, originalId: string, dto: CreateCreditNoteDto = {}): Promise<CreditNoteResult> {
    if (dto.date) documentDateOf(dto.date, 'credit note date');
    if (dto.reinvoice && actor.canPost === false) throw new ForbiddenException('The credit note is posted at once: you need the permission to post documents');
    if (dto.reinvoice) await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
    // The original is locked while the draft is looked up and created: parallel requests (a double click) queue here and the
    // later ones find the draft the first one made, instead of each creating its own
    const result = await this.prisma.$transaction(async (tx) => {
      if ((await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, [originalId])) === 0) throw new NotFoundException('Origin document not found');
      const note = await this.createCreditNoteIn(tx, actor, originalId, dto);
      if (!dto.reinvoice) return { ...note, replacement: null };
      if (!note.created) throw new ConflictException('This document already has a draft credit note. Post or delete it first.');
      await this.postIn(tx, actor, note.invoice.id, 1);
      const original = await tx.invoice.findUniqueOrThrow({ where: { id: originalId }, include: { lines: { orderBy: { sequence: 'asc' } } } });
      const replacement = await this.copyAsDraft(tx, actor, original, {
        invoiceDate: dto.date ? new Date(dto.date) : jakartaDay(),
        // The vendor's number stays on the credited bill, where it is unique
        vendorReference: DOCUMENT_TYPES[original.documentType].side === 'CUSTOMER' ? original.vendorReference : null,
        reversedInvoiceId: null,
      });
      return { ...note, invoice: toRef(await tx.invoice.findUniqueOrThrow({ where: { id: note.invoice.id }, select: invoiceRefSelect })), replacement };
    }, TX_OPTIONS);
    if (result.created) await this.log(actor, 'invoicing.credit_note.created', result.invoice.id, { originalId, reason: dto.reason ?? null });
    if (result.replacement) await this.emitPosted(actor, result.invoice.id);
    return result;
  }

  private async createCreditNoteIn(tx: Prisma.TransactionClient, actor: InvoicingActor, originalId: string, dto: CreateCreditNoteDto): Promise<{ invoice: InvoiceRef; created: boolean }> {
    const original = await tx.invoice.findFirst({
      where: { id: originalId, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { lines: { orderBy: { sequence: 'asc' } } },
    });
    if (!original) throw new NotFoundException('Origin document not found');
    if (original.status !== 'POSTED') throw new BadRequestException('A credit note can only be created for a posted document');
    if (DOCUMENT_TYPES[original.documentType].isCreditNote) throw new BadRequestException('A credit note cannot be created from a credit note');

    const draft = await tx.invoice.findFirst({ where: { reversedInvoiceId: originalId, status: 'DRAFT' }, select: invoiceRefSelect });
    if (draft) return { invoice: toRef(draft), created: false };

    const credited = await tx.invoice.aggregate({ where: { reversedInvoiceId: originalId, status: 'POSTED' }, _sum: { totalAmount: true } });
    if ((credited._sum.totalAmount ?? ZERO).gte(original.totalAmount)) {
      throw new BadRequestException('The full amount of this document is already credited');
    }
    if (dto.journalId) await this.assertDocumentJournal(tx, actor, dto.journalId, DOCUMENT_TYPES[original.documentType].side);
    if (original.isDownPayment && original.documentType === 'CUSTOMER_INVOICE') {
      const left = original.totalAmount.sub(credited._sum.totalAmount ?? ZERO).sub(await this.quantities.deductedAmount(tx, originalId));
      if (!left.gt(0)) throw new BadRequestException('This down payment was already deducted on a final invoice: credit that invoice instead');
    }

    const lines: LineCreate[] = original.lines.map((l, i) => ({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      sequence: i + 1,
      lineKind: l.lineKind,
      productId: l.productId,
      productNameSnapshot: l.productNameSnapshot,
      productSkuSnapshot: l.productSkuSnapshot,
      productTypeSnapshot: l.productTypeSnapshot,
      description: l.description,
      quantity: l.quantity,
      uomId: l.uomId,
      uomNameSnapshot: l.uomNameSnapshot,
      unitPrice: l.unitPrice,
      discountPercent: l.discountPercent,
      subtotal: l.subtotal,
      discountAmount: l.discountAmount,
      totalAmount: l.totalAmount,
      salesOrderLineId: l.salesOrderLineId,
      purchaseOrderLineId: l.purchaseOrderLineId,
      downPaymentInvoiceId: l.downPaymentInvoiceId,
      // A credit note reverses the original's tax & withholding exactly as charged (snapshot, not the current code)
      taxCodeId: l.taxCodeId,
      taxNameSnapshot: l.taxNameSnapshot,
      taxRate: l.taxRate,
      taxDppNumerator: l.taxDppNumerator,
      taxDppDenominator: l.taxDppDenominator,
      taxPriceIncluded: l.taxPriceIncluded,
      taxBase: l.taxBase,
      taxAmount: l.taxAmount,
      withholdingTaxCodeId: l.withholdingTaxCodeId,
      withholdingTaxNameSnapshot: l.withholdingTaxNameSnapshot,
      withholdingTaxType: l.withholdingTaxType,
      withholdingTaxObjectCode: l.withholdingTaxObjectCode,
      withholdingTaxRate: l.withholdingTaxRate,
      withholdingTaxAmount: l.withholdingTaxAmount,
      analyticDistribution: l.analyticDistribution ?? Prisma.DbNull,
      deferredStartDate: l.deferredStartDate,
      deferredEndDate: l.deferredEndDate,
      deductiblePercent: l.deductiblePercent,
    }));
    const created = await tx.invoice.create({
      data: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        documentType: creditNoteTypeFor(original.documentType),
        isDownPayment: original.isDownPayment,
        partnerId: original.partnerId,
        partnerNameSnapshot: original.partnerNameSnapshot,
        partnerAddressSnapshot: original.partnerAddressSnapshot,
        partnerTaxIdTypeSnapshot: original.partnerTaxIdTypeSnapshot,
        partnerTaxIdSnapshot: original.partnerTaxIdSnapshot,
        partnerNitkuSnapshot: original.partnerNitkuSnapshot,
        currencyCode: original.currencyCode,
        salesOrderId: original.salesOrderId,
        purchaseOrderId: original.purchaseOrderId,
        reversedInvoiceId: original.id,
        journalId: dto.journalId ?? original.journalId,
        salespersonId: original.salespersonId,
        ...(dto.date ? { invoiceDate: new Date(dto.date) } : {}),
        notes: `Koreksi atas ${original.documentNumber}${dto.reason?.trim() ? `: ${dto.reason.trim()}` : ''}`,
        taxDiscountPercent: original.taxDiscountPercent,
        // The full reversal takes back the same rounding; editing its lines works it out again
        ...withRounding(totalsOf(lines), original),
        createdById: actor.userId,
        lines: { create: lines },
      },
      select: invoiceRefSelect,
    });
    return { invoice: toRef(created), created: true };
  }
  /** The first of these users who still works in the company */
  async salespersonOf(actor: InvoicingActor, ...candidates: Array<string | null | undefined>): Promise<string | null> {
    if (!candidates.some(Boolean)) return null;
    const active = new Set((await companyUsers(this.prisma, actor.tenantId, actor.companyId)).map((u) => u.id));
    return candidates.find((id) => id && active.has(id)) ?? null;
  }

  private async assertDocumentJournal(db: Prisma.TransactionClient | PrismaService, actor: InvoicingActor, journalId: string, side: 'CUSTOMER' | 'VENDOR'): Promise<void> {
    const type = side === 'VENDOR' ? 'PURCHASE' : 'SALES';
    const found = await db.financialJournal.count({ where: { id: journalId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, type } });
    if (!found) throw new BadRequestException(`Choose an active ${type.toLowerCase()} journal of this company`);
  }

  /** The "Other info" of a document, checked: what its side does not have is left out. `existing`: only what the request carries changes. */
  private async otherInfo(actor: InvoicingActor, partnerId: string, dto: DocumentOtherInfoDto, documentType: InvoiceDocumentType, existing?: Invoice, isLinked = false) {
    const vendor = DOCUMENT_TYPES[documentType].side === 'VENDOR';
    if (dto.isReceipt && documentType !== 'VENDOR_BILL') throw new BadRequestException('Only a vendor bill can be a receipt');
    if (vendor && dto.accountingDate) documentDateOf(dto.accountingDate, 'accounting date');
    if (dto.deliveryDate) documentDateOf(dto.deliveryDate, 'delivery date');
    if (dto.autoPostUntil) documentDateOf(dto.autoPostUntil, 'auto-post end date');
    const autoPost = dto.autoPost ?? ((existing?.autoPost ?? 'no') as AutoPostMode);
    // Such a draft reaches the ledger by itself: who sets it up or changes it must be allowed to post
    if (autoPost !== 'no' && actor.canPost === false) throw new ForbiddenException('A document that posts itself can only be changed by a user who may post documents');
    if (REPEAT_MONTHS[autoPost] && isLinked) throw new BadRequestException('A document made from an order or another document cannot repeat');
    if (vendor && dto.partnerBankAccountId) {
      const account = await this.prisma.contactBankAccount.count({ where: { id: dto.partnerBankAccountId, contactId: partnerId, tenantId: actor.tenantId, companyId: actor.companyId } });
      if (!account) throw new BadRequestException('The bank account does not belong to this vendor');
    }
    if (dto.fiscalPositionId && dto.fiscalPositionId !== existing?.fiscalPositionId) {
      const position = await this.prisma.fiscalPosition.count({ where: { id: dto.fiscalPositionId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true } });
      if (!position) throw new BadRequestException('Fiscal position not found or archived');
    }
    if (dto.journalId && dto.journalId !== existing?.journalId) await this.assertDocumentJournal(this.prisma, actor, dto.journalId, vendor ? 'VENDOR' : 'CUSTOMER');
    if (!vendor && dto.salespersonId !== existing?.salespersonId) await assertCompanyUser(this.prisma, actor.tenantId, actor.companyId, dto.salespersonId, 'The salesperson');
    const text = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);
    const day = (v: string | null | undefined) => (v === undefined ? undefined : v ? new Date(v) : null);
    const partnerChanged = existing !== undefined && existing.partnerId !== partnerId;
    return {
      ...(vendor
        ? {
            accountingDate: day(dto.accountingDate),
            paymentReference: text(dto.paymentReference),
            partnerBankAccountId: dto.partnerBankAccountId === undefined && partnerChanged ? null : dto.partnerBankAccountId,
            isReceipt: dto.isReceipt,
          }
        : { ...(dto.deliveryAddress === undefined ? {} : { deliveryAddress: text(dto.deliveryAddress) }), deliveryDate: day(dto.deliveryDate), ...(dto.salespersonId === undefined ? {} : { salespersonId: dto.salespersonId || null }) }),
      preferredMethod: text(dto.preferredMethod),
      fiscalPositionId: dto.fiscalPositionId,
      journalId: dto.journalId,
      incoterm: dto.incoterm === undefined ? undefined : dto.incoterm || null,
      incotermLocation: text(dto.incotermLocation),
      autoPost,
      autoPostUntil: REPEAT_MONTHS[autoPost] ? day(dto.autoPostUntil) : null,
      autoPostError: null,
      // A change by someone who may not review takes the mark off again
      reviewed: actor.canReview ? dto.reviewed : false,
    };
  }

  /** The discount percentage the line taxes are computed after ("Always (upon invoice)"), or 0 */
  private async taxDiscountPercent(actor: InvoicingActor, paymentTermId?: string | null): Promise<Prisma.Decimal> {
    if (!paymentTermId) return ZERO;
    const term = await this.prisma.paymentTerm.findFirst({ where: { id: paymentTermId, tenantId: actor.tenantId, companyId: actor.companyId } });
    return term?.earlyDiscount && term.discountComputation === 'mixed' ? term.discountPercent : ZERO;
  }

  /** What an early payer saves and until when, frozen when the invoice or bill is posted (Odoo: on the receivable line) */
  private async earlyDiscountSnapshot(tx: Prisma.TransactionClient, inv: Invoice) {
    const none = { earlyDiscountDate: null, earlyDiscountAmount: null, earlyDiscountComputation: null };
    if (DOCUMENT_TYPES[inv.documentType].isCreditNote || inv.isDownPayment || !inv.paymentTermId) return none;
    const term = await tx.paymentTerm.findFirst({ where: { id: inv.paymentTermId, companyId: inv.companyId } });
    // Lines already taxed after a discount keep it, whatever the term says now
    const mixed = inv.taxDiscountPercent.gt(0);
    if (!term || (!mixed && !term.earlyDiscount)) return none;
    const computation: EarlyDiscountComputation = mixed ? 'mixed' : term.discountComputation === 'included' ? 'included' : 'excluded';
    const rounding = inv.cashRoundingStrategy === 'add_invoice_line' ? inv.cashRoundingAmount : ZERO;
    const untaxed = inv.totalAmount.add(inv.withholdingTaxTotal).sub(inv.taxTotal).sub(rounding);
    let amount = new Prisma.Decimal(earlyDiscountAmount(inv.totalAmount.toFixed(2), untaxed.toFixed(2), (mixed ? inv.taxDiscountPercent : term.discountPercent).toFixed(2), computation));
    if (inv.cashRoundingId) {
      const r = await tx.cashRounding.findUniqueOrThrow({ where: { id: inv.cashRoundingId } });
      amount = amount.sub(cashRoundingDifference(inv.totalAmount.sub(amount).toFixed(2), r.rounding.toFixed(2), r.method as CashRoundingMethod));
    }
    if (!amount.gt(0) || amount.gte(inv.totalAmount)) return none;
    const date = new Date(inv.invoiceDate);
    date.setUTCDate(date.getUTCDate() + term.discountDays);
    return { earlyDiscountDate: date, earlyDiscountAmount: amount, earlyDiscountComputation: computation };
  }

  private async totalsWithRounding(actor: InvoicingActor, totals: Totals, roundingId?: string | null): Promise<Totals & Rounded> {
    const none = { cashRoundingId: null, cashRoundingStrategy: null, cashRoundingAmount: ZERO };
    if (!roundingId) return { ...totals, ...none };
    const r = await this.prisma.cashRounding.findFirst({ where: { id: roundingId, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!r) throw new BadRequestException('Cash rounding not found');
    // "Modify tax amount" has nowhere to go without a tax (Odoo skips it too)
    const skip = r.strategy === 'biggest_tax' && totals.taxTotal.isZero();
    const amount = skip ? '0' : cashRoundingDifference(totals.totalAmount.toFixed(2), r.rounding.toFixed(2), r.method as CashRoundingMethod);
    return withRounding(totals, { cashRoundingId: r.id, cashRoundingStrategy: r.strategy, cashRoundingAmount: new Prisma.Decimal(amount) });
  }

  async resolvePartner(actor: InvoicingActor, partnerId: string, side: 'CUSTOMER' | 'VENDOR'): Promise<InvoicePartner> {
    const contact = await this.prisma.contact.findFirst({
      where: { id: partnerId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true },
      include: { addresses: { orderBy: { isPrimary: 'desc' } } },
    });
    if (!contact) throw new BadRequestException('Partner not found, inactive, or belongs to another company');
    if (side === 'CUSTOMER' && !contact.isCustomer) throw new BadRequestException(`Contact "${contact.name}" is not marked as a customer`);
    if (side === 'VENDOR' && !contact.isVendor) throw new BadRequestException(`Contact "${contact.name}" is not marked as a vendor`);
    // A customer invoice is addressed to the invoice address of the customer (the main one when none is typed as such)
    const a = pickAddress(contact.addresses, side === 'CUSTOMER' ? 'INVOICE' : 'CONTACT');
    return {
      id: contact.id,
      name: contact.name,
      address: a ? [a.street, a.street2, a.city, a.province, a.postalCode].filter(Boolean).join(', ') : null,
      deliveryAddress: addressLine(contact.addresses.find((d) => d.type === 'DELIVERY')),
      taxIdType: contact.taxIdType,
      taxIdNumber: contact.taxIdNumber,
      nitku: contact.nitku,
      salespersonId: contact.salespersonId,
    };
  }

  /**
   * A vendor reference is unique per vendor, but the database holds no unique index for it (it is case-insensitive and does not
   * count cancelled bills). The check and the write therefore run under a transaction lock keyed by vendor and reference.
   */
  private async lockAndCheckVendorReference(tx: Prisma.TransactionClient, actor: InvoicingActor, partnerId: string, reference: string, documentType: InvoiceDocumentType, excludeId?: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`vendor-ref:${actor.companyId}:${partnerId}:${reference.toLowerCase()}`}))`;
    await this.assertUniqueVendorReference(tx, actor, partnerId, reference, documentType, excludeId);
  }

  /** Duplicate vendor references are blocked per vendor within the company (cancelled bills excluded). */
  private async assertUniqueVendorReference(db: Prisma.TransactionClient | PrismaService, actor: InvoicingActor, partnerId: string, reference: string, documentType: InvoiceDocumentType, excludeId?: string) {
    const clash = await db.invoice.findFirst({
      where: {
        companyId: actor.companyId,
        partnerId,
        documentType,
        status: { not: 'CANCELLED' },
        vendorReference: { equals: reference, mode: 'insensitive' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { documentNumber: true },
    });
    if (clash) {
      const kind = documentType === 'VENDOR_BILL' ? 'bill' : 'refund';
      throw new ConflictException(`Bill reference "${reference}" is already used on ${clash.documentNumber ?? `another draft ${kind}`} for this vendor`);
    }
  }

  /** Tax codes of the lines (SALE for the customer side, PURCHASE for the vendor side), validated once per request. */
  private resolveLineTaxes(actor: InvoicingActor, input: InvoiceLineDto[], side: 'CUSTOMER' | 'VENDOR') {
    const scope = side === 'CUSTOMER' ? 'SALE' : 'PURCHASE';
    const taxIds = input.map((l) => l.taxCodeId).filter((v): v is string => Boolean(v));
    const whtIds = input.map((l) => l.withholdingTaxCodeId).filter((v): v is string => Boolean(v));
    return Promise.all([
      this.taxes.resolveForLines(this.prisma, actor.tenantId, actor.companyId, taxIds, scope),
      this.taxes.resolveWithholdingForLines(this.prisma, actor.tenantId, actor.companyId, whtIds, scope),
    ]);
  }

  private async buildManualLines(actor: InvoicingActor, input: InvoiceLineDto[], side: 'CUSTOMER' | 'VENDOR'): Promise<LineCreate[]> {
    const productIds = input.map((l) => l.productId).filter((v): v is string => Boolean(v));
    const uomIds = input.map((l) => l.uomId).filter((v): v is string => Boolean(v));
    const [[taxCodes, whtCodes], products, uoms] = await Promise.all([
      this.resolveLineTaxes(actor, input, side),
      this.prisma.product.findMany({
        where: { id: { in: productIds }, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true },
        include: { baseUom: true },
      }),
      this.prisma.uom.findMany({ where: { id: { in: uomIds }, tenantId: actor.tenantId, isActive: true } }),
    ]);
    const distributions = await Promise.all(input.map((l) => validateDistribution(this.prisma, actor.tenantId, actor.companyId, l.analyticDistribution)));
    return input.map((l, i) => {
      const product = l.productId ? products.find((p) => p.id === l.productId) : undefined;
      if (l.productId && !product) throw new BadRequestException('Product not found, inactive, or belongs to another company');
      const uom = l.uomId ? uoms.find((u) => u.id === l.uomId) : product?.baseUom;
      if (l.uomId && !uom) throw new BadRequestException('Unit of measure not found or inactive');
      if (product && uom && uom.categoryId !== product.baseUom.categoryId) {
        throw new BadRequestException(`Unit "${uom.name}" does not match the unit category of product "${product.name}"`);
      }
      if (!product && !l.description?.trim()) throw new BadRequestException('A line without a product needs a description');
      const quantity = new Prisma.Decimal(l.quantity);
      const unitPrice = new Prisma.Decimal(l.unitPrice);
      const discountPercent = new Prisma.Decimal(l.discountPercent ?? 0);
      const tax = taxSnapshotOf(
        l.taxCodeId ? taxCodes.get(l.taxCodeId)! : null,
        l.withholdingTaxCodeId ? whtCodes.get(l.withholdingTaxCodeId)! : null,
      );
      return {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        sequence: i + 1,
        lineKind: 'PRODUCT',
        productId: product?.id ?? null,
        productNameSnapshot: product?.name ?? l.description!.trim().slice(0, 255),
        productSkuSnapshot: product?.internalReference ?? null,
        productTypeSnapshot: product?.productType ?? null,
        description: l.description?.trim() || null,
        quantity,
        uomId: uom?.id ?? null,
        uomNameSnapshot: uom?.name ?? null,
        unitPrice,
        discountPercent,
        analyticDistribution: distributionJson(distributions[i]!),
        ...(side === 'VENDOR' ? deferralFields(l, product?.productType === 'GOODS' || Boolean(product?.landedCostOk)) : revenueDeferral(l)),
        ...tax,
        ...taxedLineAmounts(quantity, unitPrice, discountPercent, taxRuleOfLine(tax), withholdingRuleOfLine(tax)),
      };
    });
  }

  /**
   * Generated documents keep their product, unit and source links; only quantity, price,
   * discount and description may change. Down-payment deductions are server-controlled.
   */
  private async applyLinkedLineEdits(
    actor: InvoicingActor,
    existing: InvoiceLine[],
    input: InvoiceLineDto[],
    side: 'CUSTOMER' | 'VENDOR',
    givenBack?: Map<number, boolean>,
  ): Promise<LineCreate[]> {
    if (input.length !== existing.length) {
      throw new BadRequestException('Lines of a document created from an order or an origin invoice cannot be added or removed');
    }
    const scope = side === 'CUSTOMER' ? 'SALE' : 'PURCHASE';
    // An unchanged code keeps the line's snapshot (credit notes reverse the original tax even if the code is archived)
    // Down-payment and deduction lines keep the tax the server set (input ignored)
    // A discount line (a loyalty reward of the order) keeps its price and tax too: only its quantity can be changed
    const isDiscount = (l: InvoiceLine) => l.lineKind === 'PRODUCT' && l.unitPrice.lt(0);
    const wantedTax = (i: number) => (existing[i]!.lineKind === 'PRODUCT' && !isDiscount(existing[i]!) ? input[i]!.taxCodeId ?? null : existing[i]!.taxCodeId);
    const changedTax = existing.flatMap((l, i) => (wantedTax(i) && wantedTax(i) !== l.taxCodeId ? [wantedTax(i)!] : []));
    const wantedWht = (i: number) =>
      existing[i]!.lineKind === 'PRODUCT' && !isDiscount(existing[i]!)
        ? input[i]!.withholdingTaxCodeId !== undefined
          ? input[i]!.withholdingTaxCodeId
          : existing[i]!.withholdingTaxCodeId
        : existing[i]!.withholdingTaxCodeId;
    const changedWht = existing.flatMap((l, i) => (wantedWht(i) && wantedWht(i) !== l.withholdingTaxCodeId ? [wantedWht(i)!] : []));

    const [taxCodes, whtCodes] = await Promise.all([
      this.taxes.resolveForLines(this.prisma, actor.tenantId, actor.companyId, changedTax, scope),
      this.taxes.resolveWithholdingForLines(this.prisma, actor.tenantId, actor.companyId, changedWht, scope),
    ]);

    // Analytic tags stay editable on generated documents (they never change amounts)
    const distributions = await Promise.all(
      input.map((e, i) =>
        e.analyticDistribution === undefined || existing[i]!.lineKind !== 'PRODUCT'
          ? Promise.resolve(undefined)
          : validateDistribution(this.prisma, actor.tenantId, actor.companyId, e.analyticDistribution),
      ),
    );
    return existing.map((line, i) => {
      const edit = input[i]!;
      const keep = line.lineKind === 'DOWN_PAYMENT_DEDUCTION';
      const quantity = keep ? (givenBack ? (givenBack.get(i) ? ONE : ZERO) : line.quantity) : new Prisma.Decimal(edit.quantity);
      const fixedPrice = keep || isDiscount(line);
      const unitPrice = fixedPrice ? line.unitPrice : new Prisma.Decimal(edit.unitPrice);
      const discountPercent = fixedPrice ? line.discountPercent : new Prisma.Decimal(edit.discountPercent ?? 0);
      const { id: _id, invoiceId: _inv, accountId: _acc, analyticDistribution: keptDistribution, ...rest } = line;
      const wantT = wantedTax(i);
      const wantW = wantedWht(i);
      const ppnPart = wantT === line.taxCodeId
        ? {
            taxCodeId: line.taxCodeId,
            taxNameSnapshot: line.taxNameSnapshot,
            taxRate: line.taxRate,
            taxDppNumerator: line.taxDppNumerator,
            taxDppDenominator: line.taxDppDenominator,
            taxPriceIncluded: line.taxPriceIncluded,
          }
        : taxSnapshotOf(wantT ? taxCodes.get(wantT)! : null, null);
      const whtPart = wantW === line.withholdingTaxCodeId
        ? {
            withholdingTaxCodeId: line.withholdingTaxCodeId,
            withholdingTaxNameSnapshot: line.withholdingTaxNameSnapshot,
            withholdingTaxType: line.withholdingTaxType,
            withholdingTaxObjectCode: line.withholdingTaxObjectCode,
            withholdingTaxRate: line.withholdingTaxRate,
          }
        : (() => {
            const s = taxSnapshotOf(null, wantW ? whtCodes.get(wantW)! : null);
            return {
              withholdingTaxCodeId: s.withholdingTaxCodeId,
              withholdingTaxNameSnapshot: s.withholdingTaxNameSnapshot,
              withholdingTaxType: s.withholdingTaxType,
              withholdingTaxObjectCode: s.withholdingTaxObjectCode,
              withholdingTaxRate: s.withholdingTaxRate,
            };
          })();
      const tax = { ...ppnPart, ...whtPart };
      return {
        ...rest,
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        description: keep ? line.description : edit.description?.trim() || null,
        analyticDistribution: distributions[i] === undefined ? (keptDistribution ?? Prisma.DbNull) : distributionJson(distributions[i]!),
        ...(keep || line.lineKind !== 'PRODUCT' ? {} : side === 'VENDOR' ? deferralFields(edit, line.productTypeSnapshot === 'GOODS') : revenueDeferral(edit)),
        quantity,
        unitPrice,
        discountPercent,
        ...tax,
        ...taxedLineAmounts(quantity, unitPrice, discountPercent, taxRuleOfLine(tax), withholdingRuleOfLine(tax)),
      };
    });
  }

  /**
   * Which down payment deduction lines of a credit note draft are given back. Odoo reverses the deduction with the invoice, so by
   * default it is given back by the credit note that completes the credit of every quantity as invoiced (a full credit note, or the
   * last of several), once. A partial credit note leaves the down payment deducted unless the line is selected (`reverseDownPayment`).
   */
  private async deductionsGivenBack(creditNote: Invoice & { lines: InvoiceLine[] }, input: InvoiceLineDto[]): Promise<Map<number, boolean>> {
    const origin = await this.prisma.invoice.findUniqueOrThrow({ where: { id: creditNote.reversedInvoiceId! }, include: { lines: { orderBy: { sequence: 'asc' } } } });
    const earlier = await this.prisma.invoice.findMany({ where: { reversedInvoiceId: origin.id, status: 'POSTED' }, include: { lines: true } });
    const earlierQuantity = (sequence: number) => earlier.reduce((sum, other) => sum.add(other.lines.find((l) => l.sequence === sequence)?.quantity ?? ZERO), ZERO);
    const completes = creditNote.lines.every((l, i) => {
      const source = origin.lines[i];
      return l.lineKind !== 'PRODUCT' || (source !== undefined && input[i] !== undefined && earlierQuantity(source.sequence).add(input[i]!.quantity).eq(source.quantity));
    });
    const result = new Map<number, boolean>();
    creditNote.lines.forEach((l, i) => {
      if (l.lineKind !== 'DOWN_PAYMENT_DEDUCTION') return;
      const alreadyGivenBack = earlier.some((other) => (other.lines.find((x) => x.sequence === origin.lines[i]?.sequence)?.quantity ?? ZERO).gt(0));
      result.set(i, input[i]?.reverseDownPayment ?? (completes && !alreadyGivenBack));
    });
    return result;
  }

  /**
   * Vendor bill lines of goods whose category costs at the STANDARD price with automated valuation: billed amount minus the
   * standard value of the billed quantity (what the receipt was valued at). Positive when the bill is dearer than standard.
   */
  private async standardPriceDifferences(
    tx: Prisma.TransactionClient,
    companyId: string,
    inv: Invoice & { lines: InvoiceLine[] },
    vendorSide: boolean,
    landedProductIds: Set<string>,
  ): Promise<Map<string, Prisma.Decimal>> {
    const result = new Map<string, Prisma.Decimal>();
    if (!vendorSide) return result;
    const goods = inv.lines.filter((l) => l.productId && l.productTypeSnapshot === 'GOODS' && !landedProductIds.has(l.productId));
    if (goods.length === 0) return result;
    const products = await tx.product.findMany({
      where: { id: { in: Array.from(new Set(goods.map((l) => l.productId as string))) }, companyId, category: { costingMethod: 'STANDARD', valuationMode: 'AUTOMATED' } },
      select: { id: true, purchasePrice: true, baseUom: { select: { conversionFactor: true } } },
    });
    if (products.length === 0) return result;
    const byId = new Map(products.map((p) => [p.id, p]));
    const uoms = await tx.uom.findMany({ where: { id: { in: goods.map((l) => l.uomId).filter((v): v is string => Boolean(v)) } }, select: { id: true, conversionFactor: true } });
    const factor = new Map(uoms.map((u) => [u.id, u.conversionFactor]));
    for (const line of goods) {
      const product = byId.get(line.productId as string);
      if (!product) continue;
      const lineFactor = line.uomId ? factor.get(line.uomId) : null;
      const baseQty = lineFactor ? line.quantity.mul(lineFactor).div(product.baseUom.conversionFactor) : line.quantity;
      const standardValue = baseQty.mul(product.purchasePrice ?? 0).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      const diff = lineUntaxed(line).sub(standardValue);
      if (!diff.isZero()) result.set(line.id, diff);
    }
    return result;
  }

  /** Account per line follows docs/phase-11-invoicing-plan.md §4; the partner line carries the net document total. */
  private async buildEntryLines(tx: Prisma.TransactionClient, companyId: string, inv: Invoice & { lines: InvoiceLine[] }) {
    const meta = DOCUMENT_TYPES[inv.documentType];
    // Lines of landed cost products (freight, insurance, duty) wait on 1310 until a landed cost spreads them over receipts
    const landedProductIds = new Set(
      meta.side === 'VENDOR'
        ? (await tx.product.findMany({ where: { id: { in: inv.lines.map((l) => l.productId).filter((v): v is string => Boolean(v)) }, landedCostOk: true }, select: { id: true } })).map((p) => p.id)
        : [],
    );
    const roleFor = (line: InvoiceLine): AccountRole => {
      if (meta.side === 'CUSTOMER') return line.lineKind === 'PRODUCT' ? 'SALES_REVENUE' : 'CUSTOMER_DOWN_PAYMENT';
      if (line.productId && landedProductIds.has(line.productId)) return 'LANDED_COST_CLEARING';
      return line.productTypeSnapshot === 'GOODS' ? 'STOCK_PURCHASE_CLEARING' : 'PURCHASE_EXPENSE';
    };
    const whtRoleFor = (type: WithholdingTaxType): AccountRole => {
      if (meta.side === 'VENDOR') {
        if (type === 'PPH_23') return 'WITHHOLDING_PAYABLE_23';
        if (type === 'PPH_4_2') return 'WITHHOLDING_PAYABLE_4_2';
        if (type === 'PPH_21') return 'WITHHOLDING_PAYABLE_21';
        return 'WITHHOLDING_PAYABLE_22';
      }
      if (type === 'PPH_23') return 'PREPAID_TAX_23';
      if (type === 'PPH_4_2') return 'PREPAID_TAX_4_2';
      if (type === 'PPH_21') {
        throw new BadRequestException('PPh 21 withholding is only supported on vendor bills; it cannot be posted on customer documents');
      }
      return 'PREPAID_TAX_22';
    };
    const whtLabelFor = (type: WithholdingTaxType): string => {
      const prefix = meta.side === 'VENDOR' ? 'Utang' : 'Pajak Dibayar di Muka';
      if (type === 'PPH_23') return `${prefix} PPh Pasal 23`;
      if (type === 'PPH_4_2') return `${prefix} PPh Final Pasal 4(2)`;
      if (type === 'PPH_21') return `${prefix} PPh Pasal 21`;
      return `${prefix} PPh Pasal 22`;
    };

    const accounts = new Map<AccountRole, string>();
    const accountId = async (role: AccountRole) => {
      if (!accounts.has(role)) accounts.set(role, (await this.ledger.accountByRole(tx, companyId, role)).id);
      return accounts.get(role)!;
    };

    // Customer invoices and vendor credit notes credit the line accounts; the mirror types debit them
    const lineOnCredit = (meta.side === 'CUSTOMER') !== meta.isCreditNote;
    const entryLines: PostingLine[] = [];
    const lineAccounts = new Map<string, string>();
    const push = (account: string, label: string, amount: Prisma.Decimal, analyticDistribution?: Record<string, number> | null) => {
      if (amount.isZero()) return;
      const credit = amount.gte(0) === lineOnCredit;
      entryLines.push({
        accountId: account,
        partnerId: inv.partnerId,
        label,
        ...(credit ? { credit: amount.abs() } : { debit: amount.abs() }),
        ...(analyticDistribution ? { analyticDistribution } : {}),
      });
    };
    const priceDiffs = await this.standardPriceDifferences(tx, companyId, inv, meta.side === 'VENDOR', landedProductIds);
    const priceDiffAccount = priceDiffs.size
      ? await tx.financialAccount.findUnique({ where: { companyId_role: { companyId, role: 'PURCHASE_PRICE_DIFFERENCE' } }, select: { id: true, isActive: true } })
      : null;
    let privateTotal = ZERO;
    for (const line of inv.lines) {
      const role = roleFor(line);
      const id = await accountId(role);
      lineAccounts.set(line.id, id);
      if (role !== 'PURCHASE_EXPENSE' && role !== 'SALES_REVENUE' && (line.deferredStartDate || !line.deductiblePercent.eq(100))) throw new BadRequestException(EXPENSE_LINES_ONLY);
      // Standard cost (Odoo anglo-saxon price difference): the clearing account takes the goods at the standard price the
      // receipt used and the difference goes to the price difference account, so the clearing nets to zero. Without an
      // active price difference account the bill posts as before (Odoo skips the lines as well).
      const diff = priceDiffAccount?.isActive ? (priceDiffs.get(line.id) ?? null) : null;
      push(id, line.productNameSnapshot, diff ? lineUntaxed(line).sub(diff) : lineUntaxed(line), readDistribution(line.analyticDistribution));
      if (diff) push(priceDiffAccount!.id, `${line.productNameSnapshot} (selisih harga)`, diff, readDistribution(line.analyticDistribution));
      // The share that is not a business expense leaves the expense account, and its PPN cannot be credited
      const privateNet = privatePart(line, lineUntaxed(line));
      push(id, `${line.productNameSnapshot} (bagian pribadi)`, privateNet.neg(), readDistribution(line.analyticDistribution));
      privateTotal = privateTotal.add(privateNet).add(privatePart(line, line.taxAmount));
    }
    if (!privateTotal.isZero()) push(await accountId('PRIVATE_EXPENSE'), 'Bagian pribadi', privateTotal);
    // PPN: output tax on the customer side, creditable input tax on the vendor side
    // Split by each tax code's distribution; a part without an account goes to the PPN account. A tax due on payment
    // waits on its transition account, and adjustPaid moves it on as the document is paid.
    const cashBasis: CashBasisPart[] = [];
    const taxParts = await taxPostings(tx, companyId, inv.lines.map((l) => ({ taxCodeId: l.taxCodeId, taxAmount: l.taxAmount.sub(privatePart(l, l.taxAmount)) })), meta.isCreditNote ? 'refund' : 'invoice');
    if (inv.cashRoundingStrategy === 'biggest_tax' && !inv.cashRoundingAmount.isZero()) {
      const biggest = taxParts.reduce((a, b) => (b.amount.abs().gt(a.amount.abs()) ? b : a), taxParts[0]);
      if (!biggest) throw new BadRequestException('Cash rounding "Modify tax amount" needs a tax on the document');
      biggest.amount = biggest.amount.add(inv.cashRoundingAmount);
    }
    for (const part of taxParts) {
      if (part.amount.isZero()) continue;
      const account = part.accountId ?? (await accountId(meta.side === 'CUSTOMER' ? 'VAT_OUTPUT' : 'VAT_INPUT'));
      const label = meta.side === 'CUSTOMER' ? 'PPN Keluaran' : 'PPN Masukan';
      // A document of 0 (fully covered by a down payment) is never paid, so nothing may wait for a payment
      const waits = part.transitionAccountId && !inv.totalAmount.isZero();
      push(waits ? part.transitionAccountId! : account, label, part.amount);
      if (waits) cashBasis.push({ from: part.transitionAccountId!, to: account, credit: (lineOnCredit ? part.amount : part.amount.neg()).toFixed(2) });
    }
    // PPh Withholding: sits on the SAME side as the partner receivable/payable (opposite to lineOnCredit),
    // reducing the net receivable/payable while keeping the gross revenue/expense intact.
    const whtByType = new Map<WithholdingTaxType, Prisma.Decimal>();
    for (const line of inv.lines) {
      if (!line.withholdingTaxType || line.withholdingTaxAmount.isZero()) continue;
      whtByType.set(line.withholdingTaxType, (whtByType.get(line.withholdingTaxType) ?? ZERO).add(line.withholdingTaxAmount));
    }
    for (const [type, amount] of whtByType) {
      if (amount.isZero()) continue;
      const acc = await accountId(whtRoleFor(type));
      entryLines.push({
        accountId: acc,
        partnerId: inv.partnerId,
        label: whtLabelFor(type),
        ...(lineOnCredit ? { debit: amount } : { credit: amount }),
      });
    }

    if (inv.cashRoundingStrategy === 'add_invoice_line' && !inv.cashRoundingAmount.isZero()) {
      const r = await tx.cashRounding.findUniqueOrThrow({ where: { id: inv.cashRoundingId! } });
      // Asking a customer more is a gain, paying a vendor more a loss; a credit note reverses the same account
      const account = inv.cashRoundingAmount.gt(0) === (meta.side === 'CUSTOMER') ? r.profitAccountId : r.lossAccountId;
      if (!account) throw new BadRequestException(`Set the profit and loss accounts of the cash rounding "${r.name}"`);
      push(account, r.name, inv.cashRoundingAmount);
    }

    const partnerAccount = await accountId(meta.side === 'CUSTOMER' ? 'RECEIVABLE' : 'PAYABLE');
    entryLines.push({
      accountId: partnerAccount,
      partnerId: inv.partnerId,
      label: `${meta.label} ${inv.partnerNameSnapshot}`,
      ...(lineOnCredit ? { debit: inv.totalAmount } : { credit: inv.totalAmount }),
    });
    return { entryLines, lineAccounts, cashBasis };
  }

  /**
   * Generates Bukti Potong (`WithholdingCertificate`) rows when a regular invoice or bill with PPh withholding is posted.
   * Groups lines by withholding tax code so one Bukti Potong is issued per tax object on the document.
   */
  private async generateWithholdingCertificates(
    tx: Prisma.TransactionClient,
    actor: InvoicingActor,
    inv: Invoice & { lines: InvoiceLine[] },
    documentNumber: string,
    partner: { taxIdType: TaxIdType | null; taxIdNumber: string | null; nitku: string | null },
  ) {
    const groups = new Map<
      string,
      {
        withholdingTaxCodeId: string;
        taxType: WithholdingTaxType;
        taxObjectCode: string;
        taxNameSnapshot: string;
        taxRate: Prisma.Decimal;
        grossAmount: Prisma.Decimal;
        taxAmount: Prisma.Decimal;
      }
    >();

    for (const line of inv.lines) {
      if (!line.withholdingTaxCodeId || !line.withholdingTaxType || line.withholdingTaxAmount.lte(0)) continue;
      const key = `${line.withholdingTaxCodeId ?? ''}|${line.withholdingTaxType}|${line.withholdingTaxObjectCode ?? ''}|${line.withholdingTaxRate.toFixed(2)}`;
      const gross = lineUntaxed(line);
      const existing = groups.get(key);
      if (existing) {
        existing.grossAmount = existing.grossAmount.add(gross);
        existing.taxAmount = existing.taxAmount.add(line.withholdingTaxAmount);
      } else {
        groups.set(key, {
          withholdingTaxCodeId: line.withholdingTaxCodeId,
          taxType: line.withholdingTaxType,
          taxObjectCode: line.withholdingTaxObjectCode ?? '24-104-01',
          taxNameSnapshot: line.withholdingTaxNameSnapshot ?? line.withholdingTaxType,
          taxRate: line.withholdingTaxRate,
          grossAmount: gross,
          taxAmount: line.withholdingTaxAmount,
        });
      }
    }

    if (groups.size === 0) return;
    const isCredit = inv.documentType === 'VENDOR_CREDIT_NOTE' || inv.documentType === 'CUSTOMER_CREDIT_NOTE';
    const direction = inv.documentType === 'VENDOR_BILL' || inv.documentType === 'VENDOR_CREDIT_NOTE' ? 'OUTBOUND_VENDOR' : 'INBOUND_CUSTOMER';
    const reportedPeriod = jakartaDay(inv.invoiceDate).toISOString().slice(0, 7); // YYYY-MM
    const sign = isCredit ? new Prisma.Decimal(-1) : new Prisma.Decimal(1);
    // The certificates of the credited document, by tax code: the correction points at one and keeps its partner identity
    const originals = isCredit && inv.reversedInvoiceId
      ? await tx.withholdingCertificate.findMany({
          where: { invoiceId: inv.reversedInvoiceId, status: { not: 'CANCELLED' }, correctsCertificateId: null },
          orderBy: { createdAt: 'asc' },
        })
      : [];

    for (const g of groups.values()) {
      const certificateNumber = await this.repo.generateNumber(
        tx,
        actor.tenantId,
        actor.companyId,
        'WITHHOLDING_CERTIFICATE',
        isCredit ? 'BUPOT-KOR' : 'BUPOT',
        inv.invoiceDate,
      );
      const original = originals.find((o) => o.withholdingTaxCodeId === g.withholdingTaxCodeId) ?? null;
      await tx.withholdingCertificate.create({
        data: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          invoiceId: inv.id,
          invoiceNumberSnapshot: documentNumber,
          direction,
          status: 'POSTED',
          certificateNumber,
          certificateDate: inv.invoiceDate,
          withholdingTaxCodeId: g.withholdingTaxCodeId,
          taxType: g.taxType,
          taxObjectCode: g.taxObjectCode,
          taxNameSnapshot: g.taxNameSnapshot,
          partnerId: inv.partnerId,
          partnerNameSnapshot: inv.partnerNameSnapshot,
          partnerTaxIdTypeSnapshot: original ? original.partnerTaxIdTypeSnapshot : partner.taxIdType,
          partnerTaxIdSnapshot: original ? original.partnerTaxIdSnapshot : partner.taxIdNumber,
          partnerNitkuSnapshot: original ? original.partnerNitkuSnapshot : partner.nitku,
          grossAmount: g.grossAmount.mul(sign),
          taxRate: g.taxRate,
          taxAmount: g.taxAmount.mul(sign),
          correctsCertificateId: original?.id ?? null,
          reportedPeriod,
          createdById: actor.userId,
        },
      });
    }
  }

  /**
   * The order whose billing status a document affects (its own, or the one of the invoice a credit note credits) follows it:
   * the invoicing status of a sales order, the billing and receipt status of a purchase order.
   */
  private async refreshOrderStatus(
    tx: Prisma.TransactionClient,
    inv: { salesOrderId: string | null; purchaseOrderId: string | null; reversedInvoiceId: string | null },
  ): Promise<void> {
    let { salesOrderId, purchaseOrderId } = inv;
    if (!salesOrderId && !purchaseOrderId && inv.reversedInvoiceId) {
      const credited = await tx.invoice.findUnique({ where: { id: inv.reversedInvoiceId }, select: { salesOrderId: true, purchaseOrderId: true } });
      salesOrderId = credited?.salesOrderId ?? null;
      purchaseOrderId = credited?.purchaseOrderId ?? null;
    }
    if (salesOrderId) await this.quantities.refreshSalesInvoiceStatus(tx, salesOrderId);
    if (purchaseOrderId) await this.quantities.refreshPurchaseStatus(tx, purchaseOrderId);
  }

  private async assertCreditNoteWithinOriginal(tx: Prisma.TransactionClient, cn: Invoice) {
    if (!cn.reversedInvoiceId) return;
    const original = await tx.invoice.findUniqueOrThrow({ where: { id: cn.reversedInvoiceId } });
    if (original.status !== 'POSTED') throw new BadRequestException('The origin document of the credit note is no longer POSTED');
    const credited = await tx.invoice.aggregate({ where: { reversedInvoiceId: original.id, status: 'POSTED' }, _sum: { totalAmount: true } });
    let remaining = original.totalAmount.sub(credited._sum.totalAmount ?? ZERO);
    // What a final invoice already deducted of a down payment was given back through that invoice: crediting it as well would return
    // the same money twice (the deposit liability would end as a debit). Credit-first-then-deduct is capped in order-quantities.
    if (original.isDownPayment && original.documentType === 'CUSTOMER_INVOICE') {
      remaining = remaining.sub(await this.quantities.deductedAmount(tx, original.id));
      if (cn.totalAmount.gt(remaining)) {
        throw new BadRequestException(`The credit note amount ${formatIdr(cn.totalAmount)} exceeds what is left of this down payment (${formatIdr(Prisma.Decimal.max(ZERO, remaining))}): the rest was already deducted on a final invoice`);
      }
    }
    if (cn.totalAmount.gt(remaining)) {
      throw new BadRequestException(`The credit note amount ${formatIdr(cn.totalAmount)} exceeds the remaining creditable amount ${formatIdr(remaining)}`);
    }
  }

  /**
   * A credit note gives back what the original charged: each product line may credit at most the quantity of the original line that
   * earlier posted credit notes did not already credit, and keeps the tax the original charged. Only the total was capped before, so
   * a line of 100000 at a price of 0.01 passed and, counted per order line, made more invoiceable than was ever ordered.
   */
  private async assertCreditNoteLinesWithinOriginal(tx: Prisma.TransactionClient, cn: Invoice & { lines: InvoiceLine[] }) {
    if (!cn.reversedInvoiceId) return;
    const original = await tx.invoice.findUniqueOrThrow({ where: { id: cn.reversedInvoiceId }, include: { lines: { orderBy: { sequence: 'asc' } } } });
    const earlier = await tx.invoice.findMany({ where: { reversedInvoiceId: original.id, status: 'POSTED', id: { not: cn.id } }, include: { lines: { orderBy: { sequence: 'asc' } } } });
    const mine = [...cn.lines].sort((a, b) => a.sequence - b.sequence);
    if (mine.length !== original.lines.length) throw new BadRequestException('The lines of a credit note have to match the lines of its origin document');
    // The deduction of a down payment is a fixed amount: a credit note gives it back whole or not at all, and only once across all credit notes
    mine.forEach((line, i) => {
      if (line.lineKind !== 'DOWN_PAYMENT_DEDUCTION' || line.quantity.isZero()) return;
      const sameLine = (l: InvoiceLine) => l.sequence === original.lines[i]!.sequence;
      if (!line.quantity.eq(1)) throw new BadRequestException(`Line ${i + 1} of the credit note has to give the down payment deduction back whole or not at all`);
      if (earlier.some((other) => other.lines.some((l) => sameLine(l) && !l.quantity.isZero()))) {
        throw new BadRequestException(`An earlier credit note of this invoice already gave the down payment deduction back (line ${i + 1})`);
      }
    });
    mine.forEach((line, i) => {
      const origin = original.lines[i]!;
      if (line.lineKind !== 'PRODUCT') return;
      const credited = earlier.reduce((sum, other) => sum.add(other.lines.find((l) => l.sequence === origin.sequence)?.quantity ?? ZERO), ZERO);
      const room = origin.quantity.sub(credited);
      if (line.quantity.gt(room)) {
        throw new BadRequestException(`Line ${i + 1} of the credit note credits ${line.quantity.toString()} but only ${room.toString()} of the ${origin.quantity.toString()} charged on the origin document is left to credit`);
      }
      // The price after discount may only come down: a higher net unit price would credit more tax and revenue on this line than the
      // origin charged on it, which the quantity and the total cap alone do not catch (value moved from an untaxed to a taxed line)
      const net = (l: InvoiceLine) => l.unitPrice.mul(new Prisma.Decimal(100).sub(l.discountPercent)).div(100);
      if (net(line).gt(net(origin))) {
        throw new BadRequestException(`Line ${i + 1} of the credit note cannot credit a higher price after discount than the origin document line charged`);
      }
      if ((line.taxCodeId ?? null) !== (origin.taxCodeId ?? null) || (line.withholdingTaxCodeId ?? null) !== (origin.withholdingTaxCodeId ?? null)) {
        throw new BadRequestException(`Line ${i + 1} of the credit note has to keep the tax and withholding of the origin document line`);
      }
    });
  }

  /** Settle as much of the original document as the credit note covers. Both rows are already locked. */
  private async applyCreditNote(tx: Prisma.TransactionClient, actor: InvoicingActor, creditNoteId: string, originalId: string, creditTotal: Prisma.Decimal) {
    const original = await tx.invoice.findUniqueOrThrow({ where: { id: originalId } });
    const due = original.totalAmount.sub(original.amountPaid);
    const applied = money(Prisma.Decimal.min(due, creditTotal));
    if (!applied.gt(0)) return ZERO;
    await tx.documentAllocation.create({
      data: { tenantId: actor.tenantId, companyId: actor.companyId, invoiceId: originalId, creditNoteId, amount: applied },
    });
    await this.adjustPaid(tx, originalId, applied, { userId: actor.userId });
    await this.adjustPaid(tx, creditNoteId, applied, { userId: actor.userId });
    return applied;
  }

  /**
   * A credit note posted while its document was fully paid settled nothing. When a payment is cancelled the document is due
   * again, so the posted credit notes that still have an unapplied balance settle it now (oldest first). Rows are locked.
   */
  async reapplyCreditNotes(tx: Prisma.TransactionClient, actor: InvoicingActor, invoiceIds: string[]): Promise<void> {
    for (const invoiceId of Array.from(new Set(invoiceIds))) {
      const creditNotes = await tx.invoice.findMany({
        where: { reversedInvoiceId: invoiceId, status: 'POSTED', tenantId: actor.tenantId, companyId: actor.companyId },
        orderBy: { postedAt: 'asc' },
        select: { id: true, totalAmount: true, amountPaid: true },
      });
      for (const cn of creditNotes) {
        const unapplied = cn.totalAmount.sub(cn.amountPaid);
        if (!unapplied.gt(0)) continue;
        await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, [cn.id]);
        await this.applyCreditNote(tx, actor, cn.id, invoiceId, unapplied);
      }
    }
  }
  // OUTSTANDING CREDITS (Odoo: the "Outstanding credits/debits" widget of an invoice)
  /**
   * What can still be applied to a posted invoice or bill that is not fully paid: the payments of the same partner that hold an
   * amount no document uses (advances, overpayments) and the posted credit notes with a balance left. Any of them can be applied
   * to any open document of the partner, not only to the one it came from.
   */
  async outstandingCredits(actor: InvoicingActor, invoiceId: string): Promise<OutstandingCreditDto[]> {
    const inv = await this.prisma.invoice.findFirst({
      where: { id: invoiceId, tenantId: actor.tenantId, companyId: actor.companyId },
      select: { documentType: true, status: true, partnerId: true, totalAmount: true, amountPaid: true, isDownPayment: true },
    });
    if (!inv) throw new NotFoundException('Document not found');
    const meta = DOCUMENT_TYPES[inv.documentType];
    if (inv.status !== 'POSTED' || !inv.totalAmount.sub(inv.amountPaid).gt(0)) return [];
    if (meta.isCreditNote) {
      // The other way round: the open documents this credit note can still settle (`applyCredit` on the document)
      if (inv.isDownPayment) return [];
      const open = await this.prisma.invoice.findMany({
        where: { tenantId: actor.tenantId, companyId: actor.companyId, partnerId: inv.partnerId, documentType: meta.side === 'CUSTOMER' ? 'CUSTOMER_INVOICE' : 'VENDOR_BILL', status: 'POSTED', paymentState: { not: 'PAID' } },
        orderBy: [{ dueDate: 'asc' }, { invoiceDate: 'asc' }],
        select: { id: true, documentNumber: true, invoiceDate: true, totalAmount: true, amountPaid: true },
        take: 100,
      });
      return open.map((d) => ({ kind: 'INVOICE' as const, id: d.id, number: d.documentNumber, date: d.invoiceDate.toISOString(), amount: d.totalAmount.toFixed(2), available: d.totalAmount.sub(d.amountPaid).toFixed(2) }));
    }

    const payments = await this.repo.unallocatedPayments(this.prisma, actor.tenantId, actor.companyId, {
      partnerId: inv.partnerId,
      partnerType: meta.side,
      direction: meta.settlementDirection,
    });
    const creditNotes = await this.prisma.invoice.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, partnerId: inv.partnerId, documentType: creditNoteTypeFor(inv.documentType), status: 'POSTED', isDownPayment: false },
      orderBy: { postedAt: 'asc' },
      select: { id: true, documentNumber: true, invoiceDate: true, totalAmount: true, amountPaid: true },
    });
    return [
      ...payments.map((p) => ({ kind: 'PAYMENT' as const, id: p.id, number: p.paymentNumber, date: p.paymentDate.toISOString(), amount: p.amount.toFixed(2), available: p.unallocated.toFixed(2) })),
      ...creditNotes
        .filter((c) => c.totalAmount.sub(c.amountPaid).gt(0))
        .map((c) => ({ kind: 'CREDIT_NOTE' as const, id: c.id, number: c.documentNumber, date: c.invoiceDate.toISOString(), amount: c.totalAmount.toFixed(2), available: c.totalAmount.sub(c.amountPaid).toFixed(2) })),
    ];
  }

  /**
   * Apply an outstanding credit to a document (Odoo: "Add" on the outstanding credits widget). It is an allocation only: the
   * credit already sits on the receivable (or payable) account with the same partner, so no journal entry is made.
   */
  async applyCredit(actor: InvoicingActor, invoiceId: string, dto: ApplyCreditDto): Promise<InvoiceDetailDto> {
    if (Boolean(dto.paymentId) === Boolean(dto.creditNoteId)) throw new BadRequestException('Choose a payment or a credit note to apply');
    const applied = await this.prisma.$transaction(async (tx) => {
      // Same lock order as cancelling a payment: the payment first, then the documents
      if (dto.paymentId) {
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM mod_invoicing_payments WHERE id = ${dto.paymentId} AND "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId} FOR UPDATE`;
        if (rows.length === 0) throw new NotFoundException('Payment not found');
      }
      const lockIds = [invoiceId, ...(dto.creditNoteId ? [dto.creditNoteId] : [])];
      if ((await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, lockIds)) !== lockIds.length) throw new NotFoundException('Document not found');

      const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
      const meta = DOCUMENT_TYPES[inv.documentType];
      if (meta.isCreditNote) throw new BadRequestException('Credits are applied to invoices and bills');
      if (inv.status !== 'POSTED') throw new BadRequestException('Only a posted document can be settled');
      const due = inv.totalAmount.sub(inv.amountPaid);
      if (!due.gt(0)) throw new BadRequestException('This document has nothing left to pay');

      let available: Prisma.Decimal;
      let creditLabel: string;
      if (dto.paymentId) {
        const [row] = await this.repo.unallocatedPayments(tx, actor.tenantId, actor.companyId, {
          paymentId: dto.paymentId,
          partnerId: inv.partnerId,
          partnerType: meta.side,
          direction: meta.settlementDirection,
        });
        if (!row) throw new BadRequestException('This payment has nothing left to apply to this document (another partner, another direction, cancelled or fully applied)');
        available = row.unallocated;
        creditLabel = row.paymentNumber;
      } else {
        const cn = await tx.invoice.findFirst({ where: { id: dto.creditNoteId!, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!cn || cn.status !== 'POSTED' || cn.documentType !== creditNoteTypeFor(inv.documentType) || cn.partnerId !== inv.partnerId || cn.isDownPayment) {
          throw new BadRequestException('This credit note cannot be applied to this document');
        }
        available = cn.totalAmount.sub(cn.amountPaid);
        if (!available.gt(0)) throw new BadRequestException('This credit note is already fully applied');
        creditLabel = cn.documentNumber ?? 'credit note';
      }
      const amount = dto.amount !== undefined ? money(dto.amount) : money(Prisma.Decimal.min(available, due));
      if (!amount.gt(0)) throw new BadRequestException('Nothing to apply');
      if (amount.gt(available)) throw new BadRequestException(`The amount ${formatIdr(amount)} exceeds what ${creditLabel} still holds (${formatIdr(available)})`);
      if (amount.gt(due)) throw new BadRequestException(`The amount ${formatIdr(amount)} exceeds what is due on this document (${formatIdr(due)})`);

      await tx.documentAllocation.create({
        data: { tenantId: actor.tenantId, companyId: actor.companyId, invoiceId, amount, ...(dto.paymentId ? { paymentId: dto.paymentId } : { creditNoteId: dto.creditNoteId }) },
      });
      await this.adjustPaid(tx, invoiceId, amount, { userId: actor.userId });
      if (dto.creditNoteId) await this.adjustPaid(tx, dto.creditNoteId, amount, { userId: actor.userId });
      return { amount, creditLabel, documentNumber: inv.documentNumber };
    }, TX_OPTIONS);
    await this.log(actor, 'invoicing.credit.applied', invoiceId, { credit: applied.creditLabel, amount: applied.amount.toFixed(2), documentNumber: applied.documentNumber });
    return this.get(actor, invoiceId);
  }

  /** Take an applied payment or credit note off a document again (Odoo: "Remove" on the payments widget): the credit becomes open again. */
  async removeCredit(actor: InvoicingActor, invoiceId: string, allocationId: string): Promise<InvoiceDetailDto> {
    const info = await this.prisma.$transaction(async (tx) => {
      const alloc = await tx.documentAllocation.findFirst({ where: { id: allocationId, invoiceId, tenantId: actor.tenantId, companyId: actor.companyId, status: 'ACTIVE' } });
      if (!alloc) throw new NotFoundException('Allocation not found or already removed');
      if (alloc.paymentId) {
        await tx.$queryRaw`SELECT id FROM mod_invoicing_payments WHERE id = ${alloc.paymentId} FOR UPDATE`;
      }
      const lockIds = [invoiceId, ...(alloc.creditNoteId ? [alloc.creditNoteId] : [])];
      await this.repo.lockInvoices(tx, actor.tenantId, actor.companyId, lockIds);
      const fresh = await tx.documentAllocation.findUniqueOrThrow({ where: { id: allocationId } });
      if (fresh.status !== 'ACTIVE') throw new ConflictException('This allocation was already removed');
      if (alloc.paymentId) {
        // A payment that settled more than it received (a short pay written off to the difference account) booked the shortfall in
        // the ledger: removing one of its allocations would reopen the invoice while the ledger stays settled. Cancel the payment instead.
        const [payment, active] = await Promise.all([
          tx.payment.findUniqueOrThrow({ where: { id: alloc.paymentId }, select: { amount: true } }),
          tx.documentAllocation.aggregate({ where: { paymentId: alloc.paymentId, status: 'ACTIVE' }, _sum: { amount: true } }),
        ]);
        if ((active._sum.amount ?? ZERO).gt(payment.amount)) {
          throw new BadRequestException('This payment settled more than it received (a short pay written off to the difference account). Cancel the payment instead of removing one allocation');
        }
      }
      await this.reverseAllocation(tx, allocationId, invoiceId, alloc.creditNoteId, alloc.amount, actor.userId);
      return { amount: alloc.amount };
    }, TX_OPTIONS);
    await this.log(actor, 'invoicing.credit.removed', invoiceId, { allocationId, amount: info.amount.toFixed(2) });
    return this.get(actor, invoiceId);
  }

  /** `date`: the day the PPN of a cash basis tax goes back; today when left out */
  async reverseAllocation(tx: Prisma.TransactionClient, allocationId: string, invoiceId: string, creditNoteId: string | null, amount: Prisma.Decimal, userId: string | null, date?: Date) {
    await tx.documentAllocation.update({ where: { id: allocationId }, data: { status: 'REVERSED' } });
    await this.adjustPaid(tx, invoiceId, amount.neg(), { userId, date });
    if (creditNoteId) await this.adjustPaid(tx, creditNoteId, amount.neg(), { userId, date });
  }

  /** The only code path changing amountPaid; callers hold the invoice row lock. */
  async adjustPaid(tx: Prisma.TransactionClient, invoiceId: string, delta: Prisma.Decimal, by: { userId: string | null; date?: Date }) {
    const inv = await tx.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
      select: { id: true, tenantId: true, companyId: true, partnerId: true, documentNumber: true, totalAmount: true, amountPaid: true, cashBasis: true },
    });
    const paid = inv.amountPaid.add(delta);
    if (paid.isNegative() || paid.gt(inv.totalAmount)) throw new ConflictException('The allocations exceed the document amount');
    await tx.invoice.update({ where: { id: invoiceId }, data: { amountPaid: paid, paymentState: paymentStateFor(inv.totalAmount, paid) } });
    await this.moveCashBasisTax(tx, inv, paid, by);
  }

  /**
   * Cash basis (Odoo "Based on Payment"): the paid share of the waiting PPN moves from the transition account to the PPN
   * account; a removed payment moves it back. Shares are rounded on the running total, so full payment moves it exactly.
   */
  private async moveCashBasisTax(
    tx: Prisma.TransactionClient,
    inv: { id: string; tenantId: string; companyId: string; partnerId: string; documentNumber: string | null; totalAmount: Prisma.Decimal; amountPaid: Prisma.Decimal; cashBasis: Prisma.JsonValue },
    paid: Prisma.Decimal,
    by: { userId: string | null; date?: Date },
  ) {
    const parts = inv.cashBasis as unknown as CashBasisPart[] | null;
    if (!parts?.length || inv.totalAmount.isZero()) return;
    const lines: PostingLine[] = [];
    for (const part of parts) {
      const share = (amount: Prisma.Decimal) => money(new Prisma.Decimal(part.credit).mul(amount).div(inv.totalAmount));
      const move = share(paid).sub(share(inv.amountPaid));
      if (move.isZero()) continue;
      const [debit, credit] = move.gt(0) ? [part.from, part.to] : [part.to, part.from];
      const label = `PPN atas pembayaran ${inv.documentNumber}`;
      lines.push({ accountId: debit, partnerId: inv.partnerId, label, debit: move.abs() }, { accountId: credit, partnerId: inv.partnerId, label, credit: move.abs() });
    }
    if (!lines.length) return;
    // The journal of the document itself (sales or purchases)
    const posted = await tx.journalEntry.findFirstOrThrow({ where: { companyId: inv.companyId, sourceKey: `invoice:${inv.id}:post` }, select: { journalId: true } });
    await this.ledger.post(tx, {
      tenantId: inv.tenantId,
      companyId: inv.companyId,
      journalId: posted.journalId,
      sourceKey: `cashbasis:${inv.id}:${randomUUID()}`,
      date: by.date ?? new Date(),
      reference: `PPN atas pembayaran · ${inv.documentNumber}`,
      invoiceId: inv.id,
      createdById: by.userId,
      lines,
    });
  }

  async log(actor: InvoicingActor, action: string, entityId: string, payload: Record<string, unknown>) {
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'Invoice', entityId, payload });
  }

  /** The same event written inside the transaction of the change. */
  private async logIn(tx: Prisma.TransactionClient, actor: InvoicingActor, action: string, entityId: string, payload: Record<string, unknown>) {
    await this.audit.logIn(tx, { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'Invoice', entityId, payload });
  }
}

export interface InvoicePartner {
  id: string;
  name: string;
  address: string | null;
  /** Only when the contact has an address of that type */
  deliveryAddress: string | null;
  taxIdType: TaxIdType | null;
  taxIdNumber: string | null;
  nitku: string | null;
  /** Who looks after this customer */
  salespersonId: string | null;
}

const taxSnapshot = (p: { taxIdType: TaxIdType | null; taxIdNumber: string | null; nitku: string | null }) => ({
  partnerTaxIdTypeSnapshot: p.taxIdType,
  partnerTaxIdSnapshot: p.taxIdNumber,
  partnerNitkuSnapshot: p.nitku,
});

/** Partner fields copied onto a document; documents render from these, never from the live contact. */
export const partnerSnapshot = (p: InvoicePartner) => ({
  partnerId: p.id,
  partnerNameSnapshot: p.name,
  partnerAddressSnapshot: p.address,
  ...taxSnapshot(p),
});
