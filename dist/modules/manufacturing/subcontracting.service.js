"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var SubcontractingService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.SubcontractingService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const domain_events_service_1 = require("../../core/events/domain-events.service");
const posting_hooks_service_1 = require("../../core/events/posting-hooks.service");
const stock_operations_service_1 = require("../inventory/stock-operations.service");
const stock_ledger_repository_1 = require("../inventory/stock-ledger.repository");
const lot_fefo_service_1 = require("../inventory/lot-fefo.service");
const warehouses_service_1 = require("../inventory/warehouses.service");
const inventory_valuation_service_1 = require("../inventory/inventory-valuation.service");
const module_support_1 = require("../../common/module-support");
const bom_explosion_1 = require("./bom-explosion");
const ZERO = new client_1.Prisma.Decimal(0);
const q4 = (v) => v.toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP);
let SubcontractingService = SubcontractingService_1 = class SubcontractingService {
    prisma;
    audit;
    hooks;
    events;
    stock;
    ledger;
    fefo;
    warehouses;
    valuation;
    logger = new common_1.Logger(SubcontractingService_1.name);
    constructor(prisma, audit, hooks, events, stock, ledger, fefo, warehouses, valuation) {
        this.prisma = prisma;
        this.audit = audit;
        this.hooks = hooks;
        this.events = events;
        this.stock = stock;
        this.ledger = ledger;
        this.fefo = fefo;
        this.warehouses = warehouses;
        this.valuation = valuation;
    }
    onModuleInit() {
        this.hooks.register('stock-receipt.validated', (tx, ctx) => this.onReceiptValidated(tx, ctx));
        this.hooks.registerReturnRoute((tx, ctx) => this.routeReturnOfSubcontractReceipt(tx, ctx));
        this.events.on('purchase.order.confirmed', (e) => this.onPurchaseConfirmed(e));
    }
    async installed(db, tenantId) {
        const row = await db.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId, moduleId: 'manufacturing' } }, select: { status: true } });
        return row?.status === 'INSTALLED';
    }
    async scaledComponents(db, tenantId, companyId, bom, runs) {
        const exploded = await (0, bom_explosion_1.explodeKits)(db, tenantId, companyId, bom.lines.map((l) => ({ componentId: l.componentId, quantity: l.quantity, uomId: l.uomId })));
        return exploded.map((l) => ({ ...l, quantity: q4(l.quantity.mul(runs)) })).filter((l) => l.quantity.gt(0));
    }
    async withLots(db, actor, locationId, comps) {
        const [products, uoms] = await Promise.all([
            db.product.findMany({ where: { id: { in: comps.map((c) => c.componentId) } }, select: { id: true, name: true, trackingMethod: true, baseUom: { select: { symbol: true, conversionFactor: true } } } }),
            db.uom.findMany({ where: { id: { in: comps.map((c) => c.uomId) } }, select: { id: true, symbol: true, conversionFactor: true } }),
        ]);
        const lines = [];
        const owner = [];
        for (const [i, c] of comps.entries()) {
            const p = products.find((x) => x.id === c.componentId);
            if (p.trackingMethod === 'NONE') {
                lines.push({ productId: c.componentId, uomId: c.uomId, quantity: c.quantity });
                owner.push(i);
                continue;
            }
            const perLine = uoms.find((u) => u.id === c.uomId).conversionFactor.div(p.baseUom.conversionFactor);
            const picked = await this.fefo.autoPick(db, actor, c.componentId, locationId, c.quantity.mul(perLine), p.trackingMethod === 'SERIAL');
            if (picked.shortage.gt(0))
                throw new common_1.BadRequestException(`Not enough stock of "${p.name}" in lots that have not expired${picked.skippedExpired ? ` (${picked.skippedExpired} expired lot(s) are skipped)` : ''}`);
            let left = c.quantity;
            for (const [k, pick] of picked.picks.entries()) {
                const q = k === picked.picks.length - 1 ? left : q4(pick.base.div(perLine));
                left = left.sub(q);
                lines.push({ productId: c.componentId, uomId: c.uomId, quantity: q, lotId: pick.lotId });
                owner.push(i);
            }
        }
        return { lines, owner, products, uoms };
    }
    async onReceiptValidated(tx, ctx) {
        if (!(await this.installed(tx, ctx.tenantId)))
            return;
        const op = await tx.stockOperation.findFirst({
            where: { id: ctx.documentId, tenantId: ctx.tenantId, companyId: ctx.companyId },
            include: { lines: { orderBy: { sequence: 'asc' }, include: { uom: { select: { conversionFactor: true } } } } },
        });
        if (!op?.partnerId)
            return;
        const actor = { tenantId: ctx.tenantId, companyId: ctx.companyId, userId: ctx.userId ?? null, can: () => true };
        for (const line of op.lines) {
            if (line.doneQuantity.lte(0))
                continue;
            const bom = await tx.mrpBom.findFirst({
                where: { tenantId: ctx.tenantId, companyId: ctx.companyId, isActive: true, type: 'SUBCONTRACT', productId: line.productId, subcontractors: { some: { partnerId: op.partnerId } } },
                orderBy: { createdAt: 'desc' },
                include: { lines: { orderBy: { sequence: 'asc' } }, uom: { select: { conversionFactor: true } } },
            });
            if (!bom)
                continue;
            const subLocation = await this.warehouses.ensureSubcontractLocation(tx, ctx.tenantId, ctx.companyId, op.partnerId);
            const made = q4(line.doneQuantity.mul(line.uom.conversionFactor).div(bom.uom.conversionFactor));
            const comps = await this.scaledComponents(tx, ctx.tenantId, ctx.companyId, bom, made.div(bom.quantity));
            if (comps.length === 0)
                continue;
            const withLots = await this.withLots(tx, actor, subLocation, comps);
            let used;
            try {
                used = await this.stock.postSubcontractConsumption(tx, actor, { locationId: subLocation, reference: op.documentNumber, lines: withLots.lines });
            }
            catch (err) {
                if (err instanceof common_1.BadRequestException) {
                    throw new common_1.BadRequestException(`The subcontractor does not hold the components for ${bom.code}: ${err.message}. Send them first (Manufacturing > Subcontracting).`);
                }
                throw err;
            }
            const { serviceValue } = await this.valuation.addValueToReceiptLine(tx, actor, { operationId: op.id, operationLineId: line.id, amount: used.materialCost, consumeOperationId: used.operationId, reference: op.documentNumber });
            const number = await (0, module_support_1.nextDocumentNumber)(tx, ctx.tenantId, ctx.companyId, 'MRP_PRODUCTION', 'MO');
            const total = used.materialCost.add(serviceValue);
            const now = new Date();
            const mo = await tx.mrpProduction.create({
                data: {
                    tenantId: ctx.tenantId,
                    companyId: ctx.companyId,
                    number,
                    productId: line.productId,
                    bomId: bom.id,
                    quantity: made,
                    uomId: bom.uomId,
                    status: 'DONE',
                    componentLocationId: subLocation,
                    finishedLocationId: op.destinationLocationId,
                    scheduledDate: now,
                    producedQuantity: made,
                    materialCost: used.materialCost,
                    laborCost: 0,
                    serviceCost: serviceValue,
                    totalCost: total,
                    unitCost: made.gt(0) ? total.div(made).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP) : ZERO,
                    consumeOperationId: used.operationId,
                    produceOperationId: op.id,
                    subcontractorId: op.partnerId,
                    bomRevision: bom.revision,
                    origin: op.documentNumber,
                    finishedLotNumber: line.lotNumberSnapshot,
                    startedAt: now,
                    finishedAt: now,
                    createdById: ctx.userId ?? null,
                },
            });
            for (const [i, c] of comps.entries()) {
                const mine = withLots.lines.map((l, k) => ({ l, k })).filter(({ k }) => withLots.owner[k] === i);
                const cost = mine.reduce((a, { k }) => a.add(used.components[k].totalValue), ZERO);
                const row = await tx.mrpProductionComponent.create({
                    data: { productionId: mo.id, sequence: i + 1, productId: c.componentId, uomId: c.uomId, plannedQuantity: c.quantity, consumedQuantity: c.quantity, totalCost: cost.toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP), unitCost: q4(cost.div(c.quantity)) },
                });
                const lots = mine.filter(({ l }) => l.lotId);
                if (lots.length)
                    await tx.mrpProductionComponentLot.createMany({ data: lots.map(({ l }) => ({ componentId: row.id, lotId: l.lotId, quantity: l.quantity })) });
            }
            await this.audit.log({ tenantId: ctx.tenantId, companyId: ctx.companyId, userId: ctx.userId ?? null, action: 'manufacturing.subcontract.completed', entity: 'MrpProduction', entityId: mo.id, payload: { receipt: op.documentNumber, bom: bom.code, made: made.toString(), componentCost: used.materialCost.toString(), serviceCost: serviceValue.toString() } });
        }
    }
    async routeReturnOfSubcontractReceipt(tx, ctx) {
        if (!(await this.installed(tx, ctx.tenantId)))
            return null;
        const made = await tx.mrpProduction.findMany({ where: { tenantId: ctx.tenantId, companyId: ctx.companyId, produceOperationId: ctx.operationId, subcontractorId: { not: null } }, select: { productId: true, subcontractorId: true } });
        if (made.length === 0)
            return null;
        const subcontracted = new Set(made.map((m) => m.productId));
        const subcontractedLines = ctx.productIds.filter((p) => subcontracted.has(p));
        if (subcontractedLines.length === 0)
            return null;
        if (subcontractedLines.length !== ctx.productIds.length) {
            throw new common_1.BadRequestException('Return the subcontracted goods and the other goods of this receipt separately: the subcontracted goods go back to the subcontractor.');
        }
        const vendorId = made.find((m) => subcontracted.has(m.productId)).subcontractorId;
        return { destinationLocationId: await this.warehouses.ensureSubcontractLocation(tx, ctx.tenantId, ctx.companyId, vendorId) };
    }
    async onPurchaseConfirmed(e) {
        if (!(await this.installed(this.prisma, e.tenantId)))
            return;
        const actor = { tenantId: e.tenantId, companyId: e.companyId, userId: e.userId, can: () => true };
        const po = await this.prisma.purchaseOrder.findFirst({
            where: { id: e.orderId, tenantId: e.tenantId, companyId: e.companyId },
            select: { documentNumber: true, vendorId: true, lines: { where: { productId: { not: null } }, select: { productId: true, quantity: true, uomId: true } } },
        });
        if (!po)
            return;
        const warehouse = await this.prisma.warehouse.findFirst({ where: { tenantId: e.tenantId, companyId: e.companyId, isActive: true, stockLocationId: { not: null } }, orderBy: { createdAt: 'asc' }, select: { stockLocationId: true } });
        if (!warehouse?.stockLocationId)
            return;
        for (const line of po.lines) {
            const bom = await this.prisma.mrpBom.findFirst({
                where: { tenantId: e.tenantId, companyId: e.companyId, isActive: true, type: 'SUBCONTRACT', autoResupply: true, productId: line.productId, subcontractors: { some: { partnerId: po.vendorId } } },
                orderBy: { createdAt: 'desc' },
                include: { uom: { select: { conversionFactor: true } } },
            });
            if (!bom)
                continue;
            const lineUom = await this.prisma.uom.findUnique({ where: { id: line.uomId }, select: { conversionFactor: true } });
            const quantity = q4(line.quantity.mul(lineUom?.conversionFactor ?? bom.uom.conversionFactor).div(bom.uom.conversionFactor));
            try {
                const sent = await this.send(actor, { bomId: bom.id, vendorId: po.vendorId, quantity, sourceLocationId: warehouse.stockLocationId, onlyShortfall: true, note: `Resupply ${po.documentNumber}` });
                if (sent)
                    this.logger.log(`Purchase order ${po.documentNumber}: components for ${bom.code} sent in ${sent.documentNumber}`);
            }
            catch (err) {
                if (err instanceof common_1.BadRequestException || err instanceof common_1.NotFoundException) {
                    this.logger.warn(`Purchase order ${po.documentNumber}: components for ${bom.code} were not sent: ${err.message}`);
                    continue;
                }
                throw err;
            }
        }
    }
    async heldAt(db, companyId, locationId, productIds) {
        return locationId && productIds.length ? this.ledger.onHandAtLocation(db, companyId, locationId, productIds) : new Map();
    }
    async overview(actor) {
        const boms = await this.prisma.mrpBom.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, type: 'SUBCONTRACT' },
            orderBy: { code: 'asc' },
            include: { product: { select: { name: true } }, uom: { select: { symbol: true } }, subcontractors: true, lines: { orderBy: { sequence: 'asc' }, include: { component: { select: { name: true } }, uom: { select: { symbol: true } } } } },
        });
        const locations = await this.prisma.stockLocation.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId, code: { startsWith: warehouses_service_1.SUBCONTRACT_LOCATION_PREFIX } }, select: { id: true, code: true } });
        const idPrefixes = locations.map((l) => l.code.slice(warehouses_service_1.SUBCONTRACT_LOCATION_PREFIX.length).toLowerCase());
        const partners = await this.prisma.contact.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId, OR: [{ id: { in: boms.flatMap((b) => b.subcontractors.map((s) => s.partnerId)) } }, ...idPrefixes.map((p) => ({ id: { startsWith: p } }))] },
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
        });
        const vendors = [];
        for (const partner of partners) {
            const locationId = await this.warehouses.findSubcontractLocation(this.prisma, actor.companyId, partner.id);
            let held = [];
            if (locationId) {
                const moved = await this.prisma.stockMovement.findMany({ where: { companyId: actor.companyId, OR: [{ destinationLocationId: locationId }, { sourceLocationId: locationId }] }, distinct: ['productId'], select: { productId: true } });
                const ids = moved.map((m) => m.productId);
                const onHand = await this.heldAt(this.prisma, actor.companyId, locationId, ids);
                const products = await this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, baseUom: { select: { symbol: true } } } });
                held = ids.filter((id) => (onHand.get(id) ?? ZERO).gt(0)).map((id) => ({ productId: id, productName: products.find((p) => p.id === id)?.name ?? '', uomSymbol: products.find((p) => p.id === id)?.baseUom.symbol ?? '', quantity: (onHand.get(id) ?? ZERO).toFixed(4) }));
            }
            vendors.push({ partnerId: partner.id, name: partner.name, locationId, locationCode: locationId ? locations.find((l) => l.id === locationId)?.code ?? null : null, held });
        }
        return {
            vendors,
            recipes: boms.map((b) => ({
                bomId: b.id,
                code: b.code,
                productId: b.productId,
                productName: b.product.name,
                quantity: b.quantity.toFixed(4),
                uomSymbol: b.uom.symbol,
                autoResupply: b.autoResupply,
                subcontractors: b.subcontractors.map((s) => ({ partnerId: s.partnerId, name: partners.find((p) => p.id === s.partnerId)?.name ?? '' })),
                components: b.lines.map((l) => ({ productId: l.componentId, productName: l.component.name, uomSymbol: l.uom.symbol, perRun: l.quantity.toFixed(4) })),
            })),
        };
    }
    async requirements(actor, purchaseOrderId) {
        const po = await this.prisma.purchaseOrder.findFirst({
            where: { id: purchaseOrderId, tenantId: actor.tenantId, companyId: actor.companyId },
            select: { id: true, documentNumber: true, vendorId: true, lines: { where: { productId: { not: null } }, orderBy: { sequence: 'asc' }, select: { id: true, productId: true, quantity: true, uomId: true } } },
        });
        if (!po)
            throw new common_1.NotFoundException('Purchase order not found');
        const vendor = await this.prisma.contact.findUnique({ where: { id: po.vendorId }, select: { name: true } });
        const locationId = await this.warehouses.findSubcontractLocation(this.prisma, actor.companyId, po.vendorId);
        const posted = await this.ledger.postedForOrderLines(this.prisma, 'purchaseOrderLineId', po.lines.map((l) => l.id));
        const out = [];
        for (const l of po.lines) {
            const bom = await this.prisma.mrpBom.findFirst({
                where: { tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, type: 'SUBCONTRACT', productId: l.productId, subcontractors: { some: { partnerId: po.vendorId } } },
                orderBy: { createdAt: 'desc' },
                include: { product: { select: { name: true, baseUom: { select: { conversionFactor: true } } } }, uom: { select: { symbol: true, conversionFactor: true } }, lines: { orderBy: { sequence: 'asc' } } },
            });
            if (!bom)
                continue;
            const lineUom = await this.prisma.uom.findUnique({ where: { id: l.uomId }, select: { conversionFactor: true, symbol: true } });
            const toBom = (qty, factor) => q4(qty.mul(factor).div(bom.uom.conversionFactor));
            const ordered = toBom(l.quantity, lineUom?.conversionFactor ?? bom.uom.conversionFactor);
            const received = toBom(posted.get(l.id) ?? ZERO, bom.product.baseUom.conversionFactor);
            const remaining = client_1.Prisma.Decimal.max(ZERO, ordered.sub(received));
            const comps = await this.scaledComponents(this.prisma, actor.tenantId, actor.companyId, bom, remaining.div(bom.quantity));
            const [onHand, products, uoms] = await Promise.all([
                this.heldAt(this.prisma, actor.companyId, locationId, comps.map((c) => c.componentId)),
                this.prisma.product.findMany({ where: { id: { in: comps.map((c) => c.componentId) } }, select: { id: true, name: true, baseUom: { select: { conversionFactor: true } } } }),
                this.prisma.uom.findMany({ where: { id: { in: comps.map((c) => c.uomId) } }, select: { id: true, symbol: true, conversionFactor: true } }),
            ]);
            out.push({
                lineId: l.id,
                productId: l.productId,
                productName: bom.product.name,
                bomId: bom.id,
                bomCode: bom.code,
                uomSymbol: bom.uom.symbol,
                ordered: ordered.toFixed(4),
                received: received.toFixed(4),
                remaining: remaining.toFixed(4),
                components: comps.map((c) => {
                    const p = products.find((x) => x.id === c.componentId);
                    const u = uoms.find((x) => x.id === c.uomId);
                    const held = q4((onHand.get(c.componentId) ?? ZERO).div(u.conversionFactor.div(p.baseUom.conversionFactor)));
                    return { productId: c.componentId, productName: p.name, uomSymbol: u.symbol, needed: c.quantity.toFixed(4), atSubcontractor: held.toFixed(4), toSend: client_1.Prisma.Decimal.max(ZERO, c.quantity.sub(held)).toFixed(4) };
                }),
            });
        }
        return { purchaseOrderId: po.id, purchaseOrderNumber: po.documentNumber, vendorId: po.vendorId, vendorName: vendor?.name ?? '', lines: out };
    }
    async send(actor, req) {
        const bom = await this.prisma.mrpBom.findFirst({
            where: { id: req.bomId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, type: 'SUBCONTRACT' },
            include: { lines: { orderBy: { sequence: 'asc' } }, subcontractors: true },
        });
        if (!bom)
            throw new common_1.NotFoundException('Subcontract bill of materials not found');
        if (!bom.subcontractors.some((s) => s.partnerId === req.vendorId))
            throw new common_1.BadRequestException('That vendor is not a subcontractor of this bill of materials');
        const res = await this.prisma.$transaction(async (tx) => {
            const vendorLocation = await this.warehouses.ensureSubcontractLocation(tx, actor.tenantId, actor.companyId, req.vendorId);
            if (req.sourceLocationId === vendorLocation)
                throw new common_1.BadRequestException('Choose where the components come from; they cannot come from the subcontractor itself');
            let comps = await this.scaledComponents(tx, actor.tenantId, actor.companyId, bom, req.quantity.div(bom.quantity));
            if (req.onlyShortfall) {
                const [onHand, products, uoms] = await Promise.all([
                    this.ledger.onHandAtLocation(tx, actor.companyId, vendorLocation, comps.map((c) => c.componentId)),
                    tx.product.findMany({ where: { id: { in: comps.map((c) => c.componentId) } }, select: { id: true, baseUom: { select: { conversionFactor: true } } } }),
                    tx.uom.findMany({ where: { id: { in: comps.map((c) => c.uomId) } }, select: { id: true, conversionFactor: true } }),
                ]);
                comps = comps
                    .map((c) => {
                    const perLine = uoms.find((u) => u.id === c.uomId).conversionFactor.div(products.find((p) => p.id === c.componentId).baseUom.conversionFactor);
                    return { ...c, quantity: q4(client_1.Prisma.Decimal.max(ZERO, c.quantity.sub((onHand.get(c.componentId) ?? ZERO).div(perLine)))) };
                })
                    .filter((c) => c.quantity.gt(0));
                if (comps.length === 0)
                    return null;
            }
            const withLots = await this.withLots(tx, actor, req.sourceLocationId, comps);
            const moved = await this.stock.postTransfer(tx, actor, { fromLocationId: req.sourceLocationId, toLocationId: vendorLocation, notes: req.note ?? `Resupply subkontrak ${bom.code}`, lines: withLots.lines });
            const lots = await tx.lotSerial.findMany({ where: { id: { in: withLots.lines.map((l) => l.lotId).filter((v) => Boolean(v)) } }, select: { id: true, lotNumber: true } });
            return {
                operationId: moved.operationId,
                documentNumber: moved.documentNumber,
                lines: withLots.lines.map((l) => ({
                    productName: withLots.products.find((p) => p.id === l.productId)?.name ?? '',
                    quantity: l.quantity.toFixed(4),
                    uomSymbol: withLots.uoms.find((u) => u.id === l.uomId)?.symbol ?? '',
                    lotNumber: lots.find((x) => x.id === l.lotId)?.lotNumber ?? null,
                })),
            };
        }, module_support_1.TX);
        if (res)
            await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action: 'manufacturing.subcontract.resupplied', entity: 'MrpBom', entityId: bom.id, payload: { transfer: res.documentNumber, vendorId: req.vendorId, quantity: req.quantity.toString(), auto: Boolean(req.onlyShortfall) } });
        return res;
    }
    async resupply(actor, dto) {
        const res = await this.send(actor, { bomId: dto.bomId, vendorId: dto.subcontractorId, quantity: new client_1.Prisma.Decimal(dto.quantity), sourceLocationId: dto.sourceLocationId });
        return res;
    }
};
exports.SubcontractingService = SubcontractingService;
exports.SubcontractingService = SubcontractingService = SubcontractingService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        posting_hooks_service_1.PostingHooksService,
        domain_events_service_1.DomainEventsService,
        stock_operations_service_1.StockOperationsService,
        stock_ledger_repository_1.StockLedgerRepository,
        lot_fefo_service_1.LotFefoService,
        warehouses_service_1.WarehousesService,
        inventory_valuation_service_1.InventoryValuationService])
], SubcontractingService);
//# sourceMappingURL=subcontracting.service.js.map