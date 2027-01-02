import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type StockShipment } from '@prisma/client';
import { isCourierMethod, shipmentStatus, SHIPMENT_STATUS, type ShipmentCancelReason, type ShippingOptionsDto, type StockOperationDetailDto } from '@nusa-erp/core-manifest';
import { AuditService } from '../../core/audit/audit.service';
import { type CourierBooking, CourierKeyError, type CourierParcel, CourierRefusedError } from '../../core/delivery/couriers/courier-provider';
import { courierProvider } from '../../core/delivery/couriers/courier-registry';
import { DeliveryRatesService, type RatedCarrier, type ShippingRequest } from '../../core/delivery/delivery-rates.service';
import { DomainEventsService } from '../../core/events/domain-events.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { InventoryActor } from './inventory-access';
import { toBaseQuantity } from './inventory.constants';
import { PackagesService } from './packages.service';
import { courierDirection, isBooked } from './shipment-view';
import { ShippingLabelService } from './shipping-label.service';
import { StockLedgerRepository } from './stock-ledger.repository';
import { StockOperationsService } from './stock-operations.service';

const ZERO = new Prisma.Decimal(0);
/** A booking that is being made right now answers within the time the provider gets */
const BOOKING_MS = 60_000;
const FOLLOW_DAYS = 60;
const FOLLOW_AT_ONCE = 200;
const OVER = Object.keys(SHIPMENT_STATUS).filter((s) => !SHIPMENT_STATUS[s]!.open);
/** The courier did not carry it, so it is not paid either */
const UNPAID = ['BOOKING', 'CANCELLED', 'REJECTED', 'COURIER_NOT_FOUND'];

const operationInclude = {
  salesOrder: { select: { deliveryAddressSnapshot: true, documentNumber: true } },
  lines: {
    select: {
      productId: true,
      plannedQuantity: true,
      doneQuantity: true,
      resultPackageId: true,
      uom: { select: { conversionFactor: true } },
      product: { select: { salePrice: true, baseUom: { select: { conversionFactor: true } } } },
      salesOrderLine: { select: { productId: true, quantity: true, totalAmount: true, uom: { select: { conversionFactor: true } } } },
    },
  },
  shipments: { orderBy: { createdAt: 'desc' }, take: 1 },
} satisfies Prisma.StockOperationInclude;
type ShippedOperation = Prisma.StockOperationGetPayload<{ include: typeof operationInclude }>;

export interface CourierChoice {
  carrierId: string;
  service: string;
}

/** Couriers for deliveries and for returns of customers (Odoo send_to_shipper, get_return_label, cancel_shipment) */
@Injectable()
export class ShipmentsService {
  private readonly logger = new Logger(ShipmentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: DomainEventsService,
    private readonly rates: DeliveryRatesService,
    private readonly packages: PackagesService,
    private readonly ledger: StockLedgerRepository,
    private readonly operations: StockOperationsService,
    private readonly labels: ShippingLabelService,
  ) {}

  async options(actor: InventoryActor, id: string): Promise<ShippingOptionsDto> {
    const op = await this.load(actor, id);
    return this.rates.options(this.owner(actor), await this.requestOf(actor, op), { couriers: true });
  }

