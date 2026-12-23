import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { lockNames, sameName } from '../../common/unique-name';
import type { ModuleActor } from '../../core/modules/module-active.guard';
import type {
  CreateProductComboInput,
  ProductComboDto,
  UpdateProductComboInput,
} from '@nusa-erp/core-manifest';

const COMBO_INCLUDE = {
  company: { select: { name: true } },
  items: {
    orderBy: [{ sequence: 'asc' as const }, { id: 'asc' as const }],
    include: {
      product: { select: { id: true, name: true, internalReference: true, salePrice: true } },
    },
  },
};

/**
 * Product Combo Choices (`product.combo`): lives in Products so Sales and POS share combo options independently.
 */
@Injectable()
export class ProductCombosService {
  constructor(private readonly prisma: PrismaService) {}

  private toDto(c: any): ProductComboDto {
    const items = (c.items ?? []).map((item: any) => ({
      id: item.id,
      comboId: item.comboId,
      sequence: item.sequence,
      productId: item.productId,
      productName: item.product?.name ?? null,
      productSku: item.product?.internalReference ?? null,
      originalPrice: item.product?.salePrice?.toString() ?? '0.00',
      extraPrice: item.extraPrice.toString(),
    }));
    const basePrice =
      items.length > 0
        ? Math.min(...items.map((x: any) => Number(x.originalPrice) || 0)).toFixed(2)
        : '0.00';

    return {
      id: c.id,
      companyId: c.companyId ?? null,
      companyName: c.company?.name ?? null,
      name: c.name,
      sequence: c.sequence,
      isActive: c.isActive,
      basePrice,
      comboItemCount: items.length,
      items,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    };
  }

  private assertItemsValid(items?: Array<{ productId: string }>) {
    if (!items || items.length === 0) {
      throw new BadRequestException('A combo choice must contain at least 1 product');
    }
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(item.productId)) {
        throw new BadRequestException("A combo choice can't contain duplicate products");
      }
      seen.add(item.productId);
    }
  }

  private async assertProductsOwned(tx: Prisma.TransactionClient, tenantId: string, productIds: string[]) {
    const found = await tx.product.findMany({
      where: { id: { in: productIds }, tenantId, isActive: true },
      select: { id: true },
    });
    if (found.length !== productIds.length) {
      throw new BadRequestException('One or more selected products are invalid or inactive');
    }
  }

  private async assertCompanyOwned(tx: Prisma.TransactionClient, tenantId: string, companyId?: string | null) {
    if (!companyId) return;
    const company = await tx.company.findFirst({
      where: { id: companyId, tenantId },
      select: { id: true },
    });
    if (!company) throw new BadRequestException('Selected company does not belong to your tenant');
  }

  private async assertNameFree(tx: Prisma.TransactionClient, tenantId: string, name: string, exceptId?: string) {
    await lockNames(tx, 'product-combo', tenantId);
    const clash = await tx.productCombo.findFirst({
      where: {
        tenantId,
        name: sameName(name),
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw new ConflictException(`Combo choice "${name}" already exists`);
  }

  async list(actor: Pick<ModuleActor, 'tenantId' | 'companyId'>): Promise<ProductComboDto[]> {
    const rows = await this.prisma.productCombo.findMany({
      where: {
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
      include: COMBO_INCLUDE,
    });
    return rows.map((r) => this.toDto(r));
  }

  async getById(actor: Pick<ModuleActor, 'tenantId' | 'companyId'>, id: string): Promise<ProductComboDto> {
    const combo = await this.prisma.productCombo.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      include: COMBO_INCLUDE,
    });
    if (!combo) throw new NotFoundException('Combo choice not found');
    return this.toDto(combo);
  }

  async create(actor: Pick<ModuleActor, 'tenantId' | 'companyId'>, dto: CreateProductComboInput): Promise<ProductComboDto> {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Combo choice name is required');
    this.assertItemsValid(dto.items);
    const resolvedCompanyId = dto.companyId === undefined ? actor.companyId : dto.companyId;

    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertCompanyOwned(tx, actor.tenantId, resolvedCompanyId);
      await this.assertNameFree(tx, actor.tenantId, name);
      await this.assertProductsOwned(tx, actor.tenantId, dto.items.map((i) => i.productId));

      return tx.productCombo.create({
        data: {
          tenantId: actor.tenantId,
          companyId: resolvedCompanyId,
          name,
          sequence: dto.sequence ?? 10,
          isActive: dto.isActive ?? true,
          items: {
            create: dto.items.map((item, idx) => ({
              tenantId: actor.tenantId,
              sequence: item.sequence ?? (idx + 1) * 10,
              productId: item.productId,
              extraPrice: item.extraPrice ?? 0,
            })),
          },
        },
        include: COMBO_INCLUDE,
      });
    });

    return this.toDto(created);
  }

  async update(actor: Pick<ModuleActor, 'tenantId' | 'companyId'>, id: string, dto: UpdateProductComboInput): Promise<ProductComboDto> {
    const existing = await this.prisma.productCombo.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Combo choice not found');
    if (dto.items !== undefined) this.assertItemsValid(dto.items);

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.companyId !== undefined) {
        await this.assertCompanyOwned(tx, actor.tenantId, dto.companyId);
      }
      if (dto.name !== undefined) {
        const clean = dto.name.trim();
        if (!clean) throw new BadRequestException('Combo choice name is required');
        await this.assertNameFree(tx, actor.tenantId, clean, id);
      }
      if (dto.items !== undefined) {
        await this.assertProductsOwned(tx, actor.tenantId, dto.items.map((i) => i.productId));
        await tx.productComboItem.deleteMany({ where: { comboId: id } });
      }

      return tx.productCombo.update({
        where: { id },
        data: {
          name: dto.name !== undefined ? dto.name.trim() : undefined,
          companyId: dto.companyId,
          sequence: dto.sequence,
          isActive: dto.isActive,
          items:
            dto.items !== undefined
              ? {
                  create: dto.items.map((item, idx) => ({
                    tenantId: actor.tenantId,
                    sequence: item.sequence ?? (idx + 1) * 10,
                    productId: item.productId,
                    extraPrice: item.extraPrice ?? 0,
                  })),
                }
              : undefined,
        },
        include: COMBO_INCLUDE,
      });
    });

    return this.toDto(updated);
  }

  async delete(actor: Pick<ModuleActor, 'tenantId' | 'companyId'>, id: string): Promise<{ success: boolean; id: string }> {
    const existing = await this.prisma.productCombo.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Combo choice not found');
    await this.prisma.productCombo.delete({ where: { id } });
    return { success: true, id };
  }
}
