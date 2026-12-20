import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import { OrderInvoicingService } from './order-invoicing.service';
import { OrderQuantitiesService } from './order-quantities.service';
import { ZERO, formatIdr } from './invoicing.constants';

/** Start of the refusal message: the Sales screen recognises it to offer the override to those who may use it */
export const CREDIT_LIMIT_MESSAGE = 'Credit limit exceeded';

/**
 * The credit limit of a customer (Odoo account `credit_limit`, checked when a sales order is confirmed). What the customer owes is the
 * open receivable (credits and payments on account netted, as on the contact), plus their other confirmed orders that are still to be
 * invoiced, plus this order. Above the limit the confirmation is refused, unless the user holds sales.credit.override and asked to
 * override; the hook then reports the override so Sales can record it. Sales never imports Invoicing: it runs the hook inside its
 * confirm transaction and this service answers it.
 */
@Injectable()
export class CreditLimitGuardService implements OnModuleInit {
  constructor(
    private readonly hooks: PostingHooksService,
    private readonly invoicing: OrderInvoicingService,
    private readonly quantities: OrderQuantitiesService,
  ) {}

  onModuleInit(): void {
    this.hooks.register('sales-order.before-confirm', async (tx, ctx) => {
      const customer = await tx.contact.findFirst({
        where: { id: ctx.customerId, tenantId: ctx.tenantId, companyId: ctx.companyId },
        select: { name: true, creditLimit: true },
      });
      const limit = customer?.creditLimit ?? ZERO;
      if (!customer || limit.lte(0)) return; // no limit set: nothing to check

      // Orders of one customer pass this check one at a time: each one has to see the orders confirmed before it (they commit
      // before the lock is released), otherwise parallel confirmations all see the same exposure and together go over the limit
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`credit-limit:${ctx.tenantId}:${ctx.companyId}:${ctx.customerId}`}))`;

      // The checks run on the confirm transaction itself: a second connection per confirmation would exhaust the pool under load
      const summary = await this.invoicing.contactSummary({ tenantId: ctx.tenantId, companyId: ctx.companyId, userId: ctx.userId ?? null }, ctx.customerId, tx);
      const receivable = new Prisma.Decimal(summary.receivableDue);

      // Invoices still in draft are owed as soon as they are posted: they count too (and the orders below do not count them twice)
      const drafts = await tx.invoice.aggregate({
        where: { tenantId: ctx.tenantId, companyId: ctx.companyId, partnerId: ctx.customerId, documentType: 'CUSTOMER_INVOICE', status: 'DRAFT' },
        _sum: { totalAmount: true },
      });
      const draftInvoiced = drafts._sum.totalAmount ?? ZERO;

      // Confirmed orders of the customer that still wait for their invoice (what is invoiced already is in the receivable or the drafts)
      const waiting = await tx.salesOrder.findMany({
        where: { tenantId: ctx.tenantId, companyId: ctx.companyId, customerId: ctx.customerId, status: 'CONFIRMED', invoiceStatus: 'TO_INVOICE', id: { not: ctx.documentId } },
        select: { id: true, totalAmount: true },
      });
      let toInvoice = ZERO;
      for (const order of waiting) {
        const left = order.totalAmount.sub(await this.quantities.regularInvoicedAmount(tx, order.id, ['DRAFT', 'POSTED']));
        if (left.gt(0)) toInvoice = toInvoice.add(left);
      }

      let orderAmount = new Prisma.Decimal(ctx.orderAmount);
      if (ctx.isEdit) orderAmount = Prisma.Decimal.max(ZERO, orderAmount.sub(await this.quantities.regularInvoicedAmount(tx, ctx.documentId, ['DRAFT', 'POSTED'])));
      const exposure = receivable.add(draftInvoiced).add(toInvoice).add(orderAmount);
      if (exposure.lte(limit)) return;

      if (ctx.overrideCreditLimit) {
        ctx.creditOverride = { creditLimit: limit.toFixed(2), exposure: exposure.toFixed(2) };
        return;
      }
      throw new BadRequestException(
        `${CREDIT_LIMIT_MESSAGE}: ${customer.name} would owe ${formatIdr(exposure)} against a limit of ${formatIdr(limit)} ` +
          `(open receivable ${formatIdr(receivable)}, draft invoices ${formatIdr(draftInvoiced)}, orders still to invoice ${formatIdr(toInvoice)}, this order ${formatIdr(orderAmount)}). ` +
          'Ask someone with the permission to override the credit limit, or settle part of the receivable first.',
      );
    });
  }
}
