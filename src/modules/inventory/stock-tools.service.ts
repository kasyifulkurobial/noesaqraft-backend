import { BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { LinkedOperationRef } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { documentDateOf } from '../../common/document-date';
import { ZERO, formatQuantity, roundToPrecision } from './inventory.constants';
import { PackagesService } from './packages.service';
import { StockLedgerRepository } from './stock-ledger.repository';
import { StockOperationsRepository } from './stock-operations.repository';
import { StockOperationsService, type InventoryActor } from './stock-operations.service';
import type { RelocateRowDto, RelocateStockDto, RequestCountDto, StockRowDto } from './dto/stock-tools.dto';

const ref = ({ id, documentNumber, status, type }: LinkedOperationRef): LinkedOperationRef => ({ id, documentNumber, status, type });

/** Rows of one document: one place, one owner */
function byPlace<T extends StockRowDto>(rows: T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const r of rows) groups.set(`${r.locationId}|${r.ownerId ?? ''}`, [...(groups.get(`${r.locationId}|${r.ownerId ?? ''}`) ?? []), r]);
  return Array.from(groups.values());
}

/** Daily work on the stock list: move rows to another place or package (Odoo Relocate) and ask for a count (Odoo Request a Count) */
@Injectable()
export class StockToolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: StockLedgerRepository,
    private readonly repo: StockOperationsRepository,
    private readonly operations: StockOperationsService,
    private readonly packages: PackagesService,
  ) {}

  /** One finished internal transfer per place the goods leave from. Nothing that is reserved moves. */
  async relocate(actor: InventoryActor, dto: RelocateStockDto): Promise<{ operations: LinkedOperationRef[]; package: { id: string; number: string } | null }> {
    const { tenantId, companyId } = actor;
    const wantsPackage = Boolean(dto.packageId || dto.newPackage);
    if (!dto.destinationLocationId && !wantsPackage) throw new BadRequestException('Choose where the goods go, or the package they go into');
    const locations = new Map(
      (await this.prisma.stockLocation.findMany({
        where: { id: { in: [...dto.rows.map((r) => r.locationId), dto.destinationLocationId ?? ''] }, tenantId, companyId, isActive: true, type: { in: ['INTERNAL', 'TRANSIT'] } },
        select: { id: true, code: true, warehouseId: true },
      })).map((l) => [l.id, l]),
    );
    if (dto.rows.some((r) => !locations.has(r.locationId)) || (dto.destinationLocationId && !locations.has(dto.destinationLocationId))) throw new NotFoundException('Location not found');
    const groups = byPlace(dto.rows);
    if (!dto.destinationLocationId && new Set(dto.rows.map((r) => r.locationId)).size > 1) throw new BadRequestException('These goods are in different places: choose where the package stands');
    if (!wantsPackage && dto.rows.some((r) => r.locationId === dto.destinationLocationId)) throw new BadRequestException(`Some of these goods are already at ${locations.get(dto.destinationLocationId!)!.code}`);

    // Everything is checked before the first document is made
    const plans = [];
    for (const rows of groups) plans.push(await this.planRelocation(actor, rows, locations.get(rows[0]!.locationId)!.code));
    let pkg: { id: string; number: string } | null = null;
    if (dto.packageId) {
      pkg = await this.prisma.stockPackage.findFirst({ where: { id: dto.packageId, tenantId, companyId }, select: { id: true, number: true } });
      if (!pkg) throw new NotFoundException('Package not found');
    } else if (dto.newPackage) {
      pkg = await this.prisma.$transaction((tx) => this.packages.createPackage(tx, actor, {}));
    }

    const done: LinkedOperationRef[] = [];
    try {
      for (const lines of plans) {
        const from = locations.get(lines[0]!.locationId)!;
        const to = dto.destinationLocationId ?? from.id;
        const draft = await this.prisma.$transaction(async (tx) => {
          const config = await this.repo.typeConfigOf(tx, { companyId, type: 'INTERNAL_TRANSFER', warehouseId: from.warehouseId, operationTypeId: null });
          return tx.stockOperation.create({
            data: {
              tenantId, companyId,
              documentNumber: await this.repo.generateDocumentNumber(tx, tenantId, companyId, 'INTERNAL_TRANSFER', config?.sequencePrefix),
              type: 'INTERNAL_TRANSFER',
              operationTypeId: config?.id ?? null,
              warehouseId: from.warehouseId,
              sourceLocationId: from.id,
              destinationLocationId: to,
              ownerId: lines[0]!.ownerId ?? null,
              origin: 'Relocation',
              notes: dto.reason?.trim() || null,
              createdById: actor.userId,
              lines: {
                create: lines.map((l, i) => ({
                  tenantId, companyId, sequence: i + 1, productId: l.productId, uomId: l.uomId, plannedQuantity: l.base, doneQuantity: l.base,
                  lotId: l.lotId ?? null, lotNumberSnapshot: l.lotNumber, packageId: l.packageId ?? null, resultPackageId: pkg?.id ?? null,
                  // Named on the line, so no putaway rule sends it anywhere else
                  destinationLocationId: to,
                })),
              },
            },
            select: { id: true, version: true },
          });
        });
        try {
          done.push(ref((await this.operations.validate(actor, draft.id, { version: draft.version, createBackorder: false })).operation));
        } catch (err) {
          await this.operations.remove(actor, draft.id);
          throw err;
        }
      }
    } catch (err) {
      if (pkg && dto.newPackage && done.length === 0) await this.prisma.stockPackage.delete({ where: { id: pkg.id } });
      if (done.length > 0 && err instanceof HttpException) throw new BadRequestException(`${done.map((d) => d.documentNumber).join(', ')} moved a part of it. The rest was not moved: ${err.message}`);
      throw err;
    }
    return { operations: done, package: pkg };
  }

  private async planRelocation(actor: InventoryActor, rows: RelocateRowDto[], placeCode: string) {
    const { tenantId, companyId } = actor;
    const products = new Map(
      (await this.prisma.product.findMany({ where: { id: { in: rows.map((r) => r.productId) }, tenantId, companyId }, select: { id: true, name: true, baseUomId: true, trackingMethod: true, baseUom: { select: { symbol: true, roundingPrecision: true } } } })).map((p) => [p.id, p]),
    );
    const lots = new Map((await this.prisma.lotSerial.findMany({ where: { id: { in: rows.flatMap((r) => r.lotId ?? []) }, tenantId, companyId }, select: { id: true, lotNumber: true } })).map((l) => [l.id, l.lotNumber]));
    const plan: Array<RelocateRowDto & { uomId: string; base: Prisma.Decimal; lotNumber: string | null }> = [];
    for (const r of rows) {
      const product = products.get(r.productId);
      if (!product || (r.lotId && !lots.has(r.lotId))) throw new NotFoundException('Product or lot not found');
      const name = `"${product.name}"${r.lotId ? ` (${lots.get(r.lotId)})` : ''}`;
      if (product.trackingMethod !== 'NONE' && !r.lotId) throw new BadRequestException(`${name} has stock without a lot or serial number: count it first to give it one`);
      const all = await this.ledger.freeAt(this.prisma, companyId, r.locationId, r.productId, r.lotId ?? null, undefined, r.ownerId);
      const pieces = all.gt(0) ? await this.ledger.splitPackages(this.prisma, companyId, r.locationId, r.productId, r.lotId ?? null, all, undefined, new Map(), { ownerId: r.ownerId, packageId: r.packageId }) : [];
      const free = pieces.find((p) => p.packageId === (r.packageId ?? null))?.base ?? ZERO;
      if (!free.gt(0)) throw new BadRequestException(`Nothing of ${name} at ${placeCode} is free: other transfers have reserved it`);
      const base = r.quantity === undefined ? free : roundToPrecision(new Prisma.Decimal(r.quantity), product.baseUom.roundingPrecision);
      if (base.gt(free)) throw new BadRequestException(`Only ${formatQuantity(free)} ${product.baseUom.symbol} of ${name} at ${placeCode} is free to move`);
      plan.push({ ...r, uomId: product.baseUomId, base, lotNumber: r.lotId ? lots.get(r.lotId)! : null });
    }
    return plan;
  }

  /** An open count per place, for a person and a day, with what has to be counted on it. Asking again changes the count nobody started yet. */
  async requestCount(actor: InventoryActor, dto: RequestCountDto): Promise<{ operations: LinkedOperationRef[] }> {
    const { tenantId, companyId } = actor;
    const wanted = new Set((dto.rows ?? []).map((r) => `${r.locationId}|${r.ownerId ?? ''}|${r.productId}`));
    const whole = new Set(dto.locationIds ?? []);
    const places = Array.from(new Set([...whole, ...(dto.rows ?? []).map((r) => r.locationId)]));
    const known = await this.prisma.stockLocation.count({ where: { id: { in: places }, tenantId, companyId, isActive: true, type: { in: ['INTERNAL', 'TRANSIT'] } } });
    if (known !== places.length) throw new NotFoundException('Location not found');

    const created: LinkedOperationRef[] = [];
    for (const locationId of places) {
      const { rows } = await this.ledger.stockReport(companyId, 'detail', { locationId, page: 1, limit: 5000 });
      // A tracked product is counted with all its lots: a lot that was put back in the wrong box shows up as the other one
      const here = rows.filter((r) => r.productId && (whole.has(locationId) || wanted.has(`${locationId}|${r.ownerId ?? ''}|${r.productId}`)));
      const groups = byPlace(here.map((r) => ({ productId: r.productId!, locationId, lotId: r.lotId, ownerId: r.ownerId, lotNumber: r.lotNumber })));
      if (groups.length === 0 && whole.has(locationId)) groups.push([]);
      for (const group of groups) created.push(await this.openCount(actor, dto, locationId, group[0]?.ownerId ?? null, group));
    }
    if (created.length === 0) throw new BadRequestException('There is no stock left in these rows: refresh the list');
    return { operations: created };
  }

  private async openCount(actor: InventoryActor, dto: RequestCountDto, locationId: string, ownerId: string | null, rows: Array<StockRowDto & { lotNumber: string | null }>): Promise<LinkedOperationRef> {
    const { tenantId, companyId } = actor;
    const unique = Array.from(new Map(rows.map((r) => [`${r.productId}|${r.lotId ?? ''}`, r])).values());
    const units = new Map((await this.prisma.product.findMany({ where: { id: { in: unique.map((r) => r.productId) }, tenantId, companyId }, select: { id: true, baseUomId: true } })).map((p) => [p.id, p.baseUomId]));
    const waiting = await this.prisma.stockOperation.findFirst({
      where: { tenantId, companyId, type: 'ADJUSTMENT', status: 'DRAFT', adjustmentReason: 'COUNT_CORRECTION', destinationLocationId: locationId, ownerId, lines: { none: { countedQuantity: { not: null } } } },
      select: { id: true, version: true, lines: { select: { productId: true, lotId: true } } },
    });
    if (!waiting) {
      return ref(
        await this.operations.create(
          actor,
          {
            type: 'ADJUSTMENT', adjustmentReason: 'COUNT_CORRECTION', destinationLocationId: locationId, ownerId, scheduledDate: dto.date, responsibleId: dto.responsibleId ?? null,
            lines: unique.map((r) => ({ productId: r.productId, uomId: units.get(r.productId)!, plannedQuantity: 0, countedQuantity: null, lotId: r.lotId, lotNumber: r.lotNumber })),
          },
          { showExpected: dto.showExpected ?? true },
        ),
      );
    }
    if (dto.responsibleId !== undefined) await this.operations.updateInfo(actor, waiting.id, { version: waiting.version, responsibleId: dto.responsibleId });
    const missing = unique.filter((r) => !waiting.lines.some((l) => l.productId === r.productId && l.lotId === (r.lotId ?? null)));
    const updated = await this.prisma.stockOperation.update({
      where: { id: waiting.id },
      data: {
        scheduledDate: documentDateOf(dto.date, 'count date'), showExpected: dto.showExpected ?? true, version: { increment: 1 },
        lines: { create: missing.map((r, i) => ({ tenantId, companyId, sequence: waiting.lines.length + i + 1, productId: r.productId, uomId: units.get(r.productId)!, lotId: r.lotId ?? null, lotNumberSnapshot: r.lotNumber })) },
      },
      select: { id: true, documentNumber: true, status: true, type: true },
    });
    return updated;
  }
}
