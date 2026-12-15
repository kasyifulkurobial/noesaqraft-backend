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
Object.defineProperty(exports, "__esModule", { value: true });
exports.StockHoldService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const stock_ledger_repository_1 = require("./stock-ledger.repository");
const lot_fefo_service_1 = require("./lot-fefo.service");
const inventory_constants_1 = require("./inventory.constants");
const ZERO = new client_1.Prisma.Decimal(0);
let StockHoldService = class StockHoldService {
    ledger;
    fefo;
    constructor(ledger, fefo) {
        this.ledger = ledger;
        this.fefo = fefo;
    }
    async reserve(tx, actor, req) {
        const { tenantId, companyId } = actor;
        const location = await tx.stockLocation.findFirst({ where: { id: req.locationId, tenantId, companyId, isActive: true, type: 'INTERNAL' }, select: { id: true } });
        if (!location)
            throw new common_1.BadRequestException('The location was not found, is inactive, or is not an internal location of this company');
        const productIds = Array.from(new Set(req.wants.map((w) => w.productId)));
        const [products, uoms] = await Promise.all([
            tx.product.findMany({ where: { id: { in: productIds }, tenantId, companyId }, select: { id: true, trackingMethod: true, baseUom: { select: { conversionFactor: true } } } }),
            tx.uom.findMany({ where: { id: { in: req.wants.map((w) => w.uomId) }, tenantId }, select: { id: true, conversionFactor: true } }),
        ]);
        await this.ledger.lockProducts(tx, companyId, productIds);
        await tx.stockHold.deleteMany({ where: { companyId, sourceType: req.sourceType, sourceId: req.sourceId } });
        const [onHand, reserved] = await Promise.all([
            this.ledger.onHandAtLocation(tx, companyId, location.id, productIds),
            this.ledger.reservedAtLocation(tx, companyId, location.id, productIds),
        ]);
        const free = new Map(productIds.map((id) => [id, client_1.Prisma.Decimal.max(ZERO, (onHand.get(id) ?? ZERO).sub(reserved.get(id) ?? ZERO))]));
        const held = new Map();
        const rows = [];
        const taken = new Map();
        for (const w of req.wants) {
            const product = products.find((p) => p.id === w.productId);
            const uom = uoms.find((u) => u.id === w.uomId);
            if (!product || !uom || !w.quantity.gt(0))
                continue;
            const need = (0, inventory_constants_1.toBaseQuantity)(w.quantity, uom.conversionFactor, product.baseUom.conversionFactor);
            const take = client_1.Prisma.Decimal.min(need, free.get(w.productId) ?? ZERO);
            if (!take.gt(0))
                continue;
            let heldBase = take;
            if (product.trackingMethod === 'NONE') {
                rows.push({ tenantId, companyId, productId: w.productId, locationId: location.id, baseQuantity: take, sourceType: req.sourceType, sourceId: req.sourceId });
            }
            else {
                const picked = await this.fefo.autoPick(tx, actor, w.productId, location.id, take, product.trackingMethod === 'SERIAL', { taken });
                heldBase = picked.picks.reduce((a, p) => a.add(p.base), ZERO);
                for (const p of picked.picks)
                    taken.set((0, lot_fefo_service_1.lotAtKey)(p.lotId, p.locationId), (taken.get((0, lot_fefo_service_1.lotAtKey)(p.lotId, p.locationId)) ?? ZERO).add(p.base));
                for (const p of picked.picks)
                    rows.push({ tenantId, companyId, productId: w.productId, locationId: location.id, lotId: p.lotId, baseQuantity: p.base, sourceType: req.sourceType, sourceId: req.sourceId });
            }
            if (!heldBase.gt(0))
                continue;
            free.set(w.productId, (free.get(w.productId) ?? ZERO).sub(heldBase));
            const perLine = uom.conversionFactor.div(product.baseUom.conversionFactor);
            held.set(w.productId, heldBase.div(perLine).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP));
        }
        if (rows.length)
            await tx.stockHold.createMany({ data: rows });
        return held;
    }
    async release(tx, actor, sourceType, sourceId) {
        await tx.stockHold.deleteMany({ where: { companyId: actor.companyId, sourceType, sourceId } });
    }
};
exports.StockHoldService = StockHoldService;
exports.StockHoldService = StockHoldService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [stock_ledger_repository_1.StockLedgerRepository,
        lot_fefo_service_1.LotFefoService])
], StockHoldService);
//# sourceMappingURL=stock-hold.service.js.map