  async book(actor: InventoryActor, id: string, choice: CourierChoice): Promise<StockOperationDetailDto> {
    const op = await this.load(actor, id);
    // Whether the last try went through is not known: the same one is asked again, never another next to it
    const pending = op.shipments[0]?.status === 'BOOKING' ? op.shipments[0] : null;
    const { carrierId, service } = pending?.carrierId ? { carrierId: pending.carrierId, service: pending.service } : choice;
    const carrier = await this.rates.carrier(this.owner(actor), carrierId);
    if (!isCourierMethod(carrier.deliveryType)) throw new BadRequestException(`${carrier.name} has no courier to book: enter the tracking number yourself`);
    const request = await this.rates.courierRequest(this.owner(actor), carrier, await this.requestOf(actor, op));

    let serviceName = pending?.serviceName ?? (op.carrierId === carrierId && op.courierService === service ? op.courierServiceName : null);
    if (!serviceName) {
      const rate = (await this.rates.courierRates(carrier, request)).find((r) => r.service === service);
      if (!rate) throw new BadRequestException('This courier service does not deliver this parcel. Choose another one');
      serviceName = rate.name;
    }

    const weight = new Prisma.Decimal(request.parcels.reduce((sum, p) => sum + p.grams, 0)).div(1000);
    const provider = courierProvider(carrier.deliveryType);
    const key = this.rates.keyOf(carrier);
    const shipment = await this.claim(actor, op.id, { carrierId, provider: carrier.deliveryType, service, serviceName, weight, isTest: provider.isTestKey(key) });
    let booking: CourierBooking;
    try {
      booking = await provider.book(key, request, service, shipment.id, op.documentNumber);
    } catch (err) {
      if (err instanceof CourierRefusedError && !(pending && err instanceof CourierKeyError)) await this.prisma.stockShipment.delete({ where: { id: shipment.id } });
      else await this.prisma.stockShipment.update({ where: { id: shipment.id }, data: { problem: (err instanceof HttpException ? err.message : 'Something went wrong while booking').slice(0, 500) } });
      throw err;
    }
    await this.prisma.stockOperation.update({ where: { id: op.id }, data: { carrierId, courierService: service, courierServiceName: serviceName, trackingReference: booking.waybill, version: { increment: 1 } } });
    await this.store(shipment, booking, actor.userId);
    await this.audit.log({ ...actor, action: 'inventory.shipment.booked', entity: 'StockOperation', entityId: op.id, payload: { documentNumber: op.documentNumber, service: serviceName, waybill: booking.waybill, price: booking.price } });
    await this.note(actor, op.id, [`${serviceName} booked`, booking.waybill ? `tracking number ${booking.waybill}` : null].filter(Boolean).join(', ') + '.', actor.userId);
    return this.operations.getOperation(actor, op.id);
  }

