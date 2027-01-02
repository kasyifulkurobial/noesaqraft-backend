import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  AutomaticReplenishmentResultDto,
  GeneratedRfqRef,
  GeneratedTransferRef,
  PaginatedResult,
  ReorderingRuleDto,
  ReorderingRunDto,
  ReorderingTrigger,
  ReplenishmentSuggestionDto,
  RunReplenishmentResultDto,
} from '@nusa-erp/core-manifest';
import { localDay } from '../../common/module-support';
import { currencyOf } from '../../common/currency';
import { duplicateRfqLines } from '../../common/sql/rfq-alternatives';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { StockLedgerRepository } from './stock-ledger.repository';
import { TaxesService } from '../../core/taxes/taxes.service';
import { PurchaseService } from '../purchase/purchase.service';
import type { InventoryActor } from './inventory-access';
import { StockOperationsService } from './stock-operations.service';
import { toBaseQuantity } from './inventory.constants';
import { assertOwned } from '../../core/commercial/ownership';
import {
  CreateReorderingRuleDto,
  QueryReorderingRulesDto,
  RunReplenishmentDto,
  UpdateReorderingRuleDto,
} from './dto/inventory.dto';

const ZERO = new Prisma.Decimal(0);

const ruleInclude = {
  product: {
    select: {
      name: true,
      internalReference: true,
      productType: true,
      purchasePrice: true,
      purchaseTaxCodeId: true,
      baseUomId: true,
      baseUom: { select: { symbol: true } },
    },
  },
  location: { select: { name: true, code: true, warehouseId: true } },
  warehouse: { select: { name: true, code: true, stockLocationId: true } },
  vendor: { select: { name: true } },
  resupplyWarehouse: { select: { code: true, stockLocationId: true } },
} satisfies Prisma.ReorderingRuleInclude;

type RuleWithRelations = Prisma.ReorderingRuleGetPayload<{ include: typeof ruleInclude }>;

const REPLENISHMENT_REFERENCE = 'Replenishment / Min-Max Rule';

/** The day a rule is snoozed until, as long as that day has not come */
function snoozeOf(rule: { snoozedUntil: Date | null }): string | null {
  const day = rule.snoozedUntil?.toISOString().slice(0, 10) ?? null;
  return day && day > localDay() ? day : null;
}

const lastRunOf = (r: { lastRunAt: Date | null; lastRunMessage: string | null; lastRunFailed: boolean }): ReorderingRunDto | null =>
  r.lastRunAt ? { at: r.lastRunAt.toISOString(), message: r.lastRunMessage ?? '', failed: r.lastRunFailed } : null;

/**
 * Goods bought for a warehouse arrive at its stock location. Anywhere else the rule would not see them coming and the scheduler
 * would order the same goods at every run.
 */
function automaticProblem(rule: { locationId: string; resupplyWarehouseId: string | null; warehouse: { code: string; stockLocationId: string | null } | null }): string | null {
  if (rule.resupplyWarehouseId || (rule.warehouse?.stockLocationId && rule.warehouse.stockLocationId === rule.locationId)) return null;
  return `Purchases arrive at the stock location of ${rule.warehouse ? `warehouse ${rule.warehouse.code}` : 'a warehouse'}, so a rule for another location cannot order by itself. Use that location, restock from a warehouse, or keep the rule manual.`;
}

/** What someone set on a line of a draft request for quotation stays when the line gets more goods */
const keptOf = (l: { description: string | null; discountPercent: Prisma.Decimal; taxCodeId: string | null; withholdingTaxCodeId: string | null; analyticDistribution: Prisma.JsonValue }) => ({
  description: l.description,
  discountPercent: l.discountPercent.toNumber(),
  taxCodeId: l.taxCodeId,
  withholdingTaxCodeId: l.withholdingTaxCodeId,
  analyticDistribution: l.analyticDistribution as Record<string, number> | null,
});

@Injectable()
export class ReorderingRulesService {
  private readonly logger = new Logger(ReorderingRulesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: StockLedgerRepository,
    private readonly purchaseService: PurchaseService,
    private readonly taxes: TaxesService,
    private readonly operations: StockOperationsService,
  ) { }

