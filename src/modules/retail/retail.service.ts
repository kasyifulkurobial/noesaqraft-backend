import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ResolvedPriceDto, RetailCatalogItemDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { type ModuleActor } from '../../core/modules/module-active.guard';
import { StockLedgerRepository } from '../inventory/stock-ledger.repository';
import { ProductPriceListsService } from '../products/product-price-lists.service';
import { variantValues } from '../products/product-variants.service';
import { RetailCatalogQueryDto } from './dto/retail.dto';

export const RETAIL_MODULE_ID = 'retail';

/**
 * Retail store catalog and barcode lookup; pricelist CRUD and resolution live in ProductPriceListsService.
 */
@Injectable()
export class RetailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly priceListsService: ProductPriceListsService,
    private readonly stock: StockLedgerRepository,
  ) {}

  async catalog(actor: ModuleActor, q: RetailCatalogQueryDto): Promise<RetailCatalogItemDto[]> {
    const term = q.search?.trim();
    const products = await this.prisma.product.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        isActive: true,
        canBeSold: true,
        ...(q.templateId ? { templateId: q.templateId } : {}),
        ...(term ? { OR: [{ name: { contains: term, mode: 'insensitive' } }, { internalReference: { contains: term, mode: 'insensitive' } }, { barcode: term }] } : {}),
      },
      include: {
        category: { select: { name: true } },
        template: { select: { name: true } },
        variantValues: { include: { attributeValue: { include: { attribute: { select: { id: true, name: true, sequence: true } } } } } },
      },
      orderBy: [{ name: 'asc' }],
      take: 100,
    });
    return this.toCatalog(actor, products, q.registerId ?? null);
  }

  async lookup(actor: ModuleActor, code: string, registerId: string | null): Promise<RetailCatalogItemDto> {
    const value = code.trim();
    const matches = await this.prisma.product.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, OR: [{ barcode: value }, { internalReference: value }] },
      include: {
        category: { select: { name: true } },
        template: { select: { name: true } },
        variantValues: { include: { attributeValue: { include: { attribute: { select: { id: true, name: true, sequence: true } } } } } },
      },
      take: 2,
    });
    if (matches.length === 0) throw new NotFoundException(`No product with barcode/SKU "${value}"`);
    if (matches.length > 1) throw new ConflictException(`Code "${value}" matches more than one product`);
    return (await this.toCatalog(actor, matches, registerId))[0]!;
  }

  async pricePreview(actor: ModuleActor, productId: string, registerId: string | null): Promise<ResolvedPriceDto> {
    const p = await this.prisma.product.findFirst({ where: { id: productId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true, salePrice: true } });
    if (!p) throw new NotFoundException('Product not found');
    const r = (await this.priceListsService.resolve(this.prisma, { tenantId: actor.tenantId, companyId: actor.companyId, registerId, productIds: [p.id], at: new Date() })).get(p.id);
    return { productId: p.id, basePrice: p.salePrice.toFixed(2), price: (r?.price ?? p.salePrice).toFixed(2), priceListId: r?.priceListId ?? null, priceListName: r?.priceListName ?? null, rule: r?.rule ?? 'MASTER' };
  }

  private async toCatalog(
    actor: ModuleActor,
    products: Array<Prisma.ProductGetPayload<{ include: { category: { select: { name: true } }; template: { select: { name: true } }; variantValues: { include: { attributeValue: { include: { attribute: { select: { id: true; name: true; sequence: true } } } } } } } }>>,
    registerId: string | null,
  ): Promise<RetailCatalogItemDto[]> {
    const ids = products.map((p) => p.id);
    const [prices, onHand] = await Promise.all([
      this.priceListsService.resolve(this.prisma, { tenantId: actor.tenantId, companyId: actor.companyId, registerId, productIds: ids, at: new Date() }),
      this.stock.onHandTotals(this.prisma, actor.companyId, products.filter((p) => p.productType === 'GOODS').map((p) => p.id)),
    ]);
    return products.map((p) => {
      const r = prices.get(p.id);
      const values = variantValues(p);
      return {
        productId: p.id,
        name: p.name,
        sku: p.internalReference,
        barcode: p.barcode,
        templateId: p.templateId,
        templateName: p.template?.name ?? null,
        variantLabel: values.length ? values.map((v) => v.valueName).join(' / ') : null,
        categoryName: p.category?.name ?? null,
        basePrice: p.salePrice.toFixed(2),
        price: (r?.price ?? p.salePrice).toFixed(2),
        priceListName: r?.priceListName ?? null,
        onHand: p.productType === 'GOODS' ? (onHand.get(p.id) ?? new Prisma.Decimal(0)).toFixed(4) : null,
      };
    });
  }
}
