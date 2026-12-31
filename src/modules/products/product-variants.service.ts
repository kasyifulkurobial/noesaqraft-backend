import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  GenerateVariantsResult,
  ProductAttributeDto,
  ProductTemplateDetailDto,
  ProductTemplateListItemDto,
  ProductVariantInfoDto,
  VariantDto,
} from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import type { ModuleActor } from '../../core/modules/module-active.guard';
import { MONEY_MAX, PRODUCT_NAME_MAX } from './product-limits';
import { lockStockOfProducts } from '../../common/sql/stock-lock';
import { ProductsService } from './products.service';
import {
  AttributeDto,
  AttributeValueDto,
  CreateTemplateDto,
  GenerateVariantsDto,
  UpdateAttributeDto,
  UpdateAttributeValueDto,
  UpdateTemplateDto,
} from './dto/product-variants.dto';

/** Variants created per request and per template: combinations are never generated without a bound. */
export const MAX_VARIANTS_PER_REQUEST = 100;
export const MAX_VARIANTS_PER_TEMPLATE = 500;

const attributeInclude = { values: { orderBy: [{ sequence: 'asc' }, { name: 'asc' }] } } satisfies Prisma.ProductAttributeInclude;

const variantInclude = {
  image: { select: { updatedAt: true } },
  variantValues: { include: { attributeValue: { include: { attribute: { select: { id: true, name: true, sequence: true } } } } } },
} satisfies Prisma.ProductInclude;

type VariantRow = Prisma.ProductGetPayload<{ include: typeof variantInclude }>;

export function variantValues(p: Pick<VariantRow, 'variantValues'>) {
  return p.variantValues
    .map((v) => ({
      attributeId: v.attributeValue.attribute.id,
      attributeName: v.attributeValue.attribute.name,
      valueId: v.attributeValue.id,
      valueName: v.attributeValue.name,
      htmlColor: v.attributeValue.htmlColor ?? null,
      seq: v.attributeValue.attribute.sequence,
    }))
    .sort((a, b) => a.seq - b.seq || a.attributeName.localeCompare(b.attributeName))
    .map(({ seq: _seq, ...v }) => v);
}

export function toVariantDto(p: VariantRow, onHand: string | null = null): VariantDto {
  return {
    productId: p.id,
    name: p.name,
    sku: p.internalReference,
    barcode: p.barcode,
    isActive: p.isActive,
    salePrice: p.salePrice.toFixed(2),
    imageUpdatedAt: p.image?.updatedAt ? p.image.updatedAt.toISOString() : null,
    values: variantValues(p),
    onHand,
  };
}

/**
 * Product templates and their variants. A variant is a regular Product (same id space as simple products),
 * so stock, sales, purchases, POS and invoices need no change. Simple products are untouched (templateId null).
 */