  async findAll(actor: InventoryActor, q: QueryReorderingRulesDto): Promise<PaginatedResult<ReorderingRuleDto>> {
    const { tenantId, companyId } = actor;
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;

    const where: Prisma.ReorderingRuleWhereInput = {
      tenantId,
      companyId,
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.locationId ? { locationId: q.locationId } : {}),
      ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
      ...(q.trigger ? { trigger: q.trigger } : {}),
      ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
      ...(q.search
        ? {
          OR: [
            { product: { name: { contains: q.search, mode: 'insensitive' } } },
            { product: { internalReference: { contains: q.search, mode: 'insensitive' } } },
            { location: { code: { contains: q.search, mode: 'insensitive' } } },
            { vendor: { name: { contains: q.search, mode: 'insensitive' } } },
          ],
        }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.reorderingRule.count({ where }),
      this.prisma.reorderingRule.findMany({
        where,
        include: ruleInclude,
        orderBy: [{ product: { name: 'asc' } }, { location: { code: 'asc' } }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    if (rows.length === 0) {
      return { items: [], total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }

    const metricsMap = await this.calculateStockMetricsBatch(rows, companyId);
    const items = rows.map((r) => this.mapRuleDtoWithMetrics(r, metricsMap.get(r.id)!));
    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async findById(actor: InventoryActor, id: string): Promise<ReorderingRuleDto> {
    const { tenantId, companyId } = actor;
    const rule = await this.prisma.reorderingRule.findFirst({
      where: { id, tenantId, companyId },
      include: ruleInclude,
    });
    if (!rule) {
      throw new NotFoundException(`Reordering rule "${id}" was not found.`);
    }
    return this.mapRuleDto(rule, companyId);
  }

  /** `mayOrder`: whether the user may create purchase orders, which an automatic rule does in their name */
  async create(actor: InventoryActor, dto: CreateReorderingRuleDto, mayOrder: boolean): Promise<ReorderingRuleDto> {
    const { tenantId, companyId, userId } = actor;

    const minDecimal = new Prisma.Decimal(dto.minQuantity);
    const maxDecimal = new Prisma.Decimal(dto.maxQuantity);
    if (minDecimal.gt(maxDecimal)) {
      throw new BadRequestException('Minimum quantity cannot be greater than maximum quantity');
    }

    const product = await this.prisma.product.findFirst({
      where: { id: dto.productId, tenantId, companyId, isActive: true },
      select: { id: true, name: true, productType: true },
    });
    if (!product) {
      throw new NotFoundException('Product not found or inactive');
    }
    if (product.productType !== 'GOODS') {
      throw new BadRequestException(`Product "${product.name}" is a service and cannot have stock reordering rules.`);
    }

    const location = await this.prisma.stockLocation.findFirst({
      where: { id: dto.locationId, tenantId, companyId, isActive: true },
      select: { id: true, type: true, warehouseId: true },
    });
    if (!location || location.type !== 'INTERNAL') {
      throw new BadRequestException('Location must be an active internal stock location of this company');
    }

    const existing = await this.prisma.reorderingRule.findUnique({
      where: {
        companyId_productId_locationId: {
          companyId,
          productId: dto.productId,
          locationId: dto.locationId,
        },
      },
    });
    if (existing) {
      throw new ConflictException('A reordering rule already exists for this product at this location.');
    }

    await assertOwned(this.prisma, { tenantId, companyId }, { warehouse: [dto.warehouseId] });
    const warehouseId = dto.warehouseId ?? location.warehouseId ?? null;
    await this.assertResupply(companyId, location.warehouseId, dto.resupplyWarehouseId);
    if (dto.vendorId) {
      const vendor = await this.prisma.contact.findFirst({
        where: { id: dto.vendorId, tenantId, companyId, isActive: true },
        select: { id: true },
      });
      if (!vendor) {
        throw new BadRequestException('Preferred vendor not found or inactive');
      }
    }

    const automatic = dto.trigger === 'AUTOMATIC';
    if (automatic) {
      const warehouse = warehouseId ? await this.prisma.warehouse.findFirst({ where: { id: warehouseId, companyId }, select: { code: true, stockLocationId: true } }) : null;
      this.assertAutomatic({ locationId: dto.locationId, resupplyWarehouseId: dto.resupplyWarehouseId ?? null, warehouse }, mayOrder);
    }

    const created = await this.prisma.reorderingRule.create({
      data: {
        tenantId,
        companyId,
        productId: dto.productId,
        locationId: dto.locationId,
        warehouseId,
        vendorId: dto.vendorId ?? null,
        resupplyWarehouseId: dto.resupplyWarehouseId ?? null,
        minQuantity: minDecimal,
        maxQuantity: maxDecimal,
        multipleQuantity: new Prisma.Decimal(dto.multipleQuantity ?? 1),
        leadTimeDays: dto.leadTimeDays ?? 0,
        trigger: automatic ? 'AUTOMATIC' : 'MANUAL',
        automatedById: automatic ? userId : null,
        isActive: true,
      },
      include: ruleInclude,
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'inventory.reordering_rule.created',
      entity: 'ReorderingRule',
      entityId: created.id,
      payload: { productId: created.productId, min: dto.minQuantity, max: dto.maxQuantity, trigger: created.trigger },
    });

    return this.mapRuleDto(created, companyId);
  }

  async update(actor: InventoryActor, id: string, dto: UpdateReorderingRuleDto, mayOrder: boolean): Promise<ReorderingRuleDto> {
    const { tenantId, companyId, userId } = actor;

    const existing = await this.prisma.reorderingRule.findFirst({
      where: { id, tenantId, companyId },
      include: { location: { select: { warehouseId: true } }, warehouse: { select: { code: true, stockLocationId: true } } },
    });
    if (!existing) {
      throw new NotFoundException(`Reordering rule "${id}" was not found.`);
    }
    await this.assertResupply(companyId, existing.location.warehouseId, dto.resupplyWarehouseId);

    const minDecimal = dto.minQuantity !== undefined ? new Prisma.Decimal(dto.minQuantity) : existing.minQuantity;
    const maxDecimal = dto.maxQuantity !== undefined ? new Prisma.Decimal(dto.maxQuantity) : existing.maxQuantity;
    if (minDecimal.gt(maxDecimal)) {
      throw new BadRequestException('Minimum quantity cannot be greater than maximum quantity');
    }

    if (dto.vendorId) {
      const vendor = await this.prisma.contact.findFirst({
        where: { id: dto.vendorId, tenantId, companyId, isActive: true },
        select: { id: true },
      });
      if (!vendor) {
        throw new BadRequestException('Preferred vendor not found or inactive');
      }
    }

    const trigger = dto.trigger ?? existing.trigger;
    const switchedOn = trigger === 'AUTOMATIC' && existing.trigger !== 'AUTOMATIC';
    if (trigger === 'AUTOMATIC' && dto.isActive !== false) {
      this.assertAutomatic({ ...existing, resupplyWarehouseId: dto.resupplyWarehouseId === undefined ? existing.resupplyWarehouseId : dto.resupplyWarehouseId }, mayOrder);
      if (dto.snoozedUntil) throw new BadRequestException('An automatic rule cannot be snoozed. Switch it to manual first.');
    }

    const updated = await this.prisma.reorderingRule.update({
      where: { id },
      data: {
        vendorId: dto.vendorId !== undefined ? dto.vendorId : undefined,
        resupplyWarehouseId: dto.resupplyWarehouseId,
        minQuantity: dto.minQuantity !== undefined ? minDecimal : undefined,
        maxQuantity: dto.maxQuantity !== undefined ? maxDecimal : undefined,
        multipleQuantity: dto.multipleQuantity !== undefined ? new Prisma.Decimal(dto.multipleQuantity) : undefined,
        leadTimeDays: dto.leadTimeDays !== undefined ? dto.leadTimeDays : undefined,
        isActive: dto.isActive !== undefined ? dto.isActive : undefined,
        trigger: dto.trigger,
        ...(switchedOn ? { automatedById: userId } : {}),
        snoozedUntil: switchedOn || dto.snoozedUntil === null ? null : dto.snoozedUntil ? new Date(`${dto.snoozedUntil}T00:00:00.000Z`) : undefined,
        // The problem may be solved with this change: the next run tells
        ...(existing.lastRunFailed ? { lastRunAt: null, lastRunMessage: null, lastRunFailed: false } : {}),
      },
      include: ruleInclude,
    });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'inventory.reordering_rule.updated',
      entity: 'ReorderingRule',
      entityId: id,
      payload: { min: updated.minQuantity.toString(), max: updated.maxQuantity.toString(), trigger: updated.trigger, snoozedUntil: snoozeOf(updated) },
    });

    return this.mapRuleDto(updated, companyId);
  }

  async remove(actor: InventoryActor, id: string): Promise<{ success: boolean; message: string }> {
    const { tenantId, companyId, userId } = actor;

    const existing = await this.prisma.reorderingRule.findFirst({
      where: { id, tenantId, companyId },
    });
    if (!existing) {
      throw new NotFoundException(`Reordering rule "${id}" was not found.`);
    }

    await this.prisma.reorderingRule.delete({ where: { id } });

    await this.audit.log({
      tenantId,
      companyId,
      userId,
      action: 'inventory.reordering_rule.deleted',
      entity: 'ReorderingRule',
      entityId: id,
    });

    return { success: true, message: 'Reordering rule deleted.' };
  }

  async getReplenishmentSuggestions(actor: InventoryActor): Promise<ReplenishmentSuggestionDto[]> {
    const { tenantId, companyId } = actor;

    const rules = await this.prisma.reorderingRule.findMany({
      where: { tenantId, companyId, isActive: true },
      include: ruleInclude,
      orderBy: [{ product: { name: 'asc' } }, { location: { code: 'asc' } }],
    });

    if (rules.length === 0) return [];

    const metricsMap = await this.calculateStockMetricsBatch(rules, companyId);
    const [freeAtSource, vendors] = await Promise.all([this.freeAtResupplySource(companyId, rules), this.productVendors(companyId, rules)]);
    const suggestions: ReplenishmentSuggestionDto[] = [];

    for (const rule of rules) {
      const stock = metricsMap.get(rule.id)!;
      if (stock.forecasted.lt(rule.minQuantity)) {
        const deficiency = rule.maxQuantity.sub(stock.forecasted);
        const multiple = rule.multipleQuantity.gt(0) ? rule.multipleQuantity : new Prisma.Decimal(1);
        const batches = Math.ceil(Number(deficiency.div(multiple)));
        const toOrder = multiple.mul(Math.max(1, batches));

        suggestions.push({
          ruleId: rule.id,
          productId: rule.productId,
          productName: rule.product.name,
          productSku: rule.product.internalReference,
          baseUomSymbol: rule.product.baseUom.symbol,
          locationId: rule.locationId,
          locationCode: rule.location.code,
          warehouseId: rule.warehouseId,
          warehouseCode: rule.warehouse?.code ?? null,
          vendorId: rule.vendorId ?? vendors.get(rule.id)?.id ?? null,
          vendorName: rule.vendor?.name ?? vendors.get(rule.id)?.name ?? null,
          resupplyWarehouseId: rule.resupplyWarehouseId,
          resupplyWarehouseCode: rule.resupplyWarehouse?.code ?? null,
          resupplyAvailable: rule.resupplyWarehouse ? (freeAtSource.get(rule.id) ?? ZERO).toString() : null,
          minQuantity: rule.minQuantity.toString(),
          maxQuantity: rule.maxQuantity.toString(),
          multipleQuantity: rule.multipleQuantity.toString(),
          leadTimeDays: rule.leadTimeDays,
          onHandQuantity: stock.onHand.toString(),
          reservedQuantity: stock.reserved.toString(),
          incomingQuantity: stock.incoming.toString(),
          forecastedQuantity: stock.forecasted.toString(),
          toOrderQuantity: toOrder.toString(),
          trigger: rule.trigger as ReorderingTrigger,
          snoozedUntil: snoozeOf(rule),
          lastRun: lastRunOf(rule),
        });
      }
    }

    return suggestions;
  }

  async runReplenishment(actor: InventoryActor, dto: RunReplenishmentDto): Promise<RunReplenishmentResultDto> {
    const { tenantId, companyId } = actor;

    const ruleIds = dto.items.map((i) => i.ruleId);
    const rules = await this.prisma.reorderingRule.findMany({
      where: { id: { in: ruleIds }, tenantId, companyId, isActive: true },
      include: ruleInclude,
    });

    const ruleMap = new Map(rules.map((r) => [r.id, r]));
    const vendors = await this.productVendors(companyId, rules);
    // A rule that restocks from another warehouse makes a transfer, unless a vendor was chosen for this run
    const bought = dto.items.filter((i) => i.vendorId || !ruleMap.get(i.ruleId)?.resupplyWarehouseId);
    if (bought.length) {
      const purchaseInstalled = await this.prisma.moduleInstallation.findUnique({
        where: { tenantId_moduleId: { tenantId, moduleId: 'purchase' } },
        select: { status: true },
      });
      if (purchaseInstalled?.status !== 'INSTALLED') {
        throw new BadRequestException('The Purchase module must be installed to generate replenishment RFQs.');
      }
    }
    // One transfer per supplying warehouse and restocked location
    const transferGroups = new Map<string, { warehouseId: string; code: string; location: { id: string; code: string }; lines: Array<{ productId: string; uomId: string; quantity: Prisma.Decimal }> }>();

    // One RFQ per vendor and receiving warehouse: the goods of a rule are received where the rule stocks them
    const vendorGroups = new Map<string, { vendorId: string; warehouseId: string | null; items: Array<{ rule: RuleWithRelations; quantity: number }> }>();

    for (const item of dto.items) {
      const rule = ruleMap.get(item.ruleId);
      if (!rule) continue;

      const transferFrom = item.vendorId ? null : rule.resupplyWarehouseId;
      const vendorId = item.vendorId || rule.vendorId || vendors.get(rule.id)?.id;
      if (!vendorId && !transferFrom) {
        throw new BadRequestException(
          `Product "${rule.product.name}" has no vendor assigned. Please specify a vendor before ordering replenishment.`,
        );
      }

      let qty = item.quantity ? Number(item.quantity) : undefined;
      if (!qty || qty <= 0) {
        const stock = await this.calculateStockMetrics(rule, companyId);
        const deficiency = rule.maxQuantity.sub(stock.forecasted);
        const multiple = rule.multipleQuantity.gt(0) ? rule.multipleQuantity : new Prisma.Decimal(1);
        const batches = Math.ceil(Number(deficiency.div(multiple)));
        qty = Number(multiple.mul(Math.max(1, batches)));
      }

      if (transferFrom) {
        const groupKey = `${transferFrom}|${rule.locationId}`;
        const transfer = transferGroups.get(groupKey) ?? { warehouseId: transferFrom, code: rule.resupplyWarehouse?.code ?? '', location: { id: rule.locationId, code: rule.location.code }, lines: [] };
        transfer.lines.push({ productId: rule.productId, uomId: rule.product.baseUomId, quantity: new Prisma.Decimal(qty) });
        transferGroups.set(groupKey, transfer);
        continue;
      }
      if (!vendorId) continue;

      const warehouseId = rule.warehouseId ?? rule.location.warehouseId ?? null;
      const key = `${vendorId}|${warehouseId ?? ''}`;
      const group = vendorGroups.get(key) ?? { vendorId, warehouseId, items: [] };
      group.items.push({ rule, quantity: qty });
      vendorGroups.set(key, group);
    }

    const generatedRfqs: GeneratedRfqRef[] = [];

    for (const { vendorId, warehouseId, items } of vendorGroups.values()) {
      const rfq = await this.createRfq(actor, { vendorId, warehouseId, reference: REPLENISHMENT_REFERENCE, append: true, items: items.map((it) => ({ productId: it.rule.productId, product: it.rule.product, quantity: it.quantity, leadTimeDays: it.rule.leadTimeDays })) });
      if (rfq) generatedRfqs.push(rfq);
    }

    const generatedTransfers: GeneratedTransferRef[] = [];
    for (const g of transferGroups.values()) {
      const op = await this.operations.createResupply(actor, { fromWarehouseId: g.warehouseId, toLocationId: g.location.id, origin: 'Replenishment', lines: g.lines });
      generatedTransfers.push({ operationId: op.id, documentNumber: op.documentNumber, fromWarehouseCode: g.code, toLocationCode: g.location.code, itemCount: g.lines.length });
    }

    return { generatedRfqs, generatedTransfers };
  }

  /**
   * Orders what the automatic rules are short of (Odoo stock scheduler), one document per vendor or supplying warehouse. A rule that
   * cannot be ordered keeps the reason and does not stop the others. `userId`: who asked for it, else who made each rule automatic.
   */
  async runAutomatic(scope: { tenantId: string; companyId: string }, userId?: string | null): Promise<AutomaticReplenishmentResultDto> {
    return this.prisma.$transaction(
      async (tx) => {
        // Held until every document exists: a second run then counts them as on their way
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`reorder:${scope.companyId}`}))`;
        const result: AutomaticReplenishmentResultDto = { generatedRfqs: [], generatedTransfers: [], skipped: [] };
        const short = (await this.getReplenishmentSuggestions({ ...scope, userId: null })).filter((s) => s.trigger === 'AUTOMATIC');
        if (short.length === 0) return result;
        const rules = await this.prisma.reorderingRule.findMany({
          where: { id: { in: short.map((s) => s.ruleId) }, product: { isActive: true } },
          select: { id: true, locationId: true, resupplyWarehouseId: true, automatedById: true, warehouse: { select: { code: true, stockLocationId: true } } },
        });
        const ruleOf = new Map(rules.map((r) => [r.id, r]));
        const note = (lines: ReplenishmentSuggestionDto[], failed: boolean, message: (s: ReplenishmentSuggestionDto) => string) =>
          Promise.all(lines.map((s) => this.prisma.reorderingRule.updateMany({ where: { id: s.ruleId }, data: { lastRunAt: new Date(), lastRunFailed: failed, lastRunMessage: message(s).slice(0, 300) } })));
        const refuse = async (s: ReplenishmentSuggestionDto, reason: string) => {
          result.skipped.push({ ruleId: s.ruleId, productName: s.productName, reason });
          await note([s], true, () => reason);
        };

        const order = async (actor: InventoryActor, lines: ReplenishmentSuggestionDto[]): Promise<void> => {
          try {
            const done = await this.runReplenishment(actor, { items: lines.map((s) => ({ ruleId: s.ruleId, quantity: Number(s.toOrderQuantity) })) });
            const number = [...done.generatedRfqs, ...done.generatedTransfers][0]?.documentNumber;
            if (!number) throw new BadRequestException('The vendor was not found');
            result.generatedRfqs.push(...done.generatedRfqs);
            result.generatedTransfers.push(...done.generatedTransfers);
            await note(lines, false, (s) => `Ordered ${s.toOrderQuantity} ${s.baseUomSymbol} with ${number}`);
          } catch (err) {
            // One product that cannot be ordered must not hold back the rest of its vendor
            if (lines.length > 1) {
              for (const s of lines) await order(actor, [s]);
              return;
            }
            if (!(err instanceof HttpException)) this.logger.error(`Automatic replenishment of ${lines[0]!.productName} failed: ${err instanceof Error ? err.message : String(err)}`);
            await refuse(lines[0]!, err instanceof HttpException ? err.message : 'The order could not be made because of an unexpected error');
          }
        };

        const groups = new Map<string, { actor: InventoryActor; lines: ReplenishmentSuggestionDto[] }>();
        for (const s of short) {
          const rule = ruleOf.get(s.ruleId);
          if (!rule) continue;
          const problem = automaticProblem(rule) ?? (s.resupplyWarehouseId || s.vendorId ? null : 'No vendor: add one to the product or to the rule');
          if (problem) {
            await refuse(s, problem);
            continue;
          }
          const by = userId ?? rule.automatedById;
          const key = [by, ...(s.resupplyWarehouseId ? ['move', s.resupplyWarehouseId, s.locationId] : ['buy', s.vendorId, s.warehouseId])].join('|');
          const group = groups.get(key) ?? { actor: { ...scope, userId: by }, lines: [] };
          group.lines.push(s);
          groups.set(key, group);
        }
        for (const g of groups.values()) await order(g.actor, g.lines);
        return result;
      },
      { maxWait: 10_000, timeout: 300_000 },
    );
  }

  /** The first vendor in the price list of each product whose rule names no vendor (Odoo: the first seller), by rule id */
  private async productVendors(companyId: string, rules: RuleWithRelations[]): Promise<Map<string, { id: string; name: string }>> {
    const open = rules.filter((r) => !r.vendorId && !r.resupplyWarehouseId);
    if (open.length === 0) return new Map();
    const prices = await this.prisma.vendorProductPrice.findMany({
      where: { companyId, productId: { in: open.map((r) => r.productId) }, isActive: true, vendor: { isActive: true }, OR: [{ validTo: null }, { validTo: { gte: new Date(`${localDay()}T00:00:00.000Z`) } }] },
      orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
      select: { productId: true, vendor: { select: { id: true, name: true } } },
    });
    const first = new Map<string, { id: string; name: string }>();
    for (const r of open) {
      const vendor = prices.find((p) => p.productId === r.productId)?.vendor;
      if (vendor) first.set(r.id, vendor);
    }
    return first;
  }

  private assertAutomatic(rule: Parameters<typeof automaticProblem>[0], mayOrder: boolean): void {
    if (!mayOrder) throw new ForbiddenException('An automatic rule creates purchase orders: you need the permission to create them [purchase.create]');
    const problem = automaticProblem(rule);
    if (problem) throw new BadRequestException(problem);
  }

  /**
   * One request for quotation for what has to be restocked: the vendor's price and lead time, and the tax of the product for that
   * vendor. Without an `arrival` day the goods are expected after the longest lead time. Null when the vendor no longer exists.
   * `append`: a draft with the same reference that was not sent yet takes the goods (Odoo _run_buy), instead of a new one each time.
   */
  async createRfq(
    actor: InventoryActor,
    req: {
      vendorId: string;
      warehouseId: string | null;
      reference: string;
      arrival?: string;
      append?: boolean;
      items: Array<{ productId: string; product: { baseUomId: string; purchasePrice: Prisma.Decimal | null; purchaseTaxCodeId: string | null }; quantity: number; leadTimeDays: number | null }>;
    },
  ): Promise<GeneratedRfqRef | null> {
    const { tenantId, companyId, userId } = actor;
    const vendor = await this.prisma.contact.findFirst({
      where: { id: req.vendorId, tenantId, companyId },
      select: { id: true, name: true },
    });
    if (!vendor) return null;

    const draft = req.append
      ? await this.prisma.purchaseOrder.findFirst({
          where: { tenantId, companyId, vendorId: vendor.id, warehouseId: req.warehouseId, status: 'DRAFT', vendorReference: req.reference, currencyCode: currencyOf(null), isLocked: false, dropshipContactId: null, alternativeGroupId: null, agreementId: null },
          orderBy: { createdAt: 'desc' },
          include: { lines: { orderBy: { sequence: 'asc' } } },
        })
      : null;
    // Two rules can restock the same product: one line holds both
    const items = [...new Map(req.items.map((it) => [it.productId, { ...it, quantity: req.items.filter((o) => o.productId === it.productId).reduce((sum, o) => sum.add(o.quantity), ZERO).toNumber() }])).values()];
    const heldLine = (it: { productId: string; product: { baseUomId: string } }) => draft?.lines.find((l) => l.productId === it.productId && l.uomId === it.product.baseUomId);

    let maxLeadTimeDays = 0;
    const { map: fiscal } = await this.taxes.fiscalMapper(tenantId, companyId, vendor.id);
    const taxCodes = await this.prisma.taxCode.findMany({ where: { companyId, id: { in: items.map((it) => it.product.purchaseTaxCodeId).filter((v): v is string => Boolean(v)) } } });
    const orderLines = await Promise.all(
      items.map(async (it) => {
        const held = heldLine(it);
        const quantity = held ? held.quantity.add(it.quantity).toNumber() : it.quantity;
        const suggested = await this.purchaseService.getSuggestedVendorPrice(tenantId, companyId, vendor.id, it.productId, quantity, { uomId: it.product.baseUomId });
        const leadTimeDays = suggested?.leadTimeDays ?? it.leadTimeDays ?? 1;
        if (leadTimeDays > maxLeadTimeDays) maxLeadTimeDays = leadTimeDays;
        return {
          productId: it.productId,
          uomId: it.product.baseUomId,
          quantity,
          unitPrice: suggested ? Number(suggested.unitPrice) : Number(held?.unitPrice ?? it.product.purchasePrice ?? 0),
          discountPercent: 0,
          leadTimeDays,
          taxCodeId: fiscal(taxCodes.find((c) => c.id === it.product.purchaseTaxCodeId) ?? null)?.id ?? null,
          ...(held ? keptOf(held) : {}),
        };
      }),
    );
    const expected = maxLeadTimeDays > 0 ? new Date(Date.now() + maxLeadTimeDays * 86_400_000) : undefined;

    if (draft) {
      const replaced = new Set(items.map((it) => heldLine(it)?.id));
      const kept = draft.lines.filter((l) => !replaced.has(l.id)).map((l) => ({ productId: l.productId, uomId: l.uomId, quantity: l.quantity.toNumber(), unitPrice: l.unitPrice.toNumber(), leadTimeDays: l.leadTimeDays ?? undefined, ...keptOf(l) }));
      const later = expected && (!draft.expectedArrivalDate || expected > draft.expectedArrivalDate) ? expected.toISOString() : undefined;
      await this.purchaseService.updateOrder(tenantId, companyId, userId || '', draft.id, { version: draft.version, ...(later ? { expectedArrivalDate: later } : {}), lines: [...kept, ...orderLines] });
      return { purchaseOrderId: draft.id, documentNumber: draft.documentNumber, vendorName: vendor.name, itemCount: orderLines.length };
    }

    const po = await this.purchaseService.createOrder(tenantId, companyId, userId || '', {
      vendorId: vendor.id,
      vendorReference: req.reference,
      expectedArrivalDate: req.arrival ?? expected?.toISOString(),
      warehouseId: req.warehouseId,
      lines: orderLines,
    });
    return { purchaseOrderId: po.id, documentNumber: po.documentNumber, vendorName: vendor.name, itemCount: orderLines.length };
  }

  /**
   * Orders what was scrapped again (Odoo should_replenish): through the reordering rule of the product at the location, the closest
   * one above it first. Returns what was created, or why nothing was.
   */
  async replenishScrap(actor: InventoryActor, productId: string, locationId: string, quantity: Prisma.Decimal): Promise<string> {
    const above = await this.ledger.withAncestors(this.prisma, actor.companyId, [locationId]);
    const rules = await this.prisma.reorderingRule.findMany({ where: { companyId: actor.companyId, productId, isActive: true, locationId: { in: above } }, select: { id: true, locationId: true, location: { select: { code: true } } } });
    const rule = rules.sort((a, b) => b.location.code.length - a.location.code.length)[0];
    if (!rule) return 'Nothing was ordered: the product has no reordering rule for this location';
    try {
      const { generatedRfqs, generatedTransfers } = await this.runReplenishment(actor, { items: [{ ruleId: rule.id, quantity: quantity.toDecimalPlaces(4).toNumber() }] });
      return `Ordered again with ${[...generatedRfqs, ...generatedTransfers].map((d) => d.documentNumber).join(', ')}`;
    } catch (err) {
      if (!(err instanceof HttpException)) throw err;
      return `Nothing was ordered: ${err.message}`;
    }
  }

  private async assertResupply(companyId: string, warehouseId: string | null, fromId: string | null | undefined): Promise<void> {
    if (!fromId) return;
    const warehouse = warehouseId ? await this.prisma.warehouse.findFirst({ where: { id: warehouseId, companyId }, select: { code: true, resupplyFromIds: true } }) : null;
    if (!warehouse?.resupplyFromIds.includes(fromId)) {
      throw new BadRequestException(`Warehouse ${warehouse?.code ?? ''} is not set up to be restocked from that warehouse. Add it under "Resupply from" on the warehouse first.`);
    }
  }

  /** Free stock of each rule's product at the warehouse it is restocked from, by rule id */
  private async freeAtResupplySource(companyId: string, rules: RuleWithRelations[]): Promise<Map<string, Prisma.Decimal>> {
    const free = new Map<string, Prisma.Decimal>();
    const bySource = new Map<string, RuleWithRelations[]>();
    for (const r of rules) {
      const source = r.resupplyWarehouse?.stockLocationId;
      if (source) bySource.set(source, [...(bySource.get(source) ?? []), r]);
    }
    for (const [source, of] of bySource) {
      const products = Array.from(new Set(of.map((r) => r.productId)));
      const [onHand, reserved] = await Promise.all([this.ledger.onHandAtLocation(this.prisma, companyId, source, products), this.ledger.reservedAtLocation(this.prisma, companyId, source, products)]);
      for (const r of of) free.set(r.id, Prisma.Decimal.max(ZERO, (onHand.get(r.productId) ?? ZERO).sub(reserved.get(r.productId) ?? ZERO)));
    }
    return free;
  }

  private async calculateStockMetrics(
    rule: { productId: string; locationId: string; warehouseId?: string | null },
    companyId: string,
  ): Promise<{ onHand: Prisma.Decimal; reserved: Prisma.Decimal; incoming: Prisma.Decimal; forecasted: Prisma.Decimal }> {
    const onHandMap = await this.ledger.onHandAtLocation(this.prisma, companyId, rule.locationId, [rule.productId]);
    const onHand = onHandMap.get(rule.productId) ?? ZERO;

    const reservedMap = await this.ledger.reservedAtLocation(this.prisma, companyId, rule.locationId, [rule.productId]);
    const reserved = reservedMap.get(rule.productId) ?? ZERO;

    // Every quantity below is turned into the product's base unit first: a line in dozens is not the same as one in pieces
    const inBase = (quantity: Prisma.Decimal, lineFactor: Prisma.Decimal, baseFactor: Prisma.Decimal) => toBaseQuantity(quantity, lineFactor, baseFactor);
    const lineSelect = { plannedQuantity: true, uom: { select: { conversionFactor: true } }, product: { select: { baseUom: { select: { conversionFactor: true } } } } } as const;
    const sumLines = (rows: Array<{ plannedQuantity: Prisma.Decimal; uom: { conversionFactor: Prisma.Decimal }; product: { baseUom: { conversionFactor: Prisma.Decimal } } }>) =>
      rows.reduce((a, r) => a.add(inBase(r.plannedQuantity, r.uom.conversionFactor, r.product.baseUom.conversionFactor)), ZERO);

    // Open receipts and transfers into this location (a transfer into the location is stock on its way as well)
    const incomingOps = await this.prisma.stockOperationLine.findMany({
      where: {
        productId: rule.productId,
        companyId,
        operation: { ownerId: null, destinationLocationId: rule.locationId, type: { in: ['RECEIPT', 'INTERNAL_TRANSFER'] }, status: { in: ['DRAFT', 'READY'] } },
      },
      select: lineSelect,
    });
    let incoming = sumLines(incomingOps);

    // Requests for quotation not confirmed yet, when this location is where purchases are received. Without them, running the
    // replenishment twice before confirming the first RFQ asks the vendor for the same goods twice (Odoo: "quantity in RFQ").
    const receiptType = await this.prisma.operationTypeConfig.findFirst({
      where: { companyId, type: 'RECEIPT', isActive: true },
      orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { defaultDestinationLocationId: true },
    });
    // An RFQ is destined for its own warehouse; one without a warehouse goes to the default receiving location
    const rfqDestination = [
      ...(receiptType?.defaultDestinationLocationId === rule.locationId ? [{ warehouseId: null }] : []),
      ...(rule.warehouseId ? [{ warehouseId: rule.warehouseId }] : []),
    ];
    if (rfqDestination.length > 0) {
      const rfqLines = await this.prisma.purchaseOrderLine.findMany({
        where: { id: { notIn: await duplicateRfqLines(this.prisma, companyId, [rule.productId]) }, productId: rule.productId, companyId, purchaseOrder: { status: { in: ['DRAFT', 'RFQ_SENT', 'TO_APPROVE'] }, dropshipContactId: null, OR: rfqDestination } },
        select: { quantity: true, uom: { select: { conversionFactor: true } }, product: { select: { baseUom: { select: { conversionFactor: true } } } } },
      });
      incoming = incoming.add(
        sumLines(rfqLines.flatMap((l) => (l.product ? [{ plannedQuantity: l.quantity, uom: l.uom, product: l.product }] : []))),
      );
    }

    // Deliveries and transfers out of this location that are still drafts (the ready ones already hold a reservation)
    const draftOut = await this.prisma.stockOperationLine.findMany({
      where: {
        productId: rule.productId,
        companyId,
        operation: { ownerId: null, sourceLocationId: rule.locationId, type: { in: ['DELIVERY', 'INTERNAL_TRANSFER'] }, status: 'DRAFT' },
      },
      select: lineSelect,
    });
    // A waiting draft delivery may hold a partial reservation, which `reserved` already counts: only what it still lacks is subtracted
    const draftReserved = (
      await this.prisma.stockReservation.aggregate({
        where: { productId: rule.productId, companyId, ownerId: null, status: 'ACTIVE', operationLine: { operation: { sourceLocationId: rule.locationId, type: { in: ['DELIVERY', 'INTERNAL_TRANSFER'] }, status: 'DRAFT' } } },
        _sum: { baseQuantity: true },
      })
    )._sum.baseQuantity ?? ZERO;
    const draftLack = sumLines(draftOut).sub(draftReserved);
    const forecasted = onHand.sub(reserved).sub(draftLack.gt(0) ? draftLack : ZERO).add(incoming);

    return { onHand, reserved, incoming, forecasted };
  }

  /**
   * Batched stock metrics for a set of reordering rules (5 bulk queries total instead of 7*N).
   * Preserves exact parity with calculateStockMetrics including sub-location stock, active holds,
   * incoming receipts/transfers, open RFQs, and unreserved draft deliveries/transfers.
   */
  private async calculateStockMetricsBatch(
    rules: Array<{ id: string; productId: string; locationId: string; warehouseId?: string | null }>,
    companyId: string,
  ): Promise<Map<string, { onHand: Prisma.Decimal; reserved: Prisma.Decimal; incoming: Prisma.Decimal; forecasted: Prisma.Decimal }>> {
    const result = new Map<string, { onHand: Prisma.Decimal; reserved: Prisma.Decimal; incoming: Prisma.Decimal; forecasted: Prisma.Decimal }>();
    if (rules.length === 0) return result;

    const productIds = Array.from(new Set(rules.map((r) => r.productId)));
    const locationIds = Array.from(new Set(rules.map((r) => r.locationId)));

    // Resolve location subtrees once per unique location
    const subtreeByLoc = new Map<string, string[]>();
    await Promise.all(
      locationIds.map(async (locId) => {
        subtreeByLoc.set(locId, await this.ledger.subtreeIds(this.prisma, companyId, locId));
      }),
    );
    const allLocIds = Array.from(new Set(Array.from(subtreeByLoc.values()).flat()));

    const inBase = (quantity: Prisma.Decimal, lineFactor: Prisma.Decimal, baseFactor: Prisma.Decimal) =>
      toBaseQuantity(quantity, lineFactor, baseFactor);

    const countedTwice = await duplicateRfqLines(this.prisma, companyId, productIds);
    const [onHandRows, resRows, holdRows, opLines, receiptType, rfqLines, draftResRows] = await Promise.all([
      this.prisma.$queryRaw<Array<{ productId: string; locId: string; qty: Prisma.Decimal }>>`
        SELECT t."productId", t.loc AS "locId", SUM(t.q) AS qty FROM (
          SELECT "productId", "destinationLocationId" AS loc, "baseQuantity" AS q FROM mod_inventory_movements
          WHERE "companyId" = ${companyId} AND "destinationLocationId" IN (${Prisma.join(allLocIds)}) AND "productId" IN (${Prisma.join(productIds)}) AND "ownerId" IS NULL
          UNION ALL
          SELECT "productId", "sourceLocationId" AS loc, -"baseQuantity" AS q FROM mod_inventory_movements
          WHERE "companyId" = ${companyId} AND "sourceLocationId" IN (${Prisma.join(allLocIds)}) AND "productId" IN (${Prisma.join(productIds)}) AND "ownerId" IS NULL
        ) t GROUP BY t."productId", t.loc`,
      this.prisma.stockReservation.groupBy({
        by: ['productId', 'locationId'],
        where: { companyId, ownerId: null, status: 'ACTIVE', locationId: { in: allLocIds }, productId: { in: productIds } },
        _sum: { baseQuantity: true },
      }),
      this.prisma.stockHold.groupBy({
        by: ['productId', 'locationId'],
        where: { companyId, locationId: { in: allLocIds }, productId: { in: productIds } },
        _sum: { baseQuantity: true },
      }),
      this.prisma.stockOperationLine.findMany({
        where: {
          companyId,
          productId: { in: productIds },
          operation: {
            ownerId: null,
            status: { in: ['DRAFT', 'READY'] },
            OR: [
              { destinationLocationId: { in: locationIds }, type: { in: ['RECEIPT', 'INTERNAL_TRANSFER'] } },
              { sourceLocationId: { in: locationIds }, type: { in: ['DELIVERY', 'INTERNAL_TRANSFER'] }, status: 'DRAFT' },
            ],
          },
        },
        select: {
          productId: true,
          plannedQuantity: true,
          uom: { select: { conversionFactor: true } },
          product: { select: { baseUom: { select: { conversionFactor: true } } } },
          operation: { select: { status: true, type: true, sourceLocationId: true, destinationLocationId: true } },
        },
      }),
      this.prisma.operationTypeConfig.findFirst({
        where: { companyId, type: 'RECEIPT', isActive: true },
        orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        select: { defaultDestinationLocationId: true },
      }),
      this.prisma.purchaseOrderLine.findMany({
        where: {
          id: { notIn: countedTwice },
          companyId,
          productId: { in: productIds },
          purchaseOrder: { status: { in: ['DRAFT', 'RFQ_SENT', 'TO_APPROVE'] }, dropshipContactId: null },
          // Cross-docked goods never enter the stock this rule watches
          OR: [{ salesOrderLineId: null }, { salesOrderLine: { stockSupplies: { none: { action: 'BUY', locationId: { notIn: locationIds } } } } }],
        },
        select: {
          productId: true,
          quantity: true,
          uom: { select: { conversionFactor: true } },
          product: { select: { baseUom: { select: { conversionFactor: true } } } },
          purchaseOrder: { select: { warehouseId: true } },
        },
      }),
      this.prisma.stockReservation.findMany({
        where: {
          companyId,
          status: 'ACTIVE',
          productId: { in: productIds },
          operationLine: { operation: { sourceLocationId: { in: locationIds }, type: { in: ['DELIVERY', 'INTERNAL_TRANSFER'] }, status: 'DRAFT' } },
        },
        select: {
          productId: true,
          baseQuantity: true,
          operationLine: { select: { operation: { select: { sourceLocationId: true } } } },
        },
      }),
    ]);

    const key = (pid: string, lid: string) => `${pid}|${lid}`;
    const onHandByExact = new Map<string, Prisma.Decimal>();
    for (const r of onHandRows) onHandByExact.set(key(r.productId, r.locId), new Prisma.Decimal(r.qty ?? 0));

    const resByExact = new Map<string, Prisma.Decimal>();
    for (const r of resRows) {
      const k = key(r.productId, r.locationId);
      resByExact.set(k, (resByExact.get(k) ?? ZERO).add(r._sum.baseQuantity ?? ZERO));
    }
    for (const h of holdRows) {
      const k = key(h.productId, h.locationId);
      resByExact.set(k, (resByExact.get(k) ?? ZERO).add(h._sum.baseQuantity ?? ZERO));
    }

    const incByKey = new Map<string, Prisma.Decimal>();
    const draftOutByKey = new Map<string, Prisma.Decimal>();
    for (const l of opLines) {
      const base = inBase(l.plannedQuantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor);
      if (l.operation.type === 'RECEIPT' || l.operation.type === 'INTERNAL_TRANSFER') {
        const k = key(l.productId, l.operation.destinationLocationId);
        incByKey.set(k, (incByKey.get(k) ?? ZERO).add(base));
      }
      if (l.operation.status === 'DRAFT' && (l.operation.type === 'DELIVERY' || l.operation.type === 'INTERNAL_TRANSFER')) {
        const k = key(l.productId, l.operation.sourceLocationId);
        draftOutByKey.set(k, (draftOutByKey.get(k) ?? ZERO).add(base));
      }
    }

    const draftResByKey = new Map<string, Prisma.Decimal>();
    for (const dr of draftResRows) {
      const k = key(dr.productId, dr.operationLine.operation.sourceLocationId);
      draftResByKey.set(k, (draftResByKey.get(k) ?? ZERO).add(dr.baseQuantity));
    }

    const rfqByProdWh = new Map<string, Prisma.Decimal>();
    for (const l of rfqLines) {
      if (!l.productId || !l.product) continue;
      const base = inBase(l.quantity, l.uom.conversionFactor, l.product.baseUom.conversionFactor);
      const k = `${l.productId}|${l.purchaseOrder.warehouseId ?? ''}`;
      rfqByProdWh.set(k, (rfqByProdWh.get(k) ?? ZERO).add(base));
    }

    const defaultReceiptLoc = receiptType?.defaultDestinationLocationId ?? null;

    for (const rule of rules) {
      const subtree = subtreeByLoc.get(rule.locationId) ?? [rule.locationId];
      let onHand = ZERO;
      let reserved = ZERO;
      for (const loc of subtree) {
        onHand = onHand.add(onHandByExact.get(key(rule.productId, loc)) ?? ZERO);
        reserved = reserved.add(resByExact.get(key(rule.productId, loc)) ?? ZERO);
      }

      let incoming = incByKey.get(key(rule.productId, rule.locationId)) ?? ZERO;
      if (defaultReceiptLoc === rule.locationId) {
        incoming = incoming.add(rfqByProdWh.get(`${rule.productId}|`) ?? ZERO);
      }
      if (rule.warehouseId) {
        incoming = incoming.add(rfqByProdWh.get(`${rule.productId}|${rule.warehouseId}`) ?? ZERO);
      }

      const draftOut = draftOutByKey.get(key(rule.productId, rule.locationId)) ?? ZERO;
      const draftReserved = draftResByKey.get(key(rule.productId, rule.locationId)) ?? ZERO;
      const draftLack = draftOut.sub(draftReserved);
      const forecasted = onHand.sub(reserved).sub(draftLack.gt(0) ? draftLack : ZERO).add(incoming);

      result.set(rule.id, { onHand, reserved, incoming, forecasted });
    }

    return result;
  }

  private async mapRuleDto(r: RuleWithRelations, companyId: string): Promise<ReorderingRuleDto> {
    const stock = await this.calculateStockMetrics(r, companyId);
    return this.mapRuleDtoWithMetrics(r, stock);
  }

  private mapRuleDtoWithMetrics(
    r: RuleWithRelations,
    stock: { onHand: Prisma.Decimal; reserved: Prisma.Decimal; incoming: Prisma.Decimal; forecasted: Prisma.Decimal },
  ): ReorderingRuleDto {
    return {
      id: r.id,
      companyId: r.companyId,
      productId: r.productId,
      productName: r.product.name,
      productSku: r.product.internalReference,
      baseUomSymbol: r.product.baseUom.symbol,
      locationId: r.locationId,
      locationCode: r.location.code,
      locationName: r.location.name,
      warehouseId: r.warehouseId,
      warehouseCode: r.warehouse?.code ?? null,
      warehouseName: r.warehouse?.name ?? null,
      vendorId: r.vendorId,
      vendorName: r.vendor?.name ?? null,
      resupplyWarehouseId: r.resupplyWarehouseId,
      resupplyWarehouseCode: r.resupplyWarehouse?.code ?? null,
      minQuantity: r.minQuantity.toString(),
      maxQuantity: r.maxQuantity.toString(),
      multipleQuantity: r.multipleQuantity.toString(),
      leadTimeDays: r.leadTimeDays,
      currentOnHand: stock.onHand.toString(),
      currentForecasted: stock.forecasted.toString(),
      trigger: r.trigger as ReorderingTrigger,
      snoozedUntil: snoozeOf(r),
      lastRun: lastRunOf(r),
      isActive: r.isActive,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }
}

