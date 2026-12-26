import { endOfLocalDay, jakartaDay, startOfLocalDay } from '../../common/date-range';
import { nextCompanySequence } from '../../common/sql/company-sequence';
import { utcTimestamp } from '../../common/sql/utc-timestamp';
import { Injectable } from '@nestjs/common';
import { InvoiceDocumentType, Prisma } from '@prisma/client';
import type {
  AllocationDto,
  DocumentGraphGroup,
  DocumentGraphRow,
  DocumentsSummaryDto,
  InvoiceDetailDto,
  InvoiceListItemDto,
  InvoiceListTotals,
  InvoiceRef,
  InvoicingPartnerDto,
  JournalEntryDto,
  PaginatedResult,
  PaymentDetailDto,
  PaymentGraphGroup,
  PaymentGraphRow,
  PaymentListItemDto,
  PaymentState,
  WithholdingCertificateDto,
} from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { readDistribution } from '../../core/analytics/analytic-distribution';
import { taxedDocumentDto, taxedLineDto } from '../../core/taxes/tax-amounts';
import { QueryInvoicesDto, QueryPartnersDto, QueryPaymentsDto } from './dto/invoicing.dto';
import { deferralDtos } from './deferral-schedule';
import { DOCUMENT_TYPES } from './invoicing.constants';

type Db = Prisma.TransactionClient | PrismaService;

export const invoiceRefSelect = {
  id: true,
  documentNumber: true,
  documentType: true,
  isDownPayment: true,
  status: true,
  paymentState: true,
  totalAmount: true,
} satisfies Prisma.InvoiceSelect;

const listInclude = {
  partner: { select: { name: true } },
  paymentTerm: { select: { id: true, name: true } },
  salesOrder: { select: { documentNumber: true } },
  purchaseOrder: { select: { documentNumber: true } },
  reversedInvoice: { select: { documentNumber: true } },
  salesperson: { select: { fullName: true } },
} satisfies Prisma.InvoiceInclude;

export const entryInclude = {
  journal: { select: { code: true } },
  reversedBy: { select: { id: true } },
  lines: {
    orderBy: { sequence: 'asc' },
    include: { account: { select: { code: true, name: true } }, partner: { select: { name: true } } },
  },
} satisfies Prisma.JournalEntryInclude;

const allocationInclude = {
  invoice: { select: { documentNumber: true } },
  payment: { select: { paymentNumber: true, paymentDate: true } },
  creditNote: { select: { documentNumber: true } },
} satisfies Prisma.DocumentAllocationInclude;

