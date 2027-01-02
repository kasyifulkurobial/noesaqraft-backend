import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { StorageCategoryDto } from '@nusa-erp/core-manifest';
import { IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import type { InventoryActor } from './stock-operations.service';

export class StorageCapacityDto {
  @IsUUID('all', { message: 'Invalid product ID' })
  productId: string;

  /** In the base unit of the product */
  @IsNumber({ maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false })
  @Min(0.0001, { message: 'The capacity must be greater than 0' })
  quantity: number;
}

export class PackageCapacityDto {
  @IsUUID('all', { message: 'Invalid package type ID' })
  packageTypeId: string;

  @IsInt({ message: 'Count the packages in whole numbers' })
  @Min(1, { message: 'The capacity must be greater than 0' })
  @Max(99999999)
  quantity: number;
}

export class SaveStorageCategoryDto {
  @IsNotEmpty({ message: 'The name is required' })
  @IsString()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsIn(['EMPTY', 'SAME', 'MIXED'])
  allowNewProduct?: 'EMPTY' | 'SAME' | 'MIXED';

  /** Kilograms, all products together; null = no limit */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false })
  @Min(0.0001, { message: 'The maximum weight must be greater than 0' })
  @Max(99999999999, { message: 'The maximum weight is too large' })
  maxWeight?: number | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StorageCapacityDto)
  capacities?: StorageCapacityDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PackageCapacityDto)
  packageCapacities?: PackageCapacityDto[];
}

/**
 * Storage categories (Odoo stock.storage.category): a location with one holds at most the capacity of each product and package type, and
 * "allow new product" says whether another product may be put where something is already stored. Putaway rules respect both.
 */
