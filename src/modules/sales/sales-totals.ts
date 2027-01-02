import { BadRequestException } from '@nestjs/common';
import { Prisma, SalesOrderLineType } from '@prisma/client';
import { TaxSnapshot, documentTotals, lineUntaxed } from '../../core/taxes/tax-amounts';

/** largest amount a Decimal(15,2) column holds */
export const AMOUNT_LIMIT = new Prisma.Decimal('9999999999999.99');

/** margin percent columns are Decimal(5,2): a sale far below cost (e.g. 10 against a cost of 500) must not overflow them */
const MARGIN_PERCENT_LIMIT = new Prisma.Decimal('999.99');
export function clampMarginPercent(value: Prisma.Decimal): Prisma.Decimal {
  return Prisma.Decimal.max(MARGIN_PERCENT_LIMIT.neg(), Prisma.Decimal.min(MARGIN_PERCENT_LIMIT, value)).toDecimalPlaces(2);
}

export interface TotalledLine {
  lineType?: SalesOrderLineType | null;
  isOptional?: boolean | null;
  subtotal: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
  taxPriceIncluded: boolean;
  margin: Prisma.Decimal;
}

type WithholdingKeys = 'withholdingTaxCodeId' | 'withholdingTaxNameSnapshot' | 'withholdingTaxType' | 'withholdingTaxObjectCode' | 'withholdingTaxRate';

/** A line of an order as it is computed and about to be stored (product, section, note or reward) */
export interface ComputedOrderLine extends TotalledLine, Omit<TaxSnapshot, WithholdingKeys>, Partial<Pick<TaxSnapshot, WithholdingKeys>> {
  sequence?: number;
  lineType: SalesOrderLineType;
  isOptional: boolean;
  supplyRoute?: 'STOCK' | 'DROPSHIP' | null;
  routeId?: string | null;
  productId: string | null;
  productNameSnapshot: string;
  productSkuSnapshot: string | null;
  description: string | null;
  quantity: Prisma.Decimal;
  uomId: string | null;
  uomNameSnapshot: string | null;
  unitPrice: Prisma.Decimal;
  discountPercent: Prisma.Decimal;
  costPrice: Prisma.Decimal;
  marginPercent: Prisma.Decimal;
  taxBase: Prisma.Decimal;
  withholdingTaxAmount?: Prisma.Decimal;
  analyticDistribution: Record<string, number> | null;
  /** Reward lines: the program that gave the discount */
  loyaltyProgramId?: string | null;
}

/**
 * Document amounts and margin of the lines of an order. Optional lines, sections and notes are not part of the order; a
 * reward line (negative) is, so it lowers the totals and the margin.
 */
export function orderTotalsOf(lines: TotalledLine[]) {
  const billableLines = lines.filter((l) => !l.isOptional && l.lineType !== 'SECTION' && l.lineType !== 'NOTE');
  const totals = documentTotals(billableLines);
  // Amount columns are Decimal(15,2): a line or a document above that is refused here instead of failing in the database (500)
  for (const l of lines) {
    if (new Prisma.Decimal(l.subtotal).abs().gt(AMOUNT_LIMIT) || new Prisma.Decimal(l.totalAmount).abs().gt(AMOUNT_LIMIT) || new Prisma.Decimal(l.margin).abs().gt(AMOUNT_LIMIT)) {
      throw new BadRequestException('The amount of a line is too large: reduce the quantity or the unit price');
    }
  }
  if ([totals.subtotal, totals.discountTotal, totals.taxTotal, totals.totalAmount].some((v) => new Prisma.Decimal(v).abs().gt(AMOUNT_LIMIT))) {
    throw new BadRequestException('The total of the document is too large: reduce the quantities or the unit prices');
  }
  const totalMargin = billableLines.reduce((acc, l) => acc.add(l.margin), new Prisma.Decimal(0));
  const totalUntaxed = billableLines.reduce((acc, l) => acc.add(lineUntaxed(l)), new Prisma.Decimal(0));
  const totalMarginPercent = clampMarginPercent(totalUntaxed.gt(0) ? totalMargin.div(totalUntaxed).mul(100) : new Prisma.Decimal(0));
  return {
    docSubtotal: totals.subtotal,
    docDiscountTotal: totals.discountTotal,
    docTaxTotal: totals.taxTotal,
    docTotalAmount: totals.totalAmount,
    docMargin: totalMargin,
    docMarginPercent: totalMarginPercent,
  };
}
