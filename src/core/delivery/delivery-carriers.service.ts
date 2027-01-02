import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { lockNames, sameName } from '../../common/unique-name';
import { assertActorCompanyAccess } from '../../common/company-scope';
import { courierProvider } from './couriers/courier-registry';
import {
  isCourierMethod,
  SHIPMENT_STATUS,
  type CourierCollection,
  type ShippingInvoicePolicy,
} from '@nusa-erp/core-manifest';
import type {
  CreateDeliveryCarrierInput,
  DeliveryCarrierDto,
  DeliveryPriceRuleDto,
  DeliveryRuleOperator,
  DeliveryRuleVariable,
  DeliveryType,
  UpdateDeliveryCarrierInput,
} from '@nusa-erp/core-manifest';

export interface DeliveryActor {
  tenantId: string;
  companyId: string;
  userId?: string;
  isSystemAdmin?: boolean;
}

const CLOSED_SHIPMENTS = Object.keys(SHIPMENT_STATUS).filter((s) => s !== 'BOOKING' && !SHIPMENT_STATUS[s]!.open);

const CARRIER_INCLUDE = {
  company: { select: { name: true } },
  product: { select: { id: true, name: true, internalReference: true } },
  priceRules: { orderBy: [{ sequence: 'asc' as const }, { id: 'asc' as const }] },
  mustHaveTags: { include: { tag: { select: { id: true, name: true, color: true } } } },
  excludedTags: { include: { tag: { select: { id: true, name: true, color: true } } } },
};

function sanitizeTags(values?: string[] | null): string[] {
  if (!values) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const clean = raw.trim();
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
  }
  return out;
}

function uniqueIds(values?: string[] | null): string[] {
  if (!values) return [];
  return Array.from(new Set(values.filter(Boolean)));
}

/**
 * Shipping & Delivery Carriers (`delivery.carrier` in Odoo `delivery`): shared independently across Sales and Inventory.
 */
