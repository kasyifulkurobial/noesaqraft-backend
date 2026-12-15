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
exports.PurchaseService = void 0;
const audit_service_1 = require("../../core/audit/audit.service");
const analytic_distribution_1 = require("../../core/analytics/analytic-distribution");
const common_1 = require("@nestjs/common");
const prisma_service_js_1 = require("../../core/prisma/prisma.service.js");
const posting_hooks_service_1 = require("../../core/events/posting-hooks.service");
const purchase_repository_js_1 = require("./purchase.repository.js");
const pdf_service_js_1 = require("../../common/pdf/pdf.service.js");
const company_profile_service_js_1 = require("../../core/companies/company-profile.service.js");
const taxes_service_1 = require("../../core/taxes/taxes.service");
const tax_amounts_1 = require("../../core/taxes/tax-amounts");
const pdf_service_js_2 = require("../../common/pdf/pdf.service.js");
const domain_events_service_js_1 = require("../../core/events/domain-events.service.js");
const ownership_1 = require("../../core/commercial/ownership");
const client_1 = require("@prisma/client");
const node_crypto_1 = require("node:crypto");
let PurchaseService = class PurchaseService {
    prisma;
    purchaseRepository;
    pdfService;
    domainEvents;
    companyProfile;
    taxes;
    hooks;
    audit;
    constructor(prisma, purchaseRepository, pdfService, domainEvents, companyProfile, taxes, hooks, audit) {
        this.prisma = prisma;
        this.purchaseRepository = purchaseRepository;
        this.pdfService = pdfService;
        this.domainEvents = domainEvents;
        this.companyProfile = companyProfile;
        this.taxes = taxes;
        this.hooks = hooks;
        this.audit = audit;
    }
    trace(tenantId, companyId, userId, action, entity, entityId, payload) {
        return this.audit.log({ tenantId, companyId, userId, action, entity, entityId, payload });
    }
    async createOrder(tenantId, companyId, userId, payload) {
        if (!payload.lines || payload.lines.length === 0) {
            throw new common_1.BadRequestException('A purchase order needs at least one line');
        }
        const vendor = await this.prisma.contact.findFirst({
            where: {
                id: payload.vendorId,
                tenantId,
                companyId,
                isActive: true,
            },
            include: {
                addresses: {
                    where: { isPrimary: true },
                    take: 1,
                },
            },
        });
        if (!vendor) {
            throw new common_1.NotFoundException('Vendor not found or inactive');
        }
        const primaryAddress = vendor.addresses[0];
        const vendorAddressSnapshot = primaryAddress
            ? [primaryAddress.street, primaryAddress.city, primaryAddress.postalCode]
                .filter(Boolean)
                .join(', ')
            : null;
        const validatedLines = await this.validateAndCalculateLines(tenantId, companyId, payload.lines);
        const { subtotal, discountTotal, taxTotal, withholdingTaxTotal, totalAmount } = (0, tax_amounts_1.documentTotals)(validatedLines);
        await (0, ownership_1.assertOwned)(this.prisma, { tenantId, companyId }, { warehouse: [payload.warehouseId] });
        if (payload.paymentTermId) {
            const term = await this.prisma.paymentTerm.findFirst({
                where: { id: payload.paymentTermId, tenantId, companyId, isActive: true },
                select: { id: true },
            });
            if (!term)
                throw new common_1.NotFoundException('Payment term not found or inactive');
        }
        const createdId = await this.prisma.$transaction(async (tx) => {
            const year = new Date().getFullYear();
            const documentNumber = await this.purchaseRepository.generateDocumentNumber(tenantId, companyId, year, tx);
            const created = await this.purchaseRepository.create(tenantId, companyId, {
                documentNumber,
                vendorId: vendor.id,
                vendorReference: payload.vendorReference?.trim() || null,
                status: 'DRAFT',
                orderDate: payload.orderDate ? new Date(payload.orderDate) : new Date(),
                expectedArrivalDate: payload.expectedArrivalDate
                    ? new Date(payload.expectedArrivalDate)
                    : null,
                warehouseId: payload.warehouseId || null,
                paymentTermId: payload.paymentTermId || null,
                currencyCode: (payload.currencyCode || 'IDR').toUpperCase(),
                vendorNameSnapshot: vendor.name,
                vendorAddressSnapshot,
                vendorPhoneSnapshot: vendor.phone || vendor.mobile || null,
                vendorEmailSnapshot: vendor.email || null,
                subtotal,
                discountTotal,
                taxTotal,
                withholdingTaxTotal,
                totalAmount,
                notes: payload.notes?.trim() || null,
                termsAndConditions: payload.termsAndConditions?.trim() || null,
                alternativeGroupId: payload.alternativeGroupId || null,
                createdById: userId,
            }, validatedLines.map((l, idx) => ({
                tenantId,
                companyId,
                sequence: idx + 1,
                productId: l.productId || null,
                productNameSnapshot: l.productNameSnapshot,
                productSkuSnapshot: l.productSkuSnapshot,
                description: l.description,
                quantity: l.quantity,
                uomId: l.uomId,
                uomNameSnapshot: l.uomNameSnapshot,
                unitPrice: l.unitPrice,
                discountPercent: l.discountPercent,
                subtotal: l.subtotal,
                discountAmount: l.discountAmount,
                totalAmount: l.totalAmount,
                leadTimeDays: l.leadTimeDays,
                analyticDistribution: (0, analytic_distribution_1.distributionJson)(l.analyticDistribution ?? null),
                ...(0, tax_amounts_1.taxFieldsOf)(l),
            })), tx);
            return created.id;
        });
        const result = await this.purchaseRepository.findById(tenantId, companyId, createdId);
        if (!result)
            throw new common_1.NotFoundException('The order could not be loaded after it was created');
        await this.trace(tenantId, companyId, userId, 'purchase.order.created', 'PurchaseOrder', createdId, { documentNumber: result.documentNumber, totalAmount: result.totalAmount });
        return result;
    }
    async updateOrder(tenantId, companyId, userId, id, payload, canApprove = true) {
        const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
        if (!existing) {
            throw new common_1.NotFoundException('Purchase order not found');
        }
        if (payload.version !== undefined && payload.version !== existing.version) {
            throw new common_1.ConflictException('This document was changed by another user. Reload and try again');
        }
        if (existing.isLocked) {
            throw new common_1.BadRequestException('Locked purchase orders cannot be modified. Unlock it first.');
        }
        if (existing.status === 'CONFIRMED') {
            const editedConfirmed = await this.updateConfirmedOrder(tenantId, companyId, userId, id, existing, payload, canApprove);
            await this.trace(tenantId, companyId, userId, 'purchase.order.updated', 'PurchaseOrder', id, { documentNumber: editedConfirmed.documentNumber, status: 'CONFIRMED', totalFrom: existing.totalAmount, totalTo: editedConfirmed.totalAmount });
            return editedConfirmed;
        }
        if (existing.status !== 'DRAFT' && existing.status !== 'RFQ_SENT') {
            throw new common_1.BadRequestException(`An order with status "${existing.status}" can no longer be edited`);
        }
        await (0, ownership_1.assertOwned)(this.prisma, { tenantId, companyId }, { warehouse: [payload.warehouseId] });
        if (payload.paymentTermId) {
            const term = await this.prisma.paymentTerm.findFirst({
                where: { id: payload.paymentTermId, tenantId, companyId, isActive: true },
                select: { id: true },
            });
            if (!term)
                throw new common_1.NotFoundException('Payment term not found or inactive');
        }
        let vendorSnapshots = {};
        if (payload.vendorId && payload.vendorId !== existing.vendorId) {
            const vendor = await this.prisma.contact.findFirst({
                where: { id: payload.vendorId, tenantId, companyId, isActive: true },
                include: { addresses: { where: { isPrimary: true }, take: 1 } },
            });
            if (!vendor)
                throw new common_1.NotFoundException('The new vendor was not found');
            const primaryAddress = vendor.addresses[0];
            vendorSnapshots = {
                vendorId: vendor.id,
                vendorNameSnapshot: vendor.name,
                vendorAddressSnapshot: primaryAddress
                    ? [primaryAddress.street, primaryAddress.city, primaryAddress.postalCode]
                        .filter(Boolean)
                        .join(', ')
                    : null,
                vendorPhoneSnapshot: vendor.phone || vendor.mobile || null,
                vendorEmailSnapshot: vendor.email || null,
            };
        }
        let lineCreates;
        let subtotal = new client_1.Prisma.Decimal(Number(existing.subtotal));
        let discountTotal = new client_1.Prisma.Decimal(Number(existing.discountTotal));
        let totalAmount = new client_1.Prisma.Decimal(Number(existing.totalAmount));
        let taxTotal = new client_1.Prisma.Decimal(Number(existing.taxTotal));
        let withholdingTaxTotal = new client_1.Prisma.Decimal(Number(existing.withholdingTaxTotal ?? 0));
        if (payload.lines !== undefined) {
            if (payload.lines.length === 0) {
                throw new common_1.BadRequestException('A purchase order needs at least one line');
            }
            const validatedLines = await this.validateAndCalculateLines(tenantId, companyId, payload.lines);
            ({ subtotal, discountTotal, taxTotal, withholdingTaxTotal, totalAmount } = (0, tax_amounts_1.documentTotals)(validatedLines));
            lineCreates = validatedLines.map((l, idx) => ({
                tenantId,
                companyId,
                sequence: idx + 1,
                productId: l.productId || null,
                productNameSnapshot: l.productNameSnapshot,
                productSkuSnapshot: l.productSkuSnapshot,
                description: l.description,
                quantity: l.quantity,
                uomId: l.uomId,
                uomNameSnapshot: l.uomNameSnapshot,
                unitPrice: l.unitPrice,
                discountPercent: l.discountPercent,
                subtotal: l.subtotal,
                discountAmount: l.discountAmount,
                totalAmount: l.totalAmount,
                leadTimeDays: l.leadTimeDays,
                analyticDistribution: (0, analytic_distribution_1.distributionJson)(l.analyticDistribution ?? null),
                ...(0, tax_amounts_1.taxFieldsOf)(l),
            }));
        }
        await this.prisma.$transaction(async (tx) => {
            const claimed = await tx.purchaseOrder.updateMany({
                where: { id, tenantId, companyId, status: existing.status, version: existing.version },
                data: { updatedById: userId },
            });
            if (claimed.count === 0)
                throw new common_1.ConflictException('This document was changed by another user. Reload and try again');
            return this.purchaseRepository.update(tenantId, companyId, id, {
                ...vendorSnapshots,
                vendorReference: payload.vendorReference !== undefined
                    ? payload.vendorReference?.trim() || null
                    : undefined,
                orderDate: payload.orderDate ? new Date(payload.orderDate) : undefined,
                expectedArrivalDate: payload.expectedArrivalDate !== undefined
                    ? payload.expectedArrivalDate
                        ? new Date(payload.expectedArrivalDate)
                        : null
                    : undefined,
                warehouseId: payload.warehouseId !== undefined ? payload.warehouseId || null : undefined,
                paymentTermId: payload.paymentTermId !== undefined ? payload.paymentTermId || null : undefined,
                currencyCode: payload.currencyCode !== undefined ? payload.currencyCode.toUpperCase() : undefined,
                notes: payload.notes !== undefined ? payload.notes?.trim() || null : undefined,
                termsAndConditions: payload.termsAndConditions !== undefined
                    ? payload.termsAndConditions?.trim() || null
                    : undefined,
                subtotal,
                discountTotal,
                taxTotal,
                withholdingTaxTotal,
                totalAmount,
                updatedById: userId,
            }, lineCreates, tx);
        });
        const updated = await this.purchaseRepository.findById(tenantId, companyId, id);
        if (!updated)
            throw new common_1.NotFoundException('The order could not be loaded after it was updated');
        await this.trace(tenantId, companyId, userId, 'purchase.order.updated', 'PurchaseOrder', id, { documentNumber: updated.documentNumber, totalFrom: existing.totalAmount, totalTo: updated.totalAmount });
        return updated;
    }
    async updateConfirmedOrder(tenantId, companyId, userId, id, existing, payload, canApprove = true) {
        const fixed = [
            ['vendor', payload.vendorId, existing.vendorId],
            ['warehouse', payload.warehouseId, existing.warehouseId ?? null],
            ['payment term', payload.paymentTermId, existing.paymentTermId ?? null],
            ['currency', payload.currencyCode?.toUpperCase(), existing.currencyCode],
        ];
        for (const [label, given, current] of fixed) {
            if (given !== undefined && given !== null && given !== current) {
                throw new common_1.BadRequestException(`The ${label} cannot be changed once the order is confirmed`);
            }
        }
        const current = await this.prisma.purchaseOrderLine.findMany({ where: { purchaseOrderId: id }, orderBy: { sequence: 'asc' } });
        const byId = new Map(current.map((l) => [l.id, l]));
        const changes = [];
        let validated = null;
        if (payload.lines) {
            if (payload.lines.length === 0)
                throw new common_1.BadRequestException('A purchase order needs at least one line');
            for (const l of payload.lines) {
                if (l.id && !byId.has(l.id))
                    throw new common_1.BadRequestException('A line to edit does not belong to this order');
            }
            const ids = payload.lines.map((l) => l.id).filter(Boolean);
            if (new Set(ids).size !== ids.length)
                throw new common_1.BadRequestException('A line is listed twice');
            validated = await this.validateAndCalculateLines(tenantId, companyId, payload.lines);
            const kept = new Set(ids);
            for (const old of current) {
                if (kept.has(old.id))
                    continue;
                changes.push({ lineId: old.id, oldQuantity: old.quantity.toString(), newQuantity: null, removed: true, productChanged: false, priceChanged: false, productName: old.productNameSnapshot || old.description || 'line' });
            }
            validated.forEach((line, idx) => {
                const old = payload.lines[idx].id ? byId.get(payload.lines[idx].id) : undefined;
                if (!old)
                    return;
                const quantity = new client_1.Prisma.Decimal(line.quantity);
                const productChanged = (old.productId ?? null) !== (line.productId || null) || old.uomId !== line.uomId;
                const priceChanged = !new client_1.Prisma.Decimal(old.unitPrice).equals(line.unitPrice) ||
                    !new client_1.Prisma.Decimal(old.discountPercent).equals(line.discountPercent) ||
                    (old.taxCodeId ?? null) !== ((0, tax_amounts_1.taxFieldsOf)(line).taxCodeId ?? null);
                if (!quantity.equals(old.quantity) || productChanged || priceChanged) {
                    changes.push({ lineId: old.id, oldQuantity: old.quantity.toString(), newQuantity: quantity.toString(), removed: false, productChanged, priceChanged, productName: old.productNameSnapshot || old.description || 'line' });
                }
            });
        }
        const settingsForRaise = !canApprove && validated ? await this.purchaseRepository.getSettings(tenantId, companyId) : null;
        const createdLineIds = [];
        await this.prisma.$transaction(async (tx) => {
            const claimed = await tx.purchaseOrder.updateMany({
                where: { id, tenantId, companyId, status: 'CONFIRMED', version: existing.version },
                data: { updatedById: userId },
            });
            if (claimed.count === 0)
                throw new common_1.ConflictException('This document was changed by another user. Reload and try again');
            if (changes.length > 0) {
                await this.hooks.run('order.before-lines-update', tx, { tenantId, companyId, kind: 'purchase', documentId: id, userId, changes });
            }
            let totals = null;
            if (validated) {
                totals = (0, tax_amounts_1.documentTotals)(validated);
                if (settingsForRaise && new client_1.Prisma.Decimal(totals.totalAmount).gt(existing.totalAmount)) {
                    const settings = settingsForRaise;
                    if (settings.doubleValidation && Number(totals.totalAmount) >= Number(settings.doubleValidationAmount)) {
                        throw new common_1.ForbiddenException('Raising a confirmed order to this amount needs approval (purchase.approve), because it is above the double validation threshold');
                    }
                }
                const removedIds = changes.filter((c) => c.removed).map((c) => c.lineId);
                if (removedIds.length > 0)
                    await tx.purchaseOrderLine.deleteMany({ where: { id: { in: removedIds } } });
                for (const [idx, l] of validated.entries()) {
                    const lineId = payload.lines[idx].id;
                    const data = {
                        sequence: idx + 1,
                        productId: l.productId || null,
                        productNameSnapshot: l.productNameSnapshot,
                        productSkuSnapshot: l.productSkuSnapshot,
                        description: l.description,
                        quantity: l.quantity,
                        uomId: l.uomId,
                        uomNameSnapshot: l.uomNameSnapshot,
                        unitPrice: l.unitPrice,
                        discountPercent: l.discountPercent,
                        subtotal: l.subtotal,
                        discountAmount: l.discountAmount,
                        totalAmount: l.totalAmount,
                        leadTimeDays: l.leadTimeDays,
                        analyticDistribution: (0, analytic_distribution_1.distributionJson)(l.analyticDistribution ?? null),
                        ...(0, tax_amounts_1.taxFieldsOf)(l),
                    };
                    if (lineId)
                        await tx.purchaseOrderLine.update({ where: { id: lineId }, data });
                    else
                        createdLineIds.push((await tx.purchaseOrderLine.create({ data: { ...data, tenantId, companyId, purchaseOrderId: id } })).id);
                }
            }
            await tx.purchaseOrder.update({
                where: { id },
                data: {
                    ...(totals
                        ? { subtotal: totals.subtotal, discountTotal: totals.discountTotal, taxTotal: totals.taxTotal, withholdingTaxTotal: totals.withholdingTaxTotal, totalAmount: totals.totalAmount }
                        : {}),
                    vendorReference: payload.vendorReference !== undefined ? payload.vendorReference?.trim() || null : undefined,
                    expectedArrivalDate: payload.expectedArrivalDate !== undefined ? (payload.expectedArrivalDate ? new Date(payload.expectedArrivalDate) : null) : undefined,
                    notes: payload.notes !== undefined ? payload.notes?.trim() || null : undefined,
                    termsAndConditions: payload.termsAndConditions !== undefined ? payload.termsAndConditions?.trim() || null : undefined,
                    updatedById: userId,
                    version: { increment: 1 },
                },
            });
        });
        if (validated) {
            const lineIds = [...changes.filter((c) => !c.removed && (c.productChanged || !new client_1.Prisma.Decimal(c.oldQuantity).equals(c.newQuantity ?? c.oldQuantity))).map((c) => c.lineId), ...createdLineIds];
            await this.domainEvents.emit('order.lines-updated', { tenantId, companyId, userId, orderId: id, kind: 'purchase', lineIds });
        }
        const updated = await this.purchaseRepository.findById(tenantId, companyId, id);
        if (!updated)
            throw new common_1.NotFoundException('The order could not be loaded after it was updated');
        return updated;
    }
    async markAsSent(tenantId, companyId, userId, id) {
        const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
        if (!existing)
            throw new common_1.NotFoundException('RFQ not found');
        if (existing.status !== 'DRAFT') {
            throw new common_1.BadRequestException('Only a draft RFQ can be marked as sent');
        }
        this.assertMoved(await this.purchaseRepository.transition(tenantId, companyId, id, ['DRAFT'], 'RFQ_SENT', { updatedById: userId }));
        await this.trace(tenantId, companyId, userId, 'purchase.order.sent', 'PurchaseOrder', id, { documentNumber: existing.documentNumber });
        const updated = await this.purchaseRepository.findById(tenantId, companyId, id);
        return updated;
    }
    async confirmOrder(tenantId, companyId, userId, id, canApprove = true, options = {}) {
        const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
        if (!existing)
            throw new common_1.NotFoundException('Purchase order not found');
        if (existing.status !== 'DRAFT' && existing.status !== 'RFQ_SENT') {
            throw new common_1.BadRequestException(`An order with status "${existing.status}" cannot be confirmed`);
        }
        if (!existing.lines || existing.lines.length === 0) {
            throw new common_1.BadRequestException('An order needs at least one line to be confirmed');
        }
        const settings = await this.purchaseRepository.getSettings(tenantId, companyId);
        const needsApproval = settings.doubleValidation &&
            !canApprove &&
            Number(existing.totalAmount) >= Number(settings.doubleValidationAmount);
        if (needsApproval) {
            this.assertMoved(await this.purchaseRepository.transition(tenantId, companyId, id, ['DRAFT', 'RFQ_SENT'], 'TO_APPROVE', { approvalRequestedAt: new Date(), updatedById: userId }, existing.version));
            await this.trace(tenantId, companyId, userId, 'purchase.order.approval_requested', 'PurchaseOrder', id, { documentNumber: existing.documentNumber, totalAmount: existing.totalAmount, threshold: String(settings.doubleValidationAmount) });
            await this.domainEvents.emit('purchase.order.approval-requested', { tenantId, companyId, userId, orderId: id });
            return (await this.purchaseRepository.findById(tenantId, companyId, id));
        }
        return this.finalizeConfirmation(tenantId, companyId, userId, id, canApprove && settings.doubleValidation, ['DRAFT', 'RFQ_SENT'], existing.version, { lockConfirmedOrders: settings.lockConfirmedOrders, cancelAlternatives: options.cancelAlternatives });
    }
    assertMoved(moved) {
        if (!moved)
            throw new common_1.ConflictException('This document was changed by another user. Reload and try again');
    }
    async approveOrder(tenantId, companyId, userId, id) {
        const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
        if (!existing)
            throw new common_1.NotFoundException('Purchase order not found');
        if (existing.status !== 'TO_APPROVE') {
            throw new common_1.BadRequestException('Only an order waiting for approval can be approved');
        }
        const settings = await this.purchaseRepository.getSettings(tenantId, companyId);
        return this.finalizeConfirmation(tenantId, companyId, userId, id, true, ['TO_APPROVE'], existing.version, {
            lockConfirmedOrders: settings.lockConfirmedOrders,
        });
    }
    async finalizeConfirmation(tenantId, companyId, userId, id, recordApproval, from, expectedVersion, opts = {}) {
        const now = new Date();
        this.assertMoved(await this.purchaseRepository.transition(tenantId, companyId, id, from, 'CONFIRMED', {
            confirmedAt: now,
            ...(recordApproval ? { approvedAt: now, approvedById: userId } : {}),
            ...(opts.lockConfirmedOrders ? { isLocked: true } : {}),
            updatedById: userId,
        }, expectedVersion));
        const confirmedMeta = (await this.purchaseRepository.findById(tenantId, companyId, id));
        await this.addSupplierToProducts(tenantId, companyId, confirmedMeta);
        if (opts.cancelAlternatives && confirmedMeta.alternativeGroupId) {
            const siblings = await this.prisma.purchaseOrder.findMany({
                where: {
                    tenantId,
                    companyId,
                    alternativeGroupId: confirmedMeta.alternativeGroupId,
                    id: { not: id },
                    status: { in: ['DRAFT', 'RFQ_SENT', 'TO_APPROVE'] },
                },
                select: { id: true },
            });
            for (const alt of siblings) {
                try {
                    await this.cancelOrder(tenantId, companyId, userId, alt.id, `Alternative RFQ ${confirmedMeta.documentNumber} was confirmed`);
                }
                catch {
                }
            }
        }
        await this.trace(tenantId, companyId, userId, from.includes('TO_APPROVE') ? 'purchase.order.approved' : 'purchase.order.confirmed', 'PurchaseOrder', id, {
            documentNumber: confirmedMeta.documentNumber,
            totalAmount: confirmedMeta.totalAmount,
            approvedByConfirmer: recordApproval,
            autoLocked: Boolean(opts.lockConfirmedOrders),
        });
        await this.domainEvents.emit('purchase.order.confirmed', { tenantId, companyId, userId, orderId: id });
        return (await this.purchaseRepository.findById(tenantId, companyId, id));
    }
    async addSupplierToProducts(tenantId, companyId, order) {
        const productLines = order.lines.filter((l) => l.productId);
        if (productLines.length === 0)
            return;
        const seen = new Set();
        for (const line of productLines) {
            const productId = line.productId;
            if (seen.has(productId))
                continue;
            seen.add(productId);
            const existingPrices = await this.prisma.vendorProductPrice.findMany({
                where: { tenantId, companyId, productId, isActive: true },
                select: { vendorId: true },
            });
            if (existingPrices.length >= 10 || existingPrices.some((p) => p.vendorId === order.vendorId))
                continue;
            await this.purchaseRepository.createVendorPrice(tenantId, companyId, {
                vendorId: order.vendorId,
                productId,
                minQuantity: new client_1.Prisma.Decimal(1),
                uomId: line.uomId,
                currencyCode: order.currencyCode || 'IDR',
                unitPrice: new client_1.Prisma.Decimal(Number(line.unitPrice) || 0),
                leadTimeDays: line.leadTimeDays ?? 1,
                isActive: true,
            });
        }
    }
    async lockOrder(tenantId, companyId, userId, id) {
        const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
        if (!existing)
            throw new common_1.NotFoundException('Purchase order not found');
        if (existing.status !== 'CONFIRMED') {
            throw new common_1.BadRequestException('Only confirmed purchase orders can be locked');
        }
        if (existing.isLocked)
            return existing;
        const res = await this.prisma.purchaseOrder.updateMany({
            where: { id, tenantId, companyId, status: 'CONFIRMED', isLocked: false },
            data: { isLocked: true, updatedById: userId, version: { increment: 1 } },
        });
        this.assertMoved(res.count > 0);
        await this.trace(tenantId, companyId, userId, 'purchase.order.locked', 'PurchaseOrder', id, { documentNumber: existing.documentNumber });
        return (await this.purchaseRepository.findById(tenantId, companyId, id));
    }
    async unlockOrder(tenantId, companyId, userId, id) {
        const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
        if (!existing)
            throw new common_1.NotFoundException('Purchase order not found');
        if (!existing.isLocked)
            return existing;
        const res = await this.prisma.purchaseOrder.updateMany({
            where: { id, tenantId, companyId, isLocked: true },
            data: { isLocked: false, updatedById: userId, version: { increment: 1 } },
        });
        this.assertMoved(res.count > 0);
        await this.trace(tenantId, companyId, userId, 'purchase.order.unlocked', 'PurchaseOrder', id, { documentNumber: existing.documentNumber });
        return (await this.purchaseRepository.findById(tenantId, companyId, id));
    }
    async resetToDraft(tenantId, companyId, userId, id) {
        const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
        if (!existing)
            throw new common_1.NotFoundException('Purchase order not found');
        if (existing.status !== 'CANCELLED') {
            throw new common_1.BadRequestException('Only cancelled purchase documents can be reset to draft');
        }
        this.assertMoved(await this.purchaseRepository.transition(tenantId, companyId, id, ['CANCELLED'], 'DRAFT', {
            cancelledAt: null,
            cancelReason: null,
            confirmedAt: null,
            approvalRequestedAt: null,
            approvedAt: null,
            approvedById: null,
            isLocked: false,
            updatedById: userId,
        }, existing.version));
        await this.trace(tenantId, companyId, userId, 'purchase.order.reset_to_draft', 'PurchaseOrder', id, { documentNumber: existing.documentNumber });
        return (await this.purchaseRepository.findById(tenantId, companyId, id));
    }
    async duplicateOrder(tenantId, companyId, userId, id) {
        const source = await this.purchaseRepository.findById(tenantId, companyId, id);
        if (!source)
            throw new common_1.NotFoundException('Purchase order not found');
        return this.createOrder(tenantId, companyId, userId, {
            vendorId: source.vendorId,
            vendorReference: null,
            orderDate: new Date().toISOString(),
            expectedArrivalDate: source.expectedArrivalDate,
            warehouseId: source.warehouseId ?? null,
            paymentTermId: source.paymentTermId ?? null,
            currencyCode: source.currencyCode,
            notes: source.notes,
            termsAndConditions: source.termsAndConditions,
            lines: source.lines.map((l) => ({
                productId: l.productId,
                description: l.description,
                quantity: Number(l.quantity),
                uomId: l.uomId,
                unitPrice: Number(l.unitPrice),
                discountPercent: Number(l.discountPercent),
                leadTimeDays: l.leadTimeDays ?? 1,
                taxCodeId: l.taxCodeId ?? null,
                withholdingTaxCodeId: l.withholdingTaxCodeId ?? null,
                analyticDistribution: l.analyticDistribution ?? null,
            })),
        });
    }
    async deleteOrder(tenantId, companyId, userId, id) {
        const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
        if (!existing)
            throw new common_1.NotFoundException('Purchase order not found');
        if (existing.status !== 'DRAFT' && existing.status !== 'CANCELLED') {
            throw new common_1.BadRequestException('In order to delete a purchase order, you must cancel it first.');
        }
        const [opsCount, billCount] = await Promise.all([
            this.prisma.stockOperation.count({ where: { purchaseOrderId: id, tenantId, companyId } }),
            this.prisma.invoice.count({ where: { purchaseOrderId: id, tenantId, companyId } }),
        ]);
        if (opsCount > 0 || billCount > 0) {
            throw new common_1.BadRequestException('This purchase document has linked receipts or vendor bills and cannot be deleted.');
        }
        const deleted = await this.prisma.purchaseOrder.deleteMany({
            where: { id, tenantId, companyId, status: { in: ['DRAFT', 'CANCELLED'] } },
        });
        this.assertMoved(deleted.count > 0);
        await this.trace(tenantId, companyId, userId, 'purchase.order.deleted', 'PurchaseOrder', id, { documentNumber: existing.documentNumber, status: existing.status });
        return { success: true, message: `Document ${existing.documentNumber} deleted` };
    }
    async getSettings(tenantId, companyId) {
        return this.purchaseRepository.getSettings(tenantId, companyId);
    }
    async saveSettings(tenantId, companyId, userId, data) {
        const before = await this.purchaseRepository.getSettings(tenantId, companyId);
        const saved = await this.purchaseRepository.saveSettings(tenantId, companyId, userId, data);
        await this.trace(tenantId, companyId, userId, 'purchase.settings.updated', 'PurchaseSettings', null, (0, audit_service_1.changesOf)(before, data, ['doubleValidation', 'doubleValidationAmount', 'lockConfirmedOrders']));
        return saved;
    }
    async getAnalysis(tenantId, companyId, query) {
        return this.purchaseRepository.getAnalysis(tenantId, companyId, query);
    }
    async bulkAction(tenantId, companyId, userId, action, ids, options) {
        const result = { action, succeeded: [], failed: [] };
        for (const id of [...new Set(ids)]) {
            const current = await this.purchaseRepository.findById(tenantId, companyId, id);
            try {
                if (!current)
                    throw new common_1.NotFoundException('Purchase order not found');
                let updated;
                if (action === 'send')
                    updated = await this.markAsSent(tenantId, companyId, userId, id);
                else if (action === 'confirm')
                    updated = await this.confirmOrder(tenantId, companyId, userId, id, options.canApprove);
                else if (action === 'approve')
                    updated = await this.approveOrder(tenantId, companyId, userId, id);
                else
                    updated = await this.cancelOrder(tenantId, companyId, userId, id, options.reason ?? '');
                result.succeeded.push({ id, documentNumber: updated.documentNumber, status: updated.status });
            }
            catch (e) {
                result.failed.push({
                    id,
                    documentNumber: current?.documentNumber ?? null,
                    message: e?.response?.message ?? e?.message ?? 'The action failed',
                });
            }
        }
        return result;
    }
    async cancelOrder(tenantId, companyId, userId, id, reason) {
        const existing = await this.purchaseRepository.findById(tenantId, companyId, id);
        if (!existing)
            throw new common_1.NotFoundException('Purchase order not found');
        if (existing.isLocked) {
            throw new common_1.BadRequestException('Unable to cancel a locked purchase order. Unlock it first.');
        }
        if (existing.status === 'CANCELLED') {
            throw new common_1.BadRequestException('The document is already cancelled');
        }
        if (!reason || reason.trim().length < 3) {
            throw new common_1.BadRequestException('The cancellation reason must be at least 3 characters');
        }
        await this.prisma.$transaction(async (tx) => {
            const changed = await tx.purchaseOrder.updateMany({
                where: { id, tenantId, companyId, status: { not: 'CANCELLED' }, isLocked: false },
                data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason.trim(), updatedById: userId, version: { increment: 1 } },
            });
            if (changed.count === 0)
                throw new common_1.ConflictException('This document was changed by another user. Reload and try again');
            await this.hooks.run('purchase-order.before-cancel', tx, { tenantId, companyId, documentId: id, userId });
            await this.audit.logIn(tx, { tenantId, companyId, userId, action: 'purchase.order.cancelled', entity: 'PurchaseOrder', entityId: id, payload: { documentNumber: existing.documentNumber, from: existing.status, reason: reason.trim() } });
        });
        await this.domainEvents.emit('purchase.order.cancelled', { tenantId, companyId, userId, orderId: id });
        const updated = await this.purchaseRepository.findById(tenantId, companyId, id);
        return updated;
    }
    async getOrderById(tenantId, companyId, id) {
        const order = await this.purchaseRepository.findById(tenantId, companyId, id);
        if (!order)
            throw new common_1.NotFoundException('Purchase order not found');
        return order;
    }
    async getOrders(tenantId, companyId, query) {
        return this.purchaseRepository.findMany(tenantId, companyId, query);
    }
    async getKpis(tenantId, companyId) {
        return this.purchaseRepository.getKpis(tenantId, companyId);
    }
    async getVendorPrices(tenantId, companyId, query) {
        return this.purchaseRepository.findVendorPrices(tenantId, companyId, query);
    }
    async createVendorPrice(tenantId, companyId, userId, payload) {
        const [vendor, product, uom] = await Promise.all([
            this.prisma.contact.findFirst({
                where: { id: payload.vendorId, tenantId, companyId, isActive: true },
            }),
            this.prisma.product.findFirst({
                where: { id: payload.productId, tenantId, companyId, isActive: true },
                include: { baseUom: { select: { categoryId: true } } },
            }),
            this.prisma.uom.findFirst({
                where: { id: payload.uomId, tenantId, isActive: true },
            }),
        ]);
        if (!vendor)
            throw new common_1.NotFoundException('Vendor not found');
        if (!product)
            throw new common_1.NotFoundException('Product not found');
        if (!uom)
            throw new common_1.NotFoundException('Invalid unit of measure');
        if (uom.categoryId !== product.baseUom.categoryId) {
            throw new common_1.BadRequestException(`Unit "${uom.name}" is not compatible with the unit category of product "${product.name}"`);
        }
        const created = await this.purchaseRepository.createVendorPrice(tenantId, companyId, {
            vendorId: payload.vendorId,
            productId: payload.productId,
            minQuantity: new client_1.Prisma.Decimal(payload.minQuantity ?? 1),
            uomId: payload.uomId,
            currencyCode: payload.currencyCode || 'IDR',
            unitPrice: new client_1.Prisma.Decimal(payload.unitPrice),
            leadTimeDays: payload.leadTimeDays ?? 1,
            validFrom: payload.validFrom ? new Date(payload.validFrom) : null,
            validTo: payload.validTo ? new Date(payload.validTo) : null,
            isActive: payload.isActive !== undefined ? payload.isActive : true,
        });
        await this.trace(tenantId, companyId, userId, 'purchase.vendor_price.created', 'VendorProductPrice', created?.id ?? null, {
            vendorId: payload.vendorId,
            productId: payload.productId,
            unitPrice: String(payload.unitPrice),
            minQuantity: String(payload.minQuantity ?? 1),
            currencyCode: payload.currencyCode || 'IDR',
        });
        return created;
    }
    async updateVendorPrice(tenantId, companyId, userId, id, payload) {
        const existing = await this.prisma.vendorProductPrice.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing)
            throw new common_1.NotFoundException('Vendor price not found');
        if (payload.uomId && payload.uomId !== existing.uomId) {
            const [uom, product] = await Promise.all([
                this.prisma.uom.findFirst({ where: { id: payload.uomId, tenantId, isActive: true } }),
                this.prisma.product.findFirst({ where: { id: existing.productId, tenantId, companyId }, include: { baseUom: { select: { categoryId: true } } } }),
            ]);
            if (!uom)
                throw new common_1.NotFoundException('Invalid unit of measure');
            if (product && uom.categoryId !== product.baseUom.categoryId) {
                throw new common_1.BadRequestException(`Unit "${uom.name}" is not compatible with the unit category of product "${product.name}"`);
            }
        }
        const updatedPrice = await this.purchaseRepository.updateVendorPrice(tenantId, companyId, id, {
            minQuantity: payload.minQuantity !== undefined ? new client_1.Prisma.Decimal(payload.minQuantity) : undefined,
            uomId: payload.uomId,
            currencyCode: payload.currencyCode,
            unitPrice: payload.unitPrice !== undefined ? new client_1.Prisma.Decimal(payload.unitPrice) : undefined,
            leadTimeDays: payload.leadTimeDays,
            validFrom: payload.validFrom !== undefined ? (payload.validFrom ? new Date(payload.validFrom) : null) : undefined,
            validTo: payload.validTo !== undefined ? (payload.validTo ? new Date(payload.validTo) : null) : undefined,
            isActive: payload.isActive,
        });
        await this.trace(tenantId, companyId, userId, 'purchase.vendor_price.updated', 'VendorProductPrice', id, {
            vendorId: existing.vendorId,
            productId: existing.productId,
            ...(0, audit_service_1.changesOf)(existing, payload, ['unitPrice', 'minQuantity', 'uomId', 'currencyCode', 'leadTimeDays', 'validFrom', 'validTo', 'isActive']),
        });
        return updatedPrice;
    }
    async deleteVendorPrice(tenantId, companyId, userId, id) {
        const existing = await this.prisma.vendorProductPrice.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing)
            throw new common_1.NotFoundException('Vendor price not found');
        const removed = await this.purchaseRepository.deleteVendorPrice(tenantId, companyId, id);
        await this.trace(tenantId, companyId, userId, 'purchase.vendor_price.deleted', 'VendorProductPrice', id, {
            vendorId: existing.vendorId,
            productId: existing.productId,
            unitPrice: existing.unitPrice.toString(),
            minQuantity: existing.minQuantity.toString(),
        });
        return removed;
    }
    async getSuggestedVendorPrice(tenantId, companyId, vendorId, productId, quantity, opts = {}) {
        return this.purchaseRepository.findApplicableVendorPrice(tenantId, companyId, vendorId, productId, quantity, opts);
    }
    async createAlternativeRfq(tenantId, companyId, userId, payload) {
        const source = await this.purchaseRepository.findById(tenantId, companyId, payload.sourceRfqId);
        if (!source)
            throw new common_1.NotFoundException('The source RFQ was not found');
        if (source.vendorId === payload.targetVendorId) {
            throw new common_1.BadRequestException('The alternative vendor must differ from the original vendor');
        }
        if (!['DRAFT', 'RFQ_SENT', 'TO_APPROVE'].includes(source.status)) {
            throw new common_1.BadRequestException('An alternative can only be made from an open RFQ (not a confirmed or cancelled order)');
        }
        const vendor = await this.prisma.contact.findFirst({
            where: { id: payload.targetVendorId, tenantId, companyId, isActive: true },
            include: { addresses: { where: { isPrimary: true }, take: 1 } },
        });
        if (!vendor)
            throw new common_1.NotFoundException('The alternative vendor was not found');
        let groupId = source.alternativeGroupId;
        if (!groupId) {
            groupId = (0, node_crypto_1.randomUUID)();
            await this.prisma.purchaseOrder.update({
                where: { id: source.id },
                data: { alternativeGroupId: groupId },
            });
        }
        const primaryAddress = vendor.addresses[0];
        const vendorAddressSnapshot = primaryAddress
            ? [primaryAddress.street, primaryAddress.city, primaryAddress.postalCode]
                .filter(Boolean)
                .join(', ')
            : null;
        const linesToClone = await Promise.all(source.lines.map(async (l) => {
            let unitPrice = Number(l.unitPrice);
            let leadTimeDays = l.leadTimeDays ?? 1;
            if (l.productId) {
                const suggested = await this.purchaseRepository.findApplicableVendorPrice(tenantId, companyId, vendor.id, l.productId, Number(l.quantity), { uomId: l.uomId, date: new Date(), currencyCode: source.currencyCode });
                if (suggested) {
                    unitPrice = Number(suggested.unitPrice);
                    leadTimeDays = suggested.leadTimeDays;
                }
            }
            const qtyDecimal = new client_1.Prisma.Decimal(Number(l.quantity));
            const priceDecimal = new client_1.Prisma.Decimal(unitPrice);
            const discPercentDecimal = new client_1.Prisma.Decimal(Number(l.discountPercent) || 0);
            const tax = {
                taxCodeId: l.taxCodeId,
                taxNameSnapshot: l.taxName,
                taxRate: new client_1.Prisma.Decimal(l.taxRate),
                taxDppNumerator: l.taxDppNumerator,
                taxDppDenominator: l.taxDppDenominator,
                taxPriceIncluded: l.taxPriceIncluded,
                withholdingTaxCodeId: l.withholdingTaxCodeId,
                analyticDistribution: (0, analytic_distribution_1.readDistribution)(l.analyticDistribution),
                withholdingTaxNameSnapshot: l.withholdingTaxName,
                withholdingTaxType: l.withholdingTaxType,
                withholdingTaxObjectCode: l.withholdingTaxObjectCode,
                withholdingTaxRate: new client_1.Prisma.Decimal(l.withholdingTaxRate ?? 0),
            };
            const { subtotal, discountAmount, totalAmount, taxBase, taxAmount, withholdingTaxAmount } = (0, tax_amounts_1.taxedLineAmounts)(qtyDecimal, priceDecimal, discPercentDecimal, (0, tax_amounts_1.taxRuleOfLine)(tax), (0, tax_amounts_1.withholdingRuleOfLine)(tax));
            return {
                ...tax,
                taxBase,
                taxAmount,
                withholdingTaxAmount,
                productId: l.productId,
                productNameSnapshot: l.productNameSnapshot,
                productSkuSnapshot: l.productSkuSnapshot,
                description: l.description,
                quantity: qtyDecimal,
                uomId: l.uomId,
                uomNameSnapshot: l.uomNameSnapshot,
                unitPrice: priceDecimal,
                discountPercent: discPercentDecimal,
                subtotal,
                discountAmount,
                totalAmount,
                leadTimeDays,
            };
        }));
        const { subtotal, discountTotal, taxTotal, withholdingTaxTotal, totalAmount } = (0, tax_amounts_1.documentTotals)(linesToClone);
        const createdId = await this.prisma.$transaction(async (tx) => {
            const year = new Date().getFullYear();
            const documentNumber = await this.purchaseRepository.generateDocumentNumber(tenantId, companyId, year, tx);
            const created = await this.purchaseRepository.create(tenantId, companyId, {
                documentNumber,
                vendorId: vendor.id,
                vendorReference: null,
                status: 'DRAFT',
                orderDate: new Date(),
                expectedArrivalDate: source.expectedArrivalDate
                    ? new Date(source.expectedArrivalDate)
                    : null,
                warehouseId: source.warehouseId,
                paymentTermId: source.paymentTermId ?? null,
                currencyCode: source.currencyCode,
                vendorNameSnapshot: vendor.name,
                vendorAddressSnapshot,
                vendorPhoneSnapshot: vendor.phone || vendor.mobile || null,
                vendorEmailSnapshot: vendor.email || null,
                subtotal,
                discountTotal,
                taxTotal,
                withholdingTaxTotal,
                totalAmount,
                notes: payload.notes?.trim() || `Alternative quotation for ${source.documentNumber}`,
                termsAndConditions: source.termsAndConditions,
                alternativeGroupId: groupId,
                createdById: userId,
            }, linesToClone.map((l, idx) => ({
                tenantId,
                companyId,
                sequence: idx + 1,
                productId: l.productId || null,
                productNameSnapshot: l.productNameSnapshot,
                productSkuSnapshot: l.productSkuSnapshot,
                description: l.description,
                quantity: l.quantity,
                uomId: l.uomId,
                uomNameSnapshot: l.uomNameSnapshot,
                unitPrice: l.unitPrice,
                discountPercent: l.discountPercent,
                subtotal: l.subtotal,
                discountAmount: l.discountAmount,
                totalAmount: l.totalAmount,
                leadTimeDays: l.leadTimeDays,
                analyticDistribution: (0, analytic_distribution_1.distributionJson)(l.analyticDistribution ?? null),
                ...(0, tax_amounts_1.taxFieldsOf)(l),
            })), tx);
            return created.id;
        });
        const result = await this.purchaseRepository.findById(tenantId, companyId, createdId);
        if (!result)
            throw new common_1.NotFoundException('The order could not be loaded after it was created');
        await this.trace(tenantId, companyId, userId, 'purchase.order.created', 'PurchaseOrder', createdId, { documentNumber: result.documentNumber, totalAmount: result.totalAmount });
        return result;
    }
    async getPriceComparison(tenantId, companyId, alternativeGroupId) {
        return this.purchaseRepository.getPriceComparison(tenantId, companyId, alternativeGroupId);
    }
    async generateOrderPdf(tenantId, companyId, id, type) {
        const order = await this.purchaseRepository.findById(tenantId, companyId, id);
        if (!order)
            throw new common_1.NotFoundException('Purchase order not found');
        const company = await this.companyProfile.documentHeader(tenantId, companyId);
        const isRfq = type === 'rfq' || order.status === 'DRAFT' || order.status === 'RFQ_SENT' || order.status === 'TO_APPROVE';
        return this.pdfService.generateCommercialDocumentPdf({
            documentType: isRfq ? 'RFQ' : 'PURCHASE_ORDER',
            documentTitle: isRfq
                ? 'PERMINTAAN PENAWARAN HARGA (RFQ)'
                : 'SURAT PESANAN PEMBELIAN (PURCHASE ORDER)',
            documentNumber: order.documentNumber,
            date: new Date(order.orderDate).toLocaleDateString('id-ID', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
            }),
            validOrArrivalDateLabel: 'Perkiraan Tanggal Tiba',
            validOrArrivalDate: order.expectedArrivalDate
                ? new Date(order.expectedArrivalDate).toLocaleDateString('id-ID', {
                    year: 'numeric',
                    month: 'long',
                    day: 'numeric',
                })
                : null,
            company: {
                name: company.name,
                code: company.code,
                address: company.address,
                phone: company.phone,
                email: company.email,
                npwp: company.npwp,
                logo: company.logo,
            },
            partner: {
                label: 'Vendor / Pemasok',
                name: order.vendorNameSnapshot,
                address: order.vendorAddressSnapshot,
                phone: order.vendorPhoneSnapshot,
                email: order.vendorEmailSnapshot,
                reference: order.vendorReference,
            },
            creatorName: order.creatorName,
            currencyCode: order.currencyCode,
            lines: order.lines.map((l) => ({
                sequence: l.sequence,
                productName: l.productNameSnapshot,
                sku: l.productSkuSnapshot,
                description: l.description,
                quantity: Number(l.quantity),
                uom: l.uomNameSnapshot,
                unitPrice: Number(l.unitPrice),
                discountPercent: Number(l.discountPercent),
                totalAmount: Number(l.totalAmount),
            })),
            taxRows: (0, pdf_service_js_2.taxRowsFor)(order.lines, order.untaxedTotal),
            subtotal: Number(order.subtotal),
            discountTotal: Number(order.discountTotal),
            totalAmount: Number(order.totalAmount),
            notes: order.notes,
            termsAndConditions: order.termsAndConditions,
        });
    }
    async validateAndCalculateLines(tenantId, companyId, lines) {
        const [taxCodes, withholdingCodes] = await Promise.all([
            this.taxes.resolveForLines(this.prisma, tenantId, companyId, lines.map((l) => l.taxCodeId).filter((v) => Boolean(v)), 'PURCHASE'),
            this.taxes.resolveWithholdingForLines(this.prisma, tenantId, companyId, lines.map((l) => l.withholdingTaxCodeId).filter((v) => Boolean(v)), 'PURCHASE'),
        ]);
        const productIds = lines.map((l) => l.productId).filter(Boolean);
        const uomIds = lines.map((l) => l.uomId);
        const [products, uoms] = await Promise.all([
            productIds.length > 0
                ? this.prisma.product.findMany({
                    where: { id: { in: productIds }, tenantId, companyId, isActive: true },
                    include: { baseUom: true },
                })
                : [],
            this.prisma.uom.findMany({
                where: { id: { in: uomIds }, tenantId, isActive: true },
            }),
        ]);
        const productMap = new Map(products.map((p) => [p.id, p]));
        const uomMap = new Map(uoms.map((u) => [u.id, u]));
        const distributions = await Promise.all(lines.map((l) => (0, analytic_distribution_1.validateDistribution)(this.prisma, tenantId, companyId, l.analyticDistribution)));
        return lines.map((l, lineIndex) => {
            let productName = 'Barang / Jasa Non-Katalog';
            let productSku = null;
            if (l.productId) {
                const prod = productMap.get(l.productId);
                if (!prod) {
                    throw new common_1.NotFoundException(`Product with ID "${l.productId}" not found or inactive`);
                }
                if (!prod.canBePurchased) {
                    throw new common_1.BadRequestException(`Product "${prod.name}" cannot be purchased (canBePurchased = false)`);
                }
                productName = prod.name;
                productSku = prod.internalReference;
            }
            const uom = uomMap.get(l.uomId);
            if (!uom) {
                throw new common_1.NotFoundException(`Unit of measure with ID "${l.uomId}" is invalid`);
            }
            if (l.productId) {
                const prod = productMap.get(l.productId);
                if (prod && prod.baseUom && prod.baseUom.categoryId !== uom.categoryId) {
                    throw new common_1.BadRequestException(`Unit "${uom.name}" does not match the unit category of product "${prod.name}"`);
                }
            }
            const qtyDecimal = new client_1.Prisma.Decimal(l.quantity);
            const priceDecimal = new client_1.Prisma.Decimal(l.unitPrice);
            const discPercentDecimal = new client_1.Prisma.Decimal(l.discountPercent || 0);
            const amounts = (0, tax_amounts_1.taxedLine)(qtyDecimal, priceDecimal, discPercentDecimal, l.taxCodeId ? taxCodes.get(l.taxCodeId) : null, l.withholdingTaxCodeId ? withholdingCodes.get(l.withholdingTaxCodeId) : null);
            return {
                ...amounts,
                productId: l.productId || null,
                productNameSnapshot: productName,
                productSkuSnapshot: productSku,
                description: l.description?.trim() || null,
                quantity: qtyDecimal,
                uomId: uom.id,
                uomNameSnapshot: uom.name,
                unitPrice: priceDecimal,
                discountPercent: discPercentDecimal,
                leadTimeDays: l.leadTimeDays ?? 1,
                analyticDistribution: distributions[lineIndex] ?? null,
            };
        });
    }
};
exports.PurchaseService = PurchaseService;
exports.PurchaseService = PurchaseService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_js_1.PrismaService,
        purchase_repository_js_1.PurchaseRepository,
        pdf_service_js_1.PdfService,
        domain_events_service_js_1.DomainEventsService,
        company_profile_service_js_1.CompanyProfileService,
        taxes_service_1.TaxesService,
        posting_hooks_service_1.PostingHooksService,
        audit_service_1.AuditService])
], PurchaseService);
//# sourceMappingURL=purchase.service.js.map