@Injectable()
export class StorageCategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(actor: InventoryActor, includeInactive = false): Promise<StorageCategoryDto[]> {
    const rows = await this.prisma.storageCategory.findMany({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: { name: 'asc' },
    });
    return this.toDtos(actor, rows);
  }

  async get(actor: InventoryActor, id: string): Promise<StorageCategoryDto> {
    const row = await this.prisma.storageCategory.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!row) throw new NotFoundException('Storage category not found');
    return (await this.toDtos(actor, [row]))[0]!;
  }

  async create(actor: InventoryActor, dto: SaveStorageCategoryDto): Promise<StorageCategoryDto> {
    const capacities = [...(await this.checkedCapacities(actor, dto.capacities ?? [])), ...(await this.checkedPackageCapacities(actor, dto.packageCapacities ?? []))];
    const id = await this.prisma.$transaction(async (tx) => {
      try {
        const row = await tx.storageCategory.create({
          data: { tenantId: actor.tenantId, companyId: actor.companyId, name: dto.name.trim(), allowNewProduct: dto.allowNewProduct ?? 'MIXED', maxWeight: dto.maxWeight ?? null, isActive: dto.isActive ?? true },
        });
        if (capacities.length > 0) await tx.storageCapacity.createMany({ data: capacities.map((c) => ({ tenantId: actor.tenantId, companyId: actor.companyId, storageCategoryId: row.id, ...c })) });
        return row.id;
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(`A storage category named "${dto.name.trim()}" already exists`);
        throw err;
      }
    });
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'inventory.storage_category.created', entity: 'StorageCategory', entityId: id, payload: { name: dto.name.trim() } });
    return this.get(actor, id);
  }

  async update(actor: InventoryActor, id: string, dto: SaveStorageCategoryDto): Promise<StorageCategoryDto> {
    const existing = await this.prisma.storageCategory.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
    if (!existing) throw new NotFoundException('Storage category not found');
    // What is not sent stays as it is
    const capacities = dto.capacities ? await this.checkedCapacities(actor, dto.capacities) : null;
    const packages = dto.packageCapacities ? await this.checkedPackageCapacities(actor, dto.packageCapacities) : null;
    await this.prisma.$transaction(async (tx) => {
      try {
        await tx.storageCategory.update({ where: { id }, data: { name: dto.name.trim(), allowNewProduct: dto.allowNewProduct, maxWeight: dto.maxWeight, isActive: dto.isActive } });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(`A storage category named "${dto.name.trim()}" already exists`);
        throw err;
      }
      if (capacities) await tx.storageCapacity.deleteMany({ where: { storageCategoryId: id, productId: { not: null } } });
      if (packages) await tx.storageCapacity.deleteMany({ where: { storageCategoryId: id, packageTypeId: { not: null } } });
      await tx.storageCapacity.createMany({ data: [...(capacities ?? []), ...(packages ?? [])].map((c) => ({ tenantId: actor.tenantId, companyId: actor.companyId, storageCategoryId: id, ...c })) });
    });
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'inventory.storage_category.updated', entity: 'StorageCategory', entityId: id, payload: { name: dto.name } });
    return this.get(actor, id);
  }

  async remove(actor: InventoryActor, id: string): Promise<{ deleted: true }> {
    const existing = await this.prisma.storageCategory.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
    if (!existing) throw new NotFoundException('Storage category not found');
    if ((await this.prisma.stockLocation.count({ where: { companyId: actor.companyId, storageCategoryId: id } })) > 0) {
      throw new BadRequestException('Locations still use this storage category: archive it instead');
    }
    if ((await this.prisma.putawayRule.count({ where: { companyId: actor.companyId, storageCategoryId: id } })) > 0) {
      throw new BadRequestException('Putaway rules still use this storage category: archive it instead');
    }
    await this.prisma.$transaction([this.prisma.storageCapacity.deleteMany({ where: { storageCategoryId: id } }), this.prisma.storageCategory.delete({ where: { id } })]);
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'inventory.storage_category.deleted', entity: 'StorageCategory', entityId: id, payload: {} });
    return { deleted: true };
  }

  private async checkedCapacities(actor: InventoryActor, capacities: StorageCapacityDto[]): Promise<Array<{ productId: string; quantity: Prisma.Decimal }>> {
    const ids = capacities.map((c) => c.productId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('A product appears twice in the capacities');
    if (ids.length > 0) {
      const found = await this.prisma.product.count({ where: { id: { in: ids }, tenantId: actor.tenantId, companyId: actor.companyId, productType: 'GOODS' } });
      if (found !== ids.length) throw new BadRequestException('A capacity names a product that was not found or has no stock');
    }
    return capacities.map((c) => ({ productId: c.productId, quantity: new Prisma.Decimal(c.quantity) }));
  }

  private async checkedPackageCapacities(actor: InventoryActor, capacities: PackageCapacityDto[]): Promise<Array<{ packageTypeId: string; quantity: Prisma.Decimal }>> {
    const ids = capacities.map((c) => c.packageTypeId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('A package type appears twice in the capacities');
    if (ids.length > 0 && (await this.prisma.packageType.count({ where: { id: { in: ids }, tenantId: actor.tenantId, companyId: actor.companyId } })) !== ids.length) throw new BadRequestException('Package type not found');
    return capacities.map((c) => ({ packageTypeId: c.packageTypeId, quantity: new Prisma.Decimal(c.quantity) }));
  }

  private async toDtos(actor: InventoryActor, rows: Prisma.StorageCategoryGetPayload<object>[]): Promise<StorageCategoryDto[]> {
    const ids = rows.map((r) => r.id);
    const [capacities, locations] = await Promise.all([
      this.prisma.storageCapacity.findMany({ where: { storageCategoryId: { in: ids } } }),
      this.prisma.stockLocation.groupBy({ by: ['storageCategoryId'], where: { companyId: actor.companyId, storageCategoryId: { in: ids } }, _count: { _all: true } }),
    ]);
    const [products, types] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: capacities.flatMap((c) => c.productId ?? []) } },
        select: { id: true, name: true, internalReference: true, baseUom: { select: { symbol: true } } },
      }),
      this.prisma.packageType.findMany({ where: { id: { in: capacities.flatMap((c) => c.packageTypeId ?? []) } }, select: { id: true, name: true } }),
    ]);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      allowNewProduct: r.allowNewProduct as StorageCategoryDto['allowNewProduct'],
      maxWeight: r.maxWeight?.toString() ?? null,
      isActive: r.isActive,
      capacities: capacities
        .filter((c) => c.storageCategoryId === r.id && c.productId)
        .map((c) => {
          const p = products.find((x) => x.id === c.productId);
          return { productId: c.productId!, productName: p?.name ?? '', productSku: p?.internalReference ?? null, baseUomSymbol: p?.baseUom.symbol ?? '', quantity: c.quantity.toString() };
        }),
      packageCapacities: capacities
        .filter((c) => c.storageCategoryId === r.id && c.packageTypeId)
        .map((c) => ({ packageTypeId: c.packageTypeId!, packageTypeName: types.find((t) => t.id === c.packageTypeId)?.name ?? '', quantity: c.quantity.toString() })),
      locationCount: locations.find((l) => l.storageCategoryId === r.id)?._count._all ?? 0,
    }));
  }
}
