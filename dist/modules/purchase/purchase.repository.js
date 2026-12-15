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
exports.PurchaseRepository = void 0;
const common_1 = require("@nestjs/common");
const analytic_distribution_1 = require("../../core/analytics/analytic-distribution");
const tax_amounts_1 = require("../../core/taxes/tax-amounts");
const prisma_service_js_1 = require("../../core/prisma/prisma.service.js");
const date_range_1 = require("../../common/date-range");
const client_1 = require("@prisma/client");
const sorting_1 = require("../../common/sorting");
const purchase_sort_1 = require("./purchase-sort");
let PurchaseRepository = class PurchaseRepository {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async generateDocumentNumber(tenantId, companyId, year, tx) {
        const client = tx || this.prisma;
        const seq = await client.companyDocumentSequence.upsert({
            where: {
                companyId_type_year: {
                    companyId,
                    type: 'PURCHASE_ORDER',
                    year,
                },
            },
            create: {
                tenantId,
                companyId,
                type: 'PURCHASE_ORDER',
                year,
                lastNumber: 1,
            },
            update: {
                lastNumber: { increment: 1 },
            },
        });
        return `PO/${year}/${String(seq.lastNumber).padStart(6, '0')}`;
    }
    async findById(tenantId, companyId, id) {
        const order = await this.prisma.purchaseOrder.findFirst({
            where: { id, tenantId, companyId },
            include: {
                lines: {
                    orderBy: { sequence: 'asc' },
                    include: {
                        product: {
                            select: {
                                productType: true,
                                purchasePolicy: true,
                                baseUom: { select: { conversionFactor: true } },
                            },
                        },
                        uom: { select: { conversionFactor: true } },
                    },
                },
                warehouse: { select: { id: true, name: true } },
                paymentTerm: { select: { id: true, name: true } },
                createdBy: {
                    select: { fullName: true },
                },
            },
        });
        if (!order)
            return null;
        const lineIds = order.lines.map((l) => l.id);
        const receivedMap = new Map();
        const billedMap = new Map();
        if (lineIds.length > 0) {
            const installations = await this.prisma.moduleInstallation.findMany({
                where: { tenantId, moduleId: { in: ['inventory', 'invoicing'] }, status: 'INSTALLED' },
                select: { moduleId: true },
            });
            const installedSet = new Set(installations.map((i) => i.moduleId));
            const goodsLines = installedSet.has('inventory')
                ? order.lines.filter((l) => l.product?.productType === 'GOODS' && l.product?.baseUom && l.uom)
                : [];
            if (goodsLines.length > 0) {
                const moveRows = await this.prisma.$queryRaw `
          SELECT l."purchaseOrderLineId" AS "lineId", SUM(CASE WHEN o."returnOfId" IS NOT NULL THEN -m."baseQuantity" ELSE m."baseQuantity" END) AS qty
          FROM mod_inventory_movements m
          JOIN mod_inventory_operation_lines l ON l.id = m."operationLineId"
          JOIN mod_inventory_operations o ON o.id = m."operationId"
          WHERE l."purchaseOrderLineId" IN (${client_1.Prisma.join(goodsLines.map((g) => g.id))}) 
            AND (o.type IN ('DELIVERY', 'RECEIPT') OR (o."returnOfId" IS NOT NULL AND EXISTS (SELECT 1 FROM mod_inventory_operations src WHERE src.id = o."returnOfId" AND src.type IN ('DELIVERY', 'RECEIPT'))))
          GROUP BY l."purchaseOrderLineId"
        `;
                for (const r of moveRows) {
                    const line = goodsLines.find((g) => g.id === r.lineId);
                    if (line && line.product?.baseUom && line.uom) {
                        const converted = new client_1.Prisma.Decimal(r.qty)
                            .mul(line.product.baseUom.conversionFactor)
                            .div(line.uom.conversionFactor)
                            .toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP);
                        receivedMap.set(r.lineId, converted);
                    }
                }
            }
            if (installedSet.has('invoicing')) {
                const billRows = await this.prisma.invoiceLine.findMany({
                    where: {
                        purchaseOrderLineId: { in: lineIds },
                        lineKind: 'PRODUCT',
                        OR: [
                            {
                                invoice: {
                                    documentType: 'VENDOR_BILL',
                                    isDownPayment: false,
                                    status: { in: ['DRAFT', 'POSTED'] },
                                },
                            },
                            {
                                invoice: {
                                    documentType: 'VENDOR_CREDIT_NOTE',
                                    isDownPayment: false,
                                    status: 'POSTED',
                                },
                            },
                        ],
                    },
                    select: {
                        purchaseOrderLineId: true,
                        quantity: true,
                        invoice: { select: { documentType: true } },
                    },
                });
                for (const b of billRows) {
                    if (!b.purchaseOrderLineId)
                        continue;
                    const signed = b.invoice.documentType === 'VENDOR_CREDIT_NOTE'
                        ? b.quantity.neg()
                        : b.quantity;
                    billedMap.set(b.purchaseOrderLineId, (billedMap.get(b.purchaseOrderLineId) ?? new client_1.Prisma.Decimal(0)).add(signed));
                }
            }
        }
        return {
            id: order.id,
            companyId: order.companyId,
            documentNumber: order.documentNumber,
            vendorId: order.vendorId,
            vendorReference: order.vendorReference,
            status: order.status,
            isLocked: order.isLocked,
            invoiceStatus: order.invoiceStatus,
            receiptStatus: order.receiptStatus,
            orderDate: order.orderDate.toISOString(),
            expectedArrivalDate: order.expectedArrivalDate?.toISOString() || null,
            warehouseId: order.warehouseId ?? null,
            warehouseName: order.warehouse?.name ?? null,
            paymentTermId: order.paymentTermId ?? null,
            paymentTermName: order.paymentTerm?.name ?? null,
            confirmedAt: order.confirmedAt?.toISOString() || null,
            cancelledAt: order.cancelledAt?.toISOString() || null,
            cancelReason: order.cancelReason,
            approvalRequestedAt: order.approvalRequestedAt?.toISOString() || null,
            approvedAt: order.approvedAt?.toISOString() || null,
            approvedById: order.approvedById,
            currencyCode: order.currencyCode,
            vendorNameSnapshot: order.vendorNameSnapshot,
            vendorAddressSnapshot: order.vendorAddressSnapshot,
            vendorPhoneSnapshot: order.vendorPhoneSnapshot,
            vendorEmailSnapshot: order.vendorEmailSnapshot,
            subtotal: order.subtotal.toString(),
            discountTotal: order.discountTotal.toString(),
            totalAmount: order.totalAmount.toString(),
            ...(0, tax_amounts_1.taxedDocumentDto)(order),
            notes: order.notes,
            termsAndConditions: order.termsAndConditions,
            alternativeGroupId: order.alternativeGroupId,
            version: order.version,
            createdById: order.createdById,
            creatorName: order.createdBy?.fullName || null,
            updatedById: order.updatedById,
            createdAt: order.createdAt.toISOString(),
            updatedAt: order.updatedAt.toISOString(),
            lines: order.lines.map((l) => ({
                id: l.id,
                purchaseOrderId: l.purchaseOrderId,
                sequence: l.sequence,
                productId: l.productId,
                productNameSnapshot: l.productNameSnapshot,
                productSkuSnapshot: l.productSkuSnapshot,
                description: l.description,
                quantity: l.quantity.toString(),
                uomId: l.uomId,
                uomNameSnapshot: l.uomNameSnapshot,
                unitPrice: l.unitPrice.toString(),
                discountPercent: l.discountPercent.toString(),
                subtotal: l.subtotal.toString(),
                discountAmount: l.discountAmount.toString(),
                totalAmount: l.totalAmount.toString(),
                ...(0, tax_amounts_1.taxedLineDto)(l),
                analyticDistribution: (0, analytic_distribution_1.readDistribution)(l.analyticDistribution),
                leadTimeDays: l.leadTimeDays,
                receivedQuantity: (receivedMap.get(l.id) ?? new client_1.Prisma.Decimal(0)).toString(),
                billedQuantity: (billedMap.get(l.id) ?? new client_1.Prisma.Decimal(0)).toString(),
                purchasePolicy: (l.product?.purchasePolicy ?? 'ORDERED'),
                createdAt: l.createdAt.toISOString(),
                updatedAt: l.updatedAt.toISOString(),
            })),
        };
    }
    async findMany(tenantId, companyId, params) {
        const page = Math.max(1, params.page || 1);
        const limit = Math.min(100, Math.max(1, params.limit || 20));
        const skip = (page - 1) * limit;
        const where = {
            tenantId,
            companyId,
        };
        if (params.status) {
            where.status = params.status;
        }
        else if (params.isRfq !== undefined) {
            if (params.isRfq) {
                where.status = { in: ['DRAFT', 'RFQ_SENT', 'TO_APPROVE'] };
            }
            else {
                where.status = { in: ['CONFIRMED', 'CANCELLED'] };
            }
        }
        if (params.vendorId) {
            where.vendorId = params.vendorId;
        }
        if (params.receiptStatuses?.length)
            where.receiptStatus = { in: params.receiptStatuses };
        if (params.invoiceStatuses?.length)
            where.invoiceStatus = { in: params.invoiceStatuses };
        if (params.startDate || params.endDate) {
            where.orderDate = {};
            if (params.startDate)
                where.orderDate.gte = (0, date_range_1.startOfLocalDay)(params.startDate);
            if (params.endDate)
                where.orderDate.lte = (0, date_range_1.endOfLocalDay)(params.endDate);
        }
        if (params.alternativeGroupId) {
            where.alternativeGroupId = params.alternativeGroupId;
        }
        if (params.search) {
            const q = params.search.trim();
            where.OR = [
                { documentNumber: { contains: q, mode: 'insensitive' } },
                { vendorNameSnapshot: { contains: q, mode: 'insensitive' } },
                { vendorReference: { contains: q, mode: 'insensitive' } },
            ];
        }
        const [total, orders] = await Promise.all([
            this.prisma.purchaseOrder.count({ where }),
            this.prisma.purchaseOrder.findMany({
                where,
                skip,
                take: limit,
                orderBy: (0, sorting_1.resolveOrderBy)(params.sortBy, params.sortOrder ?? 'desc', purchase_sort_1.PURCHASE_SORT, 'orderDate'),
                include: {
                    _count: {
                        select: { lines: true },
                    },
                },
            }),
        ]);
        const items = orders.map((o) => ({
            id: o.id,
            documentNumber: o.documentNumber,
            vendorId: o.vendorId,
            vendorName: o.vendorNameSnapshot,
            vendorReference: o.vendorReference,
            status: o.status,
            isLocked: o.isLocked,
            invoiceStatus: o.invoiceStatus,
            receiptStatus: o.receiptStatus,
            orderDate: o.orderDate.toISOString(),
            expectedArrivalDate: o.expectedArrivalDate?.toISOString() || null,
            totalAmount: o.totalAmount.toString(),
            currencyCode: o.currencyCode,
            lineCount: o._count.lines,
            alternativeGroupId: o.alternativeGroupId,
            createdAt: o.createdAt.toISOString(),
        }));
        return { items, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }
    async create(tenantId, companyId, data, lines, tx) {
        const client = tx || this.prisma;
        return client.purchaseOrder.create({
            data: {
                ...data,
                tenantId,
                companyId,
                lines: {
                    create: lines,
                },
            },
            include: {
                lines: true,
            },
        });
    }
    async update(tenantId, companyId, id, data, lines, tx) {
        const client = tx || this.prisma;
        if (lines) {
            await client.purchaseOrderLine.deleteMany({
                where: { purchaseOrderId: id },
            });
            return client.purchaseOrder.update({
                where: { id },
                data: {
                    ...data,
                    version: { increment: 1 },
                    lines: {
                        create: lines,
                    },
                },
                include: {
                    lines: true,
                },
            });
        }
        return client.purchaseOrder.update({
            where: { id },
            data: {
                ...data,
                version: { increment: 1 },
            },
        });
    }
    async transition(tenantId, companyId, id, from, to, extraFields = {}, expectedVersion) {
        const res = await this.prisma.purchaseOrder.updateMany({
            where: { id, tenantId, companyId, status: { in: from }, ...(expectedVersion !== undefined ? { version: expectedVersion } : {}) },
            data: { status: to, ...extraFields, version: { increment: 1 } },
        });
        return res.count > 0;
    }
    async updateStatus(tenantId, companyId, id, status, extraFields = {}, tx) {
        const client = tx || this.prisma;
        return client.purchaseOrder.update({
            where: { id },
            data: {
                status,
                ...extraFields,
                version: { increment: 1 },
            },
        });
    }
    async getSettings(tenantId, companyId) {
        const row = await this.prisma.purchaseSettings.findUnique({ where: { companyId } });
        return {
            doubleValidation: row?.doubleValidation ?? false,
            doubleValidationAmount: (row?.doubleValidationAmount ?? new client_1.Prisma.Decimal(20000000)).toString(),
            lockConfirmedOrders: row?.lockConfirmedOrders ?? false,
        };
    }
    async saveSettings(tenantId, companyId, userId, data) {
        const payload = {
            doubleValidation: data.doubleValidation,
            doubleValidationAmount: data.doubleValidationAmount,
            ...(data.lockConfirmedOrders !== undefined ? { lockConfirmedOrders: data.lockConfirmedOrders } : {}),
        };
        const row = await this.prisma.purchaseSettings.upsert({
            where: { companyId },
            create: { tenantId, companyId, updatedById: userId, ...payload },
            update: { updatedById: userId, ...payload },
        });
        return {
            doubleValidation: row.doubleValidation,
            doubleValidationAmount: row.doubleValidationAmount.toString(),
            lockConfirmedOrders: row.lockConfirmedOrders,
        };
    }
    async getAnalysis(tenantId, companyId, query) {
        const groupBy = query.groupBy ?? 'purchase';
        const orderWhere = { tenantId, companyId, status: 'CONFIRMED' };
        if (query.startDate || query.endDate) {
            orderWhere.orderDate = {};
            if (query.startDate)
                orderWhere.orderDate.gte = (0, date_range_1.startOfLocalDay)(query.startDate);
            if (query.endDate)
                orderWhere.orderDate.lte = (0, date_range_1.endOfLocalDay)(query.endDate);
        }
        const map = new Map();
        const bump = (key, name, subtitle, orderId, qty, untaxed, total) => {
            const cur = map.get(key) ?? { id: key, name, subtitle, orders: new Set(), quantity: 0, untaxed: 0, total: 0 };
            cur.orders.add(orderId);
            cur.quantity += qty;
            cur.untaxed += untaxed;
            cur.total += total;
            map.set(key, cur);
        };
        const untaxedOf = (o) => Number(o.totalAmount) - Number(o.taxTotal) + Number(o.withholdingTaxTotal);
        const orders = await this.prisma.purchaseOrder.findMany({
            where: orderWhere,
            include: {
                createdBy: { select: { id: true, fullName: true, email: true } },
                lines: groupBy === 'product',
            },
            orderBy: { orderDate: 'asc' },
        });
        let orderCount = 0;
        let untaxedTotal = 0;
        let total = 0;
        for (const o of orders) {
            const untaxed = untaxedOf(o);
            orderCount += 1;
            untaxedTotal += untaxed;
            total += Number(o.totalAmount);
            if (groupBy === 'product') {
                for (const l of o.lines ?? []) {
                    const key = l.productId ?? l.productNameSnapshot;
                    const lineUntaxedVal = Number((0, tax_amounts_1.lineUntaxed)(l));
                    const lineNetTotal = lineUntaxedVal + Number(l.taxAmount) - Number(l.withholdingTaxAmount);
                    bump(key, l.productNameSnapshot, l.productSkuSnapshot ?? '-', o.id, Number(l.quantity), lineUntaxedVal, lineNetTotal);
                }
            }
            else if (groupBy === 'vendor') {
                bump(o.vendorId, o.vendorNameSnapshot, o.vendorEmailSnapshot ?? '-', o.id, 0, untaxed, Number(o.totalAmount));
            }
            else if (groupBy === 'buyer') {
                bump(o.createdById ?? 'unassigned', o.createdBy?.fullName ?? 'Unassigned', o.createdBy?.email ?? '-', o.id, 0, untaxed, Number(o.totalAmount));
            }
            else {
                const month = o.orderDate.toISOString().slice(0, 7);
                bump(month, month, '-', o.id, 0, untaxed, Number(o.totalAmount));
            }
        }
        const rows = Array.from(map.values()).map((a) => ({
            id: a.id,
            name: a.name,
            subtitle: a.subtitle,
            orderCount: a.orders.size,
            quantity: a.quantity,
            untaxedTotal: a.untaxed,
            total: a.total,
            avgOrderValue: a.orders.size > 0 ? a.untaxed / a.orders.size : 0,
        }));
        if (groupBy === 'purchase')
            rows.sort((x, y) => x.id.localeCompare(y.id));
        else
            rows.sort((x, y) => y.untaxedTotal - x.untaxedTotal);
        return {
            groupBy,
            totals: { orderCount, untaxedTotal, total, avgOrderValue: orderCount > 0 ? untaxedTotal / orderCount : 0 },
            rows,
        };
    }
    async getKpis(tenantId, companyId) {
        const [draftCount, rfqSentCount, toApproveCount, confirmedCount, cancelledCount, confirmedAgg, recent] = await Promise.all([
            this.prisma.purchaseOrder.count({
                where: { tenantId, companyId, status: 'DRAFT' },
            }),
            this.prisma.purchaseOrder.count({
                where: { tenantId, companyId, status: 'RFQ_SENT' },
            }),
            this.prisma.purchaseOrder.count({
                where: { tenantId, companyId, status: 'TO_APPROVE' },
            }),
            this.prisma.purchaseOrder.count({
                where: { tenantId, companyId, status: 'CONFIRMED' },
            }),
            this.prisma.purchaseOrder.count({
                where: { tenantId, companyId, status: 'CANCELLED' },
            }),
            this.prisma.purchaseOrder.aggregate({
                where: { tenantId, companyId, status: 'CONFIRMED' },
                _sum: { totalAmount: true, taxTotal: true, withholdingTaxTotal: true },
            }),
            this.prisma.purchaseOrder.findMany({
                where: { tenantId, companyId },
                take: 5,
                orderBy: { orderDate: 'desc' },
                include: {
                    _count: { select: { lines: true } },
                },
            }),
        ]);
        return {
            draftCount,
            rfqSentCount,
            toApproveCount,
            confirmedCount,
            cancelledCount,
            totalConfirmedAmount: new client_1.Prisma.Decimal(confirmedAgg._sum.totalAmount || 0)
                .sub(confirmedAgg._sum.taxTotal || 0)
                .add(confirmedAgg._sum.withholdingTaxTotal || 0)
                .toString(),
            recentOrders: recent.map((o) => ({
                id: o.id,
                documentNumber: o.documentNumber,
                vendorId: o.vendorId,
                vendorName: o.vendorNameSnapshot,
                vendorReference: o.vendorReference,
                status: o.status,
                isLocked: o.isLocked,
                invoiceStatus: o.invoiceStatus,
                receiptStatus: o.receiptStatus,
                orderDate: o.orderDate.toISOString(),
                expectedArrivalDate: o.expectedArrivalDate?.toISOString() || null,
                totalAmount: o.totalAmount.toString(),
                currencyCode: o.currencyCode,
                lineCount: o._count.lines,
                alternativeGroupId: o.alternativeGroupId,
                createdAt: o.createdAt.toISOString(),
            })),
        };
    }
    async findVendorPrices(tenantId, companyId, params) {
        const where = {
            tenantId,
            companyId,
        };
        if (params.vendorId)
            where.vendorId = params.vendorId;
        if (params.productId)
            where.productId = params.productId;
        const prices = await this.prisma.vendorProductPrice.findMany({
            where,
            orderBy: [{ productId: 'asc' }, { minQuantity: 'asc' }],
            include: {
                vendor: { select: { name: true } },
                product: { select: { name: true, internalReference: true } },
                uom: { select: { name: true, symbol: true } },
            },
        });
        return prices.map((p) => ({
            id: p.id,
            companyId: p.companyId,
            vendorId: p.vendorId,
            vendorName: p.vendor.name,
            productId: p.productId,
            productName: p.product.name,
            productSku: p.product.internalReference,
            minQuantity: p.minQuantity.toString(),
            uomId: p.uomId,
            uomName: p.uom.name,
            currencyCode: p.currencyCode,
            unitPrice: p.unitPrice.toString(),
            leadTimeDays: p.leadTimeDays,
            validFrom: p.validFrom?.toISOString() || null,
            validTo: p.validTo?.toISOString() || null,
            isActive: p.isActive,
            createdAt: p.createdAt.toISOString(),
            updatedAt: p.updatedAt.toISOString(),
        }));
    }
    async findApplicableVendorPrice(tenantId, companyId, vendorId, productId, quantity, opts = {}) {
        const date = opts.date ?? new Date();
        const candidates = await this.prisma.vendorProductPrice.findMany({
            where: {
                tenantId,
                companyId,
                vendorId,
                productId,
                isActive: true,
                currencyCode: opts.currencyCode ?? 'IDR',
                OR: [{ validFrom: null }, { validFrom: { lte: (0, date_range_1.endOfLocalDay)(date) } }],
                AND: [{ OR: [{ validTo: null }, { validTo: { gte: (0, date_range_1.startOfLocalDay)(date) } }] }],
            },
            include: {
                vendor: { select: { name: true } },
                product: { select: { name: true, internalReference: true, baseUomId: true } },
                uom: { select: { name: true, symbol: true, conversionFactor: true } },
            },
        });
        if (candidates.length === 0)
            return null;
        const requestedUomId = opts.uomId ?? candidates[0].product.baseUomId;
        const requested = await this.prisma.uom.findFirst({ where: { id: requestedUomId, tenantId }, select: { id: true, name: true, conversionFactor: true } });
        const qty = new client_1.Prisma.Decimal(quantity);
        const factor = requested ? requested.conversionFactor : null;
        const inPriceUnit = (c) => (factor ? qty.mul(factor).div(c.uom.conversionFactor) : qty);
        const perRequested = (c) => (factor ? c.unitPrice.mul(factor).div(c.uom.conversionFactor) : c.unitPrice);
        const candidate = candidates
            .filter((c) => inPriceUnit(c).gte(c.minQuantity))
            .sort((a, b) => b.minQuantity.comparedTo(a.minQuantity) || perRequested(a).comparedTo(perRequested(b)) || a.id.localeCompare(b.id))[0];
        if (!candidate)
            return null;
        const perRequestedUnit = perRequested(candidate).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
        return {
            id: candidate.id,
            companyId: candidate.companyId,
            vendorId: candidate.vendorId,
            vendorName: candidate.vendor.name,
            productId: candidate.productId,
            productName: candidate.product.name,
            productSku: candidate.product.internalReference,
            minQuantity: candidate.minQuantity.toString(),
            uomId: requested?.id ?? candidate.uomId,
            uomName: requested?.name ?? candidate.uom.name,
            currencyCode: candidate.currencyCode,
            unitPrice: perRequestedUnit.toString(),
            leadTimeDays: candidate.leadTimeDays,
            validFrom: candidate.validFrom?.toISOString() || null,
            validTo: candidate.validTo?.toISOString() || null,
            isActive: candidate.isActive,
            createdAt: candidate.createdAt.toISOString(),
            updatedAt: candidate.updatedAt.toISOString(),
        };
    }
    async createVendorPrice(tenantId, companyId, data) {
        return this.prisma.vendorProductPrice.create({
            data: {
                ...data,
                tenantId,
                companyId,
            },
        });
    }
    async updateVendorPrice(tenantId, companyId, id, data) {
        return this.prisma.vendorProductPrice.update({
            where: { id },
            data,
        });
    }
    async deleteVendorPrice(tenantId, companyId, id) {
        return this.prisma.vendorProductPrice.delete({
            where: { id },
        });
    }
    async getPriceComparison(tenantId, companyId, alternativeGroupId) {
        const orders = await this.prisma.purchaseOrder.findMany({
            where: {
                tenantId,
                companyId,
                alternativeGroupId,
                status: { not: 'CANCELLED' },
            },
            include: {
                lines: true,
            },
        });
        const items = [];
        const minUnitPriceByProduct = {};
        const untaxedUnitOf = (line) => {
            const qty = Number(line.quantity);
            const untaxed = Number((0, tax_amounts_1.lineUntaxed)(line));
            return qty > 0 ? untaxed / qty : untaxed;
        };
        for (const ord of orders) {
            for (const line of ord.lines) {
                const prodKey = line.productId || line.productNameSnapshot;
                const unitVal = untaxedUnitOf(line);
                if (minUnitPriceByProduct[prodKey] === undefined || unitVal < minUnitPriceByProduct[prodKey]) {
                    minUnitPriceByProduct[prodKey] = unitVal;
                }
            }
        }
        for (const ord of orders) {
            for (const line of ord.lines) {
                const prodKey = line.productId || line.productNameSnapshot;
                const unitVal = untaxedUnitOf(line);
                const isLowest = minUnitPriceByProduct[prodKey] !== undefined && unitVal <= minUnitPriceByProduct[prodKey] + 0.0001;
                items.push({
                    rfqId: ord.id,
                    documentNumber: ord.documentNumber,
                    status: ord.status,
                    vendorId: ord.vendorId,
                    vendorName: ord.vendorNameSnapshot,
                    orderDate: ord.orderDate.toISOString(),
                    expectedArrivalDate: ord.expectedArrivalDate?.toISOString() || null,
                    currencyCode: ord.currencyCode,
                    productId: line.productId,
                    productName: line.productNameSnapshot,
                    productSku: line.productSkuSnapshot,
                    quantity: line.quantity.toString(),
                    uomId: line.uomId,
                    uomName: line.uomNameSnapshot,
                    unitPrice: line.unitPrice.toString(),
                    untaxedUnitPrice: unitVal.toFixed(2),
                    discountPercent: line.discountPercent.toString(),
                    totalAmount: line.totalAmount.toString(),
                    leadTimeDays: line.leadTimeDays,
                    isLowestPrice: isLowest,
                });
            }
        }
        return {
            alternativeGroupId,
            totalRfqs: orders.length,
            items,
        };
    }
};
exports.PurchaseRepository = PurchaseRepository;
exports.PurchaseRepository = PurchaseRepository = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_js_1.PrismaService])
], PurchaseRepository);
//# sourceMappingURL=purchase.repository.js.map