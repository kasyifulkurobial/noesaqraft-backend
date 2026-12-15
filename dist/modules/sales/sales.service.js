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
var SalesService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.SalesService = void 0;
const analytic_distribution_1 = require("../../core/analytics/analytic-distribution");
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const contact_address_1 = require("../../common/contact-address");
const audit_service_1 = require("../../core/audit/audit.service");
const sales_repository_1 = require("./sales.repository");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const pdf_service_js_1 = require("../../common/pdf/pdf.service.js");
const mail_service_js_1 = require("../../common/mail/mail.service.js");
const company_profile_service_js_1 = require("../../core/companies/company-profile.service.js");
const domain_events_service_1 = require("../../core/events/domain-events.service");
const posting_hooks_service_1 = require("../../core/events/posting-hooks.service");
const ownership_1 = require("../../core/commercial/ownership");
const taxes_service_1 = require("../../core/taxes/taxes.service");
const tax_amounts_1 = require("../../core/taxes/tax-amounts");
const pdf_service_js_2 = require("../../common/pdf/pdf.service.js");
const MARGIN_PERCENT_LIMIT = new client_1.Prisma.Decimal('999.99');
function clampMarginPercent(value) {
    return client_1.Prisma.Decimal.max(MARGIN_PERCENT_LIMIT.neg(), client_1.Prisma.Decimal.min(MARGIN_PERCENT_LIMIT, value)).toDecimalPlaces(2);
}
let SalesService = SalesService_1 = class SalesService {
    prisma;
    auditService;
    salesRepository;
    pdfService;
    mailService;
    domainEvents;
    companyProfile;
    taxes;
    hooks;
    logger = new common_1.Logger(SalesService_1.name);
    constructor(prisma, auditService, salesRepository, pdfService, mailService, domainEvents, companyProfile, taxes, hooks) {
        this.prisma = prisma;
        this.auditService = auditService;
        this.salesRepository = salesRepository;
        this.pdfService = pdfService;
        this.mailService = mailService;
        this.domainEvents = domainEvents;
        this.companyProfile = companyProfile;
        this.taxes = taxes;
        this.hooks = hooks;
    }
    async assertModuleActive(tenantId) {
        const install = await this.prisma.moduleInstallation.findFirst({
            where: { tenantId, moduleId: 'sales', status: 'INSTALLED' },
        });
        if (!install) {
            throw new common_1.ForbiddenException('The Sales module is not installed or is disabled for this company');
        }
    }
    async findQuotations(tenantId, companyId, query) {
        await this.assertModuleActive(tenantId);
        return this.salesRepository.findMany(tenantId, companyId, query, [
            'DRAFT',
            'SENT',
        ]);
    }
    async findOrders(tenantId, companyId, query) {
        await this.assertModuleActive(tenantId);
        return this.salesRepository.findMany(tenantId, companyId, query, [
            'CONFIRMED',
            'CANCELLED',
        ]);
    }
    async findById(tenantId, companyId, id) {
        await this.assertModuleActive(tenantId);
        const order = await this.salesRepository.findById(tenantId, companyId, id);
        if (!order) {
            throw new common_1.NotFoundException(`Sales document "${id}" not found in the active company`);
        }
        return order;
    }
    async getDashboardMetrics(tenantId, companyId) {
        await this.assertModuleActive(tenantId);
        return this.salesRepository.getDashboardMetrics(tenantId, companyId);
    }
    async createSalesOrder(tenantId, companyId, userId, dto) {
        await this.assertModuleActive(tenantId);
        let lines = [...dto.lines];
        let expirationDate = dto.expirationDate ? new Date(dto.expirationDate) : null;
        let termsAndConditions = dto.termsAndConditions || null;
        let notes = dto.notes || null;
        if (dto.templateId) {
            const template = await this.prisma.quotationTemplate.findFirst({
                where: { id: dto.templateId, tenantId, companyId },
                include: { lines: { orderBy: { sequence: 'asc' } } },
            });
            if (template) {
                if (lines.length === 0 && template.lines.length > 0) {
                    lines = template.lines.map((tl) => ({
                        sequence: tl.sequence,
                        lineType: tl.lineType,
                        isOptional: tl.isOptional,
                        productId: tl.productId,
                        name: tl.name,
                        productNameSnapshot: tl.name,
                        quantity: Number(tl.quantity) || 1,
                        uomId: tl.uomId,
                        unitPrice: tl.unitPrice ? Number(tl.unitPrice) : undefined,
                        discountPercent: Number(tl.discountPercent) || 0,
                    }));
                }
                if (!expirationDate && template.validityDays > 0) {
                    const baseDate = dto.quotationDate ? new Date(dto.quotationDate) : new Date();
                    expirationDate = new Date(baseDate.getTime() + template.validityDays * 86400000);
                }
                if (!termsAndConditions && template.termsAndConditions) {
                    termsAndConditions = template.termsAndConditions;
                }
                if (!notes && template.notes) {
                    notes = template.notes;
                }
            }
        }
        if (!lines || lines.length === 0) {
            throw new common_1.BadRequestException('A sales document needs at least one product line');
        }
        const customer = await this.prisma.contact.findFirst({
            where: { id: dto.customerId, tenantId, companyId, isActive: true },
            include: {
                addresses: { orderBy: { isPrimary: 'desc' } },
            },
        });
        if (!customer) {
            throw new common_1.BadRequestException('The customer is invalid, inactive or not registered in this company');
        }
        const customerAddressSnapshot = (0, contact_address_1.addressLine)((0, contact_address_1.pickAddress)(customer.addresses, 'CONTACT'));
        const invoiceAddressDefault = (0, contact_address_1.addressLine)((0, contact_address_1.pickAddress)(customer.addresses, 'INVOICE'));
        const deliveryAddressDefault = (0, contact_address_1.addressLine)((0, contact_address_1.pickAddress)(customer.addresses, 'DELIVERY'));
        if (dto.opportunityId) {
            const opp = await this.prisma.crmRecord.findFirst({
                where: {
                    id: dto.opportunityId,
                    tenantId,
                    companyId,
                    recordType: 'OPPORTUNITY',
                },
            });
            if (!opp) {
                throw new common_1.BadRequestException('The linked CRM opportunity was not found in the active company');
            }
        }
        await (0, ownership_1.assertOwned)(this.prisma, { tenantId, companyId }, {
            priceList: [dto.priceListId],
            paymentTerm: [dto.paymentTermId],
            quotationTemplate: [dto.templateId],
            subscriptionPlan: [dto.subscriptionPlanId],
            warehouse: [dto.warehouseId],
            salesTeam: [dto.teamId],
            user: [dto.salespersonId],
            tag: dto.tagIds,
            utmCampaign: [dto.utmCampaignId],
            utmMedium: [dto.utmMediumId],
            utmSource: [dto.utmSourceId],
        });
        const effectiveOrderDate = dto.quotationDate ? new Date(dto.quotationDate) : new Date();
        const { computedLines, docSubtotal, docDiscountTotal, docTaxTotal, docTotalAmount, docMargin, docMarginPercent } = await this.computeOrderLines(tenantId, companyId, lines, dto.priceListId, effectiveOrderDate);
        let recurringMonthly = null;
        const isSubscription = dto.isSubscription ?? Boolean(dto.subscriptionPlanId);
        if (dto.subscriptionPlanId) {
            const plan = await this.prisma.subscriptionPlan.findFirst({
                where: { id: dto.subscriptionPlanId, tenantId, companyId, isActive: true },
            });
            if (plan) {
                recurringMonthly = (0, core_manifest_1.calculateMrr)(Number(docSubtotal), plan.billingPeriodValue, plan.billingPeriodUnit);
            }
        }
        const currentYear = dto.quotationDate
            ? new Date(dto.quotationDate).getFullYear()
            : new Date().getFullYear();
        const createdOrder = await this.prisma.$transaction(async (tx) => {
            const documentNumber = await this.salesRepository.generateDocumentNumber(tenantId, companyId, currentYear, tx);
            const order = await tx.salesOrder.create({
                data: {
                    tenantId,
                    companyId,
                    documentNumber,
                    customerId: customer.id,
                    opportunityId: dto.opportunityId || null,
                    templateId: dto.templateId || null,
                    salespersonId: dto.salespersonId || null,
                    teamId: dto.teamId || null,
                    customerReference: dto.customerReference || null,
                    invoiceAddressSnapshot: dto.invoiceAddressSnapshot || invoiceAddressDefault,
                    deliveryAddressSnapshot: dto.deliveryAddressSnapshot || deliveryAddressDefault,
                    paymentTermId: dto.paymentTermId || null,
                    priceListId: dto.priceListId || null,
                    warehouseId: dto.warehouseId || null,
                    deliveryDate: dto.deliveryDate ? new Date(dto.deliveryDate) : null,
                    sourceDocument: dto.sourceDocument || null,
                    utmCampaignId: dto.utmCampaignId || null,
                    utmMediumId: dto.utmMediumId || null,
                    utmSourceId: dto.utmSourceId || null,
                    status: 'DRAFT',
                    invoiceStatus: 'NOTHING',
                    isLocked: false,
                    quotationDate: dto.quotationDate ? new Date(dto.quotationDate) : new Date(),
                    expirationDate,
                    currencyCode: dto.currencyCode || 'IDR',
                    customerNameSnapshot: customer.name,
                    customerAddressSnapshot,
                    customerPhoneSnapshot: customer.phone || customer.mobile || null,
                    customerEmailSnapshot: customer.email || null,
                    subtotal: docSubtotal,
                    discountTotal: docDiscountTotal,
                    taxTotal: docTaxTotal,
                    totalAmount: docTotalAmount,
                    margin: docMargin,
                    marginPercent: docMarginPercent,
                    notes,
                    termsAndConditions,
                    isSubscription,
                    subscriptionPlanId: dto.subscriptionPlanId || null,
                    subscriptionState: isSubscription ? 'DRAFT' : null,
                    recurringMonthly: recurringMonthly ? new client_1.Prisma.Decimal(recurringMonthly) : undefined,
                    createdById: userId,
                    lines: {
                        create: computedLines.map((line, idx) => ({
                            tenantId,
                            companyId,
                            sequence: line.sequence ?? (idx + 1) * 10,
                            lineType: line.lineType || 'PRODUCT',
                            isOptional: line.isOptional ?? false,
                            productId: line.productId,
                            productNameSnapshot: line.productNameSnapshot,
                            productSkuSnapshot: line.productSkuSnapshot,
                            description: line.description,
                            quantity: line.quantity,
                            uomId: line.uomId,
                            uomNameSnapshot: line.uomNameSnapshot,
                            unitPrice: line.unitPrice,
                            discountPercent: line.discountPercent,
                            costPrice: line.costPrice,
                            margin: line.margin,
                            marginPercent: line.marginPercent,
                            subtotal: line.subtotal,
                            discountAmount: line.discountAmount,
                            totalAmount: line.totalAmount,
                            analyticDistribution: (0, analytic_distribution_1.distributionJson)(line.analyticDistribution),
                            ...(0, tax_amounts_1.taxFieldsOf)(line),
                        })),
                    },
                    ...(dto.tagIds && dto.tagIds.length > 0
                        ? {
                            tags: {
                                create: dto.tagIds.map((tagId) => ({
                                    tagId,
                                })),
                            },
                        }
                        : {}),
                },
            });
            return order;
        });
        await this.auditService.log({
            tenantId,
            companyId,
            userId,
            action: 'sales.order.created',
            entity: 'SalesOrder',
            entityId: createdOrder.id,
            payload: {
                documentNumber: createdOrder.documentNumber,
                customerName: customer.name,
                totalAmount: docTotalAmount.toString(),
            },
        });
        const result = await this.findById(tenantId, companyId, createdOrder.id);
        return result;
    }
    async updateSalesOrder(tenantId, companyId, userId, id, dto) {
        await this.assertModuleActive(tenantId);
        const existing = await this.prisma.salesOrder.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing) {
            throw new common_1.NotFoundException(`Sales document "${id}" not found`);
        }
        if (existing.isLocked) {
            throw new common_1.BadRequestException('Sales order is locked and cannot be edited. Please unlock it first.');
        }
        if (dto.version !== undefined && dto.version !== existing.version) {
            throw new common_1.ConflictException('This document was changed by another user. Reload and try again');
        }
        if (existing.status === 'CONFIRMED') {
            return this.updateConfirmedOrder(tenantId, companyId, userId, existing, dto);
        }
        if (existing.status !== 'DRAFT' && existing.status !== 'SENT') {
            throw new common_1.BadRequestException('Only DRAFT or SENT quotations can be edited');
        }
        let customerNameSnapshot = existing.customerNameSnapshot;
        let customerAddressSnapshot = existing.customerAddressSnapshot;
        let customerPhoneSnapshot = existing.customerPhoneSnapshot;
        let customerEmailSnapshot = existing.customerEmailSnapshot;
        let customerInvoiceDefault;
        let customerDeliveryDefault;
        if (dto.customerId && dto.customerId !== existing.customerId) {
            const customer = await this.prisma.contact.findFirst({
                where: { id: dto.customerId, tenantId, companyId, isActive: true },
                include: { addresses: { orderBy: { isPrimary: 'desc' } } },
            });
            if (!customer) {
                throw new common_1.BadRequestException('The customer is invalid or inactive');
            }
            customerNameSnapshot = customer.name;
            customerAddressSnapshot = (0, contact_address_1.addressLine)((0, contact_address_1.pickAddress)(customer.addresses, 'CONTACT'));
            customerInvoiceDefault = (0, contact_address_1.addressLine)((0, contact_address_1.pickAddress)(customer.addresses, 'INVOICE'));
            customerDeliveryDefault = (0, contact_address_1.addressLine)((0, contact_address_1.pickAddress)(customer.addresses, 'DELIVERY'));
            customerPhoneSnapshot = customer.phone || customer.mobile || null;
            customerEmailSnapshot = customer.email || null;
        }
        if (dto.opportunityId) {
            const opp = await this.prisma.crmRecord.findFirst({
                where: { id: dto.opportunityId, tenantId, companyId, recordType: 'OPPORTUNITY' },
            });
            if (!opp) {
                throw new common_1.BadRequestException('Invalid CRM opportunity');
            }
        }
        await (0, ownership_1.assertOwned)(this.prisma, { tenantId, companyId }, {
            priceList: [dto.priceListId],
            paymentTerm: [dto.paymentTermId],
            quotationTemplate: [dto.templateId],
            subscriptionPlan: [dto.subscriptionPlanId],
            warehouse: [dto.warehouseId],
            salesTeam: [dto.teamId],
            user: [dto.salespersonId],
            tag: dto.tagIds,
            utmCampaign: [dto.utmCampaignId],
            utmMedium: [dto.utmMediumId],
            utmSource: [dto.utmSourceId],
        });
        await this.prisma.$transaction(async (tx) => {
            const claimed = await tx.salesOrder.updateMany({
                where: { id, tenantId, companyId, status: existing.status, isLocked: false, version: existing.version },
                data: { updatedById: userId },
            });
            if (claimed.count === 0) {
                throw new common_1.ConflictException('This document was changed by another user. Reload and try again');
            }
            let docSubtotal = existing.subtotal;
            let docDiscountTotal = existing.discountTotal;
            let docTotalAmount = existing.totalAmount;
            let docTaxTotal = existing.taxTotal;
            let docMargin = existing.margin;
            let docMarginPercent = existing.marginPercent;
            const priceListIdToUse = dto.priceListId !== undefined ? dto.priceListId : existing.priceListId;
            if (dto.lines) {
                if (dto.lines.length === 0) {
                    throw new common_1.BadRequestException('A sales document needs at least one line');
                }
                const effectiveDate = dto.quotationDate ? new Date(dto.quotationDate) : existing.quotationDate;
                const comp = await this.computeOrderLines(tenantId, companyId, dto.lines, priceListIdToUse, effectiveDate);
                docSubtotal = comp.docSubtotal;
                docDiscountTotal = comp.docDiscountTotal;
                docTaxTotal = comp.docTaxTotal;
                docTotalAmount = comp.docTotalAmount;
                docMargin = comp.docMargin;
                docMarginPercent = comp.docMarginPercent;
                await tx.salesOrderLine.deleteMany({
                    where: { salesOrderId: id },
                });
                await tx.salesOrderLine.createMany({
                    data: comp.computedLines.map((line, idx) => ({
                        tenantId,
                        companyId,
                        salesOrderId: id,
                        sequence: line.sequence ?? (idx + 1) * 10,
                        lineType: line.lineType || 'PRODUCT',
                        isOptional: line.isOptional ?? false,
                        productId: line.productId,
                        productNameSnapshot: line.productNameSnapshot,
                        productSkuSnapshot: line.productSkuSnapshot,
                        description: line.description,
                        quantity: line.quantity,
                        uomId: line.uomId,
                        uomNameSnapshot: line.uomNameSnapshot,
                        unitPrice: line.unitPrice,
                        discountPercent: line.discountPercent,
                        costPrice: line.costPrice,
                        margin: line.margin,
                        marginPercent: line.marginPercent,
                        subtotal: line.subtotal,
                        discountAmount: line.discountAmount,
                        totalAmount: line.totalAmount,
                        analyticDistribution: (0, analytic_distribution_1.distributionJson)(line.analyticDistribution),
                        ...(0, tax_amounts_1.taxFieldsOf)(line),
                    })),
                });
            }
            if (dto.tagIds !== undefined) {
                await tx.salesOrderTag.deleteMany({ where: { salesOrderId: id } });
                if (dto.tagIds.length > 0) {
                    await tx.salesOrderTag.createMany({
                        data: dto.tagIds.map((tagId) => ({ salesOrderId: id, tagId })),
                    });
                }
            }
            await tx.salesOrder.update({
                where: { id },
                data: {
                    customerId: dto.customerId ?? existing.customerId,
                    opportunityId: dto.opportunityId !== undefined ? dto.opportunityId : existing.opportunityId,
                    salespersonId: dto.salespersonId !== undefined ? dto.salespersonId : existing.salespersonId,
                    teamId: dto.teamId !== undefined ? dto.teamId : existing.teamId,
                    customerReference: dto.customerReference !== undefined ? dto.customerReference : existing.customerReference,
                    invoiceAddressSnapshot: dto.invoiceAddressSnapshot !== undefined ? dto.invoiceAddressSnapshot : (customerInvoiceDefault !== undefined ? customerInvoiceDefault : existing.invoiceAddressSnapshot),
                    deliveryAddressSnapshot: dto.deliveryAddressSnapshot !== undefined ? dto.deliveryAddressSnapshot : (customerDeliveryDefault !== undefined ? customerDeliveryDefault : existing.deliveryAddressSnapshot),
                    paymentTermId: dto.paymentTermId !== undefined ? dto.paymentTermId : existing.paymentTermId,
                    priceListId: dto.priceListId !== undefined ? dto.priceListId : existing.priceListId,
                    warehouseId: dto.warehouseId !== undefined ? dto.warehouseId : existing.warehouseId,
                    deliveryDate: dto.deliveryDate !== undefined ? (dto.deliveryDate ? new Date(dto.deliveryDate) : null) : existing.deliveryDate,
                    sourceDocument: dto.sourceDocument !== undefined ? dto.sourceDocument : existing.sourceDocument,
                    utmCampaignId: dto.utmCampaignId !== undefined ? dto.utmCampaignId : existing.utmCampaignId,
                    utmMediumId: dto.utmMediumId !== undefined ? dto.utmMediumId : existing.utmMediumId,
                    utmSourceId: dto.utmSourceId !== undefined ? dto.utmSourceId : existing.utmSourceId,
                    quotationDate: dto.quotationDate ? new Date(dto.quotationDate) : existing.quotationDate,
                    expirationDate: dto.expirationDate !== undefined ? (dto.expirationDate ? new Date(dto.expirationDate) : null) : existing.expirationDate,
                    currencyCode: dto.currencyCode ?? existing.currencyCode,
                    customerNameSnapshot,
                    customerAddressSnapshot,
                    customerPhoneSnapshot,
                    customerEmailSnapshot,
                    subtotal: docSubtotal,
                    discountTotal: docDiscountTotal,
                    taxTotal: docTaxTotal,
                    totalAmount: docTotalAmount,
                    margin: docMargin,
                    marginPercent: docMarginPercent,
                    templateId: dto.templateId !== undefined ? (dto.templateId || null) : existing.templateId,
                    isSubscription: dto.isSubscription !== undefined ? dto.isSubscription : existing.isSubscription,
                    subscriptionPlanId: dto.subscriptionPlanId !== undefined ? (dto.subscriptionPlanId || null) : existing.subscriptionPlanId,
                    notes: dto.notes !== undefined ? dto.notes : existing.notes,
                    termsAndConditions: dto.termsAndConditions !== undefined ? dto.termsAndConditions : existing.termsAndConditions,
                    updatedById: userId,
                    version: { increment: 1 },
                },
            });
        });
        await this.auditService.log({
            tenantId,
            companyId,
            userId,
            action: 'sales.order.updated',
            entity: 'SalesOrder',
            entityId: id,
            payload: {
                documentNumber: existing.documentNumber,
            },
        });
        return this.findById(tenantId, companyId, id);
    }
    async updateConfirmedOrder(tenantId, companyId, userId, existing, dto) {
        const id = existing.id;
        if (existing.isSubscription) {
            throw new common_1.BadRequestException('The lines of a subscription cannot be edited once it is confirmed');
        }
        const fixed = [
            ['customer', dto.customerId, existing.customerId],
            ['currency', dto.currencyCode, existing.currencyCode],
            ['price list', dto.priceListId, existing.priceListId],
            ['warehouse', dto.warehouseId, existing.warehouseId],
            ['payment term', dto.paymentTermId, existing.paymentTermId],
        ];
        for (const [label, given, current] of fixed) {
            if (given !== undefined && given !== null && given !== current) {
                throw new common_1.BadRequestException(`The ${label} cannot be changed once the order is confirmed`);
            }
        }
        const current = await this.prisma.salesOrderLine.findMany({ where: { salesOrderId: id }, orderBy: { sequence: 'asc' } });
        let changes = [];
        let comp = null;
        const byId = new Map(current.map((l) => [l.id, l]));
        if (dto.lines) {
            if (dto.lines.length === 0)
                throw new common_1.BadRequestException('A sales document needs at least one line');
            for (const l of dto.lines) {
                if (l.id && !byId.has(l.id))
                    throw new common_1.BadRequestException('A line to edit does not belong to this order');
            }
            const ids = dto.lines.map((l) => l.id).filter(Boolean);
            if (new Set(ids).size !== ids.length)
                throw new common_1.BadRequestException('A line is listed twice');
            comp = await this.computeOrderLines(tenantId, companyId, dto.lines, existing.priceListId, existing.quotationDate);
            const kept = new Set(ids);
            for (const old of current) {
                if (kept.has(old.id))
                    continue;
                changes.push({ lineId: old.id, oldQuantity: old.quantity.toString(), newQuantity: null, removed: true, productChanged: false, priceChanged: false, productName: old.productNameSnapshot || old.description || 'line' });
            }
            comp.computedLines.forEach((line, idx) => {
                const old = dto.lines[idx].id ? byId.get(dto.lines[idx].id) : undefined;
                if (old && old.lineType === 'PRODUCT' && old.isOptional !== Boolean(line.isOptional)) {
                    throw new common_1.BadRequestException('A line of a confirmed order cannot be made optional or required again: optional lines belong to the quotation');
                }
                if (!old || old.lineType !== 'PRODUCT')
                    return;
                const quantity = new client_1.Prisma.Decimal(line.quantity ?? 0);
                const productChanged = old.productId !== (line.productId ?? null) || old.uomId !== (line.uomId ?? null);
                const priceChanged = !new client_1.Prisma.Decimal(old.unitPrice).equals(line.unitPrice ?? 0) ||
                    !new client_1.Prisma.Decimal(old.discountPercent).equals(line.discountPercent ?? 0) ||
                    (old.taxCodeId ?? null) !== ((0, tax_amounts_1.taxFieldsOf)(line).taxCodeId ?? null);
                if (!quantity.equals(old.quantity) || productChanged || priceChanged) {
                    changes.push({ lineId: old.id, oldQuantity: old.quantity.toString(), newQuantity: quantity.toString(), removed: false, productChanged, priceChanged, productName: old.productNameSnapshot || 'line' });
                }
            });
        }
        const createdLineIds = [];
        await this.prisma.$transaction(async (tx) => {
            const claimed = await tx.salesOrder.updateMany({
                where: { id, tenantId, companyId, status: 'CONFIRMED', isLocked: false, version: existing.version },
                data: { updatedById: userId },
            });
            if (claimed.count === 0)
                throw new common_1.ConflictException('This document was changed by another user. Reload and try again');
            if (changes.length > 0) {
                await this.hooks.run('order.before-lines-update', tx, { tenantId, companyId, kind: 'sales', documentId: id, userId, changes });
            }
            if (comp) {
                const removedIds = changes.filter((c) => c.removed).map((c) => c.lineId);
                if (removedIds.length > 0)
                    await tx.salesOrderLine.deleteMany({ where: { id: { in: removedIds } } });
                for (const [idx, line] of comp.computedLines.entries()) {
                    const lineId = dto.lines[idx].id;
                    const data = {
                        sequence: line.sequence ?? (idx + 1) * 10,
                        lineType: line.lineType || 'PRODUCT',
                        isOptional: line.isOptional ?? false,
                        productId: line.productId,
                        productNameSnapshot: line.productNameSnapshot,
                        productSkuSnapshot: line.productSkuSnapshot,
                        description: line.description,
                        quantity: line.quantity,
                        uomId: line.uomId,
                        uomNameSnapshot: line.uomNameSnapshot,
                        unitPrice: line.unitPrice,
                        discountPercent: line.discountPercent,
                        costPrice: line.costPrice,
                        margin: line.margin,
                        marginPercent: line.marginPercent,
                        subtotal: line.subtotal,
                        discountAmount: line.discountAmount,
                        totalAmount: line.totalAmount,
                        analyticDistribution: (0, analytic_distribution_1.distributionJson)(line.analyticDistribution),
                        ...(0, tax_amounts_1.taxFieldsOf)(line),
                    };
                    if (lineId)
                        await tx.salesOrderLine.update({ where: { id: lineId }, data });
                    else
                        createdLineIds.push((await tx.salesOrderLine.create({ data: { ...data, tenantId, companyId, salesOrderId: id } })).id);
                }
            }
            await tx.salesOrder.update({
                where: { id },
                data: {
                    ...(comp
                        ? {
                            subtotal: comp.docSubtotal,
                            discountTotal: comp.docDiscountTotal,
                            taxTotal: comp.docTaxTotal,
                            totalAmount: comp.docTotalAmount,
                            margin: comp.docMargin,
                            marginPercent: comp.docMarginPercent,
                        }
                        : {}),
                    customerReference: dto.customerReference !== undefined ? dto.customerReference : existing.customerReference,
                    deliveryDate: dto.deliveryDate !== undefined ? (dto.deliveryDate ? new Date(dto.deliveryDate) : null) : existing.deliveryDate,
                    notes: dto.notes !== undefined ? dto.notes : existing.notes,
                    termsAndConditions: dto.termsAndConditions !== undefined ? dto.termsAndConditions : existing.termsAndConditions,
                    updatedById: userId,
                    version: { increment: 1 },
                },
            });
        });
        await this.auditService.log({
            tenantId,
            companyId,
            userId,
            action: 'sales.order.lines-edited',
            entity: 'SalesOrder',
            entityId: id,
            payload: { documentNumber: existing.documentNumber, changedLines: changes.length },
        });
        if (comp) {
            const lineIds = [...changes.filter((c) => !c.removed && (c.productChanged || !new client_1.Prisma.Decimal(c.oldQuantity).equals(c.newQuantity ?? c.oldQuantity))).map((c) => c.lineId), ...createdLineIds];
            await this.domainEvents.emit('order.lines-updated', { tenantId, companyId, userId, orderId: id, kind: 'sales', lineIds });
        }
        return this.findById(tenantId, companyId, id);
    }
    async markAsSent(tenantId, companyId, userId, id) {
        await this.assertModuleActive(tenantId);
        const existing = await this.prisma.salesOrder.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing) {
            throw new common_1.NotFoundException(`Sales document not found`);
        }
        if (existing.status !== 'DRAFT') {
            throw new common_1.BadRequestException(`Only DRAFT documents can be marked as sent. Current status: ${existing.status}`);
        }
        await this.prisma.salesOrder.update({
            where: { id },
            data: {
                status: 'SENT',
                updatedById: userId,
                version: { increment: 1 },
            },
        });
        await this.auditService.log({
            tenantId,
            companyId,
            userId,
            action: 'sales.order.sent',
            entity: 'SalesOrder',
            entityId: id,
            payload: { documentNumber: existing.documentNumber },
        });
        return this.findById(tenantId, companyId, id);
    }
    async confirmOrder(tenantId, companyId, userId, id) {
        await this.assertModuleActive(tenantId);
        const existing = await this.prisma.salesOrder.findFirst({
            where: { id, tenantId, companyId },
            include: {
                lines: {
                    include: {
                        product: { select: { productType: true, salesInvoicePolicy: true } },
                    },
                },
            },
        });
        if (!existing) {
            throw new common_1.NotFoundException(`Sales document not found`);
        }
        if (existing.status !== 'DRAFT' && existing.status !== 'SENT') {
            throw new common_1.BadRequestException(`Only DRAFT or SENT quotations can be confirmed as sales orders. Current status: ${existing.status}`);
        }
        const billableLines = existing.lines.filter((l) => l.lineType === 'PRODUCT' && !l.isOptional);
        if (billableLines.length === 0) {
            throw new common_1.BadRequestException('An order cannot be confirmed without at least one billable product line');
        }
        const isSubOrder = Boolean(existing.isSubscription || existing.subscriptionPlanId);
        let initialInvoiceStatus = 'TO_INVOICE';
        if (!isSubOrder) {
            const invInst = await this.prisma.moduleInstallation.findUnique({
                where: { tenantId_moduleId: { tenantId, moduleId: 'inventory' } },
                select: { status: true },
            });
            const invInstalled = invInst?.status === 'INSTALLED';
            if (invInstalled &&
                billableLines.every((l) => l.product?.productType === 'GOODS' && l.product?.salesInvoicePolicy === 'DELIVERED')) {
                initialInvoiceStatus = 'NOTHING';
            }
        }
        let subscriptionStateUpdate = undefined;
        let subscriptionStartDateUpdate = undefined;
        let nextInvoiceDateUpdate = undefined;
        let recurringMonthlyUpdate = undefined;
        if (existing.isSubscription || existing.subscriptionPlanId) {
            subscriptionStateUpdate = 'IN_PROGRESS';
            const startDate = existing.subscriptionStartDate || new Date();
            subscriptionStartDateUpdate = startDate;
            if (existing.subscriptionPlanId) {
                const plan = await this.prisma.subscriptionPlan.findFirst({
                    where: { id: existing.subscriptionPlanId, tenantId, companyId },
                });
                if (plan) {
                    nextInvoiceDateUpdate = (0, core_manifest_1.computeNextInvoiceDate)(startDate, plan.billingPeriodValue, plan.billingPeriodUnit);
                    const mrr = (0, core_manifest_1.calculateMrr)(Number(existing.subtotal), plan.billingPeriodValue, plan.billingPeriodUnit);
                    recurringMonthlyUpdate = new client_1.Prisma.Decimal(mrr);
                }
            }
        }
        const updated = await this.prisma.salesOrder.updateMany({
            where: {
                id,
                tenantId,
                companyId,
                version: existing.version,
            },
            data: {
                status: 'CONFIRMED',
                confirmedAt: new Date(),
                invoiceStatus: initialInvoiceStatus,
                subscriptionState: subscriptionStateUpdate,
                subscriptionStartDate: subscriptionStartDateUpdate,
                nextInvoiceDate: nextInvoiceDateUpdate,
                recurringMonthly: recurringMonthlyUpdate,
                updatedById: userId,
                version: { increment: 1 },
            },
        });
        if (updated.count === 0) {
            throw new common_1.ConflictException('This document was changed by another user. Reload and try again');
        }
        await this.auditService.log({
            tenantId,
            companyId,
            userId,
            action: 'sales.order.confirmed',
            entity: 'SalesOrder',
            entityId: id,
            payload: {
                documentNumber: existing.documentNumber,
                totalAmount: existing.totalAmount.toString(),
            },
        });
        await this.domainEvents.emit('sales.order.confirmed', { tenantId, companyId, userId, orderId: id });
        return this.findById(tenantId, companyId, id);
    }
    async cancelOrder(tenantId, companyId, userId, id, dto) {
        await this.assertModuleActive(tenantId);
        const existing = await this.prisma.salesOrder.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing) {
            throw new common_1.NotFoundException(`Sales document not found`);
        }
        if (existing.status === 'CANCELLED') {
            throw new common_1.BadRequestException('This sales document is already cancelled');
        }
        if (existing.isLocked) {
            throw new common_1.BadRequestException('You cannot cancel a locked order. Please unlock it first.');
        }
        await this.prisma.$transaction(async (tx) => {
            const changed = await tx.salesOrder.updateMany({
                where: { id, tenantId, companyId, status: existing.status, isLocked: false },
                data: {
                    status: 'CANCELLED',
                    cancelledAt: new Date(),
                    cancelReason: dto.reason,
                    invoiceStatus: 'NOTHING',
                    ...(existing.isSubscription ? { subscriptionState: 'CLOSED', subscriptionEndDate: new Date() } : {}),
                    updatedById: userId,
                    version: { increment: 1 },
                },
            });
            if (changed.count === 0) {
                throw new common_1.ConflictException('This document was changed by another user. Reload and try again');
            }
            await this.hooks.run('sales-order.before-cancel', tx, { tenantId, companyId, documentId: id, userId });
        });
        await this.auditService.log({
            tenantId,
            companyId,
            userId,
            action: 'sales.order.cancelled',
            entity: 'SalesOrder',
            entityId: id,
            payload: {
                documentNumber: existing.documentNumber,
                reason: dto.reason,
            },
        });
        await this.domainEvents.emit('sales.order.cancelled', { tenantId, companyId, userId, orderId: id });
        return this.findById(tenantId, companyId, id);
    }
    async computeOrderLines(tenantId, companyId, lines, priceListId, orderDate) {
        const taxCodes = await this.taxes.resolveForLines(this.prisma, tenantId, companyId, lines.map((l) => l.taxCodeId).filter((v) => Boolean(v)), 'SALE');
        const distributions = await Promise.all(lines.map((l) => (0, analytic_distribution_1.validateDistribution)(this.prisma, tenantId, companyId, l.analyticDistribution)));
        let priceListItems = [];
        if (priceListId) {
            const priceList = await this.prisma.priceList.findFirst({
                where: { id: priceListId, tenantId, companyId, isActive: true },
                include: { items: true },
            });
            if (priceList) {
                const refDay = (orderDate ?? new Date()).toISOString().slice(0, 10);
                const startDay = priceList.startDate ? priceList.startDate.toISOString().slice(0, 10) : null;
                const endDay = priceList.endDate ? priceList.endDate.toISOString().slice(0, 10) : null;
                const withinRange = (!startDay || refDay >= startDay) &&
                    (!endDay || refDay <= endDay);
                if (withinRange) {
                    priceListItems = priceList.items;
                }
            }
        }
        const computedLines = [];
        for (const [lineIndex, line] of lines.entries()) {
            const lineType = line.lineType || 'PRODUCT';
            const isOptional = Boolean(line.isOptional);
            if (lineType === 'SECTION' || lineType === 'NOTE') {
                const title = line.productNameSnapshot || line.description || (lineType === 'SECTION' ? 'Section' : 'Note');
                computedLines.push({
                    sequence: line.sequence,
                    lineType,
                    isOptional: false,
                    productId: null,
                    productNameSnapshot: title,
                    productSkuSnapshot: null,
                    description: line.description || null,
                    quantity: new client_1.Prisma.Decimal(0),
                    uomId: null,
                    uomNameSnapshot: null,
                    unitPrice: new client_1.Prisma.Decimal(0),
                    discountPercent: new client_1.Prisma.Decimal(0),
                    costPrice: new client_1.Prisma.Decimal(0),
                    margin: new client_1.Prisma.Decimal(0),
                    marginPercent: new client_1.Prisma.Decimal(0),
                    subtotal: new client_1.Prisma.Decimal(0),
                    discountAmount: new client_1.Prisma.Decimal(0),
                    totalAmount: new client_1.Prisma.Decimal(0),
                    taxCodeId: null,
                    taxNameSnapshot: null,
                    taxRate: new client_1.Prisma.Decimal(0),
                    taxDppNumerator: 1,
                    taxDppDenominator: 1,
                    taxPriceIncluded: false,
                    taxBase: new client_1.Prisma.Decimal(0),
                    taxAmount: new client_1.Prisma.Decimal(0),
                    analyticDistribution: null,
                });
                continue;
            }
            let productName = line.productNameSnapshot || 'Item Layanan Kustom';
            let productSku = null;
            let uomName = 'Unit';
            let resolvedUomId = line.uomId || null;
            let resolvedPrice = line.unitPrice !== undefined && line.unitPrice !== null ? new client_1.Prisma.Decimal(line.unitPrice) : null;
            const priceFromCatalog = resolvedPrice === null;
            let uomRatio = new client_1.Prisma.Decimal(1);
            let resolvedDiscount = line.discountPercent !== undefined && line.discountPercent !== null
                ? new client_1.Prisma.Decimal(line.discountPercent)
                : new client_1.Prisma.Decimal(0);
            let fetchedProduct = null;
            if (line.productId) {
                const product = await this.prisma.product.findFirst({
                    where: {
                        id: line.productId,
                        tenantId,
                        companyId,
                        isActive: true,
                    },
                    include: {
                        baseUom: true,
                    },
                });
                fetchedProduct = product;
                if (!product) {
                    throw new common_1.BadRequestException(`Product "${line.productId}" not found or inactive`);
                }
                if (!product.canBeSold) {
                    throw new common_1.BadRequestException(`Product "${product.name}" cannot be sold (canBeSold = false)`);
                }
                resolvedUomId = line.uomId || product.baseUomId;
                const selectedUom = await this.prisma.uom.findFirst({
                    where: { id: resolvedUomId, tenantId, isActive: true },
                });
                if (!selectedUom) {
                    throw new common_1.BadRequestException('The unit of measure is invalid or inactive');
                }
                if (selectedUom.categoryId !== product.baseUom.categoryId) {
                    throw new common_1.BadRequestException(`Unit "${selectedUom.name}" is not compatible with the unit category of product "${product.name}"`);
                }
                uomRatio = new client_1.Prisma.Decimal(selectedUom.conversionFactor).div(product.baseUom.conversionFactor);
                const baseQuantity = new client_1.Prisma.Decimal(line.quantity ?? 1).mul(uomRatio);
                const matchingItems = priceListItems.filter((i) => (i.productId === line.productId ||
                    (product.templateId && i.templateId === product.templateId)) &&
                    baseQuantity.gte(new client_1.Prisma.Decimal(i.minQuantity ?? 1)));
                matchingItems.sort((a, b) => {
                    const aProd = a.productId ? 1 : 0;
                    const bProd = b.productId ? 1 : 0;
                    if (aProd !== bProd)
                        return bProd - aProd;
                    return Number(b.minQuantity || 1) - Number(a.minQuantity || 1);
                });
                const pli = matchingItems[0];
                if (pli) {
                    if (pli.fixedPrice !== null && (line.unitPrice === undefined || line.unitPrice === null)) {
                        resolvedPrice = new client_1.Prisma.Decimal(pli.fixedPrice);
                    }
                    else if (pli.discountPercent !== null) {
                        if (line.unitPrice === undefined || line.unitPrice === null) {
                            resolvedPrice = new client_1.Prisma.Decimal(product.salePrice);
                        }
                        if (line.discountPercent === undefined || line.discountPercent === null) {
                            resolvedDiscount = new client_1.Prisma.Decimal(pli.discountPercent);
                        }
                    }
                }
                if (resolvedPrice === null) {
                    resolvedPrice = new client_1.Prisma.Decimal(product.salePrice);
                }
                productName = product.name;
                productSku = product.internalReference;
                uomName = selectedUom.name;
            }
            else {
                if (!resolvedUomId) {
                    throw new common_1.BadRequestException('The unit of measure is required for product lines');
                }
                const selectedUom = await this.prisma.uom.findFirst({
                    where: { id: resolvedUomId, tenantId, isActive: true },
                });
                if (!selectedUom) {
                    throw new common_1.BadRequestException('Invalid unit of measure');
                }
                productName = line.productNameSnapshot || line.description || 'Layanan Non-Master';
                uomName = selectedUom.name;
                if (resolvedPrice === null) {
                    resolvedPrice = new client_1.Prisma.Decimal(0);
                }
            }
            if (priceFromCatalog && fetchedProduct)
                resolvedPrice = resolvedPrice.mul(uomRatio).toDecimalPlaces(2, client_1.Prisma.Decimal.ROUND_HALF_UP);
            const qty = new client_1.Prisma.Decimal(line.quantity ?? 1);
            const unitPrice = resolvedPrice;
            const discountPercent = resolvedDiscount;
            if (qty.lte(0)) {
                throw new common_1.BadRequestException('Quantity must be greater than 0');
            }
            if (unitPrice.lt(0)) {
                throw new common_1.BadRequestException('Unit price cannot be negative');
            }
            if (discountPercent.lt(0) || discountPercent.gt(100)) {
                throw new common_1.BadRequestException('Discount must be between 0% and 100%');
            }
            const amounts = (0, tax_amounts_1.taxedLine)(qty, unitPrice, discountPercent, line.taxCodeId ? taxCodes.get(line.taxCodeId) : null);
            let lineCostPrice = new client_1.Prisma.Decimal(0);
            if (line.costPrice !== undefined && line.costPrice !== null) {
                lineCostPrice = new client_1.Prisma.Decimal(line.costPrice);
            }
            else if (fetchedProduct) {
                if (fetchedProduct.averageCost && Number(fetchedProduct.averageCost) > 0) {
                    lineCostPrice = new client_1.Prisma.Decimal(fetchedProduct.averageCost).mul(uomRatio);
                }
                else if (fetchedProduct.purchasePrice) {
                    lineCostPrice = new client_1.Prisma.Decimal(fetchedProduct.purchasePrice).mul(uomRatio);
                }
            }
            const lineTotalCost = lineCostPrice.mul(qty);
            const lineMargin = amounts.subtotal.sub(lineTotalCost);
            const lineMarginPercent = clampMarginPercent(amounts.subtotal.gt(0) ? lineMargin.div(amounts.subtotal).mul(100) : new client_1.Prisma.Decimal(0));
            computedLines.push({
                sequence: line.sequence,
                lineType,
                isOptional,
                productId: line.productId || null,
                productNameSnapshot: productName,
                productSkuSnapshot: productSku,
                description: line.description || null,
                quantity: qty,
                uomId: resolvedUomId,
                uomNameSnapshot: uomName,
                unitPrice,
                discountPercent,
                costPrice: lineCostPrice,
                margin: lineMargin,
                marginPercent: lineMarginPercent,
                analyticDistribution: distributions[lineIndex] ?? null,
                ...amounts,
            });
        }
        const billableLines = computedLines.filter((l) => !l.isOptional && l.lineType !== 'SECTION' && l.lineType !== 'NOTE');
        const totals = (0, tax_amounts_1.documentTotals)(billableLines);
        const totalMargin = billableLines.reduce((acc, l) => acc.add(l.margin), new client_1.Prisma.Decimal(0));
        const totalUntaxed = totals.subtotal;
        const totalMarginPercent = clampMarginPercent(totalUntaxed.gt(0) ? totalMargin.div(totalUntaxed).mul(100) : new client_1.Prisma.Decimal(0));
        return {
            computedLines,
            docSubtotal: totals.subtotal,
            docDiscountTotal: totals.discountTotal,
            docTaxTotal: totals.taxTotal,
            docTotalAmount: totals.totalAmount,
            docMargin: totalMargin,
            docMarginPercent: totalMarginPercent,
        };
    }
    async generateOrderPdf(tenantId, companyId, id, type) {
        await this.assertModuleActive(tenantId);
        const order = await this.salesRepository.findById(tenantId, companyId, id);
        if (!order) {
            throw new common_1.NotFoundException('Sales document not found');
        }
        const company = await this.companyProfile.documentHeader(tenantId, companyId);
        const isQuotation = type === 'quotation' || order.status === 'DRAFT' || order.status === 'SENT';
        return this.pdfService.generateCommercialDocumentPdf({
            documentType: isQuotation ? 'QUOTATION' : 'SALES_ORDER',
            documentTitle: isQuotation
                ? 'PENAWARAN HARGA (QUOTATION)'
                : 'SURAT PESANAN PENJUALAN (SALES ORDER)',
            documentNumber: order.documentNumber,
            date: new Date(order.quotationDate).toLocaleDateString('id-ID', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
            }),
            validOrArrivalDateLabel: 'Berlaku Hingga',
            validOrArrivalDate: order.expirationDate
                ? new Date(order.expirationDate).toLocaleDateString('id-ID', {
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
                label: 'Pelanggan',
                name: order.customerName,
                address: order.customerAddressSnapshot,
                phone: order.customerPhoneSnapshot,
                email: order.customerEmailSnapshot,
            },
            creatorName: order.creatorName,
            currencyCode: order.currencyCode,
            lines: order.lines.map((l) => ({
                sequence: l.sequence,
                productName: l.lineType === 'SECTION' ? `[ ${l.productNameSnapshot} ]` : l.productNameSnapshot,
                sku: l.lineType === 'SECTION' || l.lineType === 'NOTE' ? '' : (l.productSkuSnapshot || ''),
                description: l.description,
                quantity: Number(l.quantity),
                uom: l.uomNameSnapshot || '',
                unitPrice: Number(l.unitPrice),
                discountPercent: Number(l.discountPercent),
                totalAmount: Number(l.totalAmount),
            })),
            taxRows: (0, pdf_service_js_2.taxRowsFor)(order.lines.filter((l) => !l.isOptional), order.untaxedTotal),
            subtotal: Number(order.subtotal),
            discountTotal: Number(order.discountTotal),
            totalAmount: Number(order.totalAmount),
            notes: order.notes,
            termsAndConditions: order.termsAndConditions,
        });
    }
    async lockOrder(tenantId, companyId, userId, id) {
        await this.assertModuleActive(tenantId);
        const existing = await this.prisma.salesOrder.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing) {
            throw new common_1.NotFoundException(`Sales document not found`);
        }
        if (existing.status !== 'CONFIRMED') {
            throw new common_1.BadRequestException('Only confirmed orders can be locked');
        }
        if (existing.isLocked) {
            return this.findById(tenantId, companyId, id);
        }
        await this.prisma.salesOrder.update({
            where: { id },
            data: {
                isLocked: true,
                lockedAt: new Date(),
                lockedById: userId,
                updatedById: userId,
                version: { increment: 1 },
            },
        });
        await this.auditService.log({
            tenantId,
            companyId,
            userId,
            action: 'sales.order.locked',
            entity: 'SalesOrder',
            entityId: id,
            payload: { documentNumber: existing.documentNumber },
        });
        return this.findById(tenantId, companyId, id);
    }
    async unlockOrder(tenantId, companyId, userId, id) {
        await this.assertModuleActive(tenantId);
        const existing = await this.prisma.salesOrder.findFirst({
            where: { id, tenantId, companyId },
        });
        if (!existing) {
            throw new common_1.NotFoundException(`Sales document not found`);
        }
        if (!existing.isLocked) {
            return this.findById(tenantId, companyId, id);
        }
        await this.prisma.salesOrder.update({
            where: { id },
            data: {
                isLocked: false,
                lockedAt: null,
                lockedById: null,
                updatedById: userId,
                version: { increment: 1 },
            },
        });
        await this.auditService.log({
            tenantId,
            companyId,
            userId,
            action: 'sales.order.unlocked',
            entity: 'SalesOrder',
            entityId: id,
            payload: { documentNumber: existing.documentNumber },
        });
        return this.findById(tenantId, companyId, id);
    }
    async setToQuotation(tenantId, companyId, userId, id, canCancel = true) {
        await this.assertModuleActive(tenantId);
        const existing = await this.prisma.salesOrder.findFirst({
            where: { id, tenantId, companyId },
            include: {
                invoices: {
                    where: { status: { not: 'CANCELLED' } },
                },
                stockOperations: {
                    where: { status: 'DONE' },
                },
            },
        });
        if (!existing) {
            throw new common_1.NotFoundException(`Sales document not found`);
        }
        if (existing.status !== 'CONFIRMED' && existing.status !== 'CANCELLED') {
            throw new common_1.BadRequestException('Only confirmed or cancelled orders can be set back to quotation');
        }
        if (existing.isLocked) {
            throw new common_1.BadRequestException('You cannot set a locked order back to quotation. Please unlock it first.');
        }
        if (existing.status === 'CONFIRMED' && !canCancel) {
            throw new common_1.ForbiddenException('Setting a confirmed order back to quotation needs the permission to cancel orders (sales.cancel)');
        }
        if (existing.invoices.length > 0) {
            throw new common_1.BadRequestException(`Cannot set order ${existing.documentNumber} to quotation because ${existing.invoices.length} active invoice(s) exist. Please cancel the invoices first.`);
        }
        if (existing.stockOperations.length > 0) {
            throw new common_1.BadRequestException(`Cannot set order ${existing.documentNumber} to quotation because completed delivery operations exist.`);
        }
        await this.prisma.$transaction(async (tx) => {
            const reset = await tx.salesOrder.updateMany({
                where: { id, tenantId, companyId, status: existing.status, version: existing.version, isLocked: false },
                data: {
                    status: 'DRAFT',
                    confirmedAt: null,
                    cancelledAt: null,
                    cancelReason: null,
                    invoiceStatus: 'NOTHING',
                    isLocked: false,
                    lockedAt: null,
                    lockedById: null,
                    ...(existing.isSubscription ? { subscriptionState: 'DRAFT', nextInvoiceDate: null, subscriptionStartDate: null } : {}),
                    updatedById: userId,
                    version: { increment: 1 },
                },
            });
            if (reset.count === 0)
                throw new common_1.ConflictException('This document was changed by another user. Reload and try again');
            await tx.stockOperation.updateMany({
                where: {
                    salesOrderId: id,
                    status: { in: ['DRAFT', 'READY'] },
                },
                data: {
                    status: 'CANCELLED',
                },
            });
        });
        await this.auditService.log({
            tenantId,
            companyId,
            userId,
            action: 'sales.order.reset_to_quotation',
            entity: 'SalesOrder',
            entityId: id,
            payload: { documentNumber: existing.documentNumber },
        });
        return this.findById(tenantId, companyId, id);
    }
    async sendOrderEmail(tenantId, companyId, userId, id, dto) {
        await this.assertModuleActive(tenantId);
        const order = await this.findById(tenantId, companyId, id);
        if (!order) {
            throw new common_1.NotFoundException('Sales document not found');
        }
        if (order.status === 'CANCELLED') {
            throw new common_1.BadRequestException('A cancelled document cannot be sent to the customer');
        }
        let attachment = null;
        if (dto.attachPdf !== false) {
            const docType = order.status === 'CONFIRMED' ? 'order' : 'quotation';
            const pdfBuffer = await this.generateOrderPdf(tenantId, companyId, id, docType);
            attachment = {
                buffer: pdfBuffer,
                filename: `${order.documentNumber.replace(/\//g, '-')}.pdf`,
            };
        }
        const result = await this.mailService.sendDocumentEmail({ tenantId, companyId, userId }, {
            recipientEmail: dto.recipientEmail,
            recipientName: dto.recipientName || order.customerName,
            subject: dto.subject,
            bodyText: dto.bodyText,
            documentType: 'SALES_ORDER',
            documentId: id,
            documentNumber: order.documentNumber,
            attachment,
        });
        if (order.status === 'DRAFT') {
            await this.prisma.salesOrder.update({
                where: { id },
                data: {
                    status: 'SENT',
                    updatedById: userId,
                    version: { increment: 1 },
                },
            });
        }
        return {
            success: true,
            mailLogId: result.id,
            message: `Email successfully dispatched to ${dto.recipientEmail}`,
            sentAt: result.sentAt,
        };
    }
    async getWhatsAppShare(tenantId, companyId, id) {
        await this.assertModuleActive(tenantId);
        const order = await this.findById(tenantId, companyId, id);
        if (!order) {
            throw new common_1.NotFoundException('Sales document not found');
        }
        const phone = order.customerPhoneSnapshot || order.customer?.phone || '';
        let cleanPhone = phone.replace(/[^0-9]/g, '');
        if (cleanPhone.startsWith('0')) {
            cleanPhone = '62' + cleanPhone.slice(1);
        }
        const header = await this.companyProfile.documentHeader(tenantId, companyId);
        const companyName = header?.name || 'Perusahaan Kami';
        const formattedTotal = new Intl.NumberFormat('id-ID', {
            style: 'currency',
            currency: 'IDR',
            maximumFractionDigits: 0,
        }).format(parseFloat(order.totalAmount) || 0);
        const docType = order.status === 'CONFIRMED' ? 'Pesanan Penjualan (Sales Order)' : 'Surat Penawaran Harga (Quotation)';
        const messageText = `Yth. Bapak/Ibu ${order.customerName},\n\nTerima kasih atas kepercayaannya. Berikut kami sampaikan rincian ${docType}:\n• No. Dokumen: ${order.documentNumber}\n• Tanggal: ${new Date(order.quotationDate).toLocaleDateString('id-ID')}\n• Total Nilai: ${formattedTotal}\n\nSilakan konfirmasi pesanan atau hubungi kami apabila memerlukan penyesuaian.\n\nSalam hormat,\n${companyName}`;
        const whatsappUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(messageText)}`;
        return {
            customerPhone: phone || null,
            customerName: order.customerName,
            documentNumber: order.documentNumber,
            totalAmount: order.totalAmount,
            messageText,
            whatsappUrl,
        };
    }
    async findSalesCustomers(tenantId, companyId, query) {
        await this.assertModuleActive(tenantId);
        return this.salesRepository.findSalesCustomers(tenantId, companyId, query);
    }
    async getReportingBreakdown(tenantId, companyId, query) {
        await this.assertModuleActive(tenantId);
        return this.salesRepository.getReportingBreakdown(tenantId, companyId, query);
    }
    async findLoyaltyPrograms(tenantId, companyId, query) {
        await this.assertModuleActive(tenantId);
        return this.salesRepository.findLoyaltyPrograms(tenantId, companyId, query);
    }
    async createLoyaltyProgram(tenantId, companyId, userId, data) {
        await this.assertModuleActive(tenantId);
        if (data.rewardType === 'PERCENT' && Number(data.rewardValue) > 100)
            throw new common_1.BadRequestException('A percentage reward cannot be more than 100');
        const start = data.startDate ? new Date(data.startDate) : null;
        const end = data.endDate ? new Date(data.endDate) : null;
        if ((start && Number.isNaN(start.getTime())) || (end && Number.isNaN(end.getTime())))
            throw new common_1.BadRequestException('The start and end dates must be valid dates');
        if (start && end && end < start)
            throw new common_1.BadRequestException('The end date cannot be before the start date');
        const created = await this.salesRepository.createLoyaltyProgram(tenantId, companyId, data);
        await this.auditService.log({
            tenantId,
            companyId,
            userId,
            action: 'sales.loyalty_program.created',
            entity: 'LoyaltyProgram',
            entityId: created?.id ?? null,
            payload: { name: data.name, programType: data.programType, rewardType: data.rewardType, rewardValue: String(data.rewardValue), promoCode: data.promoCode ?? null },
        });
        return created;
    }
    async deleteLoyaltyProgram(tenantId, companyId, userId, id) {
        await this.assertModuleActive(tenantId);
        const program = await this.prisma.loyaltyProgram.findFirst({ where: { id, tenantId, companyId } });
        if (!program)
            throw new common_1.NotFoundException('Loyalty program not found');
        const used = await this.prisma.posOrder.count({ where: { tenantId, companyId, loyaltyProgramId: id } });
        if (used > 0) {
            throw new common_1.BadRequestException(`This program was used on ${used} POS order${used === 1 ? '' : 's'}. Deactivate it instead of deleting it, to keep their history`);
        }
        await this.prisma.$transaction(async (tx) => {
            await tx.loyaltyProgram.deleteMany({ where: { id, tenantId, companyId } });
            await this.auditService.logIn(tx, {
                tenantId,
                companyId,
                userId,
                action: 'sales.loyalty_program.deleted',
                entity: 'LoyaltyProgram',
                entityId: id,
                payload: { name: program.name, programType: program.programType, promoCode: program.promoCode ?? null },
            });
        });
        return { deleted: true };
    }
};
exports.SalesService = SalesService;
exports.SalesService = SalesService = SalesService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        sales_repository_1.SalesRepository,
        pdf_service_js_1.PdfService,
        mail_service_js_1.MailService,
        domain_events_service_1.DomainEventsService,
        company_profile_service_js_1.CompanyProfileService,
        taxes_service_1.TaxesService,
        posting_hooks_service_1.PostingHooksService])
], SalesService);
//# sourceMappingURL=sales.service.js.map