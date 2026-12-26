import { HttpException, Injectable, Logger } from '@nestjs/common';
import { Invoice, InvoiceLine, Prisma } from '@prisma/client';
import { jakartaDay } from '../../common/date-range';
import { PrismaService } from '../../core/prisma/prisma.service';
import { readDistribution } from '../../core/analytics/analytic-distribution';
import { DeferrableLine, deferralKey, deferralPlan } from './deferral-schedule';
import { DOCUMENT_TYPES, ZERO } from './invoicing.constants';
import { InvoicingRepository } from './invoicing.repository';
import { LedgerService, PostingLine } from './ledger.service';

/**
 * Deferred expenses and revenues (Odoo "Deferred Date"): a line paid for a period leaves the expense or revenue account when the
 * document is posted and comes back month by month. The ledger only takes entries that count, so a month is booked when its end has come (by the timer).
 */
@Injectable()
export class DeferralsService {
  private readonly logger = new Logger(DeferralsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly repo: InvoicingRepository,
  ) {}

  /** Called by the posting of the document. Returns when the next month is due (null: nothing left to book) */
  async start(tx: Prisma.TransactionClient, inv: Invoice & { lines: InvoiceLine[] }, documentNumber: string, userId: string | null): Promise<Date | null> {
    const plan = deferralPlan(inv);
    if (!plan.length) return null;
    const all = plan.flatMap((m) => m.parts);
    await this.book(tx, inv, documentNumber, { sourceKey: `invoice:${inv.id}:deferral`, date: inv.accountingDate ?? inv.invoiceDate, parts: all, back: false }, userId);
    return this.bookMonths(tx, inv, documentNumber, plan, userId);
  }

  /** Book the months that have ended (called by the timer); a document that fails is logged and tried again */
  async postDue(): Promise<number> {
    const due = await this.prisma.invoice.findMany({ where: { status: 'POSTED', deferralDue: { lte: jakartaDay() } }, select: { id: true, tenantId: true, companyId: true, documentNumber: true }, orderBy: { deferralDue: 'asc' }, take: 500 });
    let booked = 0;
    for (const d of due) {
      try {
        await this.prisma.$transaction(async (tx) => {
          await this.repo.lockInvoices(tx, d.tenantId, d.companyId, [d.id]);
          const inv = await tx.invoice.findUniqueOrThrow({ where: { id: d.id }, include: { lines: true } });
          if (inv.status !== 'POSTED' || !inv.deferralDue) return;
          const next = await this.bookMonths(tx, inv, d.documentNumber!, deferralPlan(inv), null);
          await tx.invoice.update({ where: { id: d.id }, data: { deferralDue: next } });
          booked++;
        });
      } catch (err) {
        this.logger.warn(`Deferral of ${d.documentNumber} not booked: ${err instanceof HttpException || err instanceof Error ? err.message : String(err)}`);
      }
    }
    return booked;
  }

  private async bookMonths(tx: Prisma.TransactionClient, inv: Invoice, documentNumber: string, plan: ReturnType<typeof deferralPlan>, userId: string | null): Promise<Date | null> {
    const today = jakartaDay();
    const done = new Set((await tx.journalEntry.findMany({ where: { invoiceId: inv.id, sourceKey: { startsWith: `invoice:${inv.id}:deferral:` } }, select: { sourceKey: true } })).map((e) => e.sourceKey));
    for (const m of plan) {
      if (m.date > today) return m.date;
      const sourceKey = deferralKey(inv.id, m.key);
      if (done.has(sourceKey)) continue;
      await this.book(tx, inv, documentNumber, { sourceKey, date: await this.openDate(tx, inv.companyId, m.date, today), parts: m.parts, back: true }, userId);
    }
    return null;
  }

  /** A month that is closed by now is caught up today */
  private async openDate(tx: Prisma.TransactionClient, companyId: string, date: Date, today: Date): Promise<Date> {
    try {
      await this.ledger.assertPeriodOpen(tx, companyId, date, { journalType: 'GENERAL' });
      return date;
    } catch (err) {
      if (err instanceof HttpException) return today;
      throw err;
    }
  }

  private async book(
    tx: Prisma.TransactionClient,
    inv: Invoice,
    documentNumber: string,
    entry: { sourceKey: string; date: Date; parts: Array<{ line: DeferrableLine; amount: Prisma.Decimal }>; back: boolean },
    userId: string | null,
  ): Promise<void> {
    const { side: partnerSide, isCreditNote } = DOCUMENT_TYPES[inv.documentType];
    const vendor = partnerSide === 'VENDOR';
    const [journal, deferred] = await Promise.all([this.ledger.journalByCode(tx, inv.companyId, 'MISC'), this.ledger.accountByRole(tx, inv.companyId, vendor ? 'DEFERRED_EXPENSE' : 'DEFERRED_REVENUE')]);
    // A bill leaves the expense (credit) first and comes back (debit) later; a credit note does the opposite, revenue is the mirror
    const lineOnDebit = (entry.back !== isCreditNote) === vendor;
    const side = (debit: boolean, amount: Prisma.Decimal) => (debit === amount.gte(0) ? { debit: amount.abs() } : { credit: amount.abs() });
    const lines: PostingLine[] = entry.parts.map(({ line, amount }) => {
      const analyticDistribution = readDistribution(line.analyticDistribution);
      return { accountId: line.accountId!, partnerId: inv.partnerId, label: line.productNameSnapshot, ...side(lineOnDebit, amount), ...(analyticDistribution ? { analyticDistribution } : {}) };
    });
    lines.push({ accountId: deferred.id, partnerId: inv.partnerId, label: `Penangguhan ${documentNumber}`, ...side(!lineOnDebit, entry.parts.reduce((s, p) => s.add(p.amount), ZERO)) });
    await this.ledger.post(tx, {
      tenantId: inv.tenantId,
      companyId: inv.companyId,
      journalId: journal.id,
      sourceKey: entry.sourceKey,
      date: entry.date,
      reference: `Penangguhan ${documentNumber}`,
      invoiceId: inv.id,
      createdById: userId,
      lines,
    });
  }
}
