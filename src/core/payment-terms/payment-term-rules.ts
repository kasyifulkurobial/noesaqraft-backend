import { BadRequestException } from '@nestjs/common';
import type { PaymentTermValueType } from '@nusa-erp/core-manifest';

export interface PaymentTermLineInput {
  valueType: PaymentTermValueType;
  value: number;
  sequence?: number;
}

const toCents = (n: number) => Math.round(n * 100);
const percentText = (cents: number) => `${(cents / 100).toFixed(2).replace(/\.?0+$/, '')}%`;

/**
 * Same rule as Odoo 19 account.payment.term `_check_lines`, written so a schedule is always complete: percentages stay within
 * 100% in total, a Balance line (at most one, and last) takes the rest, and without a Balance line the percentages must add up to 100%.
 * Fixed amounts have no known total, so they need the Balance line to close the schedule.
 */
export function assertPaymentTermLines(lines: PaymentTermLineInput[]): void {
  const ordered = lines.map((l, index) => ({ ...l, index })).sort((a, b) => (a.sequence ?? (a.index + 1) * 10) - (b.sequence ?? (b.index + 1) * 10) || a.index - b.index);

  ordered.forEach((l, position) => {
    if (l.valueType === 'PERCENT' && (l.value < 0 || l.value > 100)) throw new BadRequestException(`Line ${position + 1}: a percentage must be between 0 and 100`);
  });

  const percentCents = ordered.filter((l) => l.valueType === 'PERCENT').reduce((sum, l) => sum + toCents(l.value), 0);
  if (percentCents > 10000) throw new BadRequestException(`The percentages add up to ${percentText(percentCents)}, which is more than 100%`);

  const balancePositions = ordered.flatMap((l, position) => (l.valueType === 'BALANCE' ? [position] : []));
  if (balancePositions.length > 1) throw new BadRequestException('A payment term can have only one Balance line');
  if (balancePositions.length === 1) {
    if (balancePositions[0] !== ordered.length - 1) throw new BadRequestException('The Balance line must be the last line');
    if (percentCents === 10000) throw new BadRequestException('The percentages already add up to 100%: remove the Balance line');
    return;
  }

  if (ordered.some((l) => l.valueType === 'FIXED')) throw new BadRequestException('Add a Balance line as the last line: fixed amounts leave the rest of the invoice unscheduled');
  if (percentCents !== 10000) {
    throw new BadRequestException(`The percentages add up to ${percentText(percentCents)}: make them add up to 100% or add a Balance line for the rest`);
  }
}

/** Odoo `_check_lines`: the early payment discount only goes with a single 100% line. */
export function assertEarlyDiscount(enabled: boolean, percent: number, days: number, lines: PaymentTermLineInput[]): void {
  if (!enabled) return;
  const single = lines.length === 1 && (lines[0]!.valueType === 'BALANCE' || (lines[0]!.valueType === 'PERCENT' && lines[0]!.value === 100));
  if (!single) throw new BadRequestException('The early payment discount needs a payment term with a single 100% line');
  if (!(percent > 0 && percent < 100)) throw new BadRequestException('The early payment discount must be more than 0% and less than 100%');
  if (!(days > 0)) throw new BadRequestException('The early payment discount days must be more than 0');
}
