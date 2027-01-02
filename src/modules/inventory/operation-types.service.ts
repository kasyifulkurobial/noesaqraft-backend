import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, StockLocationType, StockOperationType } from '@prisma/client';
import type { OperationTypeConfigDto, PaginatedResult } from '@nusa-erp/core-manifest';
import { pageOf, pagingOf } from './list-paging';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { WarehousesService } from './warehouses.service';
import { OWNED_LOCATION_TYPES } from './inventory.constants';
import {
  CreateOperationTypeConfigDto,
  QueryOperationTypesDto,
  UpdateOperationTypeConfigDto,
} from './dto/inventory.dto';

type Db = Prisma.TransactionClient | PrismaService;

const configInclude = {
  warehouse: { select: { name: true, code: true } },
  defaultSourceLocation: { select: { code: true, name: true } },
  defaultDestinationLocation: { select: { code: true, name: true } },
} satisfies Prisma.OperationTypeConfigInclude;

type OperationTypeRow = Prisma.OperationTypeConfigGetPayload<{ include: typeof configInclude }>;

const RETURN_TYPE_OF: Partial<Record<StockOperationType, StockOperationType>> = { DELIVERY: 'RECEIPT', RECEIPT: 'DELIVERY', INTERNAL_TRANSFER: 'INTERNAL_TRANSFER', DROPSHIP: 'DROPSHIP' };

