import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { Prisma, StockLocation, StockLocationType, StockOperationType } from '@prisma/client';
import type { AnnualCountDto, PaginatedResult, StockLocationDto, WarehouseDto } from '@nusa-erp/core-manifest';
import { jakartaDay } from '../../common/date-range';
import { pageOf, pagingOf } from './list-paging';
import { addDays, nextCountDate } from './count-schedule';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { assertOwned } from '../../core/commercial/ownership';
import { StockLedgerRepository } from './stock-ledger.repository';
import { OWNED_LOCATION_TYPES, VIRTUAL_LOCATIONS } from './inventory.constants';
import {
  CreateStockLocationDto,
  CreateWarehouseDto,
  QueryLocationsDto,
  QueryWarehousesDto,
  UpdateStockLocationDto,
  UpdateWarehouseDto,
} from './dto/inventory.dto';

type Db = Prisma.TransactionClient | PrismaService;

export interface OperationLocations {
  sourceLocationId: string;
  destinationLocationId: string;
  warehouseId: string | null;
}

const locationInclude = {
  warehouse: { select: { code: true } },
  parent: { select: { code: true } },
} satisfies Prisma.StockLocationInclude;

/** One owned location per subcontractor (Odoo's per-partner subcontractor location), named after the vendor. */
export const SUBCONTRACT_LOCATION_PREFIX = 'SUBCON/';
export const subcontractLocationCode = (partnerId: string) => `${SUBCONTRACT_LOCATION_PREFIX}${partnerId.slice(0, 8).toUpperCase()}`;

