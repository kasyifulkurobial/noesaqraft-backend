import { BadRequestException, HttpException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isCourierMethod, type SalesOrderDetailDto, type ShippingOptionDto, type ShippingOptionsDto } from '@nusa-erp/core-manifest';
import { DeliveryRatesService, type ShippingRequest } from '../../core/delivery/delivery-rates.service';
import { DomainEventsService, type ShippingCostEvent } from '../../core/events/domain-events.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { TaxesService } from '../../core/taxes/taxes.service';
import type { ChooseShippingDto, CreateSalesOrderLineDto } from './dto/sales.dto';
import { SalesService, lineInput } from './sales.service';

interface ShippingActor {
  tenantId: string;
  companyId: string;
  userId: string;
}

const orderInclude = {
  lines: { orderBy: { sequence: 'asc' }, include: { uom: { select: { conversionFactor: true } }, product: { select: { baseUom: { select: { conversionFactor: true } } } } } },
  customer: { select: { deliveryCarrierId: true } },
  carrier: { select: { productId: true } },
} satisfies Prisma.SalesOrderInclude;
type ShippedOrder = Prisma.SalesOrderGetPayload<{ include: typeof orderInclude }>;

const rupiah = (v: string | number) => `Rp ${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Number(v))}`;

/** "Add shipping" (Odoo choose.delivery.carrier): the delivery method of an order and the line that charges it */
@Injectable()
export class SalesShippingService implements OnModuleInit {
  private readonly logger = new Logger(SalesShippingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sales: SalesService,
    private readonly rates: DeliveryRatesService,
    private readonly taxes: TaxesService,
    private readonly events: DomainEventsService,
  ) {}

  onModuleInit(): void {
    this.events.on('inventory.shipping-cost.changed', (e) => this.billRealCost(e));
  }

  async options(actor: ShippingActor, orderId: string, weight?: number): Promise<ShippingOptionsDto> {
    const order = await this.load(actor, orderId);
    return this.rates.options(actor, await this.requestOf(actor, order, weight));
  }

  /** The price is asked again here: what the browser showed is not what is charged */
  async choose(actor: ShippingActor, orderId: string, dto: ChooseShippingDto): Promise<SalesOrderDetailDto> {
    const order = await this.load(actor, orderId);
    const request = await this.requestOf(actor, order, dto.weight);
    const { options, problems } = await this.rates.options(actor, request, { carrierId: dto.carrierId });
    const option = options.find((o) => o.service === (dto.service ?? null));
    if (!option) throw new BadRequestException(problems[0]?.message ?? 'This delivery method does not deliver this order any more. Choose another one');

    const saved = await this.sales.updateSalesOrder(
      actor.tenantId,
      actor.companyId,
      actor.userId,
      orderId,
      { version: dto.version, lines: await this.withShipping(actor, order, option.carrierId, option.isEstimate ? 0 : Number(option.price), describe(option)) },
      { carrierId: option.carrierId, courierService: option.service, courierServiceName: option.service ? option.name : null },
    );
    if (order.status === 'CONFIRMED') await this.events.emit('sales.order.shipping-chosen', { ...actor, orderId });
    return saved;
  }

  /** The lines of the order with one that charges the shipping, in the place of the one that was there */
  private async withShipping(actor: ShippingActor, order: ShippedOrder, carrierId: string, unitPrice: number, description: string): Promise<CreateSalesOrderLineDto[]> {
    const { product } = await this.prisma.deliveryCarrier.findUniqueOrThrow({
      where: { id: carrierId },
      select: { product: { select: { id: true, name: true, productType: true, baseUomId: true, saleTaxCodeId: true } } },
    });
    if (product.productType === 'GOODS') throw new BadRequestException(`"${product.name}" is a product that is kept in stock. Give the delivery method a service as its delivery product`);
    const tax = product.saleTaxCodeId ? await this.prisma.taxCode.findUnique({ where: { id: product.saleTaxCodeId } }) : null;
    const { map } = await this.taxes.fiscalMapper(actor.tenantId, actor.companyId, order.customerId);
    const isShipping = (l: ShippedOrder['lines'][number]) => l.productId !== null && (l.productId === order.carrier?.productId || l.productId === product.id);
    const old = order.lines.find((l) => l.productId === product.id);
    const others = order.lines.filter((l) => l.lineType !== 'REWARD' && !isShipping(l));
    return [
      ...others.map((l) => ({ ...lineInput(l), id: l.id, costPrice: Number(l.costPrice) }) as CreateSalesOrderLineDto),
      {
        ...(old ? { id: old.id } : {}),
        sequence: old?.sequence ?? Math.max(0, ...order.lines.map((l) => l.sequence)) + 10,
        lineType: 'PRODUCT' as const,
        productId: product.id,
        description,
        quantity: 1,
        uomId: product.baseUomId,
        unitPrice,
        taxCodeId: map(tax)?.id ?? null,
      },
    ].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
  }

