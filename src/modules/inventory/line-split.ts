import { Prisma } from '@prisma/client';
import { toBaseQuantity } from './inventory.constants';

type SplittableLine = Prisma.StockOperationLineGetPayload<{
  include: { uom: { select: { conversionFactor: true } }; product: { select: { baseUom: { select: { conversionFactor: true } } } }; reservation: true };
}>;

/** Cuts a line down to `quantity` (in its own unit) and applies `data` to it; the rest becomes a line of its own, with its share of the reservation. Returns the id of that line. */
export async function splitLine(tx: Prisma.TransactionClient, line: SplittableLine, quantity: Prisma.Decimal, data: Prisma.StockOperationLineUncheckedUpdateInput, sequence: number): Promise<string | null> {
  const rest = line.plannedQuantity.sub(quantity);
  const done = Prisma.Decimal.min(line.doneQuantity, quantity);
  await tx.stockOperationLine.update({ where: { id: line.id }, data: { ...data, plannedQuantity: quantity, doneQuantity: done } });
  if (rest.lte(0)) return null;
  const { id: _id, uom, product, reservation, createdAt: _createdAt, updatedAt: _updatedAt, ...same } = line;
  // (a caller may have read more relations than the ones above: only the columns are copied)
  const columns = Object.fromEntries(Object.entries(same).filter(([, v]) => v === null || typeof v !== 'object' || v instanceof Date || Prisma.Decimal.isDecimal(v)));
  const other = await tx.stockOperationLine.create({ data: { ...(columns as typeof same), sequence, plannedQuantity: rest, doneQuantity: line.doneQuantity.sub(done) } });
  if (!reservation) return other.id;
  const keep = Prisma.Decimal.min(reservation.baseQuantity, toBaseQuantity(quantity, uom.conversionFactor, product.baseUom.conversionFactor));
  const over = reservation.baseQuantity.sub(keep);
  if (over.isZero()) return other.id;
  await tx.stockReservation.update({ where: { id: reservation.id }, data: { baseQuantity: keep } });
  const { id: _r, createdAt: _c, updatedAt: _u, ...held } = reservation;
  await tx.stockReservation.create({ data: { ...held, operationLineId: other.id, baseQuantity: over } });
  return other.id;
}