@Injectable()
export class WarehousesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: StockLedgerRepository,
  ) { }

  async listWarehouses(tenantId: string, companyId: string, q: QueryWarehousesDto = {}): Promise<WarehouseDto[] | PaginatedResult<WarehouseDto>> {
    const term = q.search?.trim();
    const where: Prisma.WarehouseWhereInput = {
      tenantId,
      companyId,
      ...(q.includeInactive ? {} : { isActive: true }),
      ...(term ? { OR: [{ name: { contains: term, mode: 'insensitive' } }, { code: { contains: term, mode: 'insensitive' } }] } : {}),
    };
    const paging = pagingOf(q);
    const [rows, total] = await Promise.all([this.prisma.warehouse.findMany({
      where,
      include: {
        stockLocation: { select: { code: true } },
        inputLocation: { select: { code: true } },
        qualityLocation: { select: { code: true } },
        packingLocation: { select: { code: true } },
        outputLocation: { select: { code: true } },
        _count: { select: { locations: true } },
      },
      orderBy: { code: 'asc' },
      ...(paging ? { skip: paging.skip, take: paging.limit } : {}),
    }), paging ? this.prisma.warehouse.count({ where }) : Promise.resolve(0)]);
    const items = await this.toWarehouseDtos(companyId, rows);
    return paging ? pageOf(items, total, paging) : items;
  }

  async getWarehouse(tenantId: string, companyId: string, id: string): Promise<WarehouseDto> {
    const w = await this.prisma.warehouse.findFirst({
      where: { id, tenantId, companyId },
      include: {
        stockLocation: { select: { code: true } },
        inputLocation: { select: { code: true } },
        qualityLocation: { select: { code: true } },
        packingLocation: { select: { code: true } },
        outputLocation: { select: { code: true } },
        _count: { select: { locations: true } },
      },
    });
    if (!w) throw new NotFoundException('Warehouse not found');
    return (await this.toWarehouseDtos(companyId, [w]))[0]!;
  }

  async createWarehouse(tenantId: string, companyId: string, userId: string | null, dto: CreateWarehouseDto): Promise<WarehouseDto> {
    const code = dto.code.trim().toUpperCase();
    const stockCode = `${code}/STOCK`;

    const resupplyFromIds = await this.checkedResupply(tenantId, companyId, dto.resupplyFromIds);

    const clash = await this.prisma.stockLocation.findFirst({ where: { companyId, code: stockCode } });
    if (clash) throw new ConflictException(`The location code "${stockCode}" is already used in this company`);

    // Outside the transaction: a unique-key race here must not abort warehouse creation
    await this.ensureVirtualLocations(this.prisma, tenantId, companyId);

    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        const warehouse = await tx.warehouse.create({
          data: {
            tenantId,
            companyId,
            name: dto.name.trim(),
            code,
            address: dto.address?.trim() || null,
            postalCode: dto.postalCode?.trim() || null,
            phone: dto.phone?.trim() || null,
            receptionSteps: dto.receptionSteps || 'one_step',
            deliverySteps: dto.deliverySteps || 'ship_only',
            resupplyFromIds,
          },
        });
        const stock = await tx.stockLocation.create({
          data: { tenantId, companyId, warehouseId: warehouse.id, name: 'Stok', code: stockCode, type: 'INTERNAL' },
        });
        const routingLocs = await this.syncWarehouseRoutingLocations(
          tx,
          tenantId,
          companyId,
          warehouse.id,
          code,
          dto.receptionSteps,
          dto.deliverySteps,
        );
        await tx.warehouse.update({
          where: { id: warehouse.id },
          data: {
            stockLocationId: stock.id,
            ...routingLocs,
          },
        });
        return warehouse.id;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`The warehouse code "${code}" is already used in this company`);
      }
      throw err;
    }

    await this.audit.log({
      tenantId, companyId, userId, action: 'inventory.warehouse.created', entity: 'Warehouse', entityId: id,
      payload: { code, name: dto.name.trim() },
    });
    return this.getWarehouse(tenantId, companyId, id);
  }

  async updateWarehouse(tenantId: string, companyId: string, userId: string | null, id: string, dto: UpdateWarehouseDto): Promise<WarehouseDto> {
    const existing = await this.prisma.warehouse.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Warehouse not found');

    const resupplyFromIds = await this.checkedResupply(tenantId, companyId, dto.resupplyFromIds, id);
    const dropped = existing.resupplyFromIds.filter((w) => resupplyFromIds && !resupplyFromIds.includes(w));
    if (dropped.length) {
      const inUse = await this.prisma.reorderingRule.findFirst({ where: { companyId, resupplyWarehouseId: { in: dropped }, location: { warehouseId: id } }, select: { product: { select: { name: true } } } });
      if (inUse) throw new BadRequestException(`The reordering rule of "${inUse.product.name}" still restocks from a warehouse you removed. Change the rule first.`);
    }

    const toggling = dto.isActive !== undefined && dto.isActive !== existing.isActive;

    await this.prisma.$transaction(async (tx) => {
      // Odoo stock.warehouse.write(active): the warehouse's locations and operation types follow it, so an archived warehouse
      // can neither receive nor ship stock. Archiving is refused while stock, reservations or open operations remain, or
      // while an operation type of another warehouse still defaults to one of its locations.
      if (toggling) {
        const locationIds = (await tx.stockLocation.findMany({ where: { companyId, warehouseId: id }, select: { id: true } })).map((l) => l.id);
        if (dto.isActive === false) {
          await this.assertLocationsCanBeArchived(companyId, locationIds, `Warehouse "${existing.code}"`, tx);
          const borrowing = await tx.operationTypeConfig.findMany({
            where: {
              companyId,
              isActive: true,
              OR: [{ warehouseId: null }, { warehouseId: { not: id } }],
              AND: [{ OR: [{ defaultSourceLocationId: { in: locationIds } }, { defaultDestinationLocationId: { in: locationIds } }] }],
            },
            select: { name: true },
          });
          if (borrowing.length > 0) {
            throw new BadRequestException(
              `${borrowing.map((t) => t.name).join(', ')} use a location of warehouse "${existing.code}" as default source or destination. Change them first.`,
            );
          }
        }
        await tx.stockLocation.updateMany({ where: { companyId, id: { in: locationIds } }, data: { isActive: dto.isActive } });
        await tx.operationTypeConfig.updateMany({ where: { companyId, warehouseId: id }, data: { isActive: dto.isActive } });
      }
      const routingLocs = await this.syncWarehouseRoutingLocations(
        tx,
        tenantId,
        companyId,
        id,
        existing.code,
        dto.receptionSteps,
        dto.deliverySteps,
      );
      await tx.warehouse.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          address: dto.address !== undefined ? dto.address?.trim() || null : undefined,
          postalCode: dto.postalCode !== undefined ? dto.postalCode?.trim() || null : undefined,
          phone: dto.phone !== undefined ? dto.phone?.trim() || null : undefined,
          isActive: dto.isActive,
          receptionSteps: dto.receptionSteps,
          deliverySteps: dto.deliverySteps,
          resupplyFromIds,
          ...routingLocs,
        },
      });
    });
    await this.audit.log({
      tenantId, companyId, userId, action: 'inventory.warehouse.updated', entity: 'Warehouse', entityId: id,
      payload: { ...dto },
    });
    return this.getWarehouse(tenantId, companyId, id);
  }

  async listLocations(tenantId: string, companyId: string, q: QueryLocationsDto): Promise<StockLocationDto[] | PaginatedResult<StockLocationDto>> {
    await this.ensureVirtualLocations(this.prisma, tenantId, companyId);
    const today = jakartaDay();
    const where: Prisma.StockLocationWhereInput = {
      tenantId,
      companyId,
      ...(q.includeInactive ? {} : { isActive: true }),
      ...(q.type ? { type: q.type } : {}),
      ...(q.system === undefined ? {} : { isSystem: q.system }),
      ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
      ...(q.search
        ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { code: { contains: q.search, mode: 'insensitive' } }, { barcode: q.search }] }
        : {}),
      ...(q.countDue
        ? {
            AND: [{ type: { in: OWNED_LOCATION_TYPES }, isSystem: false, isActive: true, nextCountDate: { lte: today } }],
          }
        : {}),
    };
    const paging = pagingOf(q);
    const [rows, total] = await Promise.all([this.prisma.stockLocation.findMany({
      where,
      include: locationInclude,
      orderBy: [{ isSystem: 'asc' }, { code: 'asc' }],
      ...(paging ? { skip: paging.skip, take: paging.limit } : {}),
    }), paging ? this.prisma.stockLocation.count({ where }) : Promise.resolve(0)]);
    const annual = await this.annualCount(companyId);
    const items = rows.map((l) => this.toLocationDto(l, today, annual));
    return paging ? pageOf(items, total, paging) : items;
  }

  async getLocation(tenantId: string, companyId: string, id: string): Promise<StockLocationDto> {
    const l = await this.prisma.stockLocation.findFirst({ where: { id, tenantId, companyId }, include: locationInclude });
    if (!l) throw new NotFoundException('Stock location not found');
    return this.toLocationDto(l, jakartaDay(), await this.annualCount(companyId));
  }

  async createLocation(tenantId: string, companyId: string, userId: string | null, dto: CreateStockLocationDto): Promise<StockLocationDto> {
    if (!OWNED_LOCATION_TYPES.includes(dto.type)) {
      throw new BadRequestException('Virtual locations (vendor, customer, adjustment) are managed by the system');
    }

    let warehouse: { id: string; code: string } | null = null;
    if (dto.warehouseId) {
      warehouse = await this.prisma.warehouse.findFirst({
        where: { id: dto.warehouseId, tenantId, companyId, isActive: true },
        select: { id: true, code: true },
      });
      if (!warehouse) throw new BadRequestException('Warehouse not found or inactive in this company');
    }
    if (dto.type === 'INTERNAL' && !warehouse) {
      throw new BadRequestException('An internal location must belong to a warehouse');
    }

    let parent: StockLocation | null = null;
    if (dto.parentId) {
      parent = await this.prisma.stockLocation.findFirst({ where: { id: dto.parentId, tenantId, companyId } });
      this.assertValidParent(parent, warehouse?.id ?? null);
    }

    const prefix = parent?.code ?? warehouse?.code ?? 'TRANSIT';
    const code = `${prefix}/${dto.code.trim().toUpperCase()}`;
    if (code.length > 60) throw new BadRequestException('The full location code exceeds 60 characters');
    const barcode = await this.checkedBarcode(companyId, dto.barcode);

    try {
      const created = await this.prisma.stockLocation.create({
        data: {
          tenantId,
          companyId,
          warehouseId: warehouse?.id ?? null,
          parentId: parent?.id ?? null,
          name: dto.name.trim(),
          code,
          type: dto.type,
          barcode,
          removalStrategy: dto.removalStrategy ?? null,
          countEveryDays: dto.countEveryDays ?? 0,
          nextCountDate: dto.countEveryDays ? addDays(jakartaDay(), dto.countEveryDays) : null,
          storageCategoryId: dto.type === 'INTERNAL' ? await this.checkedStorageCategory(tenantId, companyId, dto.storageCategoryId ?? null) : null,
        },
      });
      await this.audit.log({
        tenantId, companyId, userId, action: 'inventory.location.created', entity: 'StockLocation', entityId: created.id,
        payload: { code, type: dto.type },
      });
      return this.getLocation(tenantId, companyId, created.id);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`The location code "${code}" is already used in this company`);
      }
      throw err;
    }
  }

  async updateLocation(tenantId: string, companyId: string, userId: string | null, id: string, dto: UpdateStockLocationDto): Promise<StockLocationDto> {
    const existing = await this.prisma.stockLocation.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Stock location not found');
    if (existing.isSystem) throw new BadRequestException('System locations cannot be changed');

    const storageCategoryId =
      dto.storageCategoryId !== undefined
        ? existing.type === 'INTERNAL'
          ? await this.checkedStorageCategory(tenantId, companyId, dto.storageCategoryId)
          : null
        : undefined;

    const barcode = await this.checkedBarcode(companyId, dto.barcode, id);
    const reparenting = dto.parentId !== undefined && dto.parentId !== existing.parentId;
    const restoring = dto.isActive === true && !existing.isActive;
    await this.prisma.$transaction(async (tx) => {
      // Parent changes and restores within a company are serialized: two concurrent updates (A under B, B under A) cannot
      // both pass cycle detection, and a parent cannot be archived while a child under it is being restored
      if (reparenting || restoring || dto.isActive === false) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`location-parent:${companyId}`}))`;
      }
      let parent: StockLocation | null = null;
      if (reparenting && dto.parentId) {
        if (dto.parentId === id) throw new BadRequestException('A location cannot be its own parent');
        parent = await tx.stockLocation.findFirst({ where: { id: dto.parentId, tenantId, companyId } });
        this.assertValidParent(parent, existing.warehouseId);
        await this.assertNoCycle(companyId, id, dto.parentId, tx);
      }

      // A location comes back only under an active parent and warehouse (as a new one is created)
      if (restoring) {
        const parentId = dto.parentId !== undefined ? dto.parentId : existing.parentId;
        const currentParent = parentId ? (parent ?? (await tx.stockLocation.findFirst({ where: { id: parentId, companyId } }))) : null;
        if (currentParent && !currentParent.isActive) {
          throw new BadRequestException(`The parent location "${currentParent.code}" is archived: restore it first, or move this location under an active one`);
        }
        if (existing.warehouseId) {
          const warehouse = await tx.warehouse.findFirst({ where: { id: existing.warehouseId, companyId }, select: { isActive: true, code: true } });
          if (!warehouse?.isActive) throw new BadRequestException(`Warehouse "${warehouse?.code ?? ''}" is archived: restore the warehouse instead`);
        }
      }

      if (dto.isActive === false && existing.isActive) {
        const isDefault = await tx.warehouse.findFirst({ where: { stockLocationId: id } });
        if (isDefault) throw new BadRequestException('The main stock location of a warehouse cannot be archived');
        const activeChildren = await tx.stockLocation.count({ where: { parentId: id, isActive: true } });
        if (activeChildren > 0) throw new BadRequestException('Archive the sub-locations first');
        await this.assertLocationsCanBeArchived(companyId, [id], `Location "${existing.code}"`, tx);
      }

      await tx.stockLocation.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          parentId: dto.parentId,
          isActive: dto.isActive,
          barcode,
          removalStrategy: dto.removalStrategy,
          ...(dto.countEveryDays !== undefined && dto.countEveryDays !== existing.countEveryDays
            ? { countEveryDays: dto.countEveryDays, nextCountDate: dto.countEveryDays ? addDays(existing.lastCountDate ?? jakartaDay(), dto.countEveryDays) : null }
            : {}),
          ...(storageCategoryId !== undefined ? { storageCategoryId } : {}),
        },
      });
      // The full code follows the new parent, for this location and everything under it (Odoo recomputes complete_name)
      if (reparenting) await this.recodeSubtree(tx, companyId, existing, parent);
    }).catch((err) => {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Moving this location gives it (or a sub-location) a code that is already used in this company');
      }
      throw err;
    });
    await this.audit.log({
      tenantId, companyId, userId, action: 'inventory.location.updated', entity: 'StockLocation', entityId: id,
      payload: { ...dto },
    });
    return this.getLocation(tenantId, companyId, id);
  }

  /** Idempotently create the company's system counterpart locations. */
  async getOrCreateVirtualScrapLocation(db: Db, tenantId: string, companyId: string): Promise<string> {
    const code = 'VIRTUAL/SCRAP';
    let row = await db.stockLocation.findUnique({ where: { companyId_code: { companyId, code } }, select: { id: true } });
    if (!row) {
      try {
        row = await db.stockLocation.create({
          data: {
            tenantId,
            companyId,
            code,
            name: 'Barang Rusak / Scrap (Virtual)',
            type: 'INVENTORY_ADJUSTMENT',
            isSystem: true,
          },
          select: { id: true },
        });
      } catch (err) {
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
        row = await db.stockLocation.findUniqueOrThrow({ where: { companyId_code: { companyId, code } }, select: { id: true } });
      }
    }
    return row.id;
  }

  /** Idempotently create the company's system counterpart locations. */
  /**
   * The company's Subcontracting location (Odoo mrp_subcontracting): an INTERNAL location, so components sent to a
   * subcontractor stay owned stock and can be counted there. Created on first use.
   */
  async ensureSubcontractLocation(db: Db, tenantId: string, companyId: string, partnerId: string): Promise<string> {
    const code = subcontractLocationCode(partnerId);
    const found = await db.stockLocation.findUnique({ where: { companyId_code: { companyId, code } }, select: { id: true } });
    if (found) return found.id;
    const vendor = await db.contact.findUnique({ where: { id: partnerId }, select: { name: true } });
    try {
      return (await db.stockLocation.create({ data: { tenantId, companyId, code, name: `Subcontracting / ${vendor?.name ?? 'Vendor'}`.slice(0, 120), type: 'INTERNAL', isSystem: true }, select: { id: true } })).id;
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      return (await db.stockLocation.findUniqueOrThrow({ where: { companyId_code: { companyId, code } }, select: { id: true } })).id;
    }
  }

  /** The vendor's subcontracting location when it exists (nothing was ever sent to the vendor otherwise). */
  async findSubcontractLocation(db: Db, companyId: string, partnerId: string): Promise<string | null> {
    return (await db.stockLocation.findUnique({ where: { companyId_code: { companyId, code: subcontractLocationCode(partnerId) } }, select: { id: true } }))?.id ?? null;
  }

  async ensureVirtualLocations(db: Db, tenantId: string, companyId: string): Promise<Record<'SUPPLIER' | 'CUSTOMER' | 'INVENTORY_ADJUSTMENT' | 'PRODUCTION', string>> {
    const ids = {} as Record<'SUPPLIER' | 'CUSTOMER' | 'INVENTORY_ADJUSTMENT' | 'PRODUCTION', string>;
    for (const v of VIRTUAL_LOCATIONS) {
      let row = await db.stockLocation.findUnique({ where: { companyId_code: { companyId, code: v.code } }, select: { id: true } });
      if (!row) {
        try {
          row = await db.stockLocation.create({
            data: { tenantId, companyId, code: v.code, name: v.name, type: v.type, isSystem: true },
            select: { id: true },
          });
        } catch (err) {
          // A concurrent request created it first
          if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
          row = await db.stockLocation.findUniqueOrThrow({ where: { companyId_code: { companyId, code: v.code } }, select: { id: true } });
        }
      }
      ids[v.type as keyof typeof ids] = row.id;
    }
    return ids;
  }

  /**
   * Idempotently seed default operation types (Receipts, Delivery Orders,
   * Internal Transfers per warehouse + company-wide Inventory Adjustments)
   * matching Odoo 19's `stock.warehouse._create_or_update_sequences_and_picking_types`.
   */
  async ensureOperationTypes(db: Db, tenantId: string, companyId: string): Promise<void> {
    const virtual = await this.ensureVirtualLocations(db, tenantId, companyId);
    const [whList, existing] = await Promise.all([
      db.warehouse.findMany({
        where: { tenantId, companyId, isActive: true },
        select: { id: true, name: true, code: true, stockLocationId: true },
        orderBy: { createdAt: 'asc' },
      }),
      db.operationTypeConfig.findMany({
        where: { tenantId, companyId },
        select: { warehouseId: true, type: true, sequencePrefix: true },
      }),
    ]);

    const hasType = (warehouseId: string | null, type: StockOperationType) =>
      existing.some((e) => e.warehouseId === warehouseId && e.type === type);
    const usedPrefixes = new Set(existing.map((e) => e.sequencePrefix.toUpperCase()));

    const uniquePrefix = (desired: string): string => {
      const base = desired.toUpperCase().slice(0, 20);
      if (!usedPrefixes.has(base)) {
        usedPrefixes.add(base);
        return base;
      }
      let n = 2;
      while (usedPrefixes.has(`${base}-${n}`)) n++;
      const candidate = `${base}-${n}`.slice(0, 20);
      usedPrefixes.add(candidate);
      return candidate;
    };

    const toCreate: Prisma.OperationTypeConfigCreateManyInput[] = [];

    whList.forEach((wh, idx) => {
      const baseSeq = (idx + 1) * 10;
      if (!hasType(wh.id, 'RECEIPT')) {
        toCreate.push({
          tenantId,
          companyId,
          warehouseId: wh.id,
          type: 'RECEIPT',
          name: 'Receipts',
          sequencePrefix: uniquePrefix(`${wh.code}/IN`),
          defaultSourceLocationId: virtual.SUPPLIER,
          defaultDestinationLocationId: wh.stockLocationId,
          sequence: baseSeq + 1,
        });
      }
      if (!hasType(wh.id, 'DELIVERY')) {
        toCreate.push({
          tenantId,
          companyId,
          warehouseId: wh.id,
          type: 'DELIVERY',
          name: 'Delivery Orders',
          sequencePrefix: uniquePrefix(`${wh.code}/OUT`),
          defaultSourceLocationId: wh.stockLocationId,
          defaultDestinationLocationId: virtual.CUSTOMER,
          sequence: baseSeq + 2,
        });
      }
      if (!hasType(wh.id, 'INTERNAL_TRANSFER')) {
        toCreate.push({
          tenantId,
          companyId,
          warehouseId: wh.id,
          type: 'INTERNAL_TRANSFER',
          name: 'Internal Transfers',
          sequencePrefix: uniquePrefix(`${wh.code}/INT`),
          defaultSourceLocationId: wh.stockLocationId,
          defaultDestinationLocationId: wh.stockLocationId,
          sequence: baseSeq + 3,
        });
      }
    });

    const firstStockLocationId = whList[0]?.stockLocationId ?? null;
    if (!existing.some((e) => e.type === 'ADJUSTMENT')) {
      toCreate.push({
        tenantId,
        companyId,
        warehouseId: null,
        type: 'ADJUSTMENT',
        name: 'Inventory Adjustments',
        sequencePrefix: uniquePrefix('INV/ADJ'),
        defaultSourceLocationId: virtual.INVENTORY_ADJUSTMENT,
        defaultDestinationLocationId: firstStockLocationId,
        sequence: 90,
      });
    }
    if (!existing.some((e) => e.type === 'DROPSHIP')) {
      toCreate.push({
        tenantId,
        companyId,
        warehouseId: null,
        type: 'DROPSHIP',
        name: 'Dropship',
        sequencePrefix: uniquePrefix('DS'),
        defaultSourceLocationId: virtual.SUPPLIER,
        defaultDestinationLocationId: virtual.CUSTOMER,
        sequence: 80,
      });
    }

    if (toCreate.length > 0) {
      await db.operationTypeConfig.createMany({
        data: toCreate,
        skipDuplicates: true,
      });
    }
  }

  /**
   * Resolve and validate the location pair for an operation type.
   * Client-supplied ids are only accepted when they belong to the company and match the type rules.
   */
  async resolveOperationLocations(
    db: Db,
    tenantId: string,
    companyId: string,
    type: StockOperationType,
    requested: { sourceLocationId?: string; destinationLocationId?: string; warehouseId?: string | null },
    samePlace = false,
  ): Promise<OperationLocations> {
    const virtual = await this.ensureVirtualLocations(db, tenantId, companyId);
    // The first document of a company or warehouse can come from an order, before anyone opened Inventory
    await this.ensureOperationTypes(db, tenantId, companyId);

    const main = await this.defaultWarehouse(db, companyId);
    let defaultLoc = main?.stockLocationId ?? undefined;
    if (requested.warehouseId) {
      const wh = await db.warehouse.findFirst({
        where: { id: requested.warehouseId, companyId, isActive: true },
        select: { stockLocationId: true },
      });
      if (wh?.stockLocationId) defaultLoc = wh.stockLocationId;
    }

    const opConfig = await db.operationTypeConfig.findFirst({
      where: {
        companyId,
        type,
        isActive: true,
        // Without a warehouse the document belongs to the main one, whatever the order of the operation types
        ...(requested.warehouseId ? { warehouseId: requested.warehouseId } : { OR: [{ warehouseId: main?.id ?? null }, { warehouseId: null }] }),
      },
      orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });

    let source: string | undefined;
    let destination: string | undefined;
    switch (type) {
      case 'RECEIPT':
        source = requested.sourceLocationId ?? opConfig?.defaultSourceLocationId ?? virtual.SUPPLIER;
        destination = requested.destinationLocationId ?? opConfig?.defaultDestinationLocationId ?? defaultLoc;
        break;
      case 'DELIVERY':
        source = requested.sourceLocationId ?? opConfig?.defaultSourceLocationId ?? defaultLoc;
        destination = requested.destinationLocationId ?? opConfig?.defaultDestinationLocationId ?? virtual.CUSTOMER;
        break;
      case 'INTERNAL_TRANSFER':
        source = (requested.sourceLocationId ?? opConfig?.defaultSourceLocationId) || undefined;
        destination = (requested.destinationLocationId ?? opConfig?.defaultDestinationLocationId) || undefined;
        break;
      case 'ADJUSTMENT':
        source = requested.sourceLocationId ?? opConfig?.defaultSourceLocationId ?? virtual.INVENTORY_ADJUSTMENT;
        destination = requested.destinationLocationId ?? opConfig?.defaultDestinationLocationId ?? defaultLoc;
        break;
      case 'DROPSHIP':
        source = virtual.SUPPLIER;
        destination = virtual.CUSTOMER;
        break;
    }

    if (!source || !destination) {
      throw new BadRequestException(
        type === 'INTERNAL_TRANSFER'
          ? 'Source and destination locations are required'
          : 'There is no active warehouse. Create one first in Inventory › Warehouses.',
      );
    }
    if (source === destination && !(samePlace && type === 'INTERNAL_TRANSFER')) throw new BadRequestException('Source and destination locations cannot be the same');

    const locations = await db.stockLocation.findMany({
      where: { id: { in: [source, destination] }, tenantId, companyId, isActive: true },
    });
    const src = locations.find((l) => l.id === source);
    const dst = locations.find((l) => l.id === destination);
    if (!src || !dst) throw new BadRequestException('Location not found, inactive, or owned by another company');

    const owned = (t: StockLocationType) => OWNED_LOCATION_TYPES.includes(t);
    const rules: Record<StockOperationType, boolean> = {
      RECEIPT: (src.type === 'SUPPLIER' || src.type === 'CUSTOMER') && owned(dst.type),
      DELIVERY: owned(src.type) && (dst.type === 'CUSTOMER' || dst.type === 'SUPPLIER'),
      INTERNAL_TRANSFER: owned(src.type) && owned(dst.type),
      ADJUSTMENT: src.type === 'INVENTORY_ADJUSTMENT' && owned(dst.type),
      PRODUCTION: false, // only the Manufacturing module posts these
      DROPSHIP: src.type === 'SUPPLIER' && dst.type === 'CUSTOMER',
    };
    if (!rules[type]) throw new BadRequestException('The location combination does not match the operation type');

    const internalSide = type === 'DELIVERY' || type === 'INTERNAL_TRANSFER' ? src : dst;
    return { sourceLocationId: src.id, destinationLocationId: dst.id, warehouseId: internalSide.warehouseId };
  }

  private defaultWarehouse(db: Db, companyId: string) {
    return db.warehouse.findFirst({
      where: { companyId, isActive: true, stockLocationId: { not: null }, stockLocation: { isActive: true } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, stockLocationId: true },
    });
  }

  private assertValidParent(parent: StockLocation | null, warehouseId: string | null): asserts parent is StockLocation {
    if (!parent || !parent.isActive) {
      throw new BadRequestException('Parent location not found or inactive in this company');
    }
    if (parent.isSystem || !OWNED_LOCATION_TYPES.includes(parent.type)) {
      throw new BadRequestException('A virtual location cannot be a parent');
    }
    if (parent.warehouseId !== warehouseId) {
      throw new BadRequestException('The parent location must be in the same warehouse');
    }
  }

  /**
   * Rewrites the full code of a moved location (`<parent code>/<own segment>`; without a parent, the warehouse code as on
   * creation) and of its descendants, walking the parent links rather than the old codes.
   */
  private async recodeSubtree(tx: Prisma.TransactionClient, companyId: string, moved: StockLocation, parent: StockLocation | null): Promise<void> {
    const segmentOf = (code: string) => code.slice(code.lastIndexOf('/') + 1);
    let prefix = parent?.code;
    if (!prefix) {
      const warehouse = moved.warehouseId ? await tx.warehouse.findFirst({ where: { id: moved.warehouseId, companyId }, select: { code: true } }) : null;
      prefix = warehouse?.code ?? 'TRANSIT';
    }
    const renames: Array<{ id: string; code: string }> = [];
    let level: Array<{ id: string; code: string }> = [{ id: moved.id, code: `${prefix}/${segmentOf(moved.code)}` }];
    while (level.length > 0) {
      renames.push(...level);
      const children = await tx.stockLocation.findMany({ where: { companyId, parentId: { in: level.map((l) => l.id) } }, select: { id: true, code: true, parentId: true } });
      const codeOf = new Map(level.map((l) => [l.id, l.code]));
      level = children.map((c) => ({ id: c.id, code: `${codeOf.get(c.parentId!)}/${segmentOf(c.code)}` }));
    }
    const tooLong = renames.find((r) => r.code.length > 60);
    if (tooLong) throw new BadRequestException(`The full location code "${tooLong.code}" would exceed 60 characters`);
    // Two passes: a temporary code first, so swapping codes inside the subtree never collides with itself
    for (const r of renames) await tx.stockLocation.update({ where: { id: r.id }, data: { code: `~${r.id}` } });
    for (const r of renames) await tx.stockLocation.update({ where: { id: r.id }, data: { code: r.code } });
  }

  private async assertNoCycle(companyId: string, locationId: string, newParentId: string, db: Db = this.prisma): Promise<void> {
    let cursor: string | null = newParentId;
    const visited = new Set<string>();
    while (cursor) {
      if (cursor === locationId) {
        throw new BadRequestException('Circular hierarchy: the parent location is a descendant of this location');
      }
      if (visited.has(cursor)) break;
      visited.add(cursor);
      const next: { parentId: string | null } | null = await db.stockLocation.findFirst({
        where: { id: cursor, companyId },
        select: { parentId: true },
      });
      cursor = next?.parentId ?? null;
    }
  }

  private async assertLocationsCanBeArchived(companyId: string, locationIds: string[], label: string, db: Db = this.prisma): Promise<void> {
    if (locationIds.length === 0) return;
    if (await this.ledger.hasStockOrReservations(db, companyId, locationIds)) {
      throw new BadRequestException(`${label} still has stock or active reservations. Move or adjust the stock first.`);
    }
    const openOps = await db.stockOperation.count({
      where: {
        companyId,
        status: { in: ['DRAFT', 'READY'] },
        OR: [{ sourceLocationId: { in: locationIds } }, { destinationLocationId: { in: locationIds } }],
      },
    });
    if (openOps > 0) {
      throw new BadRequestException(`${label} is still used by ${openOps} open stock operation(s)`);
    }
    const rule = await db.stockRule.findFirst({ where: { companyId, route: { isActive: true }, OR: [{ sourceLocationId: { in: locationIds } }, { destinationLocationId: { in: locationIds } }] }, select: { route: { select: { name: true } } } });
    if (rule) throw new BadRequestException(`${label} is used by the route "${rule.route.name}". Change or archive that route first.`);
  }

  private async syncWarehouseRoutingLocations(
    tx: Prisma.TransactionClient,
    tenantId: string,
    companyId: string,
    warehouseId: string,
    code: string,
    receptionSteps?: string,
    deliverySteps?: string,
  ): Promise<{
    inputLocationId?: string | null;
    qualityLocationId?: string | null;
    packingLocationId?: string | null;
    outputLocationId?: string | null;
  }> {
    const updates: {
      inputLocationId?: string | null;
      qualityLocationId?: string | null;
      packingLocationId?: string | null;
      outputLocationId?: string | null;
    } = {};

    const ensureLoc = async (suffix: string, name: string): Promise<string> => {
      const locCode = `${code}/${suffix}`;
      const existing = await tx.stockLocation.findFirst({
        where: { companyId, code: locCode },
        select: { id: true },
      });
      if (existing) return existing.id;
      const created = await tx.stockLocation.create({
        data: {
          tenantId,
          companyId,
          warehouseId,
          name,
          code: locCode,
          type: 'INTERNAL',
        },
        select: { id: true },
      });
      return created.id;
    };

    if (receptionSteps === 'two_steps' || receptionSteps === 'three_steps') {
      updates.inputLocationId = await ensureLoc('INPUT', 'Input / Penerimaan');
    }
    if (receptionSteps === 'three_steps') {
      updates.qualityLocationId = await ensureLoc('QC', 'Quality Control');
    }

    if (deliverySteps === 'pick_ship' || deliverySteps === 'pick_pack_ship') {
      updates.outputLocationId = await ensureLoc('OUTPUT', 'Output / Pengeluaran');
    }
    if (deliverySteps === 'pick_pack_ship') {
      updates.packingLocationId = await ensureLoc('PACK', 'Packing Zone');
    }

    return updates;
  }

  private async checkedResupply(tenantId: string, companyId: string, ids: string[] | undefined, ownId?: string): Promise<string[] | undefined> {
    if (ids === undefined) return undefined;
    const unique = Array.from(new Set(ids));
    if (ownId && unique.includes(ownId)) throw new BadRequestException('A warehouse cannot be restocked from itself');
    await assertOwned(this.prisma, { tenantId, companyId }, { warehouse: unique });
    return unique;
  }

  /** Where goods are while they travel between two warehouses of the company; they stay owned stock */
  async interWarehouseTransit(db: Db, tenantId: string, companyId: string): Promise<string> {
    const code = 'TRANSIT/INTERWH';
    const row = await db.stockLocation.upsert({
      where: { companyId_code: { companyId, code } },
      create: { tenantId, companyId, code, name: 'Inter-warehouse Transit', type: 'TRANSIT', isSystem: true },
      update: {},
      select: { id: true },
    });
    return row.id;
  }

  private async toWarehouseDtos(companyId: string, rows: any[]): Promise<WarehouseDto[]> {
    const ids = Array.from(new Set(rows.flatMap((w) => w.resupplyFromIds as string[])));
    const sources = ids.length ? await this.prisma.warehouse.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, code: true, name: true }, orderBy: { code: 'asc' } }) : [];
    return rows.map((w) => ({ ...this.toWarehouseDto(w), resupplyFrom: sources.filter((x) => w.resupplyFromIds.includes(x.id)) }));
  }

  private toWarehouseDto(w: any): Omit<WarehouseDto, 'resupplyFrom'> {
    return {
      id: w.id,
      name: w.name,
      code: w.code,
      address: w.address,
      postalCode: w.postalCode,
      phone: w.phone,
      isActive: w.isActive,
      stockLocationId: w.stockLocationId,
      stockLocationCode: w.stockLocation?.code ?? null,
      receptionSteps: w.receptionSteps || 'one_step',
      deliverySteps: w.deliverySteps || 'ship_only',
      inputLocationId: w.inputLocationId ?? null,
      inputLocationCode: w.inputLocation?.code ?? null,
      qualityLocationId: w.qualityLocationId ?? null,
      qualityLocationCode: w.qualityLocation?.code ?? null,
      packingLocationId: w.packingLocationId ?? null,
      packingLocationCode: w.packingLocation?.code ?? null,
      outputLocationId: w.outputLocationId ?? null,
      outputLocationCode: w.outputLocation?.code ?? null,
      locationCount: w._count?.locations ?? 0,
      createdAt: w.createdAt instanceof Date ? w.createdAt.toISOString() : w.createdAt,
      updatedAt: w.updatedAt instanceof Date ? w.updatedAt.toISOString() : w.updatedAt,
    };
  }

  /** The day every location is counted once a year (Odoo annual_inventory_month and _day of the company) */
  async annualCount(companyId: string): Promise<AnnualCountDto> {
    const { annualCountMonth, annualCountDay } = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { annualCountMonth: true, annualCountDay: true } });
    return { month: annualCountMonth, day: annualCountDay };
  }

  async setAnnualCount(tenantId: string, companyId: string, userId: string | null, dto: AnnualCountDto): Promise<AnnualCountDto> {
    await this.prisma.company.update({ where: { id: companyId }, data: { annualCountMonth: dto.month, annualCountDay: dto.day } });
    await this.audit.log({ tenantId, companyId, userId, action: 'inventory.annual_count.updated', entity: 'Company', entityId: companyId, payload: { ...dto } });
    return this.annualCount(companyId);
  }

  private async checkedStorageCategory(tenantId: string, companyId: string, id: string | null): Promise<string | null> {
    if (!id) return null;
    const found = await this.prisma.storageCategory.findFirst({ where: { id, tenantId, companyId, isActive: true }, select: { id: true } });
    if (!found) throw new BadRequestException('Storage category not found or archived');
    return found.id;
  }

  private async checkedBarcode(companyId: string, value: string | null | undefined, ownId?: string): Promise<string | null | undefined> {
    if (value === undefined) return undefined;
    const barcode = value?.trim() || null;
    // shortcut: two saves at the same instant could both take a barcode, add a unique index when locations are created by import or scanner
    const other = barcode ? await this.prisma.stockLocation.findFirst({ where: { companyId, barcode, ...(ownId ? { id: { not: ownId } } : {}) }, select: { code: true } }) : null;
    if (other) throw new ConflictException(`The barcode "${barcode}" is already used by location "${other.code}"`);
    return barcode;
  }

  private toLocationDto(
    l: Prisma.StockLocationGetPayload<{ include: typeof locationInclude }>,
    today: Date,
    annual: AnnualCountDto,
  ): StockLocationDto {
    const countable = !l.isSystem && l.isActive && OWNED_LOCATION_TYPES.includes(l.type);
    const next = countable ? nextCountDate(l.nextCountDate, today, annual) : null;
    return {
      id: l.id,
      warehouseId: l.warehouseId,
      warehouseCode: l.warehouse?.code ?? null,
      parentId: l.parentId,
      parentCode: l.parent?.code ?? null,
      storageCategoryId: l.storageCategoryId ?? null,
      barcode: l.barcode,
      removalStrategy: l.removalStrategy as StockLocationDto['removalStrategy'],
      countEveryDays: l.countEveryDays,
      lastCountDate: l.lastCountDate?.toISOString().slice(0, 10) ?? null,
      nextCountDate: next?.toISOString().slice(0, 10) ?? null,
      countDue: next !== null && next <= today,
      name: l.name,
      code: l.code,
      type: l.type,
      isSystem: l.isSystem,
      isActive: l.isActive,
      createdAt: l.createdAt.toISOString(),
      updatedAt: l.updatedAt.toISOString(),
    };
  }
}
