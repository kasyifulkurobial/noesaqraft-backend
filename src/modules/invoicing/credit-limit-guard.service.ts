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

      const summary = await this.invoicing.contactSummary({ tenantId: ctx.tenantId, companyId: ctx.companyId, userId: ctx.userId ?? null }, ctx.customerId);
      const receivable = new Prisma.Decimal(summary.receivableDue);

      // Confirmed orders of the customer that still wait for their invoice (what is invoiced already is in the receivable)
      const waiting = await tx.salesOrder.findMany({
        where: { tenantId: ctx.tenantId, companyId: ctx.companyId, customerId: ctx.customerId, status: 'CONFIRMED', invoiceStatus: 'TO_INVOICE', id: { not: ctx.documentId } },
        select: { id: true, totalAmount: true },
      });
      let toInvoice = ZERO;
      for (const order of waiting) {
        const left = order.totalAmount.sub(await this.quantities.regularInvoicedAmount(tx, order.id, ['DRAFT', 'POSTED']));
        if (left.gt(0)) toInvoice = toInvoice.add(left);
      }

      const exposure = receivable.add(toInvoice).add(new Prisma.Decimal(ctx.orderAmount));
      if (exposure.lte(limit)) return;

      if (ctx.overrideCreditLimit) {
        ctx.creditOverride = { creditLimit: limit.toFixed(2), exposure: exposure.toFixed(2) };
        return;
      }
      throw new BadRequestException(
        `${CREDIT_LIMIT_MESSAGE}: ${customer.name} would owe ${formatIdr(exposure)} against a limit of ${formatIdr(limit)} ` +
          `(open receivable ${formatIdr(receivable)}, orders still to invoice ${formatIdr(toInvoice)}, this order ${formatIdr(new Prisma.Decimal(ctx.orderAmount))}). ` +
          'Ask someone with the permission to override the credit limit, or settle part of the receivable first.',
      );
    });
  }
}
