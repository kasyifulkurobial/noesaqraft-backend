import { resolveOrderBy } from '../../common/sorting';
import { TaxesService } from '../../core/taxes/taxes.service';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
  ConflictException,
} from '@nestjs/common';
import { lockStockOfProducts } from '../../common/sql/stock-lock';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService, changesOf } from '../../core/audit/audit.service';
import { ProductsRepository } from './products.repository';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { QueryProductsDto } from './dto/query-products.dto';
import {
  ProductListItemDto,
  ProductDetailDto,
  PaginatedProductsResponse,
} from '@nusa-erp/core-manifest';
import { Prisma } from '@prisma/client';
import { currencyOf } from '../../common/currency';
import { readImageUpload } from '../../common/uploads';
import { assertCompanyUser } from '../../core/modules/company-users';
import { PRODUCT_NAME_MAX } from './product-limits';
import { isUniqueViolation, lockBarcode, uniqueTarget } from './unique-conflict';

const PRODUCT_SORT: Record<string, string> = { name: 'name', createdAt: 'createdAt', salePrice: 'salePrice', internalReference: 'internalReference' };

@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);

  /**
   * ProductsService handles all business logic, category validations,
   * UoM compatibility checks, and company isolation for products.
   */
  constructor(
    private readonly prisma: PrismaService,
    private readonly productsRepo: ProductsRepository,
    private readonly audit: AuditService,
    private readonly taxes: TaxesService,
    private readonly hooks: PostingHooksService,
  ) { }

  /** The scanner looks packagings up before products, so a product with a packaging's barcode would never be reached. */
  private async assertBarcodeNotOnPackaging(companyId: string, barcode: string, client: Prisma.TransactionClient | PrismaService = this.prisma): Promise<void> {
    const packaging = await client.productPackaging.findFirst({ where: { companyId, barcode }, select: { name: true } });
    if (packaging) {
      throw new BadRequestException(`Barcode "${barcode}" is already assigned to the packaging "${packaging.name}".`);
    }
  }

  /**
   * The barcode check again, under the barcode lock and in the transaction of the write: two requests that pass the first check at the
   * same time (no unique index covers a barcode across products and packagings) cannot both write it.
   */
  private async assertBarcodeFree(tx: Prisma.TransactionClient, companyId: string, barcode: string, excludeProductId?: string): Promise<void> {
    await lockBarcode(tx, companyId, barcode);
    const clash = await tx.product.findFirst({
      where: { companyId, barcode, ...(excludeProductId ? { NOT: { id: excludeProductId } } : {}) },
      select: { id: true },
    });
    if (clash) throw new BadRequestException(`Barcode "${barcode}" is already used by another product in this company.`);
    await this.assertBarcodeNotOnPackaging(companyId, barcode, tx);
  }

  /**
   * A product may only be pointed at an active unit or category when the reference is set or changed: an archived one is out of use
   * (a template already refuses them). A reference the product already has stays valid, so editing other fields of an old product works.
   */
  private assertActiveReference(row: { isActive: boolean; name: string } | null, kind: string): void {
    if (row && !row.isActive) {
      throw new BadRequestException(`The ${kind} "${row.name}" is archived. Choose an active one.`);
    }
  }

  /** A concurrent request took the SKU between the duplicate check and the write: the same answer as the duplicate check gives */
  private uniqueConflictOf(err: unknown, sku?: string | null): unknown {
    if (isUniqueViolation(err) && sku && uniqueTarget(err).includes('internalReference')) {
      return new BadRequestException(`SKU/internal reference "${sku}" is already used by another product in this company.`);
    }
    return err;
  }

  /**
   * Verify that the Products module is installed and active for the tenant
   */
  async assertModuleActive(tenantId: string): Promise<void> {
    const installation = await this.prisma.moduleInstallation.findUnique({
      where: {
        tenantId_moduleId: {
          tenantId,
          moduleId: 'products',
        },
      },
    });

    if (!installation || installation.status !== 'INSTALLED') {
      throw new ForbiddenException(
        'The Products module is not installed or is disabled for this company.',
      );
    }
  }

  async findAll(
    tenantId: string,
    companyId: string,
    query: QueryProductsDto,
  ): Promise<PaginatedProductsResponse> {
    await this.assertModuleActive(tenantId);

    const {
      search,
      categoryId,
      templateId,
      productType,
      isActive,
      canBeSold,
      canBePurchased,
      landedCostOk,
      groupByTemplate,
      sortBy = 'name',
      sortOrder = 'asc',
      page = 1,
      limit = 20,
    } = query;

    const skip = (Math.max(1, page) - 1) * Math.min(100, Math.max(1, limit));
    const take = Math.min(100, Math.max(1, limit));

    const where: Prisma.ProductWhereInput = {
      tenantId,
      companyId,
    };

    if (isActive !== undefined) {
      where.isActive = isActive;
    }

    if (categoryId) {
      const descendantIds = await this.resolveCategorySubtreeIds(tenantId, companyId, categoryId);
      where.categoryId = { in: descendantIds };
    }

    if (templateId) {
      where.templateId = templateId;
    }

    if (productType) {
      where.productType = productType;
    }

    if (canBeSold !== undefined) {
      where.canBeSold = canBeSold;
    }

    if (canBePurchased !== undefined) {
      where.canBePurchased = canBePurchased;
    }
    if (landedCostOk !== undefined) {
      where.landedCostOk = landedCostOk;
    }

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { internalReference: { contains: search, mode: 'insensitive' } },
        { barcode: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
      ];
    }

    let finalWhere: Prisma.ProductWhereInput = where;
    if (groupByTemplate && !templateId) {
      const reps = await this.prisma.product.findMany({
        where: { ...where, templateId: { not: null } },
        distinct: ['templateId'],
        orderBy: [{ variantKey: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      });
      const repIds = reps.map((r) => r.id);
      finalWhere = {
        AND: [
          where,
          { OR: [{ templateId: null }, { id: { in: repIds } }] },
        ],
      };
    }

    const orderBy = resolveOrderBy<Prisma.ProductOrderByWithRelationInput>(sortBy, sortOrder, PRODUCT_SORT, 'name');

    const [total, products] = await Promise.all([
      this.productsRepo.count(finalWhere),
      this.productsRepo.findMany({
        where: finalWhere,
        skip,
        take,
        orderBy,
      }),
    ]);

    const data: ProductListItemDto[] = products.map((p) => ({
      id: p.id,
      companyId: p.companyId,
      name: groupByTemplate && p.template?.name ? p.template.name : p.name,
      internalReference: p.internalReference,
      barcode: p.barcode,
      description: p.description,
      productType: p.productType,
      categoryId: p.categoryId,
      categoryName: p.category?.name || null,
      baseUomId: p.baseUomId,
      baseUomName: p.baseUom.name,
      baseUomSymbol: p.baseUom.symbol,
      purchaseUomId: p.purchaseUomId,
      purchaseUomSymbol: p.purchaseUom?.symbol || null,
      salePrice: p.salePrice.toFixed(2),
      purchasePrice: p.purchasePrice.toFixed(2),
      averageCost: p.averageCost.toFixed(2),
      purchasePolicy: p.purchasePolicy,
      salesInvoicePolicy: p.salesInvoicePolicy,
      serviceTracking: (p.serviceTracking as 'NOTHING' | 'TASK' | 'TASK_IN_PROJECT' | 'PROJECT') || 'NOTHING',
      landedCostOk: p.landedCostOk,
      trackingMethod: p.trackingMethod,
      useExpirationDate: p.useExpirationDate,
      expirationTimeDays: p.expirationTimeDays,
      useTimeDays: p.useTimeDays,
      removalTimeDays: p.removalTimeDays,
      alertTimeDays: p.alertTimeDays,
      saleTaxCodeId: p.saleTaxCodeId,
      purchaseTaxCodeId: p.purchaseTaxCodeId,
      templateId: p.templateId ?? null,
      templateVariantCount: p.template?._count?.variants,
      imageUpdatedAt: p.image?.updatedAt ? p.image.updatedAt.toISOString() : null,
      variantValues: (p.variantValues ?? [])
        .map((v) => ({
          attributeId: v.attributeValue.attribute.id,
          attributeName: v.attributeValue.attribute.name,
          valueId: v.attributeValue.id,
          valueName: v.attributeValue.name,
          htmlColor: v.attributeValue.htmlColor ?? null,
          seq: v.attributeValue.attribute.sequence,
        }))
        .sort((a, b) => a.seq - b.seq || a.attributeName.localeCompare(b.attributeName))
        .map(({ seq: _seq, ...rest }) => rest),
      currencyCode: p.currencyCode,
      canBeSold: p.canBeSold,
      canBePurchased: p.canBePurchased,
      isActive: p.isActive,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    }));

    return {
      data,
      meta: {
        total,
        page: Math.max(1, page),
        limit: take,
        totalPages: Math.max(1, Math.ceil(total / take)),
      },
    };
  }

  private async resolveCategorySubtreeIds(tenantId: string, companyId: string, rootId: string): Promise<string[]> {
    const all = await this.prisma.productCategory.findMany({
      where: { tenantId, companyId },
      select: { id: true, parentId: true },
    });
    const childrenByParent = new Map<string, string[]>();
    for (const c of all) {
      if (c.parentId) {
        const list = childrenByParent.get(c.parentId) ?? [];
        list.push(c.id);
        childrenByParent.set(c.parentId, list);
      }
    }
    const result = new Set<string>([rootId]);
    const queue = [rootId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const childId of childrenByParent.get(current) ?? []) {
        if (!result.has(childId)) {
          result.add(childId);
          queue.push(childId);
        }
      }
    }
    return Array.from(result);
  }

  /** Walk full ancestor chain for a category (Odoo 19 `product.category.complete_name`). */
  private async buildCategoryBreadcrumb(
    tenantId: string,
    companyId: string,
    category: { id: string; name: string; parentId: string | null },
  ): Promise<{ breadcrumb: string; parentName: string | null }> {
    const parts = [category.name];
    let parentName: string | null = null;
    let currentParentId = category.parentId;
    const visited = new Set<string>([category.id]);
    let hops = 0;
    while (currentParentId && hops < 15 && !visited.has(currentParentId)) {
      visited.add(currentParentId);
      hops += 1;
      const ancestor = await this.prisma.productCategory.findFirst({
        where: { id: currentParentId, tenantId, companyId },
        select: { id: true, name: true, parentId: true },
      });
      if (!ancestor) break;
      if (parentName === null) parentName = ancestor.name;
      parts.unshift(ancestor.name);
      currentParentId = ancestor.parentId;
    }
    return { breadcrumb: parts.join(' / '), parentName };
  }

  async findById(tenantId: string, companyId: string, id: string): Promise<ProductDetailDto> {
    await this.assertModuleActive(tenantId);

    const product = await this.productsRepo.findById(tenantId, companyId, id);

    if (!product) {
      throw new NotFoundException(`Product "${id}" was not found in the active company.`);
    }

    // Build full recursive hierarchy breadcrumb and populated category object
    let categoryBreadcrumb: string | null = null;
    let categoryDto: ProductDetailDto['category'] = null;
    if (product.category) {
      const { breadcrumb, parentName } = await this.buildCategoryBreadcrumb(tenantId, companyId, product.category);
      categoryBreadcrumb = breadcrumb;
      categoryDto = {
        id: product.category.id,
        companyId: product.category.companyId,
        name: product.category.name,
        completeName: breadcrumb,
        code: product.category.code,
        parentId: product.category.parentId,
        parentName,
        costingMethod: product.category.costingMethod,
        valuationMode: product.category.valuationMode,
        isActive: product.category.isActive,
        createdAt: product.category.createdAt.toISOString(),
        updatedAt: product.category.updatedAt.toISOString(),
      };
    }

    return {
      id: product.id,
      companyId: product.companyId,
      name: product.name,
      internalReference: product.internalReference,
      barcode: product.barcode,
      description: product.description,
      productType: product.productType,
      categoryId: product.categoryId,
      categoryName: product.category?.name || null,
      category: categoryDto,
      categoryBreadcrumb,
      baseUomId: product.baseUomId,
      baseUomName: product.baseUom.name,
      baseUomSymbol: product.baseUom.symbol,
      purchaseUomId: product.purchaseUomId,
      purchaseUomSymbol: product.purchaseUom?.symbol || null,
      salePrice: product.salePrice.toFixed(2),
      purchasePrice: product.purchasePrice.toFixed(2),
      averageCost: product.averageCost.toFixed(2),
      purchasePolicy: product.purchasePolicy,
      salesInvoicePolicy: product.salesInvoicePolicy,
      serviceTracking: (product.serviceTracking as 'NOTHING' | 'TASK' | 'TASK_IN_PROJECT' | 'PROJECT') || 'NOTHING',
      landedCostOk: product.landedCostOk,
      landedCostSplitMethod: product.landedCostSplitMethod,
      weight: product.weight.toFixed(4),
      volume: product.volume.toFixed(4),
      trackingMethod: product.trackingMethod,
      useExpirationDate: product.useExpirationDate,
      expirationTimeDays: product.expirationTimeDays,
      useTimeDays: product.useTimeDays,
      removalTimeDays: product.removalTimeDays,
      alertTimeDays: product.alertTimeDays,
      responsibleId: product.responsibleId,
      responsibleName: product.responsible?.fullName ?? null,
      customerLeadDays: product.customerLeadDays,
      isDropship: product.isDropship,
      receiptNote: product.receiptNote,
      deliveryNote: product.deliveryNote,
      transferNote: product.transferNote,
      saleTaxCodeId: product.saleTaxCodeId,
      saleTaxCodeName: product.saleTaxCode?.name ?? null,
      purchaseTaxCodeId: product.purchaseTaxCodeId,
      purchaseTaxCodeName: product.purchaseTaxCode?.name ?? null,
      avataxCategoryId: product.avataxCategoryId ?? null,
      avataxCategory: product.avataxCategory
        ? { id: product.avataxCategory.id, code: product.avataxCategory.code, description: product.avataxCategory.description }
        : null,
      invoiceMailTemplateId: product.invoiceMailTemplateId ?? null,
      invoiceMailTemplateName: product.invoiceMailTemplate?.name ?? null,
      templateId: product.templateId ?? null,
      templateVariantCount: product.template?._count?.variants,
      imageUpdatedAt: product.image?.updatedAt ? product.image.updatedAt.toISOString() : null,
      isFavorite: Boolean(product.isFavorite),
      quotationDescription: product.quotationDescription ?? null,
      saleWarning: product.saleWarning ?? null,
      descriptionPurchase: product.descriptionPurchase ?? null,
      purchaseWarning: product.purchaseWarning ?? null,
      optionalProductIds: product.optionalProductIds ?? [],
      comboIds: product.comboIds ?? [],
      tagIds: (product.productTagLinks ?? []).map((l) => l.tag.id),
      tags: (product.productTagLinks ?? []).map((l) => l.tag),
      variantValues: (product.variantValues ?? [])
        .map((v) => ({
          attributeId: v.attributeValue.attribute.id,
          attributeName: v.attributeValue.attribute.name,
          valueId: v.attributeValue.id,
          valueName: v.attributeValue.name,
          htmlColor: v.attributeValue.htmlColor ?? null,
          seq: v.attributeValue.attribute.sequence,
        }))
        .sort((a, b) => a.seq - b.seq || a.attributeName.localeCompare(b.attributeName))
        .map(({ seq: _seq, ...rest }) => rest),
      currencyCode: product.currencyCode,
      canBeSold: product.canBeSold,
      canBePurchased: product.canBePurchased,
      isActive: product.isActive,
      baseUom: {
        id: product.baseUom.id,
        tenantId: product.baseUom.tenantId,
        categoryId: product.baseUom.categoryId,
        categoryName: product.baseUom.category.name,
        name: product.baseUom.name,
        symbol: product.baseUom.symbol,
        conversionFactor: product.baseUom.conversionFactor.toString(),
        roundingPrecision: product.baseUom.roundingPrecision.toString(),
        isBaseUnit: product.baseUom.isBaseUnit,
        isActive: product.baseUom.isActive,
        coretaxUnitCode: product.baseUom.coretaxUnitCode,
        createdAt: product.baseUom.createdAt.toISOString(),
        updatedAt: product.baseUom.updatedAt.toISOString(),
      },
      purchaseUom: product.purchaseUom
        ? {
          id: product.purchaseUom.id,
          tenantId: product.purchaseUom.tenantId,
          categoryId: product.purchaseUom.categoryId,
          categoryName: product.purchaseUom.category.name,
          name: product.purchaseUom.name,
          symbol: product.purchaseUom.symbol,
          conversionFactor: product.purchaseUom.conversionFactor.toString(),
          roundingPrecision: product.purchaseUom.roundingPrecision.toString(),
          isBaseUnit: product.purchaseUom.isBaseUnit,
          isActive: product.purchaseUom.isActive,
          coretaxUnitCode: product.purchaseUom.coretaxUnitCode,
          createdAt: product.purchaseUom.createdAt.toISOString(),
          updatedAt: product.purchaseUom.updatedAt.toISOString(),
        }
        : null,
      createdById: product.createdById,
      updatedById: product.updatedById,
      createdAt: product.createdAt.toISOString(),
      updatedAt: product.updatedAt.toISOString(),
    };
  }

  async create(
    tenantId: string,
    companyId: string,
    userId: string,
    dto: CreateProductDto,
  ): Promise<ProductDetailDto> {
    await this.assertModuleActive(tenantId);

    if (dto.internalReference) {
      const existingSku = await this.productsRepo.findBySku(companyId, dto.internalReference);
      if (existingSku) {
        throw new BadRequestException(
          `SKU/internal reference "${dto.internalReference}" is already used by another product in this company.`,
        );
      }
    }

    if (dto.barcode) {
      const existingBarcode = await this.productsRepo.findByBarcode(companyId, dto.barcode);
      if (existingBarcode) {
        throw new BadRequestException(
          `Barcode "${dto.barcode}" is already used by another product in this company.`,
        );
      }
      await this.assertBarcodeNotOnPackaging(companyId, dto.barcode);
    }

    // Validate Category (must belong to same company)
    if (dto.categoryId) {
      const category = await this.prisma.productCategory.findFirst({
        where: { id: dto.categoryId, tenantId, companyId },
      });
      if (!category) {
        throw new BadRequestException('Product category not found in the active company.');
      }
      this.assertActiveReference(category, 'product category');
    }

    const baseUom = await this.prisma.uom.findFirst({
      where: { id: dto.baseUomId, tenantId },
      include: { category: true },
    });
    if (!baseUom) {
      throw new BadRequestException('Invalid base unit of measure.');
    }
    this.assertActiveReference(baseUom, 'unit of measure');

    if (dto.purchaseUomId) {
      const purchaseUom = await this.prisma.uom.findFirst({
        where: { id: dto.purchaseUomId, tenantId },
        include: { category: true },
      });
      if (!purchaseUom) {
        throw new BadRequestException('Invalid purchase unit of measure.');
      }
      this.assertActiveReference(purchaseUom, 'unit of measure');
      if (purchaseUom.categoryId !== baseUom.categoryId) {
        throw new BadRequestException(
          `The purchase unit (${purchaseUom.name}) must be in the same UoM category as the base unit (${baseUom.name} - ${baseUom.category.name}).`,
        );
      }
    }

    await assertCompanyUser(this.prisma, tenantId, companyId, dto.responsibleId, 'The responsible');
    await this.taxes.assertDefaultCode(tenantId, companyId, dto.saleTaxCodeId, 'SALE');
    await this.taxes.assertDefaultCode(tenantId, companyId, dto.purchaseTaxCodeId, 'PURCHASE');
    const salePriceDecimal = new Prisma.Decimal(dto.salePrice !== undefined ? dto.salePrice : 0);
    const purchasePriceDecimal = new Prisma.Decimal(dto.purchasePrice !== undefined ? dto.purchasePrice : 0);

    const createData: Prisma.ProductCreateInput = {
      tenant: { connect: { id: tenantId } },
      company: { connect: { id: companyId } },
      name: dto.name,
      internalReference: dto.internalReference || null,
      barcode: dto.barcode || null,
      description: dto.description || null,
      productType: dto.productType || 'GOODS',
      purchasePolicy: dto.purchasePolicy || 'ORDERED',
      salesInvoicePolicy: dto.salesInvoicePolicy || 'ORDERED',
      serviceTracking: dto.serviceTracking || 'NOTHING',
      landedCostOk: dto.landedCostOk ?? false,
      landedCostSplitMethod: dto.landedCostOk ? dto.landedCostSplitMethod ?? 'EQUAL' : null,
      weight: dto.weight ?? 0,
      volume: dto.volume ?? 0,
      trackingMethod: dto.trackingMethod || 'NONE',
      useExpirationDate: dto.useExpirationDate ?? false,
      expirationTimeDays: dto.expirationTimeDays ?? null,
      useTimeDays: dto.useTimeDays ?? null,
      removalTimeDays: dto.removalTimeDays ?? null,
      alertTimeDays: dto.alertTimeDays ?? null,
      responsible: dto.responsibleId ? { connect: { id: dto.responsibleId } } : undefined,
      customerLeadDays: dto.customerLeadDays ?? 0,
      isDropship: dto.isDropship ?? false,
      receiptNote: dto.receiptNote || null,
      deliveryNote: dto.deliveryNote || null,
      transferNote: dto.transferNote || null,
      category: dto.categoryId ? { connect: { id: dto.categoryId } } : undefined,
      baseUom: { connect: { id: dto.baseUomId } },
      purchaseUom: dto.purchaseUomId ? { connect: { id: dto.purchaseUomId } } : undefined,
      saleTaxCode: dto.saleTaxCodeId ? { connect: { id: dto.saleTaxCodeId } } : undefined,
      purchaseTaxCode: dto.purchaseTaxCodeId ? { connect: { id: dto.purchaseTaxCodeId } } : undefined,
      avataxCategory: dto.avataxCategoryId ? { connect: { id: dto.avataxCategoryId } } : undefined,
      invoiceMailTemplate: dto.invoiceMailTemplateId ? { connect: { id: dto.invoiceMailTemplateId } } : undefined,
      isFavorite: dto.isFavorite ?? false,
      quotationDescription: dto.quotationDescription ?? null,
      saleWarning: dto.saleWarning ?? null,
      descriptionPurchase: dto.descriptionPurchase ?? null,
      purchaseWarning: dto.purchaseWarning ?? null,
      optionalProductIds: dto.optionalProductIds ?? [],
      comboIds: dto.comboIds ?? [],
      ...(dto.tagIds?.length
        ? { productTagLinks: { create: Array.from(new Set(dto.tagIds)).map((tagId) => ({ tagId })) } }
        : {}),
      salePrice: salePriceDecimal,
      purchasePrice: purchasePriceDecimal,
      currencyCode: currencyOf(dto.currencyCode),
      canBeSold: dto.canBeSold !== undefined ? dto.canBeSold : true,
      canBePurchased: dto.canBePurchased !== undefined ? dto.canBePurchased : true,
      isActive: true,
      createdById: userId,
    };

    let created: Awaited<ReturnType<ProductsRepository['create']>>;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        if (dto.barcode) await this.assertBarcodeFree(tx, companyId, dto.barcode);
        return this.productsRepo.create(createData, tx);
      });
    } catch (err) {
      throw this.uniqueConflictOf(err, dto.internalReference);
    }

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'PRODUCT_CREATED',
      entity: 'Product',
      entityId: created.id,
      payload: {
        name: created.name,
        sku: created.internalReference,
        productType: created.productType,
        salePrice: salePriceDecimal.toFixed(2),
        baseUomId: created.baseUomId,
      },
    });

    return this.findById(tenantId, companyId, created.id);
  }

  async update(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
    dto: UpdateProductDto,
  ): Promise<ProductDetailDto> {
    await this.assertModuleActive(tenantId);

    const existing = await this.productsRepo.findById(tenantId, companyId, id);

    if (!existing) {
      throw new NotFoundException('Product not found.');
    }

    if (dto.internalReference !== undefined && dto.internalReference !== existing.internalReference) {
      if (dto.internalReference !== null) {
        const dupSku = await this.productsRepo.findBySku(companyId, dto.internalReference, id);
        if (dupSku) {
          throw new BadRequestException(
            `SKU/reference "${dto.internalReference}" is already used by another product.`,
          );
        }
      }
    }

    if (dto.barcode !== undefined && dto.barcode !== existing.barcode) {
      if (dto.barcode !== null) {
        const dupBarcode = await this.productsRepo.findByBarcode(companyId, dto.barcode, id);
        if (dupBarcode) {
          throw new BadRequestException(`Barcode "${dto.barcode}" is already used by another product.`);
        }
        await this.assertBarcodeNotOnPackaging(companyId, dto.barcode);
      }
    }

    // A unit, tracking or type that changes under existing stock moves would change what those moves mean
    const structureChanges: string[] = [];
    if (dto.baseUomId !== undefined && dto.baseUomId !== existing.baseUomId) structureChanges.push('unit of measure');
    if (dto.trackingMethod !== undefined && dto.trackingMethod !== existing.trackingMethod) structureChanges.push('tracking');
    if (dto.productType !== undefined && dto.productType !== existing.productType) structureChanges.push('product type');
    // (the check itself runs with the update, under the stock lock: see below)

    if (dto.categoryId !== undefined && dto.categoryId !== null) {
      const category = await this.prisma.productCategory.findFirst({
        where: { id: dto.categoryId, tenantId, companyId },
      });
      if (!category) {
        throw new BadRequestException('Product category not found in the active company.');
      }
      if (dto.categoryId !== existing.categoryId) this.assertActiveReference(category, 'product category');
    }

    const targetBaseUomId = dto.baseUomId || existing.baseUomId;
    const targetPurchaseUomId =
      dto.purchaseUomId !== undefined ? dto.purchaseUomId : existing.purchaseUomId;

    const baseUom = await this.prisma.uom.findFirst({
      where: { id: targetBaseUomId, tenantId },
    });
    if (!baseUom) {
      throw new BadRequestException('Invalid base unit of measure.');
    }
    if (targetBaseUomId !== existing.baseUomId) this.assertActiveReference(baseUom, 'unit of measure');

    if (targetPurchaseUomId) {
      const purchaseUom = await this.prisma.uom.findFirst({
        where: { id: targetPurchaseUomId, tenantId },
      });
      if (!purchaseUom) {
        throw new BadRequestException('Invalid purchase unit of measure.');
      }
      if (targetPurchaseUomId !== existing.purchaseUomId) this.assertActiveReference(purchaseUom, 'unit of measure');
      if (purchaseUom.categoryId !== baseUom.categoryId) {
        throw new BadRequestException(
          'The purchase unit must be in the same UoM category as the base unit.',
        );
      }
    }

    const updateData: Prisma.ProductUpdateInput = {
      updatedById: userId,
    };

    if (dto.name !== undefined) updateData.name = dto.name;
    if (dto.internalReference !== undefined) updateData.internalReference = dto.internalReference;
    if (dto.barcode !== undefined) updateData.barcode = dto.barcode;
    if (dto.description !== undefined) updateData.description = dto.description;
    if (dto.productType !== undefined) updateData.productType = dto.productType;
    if (dto.purchasePolicy !== undefined) updateData.purchasePolicy = dto.purchasePolicy;
    if (dto.salesInvoicePolicy !== undefined) updateData.salesInvoicePolicy = dto.salesInvoicePolicy;
    if (dto.serviceTracking !== undefined) updateData.serviceTracking = dto.serviceTracking;
    if (dto.landedCostOk !== undefined) {
      updateData.landedCostOk = dto.landedCostOk;
      if (!dto.landedCostOk) updateData.landedCostSplitMethod = null;
    }
    if (dto.landedCostSplitMethod !== undefined && dto.landedCostOk !== false) updateData.landedCostSplitMethod = dto.landedCostSplitMethod;
    if (dto.weight !== undefined) updateData.weight = dto.weight;
    if (dto.volume !== undefined) updateData.volume = dto.volume;
    if (dto.trackingMethod !== undefined) updateData.trackingMethod = dto.trackingMethod;
    if (dto.useExpirationDate !== undefined) updateData.useExpirationDate = dto.useExpirationDate;
    if (dto.expirationTimeDays !== undefined) updateData.expirationTimeDays = dto.expirationTimeDays;
    if (dto.useTimeDays !== undefined) updateData.useTimeDays = dto.useTimeDays;
    if (dto.removalTimeDays !== undefined) updateData.removalTimeDays = dto.removalTimeDays;
    if (dto.alertTimeDays !== undefined) updateData.alertTimeDays = dto.alertTimeDays;
    if (dto.responsibleId !== undefined) {
      if (dto.responsibleId !== existing.responsibleId) await assertCompanyUser(this.prisma, tenantId, companyId, dto.responsibleId, 'The responsible');
      updateData.responsible = dto.responsibleId ? { connect: { id: dto.responsibleId } } : { disconnect: true };
    }
    if (dto.customerLeadDays !== undefined) updateData.customerLeadDays = dto.customerLeadDays;
    if (dto.isDropship !== undefined) updateData.isDropship = dto.isDropship;
    if (dto.receiptNote !== undefined) updateData.receiptNote = dto.receiptNote || null;
    if (dto.deliveryNote !== undefined) updateData.deliveryNote = dto.deliveryNote || null;
    if (dto.transferNote !== undefined) updateData.transferNote = dto.transferNote || null;
    if (dto.categoryId !== undefined) {
      updateData.category = dto.categoryId ? { connect: { id: dto.categoryId } } : { disconnect: true };
    }
    if (dto.baseUomId !== undefined) {
      updateData.baseUom = { connect: { id: dto.baseUomId } };
    }
    if (dto.purchaseUomId !== undefined) {
      updateData.purchaseUom = dto.purchaseUomId
        ? { connect: { id: dto.purchaseUomId } }
        : { disconnect: true };
    }
    if (dto.salePrice !== undefined) {
      updateData.salePrice = new Prisma.Decimal(dto.salePrice);
    }
    if (dto.saleTaxCodeId !== undefined) {
      await this.taxes.assertDefaultCode(tenantId, companyId, dto.saleTaxCodeId, 'SALE');
      updateData.saleTaxCode = dto.saleTaxCodeId ? { connect: { id: dto.saleTaxCodeId } } : { disconnect: true };
    }
    if (dto.purchaseTaxCodeId !== undefined) {
      await this.taxes.assertDefaultCode(tenantId, companyId, dto.purchaseTaxCodeId, 'PURCHASE');
      updateData.purchaseTaxCode = dto.purchaseTaxCodeId ? { connect: { id: dto.purchaseTaxCodeId } } : { disconnect: true };
    }
    if (dto.avataxCategoryId !== undefined) {
      updateData.avataxCategory = dto.avataxCategoryId ? { connect: { id: dto.avataxCategoryId } } : { disconnect: true };
    }
    if (dto.invoiceMailTemplateId !== undefined) {
      updateData.invoiceMailTemplate = dto.invoiceMailTemplateId ? { connect: { id: dto.invoiceMailTemplateId } } : { disconnect: true };
    }
    if (dto.isFavorite !== undefined) updateData.isFavorite = dto.isFavorite;
    if (dto.quotationDescription !== undefined) updateData.quotationDescription = dto.quotationDescription;
    if (dto.saleWarning !== undefined) updateData.saleWarning = dto.saleWarning;
    if (dto.descriptionPurchase !== undefined) updateData.descriptionPurchase = dto.descriptionPurchase;
    if (dto.purchaseWarning !== undefined) updateData.purchaseWarning = dto.purchaseWarning;
    if (dto.optionalProductIds !== undefined) updateData.optionalProductIds = dto.optionalProductIds;
    if (dto.comboIds !== undefined) updateData.comboIds = dto.comboIds;
    if (dto.tagIds !== undefined) {
      const uniqueTagIds = Array.from(new Set(dto.tagIds));
      updateData.productTagLinks = {
        deleteMany: {},
        create: uniqueTagIds.map((tagId) => ({ tagId })),
      };
    }
    if (dto.purchasePrice !== undefined) {
      updateData.purchasePrice = new Prisma.Decimal(dto.purchasePrice);
    }
    if (dto.currencyCode !== undefined) updateData.currencyCode = currencyOf(dto.currencyCode);
    if (dto.canBeSold !== undefined) updateData.canBeSold = dto.canBeSold;
    if (dto.canBePurchased !== undefined) updateData.canBePurchased = dto.canBePurchased;

    // Archiving and restoring go through their own routes (products.archive); isActive is not an edit field

    // A new standard price or category changes what the stock on hand is worth: the revaluation happens in the same transaction
    const costChanged =
      (dto.purchasePrice !== undefined && !new Prisma.Decimal(dto.purchasePrice).eq(existing.purchasePrice)) ||
      (dto.categoryId !== undefined && (dto.categoryId ?? null) !== (existing.categoryId ?? null));
    const barcodeChanged = typeof dto.barcode === 'string' && dto.barcode !== existing.barcode;
    const loadedAt = dto.updatedAt ? new Date(dto.updatedAt) : undefined;
    try {
      if (costChanged || structureChanges.length > 0 || barcodeChanged) {
        await this.prisma.$transaction(async (tx) => {
          if (costChanged || structureChanges.length > 0) {
            // the stock lock before the product row: a stock posting holds that lock and then updates this row, the revaluation the hook runs
            // takes the same lock, so every path locks in the same order
            await lockStockOfProducts(tx, companyId, [id]);
          }
          // A unit, tracking or type that changes under existing stock moves would change what those moves mean. The check runs under the
          // stock lock and in the transaction of the update: a posting that validates meanwhile waits for it (or is seen by it) instead of
          // slipping in between the check and the write.
          if (structureChanges.length > 0) {
            await this.hooks.run('product.before-structure-change', tx, { tenantId, companyId, productId: id, changes: structureChanges });
          }
          // the barcode lock after the stock lock (see lockBarcode)
          if (barcodeChanged) await this.assertBarcodeFree(tx, companyId, dto.barcode as string, id);
          await tx.product.update({ where: { id, updatedAt: loadedAt }, data: updateData });
          if (costChanged) {
            await this.hooks.run('product.cost-changed', tx, {
              tenantId,
              companyId,
              productId: id,
              userId,
              previousPurchasePrice: existing.purchasePrice.toString(),
              previousCategoryId: existing.categoryId ?? null,
            });
          }
        }, { timeout: 30000, maxWait: 10000 });
      } else {
        await this.productsRepo.update(id, updateData, undefined, loadedAt);
      }
    } catch (err) {
      if (loadedAt && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
        throw new ConflictException('This product was changed by someone else since you opened it. Reload and try again');
      }
      throw this.uniqueConflictOf(err, typeof dto.internalReference === 'string' ? dto.internalReference : null);
    }

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'PRODUCT_UPDATED',
      entity: 'Product',
      entityId: id,
      // The prices drive the stock valuation and the documents: the value they replaced is kept next to the new one
      payload: { ...dto, changes: changesOf(existing as unknown as Record<string, unknown>, dto as unknown as Record<string, unknown>, ['name', 'salePrice', 'purchasePrice', 'categoryId', 'baseUomId', 'trackingMethod', 'productType', 'canBeSold', 'canBePurchased', 'purchasePolicy', 'salesInvoicePolicy']) },
    });

    return this.findById(tenantId, companyId, id);
  }

  async archive(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ): Promise<{ success: boolean; message: string }> {
    await this.assertModuleActive(tenantId);

    const product = await this.productsRepo.findById(tenantId, companyId, id);

    if (!product) {
      throw new NotFoundException('Product not found.');
    }

    await this.prisma.$transaction(async (tx) => {
      await this.hooks.run('product.before-archive', tx, { tenantId, companyId, productId: id });
      await tx.product.update({
        where: { id },
        data: { isActive: false, updatedById: userId },
      });
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'PRODUCT_ARCHIVED',
      entity: 'Product',
      entityId: id,
      payload: { name: product.name, sku: product.internalReference },
    });

    return {
      success: true,
      message: `Product "${product.name}" archived.`,
    };
  }

  async restore(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ): Promise<{ success: boolean; message: string }> {
    await this.assertModuleActive(tenantId);

    const product = await this.productsRepo.findById(tenantId, companyId, id);

    if (!product) {
      throw new NotFoundException('Product not found.');
    }

    await this.productsRepo.setActiveState(id, true, userId);

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'PRODUCT_RESTORED',
      entity: 'Product',
      entityId: id,
      payload: { name: product.name, sku: product.internalReference },
    });

    return {
      success: true,
      message: `Product "${product.name}" restored.`,
    };
  }

  /**
   * Duplicate product (Odoo 19 ProductTemplate.copy() semantics: clears unique SKU & barcode).
   */
  async duplicate(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ): Promise<ProductDetailDto> {
    await this.assertModuleActive(tenantId);

    const source = await this.productsRepo.findById(tenantId, companyId, id);
    if (!source) {
      throw new NotFoundException('Product not found.');
    }

    const copySuffix = ' (Copy)';
    const baseCopyName =
      source.name.length + copySuffix.length > PRODUCT_NAME_MAX
        ? source.name.slice(0, PRODUCT_NAME_MAX - copySuffix.length).trimEnd()
        : source.name;

    const created = await this.productsRepo.create({
      tenant: { connect: { id: tenantId } },
      company: { connect: { id: companyId } },
      name: `${baseCopyName}${copySuffix}`,
      internalReference: null,
      barcode: null,
      description: source.description,
      productType: source.productType,
      purchasePolicy: source.purchasePolicy,
      salesInvoicePolicy: source.salesInvoicePolicy,
      landedCostOk: source.landedCostOk,
      landedCostSplitMethod: source.landedCostSplitMethod,
      weight: source.weight,
      volume: source.volume,
      trackingMethod: source.trackingMethod,
      useExpirationDate: source.useExpirationDate,
      expirationTimeDays: source.expirationTimeDays,
      useTimeDays: source.useTimeDays,
      removalTimeDays: source.removalTimeDays,
      alertTimeDays: source.alertTimeDays,
      responsible: source.responsibleId ? { connect: { id: source.responsibleId } } : undefined,
      customerLeadDays: source.customerLeadDays,
      isDropship: source.isDropship,
      receiptNote: source.receiptNote,
      deliveryNote: source.deliveryNote,
      transferNote: source.transferNote,
      category: source.categoryId ? { connect: { id: source.categoryId } } : undefined,
      baseUom: { connect: { id: source.baseUomId } },
      purchaseUom: source.purchaseUomId ? { connect: { id: source.purchaseUomId } } : undefined,
      saleTaxCode: source.saleTaxCodeId ? { connect: { id: source.saleTaxCodeId } } : undefined,
      purchaseTaxCode: source.purchaseTaxCodeId ? { connect: { id: source.purchaseTaxCodeId } } : undefined,
      salePrice: source.salePrice,
      purchasePrice: source.purchasePrice,
      currencyCode: source.currencyCode,
      canBeSold: source.canBeSold,
      canBePurchased: source.canBePurchased,
      isActive: true,
      createdById: userId,
    });
    const routes = await this.prisma.stockRouteUse.findMany({ where: { companyId, productId: id }, select: { routeId: true } });
    if (routes.length) await this.prisma.stockRouteUse.createMany({ data: routes.map((r) => ({ ...r, companyId, productId: created.id })) });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'PRODUCT_DUPLICATED',
      entity: 'Product',
      entityId: created.id,
      payload: { sourceId: source.id, name: created.name },
    });

    return this.findById(tenantId, companyId, created.id);
  }

  /**
   * Permanently delete an unused product (Odoo 19 unlink guard: refuses if referenced by orders, stock, or invoices).
   */
  async remove(
    tenantId: string,
    companyId: string,
    userId: string,
    id: string,
  ): Promise<{ success: boolean; message: string }> {
    await this.assertModuleActive(tenantId);

    const product = await this.productsRepo.findById(tenantId, companyId, id);
    if (!product) {
      throw new NotFoundException('Product not found.');
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        await this.hooks.run('product.before-delete', tx, { tenantId, companyId, productId: id });
        await tx.product.delete({ where: { id } });
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
        throw new BadRequestException(
          `Product "${product.name}" is referenced by existing records and cannot be deleted. Archive it instead.`,
        );
      }
      throw err;
    }

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'PRODUCT_DELETED',
      entity: 'Product',
      entityId: id,
      payload: { name: product.name, sku: product.internalReference },
    });

    return {
      success: true,
      message: `Product "${product.name}" deleted.`,
    };
  }

  async getImage(tenantId: string, companyId: string, id: string) {
    await this.assertModuleActive(tenantId);
    const product = await this.prisma.product.findFirst({
      where: { id, tenantId, companyId },
      select: { id: true, image: true },
    });
    if (!product || !product.image) throw new NotFoundException('Product image not found');
    return product.image;
  }

  async setImage(tenantId: string, companyId: string, id: string, body: unknown, userId: string) {
    await this.assertModuleActive(tenantId);
    const product = await this.prisma.product.findFirst({
      where: { id, tenantId, companyId },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Product not found');
    const { mimeType, data } = await readImageUpload(body, 'product image');

    const image = await this.prisma.productImage.upsert({
      where: { productId: id },
      create: { productId: id, tenantId, mimeType, data },
      update: { mimeType, data },
      select: { updatedAt: true },
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'PRODUCT_IMAGE_UPDATED',
      entity: 'Product',
      entityId: id,
      payload: { mimeType, bytes: data.length },
    });
    return { imageUpdatedAt: image.updatedAt.toISOString() };
  }

  async removeImage(tenantId: string, companyId: string, id: string, userId: string) {
    await this.assertModuleActive(tenantId);
    const product = await this.prisma.product.findFirst({
      where: { id, tenantId, companyId },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Product not found');
    const { count } = await this.prisma.productImage.deleteMany({ where: { productId: id, tenantId } });
    if (count) {
      await this.audit.log({
        tenantId,
        companyId,
        userId,
        action: 'PRODUCT_IMAGE_REMOVED',
        entity: 'Product',
        entityId: id,
      });
    }
    return { imageUpdatedAt: null };
  }
}