  /** A delivery that left books the courier that was chosen on its order. The goods are gone either way: what goes wrong becomes a note. */
  async bookOnValidation(actor: InventoryActor, id: string): Promise<void> {
    const op = await this.prisma.stockOperation.findFirst({
      where: { id, companyId: actor.companyId, type: 'DELIVERY', returnOfId: null, carrier: { bookOnValidate: true } },
      select: { carrierId: true, courierService: true, carrier: { select: { name: true, deliveryType: true } }, shipments: { select: { status: true }, orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    if (!op?.carrier || !isCourierMethod(op.carrier.deliveryType) || isBooked(op.shipments[0])) return;
    try {
      if (!op.courierService) throw new BadRequestException(`No service of ${op.carrier.name} was chosen`);
      await this.book(actor, id, { carrierId: op.carrierId!, service: op.courierService });
    } catch (err) {
      if (!(err instanceof HttpException)) this.logger.error(`Courier of operation ${id}: ${err instanceof Error ? err.message : String(err)}`);
      const why = err instanceof HttpException ? `${err.message.replace(/\.$/, '')}.` : '';
      await this.note(actor, id, `The courier was not booked. ${why} Use Book courier to try again.`.replace('  ', ' ')).catch((e) => this.logger.error(`Note on operation ${id} failed: ${String(e)}`));
    }
  }

  async refresh(actor: InventoryActor, id: string): Promise<StockOperationDetailDto> {
    const shipment = await this.current(actor, id);
    if (!shipment.externalId) throw new BadRequestException('The courier has not confirmed this booking yet. Try to book it again');
    await this.follow(shipment, actor.userId);
    return this.operations.getOperation(actor, id);
  }

  async cancel(actor: InventoryActor, id: string, code: ShipmentCancelReason, reason: string): Promise<StockOperationDetailDto> {
    const shipment = await this.current(actor, id);
    if (!shipment.externalId) throw new BadRequestException('It is not known whether the courier took this booking. Try to book it again first, then cancel it');
    const { label, cancellable } = shipmentStatus(shipment.status);
    if (!cancellable) throw new BadRequestException(`This shipment is "${label}" and cannot be cancelled any more`);
    const { provider, key } = await this.accountOf(shipment);
    try {
      await provider.cancel(key, shipment.externalId, code, reason);
    } catch (err) {
      // Refused means our status was old: show the real one
      if (!(err instanceof CourierRefusedError) || !isOver(await this.follow(shipment, actor.userId).catch(() => shipment.status))) throw err;
    }
    await this.prisma.stockShipment.update({ where: { id: shipment.id }, data: { status: 'CANCELLED', checkedAt: new Date() } });
    if (shipment.waybill) await this.prisma.stockOperation.updateMany({ where: { id, trackingReference: shipment.waybill }, data: { trackingReference: null, version: { increment: 1 } } });
    await this.costChanged(shipment, actor.userId);
    await this.audit.log({ ...actor, action: 'inventory.shipment.cancelled', entity: 'StockOperation', entityId: id, payload: { service: shipment.serviceName, waybill: shipment.waybill, code, reason } });
    await this.note(actor, id, `${shipment.serviceName} cancelled: ${reason}`, actor.userId);
    return this.operations.getOperation(actor, id);
  }

  async label(actor: InventoryActor, id: string): Promise<{ buffer: Buffer; filename: string }> {
    const shipment = await this.current(actor, id);
    if (!shipment.externalId) throw new BadRequestException('The courier has not confirmed this booking yet');
    const { provider, key, carrier } = await this.accountOf(shipment);
    const filename = `LABEL-${(shipment.waybill ?? shipment.id).replace(/[^\w-]+/g, '-')}`;
    const official = await provider.label(key, shipment.externalId);
    if (official) return { buffer: official, filename };
    if (!shipment.waybill) throw new BadRequestException('The courier has not given a tracking number yet. Refresh the status in a moment');
    const op = await this.prisma.stockOperation.findFirstOrThrow({ where: { id, companyId: actor.companyId }, include: operationInclude });
    const request = await this.rates.courierRequest(this.owner(actor), carrier, await this.requestOf(actor, op));
    return { buffer: await this.labels.print({ shipment, request, reference: op.salesOrder?.documentNumber ?? op.documentNumber }), filename };
  }

  /** A provider says there is news about one of its orders. What it is is asked with our own key: anyone can call this address. */
  async announced(token: string, externalId: unknown): Promise<void> {
    const carrier = /^[\w-]{1,64}$/.test(token) ? await this.prisma.deliveryCarrier.findFirst({ where: { webhookToken: token }, select: { id: true } }) : null;
    if (!carrier) throw new NotFoundException();
    if (typeof externalId !== 'string') return;
    const shipment = await this.prisma.stockShipment.findFirst({ where: { carrierId: carrier.id, externalId } });
    if (shipment) await this.follow(shipment).catch((err) => this.logger.warn(`Shipment ${shipment.id} was announced but not read: ${err instanceof Error ? err.message : String(err)}`));
  }

  /** The shipments that are on their way, the ones not looked at for the longest time first */
  async followOpen(): Promise<number> {
    const open = await this.prisma.stockShipment.findMany({
      where: { status: { notIn: OVER }, externalId: { not: null }, carrier: { apiKey: { not: null } }, createdAt: { gt: new Date(Date.now() - FOLLOW_DAYS * 86_400_000) } },
      orderBy: { checkedAt: 'asc' },
      take: FOLLOW_AT_ONCE,
    });
    let changed = 0;
    for (const shipment of open) {
      try {
        if ((await this.follow(shipment)) !== shipment.status) changed++;
      } catch (err) {
        this.logger.warn(`Status of shipment ${shipment.id}: ${err instanceof Error ? err.message : String(err)}`);
        // One that cannot be read must not keep the others waiting
        await this.prisma.stockShipment.update({ where: { id: shipment.id }, data: { checkedAt: new Date() } });
      }
    }
    return changed;
  }

  // ------------------------------------------------------------

  /** One booking per delivery at a time; its id is the reference the provider recognises a second try by */
  private claim(actor: InventoryActor, operationId: string, data: Pick<Prisma.StockShipmentUncheckedCreateInput, 'carrierId' | 'provider' | 'service' | 'serviceName' | 'weight' | 'isTest'>): Promise<StockShipment> {
    return this.prisma.$transaction(async (tx) => {
      await this.ledger.lockOperation(tx, actor.tenantId, actor.companyId, operationId);
      const last = await tx.stockShipment.findFirst({ where: { operationId }, orderBy: { createdAt: 'desc' } });
      if (last?.status === 'BOOKING') {
        if (!last.problem && Date.now() - last.checkedAt.getTime() < BOOKING_MS) throw new ConflictException('The courier is being booked right now. Refresh this page in a moment');
        return tx.stockShipment.update({ where: { id: last.id }, data: { problem: null, checkedAt: new Date() } });
      }
      if (isBooked(last)) throw new ConflictException('A courier is booked for this already');
      return tx.stockShipment.create({ data: { ...data, operationId, tenantId: actor.tenantId, companyId: actor.companyId, createdById: actor.userId } });
    });
  }

  /** Asks the provider how it stands and keeps the answer */
  private async follow(shipment: StockShipment, userId: string | null = null): Promise<string> {
    const { provider, key } = await this.accountOf(shipment);
    return this.store(shipment, await provider.track(key, shipment.externalId!), userId);
  }

  private async store(shipment: StockShipment, booking: CourierBooking, userId: string | null = null): Promise<string> {
    await this.prisma.stockShipment.update({
      where: { id: shipment.id },
      data: {
        externalId: booking.externalId,
        status: booking.status,
        waybill: booking.waybill ?? shipment.waybill,
        routingCode: booking.routingCode ?? shipment.routingCode,
        trackingLink: booking.link ?? shipment.trackingLink,
        driverName: booking.driverName,
        driverPhone: booking.driverPhone,
        price: booking.price ?? shipment.price,
        history: booking.history as unknown as Prisma.InputJsonValue,
        problem: null,
        checkedAt: new Date(),
      },
    });
    const isOverNow = isOver(booking.status);
    if (isOverNow && shipment.waybill) await this.prisma.stockOperation.updateMany({ where: { id: shipment.operationId, trackingReference: shipment.waybill }, data: { trackingReference: null, version: { increment: 1 } } });
    // Some couriers give the number after the booking
    else if (!isOverNow && booking.waybill && booking.waybill !== shipment.waybill) await this.prisma.stockOperation.updateMany({ where: { id: shipment.operationId, trackingReference: shipment.waybill }, data: { trackingReference: booking.waybill, version: { increment: 1 } } });
    if (booking.status !== shipment.status) {
      const { label, tone } = shipmentStatus(booking.status);
      const last = booking.history.at(-1)?.note;
      if (tone !== 'info') await this.note(shipment, shipment.operationId, `${shipment.serviceName}: ${label}${last ? `. ${last}` : ''}`);
    }
    if ((booking.price ?? null) !== (shipment.price?.toNumber() ?? null) || UNPAID.includes(booking.status) !== UNPAID.includes(shipment.status)) await this.costChanged(shipment, userId);
    return booking.status;
  }

  /** The order may bill what the couriers really charge: it hears the total of all its deliveries */
  private async costChanged(shipment: StockShipment, userId: string | null): Promise<void> {
    const op = await this.prisma.stockOperation.findUnique({ where: { id: shipment.operationId }, select: { salesOrderId: true, type: true, returnOfId: true } });
    if (!op?.salesOrderId || op.type !== 'DELIVERY' || op.returnOfId || !shipment.carrierId) return;
    const paid = await this.prisma.stockShipment.findMany({
      where: { carrierId: shipment.carrierId, price: { not: null }, status: { notIn: UNPAID }, operation: { salesOrderId: op.salesOrderId, type: 'DELIVERY', returnOfId: null } },
      select: { price: true, operation: { select: { documentNumber: true } } },
      orderBy: { createdAt: 'asc' },
    });
    await this.events.emit('inventory.shipping-cost.changed', {
      tenantId: shipment.tenantId,
      companyId: shipment.companyId,
      userId,
      orderId: op.salesOrderId,
      carrierId: shipment.carrierId,
      costs: paid.map((s) => s.price!.toNumber()),
      reference: Array.from(new Set(paid.map((s) => s.operation.documentNumber))).join(', '),
    });
  }

  private async accountOf(shipment: StockShipment) {
    if (!shipment.carrierId) throw new BadRequestException('The delivery method of this shipment was deleted');
    const carrier = await this.rates.carrier(shipment, shipment.carrierId);
    return { carrier, provider: courierProvider(shipment.provider), key: this.rates.keyOf(carrier) };
  }

  private async load(actor: InventoryActor, id: string): Promise<ShippedOperation> {
    const op = await this.prisma.stockOperation.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: operationInclude });
    if (!op) throw new NotFoundException('Stock operation not found');
    if (!courierDirection(op)) throw new BadRequestException('A courier can be booked for a delivery that is done, or for a return of a customer that is still awaited');
    return op;
  }

  private async current(actor: InventoryActor, id: string): Promise<StockShipment> {
    const shipment = await this.prisma.stockShipment.findFirst({ where: { operationId: id, tenantId: actor.tenantId, companyId: actor.companyId }, orderBy: { createdAt: 'desc' } });
    if (!shipment || !isBooked(shipment)) throw new BadRequestException('No courier is booked for this');
    return shipment;
  }

  private async requestOf(actor: InventoryActor, op: ShippedOperation): Promise<ShippingRequest> {
    const quantityOf = (l: ShippedOperation['lines'][number]) => toBaseQuantity(op.status === 'DONE' ? l.doneQuantity : l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor);
    const valueOf = (l: ShippedOperation['lines'][number]) => {
      const sold = l.salesOrderLine;
      const each = sold?.productId === l.productId && sold.quantity.gt(0) ? sold.totalAmount.div(toBaseQuantity(sold.quantity, sold.uom?.conversionFactor ?? l.product.baseUom.conversionFactor, l.product.baseUom.conversionFactor)) : l.product.salePrice;
      return each.mul(quantityOf(l));
    };
    const loadOf = (lines: ShippedOperation['lines']) => this.rates.loadOf(this.owner(actor), lines.map((l) => ({ productId: l.productId, baseQuantity: quantityOf(l) })));
    const total = (lines: ShippedOperation['lines']) => lines.reduce((sum, l) => sum.add(valueOf(l)), ZERO);
    const load = await loadOf(op.lines);
    const goodsValue = total(op.lines);
    const packed = op.lines.filter((l) => l.resultPackageId);

    let parcels: CourierParcel[];
    if (op.shippingWeight?.gt(0)) {
      load.weight = op.shippingWeight;
      parcels = [this.rates.looseParcel(load, goodsValue)];
    } else if (packed.length > 0) {
      const boxes = (await this.packages.labels(actor, { operationId: op.id })).filter((p) => !p.containerNumber);
      const loose = op.lines.filter((l) => !l.resultPackageId);
      // What each box is worth is not known apart: the insurance covers the whole shipment
      const share = total(packed).div(boxes.length);
      parcels = boxes.map((p) => ({ name: p.contents.map((c) => c.name).join(', ').slice(0, 200) || p.number, value: share.toDecimalPlaces(0).toNumber(), grams: p.weight.mul(1000).ceil().toNumber(), ...(p.size ? { size: p.size } : {}) }));
      const rest = await loadOf(loose);
      if (rest.weight.gt(0)) parcels.push(this.rates.looseParcel(rest, total(loose)));
      load.weight = new Prisma.Decimal(parcels.reduce((sum, p) => sum + p.grams, 0)).div(1000);
    } else {
      parcels = [this.rates.looseParcel(load, goodsValue)];
    }
    return {
      load,
      parcels,
      orderTotal: goodsValue,
      goodsValue,
      comesBack: courierDirection(op) === 'BACK',
      destination: await this.rates.destinationOf(this.owner(actor), op.partnerId!, op.salesOrder?.deliveryAddressSnapshot),
      warehouseId: op.warehouseId,
      preferredCarrierId: op.carrierId,
    };
  }

  private async note(at: { tenantId: string; companyId: string }, operationId: string, body: string, authorId: string | null = null): Promise<void> {
    await this.prisma.chatterMessage.create({ data: { tenantId: at.tenantId, companyId: at.companyId, documentType: 'STOCK_OPERATION', documentId: operationId, messageType: 'NOTE', body, authorId } });
  }

  private owner(actor: InventoryActor) {
    return { tenantId: actor.tenantId, companyId: actor.companyId };
  }
}

const isOver = (status: string) => Boolean(shipmentStatus(status).over);