@Injectable()
export class ProductVariantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly products: ProductsService,
    private readonly hooks: PostingHooksService,
  ) { }

  async attributes(actor: ModuleActor): Promise<ProductAttributeDto[]> {
    await this.products.assertModuleActive(actor.tenantId);
    const rows = await this.prisma.productAttribute.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId }, include: attributeInclude, orderBy: [{ sequence: 'asc' }, { name: 'asc' }] });
    return rows.map((a) => ({
      id: a.id,
      name: a.name,
      displayType: (a.displayType as any) ?? 'RADIO',
      createVariant: (a.createVariant as any) ?? 'ALWAYS',
      sequence: a.sequence,
      isActive: Boolean(a.isActive),
      values: a.values.map((v) => ({
        id: v.id,
        name: v.name,
        code: v.code,
        isCustom: Boolean(v.isCustom),
        htmlColor: v.htmlColor ?? null,
        sequence: v.sequence,
        priceExtra: v.priceExtra.toFixed(2),
      })),
    }));
  }

  async getAttribute(actor: ModuleActor, attributeId: string): Promise<ProductAttributeDto> {
    await this.products.assertModuleActive(actor.tenantId);
    const a = await this.prisma.productAttribute.findFirst({
      where: { id: attributeId, tenantId: actor.tenantId, companyId: actor.companyId },
      include: attributeInclude,
    });
    if (!a) throw new NotFoundException('Attribute not found');
    return {
      id: a.id,
      name: a.name,
      displayType: (a.displayType as any) ?? 'RADIO',
      createVariant: (a.createVariant as any) ?? 'ALWAYS',
      sequence: a.sequence,
      isActive: Boolean(a.isActive),
      values: a.values.map((v) => ({
        id: v.id,
        name: v.name,
        code: v.code,
        isCustom: Boolean(v.isCustom),
        htmlColor: v.htmlColor ?? null,
        sequence: v.sequence,
        priceExtra: v.priceExtra.toFixed(2),
      })),
    };
  }

  async createAttribute(actor: ModuleActor, dto: AttributeDto): Promise<ProductAttributeDto[]> {
    await this.products.assertModuleActive(actor.tenantId);
    this.assertUniqueValues(dto.values);
    const displayType = dto.displayType ?? 'RADIO';
    const createVariant = displayType === 'MULTI' ? 'NO_VARIANT' : (dto.createVariant ?? 'ALWAYS');
    try {
      const row = await this.prisma.productAttribute.create({
        data: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          name: dto.name.trim(),
          displayType,
          createVariant,
          sequence: dto.sequence ?? 0,
          isActive: dto.isActive ?? true,
          values: {
            create: dto.values.map((v, i) => ({
              name: v.name.trim(),
              code: v.code.toUpperCase(),
              isCustom: Boolean(v.isCustom),
              htmlColor: v.htmlColor?.trim() || null,
              sequence: v.sequence ?? i,
              priceExtra: new Prisma.Decimal(v.priceExtra ?? 0),
            })),
          },
        },
      });
      await this.log(actor, 'product.attribute.created', row.id, { name: row.name, values: dto.values.length });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(`Attribute "${dto.name.trim()}" already exists`);
      throw err;
    }
    return this.attributes(actor);
  }

  async updateAttribute(actor: ModuleActor, attributeId: string, dto: UpdateAttributeDto): Promise<ProductAttributeDto[]> {
    await this.products.assertModuleActive(actor.tenantId);
    const existing = await this.prisma.productAttribute.findFirst({
      where: { id: attributeId, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { values: true },
    });
    if (!existing) throw new NotFoundException('Attribute not found');
    const data: Prisma.ProductAttributeUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.displayType !== undefined) data.displayType = dto.displayType;
    if (dto.createVariant !== undefined) data.createVariant = dto.createVariant;
    if (dto.displayType === 'MULTI') data.createVariant = 'NO_VARIANT';
    if (dto.sequence !== undefined) data.sequence = dto.sequence;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.values !== undefined) this.assertUniqueValues(dto.values);

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.productAttribute.update({ where: { id: attributeId }, data });
        if (dto.values !== undefined) {
          const existingById = new Map(existing.values.map((v) => [v.id, v]));
          const keepIds = new Set(dto.values.map((v) => v.id).filter((x): x is string => Boolean(x)));
          const toDelete = existing.values.filter((v) => !keepIds.has(v.id));
          if (toDelete.length) {
            const usedCount = await tx.productVariantValue.count({
              where: { attributeValueId: { in: toDelete.map((d) => d.id) } },
            });
            if (usedCount > 0) {
              throw new BadRequestException('Cannot remove an attribute value that is currently used by existing product variants');
            }
            await tx.productAttributeValue.deleteMany({ where: { id: { in: toDelete.map((d) => d.id) } } });
          }

          let anyPriceChanged = false;
          for (let i = 0; i < dto.values.length; i++) {
            const v = dto.values[i]!;
            const nextPrice = new Prisma.Decimal(v.priceExtra ?? 0);
            if (v.id && existingById.has(v.id)) {
              const prev = existingById.get(v.id)!;
              if (!prev.priceExtra.equals(nextPrice)) anyPriceChanged = true;
              await tx.productAttributeValue.update({
                where: { id: v.id },
                data: {
                  name: v.name.trim(),
                  code: v.code.toUpperCase(),
                  isCustom: Boolean(v.isCustom),
                  htmlColor: v.htmlColor?.trim() || null,
                  sequence: v.sequence ?? i,
                  priceExtra: nextPrice,
                },
              });
            } else {
              await tx.productAttributeValue.create({
                data: {
                  attributeId,
                  name: v.name.trim(),
                  code: v.code.toUpperCase(),
                  isCustom: Boolean(v.isCustom),
                  htmlColor: v.htmlColor?.trim() || null,
                  sequence: v.sequence ?? i,
                  priceExtra: nextPrice,
                },
              });
            }
          }
          if (anyPriceChanged) {
            await this.repriceVariants(tx, actor, { variantValues: { some: { attributeValue: { attributeId } } } });
          }
        }
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(`Attribute "${dto.name?.trim() || ''}" or its value already exists`);
      throw err;
    }
    await this.log(actor, 'product.attribute.updated', attributeId, { name: dto.name ?? existing.name });
    return this.attributes(actor);
  }

  async deleteAttribute(actor: ModuleActor, attributeId: string): Promise<ProductAttributeDto[]> {
    await this.products.assertModuleActive(actor.tenantId);
    const existing = await this.prisma.productAttribute.findFirst({
      where: { id: attributeId, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { _count: { select: { templates: true } } },
    });
    if (!existing) throw new NotFoundException('Attribute not found');
    if (existing._count.templates > 0) {
      throw new BadRequestException(`Attribute "${existing.name}" is used on ${existing._count.templates} template(s) and cannot be deleted.`);
    }
    try {
      await this.prisma.productAttribute.delete({ where: { id: attributeId } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
        throw new BadRequestException(`Attribute "${existing.name}" is referenced by other records and cannot be deleted.`);
      }
      throw err;
    }
    await this.log(actor, 'product.attribute.deleted', attributeId, { name: existing.name });
    return this.attributes(actor);
  }

  async addValue(actor: ModuleActor, attributeId: string, dto: AttributeValueDto): Promise<ProductAttributeDto[]> {
    await this.products.assertModuleActive(actor.tenantId);
    const attribute = await this.prisma.productAttribute.findFirst({ where: { id: attributeId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
    if (!attribute) throw new NotFoundException('Attribute not found');
    try {
      await this.prisma.productAttributeValue.create({
        data: {
          attributeId,
          name: dto.name.trim(),
          code: dto.code.toUpperCase(),
          isCustom: Boolean(dto.isCustom),
          htmlColor: dto.htmlColor?.trim() || null,
          sequence: dto.sequence ?? 0,
          priceExtra: new Prisma.Decimal(dto.priceExtra ?? 0),
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('This attribute already has a value with that name or code');
      throw err;
    }
    await this.log(actor, 'product.attribute.value_added', attributeId, { name: dto.name.trim(), code: dto.code.toUpperCase(), priceExtra: dto.priceExtra ?? 0 });
    return this.attributes(actor);
  }

  async updateValue(actor: ModuleActor, attributeId: string, valueId: string, dto: UpdateAttributeValueDto): Promise<ProductAttributeDto[]> {
    await this.products.assertModuleActive(actor.tenantId);
    const val = await this.prisma.productAttributeValue.findFirst({
      where: { id: valueId, attributeId, attribute: { tenantId: actor.tenantId, companyId: actor.companyId } },
    });
    if (!val) throw new NotFoundException('Attribute value not found');
    const data: Prisma.ProductAttributeValueUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.code !== undefined) data.code = dto.code.toUpperCase();
    if (dto.isCustom !== undefined) data.isCustom = dto.isCustom;
    if (dto.htmlColor !== undefined) data.htmlColor = dto.htmlColor?.trim() || null;
    if (dto.sequence !== undefined) data.sequence = dto.sequence;
    if (dto.priceExtra !== undefined) data.priceExtra = new Prisma.Decimal(dto.priceExtra);
    const extraChanged = dto.priceExtra !== undefined && !val.priceExtra.equals(new Prisma.Decimal(dto.priceExtra));
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.productAttributeValue.update({ where: { id: valueId }, data });
        // The variants carrying this value are repriced (Odoo 19: variant price = template price + price_extra of its values)
        if (extraChanged) await this.repriceVariants(tx, actor, { variantValues: { some: { attributeValueId: valueId } } });
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('This attribute already has a value with that name or code');
      throw err;
    }
    await this.log(actor, 'product.attribute.value_updated', attributeId, { valueId, ...dto });
    return this.attributes(actor);
  }

  async deleteValue(actor: ModuleActor, attributeId: string, valueId: string): Promise<ProductAttributeDto[]> {
    await this.products.assertModuleActive(actor.tenantId);
    const val = await this.prisma.productAttributeValue.findFirst({
      where: { id: valueId, attributeId, attribute: { tenantId: actor.tenantId, companyId: actor.companyId } },
      include: { _count: { select: { variants: true } } },
    });
    if (!val) throw new NotFoundException('Attribute value not found');
    if (val._count.variants > 0) {
      throw new BadRequestException(`Value "${val.name}" is used by ${val._count.variants} product variant(s) and cannot be deleted.`);
    }
    await this.prisma.productAttributeValue.delete({ where: { id: valueId } });
    await this.log(actor, 'product.attribute.value_deleted', attributeId, { valueId, name: val.name });
    return this.attributes(actor);
  }

  private assertUniqueValues(values: AttributeValueDto[]): void {
    const names = new Set(values.map((v) => v.name.trim().toLowerCase()));
    const codes = new Set(values.map((v) => v.code.toUpperCase()));
    if (names.size !== values.length || codes.size !== values.length) throw new BadRequestException('Attribute value names and codes must be unique');
  }

  async templates(actor: ModuleActor, search?: string): Promise<ProductTemplateListItemDto[]> {
    await this.products.assertModuleActive(actor.tenantId);
    const term = search?.trim();
    const candidates = await this.prisma.productTemplate.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        attributes: { some: { valueIds: { isEmpty: false } } },
        variants: { some: { variantKey: null } },
      },
      select: { id: true },
    });
    for (const c of candidates) {
      await this.syncTemplateVariants(actor, c.id).catch(() => { });
    }
    const rows = await this.prisma.productTemplate.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, ...(term ? { OR: [{ name: { contains: term, mode: 'insensitive' } }, { skuPrefix: { contains: term, mode: 'insensitive' } }] } : {}) },
      include: { category: { select: { name: true } }, attributes: { include: { attribute: { select: { name: true } } }, orderBy: { sequence: 'asc' } }, _count: { select: { variants: true } } },
      orderBy: { name: 'asc' },
      take: 200,
    });
    return rows.map((t) => ({
      id: t.id,
      name: t.name,
      skuPrefix: t.skuPrefix,
      productType: t.productType,
      categoryName: t.category?.name ?? null,
      salePrice: t.salePrice.toFixed(2),
      isActive: t.isActive,
      attributeNames: t.attributes.map((a) => a.attribute.name),
      variantCount: t._count.variants,
    }));
  }

  async template(actor: ModuleActor, id: string): Promise<ProductTemplateDetailDto> {
    await this.products.assertModuleActive(actor.tenantId);
    await this.syncTemplateVariantsIfPending(actor, id);
    const t = await this.prisma.productTemplate.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: {
        category: { select: { name: true } },
        baseUom: { select: { name: true } },
        invoiceMailTemplate: { select: { id: true, name: true } },
        productTagLinks: { include: { tag: { select: { id: true, name: true, color: true } } } },
        attributes: { include: { attribute: { include: attributeInclude } }, orderBy: { sequence: 'asc' } },
        variants: { include: variantInclude, orderBy: { name: 'asc' } },
      },
    });
    if (!t) throw new NotFoundException('Product template not found');
    return {
      id: t.id,
      name: t.name,
      skuPrefix: t.skuPrefix,
      productType: t.productType,
      categoryId: t.categoryId,
      categoryName: t.category?.name ?? null,
      baseUomId: t.baseUomId,
      baseUomName: t.baseUom.name,
      salePrice: t.salePrice.toFixed(2),
      purchasePrice: t.purchasePrice.toFixed(2),
      purchasePolicy: t.purchasePolicy,
      salesInvoicePolicy: t.salesInvoicePolicy,
      serviceTracking: (t.serviceTracking as 'NOTHING' | 'TASK' | 'TASK_IN_PROJECT' | 'PROJECT') || 'NOTHING',
      trackingMethod: t.trackingMethod,
      description: t.description ?? null,
      quotationDescription: t.quotationDescription ?? null,
      saleWarning: t.saleWarning ?? null,
      descriptionPurchase: t.descriptionPurchase ?? null,
      purchaseWarning: t.purchaseWarning ?? null,
      optionalProductIds: t.optionalProductIds ?? [],
      comboIds: t.comboIds ?? [],
      variantSelection: (t.variantSelection === 'GRID' ? 'GRID' : 'CONFIGURATOR') as 'CONFIGURATOR' | 'GRID',
      isFavorite: Boolean(t.isFavorite),
      canBeSold: Boolean(t.canBeSold),
      canBePurchased: Boolean(t.canBePurchased),
      weight: t.weight.toFixed(4),
      volume: t.volume.toFixed(4),
      saleTaxCodeId: t.saleTaxCodeId ?? null,
      purchaseTaxCodeId: t.purchaseTaxCodeId ?? null,
      avataxCategoryId: t.avataxCategoryId ?? null,
      invoiceMailTemplateId: t.invoiceMailTemplateId ?? null,
      invoiceMailTemplateName: t.invoiceMailTemplate?.name ?? null,
      tagIds: (t.productTagLinks ?? []).map((l) => l.tag.id),
      tags: (t.productTagLinks ?? []).map((l) => l.tag),
      isActive: t.isActive,
      attributeNames: t.attributes.map((a) => a.attribute.name),
      variantCount: t.variants.length,
      attributes: t.attributes.map(({ attribute: a, valueIds }) => ({
        id: a.id,
        name: a.name,
        displayType: (a.displayType as any) ?? 'RADIO',
        createVariant: (a.createVariant as any) ?? 'ALWAYS',
        sequence: a.sequence,
        isActive: Boolean(a.isActive),
        selectedValueIds: valueIds ?? [],
        values: a.values.map((v) => ({
          id: v.id,
          name: v.name,
          code: v.code,
          isCustom: Boolean(v.isCustom),
          htmlColor: v.htmlColor ?? null,
          sequence: v.sequence,
          priceExtra: v.priceExtra.toFixed(2),
        })),
      })),
      variants: t.variants.map((v) => toVariantDto(v)),
    };
  }

  async createTemplate(actor: ModuleActor, dto: CreateTemplateDto): Promise<ProductTemplateDetailDto> {
    await this.products.assertModuleActive(actor.tenantId);
    const ids = Array.from(new Set(dto.attributeIds));
    if (ids.length !== dto.attributeIds.length) throw new BadRequestException('An attribute cannot be selected twice');
    const [attributes, uom, category] = await Promise.all([
      this.prisma.productAttribute.findMany({ where: { id: { in: ids }, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } }),
      this.prisma.uom.findFirst({ where: { id: dto.baseUomId, tenantId: actor.tenantId, isActive: true }, select: { id: true } }),
      dto.categoryId ? this.prisma.productCategory.findFirst({ where: { id: dto.categoryId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true }, select: { id: true } }) : null,
    ]);
    if (attributes.length !== ids.length) throw new BadRequestException('Attribute not found in this company');
    if (!uom) throw new BadRequestException('Base unit not found or inactive');
    if (dto.categoryId && !category) throw new BadRequestException('Category not found or inactive');
    try {
      const row = await this.prisma.productTemplate.create({
        data: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          name: dto.name.trim(),
          skuPrefix: dto.skuPrefix.toUpperCase(),
          productType: dto.productType,
          categoryId: dto.categoryId ?? null,
          baseUomId: dto.baseUomId,
          salePrice: new Prisma.Decimal(dto.salePrice),
          purchasePrice: new Prisma.Decimal(dto.purchasePrice),
          purchasePolicy: dto.purchasePolicy ?? 'ORDERED',
          salesInvoicePolicy: dto.salesInvoicePolicy ?? 'ORDERED',
          trackingMethod: dto.trackingMethod ?? 'NONE',
          createdById: actor.userId,
          attributes: { create: ids.map((attributeId, i) => ({ attributeId, sequence: i })) },
        },
      });
      await this.log(actor, 'product.template.created', row.id, { name: row.name, attributes: ids.length });
      return this.template(actor, row.id);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(`SKU prefix ${dto.skuPrefix.toUpperCase()} is already used by another template`);
      throw err;
    }
  }

  async updateTemplate(actor: ModuleActor, id: string, dto: UpdateTemplateDto): Promise<ProductTemplateDetailDto> {
    await this.products.assertModuleActive(actor.tenantId);
    const existing = await this.prisma.productTemplate.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!existing) throw new NotFoundException('Product template not found');

    if (dto.categoryId !== undefined && dto.categoryId !== null) {
      const cat = await this.prisma.productCategory.findFirst({ where: { id: dto.categoryId, tenantId: actor.tenantId, companyId: actor.companyId } });
      if (!cat) throw new BadRequestException('Category not found in this company');
      if (dto.categoryId !== existing.categoryId && !cat.isActive) {
        throw new BadRequestException(`The product category "${cat.name}" is archived. Choose an active one.`);
      }
    }

    const data: Prisma.ProductTemplateUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.skuPrefix !== undefined) data.skuPrefix = dto.skuPrefix.toUpperCase();
    if (dto.categoryId !== undefined) data.category = dto.categoryId ? { connect: { id: dto.categoryId } } : { disconnect: true };
    if (dto.salePrice !== undefined) data.salePrice = new Prisma.Decimal(dto.salePrice);
    if (dto.purchasePrice !== undefined) data.purchasePrice = new Prisma.Decimal(dto.purchasePrice);
    if (dto.purchasePolicy !== undefined) data.purchasePolicy = dto.purchasePolicy;
    if (dto.salesInvoicePolicy !== undefined) data.salesInvoicePolicy = dto.salesInvoicePolicy;
    if (dto.serviceTracking !== undefined) data.serviceTracking = dto.serviceTracking;
    if (dto.trackingMethod !== undefined) data.trackingMethod = dto.trackingMethod;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.quotationDescription !== undefined) data.quotationDescription = dto.quotationDescription;
    if (dto.saleWarning !== undefined) data.saleWarning = dto.saleWarning;
    if (dto.descriptionPurchase !== undefined) data.descriptionPurchase = dto.descriptionPurchase;
    if (dto.purchaseWarning !== undefined) data.purchaseWarning = dto.purchaseWarning;
    if (dto.optionalProductIds !== undefined) data.optionalProductIds = dto.optionalProductIds;
    if (dto.comboIds !== undefined) data.comboIds = dto.comboIds;
    if (dto.variantSelection !== undefined) data.variantSelection = dto.variantSelection;
    if (dto.isFavorite !== undefined) data.isFavorite = dto.isFavorite;
    if (dto.canBeSold !== undefined) data.canBeSold = dto.canBeSold;
    if (dto.canBePurchased !== undefined) data.canBePurchased = dto.canBePurchased;
    if (dto.weight !== undefined) data.weight = dto.weight;
    if (dto.volume !== undefined) data.volume = dto.volume;
    if (dto.saleTaxCodeId !== undefined) {
      data.saleTaxCode = dto.saleTaxCodeId ? { connect: { id: dto.saleTaxCodeId } } : { disconnect: true };
    }
    if (dto.purchaseTaxCodeId !== undefined) {
      data.purchaseTaxCode = dto.purchaseTaxCodeId ? { connect: { id: dto.purchaseTaxCodeId } } : { disconnect: true };
    }
    if (dto.avataxCategoryId !== undefined) {
      data.avataxCategory = dto.avataxCategoryId ? { connect: { id: dto.avataxCategoryId } } : { disconnect: true };
    }
    if (dto.invoiceMailTemplateId !== undefined) {
      data.invoiceMailTemplate = dto.invoiceMailTemplateId ? { connect: { id: dto.invoiceMailTemplateId } } : { disconnect: true };
    }
    if (dto.tagIds !== undefined) {
      data.productTagLinks = {
        deleteMany: {},
        create: Array.from(new Set(dto.tagIds)).map((tagId) => ({ tagId })),
      };
    }
    if (dto.isActive !== undefined) data.isActive = dto.isActive;

    const trackingChanged = dto.trackingMethod !== undefined && dto.trackingMethod !== existing.trackingMethod;
    const priceChanged = dto.salePrice !== undefined && !existing.salePrice.equals(new Prisma.Decimal(dto.salePrice));
    try {
      await this.prisma.$transaction(async (tx) => {
        // Tracking is a template field in Odoo 19: every variant follows it. It runs the guard of a product edit (no tracking
        // change under existing stock moves), under the stock lock and before the product rows, for each variant.
        if (trackingChanged) {
          const variantIds = (await tx.product.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId, templateId: id }, select: { id: true } })).map((v) => v.id);
          if (variantIds.length > 0) {
            await lockStockOfProducts(tx, actor.companyId, variantIds);
            for (const productId of variantIds) {
              await this.hooks.run('product.before-structure-change', tx, { tenantId: actor.tenantId, companyId: actor.companyId, productId, changes: ['tracking'] });
            }
            await tx.product.updateMany({ where: { id: { in: variantIds } }, data: { trackingMethod: dto.trackingMethod, updatedById: actor.userId } });
          }
        }
        await tx.productTemplate.update({ where: { id }, data });
        if (priceChanged) await this.repriceVariants(tx, actor, { templateId: id });
        // Odoo 19 product_template.py:532-533 — archiving a template cascades archive to its active variants
        if (dto.isActive === false && existing.isActive) {
          const active = await tx.product.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId, templateId: id, isActive: true },
            select: { id: true },
          });
          // each variant is archived as `ProductsService.archive` does it: the guards of the other modules run first (Inventory
          // deactivates the reordering rules of an archived product)
          for (const variant of active) {
            await this.hooks.run('product.before-archive', tx, { tenantId: actor.tenantId, companyId: actor.companyId, productId: variant.id });
          }
          await tx.product.updateMany({
            where: { id: { in: active.map((v) => v.id) } },
            data: { isActive: false, updatedById: actor.userId },
          });
        }
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`SKU prefix ${dto.skuPrefix?.toUpperCase()} is already used by another template`);
      }
      throw err;
    }

    await this.log(actor, 'product.template.updated', id, { ...dto });
    return this.template(actor, id);
  }

  async promoteProductToTemplate(
    actor: ModuleActor,
    productId: string,
    attributeId: string,
    variantSelection: 'CONFIGURATOR' | 'GRID' = 'CONFIGURATOR',
    valueIds?: string[],
  ): Promise<ProductTemplateDetailDto> {
    await this.products.assertModuleActive(actor.tenantId);
    const [prod, attr] = await Promise.all([
      this.prisma.product.findFirst({
        where: { id: productId, tenantId: actor.tenantId, companyId: actor.companyId },
        include: { productTagLinks: true },
      }),
      this.prisma.productAttribute.findFirst({
        where: { id: attributeId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true },
        include: { values: { select: { id: true } } },
      }),
    ]);
    if (!prod) throw new NotFoundException('Product not found');
    if (!attr) throw new NotFoundException('Attribute not found or inactive');
    if (prod.templateId) {
      return this.attachTemplateAttribute(actor, prod.templateId, attributeId, valueIds);
    }

    const validValueSet = new Set(attr.values.map((v) => v.id));
    const cleanValueIds = (valueIds ?? []).filter((id) => validValueSet.has(id));

    const cleanPrefix = (raw: string) => raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 16);
    const basePrefix = cleanPrefix(prod.internalReference || prod.name) || 'PROD';
    const skuPrefix = `${basePrefix.length < 2 ? `${basePrefix}X` : basePrefix}${Math.random().toString(36).slice(2, 5).toUpperCase()}`.slice(0, 20);

    const tpl = await this.prisma.$transaction(async (tx) => {
      const created = await tx.productTemplate.create({
        data: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          name: prod.name,
          skuPrefix,
          productType: prod.productType,
          categoryId: prod.categoryId,
          baseUomId: prod.baseUomId,
          salePrice: prod.salePrice,
          purchasePrice: prod.purchasePrice,
          purchasePolicy: prod.purchasePolicy,
          salesInvoicePolicy: prod.salesInvoicePolicy,
          serviceTracking: prod.serviceTracking,
          trackingMethod: prod.trackingMethod,
          description: prod.description,
          quotationDescription: prod.quotationDescription,
          saleWarning: prod.saleWarning,
          descriptionPurchase: prod.descriptionPurchase,
          purchaseWarning: prod.purchaseWarning,
          optionalProductIds: prod.optionalProductIds,
          comboIds: prod.comboIds,
          variantSelection: variantSelection === 'GRID' ? 'GRID' : 'CONFIGURATOR',
          isFavorite: prod.isFavorite,
          canBeSold: prod.canBeSold,
          canBePurchased: prod.canBePurchased,
          weight: prod.weight,
          volume: prod.volume,
          saleTaxCodeId: prod.saleTaxCodeId,
          purchaseTaxCodeId: prod.purchaseTaxCodeId,
          avataxCategoryId: prod.avataxCategoryId,
          invoiceMailTemplateId: prod.invoiceMailTemplateId,
          createdById: actor.userId,
          attributes: { create: [{ attributeId, sequence: 0, valueIds: cleanValueIds }] },
          ...(prod.productTagLinks.length
            ? { productTagLinks: { create: prod.productTagLinks.map((l) => ({ tagId: l.tagId })) } }
            : {}),
        },
      });
      await tx.product.update({
        where: { id: prod.id },
        data: { templateId: created.id, updatedById: actor.userId },
      });
      return created;
    });

    await this.log(actor, 'product.template.promoted', tpl.id, { productId: prod.id, attributeId });
    await this.syncTemplateVariants(actor, tpl.id);
    return this.template(actor, tpl.id);
  }

  async attachTemplateAttribute(
    actor: ModuleActor,
    templateId: string,
    attributeId: string,
    valueIds?: string[],
  ): Promise<ProductTemplateDetailDto> {
    await this.products.assertModuleActive(actor.tenantId);
    const [tpl, attr] = await Promise.all([
      this.prisma.productTemplate.findFirst({
        where: { id: templateId, tenantId: actor.tenantId, companyId: actor.companyId },
        include: { attributes: true },
      }),
      this.prisma.productAttribute.findFirst({
        where: { id: attributeId, tenantId: actor.tenantId, companyId: actor.companyId },
        include: { values: { select: { id: true } } },
      }),
    ]);
    if (!tpl) throw new NotFoundException('Product template not found');
    if (!attr) throw new NotFoundException('Attribute not found');
    if (tpl.attributes.some((a) => a.attributeId === attributeId)) {
      throw new ConflictException(`Attribute "${attr.name}" is already attached to this template.`);
    }
    if (tpl.attributes.length >= 3) {
      throw new BadRequestException('A template can have at most three variant attributes.');
    }
    const validValueSet = new Set(attr.values.map((v) => v.id));
    const cleanValueIds = (valueIds ?? []).filter((id) => validValueSet.has(id));
    await this.prisma.productTemplateAttribute.create({
      data: {
        templateId,
        attributeId,
        sequence: tpl.attributes.length,
        valueIds: cleanValueIds,
      },
    });
    await this.syncTemplateVariants(actor, templateId);
    return this.template(actor, templateId);
  }

  async updateTemplateAttributeValues(
    actor: ModuleActor,
    templateId: string,
    attributeId: string,
    valueIds: string[],
  ): Promise<ProductTemplateDetailDto> {
    await this.products.assertModuleActive(actor.tenantId);
    const [link, attr] = await Promise.all([
      this.prisma.productTemplateAttribute.findFirst({
        where: { templateId, attributeId, template: { tenantId: actor.tenantId, companyId: actor.companyId } },
      }),
      this.prisma.productAttribute.findFirst({
        where: { id: attributeId, tenantId: actor.tenantId, companyId: actor.companyId },
        include: { values: { select: { id: true } } },
      }),
    ]);
    if (!link || !attr) throw new NotFoundException('Template attribute link not found');
    const validValueSet = new Set(attr.values.map((v) => v.id));
    const cleanValueIds = Array.from(new Set(valueIds ?? [])).filter((id) => validValueSet.has(id));
    await this.prisma.productTemplateAttribute.update({
      where: { id: link.id },
      data: { valueIds: cleanValueIds },
    });
    await this.syncTemplateVariants(actor, templateId);
    return this.template(actor, templateId);
  }

  async detachTemplateAttribute(actor: ModuleActor, templateId: string, attributeId: string): Promise<ProductTemplateDetailDto> {
    await this.products.assertModuleActive(actor.tenantId);
    const tpl = await this.prisma.productTemplate.findFirst({
      where: { id: templateId, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { attributes: true },
    });
    if (!tpl) throw new NotFoundException('Product template not found');
    if (!tpl.attributes.some((a) => a.attributeId === attributeId)) {
      throw new NotFoundException('Attribute is not attached to this template');
    }
    const generatedVariants = await this.prisma.product.count({
      where: { templateId, variantKey: { not: null } },
    });
    if (tpl.attributes.length <= 1 && generatedVariants > 0) {
      // Allow detaching all attributes cleanly when variants are unused; syncTemplateVariants handles cleanup/archival.
      const remaining = tpl.attributes.filter((a) => a.attributeId !== attributeId);
      if (remaining.length > 0) {
        // unreachable since length <= 1
      }
    }
    await this.prisma.productTemplateAttribute.deleteMany({
      where: { templateId, attributeId },
    });
    await this.syncTemplateVariants(actor, templateId);
    return this.template(actor, templateId);
  }

  private async syncTemplateVariantsIfPending(actor: ModuleActor, templateId: string): Promise<void> {
    const needsSync = await this.prisma.productTemplate.findFirst({
      where: {
        id: templateId,
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        attributes: { some: { valueIds: { isEmpty: false } } },
        variants: { some: { variantKey: null } },
      },
      select: { id: true },
    });
    if (needsSync) {
      await this.syncTemplateVariants(actor, templateId).catch(() => { });
    }
  }

  /**
   * Odoo-style automatic variant creation/sync when `createVariant === 'ALWAYS'` attributes have selected `valueIds`.
   * Leaves templates created via the explicit `createTemplate` + `generateVariants` flow untouched when `valueIds` are empty.
   */
  private async syncTemplateVariants(actor: ModuleActor, templateId: string): Promise<void> {
    const t = await this.prisma.productTemplate.findFirst({
      where: { id: templateId, tenantId: actor.tenantId, companyId: actor.companyId },
      include: {
        attributes: { include: { attribute: { include: attributeInclude } }, orderBy: { sequence: 'asc' } },
        productTagLinks: true,
        variants: { include: { variantValues: true } },
      },
    });
    if (!t) return;

    const alwaysLines = t.attributes.filter((l) => (l.attribute.createVariant ?? 'ALWAYS') === 'ALWAYS');
    const axes = alwaysLines
      .filter((l) => (l.valueIds?.length ?? 0) > 0)
      .map((l) => {
        const wanted = new Set(l.valueIds);
        return l.attribute.values.filter((v) => wanted.has(v.id));
      })
      .filter((vals) => vals.length > 0);

    // If no ALWAYS attribute has selected values yet:
    if (axes.length === 0) {
      // If template now has zero attributes and only 1 unreferenced variant exists, reset variantKey -> null cleanly
      if (t.attributes.length === 0 && t.variants.length > 0) {
        const [keep, ...extras] = t.variants;
        if (keep && keep.variantKey) {
          await this.prisma.$transaction(async (tx) => {
            await tx.productVariantValue.deleteMany({ where: { productId: keep.id } });
            await tx.product.update({ where: { id: keep.id }, data: { variantKey: null, updatedById: actor.userId } });
          });
        }
        for (const extra of extras) await this.dropVariant(actor, extra.id);
      }
      return;
    }

    // Only auto-generate when every ALWAYS attribute line on the template has at least one value selected
    if (axes.length !== alwaysLines.length) return;

    const total = axes.reduce((n, a) => n * a.length, 1);
    if (total > MAX_VARIANTS_PER_REQUEST) {
      throw new BadRequestException(`The selected combinations (${total}) exceed the limit of ${MAX_VARIANTS_PER_REQUEST} variants.`);
    }

    let combos: Array<typeof axes[number]> = [[]];
    for (const axis of axes) combos = combos.flatMap((c) => axis.map((v) => [...c, v]));
    const keyOf = (vals: Array<{ id: string }>) => vals.map((v) => v.id).sort().join('.');
    const targetKeys = new Set(combos.map((c) => keyOf(c)));

    const unkeyed = t.variants.filter((v) => v.variantKey === null);
    const keyedByKey = new Map(t.variants.filter((v) => v.variantKey !== null).map((v) => [v.variantKey!, v]));

    // Ensure every combo has a Product row
    await this.prisma.$transaction(async (tx) => {
      for (const values of combos) {
        const key = keyOf(values);
        const extra = values.reduce((sum, v) => sum.add(v.priceExtra ?? 0), new Prisma.Decimal(0));
        const salePrice = Prisma.Decimal.max(0, t.salePrice.add(extra));
        if (keyedByKey.has(key)) {
          const existingVar = keyedByKey.get(key)!;
          if (!existingVar.isActive || !existingVar.salePrice.equals(salePrice)) {
            await tx.product.update({
              where: { id: existingVar.id },
              data: { isActive: true, salePrice, updatedById: actor.userId },
            });
          }
          continue;
        }

        const baseReuse = unkeyed.shift();
        const rawSku = `${t.skuPrefix}-${values.map((v) => v.code).join('-')}`;
        const clash = await tx.product.findFirst({
          where: { companyId: actor.companyId, internalReference: rawSku },
          select: { id: true },
        });
        const sku = clash ? `${rawSku}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`.slice(0, 60) : rawSku;

        if (baseReuse) {
          await tx.productVariantValue.deleteMany({ where: { productId: baseReuse.id } });
          await tx.product.update({
            where: { id: baseReuse.id },
            data: {
              variantKey: key,
              isActive: true,
              salePrice,
              ...(baseReuse.internalReference ? {} : { internalReference: sku }),
              updatedById: actor.userId,
              variantValues: { create: values.map((v) => ({ attributeValueId: v.id })) },
            },
          });
        } else {
          await tx.product.create({
            data: {
              tenantId: actor.tenantId,
              companyId: actor.companyId,
              name: t.name,
              internalReference: sku,
              productType: t.productType,
              categoryId: t.categoryId,
              baseUomId: t.baseUomId,
              salePrice,
              purchasePrice: t.purchasePrice,
              purchasePolicy: t.purchasePolicy,
              salesInvoicePolicy: t.salesInvoicePolicy,
              serviceTracking: t.serviceTracking,
              trackingMethod: t.trackingMethod,
              description: t.description,
              quotationDescription: t.quotationDescription,
              saleWarning: t.saleWarning,
              descriptionPurchase: t.descriptionPurchase,
              purchaseWarning: t.purchaseWarning,
              optionalProductIds: t.optionalProductIds,
              comboIds: t.comboIds,
              isFavorite: t.isFavorite,
              canBeSold: t.canBeSold,
              canBePurchased: t.canBePurchased,
              weight: t.weight,
              volume: t.volume,
              saleTaxCodeId: t.saleTaxCodeId,
              purchaseTaxCodeId: t.purchaseTaxCodeId,
              avataxCategoryId: t.avataxCategoryId,
              invoiceMailTemplateId: t.invoiceMailTemplateId,
              templateId: t.id,
              variantKey: key,
              createdById: actor.userId,
              variantValues: { create: values.map((v) => ({ attributeValueId: v.id })) },
              ...(t.productTagLinks.length
                ? { productTagLinks: { create: t.productTagLinks.map((l) => ({ tagId: l.tagId })) } }
                : {}),
            },
          });
        }
      }
    });

    // Clean up or archive any previously keyed variants no longer in targetKeys
    for (const v of t.variants) {
      if (v.variantKey !== null && !targetKeys.has(v.variantKey)) await this.dropVariant(actor, v.id);
    }
  }

  /** Deletes a variant nothing uses, through the same guard as deleting a product; a used one is archived and keeps its values */
  private async dropVariant(actor: ModuleActor, productId: string): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.hooks.run('product.before-delete', tx, { tenantId: actor.tenantId, companyId: actor.companyId, productId });
        await tx.productVariantValue.deleteMany({ where: { productId } });
        await tx.product.delete({ where: { id: productId } });
      });
    } catch {
      await this.prisma.product.update({ where: { id: productId }, data: { isActive: false, updatedById: actor.userId } }).catch(() => { });
    }
  }

  async deleteTemplate(actor: ModuleActor, id: string): Promise<{ success: boolean; message: string }> {
    await this.products.assertModuleActive(actor.tenantId);
    const existing = await this.prisma.productTemplate.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { _count: { select: { variants: true } } },
    });
    if (!existing) throw new NotFoundException('Product template not found');
    if (existing._count.variants > 0) {
      throw new BadRequestException(
        `Template "${existing.name}" still has ${existing._count.variants} variant(s) and cannot be deleted. Archive it instead.`,
      );
    }
    try {
      await this.prisma.productTemplate.delete({ where: { id } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
        throw new BadRequestException(`Template "${existing.name}" is referenced by other records and cannot be deleted. Archive it instead.`);
      }
      throw err;
    }
    await this.log(actor, 'product.template.deleted', id, { name: existing.name });
    return { success: true, message: `Template "${existing.name}" deleted.` };
  }

  /**
   * Sets the sale price of variants to their template price plus the price extras of their attribute values (never below
   * 0), as `generateVariants` priced them. A variant price edited by hand is overwritten, as Odoo computes `lst_price`.
   */
  private async repriceVariants(tx: Prisma.TransactionClient, actor: ModuleActor, where: Prisma.ProductWhereInput): Promise<void> {
    const variants = await tx.product.findMany({
      where: { ...where, tenantId: actor.tenantId, companyId: actor.companyId, templateId: { not: null } },
      select: { id: true, salePrice: true, template: { select: { salePrice: true } }, variantValues: { select: { attributeValue: { select: { priceExtra: true } } } } },
    });
    for (const v of variants) {
      const extra = v.variantValues.reduce((sum, x) => sum.add(x.attributeValue.priceExtra), new Prisma.Decimal(0));
      const price = Prisma.Decimal.max(0, v.template!.salePrice.add(extra));
      if (price.gt(MONEY_MAX)) throw new BadRequestException('Variant sale price exceeds the maximum allowed amount.');
      if (!price.equals(v.salePrice)) await tx.product.update({ where: { id: v.id }, data: { salePrice: price, updatedById: actor.userId } });
    }
  }

  /**
   * Create variants for the combinations of explicitly selected values (never all values implicitly).
   * Existing combinations are skipped; the unique (template, variantKey) key makes concurrent runs safe.
   */
  async generateVariants(actor: ModuleActor, templateId: string, dto: GenerateVariantsDto): Promise<GenerateVariantsResult> {
    await this.products.assertModuleActive(actor.tenantId);
    const t = await this.prisma.productTemplate.findFirst({
      where: { id: templateId, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { attributes: { include: { attribute: { include: attributeInclude } }, orderBy: { sequence: 'asc' } }, _count: { select: { variants: true } } },
    });
    if (!t) throw new NotFoundException('Product template not found');
    if (!t.isActive) throw new BadRequestException('The template is inactive');
    if (dto.selections.length !== t.attributes.length || new Set(dto.selections.map((s) => s.attributeId)).size !== t.attributes.length) {
      throw new BadRequestException('Select values for each template attribute, each attribute once');
    }

    // Values per attribute in template order
    const axes = t.attributes.map(({ attribute }) => {
      const sel = dto.selections.find((s) => s.attributeId === attribute.id);
      if (!sel) throw new BadRequestException(`Attribute ${attribute.name} is not part of this template`);
      const valueIds = Array.from(new Set(sel.valueIds));
      const values = valueIds.map((vid) => {
        const v = attribute.values.find((x) => x.id === vid);
        if (!v) throw new BadRequestException(`Invalid value for attribute ${attribute.name}`);
        return v;
      });
      if (values.length === 0) throw new BadRequestException(`Select at least one ${attribute.name} value`);
      return values;
    });
    const total = axes.reduce((n, a) => n * a.length, 1);
    if (total > MAX_VARIANTS_PER_REQUEST) {
      throw new BadRequestException(`The selected combinations (${total}) exceed the limit of ${MAX_VARIANTS_PER_REQUEST} variants per run. Select fewer values.`);
    }
    let combos: Array<typeof axes[number]> = [[]];
    for (const axis of axes) combos = combos.flatMap((c) => axis.map((v) => [...c, v]));

    const keyOf = (values: Array<{ id: string }>) => values.map((v) => v.id).sort().join('.');
    const existing = new Set(
      (await this.prisma.product.findMany({ where: { templateId: t.id }, select: { variantKey: true } })).map((p) => p.variantKey),
    );
    const fresh = combos.filter((c) => !existing.has(keyOf(c)));
    if (t._count.variants + fresh.length > MAX_VARIANTS_PER_TEMPLATE) {
      throw new BadRequestException(`This template would exceed the limit of ${MAX_VARIANTS_PER_TEMPLATE} variants`);
    }
    const planned = fresh.map((values) => {
      const extra = values.reduce((sum, v) => sum.add(v.priceExtra ?? 0), new Prisma.Decimal(0));
      const variantSalePrice = t.salePrice.add(extra);
      if (variantSalePrice.gt(MONEY_MAX)) {
        throw new BadRequestException('Variant sale price exceeds the maximum allowed amount.');
      }
      const comboLabel = values.map((v) => v.name).join(' / ');
      const fullName = `${t.name} - ${comboLabel}`;
      return {
        values,
        key: keyOf(values),
        sku: `${t.skuPrefix}-${values.map((v) => v.code).join('-')}`,
        name: fullName.length > PRODUCT_NAME_MAX ? fullName.slice(0, PRODUCT_NAME_MAX).trimEnd() : fullName,
        salePrice: variantSalePrice.lt(0) ? new Prisma.Decimal(0) : variantSalePrice,
      };
    });
    if (planned.length > 0) {
      const clash = await this.prisma.product.findMany({ where: { companyId: actor.companyId, internalReference: { in: planned.map((p) => p.sku) } }, select: { internalReference: true } });
      if (clash.length > 0) throw new ConflictException(`SKU already used by another product: ${clash.map((c) => c.internalReference).join(', ')}`);
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        for (const p of planned) {
          await tx.product.create({
            data: {
              tenantId: actor.tenantId,
              companyId: actor.companyId,
              name: p.name,
              internalReference: p.sku,
              productType: t.productType,
              categoryId: t.categoryId,
              baseUomId: t.baseUomId,
              salePrice: p.salePrice,
              purchasePrice: t.purchasePrice,
              purchasePolicy: t.purchasePolicy,
              salesInvoicePolicy: t.salesInvoicePolicy,
              serviceTracking: t.serviceTracking,
              trackingMethod: t.trackingMethod,
              templateId: t.id,
              variantKey: p.key,
              createdById: actor.userId,
              variantValues: { create: p.values.map((v) => ({ attributeValueId: v.id })) },
            },
          });
        }
      }, { timeout: 30000, maxWait: 10000 });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('The same variant or SKU was just created by another process. Reload and try again.');
      }
      throw err;
    }
    await this.log(actor, 'product.template.variants_generated', t.id, { created: planned.length, skipped: combos.length - planned.length });
    return { created: planned.length, skipped: combos.length - planned.length, template: await this.template(actor, t.id) };
  }

  /** Template membership of one product (Smart Button on the product page). */
  async variantInfo(actor: ModuleActor, productId: string): Promise<ProductVariantInfoDto> {
    await this.products.assertModuleActive(actor.tenantId);
    const p = await this.prisma.product.findFirst({ where: { id: productId, tenantId: actor.tenantId, companyId: actor.companyId }, include: { ...variantInclude, template: { select: { name: true } } } });
    if (!p) throw new NotFoundException('Product not found');
    if (!p.templateId) return { templateId: null, templateName: null, siblingCount: 0, values: [] };
    await this.syncTemplateVariantsIfPending(actor, p.templateId);
    const siblingCount = await this.prisma.product.count({ where: { templateId: p.templateId, isActive: true } });
    return { templateId: p.templateId, templateName: p.template?.name ?? null, siblingCount, values: variantValues(p).map((v) => `${v.attributeName}: ${v.valueName}`) };
  }

  private async log(actor: ModuleActor, action: string, entityId: string, payload: Record<string, unknown>): Promise<void> {
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'ProductTemplate', entityId, payload });
  }
}
