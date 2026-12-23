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
  CreateProductTagInput,
  ProductTagDto,
  UpdateProductTagInput,
} from '@nusa-erp/core-manifest';

const TAG_INCLUDE = {
  company: { select: { name: true } },
  templateLinks: { select: { templateId: true } },
  productLinks: { select: { productId: true } },
};

function uniqueIds(values?: string[] | null): string[] {
  if (!values) return [];
  return Array.from(new Set(values.filter(Boolean)));
}

/**
 * Product Tags (`product.tag`): lives in Products so Sales, Purchase, POS, and Inventory share it independently.
 */
@Injectable()
export class ProductTagsService {
  constructor(private readonly prisma: PrismaService) {}

  private toDto(t: any): ProductTagDto {
    const tplIds = (t.templateLinks ?? []).map((x: any) => x.templateId);
    const prodIds = (t.productLinks ?? []).map((x: any) => x.productId);
    return {
      id: t.id,
      companyId: t.companyId ?? null,
      companyName: t.company?.name ?? null,
      name: t.name,
      sequence: t.sequence,
      color: t.color,
      visibleToCustomers: Boolean(t.visibleToCustomers),
      productTemplateIds: tplIds,
      productIds: prodIds,
      productsCount: tplIds.length + prodIds.length,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    };
  }

  private async assertNameFree(tx: Prisma.TransactionClient, tenantId: string, name: string, exceptId?: string) {
    await lockNames(tx, 'product-tag', tenantId);
    const clash = await tx.productTag.findFirst({
      where: {
        tenantId,
        name: sameName(name),
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) {
      throw new ConflictException(`Product tag "${name}" already exists`);
    }
  }

  private async assertProductRefsOwned(
    tx: Prisma.TransactionClient,
    actor: Pick<ModuleActor, 'tenantId'>,
    templateIds: string[],
    productIds: string[],
  ) {
    if (templateIds.length) {
      const found = await tx.productTemplate.findMany({
        where: { id: { in: templateIds }, tenantId: actor.tenantId },
        select: { id: true },
      });
      if (found.length !== templateIds.length) {
        throw new BadRequestException('One or more selected product templates do not exist');
      }
    }
    if (productIds.length) {
      const found = await tx.product.findMany({
        where: { id: { in: productIds }, tenantId: actor.tenantId },
        select: { id: true },
      });
      if (found.length !== productIds.length) {
        throw new BadRequestException('One or more selected products do not exist');
      }
    }
  }

  async list(actor: Pick<ModuleActor, 'tenantId' | 'companyId'>): Promise<ProductTagDto[]> {
    const rows = await this.prisma.productTag.findMany({
      where: {
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
      include: TAG_INCLUDE,
    });
    return rows.map((r) => this.toDto(r));
  }

  async getById(actor: Pick<ModuleActor, 'tenantId' | 'companyId'>, id: string): Promise<ProductTagDto> {
    const tag = await this.prisma.productTag.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      include: TAG_INCLUDE,
    });
    if (!tag) throw new NotFoundException('Product tag not found');
    return this.toDto(tag);
  }

  async create(actor: Pick<ModuleActor, 'tenantId' | 'companyId'>, dto: CreateProductTagInput): Promise<ProductTagDto> {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Tag name is required');
    const templateIds = uniqueIds(dto.productTemplateIds);
    const productIds = uniqueIds(dto.productIds);

    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertNameFree(tx, actor.tenantId, name);
      await this.assertProductRefsOwned(tx, actor, templateIds, productIds);

      return tx.productTag.create({
        data: {
          tenantId: actor.tenantId,
          companyId: null,
          name,
          sequence: dto.sequence ?? 10,
          color: dto.color?.trim() || '#1664C0',
          visibleToCustomers: dto.visibleToCustomers ?? true,
          templateLinks: templateIds.length ? { create: templateIds.map((templateId) => ({ templateId })) } : undefined,
          productLinks: productIds.length ? { create: productIds.map((productId) => ({ productId })) } : undefined,
        },
        include: TAG_INCLUDE,
      });
    });

    return this.toDto(created);
  }

  async update(actor: Pick<ModuleActor, 'tenantId' | 'companyId'>, id: string, dto: UpdateProductTagInput): Promise<ProductTagDto> {
    const existing = await this.prisma.productTag.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Product tag not found');

    const templateIds = dto.productTemplateIds !== undefined ? uniqueIds(dto.productTemplateIds) : undefined;
    const productIds = dto.productIds !== undefined ? uniqueIds(dto.productIds) : undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.name !== undefined) {
        const clean = dto.name.trim();
        if (!clean) throw new BadRequestException('Tag name is required');
        await this.assertNameFree(tx, actor.tenantId, clean, id);
      }
      await this.assertProductRefsOwned(tx, actor, templateIds ?? [], productIds ?? []);

      if (templateIds !== undefined) {
        await tx.productTagTemplateLink.deleteMany({ where: { tagId: id } });
      }
      if (productIds !== undefined) {
        await tx.productTagVariantLink.deleteMany({ where: { tagId: id } });
      }

      return tx.productTag.update({
        where: { id },
        data: {
          name: dto.name !== undefined ? dto.name.trim() : undefined,
          sequence: dto.sequence,
          color: dto.color?.trim(),
          visibleToCustomers: dto.visibleToCustomers,
          templateLinks: templateIds?.length ? { create: templateIds.map((templateId) => ({ templateId })) } : undefined,
          productLinks: productIds?.length ? { create: productIds.map((productId) => ({ productId })) } : undefined,
        },
        include: TAG_INCLUDE,
      });
    });

    return this.toDto(updated);
  }

  async delete(actor: Pick<ModuleActor, 'tenantId' | 'companyId'>, id: string): Promise<{ success: boolean; id: string }> {
    const existing = await this.prisma.productTag.findFirst({
      where: {
        id,
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Product tag not found');
    await this.prisma.productTag.delete({ where: { id } });
    return { success: true, id };
  }
}
