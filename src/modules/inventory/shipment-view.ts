import { type Prisma, type StockOperationStatus, type StockOperationType } from '@prisma/client';
import { shipmentStatus, type ShipmentDto } from '@nusa-erp/core-manifest';

/** Goods travel out to the partner once the delivery is done, and back from them while the return is still awaited */
export function courierDirection(op: { type: StockOperationType; status: StockOperationStatus; returnOfId: string | null; partnerId: string | null }): 'OUT' | 'BACK' | null {
  if (!op.partnerId) return null;
  if (op.type === 'DELIVERY' && op.status === 'DONE') return 'OUT';
  return op.type === 'RECEIPT' && op.returnOfId && (op.status === 'DRAFT' || op.status === 'READY') ? 'BACK' : null;
}

/** A courier has the parcel, or may have it */
export const isBooked = (shipment: { status: string } | null | undefined): boolean => Boolean(shipment && !shipmentStatus(shipment.status).over);

export function toShipmentDto(s: Prisma.StockShipmentGetPayload<{ include: { carrier: { select: { name: true } } } }>): ShipmentDto {
  return {
    id: s.id,
    carrierId: s.carrierId,
    carrierName: s.carrier?.name ?? null,
    service: s.service,
    serviceName: s.serviceName,
    status: s.status,
    waybill: s.waybill,
    trackingLink: s.trackingLink,
    driverName: s.driverName,
    driverPhone: s.driverPhone,
    weight: s.weight.toString(),
    price: s.price?.toString() ?? null,
    isTest: s.isTest,
    history: s.history as unknown as ShipmentDto['history'],
    problem: s.problem,
    checkedAt: s.checkedAt.toISOString(),
  };
}
