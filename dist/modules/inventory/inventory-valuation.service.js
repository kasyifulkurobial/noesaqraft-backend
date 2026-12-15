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
exports.InventoryValuationService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const invoicing_constants_1 = require("../invoicing/invoicing.constants");
const ledger_service_1 = require("../invoicing/ledger.service");
const inventory_constants_1 = require("./inventory.constants");
const isOwned = (type) => inventory_constants_1.OWNED_LOCATION_TYPES.includes(type);
function counterpartRoleForExternalLocation(externalType) {
    if (externalType === 'SUPPLIER')
        return 'STOCK_PURCHASE_CLEARING';
    if (externalType === 'CUSTOMER')
        return 'COGS';
    if (externalType === 'PRODUCTION')
        return 'WIP';
    return 'INVENTORY_ADJUSTMENT';
}
let InventoryValuationService = class InventoryValuationService {
    prisma;
    ledgerService;
    constructor(prisma, ledgerService) {
        this.prisma = prisma;
        this.ledgerService = ledgerService;
    }
    async recordOperationValuation(tx, actor, operationId) {
        const { tenantId, companyId } = actor;
        const movements = await tx.stockMovement.findMany({
            where: { operationId, tenantId, companyId },
            orderBy: [{ operationLine: { sequence: 'asc' } }, { id: 'asc' }],
            include: {
                sourceLocation: { select: { id: true, type: true, code: true } },
                destinationLocation: { select: { id: true, type: true, code: true } },
                operation: {
                    select: {
                        id: true,
                        documentNumber: true,
                        type: true,
                        partnerId: true,
                        validatedAt: true,
                        returnOfId: true,
                    },
                },
                operationLine: {
                    select: {
                        id: true,
                        returnOfLineId: true,
                        purchaseOrderLine: {
                            select: {
                                unitPrice: true,
                                discountPercent: true,
                                quantity: true,
                                totalAmount: true,
                                taxAmount: true,
                                taxPriceIncluded: true,
                                uom: { select: { conversionFactor: true } },
                            },
                        },
                    },
                },
                product: {
                    select: {
                        id: true,
                        name: true,
                        internalReference: true,
                        purchasePrice: true,
                        averageCost: true,
                        baseUom: { select: { symbol: true, conversionFactor: true } },
                        category: { select: { costingMethod: true, valuationMode: true } },
                    },
                },
            },
        });
        const boundaryMovements = movements.filter((m) => isOwned(m.sourceLocation.type) !== isOwned(m.destinationLocation.type));
        if (boundaryMovements.length === 0)
            return;
        const productIds = Array.from(new Set(boundaryMovements.map((m) => m.productId)));
        const onHandMap = await this.onHandBeforeOperation(tx, companyId, operationId, productIds);
        const avgCostMap = new Map();
        for (const m of boundaryMovements) {
            if (!avgCostMap.has(m.productId)) {
                avgCostMap.set(m.productId, new client_1.Prisma.Decimal(m.product.averageCost ?? 0));
            }
        }
        const createdLayers = [];
        for (const m of boundaryMovements) {
            const dstOwned = isOwned(m.destinationLocation.type);
            const direction = dstOwned ? 'IN' : 'OUT';
            const externalType = dstOwned ? m.sourceLocation.type : m.destinationLocation.type;
            const costingMethod = m.product.category?.costingMethod ?? 'AVCO';
            const valuationMode = externalType === 'PRODUCTION' ? 'AUTOMATED' : (m.product.category?.valuationMode ?? 'AUTOMATED');
            const baseQty = new client_1.Prisma.Decimal(m.baseQuantity);
            const oldQty = onHandMap.get(m.productId) ?? invoicing_constants_1.ZERO;
            const oldAvg = avgCostMap.get(m.productId) ?? invoicing_constants_1.ZERO;
            const fallbackCost = oldAvg.gt(0) ? oldAvg : new client_1.Prisma.Decimal(m.product.purchasePrice ?? 0);
            let poBaseUnitCost = null;
            const poLine = m.operationLine.purchaseOrderLine;
            if (poLine && poLine.uom) {
                const netLineUnit = poLine.taxPriceIncluded && new client_1.Prisma.Decimal(poLine.quantity).gt(0)
                    ? new client_1.Prisma.Decimal(poLine.totalAmount).sub(poLine.taxAmount ?? 0).div(poLine.quantity)
                    : new client_1.Prisma.Decimal(poLine.unitPrice).mul(new client_1.Prisma.Decimal(100).sub(poLine.discountPercent ?? 0)).div(100);
                const baseFactor = new client_1.Prisma.Decimal(m.product.baseUom.conversionFactor);
                const lineFactor = new client_1.Prisma.Decimal(poLine.uom.conversionFactor);
                if (lineFactor.gt(0)) {
                    poBaseUnitCost = netLineUnit
                        .mul(baseFactor)
                        .div(lineFactor)
                        .toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP);
                }
            }
            let originUnit = null;
            if (m.operation.returnOfId && m.operationLine.returnOfLineId) {
                const origin = await tx.stockMovement.aggregate({
                    where: { operationLineId: m.operationLine.returnOfLineId },
                    _sum: { totalValue: true, baseQuantity: true },
                });
                const originQty = origin._sum.baseQuantity;
                const originValue = origin._sum.totalValue;
                if (originQty && originValue && originQty.gt(0) && originValue.gt(0)) {
                    originUnit = new client_1.Prisma.Decimal(originValue).div(originQty).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP);
                }
            }
            let unitCost = invoicing_constants_1.ZERO;
            let absValue = invoicing_constants_1.ZERO;
            let remainingQty = invoicing_constants_1.ZERO;
            const productionCost = externalType === 'PRODUCTION' && direction === 'IN' ? { unitCost: new client_1.Prisma.Decimal(m.unitCost), total: new client_1.Prisma.Decimal(m.totalValue) } : null;
            if (productionCost) {
                unitCost = productionCost.unitCost;
                absValue = (0, invoicing_constants_1.money)(productionCost.total);
                remainingQty = baseQty;
                if (costingMethod === 'AVCO') {
                    const newAvg = oldQty.gt(0)
                        ? (oldAvg.gt(0) ? oldAvg : unitCost).mul(oldQty).add(absValue).div(oldQty.add(baseQty)).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP)
                        : unitCost.toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
                    avgCostMap.set(m.productId, newAvg);
                    await tx.product.update({ where: { id: m.productId }, data: { averageCost: newAvg } });
                }
                onHandMap.set(m.productId, oldQty.add(baseQty));
            }
            else if (costingMethod === 'STANDARD') {
                unitCost = new client_1.Prisma.Decimal(m.product.purchasePrice ?? 0).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP);
                absValue = (0, invoicing_constants_1.money)(baseQty.mul(unitCost));
                remainingQty = direction === 'IN' ? baseQty : invoicing_constants_1.ZERO;
                if (oldAvg.lte(0) && unitCost.gt(0)) {
                    const stdAvg = unitCost.toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
                    avgCostMap.set(m.productId, stdAvg);
                    await tx.product.update({ where: { id: m.productId }, data: { averageCost: stdAvg } });
                }
            }
            else if (costingMethod === 'AVCO') {
                if (direction === 'IN') {
                    const incomingUnit = originUnit ?? (externalType === 'SUPPLIER' ? (poBaseUnitCost ?? fallbackCost) : fallbackCost);
                    unitCost = incomingUnit.toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP);
                    absValue = (0, invoicing_constants_1.money)(baseQty.mul(unitCost));
                    remainingQty = baseQty;
                    let newAvg;
                    if (oldQty.gt(0)) {
                        const oldTotalValue = (oldAvg.gt(0) ? oldAvg : unitCost).mul(oldQty);
                        newAvg = oldTotalValue
                            .add(absValue)
                            .div(oldQty.add(baseQty))
                            .toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
                    }
                    else {
                        newAvg = unitCost.toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
                    }
                    avgCostMap.set(m.productId, newAvg);
                    onHandMap.set(m.productId, oldQty.add(baseQty));
                    await tx.product.update({ where: { id: m.productId }, data: { averageCost: newAvg } });
                }
                else {
                    unitCost = (originUnit ?? fallbackCost).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP);
                    absValue = (0, invoicing_constants_1.money)(baseQty.mul(unitCost));
                    remainingQty = invoicing_constants_1.ZERO;
                    onHandMap.set(m.productId, oldQty.sub(baseQty));
                    if (originUnit && oldQty.sub(baseQty).gt(0)) {
                        const reAveraged = oldAvg.mul(oldQty).sub(absValue).div(oldQty.sub(baseQty));
                        if (reAveraged.gt(0)) {
                            const newAvg = reAveraged.toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
                            avgCostMap.set(m.productId, newAvg);
                            await tx.product.update({ where: { id: m.productId }, data: { averageCost: newAvg } });
                        }
                    }
                }
            }
            else {
                if (direction === 'IN') {
                    const incomingUnit = originUnit ?? (externalType === 'SUPPLIER' ? (poBaseUnitCost ?? fallbackCost) : fallbackCost);
                    unitCost = incomingUnit.toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP);
                    absValue = (0, invoicing_constants_1.money)(baseQty.mul(unitCost));
                    remainingQty = baseQty;
                    onHandMap.set(m.productId, oldQty.add(baseQty));
                }
                else {
                    const openLayers = await tx.stockValuationLayer.findMany({
                        where: {
                            companyId,
                            productId: m.productId,
                            remainingQty: { gt: 0 },
                        },
                        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                    });
                    let need = baseQty;
                    let accumulatedCost = invoicing_constants_1.ZERO;
                    for (const layer of openLayers) {
                        if (need.lte(0))
                            break;
                        const take = client_1.Prisma.Decimal.min(need, layer.remainingQty);
                        accumulatedCost = accumulatedCost.add(take.mul(layer.unitCost));
                        need = need.sub(take);
                        await tx.stockValuationLayer.update({
                            where: { id: layer.id },
                            data: { remainingQty: layer.remainingQty.sub(take) },
                        });
                    }
                    if (need.gt(0)) {
                        accumulatedCost = accumulatedCost.add(need.mul(fallbackCost));
                    }
                    absValue = (0, invoicing_constants_1.money)(accumulatedCost);
                    unitCost = baseQty.gt(0)
                        ? accumulatedCost.div(baseQty).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP)
                        : fallbackCost.toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP);
                    remainingQty = invoicing_constants_1.ZERO;
                    onHandMap.set(m.productId, oldQty.sub(baseQty));
                }
            }
            const signedQty = direction === 'IN' ? baseQty : baseQty.neg();
            const signedValue = direction === 'IN' ? absValue : absValue.neg();
            await tx.stockMovement.update({
                where: { id: m.id },
                data: { unitCost, totalValue: absValue },
            });
            const layer = await tx.stockValuationLayer.create({
                data: {
                    tenantId,
                    companyId,
                    productId: m.productId,
                    operationId: m.operationId,
                    movementId: m.id,
                    quantity: signedQty,
                    remainingQty,
                    unitCost,
                    totalValue: signedValue,
                    description: `${m.operation.documentNumber} — ${m.product.name}`,
                },
            });
            if (costingMethod === 'FIFO') {
                await this.refreshFifoAverageCost(tx, companyId, m.productId, unitCost);
            }
            createdLayers.push({
                layerId: layer.id,
                movementId: m.id,
                productName: m.product.name,
                direction,
                externalType,
                valuationMode,
                absValue,
            });
        }
        const automatedLayers = createdLayers.filter((l) => l.valuationMode === 'AUTOMATED' && l.absValue.gt(0));
        if (automatedLayers.length === 0)
            return;
        const invoicingInstalled = await tx.moduleInstallation.findUnique({
            where: { tenantId_moduleId: { tenantId, moduleId: 'invoicing' } },
            select: { status: true },
        });
        if (invoicingInstalled?.status !== 'INSTALLED')
            return;
        await this.ledgerService.ensureDefaults(tenantId, companyId, tx);
        const [stkJournal, inventoryAccount] = await Promise.all([
            this.ledgerService.journalByCode(tx, companyId, 'STK'),
            this.ledgerService.accountByRole(tx, companyId, 'INVENTORY_ASSET'),
        ]);
        const op = boundaryMovements[0].operation;
        const postingLines = [];
        for (const item of automatedLayers) {
            const counterpartRole = counterpartRoleForExternalLocation(item.externalType);
            const counterpartAccount = await this.ledgerService.accountByRole(tx, companyId, counterpartRole);
            const label = `${op.documentNumber} — ${item.productName}`;
            if (item.direction === 'IN') {
                postingLines.push({
                    accountId: inventoryAccount.id,
                    partnerId: op.partnerId,
                    label,
                    debit: item.absValue,
                }, {
                    accountId: counterpartAccount.id,
                    partnerId: op.partnerId,
                    label,
                    credit: item.absValue,
                });
            }
            else {
                postingLines.push({
                    accountId: counterpartAccount.id,
                    partnerId: op.partnerId,
                    label,
                    debit: item.absValue,
                }, {
                    accountId: inventoryAccount.id,
                    partnerId: op.partnerId,
                    label,
                    credit: item.absValue,
                });
            }
        }
        if (postingLines.length >= 2) {
            const journalEntryId = await this.ledgerService.post(tx, {
                tenantId,
                companyId,
                journalId: stkJournal.id,
                sourceKey: `stock-op:${op.id}`,
                date: op.validatedAt ?? new Date(),
                reference: op.documentNumber,
                createdById: actor.userId,
                lines: postingLines,
            });
            await tx.stockOperation.update({
                where: { id: op.id },
                data: { journalEntryId },
            });
            await tx.stockValuationLayer.updateMany({
                where: { id: { in: automatedLayers.map((l) => l.layerId) } },
                data: { journalEntryId },
            });
        }
    }
    async onHandBeforeOperation(tx, companyId, excludeOperationId, productIds) {
        const result = new Map();
        if (productIds.length === 0)
            return result;
        const ids = client_1.Prisma.join(productIds);
        const rows = await tx.$queryRaw `
      SELECT m."productId",
        SUM(CASE WHEN d.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END)
        - SUM(CASE WHEN s.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END) AS qty
      FROM mod_inventory_movements m
      JOIN mod_inventory_locations s ON s.id = m."sourceLocationId"
      JOIN mod_inventory_locations d ON d.id = m."destinationLocationId"
      WHERE m."companyId" = ${companyId}
        AND m."operationId" <> ${excludeOperationId}
        AND m."productId" IN (${ids})
      GROUP BY m."productId"`;
        for (const r of rows) {
            result.set(r.productId, new client_1.Prisma.Decimal(r.qty ?? 0));
        }
        return result;
    }
    async refreshFifoAverageCost(tx, companyId, productId, fallbackUnitCost) {
        const openLayers = await tx.stockValuationLayer.findMany({
            where: { companyId, productId, remainingQty: { gt: 0 } },
            select: { remainingQty: true, unitCost: true },
        });
        let totalQty = invoicing_constants_1.ZERO;
        let totalVal = invoicing_constants_1.ZERO;
        for (const l of openLayers) {
            totalQty = totalQty.add(l.remainingQty);
            totalVal = totalVal.add(l.remainingQty.mul(l.unitCost));
        }
        const newAvg = totalQty.gt(0)
            ? totalVal.div(totalQty).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP)
            : fallbackUnitCost.toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
        await tx.product.update({
            where: { id: productId },
            data: { averageCost: newAvg },
        });
    }
    async addValueToReceiptLine(tx, actor, req) {
        const { tenantId, companyId } = actor;
        const movement = await tx.stockMovement.findFirst({ where: { operationId: req.operationId, operationLineId: req.operationLineId, tenantId, companyId } });
        const layer = movement ? await tx.stockValuationLayer.findUnique({ where: { movementId: movement.id } }) : null;
        if (!movement || !layer)
            return { serviceValue: invoicing_constants_1.ZERO };
        const amount = (0, invoicing_constants_1.money)(req.amount);
        const total = layer.totalValue.add(amount);
        const unitCost = layer.quantity.gt(0) ? total.div(layer.quantity).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP) : layer.unitCost;
        await tx.stockValuationLayer.update({ where: { id: layer.id }, data: { totalValue: total, unitCost } });
        await tx.stockMovement.update({ where: { id: movement.id }, data: { unitCost, totalValue: total } });
        const product = await tx.product.findUniqueOrThrow({ where: { id: layer.productId }, select: { averageCost: true, category: { select: { costingMethod: true } } } });
        if ((product.category?.costingMethod ?? 'AVCO') === 'AVCO') {
            const onHand = (await tx.stockValuationLayer.aggregate({ where: { tenantId, companyId, productId: layer.productId }, _sum: { quantity: true } }))._sum.quantity ?? invoicing_constants_1.ZERO;
            if (new client_1.Prisma.Decimal(onHand).gt(0)) {
                const avg = new client_1.Prisma.Decimal(product.averageCost ?? 0).mul(onHand).add(amount).div(onHand).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
                await tx.product.update({ where: { id: layer.productId }, data: { averageCost: avg } });
            }
        }
        const installed = await tx.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId, moduleId: 'invoicing' } }, select: { status: true } });
        if (installed?.status === 'INSTALLED' && amount.gt(0)) {
            await this.ledgerService.ensureDefaults(tenantId, companyId, tx);
            const [journal, inventory, wip] = await Promise.all([
                this.ledgerService.journalByCode(tx, companyId, 'STK'),
                this.ledgerService.accountByRole(tx, companyId, 'INVENTORY_ASSET'),
                this.ledgerService.accountByRole(tx, companyId, 'WIP'),
            ]);
            await this.ledgerService.post(tx, {
                tenantId,
                companyId,
                journalId: journal.id,
                sourceKey: `mrp:subcontract:${req.consumeOperationId}:${req.operationLineId}`,
                date: new Date(),
                reference: req.reference,
                createdById: actor.userId,
                lines: [
                    { accountId: inventory.id, label: `Komponen subkontrak ${req.reference}`, debit: amount },
                    { accountId: wip.id, label: `Komponen subkontrak ${req.reference}`, credit: amount },
                ],
            });
        }
        return { serviceValue: layer.totalValue };
    }
    async postProductionLabor(tx, actor, operationId, reference, amount) {
        const { tenantId, companyId } = actor;
        const installed = await tx.moduleInstallation.findUnique({ where: { tenantId_moduleId: { tenantId, moduleId: 'invoicing' } }, select: { status: true } });
        if (installed?.status !== 'INSTALLED')
            return null;
        await this.ledgerService.ensureDefaults(tenantId, companyId, tx);
        const [journal, wip, absorbed] = await Promise.all([
            this.ledgerService.journalByCode(tx, companyId, 'STK'),
            this.ledgerService.accountByRole(tx, companyId, 'WIP'),
            this.ledgerService.accountByRole(tx, companyId, 'PRODUCTION_ABSORBED'),
        ]);
        return this.ledgerService.post(tx, {
            tenantId,
            companyId,
            journalId: journal.id,
            sourceKey: `mrp:labor:${operationId}`,
            date: new Date(),
            reference,
            createdById: actor.userId,
            lines: [
                { accountId: wip.id, label: `Biaya produksi ${reference}`, debit: amount },
                { accountId: absorbed.id, label: `Biaya produksi dibebankan ${reference}`, credit: amount },
            ],
        });
    }
    async getValuationReport(tenantId, companyId, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 50;
        const search = q.search?.trim();
        const where = {
            tenantId,
            companyId,
            productType: 'GOODS',
            isActive: true,
            ...(q.categoryId ? { categoryId: q.categoryId } : {}),
            ...(q.costingMethod ? { category: { costingMethod: q.costingMethod } } : {}),
            ...(search
                ? {
                    OR: [
                        { name: { contains: search, mode: 'insensitive' } },
                        { internalReference: { contains: search, mode: 'insensitive' } },
                    ],
                }
                : {}),
        };
        const allProducts = await this.prisma.product.findMany({
            where,
            orderBy: { name: 'asc' },
            select: {
                id: true,
                name: true,
                internalReference: true,
                categoryId: true,
                purchasePrice: true,
                averageCost: true,
                baseUom: { select: { symbol: true } },
                category: { select: { id: true, name: true, costingMethod: true, valuationMode: true } },
            },
        });
        const productIds = allProducts.map((p) => p.id);
        const onHandMap = await this.currentOwnedOnHand(companyId, productIds);
        const fifoProductIds = allProducts
            .filter((p) => (p.category?.costingMethod ?? 'AVCO') === 'FIFO')
            .map((p) => p.id);
        const fifoLayersMap = await this.openFifoValueByProduct(companyId, fifoProductIds);
        let totalInventoryValue = invoicing_constants_1.ZERO;
        const allRows = allProducts.map((p) => {
            const costingMethod = p.category?.costingMethod ?? 'AVCO';
            const valuationMode = p.category?.valuationMode ?? 'AUTOMATED';
            const onHand = onHandMap.get(p.id) ?? invoicing_constants_1.ZERO;
            const avgOrPurchase = p.averageCost.gt(0) ? p.averageCost : p.purchasePrice;
            let unitCost = avgOrPurchase;
            let totalValue = invoicing_constants_1.ZERO;
            if (onHand.gt(0)) {
                if (costingMethod === 'STANDARD') {
                    unitCost = p.purchasePrice;
                    totalValue = (0, invoicing_constants_1.money)(onHand.mul(unitCost));
                }
                else if (costingMethod === 'FIFO') {
                    const fifo = fifoLayersMap.get(p.id);
                    if (fifo && fifo.qty.gt(0)) {
                        const extraQty = client_1.Prisma.Decimal.max(onHand.sub(fifo.qty), invoicing_constants_1.ZERO);
                        totalValue = (0, invoicing_constants_1.money)(fifo.value.add(extraQty.mul(avgOrPurchase)));
                        unitCost = totalValue.div(onHand).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
                    }
                    else {
                        unitCost = avgOrPurchase;
                        totalValue = (0, invoicing_constants_1.money)(onHand.mul(unitCost));
                    }
                }
                else {
                    unitCost = avgOrPurchase;
                    totalValue = (0, invoicing_constants_1.money)(onHand.mul(unitCost));
                }
            }
            else if (costingMethod === 'STANDARD') {
                unitCost = p.purchasePrice;
            }
            totalInventoryValue = totalInventoryValue.add(totalValue);
            return {
                productId: p.id,
                productName: p.name,
                productSku: p.internalReference,
                categoryId: p.categoryId,
                categoryName: p.category?.name ?? null,
                costingMethod,
                valuationMode,
                baseUomSymbol: p.baseUom.symbol,
                onHand: onHand.toString(),
                unitCost: unitCost.toFixed(2),
                totalValue: totalValue.toFixed(2),
            };
        });
        const total = allRows.length;
        const items = allRows.slice((page - 1) * limit, page * limit);
        return {
            items,
            totalInventoryValue: totalInventoryValue.toFixed(2),
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
        };
    }
    async getValuationLayers(tenantId, companyId, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 50;
        const search = q.search?.trim();
        const where = {
            tenantId,
            companyId,
            ...(q.productId ? { productId: q.productId } : {}),
            ...(q.operationId ? { operationId: q.operationId } : {}),
            ...(search
                ? {
                    OR: [
                        { product: { name: { contains: search, mode: 'insensitive' } } },
                        { product: { internalReference: { contains: search, mode: 'insensitive' } } },
                        { operation: { documentNumber: { contains: search, mode: 'insensitive' } } },
                    ],
                }
                : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.stockValuationLayer.count({ where }),
            this.prisma.stockValuationLayer.findMany({
                where,
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                skip: (page - 1) * limit,
                take: limit,
                include: {
                    product: {
                        select: {
                            name: true,
                            internalReference: true,
                            baseUom: { select: { symbol: true } },
                        },
                    },
                    operation: { select: { documentNumber: true, type: true } },
                    journalEntry: { select: { entryNumber: true } },
                },
            }),
        ]);
        return {
            items: rows.map((r) => ({
                id: r.id,
                createdAt: r.createdAt.toISOString(),
                productId: r.productId,
                productName: r.product.name,
                productSku: r.product.internalReference,
                baseUomSymbol: r.product.baseUom.symbol,
                operationId: r.operationId,
                operationNumber: r.operation.documentNumber,
                operationType: r.operation.type,
                quantity: r.quantity.toString(),
                remainingQty: r.remainingQty.toString(),
                unitCost: r.unitCost.toFixed(2),
                totalValue: r.totalValue.toFixed(2),
                journalEntryId: r.journalEntryId,
                journalEntryNumber: r.journalEntry?.entryNumber ?? null,
                description: r.description,
            })),
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
        };
    }
    async currentOwnedOnHand(companyId, productIds) {
        const result = new Map();
        if (productIds.length === 0)
            return result;
        const ids = client_1.Prisma.join(productIds);
        const rows = await this.prisma.$queryRaw `
      SELECT m."productId",
        SUM(CASE WHEN d.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END)
        - SUM(CASE WHEN s.type IN ('INTERNAL','TRANSIT') THEN m."baseQuantity" ELSE 0 END) AS qty
      FROM mod_inventory_movements m
      JOIN mod_inventory_locations s ON s.id = m."sourceLocationId"
      JOIN mod_inventory_locations d ON d.id = m."destinationLocationId"
      WHERE m."companyId" = ${companyId} AND m."productId" IN (${ids})
      GROUP BY m."productId"`;
        for (const r of rows) {
            result.set(r.productId, new client_1.Prisma.Decimal(r.qty ?? 0));
        }
        return result;
    }
    async openFifoValueByProduct(companyId, productIds) {
        const result = new Map();
        if (productIds.length === 0)
            return result;
        const layers = await this.prisma.stockValuationLayer.findMany({
            where: { companyId, productId: { in: productIds }, remainingQty: { gt: 0 } },
            select: { productId: true, remainingQty: true, unitCost: true },
        });
        for (const l of layers) {
            const cur = result.get(l.productId) ?? { qty: invoicing_constants_1.ZERO, value: invoicing_constants_1.ZERO };
            result.set(l.productId, {
                qty: cur.qty.add(l.remainingQty),
                value: cur.value.add(l.remainingQty.mul(l.unitCost)),
            });
        }
        return result;
    }
};
exports.InventoryValuationService = InventoryValuationService;
exports.InventoryValuationService = InventoryValuationService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        ledger_service_1.LedgerService])
], InventoryValuationService);
//# sourceMappingURL=inventory-valuation.service.js.map