const detailInclude = {
  ...listInclude,
  reversedInvoice: { select: invoiceRefSelect },
  creditNotes: { select: invoiceRefSelect, orderBy: { createdAt: 'asc' } },
  createdBy: { select: { fullName: true } },
  cashRounding: { select: { name: true } },
  partnerBankAccount: { select: { bankName: true, accountNumber: true, accountHolder: true } },
  fiscalPosition: { select: { name: true } },
  journal: { select: { code: true, name: true } },
  lines: {
    orderBy: { sequence: 'asc' },
    include: { downPaymentInvoice: { select: { documentNumber: true } } },
  },
  allocations: { include: allocationInclude, orderBy: { createdAt: 'asc' } },
  appliedCredits: { include: allocationInclude, orderBy: { createdAt: 'asc' } },
  entries: { include: entryInclude, orderBy: { postedAt: 'asc' } },
  withholdingCertificates: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.InvoiceInclude;

export const paymentListInclude = {
  partner: { select: { name: true } },
  journal: { select: { code: true, name: true, type: true } },
  batch: { select: { name: true } },
  allocations: { select: { amount: true, status: true } },
  refunds: { select: { amount: true, status: true } },
  refundOf: { select: { paymentNumber: true } },
} satisfies Prisma.PaymentInclude;

/** Total without PPN and before PPh is withheld */
const untaxedOf = (d: { totalAmount: Prisma.Decimal; taxTotal: Prisma.Decimal; withholdingTaxTotal: Prisma.Decimal }) => d.totalAmount.sub(d.taxTotal).add(d.withholdingTaxTotal);

/** Posted documents that are not fully paid, by when they are due */
function openDocuments(due: 'OPEN' | 'OVERDUE' | 'WEEK' | 'LATER'): Prisma.InvoiceWhereInput {
  const today = jakartaDay();
  const nextWeek = new Date(today.getTime() + 7 * 86_400_000);
  const open: Prisma.InvoiceWhereInput = { status: 'POSTED', paymentState: { not: 'PAID' } };
  if (due === 'OVERDUE') return { ...open, dueDate: { lt: today } };
  if (due === 'WEEK') return { ...open, dueDate: { gte: today, lt: nextWeek } };
  if (due === 'LATER') return { ...open, OR: [{ dueDate: null }, { dueDate: { gte: nextWeek } }] };
  return open;
}

/** The business month of a date, as YYYY-MM */
const monthOf = (d: Date) => jakartaDay(d).toISOString().slice(0, 7);

/** Adds up what a query grouped more finely than the graph shows; `row` starts a new one */
function collect<G, R>(groups: G[], keyOf: (g: G) => string, row: () => R, add: (row: R, g: G) => void): Map<string, R> {
  const rows = new Map<string, R>();
  for (const g of groups) {
    const key = keyOf(g);
    if (!rows.has(key)) rows.set(key, row());
    add(rows.get(key)!, g);
  }
  return rows;
}

@Injectable()
export class InvoicingRepository {
  constructor(private readonly prisma: PrismaService) {}

  async generateNumber(tx: Prisma.TransactionClient, tenantId: string, companyId: string, sequenceType: string, prefix: string, date: Date): Promise<string> {
    const year = jakartaDay(date).getUTCFullYear();
    const seqNumber = await nextCompanySequence(tx, tenantId, companyId, sequenceType, year);
    return `${prefix}/${year}/${String(seqNumber).padStart(6, '0')}`;
  }

  /** Row lock serializing every financial change of one document. */
  async lockInvoices(tx: Prisma.TransactionClient, tenantId: string, companyId: string, ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM mod_invoicing_invoices
      WHERE id IN (${Prisma.join(Array.from(new Set(ids)).sort())}) AND "tenantId" = ${tenantId} AND "companyId" = ${companyId}
      ORDER BY id
      FOR UPDATE`;
    return rows.length;
  }

  async lockOrder(tx: Prisma.TransactionClient, table: 'sales' | 'purchase', tenantId: string, companyId: string, id: string): Promise<{ status: string } | null> {
    const rows = table === 'sales'
      ? await tx.$queryRaw<Array<{ status: string }>>`
          SELECT status::text AS status FROM mod_sales_orders WHERE id = ${id} AND "tenantId" = ${tenantId} AND "companyId" = ${companyId} FOR UPDATE`
      : await tx.$queryRaw<Array<{ status: string }>>`
          SELECT status::text AS status FROM mod_purchase_orders WHERE id = ${id} AND "tenantId" = ${tenantId} AND "companyId" = ${companyId} FOR UPDATE`;
    return rows[0] ?? null;
  }

  async findDetail(db: Db, tenantId: string, companyId: string, id: string): Promise<InvoiceDetailDto | null> {
    const inv = await db.invoice.findFirst({ where: { id, tenantId, companyId }, include: detailInclude });
    if (!inv) return null;
    const duplicates =
      inv.status === 'DRAFT' && inv.documentType.startsWith('VENDOR') && !inv.reversedInvoiceId && inv.totalAmount.gt(0)
        ? await db.invoice.findMany({
            where: { tenantId, companyId, partnerId: inv.partnerId, documentType: inv.documentType, status: { not: 'CANCELLED' }, id: { not: id }, totalAmount: inv.totalAmount, invoiceDate: inv.invoiceDate },
            select: invoiceRefSelect,
            take: 5,
          })
        : [];
    const journal = inv.journal ?? (await db.financialJournal.findUnique({ where: { companyId_code: { companyId, code: DOCUMENT_TYPES[inv.documentType].journalCode } }, select: { code: true, name: true } }));
    return {
      ...this.toListDto(inv as unknown as Prisma.InvoiceGetPayload<{ include: typeof listInclude }>),
      partnerAddressSnapshot: inv.partnerAddressSnapshot,
      partnerTaxIdTypeSnapshot: inv.partnerTaxIdTypeSnapshot,
      partnerTaxIdSnapshot: inv.partnerTaxIdSnapshot,
      partnerNitkuSnapshot: inv.partnerNitkuSnapshot,
      taxTransactionCode: (inv.taxTransactionCode as InvoiceDetailDto['taxTransactionCode']) ?? null,
      taxInvoiceNumber: inv.taxInvoiceNumber,
      efakturExportedAt: inv.efakturExportedAt?.toISOString() ?? null,
      subtotal: inv.subtotal.toFixed(2),
      discountTotal: inv.discountTotal.toFixed(2),
      ...taxedDocumentDto(inv),
      paymentTermId: inv.paymentTermId ?? null,
      paymentTermName: inv.paymentTerm?.name ?? null,
      paymentTerm: inv.paymentTerm ?? null,
      salesOrderId: inv.salesOrderId,
      purchaseOrderId: inv.purchaseOrderId,
      invoicingBasis: (inv.invoicingBasis as InvoiceDetailDto['invoicingBasis']) ?? null,
      reversedInvoice: inv.reversedInvoice ? toRef(inv.reversedInvoice) : null,
      creditNotes: inv.creditNotes.map(toRef),
      notes: inv.notes,
      partnerBankAccountId: inv.partnerBankAccountId,
      partnerBankAccountLabel: bankAccountLabel(inv.partnerBankAccount),
      preferredMethod: inv.preferredMethod,
      fiscalPositionId: inv.fiscalPositionId,
      fiscalPositionName: inv.fiscalPosition?.name ?? null,
      journalId: inv.journalId,
      journalLabel: journal && `${journal.code} · ${journal.name}`,
      incoterm: inv.incoterm,
      incotermLocation: inv.incotermLocation,
      deliveryAddress: inv.deliveryAddress,
      deliveryDate: inv.deliveryDate?.toISOString() ?? null,
      autoPostUntil: inv.autoPostUntil?.toISOString() ?? null,
      autoPostError: inv.autoPostError,
      deferrals: deferralDtos(inv, inv.entries),
      possibleDuplicates: duplicates.map(toRef),
      version: inv.version,
      cashRoundingId: inv.cashRoundingId,
      cashRoundingName: inv.cashRounding?.name ?? null,
      taxDiscountPercent: inv.taxDiscountPercent.toFixed(2),
      earlyDiscount:
        inv.status === 'POSTED' && inv.earlyDiscountDate && inv.earlyDiscountAmount && inv.amountPaid.isZero()
          ? { date: inv.earlyDiscountDate.toISOString(), amount: inv.earlyDiscountAmount.toFixed(2), due: inv.totalAmount.sub(inv.earlyDiscountAmount).toFixed(2) }
          : null,
      cashRoundingStrategy: inv.cashRoundingStrategy as InvoiceDetailDto['cashRoundingStrategy'],
      cashRoundingAmount: inv.cashRoundingAmount.toFixed(2),
      postedAt: inv.postedAt?.toISOString() ?? null,
      cancelledAt: inv.cancelledAt?.toISOString() ?? null,
      cancelReason: inv.cancelReason,
      createdByName: inv.createdBy?.fullName ?? null,
      lines: inv.lines.map((l) => ({
        id: l.id,
        sequence: l.sequence,
        lineKind: l.lineKind,
        productId: l.productId,
        productNameSnapshot: l.productNameSnapshot,
        productSkuSnapshot: l.productSkuSnapshot,
        description: l.description,
        quantity: l.quantity.toString(),
        uomId: l.uomId,
        uomNameSnapshot: l.uomNameSnapshot,
        unitPrice: l.unitPrice.toFixed(2),
        discountPercent: l.discountPercent.toFixed(2),
        subtotal: l.subtotal.toFixed(2),
        discountAmount: l.discountAmount.toFixed(2),
        totalAmount: l.totalAmount.toFixed(2),
        ...taxedLineDto(l),
        analyticDistribution: readDistribution(l.analyticDistribution),
        deferredStartDate: l.deferredStartDate?.toISOString() ?? null,
        deferredEndDate: l.deferredEndDate?.toISOString() ?? null,
        deductiblePercent: l.deductiblePercent.toFixed(2),
        salesOrderLineId: l.salesOrderLineId,
        purchaseOrderLineId: l.purchaseOrderLineId,
        downPaymentInvoiceId: l.downPaymentInvoiceId,
        downPaymentInvoiceNumber: l.downPaymentInvoice?.documentNumber ?? null,
      })),
      allocations: inv.allocations.map(toAllocationDto),
      appliedTo: inv.appliedCredits.map(toAllocationDto),
      journalEntries: inv.entries.map(toEntryDto),
      withholdingCertificates: inv.withholdingCertificates.map((c) => toWithholdingCertificateDto(c, inv.documentNumber, inv.documentType)),
    };
  }

  /** Documents of these types that someone still has something planned for */
  private async withActivity(tenantId: string, companyId: string, documentTypes: string[]): Promise<{ id: { in: string[] } }> {
    const rows = await this.prisma.recordActivity.findMany({ where: { tenantId, companyId, documentType: { in: documentTypes }, status: 'PLANNED' }, select: { documentId: true }, distinct: ['documentId'] });
    return { id: { in: rows.map((r) => r.documentId) } };
  }

  /** The filters of the list, shared with its graph */
  private async invoicesWhere(tenantId: string, companyId: string, q: QueryInvoicesDto): Promise<Prisma.InvoiceWhereInput> {
    const groupTypes = {
      customer: ['CUSTOMER_INVOICE'],
      vendor: ['VENDOR_BILL'],
      credit: ['CUSTOMER_CREDIT_NOTE', 'VENDOR_CREDIT_NOTE'],
      'customer-credit': ['CUSTOMER_CREDIT_NOTE'],
      'vendor-credit': ['VENDOR_CREDIT_NOTE'],
    } as const;
    let journalFilter: Prisma.InvoiceWhereInput | null = null;
    if (q.journalId) {
      const j = await this.prisma.financialJournal.findFirst({
        where: { id: q.journalId, tenantId, companyId },
        select: { id: true, code: true, type: true },
      });
      if (j && ((j.type === 'SALES' && j.code === 'INV') || (j.type === 'PURCHASE' && j.code === 'BILL'))) {
        const sideTypes: InvoiceDocumentType[] =
          j.type === 'SALES' ? ['CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE'] : ['VENDOR_BILL', 'VENDOR_CREDIT_NOTE'];
        journalFilter = { OR: [{ journalId: j.id }, { journalId: null, documentType: { in: sideTypes } }] };
      } else {
        journalFilter = { journalId: q.journalId };
      }
    }
    const andClauses: Prisma.InvoiceWhereInput[] = [
      ...(q.due ? [openDocuments(q.due)] : []),
      ...(journalFilter ? [journalFilter] : []),
    ];

    return {
      tenantId,
      companyId,
      ...(q.documentType ? { documentType: q.documentType } : q.group ? { documentType: { in: [...groupTypes[q.group]] } } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.paymentState ? { paymentState: q.paymentState, status: 'POSTED' } : {}),
      ...(q.downPayment !== undefined ? { isDownPayment: q.downPayment } : {}),
      ...(q.partnerId ? { partnerId: q.partnerId } : {}),
      ...(q.salesOrderId ? { salesOrderId: q.salesOrderId } : {}),
      ...(q.purchaseOrderId ? { purchaseOrderId: q.purchaseOrderId } : {}),
      ...(q.originInvoiceId ? { reversedInvoiceId: q.originInvoiceId } : {}),
      ...(q.salespersonId ? { salespersonId: q.salespersonId } : {}),
      ...(q.activity === 'true' ? await this.withActivity(tenantId, companyId, ['INVOICE', 'VENDOR_BILL']) : {}),
      ...(q.receipt ? { isReceipt: q.receipt === 'true' } : {}),
      ...(q.reviewed ? { reviewed: q.reviewed === 'true', status: 'POSTED' } : {}),
      ...(q.blocked ? { paymentBlocked: q.blocked === 'true', status: 'POSTED' } : {}),
      ...(q.dateFrom || q.dateTo ? { invoiceDate: { ...(q.dateFrom ? { gte: startOfLocalDay(q.dateFrom) } : {}), ...(q.dateTo ? { lte: endOfLocalDay(q.dateTo) } : {}) } } : {}),
      ...(andClauses.length ? { AND: andClauses } : {}),
      ...(q.search
        ? {
            OR: [
              { documentNumber: { contains: q.search, mode: 'insensitive' } },
              { partnerNameSnapshot: { contains: q.search, mode: 'insensitive' } },
              { vendorReference: { contains: q.search, mode: 'insensitive' } },
              { salesOrder: { documentNumber: { contains: q.search, mode: 'insensitive' } } },
              { purchaseOrder: { documentNumber: { contains: q.search, mode: 'insensitive' } } },
              { salesperson: { fullName: { contains: q.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
  }

  /** The list added up per month, partner, salesperson or status. Cancelled documents count only when they are asked for. */
  async invoiceGraph(tenantId: string, companyId: string, q: QueryInvoicesDto, groupBy: DocumentGraphGroup): Promise<DocumentGraphRow[]> {
    const field = { month: 'invoiceDate', partner: 'partnerId', salesperson: 'salespersonId', status: 'paymentState' } as const;
    const groups = await this.prisma.invoice.groupBy({
      by: [field[groupBy], 'status'],
      where: { AND: [await this.invoicesWhere(tenantId, companyId, q), ...(groupBy === 'status' || q.status ? [] : [{ status: { not: 'CANCELLED' as const } }])] },
      _count: { _all: true },
      _sum: { totalAmount: true, taxTotal: true, withholdingTaxTotal: true, amountPaid: true },
    });
    const zero = new Prisma.Decimal(0);
    const rows = collect(
      groups,
      (g) => (groupBy === 'month' ? monthOf(g.invoiceDate!) : groupBy === 'status' ? (g.status === 'POSTED' ? g.paymentState! : g.status) : ((groupBy === 'partner' ? g.partnerId : g.salespersonId) ?? '')),
      () => ({ count: 0, untaxed: zero, total: zero, due: zero }),
      (row, g) => {
        const total = g._sum.totalAmount ?? zero;
        row.count += g._count._all;
        row.total = row.total.add(total);
        row.untaxed = row.untaxed.add(untaxedOf({ totalAmount: total, taxTotal: g._sum.taxTotal ?? zero, withholdingTaxTotal: g._sum.withholdingTaxTotal ?? zero }));
        if (g.status === 'POSTED') row.due = row.due.add(total).sub(g._sum.amountPaid ?? zero);
      },
    );
    const label = await this.graphLabels(groupBy, [...rows.keys()]);
    return [...rows].map(([key, r]) => ({ key, label: label(key), count: r.count, untaxedAmount: r.untaxed.toFixed(2), totalAmount: r.total.toFixed(2), amountDue: r.due.toFixed(2) }));
  }

  /** The names behind the ids of a graph; months and states are named by whoever shows them */
  private async graphLabels(groupBy: DocumentGraphGroup | PaymentGraphGroup, ids: string[]): Promise<(key: string) => string> {
    const named =
      groupBy === 'partner'
        ? await this.prisma.contact.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
        : groupBy === 'salesperson'
          ? (await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } })).map((u) => ({ id: u.id, name: u.fullName }))
          : groupBy === 'journal'
            ? await this.prisma.financialJournal.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
            : [];
    const names = new Map(named.map((n) => [n.id, n.name]));
    return (key) => names.get(key) ?? key;
  }

  async findMany(tenantId: string, companyId: string, q: QueryInvoicesDto): Promise<PaginatedResult<InvoiceListItemDto> & { totals: InvoiceListTotals }> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const where = await this.invoicesWhere(tenantId, companyId, q);
    const [all, unpaid, rows] = await Promise.all([
      this.prisma.invoice.aggregate({ where, _count: true, _sum: { totalAmount: true, taxTotal: true, withholdingTaxTotal: true } }),
      // Only posted documents are due (a filter on another status leaves none)
      this.prisma.invoice.aggregate({ where: { AND: [where, { status: 'POSTED' }] }, _sum: { totalAmount: true, amountPaid: true } }),
      this.prisma.invoice.findMany({
        where,
        include: listInclude,
        orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    const total = all._count;
    const zero = new Prisma.Decimal(0);
    const totals = {
      untaxedAmount: untaxedOf({ totalAmount: all._sum.totalAmount ?? zero, taxTotal: all._sum.taxTotal ?? zero, withholdingTaxTotal: all._sum.withholdingTaxTotal ?? zero }).toFixed(2),
      taxAmount: (all._sum.taxTotal ?? zero).sub(all._sum.withholdingTaxTotal ?? zero).toFixed(2),
      totalAmount: (all._sum.totalAmount ?? zero).toFixed(2),
      amountDue: (unpaid._sum.totalAmount ?? zero).sub(unpaid._sum.amountPaid ?? zero).toFixed(2),
    };
    // Which ones have a scan or PDF to look at
    const files = await this.prisma.chatterAttachment.groupBy({
      by: ['documentId'],
      where: { tenantId, companyId, documentType: { in: ['VENDOR_BILL', 'INVOICE'] }, documentId: { in: rows.map((r) => r.id) }, OR: [{ mimeType: 'application/pdf' }, { mimeType: { startsWith: 'image/' } }] },
    });
    const withFile = new Set(files.map((f) => f.documentId));
    return { items: rows.map((r) => ({ ...this.toListDto(r), hasFile: withFile.has(r.id) })), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)), totals };
  }

  async documentsSummary(tenantId: string, companyId: string, documentType: InvoiceDocumentType): Promise<DocumentsSummaryDto> {
    const bucket = async (where: Prisma.InvoiceWhereInput) => {
      const r = await this.prisma.invoice.aggregate({ where: { tenantId, companyId, documentType, AND: [where] }, _count: true, _sum: { totalAmount: true, amountPaid: true } });
      return { count: r._count, amount: (r._sum.totalAmount ?? new Prisma.Decimal(0)).sub(r._sum.amountPaid ?? 0).toFixed(2) };
    };
    const [overdue, dueThisWeek, dueLater, drafts, toReview] = await Promise.all([
      bucket(openDocuments('OVERDUE')),
      bucket(openDocuments('WEEK')),
      bucket(openDocuments('LATER')),
      bucket({ status: 'DRAFT' }),
      bucket({ status: 'POSTED', reviewed: false }),
    ]);
    return { overdue, dueThisWeek, dueLater, drafts, toReview };
  }

  async findPayment(db: Db, tenantId: string, companyId: string, id: string): Promise<PaymentDetailDto | null> {
    const p = await db.payment.findFirst({
      where: { id, tenantId, companyId },
      include: {
        ...paymentListInclude,
        createdBy: { select: { fullName: true } },
        partnerBankAccount: { select: { bankName: true, accountNumber: true, accountHolder: true } },
        allocations: { include: allocationInclude, orderBy: { createdAt: 'asc' } },
        entries: { include: entryInclude, orderBy: { postedAt: 'asc' } },
      },
    });
    if (!p) return null;
    const paid = await this.paidPaymentIds(db, tenantId, [p.id]);
    const twins =
      p.status === 'CANCELLED'
        ? []
        : await db.payment.findMany({
            where: { companyId, partnerId: p.partnerId, direction: p.direction, amount: p.amount, paymentDate: p.paymentDate, status: { not: 'CANCELLED' }, id: { not: id } },
            select: { id: true, paymentNumber: true },
            take: 5,
          });
    const draft = p.status === 'DRAFT' ? (p.draftRequest as unknown as PaymentDetailDto['draft']) : null;
    const planned = draft?.allocations ?? [];
    const plannedDocs = planned.length ? await db.invoice.findMany({ where: { tenantId, companyId, id: { in: planned.map((a) => a.invoiceId) } }, select: { id: true, documentNumber: true } }) : [];
    return {
      ...toPaymentListDto(p, paid),
      partnerBankAccountId: p.partnerBankAccountId,
      partnerBankAccountLabel: bankAccountLabel(p.partnerBankAccount),
      draft,
      draftDocuments: planned.map((a) => ({ id: a.invoiceId, documentNumber: plannedDocs.find((d) => d.id === a.invoiceId)?.documentNumber ?? null, amount: Number(a.amount).toFixed(2) })),
      possibleDuplicates: twins.map((t) => ({ id: t.id, paymentNumber: t.paymentNumber ?? DRAFT_NUMBER })),
      journalName: p.journal.name,
      version: p.version,
      cancelledAt: p.cancelledAt?.toISOString() ?? null,
      cancelReason: p.cancelReason,
      createdByName: p.createdBy?.fullName ?? null,
      allocations: p.allocations.map(toAllocationDto),
      journalEntries: p.entries.map(toEntryDto),
    };
  }

  private async paymentsWhere(tenantId: string, companyId: string, q: QueryPaymentsDto): Promise<Prisma.PaymentWhereInput> {
    return {
      tenantId,
      companyId,
      ...(q.direction ? { direction: q.direction } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.partnerType ? { partnerType: q.partnerType } : {}),
      ...(q.journalId ? { journalId: q.journalId } : {}),
      ...(q.methodLine ? { methodLine: q.methodLine } : {}),
      ...(q.batchId ? { batchId: q.batchId } : {}),
      AND: [
        ...(q.state ? [paymentStateWhere(q.state, await this.hasAccounting(this.prisma, tenantId))] : []),
        ...(q.batchable === 'true' ? [{ status: 'POSTED' as const, batchId: null, sentAt: null, journal: { type: 'BANK' as const } }] : []),
        ...(q.activity === 'true' ? [await this.withActivity(tenantId, companyId, ['PAYMENT_RECEIPT'])] : []),
      ],
      ...(q.partnerId ? { partnerId: q.partnerId } : {}),
      ...(q.invoiceId ? { allocations: { some: { invoiceId: q.invoiceId } } } : {}),
      ...(q.unallocated === 'true' ? { status: 'POSTED' as const, id: { in: (await this.unallocatedPayments(this.prisma, tenantId, companyId, {})).map((r) => r.id) } } : {}),
      ...(q.search
        ? { OR: [{ paymentNumber: { contains: q.search, mode: 'insensitive' } }, { reference: { contains: q.search, mode: 'insensitive' } }, { partner: { name: { contains: q.search, mode: 'insensitive' } } }] }
        : {}),
    };
  }

  /** The list added up, money in and money out apart. Cancelled payments count only when they are asked for. */
  async paymentGraph(tenantId: string, companyId: string, q: QueryPaymentsDto, groupBy: PaymentGraphGroup): Promise<PaymentGraphRow[]> {
    const where = await this.paymentsWhere(tenantId, companyId, q);
    const cancelledToo = groupBy === 'status' || q.status || q.state;
    const field = { month: 'paymentDate', partner: 'partnerId', journal: 'journalId', method: 'methodLine', status: 'status' } as const;
    const group = (and: Prisma.PaymentWhereInput[]) =>
      this.prisma.payment.groupBy({ by: [field[groupBy], 'direction'], where: { AND: [where, ...and] }, _count: { _all: true }, _sum: { amount: true } });
    const zero = new Prisma.Decimal(0);
    const row = () => ({ count: 0, received: zero, paid: zero });
    type Group = Awaited<ReturnType<typeof group>>[number];
    const add = (r: ReturnType<typeof row>, g: Group) => {
      r.count += g._count._all;
      if (g.direction === 'INBOUND') r.received = r.received.add(g._sum.amount ?? 0);
      else r.paid = r.paid.add(g._sum.amount ?? 0);
    };
    let rows: Map<string, ReturnType<typeof row>>;
    if (groupBy === 'status') {
      // Whether the money arrived is worked out, not stored: one query per state
      const accounting = await this.hasAccounting(this.prisma, tenantId);
      const states: PaymentState[] = ['DRAFT', 'IN_PROCESS', 'PAID', 'REJECTED', 'CANCELLED'];
      const perState = await Promise.all(states.map(async (state) => (await group([paymentStateWhere(state, accounting)])).map((g) => ({ state, g }))));
      rows = collect(perState.flat(), (s) => s.state, row, (r, s) => add(r, s.g));
    } else {
      const groups = await group(cancelledToo ? [] : [{ status: { not: 'CANCELLED' } }]);
      rows = collect(groups, (g) => (groupBy === 'month' ? monthOf(g.paymentDate!) : ((groupBy === 'partner' ? g.partnerId : groupBy === 'journal' ? g.journalId : g.methodLine) ?? '')), row, add);
    }
    const label = await this.graphLabels(groupBy, [...rows.keys()]);
    return [...rows].map(([key, r]) => ({ key, label: label(key), count: r.count, received: r.received.toFixed(2), paid: r.paid.toFixed(2) }));
  }

  async findPayments(tenantId: string, companyId: string, q: QueryPaymentsDto): Promise<PaginatedResult<PaymentListItemDto> & { totalAmount: string }> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const where = await this.paymentsWhere(tenantId, companyId, q);
    const [total, sums, rows] = await Promise.all([
      this.prisma.payment.count({ where }),
      // Money in minus money out; what was cancelled never moved
      this.prisma.payment.groupBy({ by: ['direction'], where: { AND: [where, { status: { not: 'CANCELLED' } }] }, _sum: { amount: true } }),
      this.prisma.payment.findMany({ where, include: paymentListInclude, orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * limit, take: limit }),
    ]);
    const paid = await this.paidPaymentIds(this.prisma, tenantId, rows.map((r) => r.id));
    const totalAmount = sums.reduce((s, r) => (r.direction === 'INBOUND' ? s.add(r._sum.amount ?? 0) : s.sub(r._sum.amount ?? 0)), new Prisma.Decimal(0)).toFixed(2);
    return { items: rows.map((r) => toPaymentListDto(r, paid)), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)), totalAmount };
  }

  /**
   * Posted payments that hold an amount not applied to a document (amount minus active allocations). `asOf`: the state at the end
   * of that day (payments dated up to it, allocations made up to it).
   */
  async unallocatedPayments(
    db: Db,
    tenantId: string,
    companyId: string,
    f: { partnerId?: string; partnerType?: 'CUSTOMER' | 'VENDOR'; direction?: 'INBOUND' | 'OUTBOUND'; asOf?: Date; paymentId?: string },
  ): Promise<Array<{ id: string; paymentNumber: string; paymentDate: Date; partnerId: string; amount: Prisma.Decimal; unallocated: Prisma.Decimal }>> {
    const upTo = f.asOf ? utcTimestamp(new Date(f.asOf.getTime() + 86_400_000)) : null;
    const rows = await db.$queryRaw<Array<{ id: string; paymentNumber: string; paymentDate: Date; partnerId: string; amount: Prisma.Decimal; applied: Prisma.Decimal | null; refunded: Prisma.Decimal | null }>>`
      SELECT p.id, p."paymentNumber", p."paymentDate", p."partnerId", p.amount - p."writtenOffAmount" AS amount,
        (SELECT SUM(a.amount) FROM mod_invoicing_allocations a
          WHERE a."paymentId" = p.id AND (a.status = 'ACTIVE' ${upTo ? Prisma.sql`OR a."updatedAt" >= ${upTo}` : Prisma.empty})
            -- an allocation made when the payment was registered happened on the payment date; a later one when it was made
            ${upTo ? Prisma.sql`AND (CASE WHEN a."createdAt" <= p."postedAt" + interval '10 seconds' THEN p."paymentDate" ELSE a."createdAt" END) < ${upTo}` : Prisma.empty}) AS applied,
        (SELECT SUM(r.amount) FROM mod_invoicing_payments r
          WHERE r."refundOfId" = p.id AND (r.status = 'POSTED' ${upTo ? Prisma.sql`OR r."cancelledAt" >= ${upTo}` : Prisma.empty})
            ${upTo ? Prisma.sql`AND r."paymentDate" < ${upTo}` : Prisma.empty}) AS refunded
      FROM mod_invoicing_payments p
      WHERE p."tenantId" = ${tenantId} AND p."companyId" = ${companyId} AND p.status = 'POSTED' AND p."refundOfId" IS NULL
        ${f.partnerId ? Prisma.sql`AND p."partnerId" = ${f.partnerId}` : Prisma.empty}
        ${f.partnerType ? Prisma.sql`AND p."partnerType" = ${f.partnerType}` : Prisma.empty}
        ${f.direction ? Prisma.sql`AND p.direction = ${f.direction}::"PaymentDirection"` : Prisma.empty}
        ${f.paymentId ? Prisma.sql`AND p.id = ${f.paymentId}` : Prisma.empty}
        ${upTo ? Prisma.sql`AND p."paymentDate" < ${upTo}` : Prisma.empty}
      ORDER BY p."paymentDate" ASC, p."createdAt" ASC`;
    return rows
      .map((r) => ({ id: r.id, paymentNumber: r.paymentNumber, paymentDate: r.paymentDate, partnerId: r.partnerId, amount: new Prisma.Decimal(r.amount), unallocated: new Prisma.Decimal(r.amount).sub(new Prisma.Decimal(r.applied ?? 0)).sub(new Prisma.Decimal(r.refunded ?? 0)) }))
      .filter((r) => r.unallocated.gt(0));
  }

  async recentPayments(tenantId: string, companyId: string, take: number): Promise<PaymentListItemDto[]> {
    const rows = await this.prisma.payment.findMany({ where: { tenantId, companyId }, include: paymentListInclude, orderBy: { createdAt: 'desc' }, take });
    const paid = await this.paidPaymentIds(this.prisma, tenantId, rows.map((r) => r.id));
    return rows.map((r) => toPaymentListDto(r, paid));
  }

  /** Without the Accounting app there is no bank reconciliation to confirm a payment */
  async hasAccounting(db: Db, tenantId: string): Promise<boolean> {
    const inst = await db.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId, moduleId: 'accounting' } }, select: { status: true } });
    return inst?.status === 'INSTALLED';
  }

  /** Which of these payments the money has left (or reached) the bank for */
  async paidPaymentIds(db: Db, tenantId: string, ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await db.payment.findMany({ where: { id: { in: ids }, AND: [paymentStateWhere('PAID', await this.hasAccounting(db, tenantId))] }, select: { id: true } });
    return new Set(rows.map((r) => r.id));
  }

  /** The customers or vendors of the company with what is still open with each: invoices or bills minus credit notes */
  async partners(tenantId: string, companyId: string, side: 'CUSTOMER' | 'VENDOR', q: QueryPartnersDto): Promise<PaginatedResult<InvoicingPartnerDto> & { totals: { amountDue: string; overdueAmount: string } }> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const pattern = q.search?.trim() ? `%${q.search.trim().replace(/[\\%_]/g, '\\$&')}%` : null;
    const today = utcTimestamp(jakartaDay());
    const isDebt = side === 'CUSTOMER' ? Prisma.sql`"documentType" = 'CUSTOMER_INVOICE'` : Prisma.sql`"documentType" = 'VENDOR_BILL'`;
    const types = side === 'CUSTOMER' ? Prisma.sql`'CUSTOMER_INVOICE', 'CUSTOMER_CREDIT_NOTE'` : Prisma.sql`'VENDOR_BILL', 'VENDOR_CREDIT_NOTE'`;
    const order = { name: Prisma.sql`name ASC`, amountDue: Prisma.sql`due DESC, name ASC`, overdueAmount: Prisma.sql`overdue DESC, due DESC, name ASC` }[q.sortBy ?? 'overdueAmount'];
    const rows = await this.prisma.$queryRaw<Array<{ id: string; openDocuments: number; due: Prisma.Decimal; overdue: Prisma.Decimal; nextDue: Date | null; total: number; allDue: Prisma.Decimal; allOverdue: Prisma.Decimal }>>`
      WITH open AS (
        SELECT "partnerId",
          COUNT(*) FILTER (WHERE ${isDebt})::int AS documents,
          SUM(CASE WHEN ${isDebt} THEN "totalAmount" - "amountPaid" ELSE "amountPaid" - "totalAmount" END) AS due,
          COALESCE(SUM("totalAmount" - "amountPaid") FILTER (WHERE ${isDebt} AND "dueDate" < ${today}), 0) AS overdue,
          MIN("dueDate") FILTER (WHERE ${isDebt}) AS next_due
        FROM mod_invoicing_invoices
        WHERE "tenantId" = ${tenantId} AND "companyId" = ${companyId} AND status = 'POSTED' AND "paymentState" <> 'PAID' AND "documentType" IN (${types})
        GROUP BY "partnerId"
      ), partners AS (
        SELECT c.id, c.name, COALESCE(o.documents, 0) AS "openDocuments", COALESCE(o.due, 0) AS due, COALESCE(o.overdue, 0) AS overdue, o.next_due AS "nextDue"
        FROM mod_contacts c LEFT JOIN open o ON o."partnerId" = c.id
        WHERE c."tenantId" = ${tenantId} AND c."companyId" = ${companyId} AND ${side === 'CUSTOMER' ? Prisma.sql`c."isCustomer"` : Prisma.sql`c."isVendor"`} AND c."isActive" = ${q.archived !== 'true'}
          ${pattern ? Prisma.sql`AND (c.name ILIKE ${pattern} OR c.email ILIKE ${pattern} OR c.phone ILIKE ${pattern} OR c."internalReference" ILIKE ${pattern} OR c."taxIdNumber" ILIKE ${pattern})` : Prisma.empty}
      )
      SELECT *, COUNT(*) OVER ()::int AS total, SUM(due) OVER () AS "allDue", SUM(overdue) OVER () AS "allOverdue"
      FROM partners
      WHERE ${q.balance === 'OVERDUE' ? Prisma.sql`overdue > 0` : q.balance === 'DUE' ? Prisma.sql`due > 0` : Prisma.sql`TRUE`}
      ORDER BY ${order}, id
      LIMIT ${limit} OFFSET ${(page - 1) * limit}`;
    const contacts = await this.prisma.contact.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      include: { addresses: { orderBy: { isPrimary: 'desc' }, take: 1 }, tags: { select: { tag: { select: { id: true, name: true, colorHex: true } } } }, customerPaymentTerm: { select: { name: true } }, vendorPaymentTerm: { select: { name: true } }, salesperson: { select: { fullName: true } }, image: { select: { updatedAt: true } } },
    });
    const byId = new Map(contacts.map((c) => [c.id, c]));
    const total = rows[0]?.total ?? 0;
    return {
      items: rows.flatMap((r) => {
        const c = byId.get(r.id);
        if (!c) return [];
        return {
          id: c.id,
          name: c.name,
          type: c.type,
          isActive: c.isActive,
          internalReference: c.internalReference,
          imageUpdatedAt: c.image?.updatedAt.toISOString() ?? null,
          email: c.email,
          phone: c.phone ?? c.mobile,
          street: c.addresses[0]?.street || null,
          city: c.addresses[0]?.city || null,
          province: c.addresses[0]?.province || null,
          salespersonName: c.salesperson?.fullName ?? null,
          taxIdNumber: c.taxIdNumber,
          isPkp: c.isPkp,
          paymentTermName: (side === 'CUSTOMER' ? c.customerPaymentTerm : c.vendorPaymentTerm)?.name ?? null,
          tags: c.tags.map((t) => t.tag),
          openDocuments: r.openDocuments,
          amountDue: new Prisma.Decimal(r.due).toFixed(2),
          overdueAmount: new Prisma.Decimal(r.overdue).toFixed(2),
          nextDueDate: r.nextDue?.toISOString() ?? null,
        };
      }),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      totals: { amountDue: new Prisma.Decimal(rows[0]?.allDue ?? 0).toFixed(2), overdueAmount: new Prisma.Decimal(rows[0]?.allOverdue ?? 0).toFixed(2) },
    };
  }

  toListDto(inv: Prisma.InvoiceGetPayload<{ include: typeof listInclude }>): InvoiceListItemDto {
    return {
      id: inv.id,
      documentType: inv.documentType,
      documentNumber: inv.documentNumber,
      isDownPayment: inv.isDownPayment,
      status: inv.status,
      paymentState: inv.paymentState,
      partnerId: inv.partnerId,
      partnerName: inv.partnerNameSnapshot,
      paymentTermId: inv.paymentTermId ?? null,
      paymentTermName: inv.paymentTerm?.name ?? null,
      vendorReference: inv.vendorReference,
      paymentReference: inv.paymentReference,
      invoiceDate: inv.invoiceDate.toISOString(),
      dueDate: inv.dueDate?.toISOString() ?? null,
      currencyCode: inv.currencyCode,
      untaxedAmount: untaxedOf(inv).toFixed(2),
      taxAmount: inv.taxTotal.sub(inv.withholdingTaxTotal).toFixed(2),
      totalAmount: inv.totalAmount.toFixed(2),
      amountPaid: inv.amountPaid.toFixed(2),
      amountDue: inv.status === 'POSTED' ? inv.totalAmount.sub(inv.amountPaid).toFixed(2) : '0.00',
      originDocumentNumber: inv.salesOrder?.documentNumber ?? inv.purchaseOrder?.documentNumber ?? inv.reversedInvoice?.documentNumber ?? null,
      accountingDate: inv.accountingDate?.toISOString() ?? null,
      isReceipt: inv.isReceipt,
      reviewed: inv.reviewed,
      paymentBlocked: inv.paymentBlocked,
      autoPost: inv.autoPost as InvoiceListItemDto['autoPost'],
      salespersonId: inv.salespersonId,
      salespersonName: inv.salesperson?.fullName ?? null,
      createdAt: inv.createdAt.toISOString(),
    };
  }
}

/** Enough to recognise the account; the whole number is for users with contacts.financial */
function bankAccountLabel(a: { bankName: string; accountNumber: string; accountHolder: string } | null): string | null {
  return a ? `${a.bankName} ••••${a.accountNumber.replace(/\s/g, '').slice(-4)} (${a.accountHolder})` : null;
}

export function toRef(r: Prisma.InvoiceGetPayload<{ select: typeof invoiceRefSelect }>): InvoiceRef {
  return { ...r, totalAmount: r.totalAmount.toFixed(2) };
}

function toAllocationDto(a: Prisma.DocumentAllocationGetPayload<{ include: typeof allocationInclude }>): AllocationDto {
  return {
    id: a.id,
    amount: a.amount.toFixed(2),
    status: a.status,
    createdAt: a.createdAt.toISOString(),
    invoiceId: a.invoiceId,
    invoiceNumber: a.invoice.documentNumber,
    paymentId: a.paymentId,
    paymentNumber: a.payment?.paymentNumber ?? null,
    paymentDate: a.payment?.paymentDate.toISOString() ?? null,
    creditNoteId: a.creditNoteId,
    creditNoteNumber: a.creditNote?.documentNumber ?? null,
  };
}

export function toEntryDto(e: Prisma.JournalEntryGetPayload<{ include: typeof entryInclude }>): JournalEntryDto {
  return {
    id: e.id,
    entryNumber: e.entryNumber,
    journalCode: e.journal.code,
    date: e.date.toISOString(),
    reference: e.reference,
    totalDebit: e.totalDebit.toFixed(2),
    totalCredit: e.totalCredit.toFixed(2),
    reversalOfId: e.reversalOfId,
    isReversed: Boolean(e.reversedBy),
    lines: e.lines.map((l) => ({
      accountCode: l.account.code,
      accountName: l.account.name,
      partnerName: l.partner?.name ?? null,
      label: l.label,
      debit: l.debit.toFixed(2),
      credit: l.credit.toFixed(2),
    })),
  };
}

const DRAFT_NUMBER = 'Draft';

/**
 * The state of a payment as a filter, the one definition the lists and the documents share. PAID: cash, or matched with a bank
 * statement line, or (without the Accounting app) everything it paid is settled. A confirmed payment that is not PAID is IN_PROCESS.
 */
export function paymentStateWhere(state: PaymentState, accounting: boolean): Prisma.PaymentWhereInput {
  if (state === 'DRAFT') return { status: 'DRAFT' };
  if (state === 'CANCELLED') return { status: 'CANCELLED', rejected: false };
  if (state === 'REJECTED') return { status: 'CANCELLED', rejected: true };
  const paid: Prisma.PaymentWhereInput = {
    OR: [
      { journal: { type: 'CASH' } },
      { entries: { some: { lines: { some: { bankMatches: { some: { status: 'ACTIVE' } } } } } } },
      ...(accounting ? [] : [{ allocations: { some: { status: 'ACTIVE' as const }, every: { OR: [{ status: { not: 'ACTIVE' as const } }, { invoice: { paymentState: 'PAID' as const } }] } } }]),
    ],
  };
  return { status: 'POSTED', ...(state === 'PAID' ? paid : { NOT: paid }) };
}

export function toPaymentListDto(p: Prisma.PaymentGetPayload<{ include: typeof paymentListInclude }>, paid: Set<string>): PaymentListItemDto {
  return {
    id: p.id,
    paymentNumber: p.paymentNumber ?? DRAFT_NUMBER,
    direction: p.direction,
    partnerType: p.partnerType as 'CUSTOMER' | 'VENDOR',
    partnerId: p.partnerId,
    partnerName: p.partner.name,
    journalId: p.journalId,
    journalCode: p.journal.code,
    journalType: p.journal.type,
    method: p.method as PaymentListItemDto['method'],
    methodLine: p.methodLine,
    paymentDate: p.paymentDate.toISOString(),
    amount: p.amount.toFixed(2),
    unallocatedAmount: p.status === 'POSTED' ? unallocatedOf(p).toFixed(2) : '0.00',
    refundedAmount: refundedOf(p).toFixed(2),
    refundOfId: p.refundOfId,
    refundOfNumber: p.refundOf?.paymentNumber ?? null,
    reference: p.reference,
    status: p.status,
    state: p.status === 'DRAFT' ? 'DRAFT' : p.status === 'CANCELLED' ? (p.rejected ? 'REJECTED' : 'CANCELLED') : paid.has(p.id) ? 'PAID' : 'IN_PROCESS',
    sentAt: p.sentAt?.toISOString() ?? null,
    batchId: p.batchId,
    batchName: p.batch?.name ?? null,
    createdAt: p.createdAt.toISOString(),
  };
}

type PaymentCredit = {
  amount: Prisma.Decimal;
  writtenOffAmount: Prisma.Decimal;
  refundOfId: string | null;
  allocations: Array<{ amount: Prisma.Decimal; status: string }>;
  refunds: Array<{ amount: Prisma.Decimal; status: string }>;
};

/** What refund payments gave back of a payment's credit */
function refundedOf(p: Pick<PaymentCredit, 'refunds'>): Prisma.Decimal {
  return p.refunds.filter((r) => r.status === 'POSTED').reduce((s, r) => s.add(r.amount), new Prisma.Decimal(0));
}

/** The part of a payment that no active allocation applies to a document and no refund gave back (a refund itself holds none) */
function unallocatedOf(p: PaymentCredit): Prisma.Decimal {
  if (p.refundOfId) return new Prisma.Decimal(0);
  const applied = p.allocations.filter((a) => a.status === 'ACTIVE').reduce((s, a) => s.add(a.amount), new Prisma.Decimal(0));
  const rest = p.amount.sub(applied).sub(refundedOf(p)).sub(p.writtenOffAmount);
  return rest.isNegative() ? new Prisma.Decimal(0) : rest;
}

export function toWithholdingCertificateDto(
  c: Prisma.WithholdingCertificateGetPayload<Record<string, never>>,
  invoiceNumber: string | null,
  invoiceDocumentType: InvoiceDetailDto['documentType'],
): WithholdingCertificateDto {
  return {
    id: c.id,
    correctsCertificateId: c.correctsCertificateId ?? null,
    companyId: c.companyId,
    invoiceId: c.invoiceId,
    invoiceNumber,
    invoiceDocumentType,
    direction: c.direction,
    status: c.status,
    certificateNumber: c.certificateNumber,
    certificateDate: c.certificateDate.toISOString(),
    withholdingTaxCodeId: c.withholdingTaxCodeId,
    taxType: c.taxType,
    taxObjectCode: c.taxObjectCode,
    taxNameSnapshot: c.taxNameSnapshot,
    partnerId: c.partnerId,
    partnerNameSnapshot: c.partnerNameSnapshot,
    partnerTaxIdTypeSnapshot: c.partnerTaxIdTypeSnapshot,
    partnerTaxIdSnapshot: c.partnerTaxIdSnapshot,
    partnerNitkuSnapshot: c.partnerNitkuSnapshot,
    grossAmount: c.grossAmount.toFixed(2),
    taxRate: c.taxRate.toFixed(2),
    taxAmount: c.taxAmount.toFixed(2),
    ntpn: c.ntpn,
    settledAt: c.settledAt?.toISOString() ?? null,
    reportedPeriod: c.reportedPeriod,
    notes: c.notes,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}
