import { BadRequestException, HttpException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { COUNTRY_STATES, isCourierMethod, type DeliveryRuleOperator, type DeliveryRuleVariable, type ShippingOptionDto, type ShippingOptionsDto } from '@nusa-erp/core-manifest';
import { addressLine, pickAddress } from '../../common/contact-address';
import { companyAddress } from '../companies/company-profile.service';
import { PrismaService } from '../prisma/prisma.service';
import type { CourierParcel, CourierPlace, CourierRate, CourierRequest } from './couriers/courier-provider';
import { courierProvider } from './couriers/courier-registry';
import type { DeliveryActor } from './delivery-carriers.service';

const ZERO = new Prisma.Decimal(0);

const carrierInclude = {
  priceRules: { orderBy: [{ sequence: 'asc' }, { id: 'asc' }] },
  mustHaveTags: { select: { tagId: true } },
  excludedTags: { select: { tagId: true } },
} satisfies Prisma.DeliveryCarrierInclude;
export type RatedCarrier = Prisma.DeliveryCarrierGetPayload<{ include: typeof carrierInclude }>;

/** What is sent, in the measures a price can depend on */
export interface ShippingLoad {
  /** Kg */
  weight: Prisma.Decimal;
  /** m³ */
  volume: Prisma.Decimal;
  weightVolume: Prisma.Decimal;
  quantity: Prisma.Decimal;
  tagIds: Set<string>;
  names: string[];
}

export interface ShippingRequest {
  load: ShippingLoad;
  /** What the customer pays for the goods, tax included and shipping not */
  orderTotal: Prisma.Decimal;
  /** What the goods are worth, for the insurance */
  goodsValue: Prisma.Decimal;
  destination: ShippingDestination;
  /** The goods come back from there */
  comesBack?: boolean;
  /** How the goods are packed; one parcel when it is not known yet */
  parcels?: CourierParcel[];
  warehouseId: string | null;
  preferredCarrierId?: string | null;
}

export interface ShippingDestination extends CourierPlace {
  countryCode: string;
  province: string;
}

const TEST: Record<DeliveryRuleOperator, (a: Prisma.Decimal, b: Prisma.Decimal) => boolean> = {
  EQ: (a, b) => a.equals(b),
  LT: (a, b) => a.lt(b),
  LTE: (a, b) => a.lte(b),
  GT: (a, b) => a.gt(b),
  GTE: (a, b) => a.gte(b),
};

/** What a delivery costs the customer (Odoo delivery.carrier rate_shipment) */
@Injectable()
export class DeliveryRatesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Weight, volume and tags of the goods among these lines; a service weighs nothing */
  async loadOf(actor: DeliveryActor, lines: Array<{ productId: string; baseQuantity: Prisma.Decimal }>): Promise<ShippingLoad> {
    const products = await this.prisma.product.findMany({
      where: { id: { in: lines.map((l) => l.productId) }, tenantId: actor.tenantId, companyId: actor.companyId, productType: 'GOODS' },
      select: { id: true, name: true, weight: true, volume: true, productTagLinks: { select: { tagId: true } }, template: { select: { productTagLinks: { select: { tagId: true } } } } },
    });
    const load: ShippingLoad = { weight: ZERO, volume: ZERO, weightVolume: ZERO, quantity: ZERO, tagIds: new Set(), names: [] };
    for (const l of lines) {
      const p = products.find((x) => x.id === l.productId);
      if (!p || l.baseQuantity.lte(0)) continue;
      load.weight = load.weight.add(p.weight.mul(l.baseQuantity));
      load.volume = load.volume.add(p.volume.mul(l.baseQuantity));
      load.weightVolume = load.weightVolume.add(p.weight.mul(p.volume).mul(l.baseQuantity));
      load.quantity = load.quantity.add(l.baseQuantity);
      load.names.push(`${p.name} x${l.baseQuantity.toString()}`);
      for (const t of [...p.productTagLinks, ...(p.template?.productTagLinks ?? [])]) load.tagIds.add(t.tagId);
    }
    return load;
  }

  /**
   * Where the goods of a contact go; one without an address of its own gets them at its company. The address on an order can be typed
   * over: its own postcode counts then, not the one of the contact.
   */
  async destinationOf(actor: DeliveryActor, contactId: string, onOrder?: string | null): Promise<ShippingDestination> {
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, tenantId: actor.tenantId, companyId: actor.companyId },
      select: { name: true, phone: true, mobile: true, email: true, addresses: true, parentContact: { select: { phone: true, mobile: true, email: true, addresses: true } } },
    });
    if (!contact) throw new BadRequestException('The customer was not found');
    const address = pickAddress(contact.addresses, 'DELIVERY') ?? pickAddress(contact.parentContact?.addresses ?? [], 'DELIVERY');
    const typed = onOrder?.trim();
    const isOther = Boolean(typed) && typed !== addressLine(address);
    return {
      name: contact.name,
      phone: contact.phone || contact.mobile || contact.parentContact?.phone || contact.parentContact?.mobile || '',
      email: contact.email || contact.parentContact?.email || null,
      address: isOther ? typed! : (addressLine(address) ?? ''),
      postalCode: (isOther ? typed!.match(/\b\d{5}\b/g)?.at(-1) : address?.postalCode?.trim()) ?? '',
      countryCode: address?.countryCode ?? 'ID',
      province: address?.province ?? '',
    };
  }

  async carrier(actor: DeliveryActor, id: string): Promise<RatedCarrier> {
    const carrier = await this.prisma.deliveryCarrier.findFirst({ where: { id, ...this.ownedBy(actor) }, include: carrierInclude });
    if (!carrier) throw new BadRequestException('Delivery method not found in this company');
    return carrier;
  }

  /** What every method that can deliver this asks for it. `only` narrows it to one method, or to those that book a courier. */
  async options(actor: DeliveryActor, request: ShippingRequest, only: { carrierId?: string | null; couriers?: boolean } = {}): Promise<ShippingOptionsDto> {
    const carriers = (await this.prisma.deliveryCarrier.findMany({ where: { ...this.ownedBy(actor), ...(only.carrierId ? { id: only.carrierId } : {}), isActive: true }, include: carrierInclude, orderBy: [{ sequence: 'asc' }, { name: 'asc' }] })).filter(
      (c) => (!only.couriers || isCourierMethod(c.deliveryType)) && this.delivers(c, request),
    );
    const rated = await Promise.all(
      carriers.map(async (c): Promise<Pick<ShippingOptionsDto, 'options' | 'problems'>> => {
        try {
          return { options: await this.optionsOf(actor, c, request), problems: [] };
        } catch (err) {
          if (!(err instanceof HttpException)) throw err;
          return { options: [], problems: [{ carrierId: c.id, carrierName: c.name, message: err.message }] };
        }
      }),
    );
    const options = rated.flatMap((r) => r.options).sort((a, b) => Number(b.isPreferred) - Number(a.isPreferred));
    return { weight: request.load.weight.toDecimalPlaces(3).toString(), options, problems: rated.flatMap((r) => r.problems) };
  }

  async optionsOf(actor: DeliveryActor, c: RatedCarrier, request: ShippingRequest): Promise<ShippingOptionDto[]> {
    const rates: Array<Omit<CourierRate, 'service'> & { service: string | null }> = isCourierMethod(c.deliveryType)
      ? await this.courierRates(c, await this.courierRequest(actor, c, request))
      : [{ service: null, name: c.name, duration: null, price: this.ownPrice(c, request).toNumber() }];
    return rates.map((r) => {
      const price = this.charged(c, [r.price], request.orderTotal);
      return {
        carrierId: c.id,
        carrierName: c.name,
        deliveryType: c.deliveryType as ShippingOptionDto['deliveryType'],
        service: r.service,
        name: r.name,
        duration: r.duration,
        price: price.toString(),
        cost: String(r.price),
        isFree: price.isZero(),
        isPreferred: c.id === request.preferredCarrierId,
        isEstimate: isCourierMethod(c.deliveryType) && c.invoicePolicy === 'REAL',
        isTest: isCourierMethod(c.deliveryType) && courierProvider(c.deliveryType).isTestKey(c.apiKey ?? ''),
      };
    });
  }

  /** What the customer pays for these shipments: margins on each, and nothing at all once the order is large enough. Whole rupiah. */
  charged(c: Pick<RatedCarrier, 'deliveryType' | 'margin' | 'fixedMargin' | 'freeOver' | 'amount'>, costs: number[], orderTotal: Prisma.Decimal): Prisma.Decimal {
    if (c.freeOver && c.deliveryType !== 'BASE_ON_RULE' && orderTotal.gte(c.amount)) return ZERO;
    const total = costs.reduce((sum, cost) => sum.add(c.deliveryType === 'FIXED' ? cost : c.margin.div(100).add(1).mul(cost).add(c.fixedMargin)), ZERO);
    return Prisma.Decimal.max(ZERO, total.toDecimalPlaces(0));
  }

  async courierRates(c: RatedCarrier, request: CourierRequest): Promise<CourierRate[]> {
    if (c.courierCodes.length === 0) throw new BadRequestException(`Choose the couriers of ${c.name} on the delivery method`);
    const rates = await courierProvider(c.deliveryType).rates(this.keyOf(c), request, c.courierCodes);
    if (rates.length === 0) throw new BadRequestException('None of the couriers delivers this parcel to that address');
    return rates.sort((a, b) => a.price - b.price);
  }

  keyOf(c: Pick<RatedCarrier, 'apiKey' | 'name'>): string {
    if (!c.apiKey) throw new BadRequestException(`Enter the API key of ${c.name} on the delivery method`);
    return c.apiKey;
  }

  /** From the warehouse to that address, or the other way for goods that come back */
  async courierRequest(actor: DeliveryActor, c: RatedCarrier, request: ShippingRequest): Promise<CourierRequest> {
    const { comesBack, parcels = [this.looseParcel(request.load, request.goodsValue)] } = request;
    const origin = await this.originOf(actor, request.warehouseId);
    const { countryCode, province: _province, ...destination } = request.destination;
    if (countryCode !== 'ID') throw new BadRequestException('These couriers deliver within Indonesia only');
    this.assertReachable(destination, `The delivery address of ${destination.name}`, `${destination.name} has no phone number: the courier calls it`);
    if (parcels.some((p) => p.grams <= 0)) throw new BadRequestException('The weight is 0. Enter the shipping weight, or the weight of the products');
    const insured = c.insurancePercent > 0 ? request.goodsValue.mul(c.insurancePercent).div(100).toDecimalPlaces(0).toNumber() : 0;
    return { from: comesBack ? destination : origin, to: comesBack ? origin : destination, parcels, insured, collection: c.collectionMethod as CourierRequest['collection'] };
  }

  /** Goods that are not in packages travel as one parcel */
  looseParcel(load: Pick<ShippingLoad, 'weight' | 'names'>, value: Prisma.Decimal): CourierParcel {
    return { name: load.names.join(', ').slice(0, 200) || 'Barang', value: value.toDecimalPlaces(0).toNumber(), grams: load.weight.mul(1000).ceil().toNumber() };
  }

  async originOf(actor: DeliveryActor, warehouseId: string | null): Promise<CourierPlace> {
    const [company, warehouse] = await Promise.all([
      this.prisma.company.findUniqueOrThrow({ where: { id: actor.companyId } }),
      this.prisma.warehouse.findFirst({ where: { companyId: actor.companyId, ...(warehouseId ? { id: warehouseId } : { isActive: true }) }, orderBy: { createdAt: 'asc' } }),
    ]);
    const name = company.legalName || company.name;
    // A postcode of the company does not belong to a warehouse with an address of its own
    const own = warehouse?.address ? { address: warehouse.address, postalCode: warehouse.postalCode ?? '' } : { address: companyAddress(company) ?? '', postalCode: warehouse?.postalCode ?? company.postalCode ?? '' };
    const place = { name, phone: warehouse?.phone || company.phone || '', email: company.email, ...own };
    this.assertReachable(place, warehouse?.address ? `Warehouse ${warehouse.name}` : 'The address of your company', `Warehouse ${warehouse?.name ?? ''} and your company have no phone number: the courier calls it for the pickup`);
    return place;
  }

  private assertReachable(p: CourierPlace, label: string, noPhone: string): void {
    if (!p.address) throw new BadRequestException(`${label} is empty: the courier needs it`);
    if (!/^\d{5}$/.test(p.postalCode)) throw new BadRequestException(`${label} has no postcode of 5 digits: couriers price by postcode`);
    if (!p.phone) throw new BadRequestException(noPhone);
  }

  private ownedBy(actor: DeliveryActor) {
    return { tenantId: actor.tenantId, OR: [{ companyId: actor.companyId }, { companyId: null }] };
  }

  /** Odoo _match: the country, province and postcode of the address, and the weight, volume and tags of the goods */
  private delivers(c: RatedCarrier, { destination: d, load }: ShippingRequest): boolean {
    const province = d.province.trim().toLowerCase();
    return (
      (c.countryCodes.length === 0 || c.countryCodes.includes(d.countryCode)) &&
      (c.stateCodes.length === 0 || COUNTRY_STATES.some((s) => c.stateCodes.includes(s.code) && (s.name.toLowerCase() === province || s.code.toLowerCase() === province))) &&
      (c.zipPrefixes.length === 0 || c.zipPrefixes.some((z) => d.postalCode.toUpperCase().startsWith(z.toUpperCase()))) &&
      (!c.maxWeight?.gt(0) || load.weight.lte(c.maxWeight)) &&
      (!c.maxVolume?.gt(0) || load.volume.lte(c.maxVolume)) &&
      (c.mustHaveTags.length === 0 || c.mustHaveTags.some((t) => load.tagIds.has(t.tagId))) &&
      !c.excludedTags.some((t) => load.tagIds.has(t.tagId))
    );
  }

  private ownPrice(c: RatedCarrier, { load, orderTotal }: ShippingRequest): Prisma.Decimal {
    if (c.deliveryType === 'FIXED') return c.fixedPrice;
    const measure: Record<DeliveryRuleVariable, Prisma.Decimal> = { WEIGHT: load.weight, VOLUME: load.volume, WV: load.weightVolume, PRICE: orderTotal, QUANTITY: load.quantity };
    const rule = c.priceRules.find((r) => TEST[r.operator as DeliveryRuleOperator](measure[r.variable as DeliveryRuleVariable], r.maxValue));
    if (!rule) throw new BadRequestException('No price rule fits this order');
    return rule.listBasePrice.add(rule.listPrice.mul(measure[rule.variableFactor as DeliveryRuleVariable]));
  }
}