@Injectable()
export class DeliveryCarriersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private mapRule(r: any): DeliveryPriceRuleDto {
    return {
      id: r.id,
      carrierId: r.carrierId,
      sequence: r.sequence,
      variable: r.variable as DeliveryRuleVariable,
      operator: r.operator as DeliveryRuleOperator,
      maxValue: r.maxValue.toString(),
      listBasePrice: r.listBasePrice.toString(),
      listPrice: r.listPrice.toString(),
      variableFactor: r.variableFactor as DeliveryRuleVariable,
    };
  }

  private toDto(c: any): DeliveryCarrierDto {
    const mustTags = (c.mustHaveTags ?? []).map((link: any) => link.tag).filter(Boolean);
    const exclTags = (c.excludedTags ?? []).map((link: any) => link.tag).filter(Boolean);

    return {
      id: c.id,
      companyId: c.companyId ?? null,
      companyName: c.company?.name ?? null,
      name: c.name,
      sequence: c.sequence,
      isActive: c.isActive,
      deliveryType: c.deliveryType as DeliveryType,
      allowCashOnDelivery: Boolean(c.allowCashOnDelivery),
      productId: c.productId,
      productName: c.product?.name ?? null,
      productSku: c.product?.internalReference ?? null,
      fixedPrice: c.fixedPrice.toString(),
      margin: c.margin.toString(),
      fixedMargin: c.fixedMargin.toString(),
      freeOver: Boolean(c.freeOver),
      amount: c.amount.toString(),
      trackingUrl: c.trackingUrl ?? null,
      countryCodes: c.countryCodes ?? [],
      stateCodes: c.stateCodes ?? [],
      zipPrefixes: c.zipPrefixes ?? [],
      mustHaveTagIds: mustTags.map((t: any) => t.id),
      excludedTagIds: exclTags.map((t: any) => t.id),
      mustHaveTags: mustTags,
      excludedTags: exclTags,
      maxWeight: c.maxWeight !== null && c.maxWeight !== undefined ? c.maxWeight.toString() : null,
      maxVolume: c.maxVolume !== null && c.maxVolume !== undefined ? c.maxVolume.toString() : null,
      carrierDescription: c.carrierDescription ?? null,
      hasApiKey: Boolean(c.apiKey),
      isTestKey: Boolean(c.apiKey) && isCourierMethod(c.deliveryType) && courierProvider(c.deliveryType).isTestKey(c.apiKey),
      courierCodes: c.courierCodes,
      collectionMethod: c.collectionMethod as CourierCollection,
      insurancePercent: c.insurancePercent,
      bookOnValidate: c.bookOnValidate,
      invoicePolicy: c.invoicePolicy as ShippingInvoicePolicy,
      webhookPath: isCourierMethod(c.deliveryType) && c.webhookToken ? `/shipping-updates/${c.webhookToken}` : null,
      priceRules: c.priceRules ? c.priceRules.map((r: any) => this.mapRule(r)) : undefined,
      priceRulesCount: c._count?.priceRules ?? c.priceRules?.length ?? 0,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    };
  }

  private assertCompanyOwned(tx: Prisma.TransactionClient, actor: DeliveryActor, companyId?: string | null) {
    return assertActorCompanyAccess(tx, actor, companyId, { allowNull: true, resourceLabel: 'delivery methods' });
  }

  private assertValidTrackingUrl(url?: string | null) {
    if (!url) return;
    const clean = url.trim();
    if (!clean) return;
    if (!/^https?:\/\/\S+$/i.test(clean)) {
      throw new BadRequestException('Tracking URL must start with http:// or https://');
    }
  }

  /** Undefined: the saved key stays. A key the provider does not know is refused; a provider that does not answer stops nobody from saving. */
  private async keyOf(deliveryType: string, apiKey: string | undefined): Promise<string | null | undefined> {
    const key = apiKey?.trim();
    if (key === undefined) return undefined;
    if (!key) return null;
    if (isCourierMethod(deliveryType)) {
      await courierProvider(deliveryType).checkKey(key).catch((err) => {
        if (err instanceof BadRequestException) throw err;
      });
    }
    return key;
  }

  private async keyChanged(actor: DeliveryActor, carrier: { id: string; name: string }): Promise<void> {
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'delivery-method.account-changed', entity: 'DeliveryCarrier', entityId: carrier.id, payload: { name: carrier.name } });
  }

  private async assertProductOwned(
    tx: Prisma.TransactionClient,
    actor: DeliveryActor,
    productId: string,
    targetCompanyId: string | null,
  ) {
    const product = await tx.product.findFirst({
      where: {
        id: productId,
        tenantId: actor.tenantId,
        companyId: targetCompanyId ?? actor.companyId,
        isActive: true,
      },
      select: { id: true },
    });
    if (!product) {
      throw new BadRequestException('Selected delivery product is invalid or inactive');
    }
  }

  private async assertTagsOwned(tx: Prisma.TransactionClient, tenantId: string, tagIds: string[]) {
    if (!tagIds.length) return;
    const found = await tx.productTag.findMany({
      where: { id: { in: tagIds }, tenantId },
      select: { id: true },
    });
    if (found.length !== tagIds.length) {
      throw new BadRequestException('One or more selected product tags do not exist');
    }
  }

  private async assertNameFree(tx: Prisma.TransactionClient, tenantId: string, name: string, exceptId?: string) {
    await lockNames(tx, 'delivery-carrier', tenantId);
    const clash = await tx.deliveryCarrier.findFirst({
      where: {
        tenantId,
        name: sameName(name),
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) {
      throw new ConflictException(`Delivery method "${name}" already exists`);
    }
  }

  async list(actor: DeliveryActor): Promise<DeliveryCarrierDto[]> {
    const rows = await this.prisma.deliveryCarrier.findMany({
      where: {
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
      include: {
        company: { select: { name: true } },
        product: { select: { id: true, name: true, internalReference: true } },
        mustHaveTags: { include: { tag: { select: { id: true, name: true, color: true } } } },
        excludedTags: { include: { tag: { select: { id: true, name: true, color: true } } } },
        _count: { select: { priceRules: true } },
      },
    });
    return rows.map((r) => this.toDto(r));
  }

  async getById(actor: DeliveryActor, id: string): Promise<DeliveryCarrierDto> {
    const carrier = await this.prisma.deliveryCarrier.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      include: CARRIER_INCLUDE,
    });
    if (!carrier) {
      throw new NotFoundException('Delivery method not found');
    }
    return this.toDto(carrier);
  }

  async create(actor: DeliveryActor, dto: CreateDeliveryCarrierInput): Promise<DeliveryCarrierDto> {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Delivery method name is required');
    this.assertValidTrackingUrl(dto.trackingUrl);
    const resolvedCompanyId = dto.companyId === undefined ? actor.companyId : dto.companyId;
    const mustHaveTagIds = uniqueIds(dto.mustHaveTagIds);
    const excludedTagIds = uniqueIds(dto.excludedTagIds);
    const apiKey = await this.keyOf(dto.deliveryType, dto.apiKey);

    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertCompanyOwned(tx, actor, resolvedCompanyId);
      await this.assertNameFree(tx, actor.tenantId, name);
      await this.assertProductOwned(tx, actor, dto.productId, resolvedCompanyId);
      await this.assertTagsOwned(tx, actor.tenantId, [...mustHaveTagIds, ...excludedTagIds]);

      return tx.deliveryCarrier.create({
        data: {
          tenantId: actor.tenantId,
          companyId: resolvedCompanyId,
          name,
          sequence: dto.sequence ?? 10,
          isActive: dto.isActive ?? true,
          deliveryType: dto.deliveryType,
          allowCashOnDelivery: dto.allowCashOnDelivery ?? false,
          productId: dto.productId,
          fixedPrice: dto.fixedPrice ?? 0,
          margin: dto.margin ?? 0,
          fixedMargin: dto.fixedMargin ?? 0,
          freeOver: dto.freeOver ?? false,
          amount: dto.amount ?? 0,
          trackingUrl: dto.trackingUrl?.trim() || null,
          countryCodes: sanitizeTags(dto.countryCodes),
          stateCodes: sanitizeTags(dto.stateCodes),
          zipPrefixes: sanitizeTags(dto.zipPrefixes),
          maxWeight: dto.maxWeight ?? null,
          maxVolume: dto.maxVolume ?? null,
          carrierDescription: dto.carrierDescription?.trim() || null,
          apiKey,
          courierCodes: dto.courierCodes,
          collectionMethod: dto.collectionMethod,
          insurancePercent: dto.insurancePercent,
          bookOnValidate: dto.bookOnValidate,
          invoicePolicy: dto.invoicePolicy,
          mustHaveTags: mustHaveTagIds.length
            ? { create: mustHaveTagIds.map((tagId) => ({ tagId })) }
            : undefined,
          excludedTags: excludedTagIds.length
            ? { create: excludedTagIds.map((tagId) => ({ tagId })) }
            : undefined,
          priceRules: dto.priceRules?.length
            ? {
                create: dto.priceRules.map((rule, idx) => ({
                  tenantId: actor.tenantId,
                  companyId: resolvedCompanyId,
                  sequence: rule.sequence ?? (idx + 1) * 10,
                  variable: rule.variable,
                  operator: rule.operator,
                  maxValue: rule.maxValue,
                  listBasePrice: rule.listBasePrice,
                  listPrice: rule.listPrice,
                  variableFactor: rule.variableFactor,
                })),
              }
            : undefined,
        },
        include: CARRIER_INCLUDE,
      });
    });

    if (apiKey) await this.keyChanged(actor, created);
    return this.toDto(created);
  }

  async update(actor: DeliveryActor, id: string, dto: UpdateDeliveryCarrierInput): Promise<DeliveryCarrierDto> {
    const existing = await this.prisma.deliveryCarrier.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      select: { id: true, companyId: true, deliveryType: true, webhookToken: true },
    });
    if (!existing) {
      throw new NotFoundException('Delivery method not found');
    }
    if (existing.companyId === null && actor.userId && actor.isSystemAdmin === false) {
      throw new BadRequestException('Only a system administrator can modify a tenant-wide delivery method');
    }
    const apiKey = await this.keyOf(dto.deliveryType ?? existing.deliveryType, dto.apiKey);
    if (dto.trackingUrl !== undefined) {
      this.assertValidTrackingUrl(dto.trackingUrl);
    }

    const nextCompanyId = dto.companyId !== undefined ? dto.companyId : existing.companyId;
    const mustHaveTagIds = dto.mustHaveTagIds !== undefined ? uniqueIds(dto.mustHaveTagIds) : undefined;
    const excludedTagIds = dto.excludedTagIds !== undefined ? uniqueIds(dto.excludedTagIds) : undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.companyId !== undefined) {
        await this.assertCompanyOwned(tx, actor, dto.companyId);
      }
      if (dto.name !== undefined) {
        const cleanName = dto.name.trim();
        if (!cleanName) throw new BadRequestException('Delivery method name is required');
        await this.assertNameFree(tx, actor.tenantId, cleanName, id);
      }
      if (dto.productId !== undefined) {
        await this.assertProductOwned(tx, actor, dto.productId, nextCompanyId);
      }
      await this.assertTagsOwned(tx, actor.tenantId, [
        ...(mustHaveTagIds ?? []),
        ...(excludedTagIds ?? []),
      ]);

      if (dto.priceRules !== undefined) {
        await tx.deliveryPriceRule.deleteMany({ where: { carrierId: id } });
      }
      if (mustHaveTagIds !== undefined) {
        await tx.deliveryCarrierMustHaveTag.deleteMany({ where: { carrierId: id } });
      }
      if (excludedTagIds !== undefined) {
        await tx.deliveryCarrierExcludedTag.deleteMany({ where: { carrierId: id } });
      }

      return tx.deliveryCarrier.update({
        where: { id },
        data: {
          name: dto.name !== undefined ? dto.name.trim() : undefined,
          companyId: dto.companyId,
          sequence: dto.sequence,
          isActive: dto.isActive,
          deliveryType: dto.deliveryType,
          allowCashOnDelivery: dto.allowCashOnDelivery,
          productId: dto.productId,
          fixedPrice: dto.fixedPrice,
          margin: dto.margin,
          fixedMargin: dto.fixedMargin,
          freeOver: dto.freeOver,
          amount: dto.amount,
          trackingUrl: dto.trackingUrl !== undefined ? (dto.trackingUrl?.trim() || null) : undefined,
          countryCodes: dto.countryCodes !== undefined ? sanitizeTags(dto.countryCodes) : undefined,
          stateCodes: dto.stateCodes !== undefined ? sanitizeTags(dto.stateCodes) : undefined,
          zipPrefixes: dto.zipPrefixes !== undefined ? sanitizeTags(dto.zipPrefixes) : undefined,
          maxWeight: dto.maxWeight,
          maxVolume: dto.maxVolume,
          carrierDescription:
            dto.carrierDescription !== undefined ? (dto.carrierDescription?.trim() || null) : undefined,
          apiKey,
          courierCodes: dto.courierCodes,
          collectionMethod: dto.collectionMethod,
          insurancePercent: dto.insurancePercent,
          bookOnValidate: dto.bookOnValidate,
          invoicePolicy: dto.invoicePolicy,
          // Methods from before there were couriers have none
          webhookToken: existing.webhookToken ?? randomUUID(),
          mustHaveTags: mustHaveTagIds?.length
            ? { create: mustHaveTagIds.map((tagId) => ({ tagId })) }
            : undefined,
          excludedTags: excludedTagIds?.length
            ? { create: excludedTagIds.map((tagId) => ({ tagId })) }
            : undefined,
          priceRules:
            dto.priceRules !== undefined && dto.priceRules.length > 0
              ? {
                  create: dto.priceRules.map((rule, idx) => ({
                    tenantId: actor.tenantId,
                    companyId: nextCompanyId,
                    sequence: rule.sequence ?? (idx + 1) * 10,
                    variable: rule.variable,
                    operator: rule.operator,
                    maxValue: rule.maxValue,
                    listBasePrice: rule.listBasePrice,
                    listPrice: rule.listPrice,
                    variableFactor: rule.variableFactor,
                  })),
                }
              : undefined,
        },
        include: CARRIER_INCLUDE,
      });
    });

    if (apiKey !== undefined) await this.keyChanged(actor, updated);
    return this.toDto(updated);
  }

  async delete(actor: DeliveryActor, id: string): Promise<{ success: boolean; id: string }> {
    const existing = await this.prisma.deliveryCarrier.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      select: { id: true, companyId: true, _count: { select: { shipments: { where: { status: { notIn: CLOSED_SHIPMENTS } } } } } },
    });
    if (!existing) {
      throw new NotFoundException('Delivery method not found');
    }
    // Its key is what the parcels are followed and cancelled with
    if (existing._count.shipments > 0) throw new BadRequestException(`${existing._count.shipments} parcel(s) of this delivery method are still on their way. Archive it instead`);
    if (existing.companyId === null && actor.userId && actor.isSystemAdmin === false) {
      throw new BadRequestException('Only a system administrator can delete a tenant-wide delivery method');
    }
    await this.prisma.deliveryCarrier.delete({ where: { id } });
    return { success: true, id };
  }
}