  /**
   * A method that bills what the courier charged puts that on the order once it is known. An order that cannot take it (locked, or
   * the shipping is invoiced already) keeps a note instead.
   */
  private async billRealCost(e: ShippingCostEvent): Promise<void> {
    const actor = { tenantId: e.tenantId, companyId: e.companyId };
    const carrier = await this.rates.carrier(actor, e.carrierId);
    const order = await this.load(actor, e.orderId);
    if (carrier.invoicePolicy !== 'REAL' || order.carrierId !== carrier.id) return;
    const request = await this.requestOf(actor, order);
    const price = this.rates.charged(carrier, e.costs, request.orderTotal);
    const line = order.lines.find((l) => l.productId === carrier.productId);
    if (line?.unitPrice.equals(price)) return;
    const userId = e.userId ?? order.updatedById ?? order.createdById;
    try {
      if (!userId) throw new BadRequestException('There is no user to change the order for');
      await this.sales.updateSalesOrder(actor.tenantId, actor.companyId, userId, order.id, {
        version: order.version,
        // The goods have left: the amount is owed whatever the limit says
        overrideCreditLimit: true,
        lines: await this.withShipping({ ...actor, userId }, order, carrier.id, price.toNumber(), e.costs.length > 0 && price.isZero() ? `${order.courierServiceName ?? carrier.name}\nGratis ongkir` : (order.courierServiceName ?? carrier.name)),
      });
    } catch (err) {
      if (!(err instanceof HttpException)) throw err;
      this.logger.warn(`Shipping cost of ${e.reference} is not on order ${order.documentNumber}: ${err.message}`);
      await this.prisma.chatterMessage.create({ data: { ...actor, documentType: 'SALES_ORDER', documentId: order.id, messageType: 'NOTE', authorId: null, body: `The shipping of ${e.reference} costs ${rupiah(price.toString())}, but it could not be put on this order. ${err.message}` } });
    }
  }

  private async requestOf(actor: Omit<ShippingActor, 'userId'>, order: ShippedOrder, weight?: number): Promise<ShippingRequest> {
    const lines = order.lines.filter((l) => l.lineType === 'PRODUCT' && !l.isOptional && l.productId && l.productId !== order.carrier?.productId);
    const load = await this.rates.loadOf(actor, lines.map((l) => ({ productId: l.productId!, baseQuantity: l.quantity.mul(l.uom?.conversionFactor ?? 1).div(l.product?.baseUom.conversionFactor ?? 1) })));
    if (weight !== undefined) load.weight = new Prisma.Decimal(weight);
    const shipping = order.lines.filter((l) => l.productId && l.productId === order.carrier?.productId).reduce((sum, l) => sum.add(l.taxPriceIncluded ? l.totalAmount : l.totalAmount.add(l.taxAmount)), new Prisma.Decimal(0));
    return {
      load,
      orderTotal: order.totalAmount.sub(shipping),
      goodsValue: lines.reduce((sum, l) => sum.add(l.totalAmount), new Prisma.Decimal(0)),
      destination: await this.rates.destinationOf(actor, order.customerId, order.deliveryAddressSnapshot),
      warehouseId: order.warehouseId,
      preferredCarrierId: order.carrierId ?? order.customer.deliveryCarrierId,
    };
  }

  private async load(actor: Omit<ShippingActor, 'userId'>, id: string): Promise<ShippedOrder> {
    const order = await this.prisma.salesOrder.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: orderInclude });
    if (!order) throw new NotFoundException('Sales document not found');
    if (order.status === 'CANCELLED') throw new BadRequestException('This order is cancelled');
    // shortcut: prices of couriers and methods are in rupiah, convert them when delivery methods get a currency
    if (order.currencyCode !== 'IDR') throw new BadRequestException('Shipping can only be added to an order in IDR: the delivery methods are priced in rupiah');
    return order;
  }
}

/** The customer reads this on the quotation */
function describe(o: ShippingOptionDto): string {
  const notes = [o.duration && isCourierMethod(o.deliveryType) ? `Estimasi ${o.duration.replace(/days?/i, 'hari').replace(/hours?/i, 'jam')}` : null, o.isFree ? 'Gratis ongkir' : o.isEstimate ? `Perkiraan biaya ${rupiah(o.price)}, ditagih sesuai biaya kurir` : null];
  return [o.name, ...notes].filter(Boolean).join('\n');
}