@Injectable()
export class OperationTypesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly warehouses: WarehousesService,
  ) {}

  async list(
    tenantId: string,
    companyId: string,
    q: QueryOperationTypesDto = {},
  ): Promise<OperationTypeConfigDto[] | PaginatedResult<OperationTypeConfigDto>> {
    await this.warehouses.ensureOperationTypes(this.prisma, tenantId, companyId);
    const searchFilter = q.search?.trim()
      ? {
          OR: [
            { name: { contains: q.search.trim(), mode: Prisma.QueryMode.insensitive } },
            { sequencePrefix: { contains: q.search.trim(), mode: Prisma.QueryMode.insensitive } },
          ],
        }
      : {};

    const where: Prisma.OperationTypeConfigWhereInput = {
      tenantId,
      companyId,
      ...(q.warehouseId
        ? {
            OR: [{ warehouseId: q.warehouseId }, { warehouseId: null }],
          }
        : {}),
      ...(q.type ? { type: q.type } : {}),
      ...(q.includeInactive ? {} : { isActive: true }),
      ...searchFilter,
    };
    const paging = pagingOf(q);
    const [rows, total] = await Promise.all([this.prisma.operationTypeConfig.findMany({
      where,
      include: configInclude,
      orderBy: [{ sequence: 'asc' }, { sequencePrefix: 'asc' }, { id: 'asc' }],
      ...(paging ? { skip: paging.skip, take: paging.limit } : {}),
    }), paging ? this.prisma.operationTypeConfig.count({ where }) : Promise.resolve(0)]);
    const items = await this.toDtos(rows);
    return paging ? pageOf(items, total, paging) : items;
  }

  async get(tenantId: string, companyId: string, id: string): Promise<OperationTypeConfigDto> {
    const row = await this.prisma.operationTypeConfig.findFirst({
      where: { id, tenantId, companyId },
      include: configInclude,
    });
    if (!row) throw new NotFoundException('Operation type not found');
    return (await this.toDtos([row]))[0]!;
  }

  async create(
    tenantId: string,
    companyId: string,
    userId: string | null,
    dto: CreateOperationTypeConfigDto,
  ): Promise<OperationTypeConfigDto> {
    const sequencePrefix = dto.sequencePrefix.trim().toUpperCase();
    await this.validateWarehouse(tenantId, companyId, dto.warehouseId ?? null);
    await this.validateLocationsForType(
      tenantId,
      companyId,
      dto.type,
      dto.defaultSourceLocationId ?? null,
      dto.defaultDestinationLocationId ?? null,
    );
    await this.validateReturnType(tenantId, companyId, dto.type, dto.returnOperationTypeId ?? null);

    let createdId: string;
    try {
      const created = await this.prisma.operationTypeConfig.create({
        data: {
          tenantId,
          companyId,
          warehouseId: dto.warehouseId ?? null,
          type: dto.type,
          name: dto.name.trim(),
          sequencePrefix,
          defaultSourceLocationId: dto.defaultSourceLocationId ?? null,
          defaultDestinationLocationId: dto.defaultDestinationLocationId ?? null,
          returnOperationTypeId: dto.returnOperationTypeId ?? null,
          createBackorder: dto.createBackorder ?? 'ASK',
          reservationMethod: dto.reservationMethod ?? 'AT_CONFIRM',
          reservationDaysBefore: dto.reservationDaysBefore ?? 0,
          useCreateLots: dto.useCreateLots ?? true,
          useExistingLots: dto.useExistingLots ?? true,
          showOnDashboard: dto.showOnDashboard ?? true,
          shippingPolicy: dto.shippingPolicy ?? 'DIRECT',
          autoPrintSlip: dto.autoPrintSlip ?? false,
          autoPrints: dto.autoPrints ?? [],
          productLabelFormat: dto.productLabelFormat,
          lotLabelFormat: dto.lotLabelFormat,
          autoAllocation: dto.autoAllocation ?? false,
          autoBatch: dto.autoBatch ?? false,
          batchGroupBy: dto.batchGroupBy ?? [],
          batchMaxTransfers: dto.batchMaxTransfers ?? 0,
          batchMaxLines: dto.batchMaxLines ?? 0,
          sequence: dto.sequence ?? 10,
          isActive: dto.isActive ?? true,
        },
        select: { id: true },
      });
      createdId = created.id;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`The sequence prefix "${sequencePrefix}" is already used by another operation type`);
      }
      throw err;
    }

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'inventory.operation_type.created',
      entity: 'OperationTypeConfig',
      entityId: createdId,
      payload: { name: dto.name.trim(), sequencePrefix, type: dto.type },
    });
    return this.get(tenantId, companyId, createdId);
  }

  async update(
    tenantId: string,
    companyId: string,
    userId: string | null,
    id: string,
    dto: UpdateOperationTypeConfigDto,
  ): Promise<OperationTypeConfigDto> {
    const existing = await this.prisma.operationTypeConfig.findFirst({
      where: { id, tenantId, companyId },
    });
    if (!existing) throw new NotFoundException('Operation type not found');

    const nextSourceId =
      dto.defaultSourceLocationId !== undefined ? dto.defaultSourceLocationId : existing.defaultSourceLocationId;
    const nextDestId =
      dto.defaultDestinationLocationId !== undefined
        ? dto.defaultDestinationLocationId
        : existing.defaultDestinationLocationId;

    await this.validateLocationsForType(tenantId, companyId, existing.type, nextSourceId, nextDestId);
    if (dto.returnOperationTypeId) await this.validateReturnType(tenantId, companyId, existing.type, dto.returnOperationTypeId);

    const sequencePrefix = dto.sequencePrefix !== undefined ? dto.sequencePrefix.trim().toUpperCase() : undefined;

    try {
      await this.prisma.operationTypeConfig.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          sequencePrefix,
          defaultSourceLocationId: dto.defaultSourceLocationId,
          defaultDestinationLocationId: dto.defaultDestinationLocationId,
          returnOperationTypeId: dto.returnOperationTypeId,
          createBackorder: dto.createBackorder,
          reservationMethod: dto.reservationMethod,
          reservationDaysBefore: dto.reservationDaysBefore,
          useCreateLots: dto.useCreateLots,
          useExistingLots: dto.useExistingLots,
          showOnDashboard: dto.showOnDashboard,
          shippingPolicy: dto.shippingPolicy,
          autoPrintSlip: dto.autoPrintSlip,
          autoPrints: dto.autoPrints,
          productLabelFormat: dto.productLabelFormat,
          lotLabelFormat: dto.lotLabelFormat,
          autoAllocation: dto.autoAllocation,
          autoBatch: dto.autoBatch,
          batchGroupBy: dto.batchGroupBy,
          batchMaxTransfers: dto.batchMaxTransfers,
          batchMaxLines: dto.batchMaxLines,
          isActive: dto.isActive,
          sequence: dto.sequence,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`The sequence prefix "${sequencePrefix}" is already used by another operation type`);
      }
      throw err;
    }

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'inventory.operation_type.updated',
      entity: 'OperationTypeConfig',
      entityId: id,
      payload: { ...dto },
    });
    return this.get(tenantId, companyId, id);
  }

  /**
   * Look up the active OperationTypeConfig for an operation's `(companyId, type, warehouseId)`.
   * Falls back to a company-wide config (`warehouseId: null`) when no warehouse-specific config matches.
   */
  async findForOperation(
    db: Db,
    companyId: string,
    type: StockOperationType,
    warehouseId?: string | null,
  ) {
    if (warehouseId) {
      const scoped = await db.operationTypeConfig.findFirst({
        where: { companyId, type, warehouseId, isActive: true },
        orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      });
      if (scoped) return scoped;
    }
    return db.operationTypeConfig.findFirst({
      where: { companyId, type, isActive: true },
      orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  private async validateWarehouse(tenantId: string, companyId: string, warehouseId: string | null) {
    if (!warehouseId) return;
    const wh = await this.prisma.warehouse.findFirst({
      where: { id: warehouseId, tenantId, companyId },
      select: { id: true },
    });
    if (!wh) throw new BadRequestException('Warehouse not found in this company');
  }

  /** Returns go the other way: a delivery comes back as a receipt, a receipt goes back as a delivery, a transfer stays a transfer */
  private async validateReturnType(tenantId: string, companyId: string, type: StockOperationType, returnTypeId: string | null) {
    if (!returnTypeId) return;
    const wanted = RETURN_TYPE_OF[type];
    if (!wanted) throw new BadRequestException('Operations of this type cannot be returned');
    const found = await this.prisma.operationTypeConfig.findFirst({ where: { id: returnTypeId, tenantId, companyId, isActive: true, type: wanted }, select: { id: true } });
    if (!found) throw new BadRequestException(`The return operation type must be an active ${wanted.toLowerCase().replace('_', ' ')} type of this company`);
  }

  private async validateLocationsForType(
    tenantId: string,
    companyId: string,
    type: StockOperationType,
    sourceLocationId: string | null,
    destinationLocationId: string | null,
  ) {
    const owned = (t: StockLocationType) => OWNED_LOCATION_TYPES.includes(t);

    if (sourceLocationId) {
      const src = await this.prisma.stockLocation.findFirst({
        where: { id: sourceLocationId, tenantId, companyId, isActive: true },
      });
      if (!src) throw new BadRequestException('Default source location not found or inactive');
      const validSrc: Record<StockOperationType, boolean> = {
        RECEIPT: src.type === 'SUPPLIER' || src.type === 'CUSTOMER',
        DELIVERY: owned(src.type),
        INTERNAL_TRANSFER: owned(src.type),
        ADJUSTMENT: src.type === 'INVENTORY_ADJUSTMENT',
        PRODUCTION: false,
        DROPSHIP: src.type === 'SUPPLIER',
      };
      if (!validSrc[type]) {
        throw new BadRequestException(`Default source location "${src.code}" is not valid for ${type}`);
      }
    }

    if (destinationLocationId) {
      const dst = await this.prisma.stockLocation.findFirst({
        where: { id: destinationLocationId, tenantId, companyId, isActive: true },
      });
      if (!dst) throw new BadRequestException('Default destination location not found or inactive');
      const validDst: Record<StockOperationType, boolean> = {
        RECEIPT: owned(dst.type),
        DELIVERY: dst.type === 'CUSTOMER' || dst.type === 'SUPPLIER',
        INTERNAL_TRANSFER: owned(dst.type),
        ADJUSTMENT: owned(dst.type),
        PRODUCTION: false,
        DROPSHIP: dst.type === 'CUSTOMER',
      };
      if (!validDst[type]) {
        throw new BadRequestException(`Default destination location "${dst.code}" is not valid for ${type}`);
      }
    }
  }

  private async toDtos(rows: OperationTypeRow[]): Promise<OperationTypeConfigDto[]> {
    const ids = rows.flatMap((r) => r.returnOperationTypeId ?? []);
    const names = new Map(ids.length ? (await this.prisma.operationTypeConfig.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((t) => [t.id, t.name]) : []);
    return rows.map((r) => ({ ...this.toDto(r), returnOperationTypeName: names.get(r.returnOperationTypeId ?? '') ?? null }));
  }

  private toDto(row: OperationTypeRow): OperationTypeConfigDto {
    return {
      id: row.id,
      warehouseId: row.warehouseId,
      warehouseName: row.warehouse?.name ?? null,
      warehouseCode: row.warehouse?.code ?? null,
      type: row.type,
      name: row.name,
      sequencePrefix: row.sequencePrefix,
      defaultSourceLocationId: row.defaultSourceLocationId,
      defaultSourceLocationCode: row.defaultSourceLocation?.code ?? null,
      defaultSourceLocationName: row.defaultSourceLocation?.name ?? null,
      defaultDestinationLocationId: row.defaultDestinationLocationId,
      defaultDestinationLocationCode: row.defaultDestinationLocation?.code ?? null,
      defaultDestinationLocationName: row.defaultDestinationLocation?.name ?? null,
      returnOperationTypeId: row.returnOperationTypeId,
      createBackorder: row.createBackorder,
      reservationMethod: row.reservationMethod,
      reservationDaysBefore: row.reservationDaysBefore,
      useCreateLots: row.useCreateLots,
      useExistingLots: row.useExistingLots,
      showOnDashboard: row.showOnDashboard,
      shippingPolicy: row.shippingPolicy as OperationTypeConfigDto['shippingPolicy'],
      autoPrintSlip: row.autoPrintSlip,
      autoPrints: row.autoPrints as OperationTypeConfigDto['autoPrints'],
      productLabelFormat: row.productLabelFormat as OperationTypeConfigDto['productLabelFormat'],
      lotLabelFormat: row.lotLabelFormat as OperationTypeConfigDto['lotLabelFormat'],
      autoAllocation: row.autoAllocation,
      autoBatch: row.autoBatch,
      batchGroupBy: row.batchGroupBy as OperationTypeConfigDto['batchGroupBy'],
      batchMaxTransfers: row.batchMaxTransfers,
      batchMaxLines: row.batchMaxLines,
      isActive: row.isActive,
      sequence: row.sequence,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

