import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { MpsCellDto, MpsDocumentDto, MpsMethod, MpsPeriodDto, MpsPlanDto, MpsReplenishResultDto, MpsScale, MpsScheduleDto, MpsView } from '@nusa-erp/core-manifest';
import { addDays, localDay, TX } from '../../common/module-support';
import { AuditService } from '../../core/audit/audit.service';
import { assertOwned } from '../../core/commercial/ownership';
import { isModuleInstalled, type ModuleActor } from '../../core/modules/module-active.guard';
import { PrismaService } from '../../core/prisma/prisma.service';
import { ReorderingRulesService } from '../inventory/reordering-rules.service';
import { StockOperationsService } from '../inventory/stock-operations.service';
import { CreateMpsScheduleDto, MpsReplenishDto, QueryMpsDocumentsDto, QueryMpsDto, SaveMpsCellsDto, UpdateMpsScheduleDto } from './dto/mps.dto';
import { computePlan, periodIndex, periodsOf, type PlanFlows, type PlanSchedule } from './mps-plan';
import { MpsRepository, type MpsBomRow, type MpsFlowRow, type MpsScheduleRow } from './mps.repository';
import { ProductionsService } from './productions.service';

const CONCURRENCY = 'The schedule was changed by another user. Reload and try again.';
const keyOf = (productId: string, warehouseId: string) => `${productId}|${warehouseId}`;
const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`);
const dayOf = (date: Date) => date.toISOString().slice(0, 10);

interface Source {
  method: MpsMethod | null;
  label: string | null;
  bom: MpsBomRow | null;
  vendorId: string | null;
  fromWarehouseId: string | null;
  leadDays: number;
  prepareDays: number;
}

interface Planned {
  row: MpsScheduleRow;
  source: Source;
  isComponent: boolean;
  componentIds: string[];
  cells: MpsCellDto[];
}

/** What a filter of the schedule page shows (Odoo replenish_state) */
const IN_VIEW: Record<MpsView, (p: Planned) => boolean> = {
  ALL: () => true,
  TO_REPLENISH: (p) => p.cells.some((c) => c.isDue),
  TOO_LOW: (p) => p.cells.some((c) => c.state === 'TO_RELAUNCH'),
  TOO_HIGH: (p) => p.cells.some((c) => c.state === 'TO_CORRECT'),
  LOW_FORECAST: (p) => p.cells.some((c) => c.actualDemand > c.forecast || c.indirectActual > c.indirectDemand),
  COMPONENTS: (p) => p.isComponent,
};

@Injectable()
export class MpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly repo: MpsRepository,
    private readonly productions: ProductionsService,
    private readonly replenishment: ReorderingRulesService,
    private readonly stock: StockOperationsService,
  ) {}

  async plan(actor: ModuleActor, q: QueryMpsDto): Promise<MpsPlanDto> {
    const scale = q.scale ?? 'MONTH';
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const { periods, planned } = await this.compute(actor, scale);
    const term = q.search?.trim().toLowerCase();
    const matching = planned.filter(
      ({ row }) =>
        (!q.warehouseId || row.warehouseId === q.warehouseId) &&
        (!q.trigger || row.trigger === q.trigger) &&
        (!term || row.product.name.toLowerCase().includes(term) || Boolean(row.product.internalReference?.toLowerCase().includes(term))),
    );
    const shown = matching.filter(IN_VIEW[q.view ?? 'ALL']);
    return {
      scale,
      periods,
      counts: Object.fromEntries(Object.entries(IN_VIEW).map(([view, test]) => [view, matching.filter(test).length])) as Record<MpsView, number>,
      items: shown.slice((page - 1) * limit, page * limit).map((p) => this.toDto(p)),
      total: shown.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(shown.length / limit)),
    };
  }

  async get(actor: ModuleActor, id: string, scale: MpsScale = 'MONTH'): Promise<MpsScheduleDto> {
    const found = (await this.compute(actor, scale)).planned.find((p) => p.row.id === id);
    if (!found) throw new NotFoundException('The product is not in the master production schedule');
    return this.toDto(found);
  }

  async create(actor: ModuleActor, dto: CreateMpsScheduleDto): Promise<MpsScheduleDto> {
    const { tenantId, companyId } = actor;
    await this.checkRefs(actor, dto.productId, dto);
    await assertOwned(this.prisma, actor, { warehouse: [dto.warehouseId] });
    await this.assertPlannable(actor, dto.productId);
    // A kit is planned for the demand it makes for its components, so they are always scheduled with it
    const recipeId = dto.bomId ?? (await this.kits(actor, [dto.productId]))[0]?.id;
    const id = await this.prisma.$transaction(async (tx) => {
      const created = await tx.mpsSchedule
        .create({ data: { tenantId, companyId, productId: dto.productId, warehouseId: dto.warehouseId, ...this.settings(dto), createdById: actor.userId } })
        .catch((err: unknown) => {
          if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('This product is already scheduled in this warehouse');
          throw err;
        });
      if (recipeId) await this.scheduleComponents(tx, actor, recipeId, dto.warehouseId);
      return created.id;
    }, TX);
    await this.log(actor, 'manufacturing.mps.created', id, { productId: dto.productId, warehouseId: dto.warehouseId });
    return this.get(actor, id);
  }

  async update(actor: ModuleActor, id: string, dto: UpdateMpsScheduleDto): Promise<MpsScheduleDto> {
    const row = await this.find(actor, id);
    await this.checkRefs(actor, row.productId, dto);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.mpsSchedule.updateMany({ where: { id, version: dto.version }, data: { ...this.settings(dto), version: { increment: 1 } } });
      if (count === 0) throw new ConflictException(CONCURRENCY);
      if (dto.bomId && dto.bomId !== row.bomId) await this.scheduleComponents(tx, actor, dto.bomId, row.warehouseId);
    }, TX);
    await this.log(actor, 'manufacturing.mps.updated', id, { safetyStock: dto.safetyStock, minToReplenish: dto.minToReplenish, trigger: dto.trigger });
    return this.get(actor, id);
  }

  async remove(actor: ModuleActor, id: string): Promise<void> {
    const row = await this.find(actor, id);
    const kit = (await this.compute(actor, 'YEAR')).planned.find((p) => p.source.method === 'KIT' && p.componentIds.includes(id));
    if (kit) throw new BadRequestException(`This product is part of the scheduled kit "${kit.row.product.name}". Remove the kit from the schedule first.`);
    await this.prisma.mpsSchedule.delete({ where: { id } });
    await this.log(actor, 'manufacturing.mps.deleted', id, { productId: row.productId, warehouseId: row.warehouseId });
  }

  /** Forecasts and typed quantities of some periods. They are kept by day, so every scale adds up the same numbers. */
  async saveCells(actor: ModuleActor, id: string, dto: SaveMpsCellsDto): Promise<MpsScheduleDto> {
    await this.find(actor, id);
    const today = localDay();
    const periods = periodsOf(dto.scale, today);
    await this.prisma.$transaction(async (tx) => {
      // Two people typing in the same period at the same time would otherwise both read the old total
      await tx.$queryRaw`SELECT id FROM mod_mrp_mps_schedules WHERE id = ${id} FOR UPDATE`;
      for (const cell of dto.cells) {
        const period = this.periodOf(periods, cell.start);
        if (cell.forecast !== undefined) await this.setForecast(tx, id, period, cell.forecast, today);
        if (cell.replenish !== undefined) await this.setReplenish(tx, id, period, cell.replenish);
      }
    }, TX);
    await this.log(actor, 'manufacturing.mps.planned', id, { scale: dto.scale, cells: dto.cells.map((c) => ({ ...c })) });
    return this.get(actor, id, dto.scale);
  }

  async documents(actor: ModuleActor, id: string, q: QueryMpsDocumentsDto): Promise<MpsDocumentDto[]> {
    const row = await this.find(actor, id);
    const periods = periodsOf(q.scale, localDay());
    const period = this.periodOf(periods, q.start);
    return this.repo.documents(actor.companyId, row.productId, row.warehouseId, q.flow, period, period === periods[0]);
  }

  /**
   * Orders what the schedule asks for: a draft manufacturing order, a request for quotation per vendor, or a transfer from the
   * warehouse that restocks this one. What is already on its way is taken off, so ordering twice does not order more.
   */
  async replenish(actor: ModuleActor, dto: MpsReplenishDto, only: (row: MpsScheduleRow) => boolean = () => true): Promise<MpsReplenishResultDto> {
    return this.prisma.$transaction(
      async (tx) => {
        // Held until every document exists: a second run then counts them as on their way
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`mps:${actor.companyId}`}))`;
        await this.scheduleKitParts(actor);
        const { periods, planned } = await this.compute(actor, dto.scale);
        const wanted = new Set(dto.scheduleIds);
        const orders = planned
          .filter((p) => (!dto.scheduleIds || wanted.has(p.row.id)) && only(p.row))
          .flatMap((p) => p.cells.flatMap((c, i) => ((dto.mode === 'DUE' ? c.isDue : c.isNext) ? [{ ...p, period: periods[i]!, quantity: new Prisma.Decimal(c.toReplenish).sub(c.incoming).toNumber() }] : [])));
        const result: MpsReplenishResultDto = { documents: [], skipped: [] };
        const groups = new Map<string, typeof orders>();
        for (const o of orders) {
          const s = o.source;
          const key = s.method === 'BUY' ? `buy|${s.vendorId}|${o.row.warehouseId}|${o.period.start}` : s.method === 'TRANSFER' ? `move|${s.fromWarehouseId}|${o.row.warehouseId}|${o.period.start}` : `make|${o.row.id}|${o.period.start}`;
          groups.set(key, [...(groups.get(key) ?? []), o]);
        }
        const purchase = orders.some((o) => o.source.method === 'BUY') && (await isModuleInstalled(this.prisma, actor.tenantId, 'purchase'));
        for (const group of groups.values()) {
          try {
            result.documents.push(await this.order(actor, group, purchase));
            for (const o of group) await this.markLaunched(o.row.id, o.period);
          } catch (err) {
            // One product that cannot be ordered must not stop the others
            if (!(err instanceof HttpException)) throw err;
            result.skipped.push(...group.map((o) => ({ productName: o.row.product.name, reason: err.message })));
          }
        }
        return result;
      },
      { maxWait: 10_000, timeout: 300_000 },
    );
  }

  private async order(actor: ModuleActor, group: Array<Planned & { period: MpsPeriodDto; quantity: number }>, purchase: boolean): Promise<MpsReplenishResultDto['documents'][number]> {
    const { row, source, period, quantity } = group[0]!;
    const location = row.warehouse.stockLocationId;
    if (!location) throw new BadRequestException(`Warehouse ${row.warehouse.code} has no stock location`);
    // As early in the period as the lead time allows, and never outside it: the plan counts it there
    const day = [[period.start, addDays(localDay(), source.leadDays)].sort()[1]!, period.end].sort()[0]!;
    if (source.method === 'MANUFACTURE') {
      const bom = source.bom!;
      const made = new Prisma.Decimal(quantity).mul(row.product.baseUom.conversionFactor).div(bom.uom.conversionFactor).toDecimalPlaces(4, Prisma.Decimal.ROUND_UP);
      const mo = await this.productions.create(actor, { productId: row.productId, bomId: bom.id, quantity: made.toNumber(), componentLocationId: location, finishedLocationId: location, scheduledDate: day }, { label: 'MPS', key: `mps:${row.id}:${Date.now()}` });
      return { kind: 'MANUFACTURING_ORDER', id: mo.id, number: mo.number, label: row.product.name };
    }
    if (source.method === 'BUY') {
      if (!purchase) throw new BadRequestException('The Purchase module must be installed to request a quotation');
      if (!actor.can('purchase.create')) throw new ForbiddenException('You may not create purchase orders');
      const products = await this.prisma.product.findMany({ where: { id: { in: group.map((o) => o.row.productId) } }, select: { id: true, baseUomId: true, purchasePrice: true, purchaseTaxCodeId: true } });
      const rfq = await this.replenishment.createRfq(actor, {
        vendorId: source.vendorId!,
        warehouseId: row.warehouseId,
        reference: 'Master Production Schedule',
        arrival: day,
        items: group.map((o) => ({ productId: o.row.productId, product: products.find((p) => p.id === o.row.productId)!, quantity: o.quantity, leadTimeDays: o.source.leadDays })),
      });
      if (!rfq) throw new BadRequestException('The vendor was not found');
      return { kind: 'PURCHASE_ORDER', id: rfq.purchaseOrderId, number: rfq.documentNumber, label: rfq.vendorName };
    }
    if (source.method === 'TRANSFER') {
      if (!actor.can('inventory.transfers.create')) throw new ForbiddenException('You may not create transfers');
      const products = await this.prisma.product.findMany({ where: { id: { in: group.map((o) => o.row.productId) } }, select: { id: true, baseUomId: true } });
      const op = await this.stock.createResupply(actor, {
        fromWarehouseId: source.fromWarehouseId!,
        toLocationId: location,
        origin: 'MPS',
        scheduledDate: dateOf(day),
        lines: group.map((o) => ({ productId: o.row.productId, uomId: products.find((p) => p.id === o.row.productId)!.baseUomId, quantity: new Prisma.Decimal(o.quantity) })),
      });
      return { kind: 'TRANSFER', id: op.id, number: op.documentNumber, label: source.label ?? '' };
    }
    throw new BadRequestException('Add a bill of materials, a vendor or a warehouse to resupply from');
  }

  /** Every schedule of the company: a product depends on the plans of the products it goes into, whatever the page shows */
  // shortcut: the whole plan is computed for each request, fine up to some thousands of schedules; cache the cells beyond that
  private async compute(actor: ModuleActor, scale: MpsScale): Promise<{ periods: MpsPeriodDto[]; planned: Planned[] }> {
    const { tenantId, companyId } = actor;
    const today = localDay();
    const periods = periodsOf(scale, today);
    const rows = await this.repo.schedules(tenantId, companyId);
    if (rows.length === 0) return { periods, planned: [] };
    const products = Array.from(new Set(rows.map((r) => r.productId)));
    const years = [1, 2].map((n) => periodsOf(scale, today, n));
    const windowOf = (list: MpsPeriodDto[]) => ({ start: list[0]!.start, end: list[list.length - 1]!.end });
    const [recipes, sources, onHand, now, lastYear, twoYearsAgo] = await Promise.all([
      this.repo.recipes(tenantId, companyId, products),
      this.sourceData(companyId, rows),
      this.repo.onHand(companyId, products),
      this.repo.flows(companyId, products, windowOf(periods), true),
      this.repo.flows(companyId, products, windowOf(years[0]!), false),
      this.repo.flows(companyId, products, windowOf(years[1]!), false),
    ]);

    const idOf = new Map(rows.map((r) => [keyOf(r.productId, r.warehouseId), r.id]));
    const flows = new Map(rows.map((r) => [r.id, this.emptyFlows(periods.length)]));
    const add = (list: MpsFlowRow[], ranges: MpsPeriodDto[], target: (r: MpsFlowRow) => keyof PlanFlows | null) => {
      for (const r of list) {
        const id = idOf.get(keyOf(r.productId, r.warehouseId));
        const key = target(r);
        const at = periodIndex(ranges, r.day);
        if (id && key && at >= 0) flows.get(id)![key][at]! += r.quantity;
      }
    };
    const current: Record<MpsFlowRow['flow'], [keyof PlanFlows, keyof PlanFlows]> = { DEMAND: ['demand', 'demandDone'], INDIRECT: ['indirect', 'indirectDone'], REPLENISHMENT: ['incoming', 'incomingDone'] };
    add(now, periods, (r) => current[r.flow][r.done ? 1 : 0]);
    add(lastYear, years[0]!, (r) => (r.flow === 'DEMAND' ? 'lastYear' : null));
    add(twoYearsAgo, years[1]!, (r) => (r.flow === 'DEMAND' ? 'twoYearsAgo' : null));

    const sourceOf = new Map(rows.map((r) => [r.id, sources(r, recipes.get(r.productId) ?? [])]));
    const plans = rows.map((r): PlanSchedule => {
      const source = sourceOf.get(r.id)!;
      return {
        id: r.id,
        productId: r.productId,
        warehouseId: r.warehouseId,
        safetyStock: r.safetyStock.toNumber(),
        minToReplenish: r.minToReplenish.toNumber(),
        trigger: r.trigger,
        leadDays: source.leadDays,
        prepareDays: source.prepareDays,
        isKit: source.method === 'KIT',
        precision: r.product.baseUom.roundingPrecision.toNumber() || 0.0001,
        onHand: onHand.get(keyOf(r.productId, r.warehouseId)) ?? 0,
        forecasts: r.forecasts.map((f) => ({ day: dayOf(f.date), forecast: f.forecastQuantity.toNumber(), replenish: f.replenishQuantity?.toNumber() ?? null, launched: f.launched })),
        children: source.bom ? this.children(source.bom, r.warehouseId, idOf, recipes) : [],
      };
    });
    const cells = computePlan(plans, (id) => flows.get(id)!, periods, today);
    const partsOf = new Map(plans.map((p) => [p.id, p.children.map((c) => c.id)]));
    const components = new Set(Array.from(partsOf.values()).flat());
    // Finished products first, then what they are made of (the order computePlan worked in), by name within a warehouse
    const planned = rows
      .map((row) => ({ row, source: sourceOf.get(row.id)!, isComponent: components.has(row.id), componentIds: partsOf.get(row.id)!, cells: cells.get(row.id)! }))
      .sort((a, b) => a.row.warehouse.code.localeCompare(b.row.warehouse.code) || Number(a.isComponent) - Number(b.isComponent) || a.row.product.name.localeCompare(b.row.product.name));
    return { periods, planned };
  }

  /** The scheduled products one unit of a recipe takes. What is not scheduled is looked through to its own recipe (Odoo). */
  private children(bom: MpsBomRow, warehouseId: string, idOf: Map<string, string>, recipes: Map<string, MpsBomRow[]>): Array<{ id: string; ratio: number }> {
    const found = new Map<string, number>();
    const walk = (recipe: MpsBomRow, runsOf: Prisma.Decimal, path: string[]) => {
      // Quantity of recipe units in one base unit of its product
      const runs = runsOf.mul(recipe.product.baseUom.conversionFactor).div(recipe.uom.conversionFactor).div(recipe.quantity);
      for (const l of recipe.lines) {
        if (path.includes(l.componentId)) continue;
        const ratio = l.quantity.mul(runs).mul(l.uom.conversionFactor).div(l.component.baseUom.conversionFactor);
        const id = idOf.get(keyOf(l.componentId, warehouseId));
        const own = recipes.get(l.componentId)?.[0];
        if (id) found.set(id, (found.get(id) ?? 0) + ratio.toNumber());
        else if (own) walk(own, ratio, [...path, l.componentId]);
      }
    };
    walk(bom, new Prisma.Decimal(1), [bom.productId]);
    return Array.from(found, ([id, ratio]) => ({ id, ratio }));
  }

  /** How each product is replenished and how long that takes: what the schedule says, else its recipe, its vendor or the warehouse that restocks it */
  private async sourceData(companyId: string, rows: MpsScheduleRow[]): Promise<(row: MpsScheduleRow, boms: MpsBomRow[]) => Source> {
    const productId = { in: rows.map((r) => r.productId) };
    const today = dateOf(localDay());
    const [prices, rules, warehouses] = await Promise.all([
      this.prisma.vendorProductPrice.findMany({
        where: { companyId, productId, isActive: true, vendor: { isActive: true }, AND: [{ OR: [{ validTo: null }, { validTo: { gte: today } }] }] },
        orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
        select: { productId: true, vendorId: true, leadTimeDays: true, vendor: { select: { name: true } } },
      }),
      this.prisma.reorderingRule.findMany({ where: { companyId, productId, isActive: true }, select: { productId: true, leadTimeDays: true, location: { select: { warehouseId: true } } } }),
      this.prisma.warehouse.findMany({ where: { companyId, isActive: true }, select: { id: true, code: true } }),
    ]);
    const vendorIds = Array.from(new Set(rows.flatMap((r) => r.vendorId ?? [])));
    const names = new Map((await this.prisma.contact.findMany({ where: { companyId, id: { in: vendorIds } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
    prices.forEach((p) => names.set(p.vendorId, p.vendor.name));

    return (row, boms) => {
      const ruleDays = rules.find((r) => r.productId === row.productId && r.location.warehouseId === row.warehouseId)?.leadTimeDays ?? 0;
      const source = (s: Partial<Source>, days: number): Source => ({ method: null, label: null, bom: null, vendorId: null, fromWarehouseId: null, prepareDays: 0, ...s, leadDays: row.leadTimeDays ?? days });
      const kit = boms.find((b) => b.type === 'PHANTOM');
      if (kit) return { ...source({ method: 'KIT', label: kit.code, bom: kit }, 0), leadDays: 0 };
      const of = (type: MpsBomRow['type']) => boms.find((b) => b.type === type && (!row.bomId || b.id === row.bomId) && (type !== 'SUBCONTRACT' || !row.vendorId || b.subcontractors.some((v) => v.partnerId === row.vendorId)));
      const own = prices.filter((p) => p.productId === row.productId);
      // A vendor chosen on the schedule wins over making the product, unless a recipe was chosen as well
      const made = row.vendorId && !row.bomId ? undefined : of('NORMAL');
      if (made) return source({ method: 'MANUFACTURE', label: made.code, bom: made, prepareDays: made.prepareDays }, made.produceDays + made.prepareDays || ruleDays);
      const subcontract = of('SUBCONTRACT');
      const vendorId = row.vendorId ?? subcontract?.subcontractors[0]?.partnerId ?? own[0]?.vendorId;
      if (vendorId) {
        const vendorDays = own.find((p) => p.vendorId === vendorId)?.leadTimeDays ?? ruleDays;
        const days = subcontract ? Math.max(vendorDays, subcontract.produceDays) + subcontract.prepareDays : vendorDays;
        return source({ method: 'BUY', label: names.get(vendorId) ?? null, bom: subcontract ?? null, vendorId, prepareDays: subcontract?.prepareDays ?? 0 }, days);
      }
      const from = warehouses.find((w) => row.warehouse.resupplyFromIds.includes(w.id));
      return from ? source({ method: 'TRANSFER', label: from.code, fromWarehouseId: from.id }, ruleDays) : source({}, ruleDays);
    };
  }

  private emptyFlows(count: number): PlanFlows {
    const zeros = () => new Array<number>(count).fill(0);
    return { demand: zeros(), demandDone: zeros(), indirect: zeros(), indirectDone: zeros(), incoming: zeros(), incomingDone: zeros(), lastYear: zeros(), twoYearsAgo: zeros() };
  }

  private periodOf(periods: MpsPeriodDto[], start: string): MpsPeriodDto {
    const period = periods.find((p) => p.start === start);
    if (!period) throw new BadRequestException('That period is no longer part of the schedule. Reload the page.');
    return period;
  }

  private forecastsOf(tx: Prisma.TransactionClient, scheduleId: string, period: MpsPeriodDto) {
    return tx.mpsForecast.findMany({ where: { scheduleId, date: { gte: dateOf(period.start), lte: dateOf(period.end) } }, orderBy: { date: 'asc' } });
  }

  /** More is added on the first day that is not over, less is taken from the last forecasts first (Odoo set_forecast_qty) */
  private async setForecast(tx: Prisma.TransactionClient, scheduleId: string, period: MpsPeriodDto, quantity: number, today: string): Promise<void> {
    const saved = await this.forecastsOf(tx, scheduleId, period);
    let change = saved.reduce((left, f) => left.sub(f.forecastQuantity), new Prisma.Decimal(quantity));
    if (change.gt(0)) {
      const date = dateOf([period.start, today].sort()[1]!);
      await tx.mpsForecast.upsert({ where: { scheduleId_date: { scheduleId, date } }, create: { scheduleId, date, forecastQuantity: change }, update: { forecastQuantity: { increment: change } } });
      return;
    }
    for (const f of saved.reverse()) {
      if (!change.lt(0)) break;
      const taken = Prisma.Decimal.min(f.forecastQuantity, change.neg());
      await tx.mpsForecast.update({ where: { id: f.id }, data: { forecastQuantity: f.forecastQuantity.sub(taken) } });
      change = change.add(taken);
    }
  }

  private async setReplenish(tx: Prisma.TransactionClient, scheduleId: string, period: MpsPeriodDto, quantity: number | null): Promise<void> {
    const saved = await this.forecastsOf(tx, scheduleId, period);
    await tx.mpsForecast.updateMany({ where: { id: { in: saved.map((f) => f.id) } }, data: { replenishQuantity: null } });
    if (quantity === null) return;
    if (saved[0]) await tx.mpsForecast.update({ where: { id: saved[0].id }, data: { replenishQuantity: quantity } });
    else await tx.mpsForecast.create({ data: { scheduleId, date: dateOf(period.end), replenishQuantity: quantity } });
  }

  private async markLaunched(scheduleId: string, period: MpsPeriodDto): Promise<void> {
    const { count } = await this.prisma.mpsForecast.updateMany({ where: { scheduleId, date: { gte: dateOf(period.start), lte: dateOf(period.end) } }, data: { launched: true } });
    if (count === 0) await this.prisma.mpsForecast.create({ data: { scheduleId, date: dateOf(period.end), launched: true } });
  }

  /** A schedule with a chosen recipe brings its stocked components along (Odoo), through the kits in it */
  private async scheduleComponents(tx: Prisma.TransactionClient, actor: ModuleActor, bomId: string, warehouseId: string): Promise<void> {
    const { tenantId, companyId } = actor;
    const bom = await tx.mrpBom.findUniqueOrThrow({ where: { id: bomId }, select: { productId: true } });
    const recipes = await this.repo.recipes(tenantId, companyId, [bom.productId]);
    const stocked = new Set<string>();
    const walk = (recipe: MpsBomRow | undefined, path: string[]) => {
      for (const l of recipe?.lines ?? []) {
        const kit = recipes.get(l.componentId)?.find((b) => b.type === 'PHANTOM');
        if (kit && !path.includes(kit.id)) walk(kit, [...path, kit.id]);
        else if (!kit && l.component.productType === 'GOODS') stocked.add(l.componentId);
      }
    };
    walk(recipes.get(bom.productId)?.find((b) => b.id === bomId), [bomId]);
    await tx.mpsSchedule.createMany({ data: Array.from(stocked, (productId) => ({ tenantId, companyId, productId, warehouseId, createdById: actor.userId })), skipDuplicates: true });
  }

  private kits(actor: ModuleActor, productIds: string[]) {
    return this.prisma.mrpBom.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId, productId: { in: productIds }, isActive: true, type: 'PHANTOM' }, orderBy: { createdAt: 'desc' }, select: { id: true, productId: true } });
  }

  /** The recipe of a scheduled kit may have changed since: a part that is not scheduled would never be ordered */
  private async scheduleKitParts(actor: ModuleActor): Promise<void> {
    const rows = await this.prisma.mpsSchedule.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId, product: { mrpBoms: { some: { type: 'PHANTOM', isActive: true } } } }, select: { productId: true, warehouseId: true } });
    const kits = await this.kits(actor, rows.map((r) => r.productId));
    for (const r of rows) await this.scheduleComponents(this.prisma, actor, kits.find((k) => k.productId === r.productId)!.id, r.warehouseId);
  }

  private async assertPlannable(actor: ModuleActor, productId: string): Promise<void> {
    const product = await this.prisma.product.findFirst({ where: { id: productId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true }, select: { name: true, productType: true } });
    if (!product) throw new NotFoundException('Product not found or archived');
    if (product.productType !== 'GOODS') throw new BadRequestException(`"${product.name}" is a service: only goods are kept in stock`);
  }

  private async checkRefs(actor: ModuleActor, productId: string, dto: { bomId?: string | null; vendorId?: string | null }): Promise<void> {
    await assertOwned(this.prisma, actor, { contact: [dto.vendorId] });
    if (!dto.bomId) return;
    const bom = await this.prisma.mrpBom.findFirst({ where: { id: dto.bomId, tenantId: actor.tenantId, companyId: actor.companyId, productId, isActive: true }, select: { type: true } });
    if (!bom || bom.type === 'PHANTOM') throw new BadRequestException('The bill of materials was not found, is archived, or belongs to another product');
  }

  private settings(dto: Omit<UpdateMpsScheduleDto, 'version'>) {
    return { bomId: dto.bomId || null, vendorId: dto.vendorId || null, safetyStock: dto.safetyStock, minToReplenish: dto.minToReplenish, trigger: dto.trigger, leadTimeDays: dto.leadTimeDays ?? null };
  }

  private async find(actor: ModuleActor, id: string) {
    const row = await this.prisma.mpsSchedule.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!row) throw new NotFoundException('The product is not in the master production schedule');
    return row;
  }

  private toDto({ row, source, isComponent, cells }: Planned): MpsScheduleDto {
    return {
      id: row.id,
      productId: row.productId,
      productName: row.product.name,
      productSku: row.product.internalReference,
      uomSymbol: row.product.baseUom.symbol,
      warehouseId: row.warehouseId,
      warehouseCode: row.warehouse.code,
      warehouseName: row.warehouse.name,
      bomId: row.bomId,
      vendorId: row.vendorId,
      vendorName: row.vendor?.name ?? null,
      safetyStock: row.safetyStock.toNumber(),
      minToReplenish: row.minToReplenish.toNumber(),
      trigger: row.trigger,
      leadTimeDays: row.leadTimeDays,
      effectiveLeadDays: source.leadDays,
      method: source.method,
      sourceLabel: source.label,
      isComponent,
      version: row.version,
      cells,
    };
  }

  private log(actor: ModuleActor, action: string, entityId: string, payload: Record<string, unknown>) {
    return this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'MpsSchedule', entityId, payload });
  }
}
