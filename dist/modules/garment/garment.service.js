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
exports.GarmentService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const company_users_1 = require("../../core/modules/company-users");
const invoicing_constants_1 = require("../invoicing/invoicing.constants");
const sales_service_1 = require("../sales/sales.service");
const module_support_1 = require("../../common/module-support");
const CONCURRENCY = 'The work order was changed by another user. Reload and try again.';
const q4 = (v) => v.toFixed(4);
const TRANSITIONS = {
    DRAFT: ['PLANNED', 'CANCELLED'],
    PLANNED: ['DRAFT', 'IN_PROGRESS', 'CANCELLED'],
    IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
    COMPLETED: [],
    CANCELLED: [],
};
const modelInclude = {
    template: { select: { name: true, _count: { select: { variants: true } } } },
    sizeAttribute: { select: { name: true } },
    colorAttribute: { select: { name: true } },
};
let GarmentService = class GarmentService {
    prisma;
    audit;
    sales;
    constructor(prisma, audit, sales) {
        this.prisma = prisma;
        this.audit = audit;
        this.sales = sales;
    }
    async models(actor) {
        const rows = await this.prisma.garmentModel.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId }, include: modelInclude, orderBy: { code: 'asc' } });
        return rows.map((m) => this.toModelItem(m));
    }
    toModelItem(m) {
        return {
            id: m.id,
            code: m.code,
            name: m.name,
            templateId: m.templateId,
            templateName: m.template.name,
            sizeAttributeName: m.sizeAttribute.name,
            colorAttributeName: m.colorAttribute?.name ?? null,
            variantCount: m.template._count.variants,
            isActive: m.isActive,
        };
    }
    async model(actor, id) {
        const m = await this.prisma.garmentModel.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { ...modelInclude, matrixOrders: { where: { salesOrderId: { not: null } }, include: { salesOrder: { select: { id: true, documentNumber: true, status: true, createdAt: true } } }, orderBy: { createdAt: 'desc' }, take: 20 }, _count: { select: { workOrders: true } } },
        });
        if (!m)
            throw new common_1.NotFoundException('Garment model not found');
        return {
            ...this.toModelItem(m),
            sizeAttributeId: m.sizeAttributeId,
            colorAttributeId: m.colorAttributeId,
            notes: m.notes,
            matrix: await this.matrix(m.templateId, m.sizeAttributeId, m.colorAttributeId),
            salesOrders: m.matrixOrders.filter((o) => o.salesOrder).map((o) => ({ id: o.salesOrder.id, documentNumber: o.salesOrder.documentNumber, status: o.salesOrder.status, createdAt: o.salesOrder.createdAt.toISOString() })),
            workOrderCount: m._count.workOrders,
        };
    }
    async matrix(templateId, sizeAttributeId, colorAttributeId) {
        const variants = await this.prisma.product.findMany({
            where: { templateId, isActive: true },
            select: { id: true, internalReference: true, salePrice: true, variantValues: { select: { attributeValue: { select: { id: true, attributeId: true } } } } },
        });
        const values = await this.prisma.productAttributeValue.findMany({
            where: { attributeId: { in: [sizeAttributeId, ...(colorAttributeId ? [colorAttributeId] : [])] } },
            orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
        });
        const cellOf = (v) => {
            const vals = v.variantValues.map((x) => x.attributeValue);
            return { size: vals.find((x) => x.attributeId === sizeAttributeId)?.id ?? null, color: colorAttributeId ? (vals.find((x) => x.attributeId === colorAttributeId)?.id ?? null) : null };
        };
        const used = variants.map(cellOf);
        const sizes = values.filter((v) => v.attributeId === sizeAttributeId && used.some((u) => u.size === v.id)).map((v) => ({ valueId: v.id, name: v.name }));
        const colors = colorAttributeId
            ? values.filter((v) => v.attributeId === colorAttributeId && used.some((u) => u.color === v.id)).map((v) => ({ valueId: v.id, name: v.name }))
            : [{ valueId: null, name: 'All' }];
        const cells = colors.flatMap((c) => sizes.map((s) => {
            const v = variants.find((x) => {
                const u = cellOf(x);
                return u.size === s.valueId && u.color === c.valueId;
            });
            return { colorValueId: c.valueId, sizeValueId: s.valueId, productId: v?.id ?? null, sku: v?.internalReference ?? null, salePrice: v ? v.salePrice.toFixed(2) : null };
        }));
        return { sizes, colors, cells };
    }
    async createModel(actor, dto) {
        const template = await this.prisma.productTemplate.findFirst({
            where: { id: dto.templateId, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { attributes: { select: { attributeId: true } } },
        });
        if (!template)
            throw new common_1.BadRequestException('Product template not found in this company');
        if (template.productType !== 'GOODS')
            throw new common_1.BadRequestException('A garment model requires a goods template');
        const attrs = new Set(template.attributes.map((a) => a.attributeId));
        const wanted = new Set([dto.sizeAttributeId, ...(dto.colorAttributeId ? [dto.colorAttributeId] : [])]);
        if (dto.colorAttributeId === dto.sizeAttributeId || attrs.size !== wanted.size || [...wanted].some((a) => !attrs.has(a))) {
            throw new common_1.BadRequestException('The template attributes must be exactly size (and colour, if any) so that the size matrix is unambiguous');
        }
        try {
            const m = await this.prisma.garmentModel.create({
                data: { tenantId: actor.tenantId, companyId: actor.companyId, code: dto.code.toUpperCase(), name: dto.name.trim(), templateId: template.id, sizeAttributeId: dto.sizeAttributeId, colorAttributeId: dto.colorAttributeId ?? null, notes: dto.notes?.trim() || null },
            });
            await this.log(actor, 'garment.model.created', m.id, { code: m.code }, 'GarmentModel');
            return this.model(actor, m.id);
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException(`Model code ${dto.code.toUpperCase()} is already in use`);
            throw err;
        }
    }
    async createMatrixOrder(actor, modelId, dto) {
        const existing = await this.prisma.garmentMatrixOrder.findUnique({ where: { companyId_requestKey: { companyId: actor.companyId, requestKey: dto.requestKey } }, include: { salesOrder: { include: { lines: true } } } });
        if (existing) {
            if (!existing.salesOrder)
                throw new common_1.ConflictException('An order with this key is being processed. Wait a moment, then reload.');
            return this.matrixResult(existing.salesOrder);
        }
        const m = await this.prisma.garmentModel.findFirst({ where: { id: modelId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true } });
        if (!m)
            throw new common_1.NotFoundException('Garment model not found or inactive');
        const ids = dto.cells.map((c) => c.productId);
        if (new Set(ids).size !== ids.length)
            throw new common_1.BadRequestException('A variant can appear only once in the matrix');
        const variants = await this.prisma.product.findMany({
            where: { id: { in: ids }, templateId: m.templateId, companyId: actor.companyId, isActive: true },
            include: { variantValues: { select: { attributeValue: { select: { id: true, attributeId: true } } } } },
        });
        if (variants.length !== ids.length)
            throw new common_1.BadRequestException('Matrix cells must be active variants of this model');
        const sizePrice = new Map((dto.sizePrices ?? []).map((s) => [s.sizeValueId, new client_1.Prisma.Decimal(s.unitPrice)]));
        const lines = dto.cells
            .filter((c) => c.quantity > 0)
            .map((c, i) => {
            const v = variants.find((x) => x.id === c.productId);
            const size = v.variantValues.find((x) => x.attributeValue.attributeId === m.sizeAttributeId)?.attributeValue.id;
            const unitPrice = (size ? sizePrice.get(size) : undefined) ?? v.salePrice;
            return { sequence: i + 1, productId: v.id, quantity: c.quantity, uomId: v.baseUomId, unitPrice: Number(unitPrice.toFixed(2)), discountPercent: 0 };
        });
        if (lines.length === 0)
            throw new common_1.BadRequestException('Enter a quantity for at least one size');
        let claim;
        try {
            claim = await this.prisma.garmentMatrixOrder.create({ data: { tenantId: actor.tenantId, companyId: actor.companyId, modelId: m.id, requestKey: dto.requestKey, createdById: actor.userId } });
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException('An order with this key is being processed. Wait a moment, then reload.');
            throw err;
        }
        try {
            const order = {
                customerId: dto.customerId,
                currencyCode: 'IDR',
                notes: [`Pesanan matriks ukuran model ${m.code} ${m.name}`, dto.notes?.trim()].filter(Boolean).join('\n'),
                lines,
            };
            const so = await this.sales.createSalesOrder(actor.tenantId, actor.companyId, actor.userId ?? '', order);
            await this.prisma.garmentMatrixOrder.update({ where: { id: claim.id }, data: { salesOrderId: so.id } });
            await this.log(actor, 'garment.matrix_order.created', m.id, { salesOrderId: so.id, lines: lines.length }, 'GarmentModel');
            const stored = await this.prisma.salesOrder.findUniqueOrThrow({ where: { id: so.id }, include: { lines: true } });
            return this.matrixResult(stored);
        }
        catch (err) {
            await this.prisma.garmentMatrixOrder.deleteMany({ where: { id: claim.id, salesOrderId: null } });
            throw err;
        }
    }
    matrixResult(so) {
        const qty = (0, invoicing_constants_1.sum)(so.lines.map((l) => l.quantity));
        const amount = (0, invoicing_constants_1.sum)(so.lines.map((l) => (0, invoicing_constants_1.money)(l.unitPrice.mul(l.quantity))));
        return { salesOrderId: so.id, documentNumber: so.documentNumber, totalQuantity: q4(qty), totalAmount: amount.toFixed(2) };
    }
    woInclude = {
        model: { select: { name: true } },
        salesOrder: { select: { documentNumber: true } },
        responsible: { select: { fullName: true } },
        lines: { include: { product: { select: { name: true, internalReference: true } } }, orderBy: { product: { name: 'asc' } } },
    };
    toWoItem(w) {
        return {
            id: w.id,
            number: w.number,
            modelName: w.model.name,
            status: w.status,
            salesOrderId: w.salesOrderId,
            salesOrderNumber: w.salesOrder?.documentNumber ?? null,
            responsibleName: w.responsible?.fullName ?? null,
            dueDate: w.dueDate ? w.dueDate.toISOString().slice(0, 10) : null,
            plannedQuantity: q4((0, invoicing_constants_1.sum)(w.lines.map((l) => l.plannedQuantity))),
            completedQuantity: q4((0, invoicing_constants_1.sum)(w.lines.map((l) => l.completedQuantity))),
            version: w.version,
        };
    }
    async workOrders(actor, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 50;
        const where = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            ...(q.status ? { status: q.status } : {}),
            ...(q.salesOrderId ? { salesOrderId: q.salesOrderId } : {}),
            ...(q.modelId ? { modelId: q.modelId } : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.garmentWorkOrder.count({ where }),
            this.prisma.garmentWorkOrder.findMany({ where, include: this.woInclude, orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }], skip: (page - 1) * limit, take: limit }),
        ]);
        return { items: rows.map((w) => this.toWoItem(w)), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }
    async workOrder(actor, id) {
        const w = await this.prisma.garmentWorkOrder.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { ...this.woInclude, logs: { include: { user: { select: { fullName: true } } }, orderBy: { createdAt: 'desc' }, take: 100 } },
        });
        if (!w)
            throw new common_1.NotFoundException('Work order not found');
        return {
            ...this.toWoItem(w),
            modelId: w.modelId,
            responsibleId: w.responsibleId,
            notes: w.notes,
            completedAt: w.completedAt?.toISOString() ?? null,
            lines: w.lines.map((l) => ({ id: l.id, productId: l.productId, productName: l.product.name, sku: l.product.internalReference, plannedQuantity: q4(l.plannedQuantity), completedQuantity: q4(l.completedQuantity) })),
            logs: w.logs.map((g) => ({ id: g.id, note: g.note, userName: g.user?.fullName ?? null, createdAt: g.createdAt.toISOString(), quantities: g.quantities ?? null })),
        };
    }
    async createWorkOrder(actor, dto) {
        const m = await this.prisma.garmentModel.findFirst({ where: { id: dto.modelId, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!m)
            throw new common_1.BadRequestException('Garment model not found');
        const ids = dto.lines.map((l) => l.productId);
        if (new Set(ids).size !== ids.length)
            throw new common_1.BadRequestException('A variant can appear only once');
        const count = await this.prisma.product.count({ where: { id: { in: ids }, templateId: m.templateId, companyId: actor.companyId } });
        if (count !== ids.length)
            throw new common_1.BadRequestException('Lines must be variants of this model');
        if (dto.salesOrderId) {
            const so = await this.prisma.salesOrder.findFirst({ where: { id: dto.salesOrderId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
            if (!so)
                throw new common_1.BadRequestException('Sales order not found in this company');
        }
        await (0, company_users_1.assertCompanyUser)(this.prisma, actor.tenantId, actor.companyId, dto.responsibleId, 'Responsible');
        const id = await this.prisma.$transaction(async (tx) => {
            const number = await (0, module_support_1.nextDocumentNumber)(tx, actor.tenantId, actor.companyId, 'GARMENT_WORK_ORDER', 'WO');
            const w = await tx.garmentWorkOrder.create({
                data: {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    number,
                    modelId: m.id,
                    salesOrderId: dto.salesOrderId ?? null,
                    responsibleId: dto.responsibleId ?? null,
                    dueDate: dto.dueDate ? new Date(`${dto.dueDate.slice(0, 10)}T00:00:00.000Z`) : null,
                    notes: dto.notes?.trim() || null,
                    createdById: actor.userId,
                    lines: { create: dto.lines.map((l) => ({ productId: l.productId, plannedQuantity: new client_1.Prisma.Decimal(l.plannedQuantity) })) },
                    logs: { create: { userId: actor.userId, note: 'Work order created' } },
                },
            });
            return w.id;
        }, module_support_1.TX);
        await this.log(actor, 'garment.work_order.created', id, { modelId: m.id, lines: dto.lines.length });
        return this.workOrder(actor, id);
    }
    async setStatus(actor, id, dto) {
        const w = await this.prisma.garmentWorkOrder.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!w)
            throw new common_1.NotFoundException('Work order not found');
        if (!TRANSITIONS[w.status].includes(dto.status))
            throw new common_1.BadRequestException(`The status cannot change from ${w.status} to ${dto.status}`);
        await this.prisma.$transaction(async (tx) => {
            const res = await tx.garmentWorkOrder.updateMany({
                where: { id, version: dto.version, status: w.status },
                data: { status: dto.status, completedAt: dto.status === 'COMPLETED' ? new Date() : null, version: { increment: 1 } },
            });
            if (res.count === 0)
                throw new common_1.ConflictException(CONCURRENCY);
            await tx.garmentWorkOrderLog.create({ data: { workOrderId: id, userId: actor.userId, note: `Status: ${w.status} → ${dto.status}` } });
        }, module_support_1.TX);
        await this.log(actor, 'garment.work_order.status_changed', id, { from: w.status, to: dto.status });
        return this.workOrder(actor, id);
    }
    async progress(actor, id, dto) {
        await this.prisma.$transaction(async (tx) => {
            const rows = await tx.$queryRaw `
        SELECT id FROM mod_garment_work_orders WHERE id = ${id} AND "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId} FOR UPDATE`;
            if (rows.length === 0)
                throw new common_1.NotFoundException('Work order not found');
            const w = await tx.garmentWorkOrder.findUniqueOrThrow({ where: { id }, include: { lines: true } });
            if (w.version !== dto.version)
                throw new common_1.ConflictException(CONCURRENCY);
            if (w.status !== 'PLANNED' && w.status !== 'IN_PROGRESS')
                throw new common_1.BadRequestException('Progress can only be logged for planned or in-progress work orders');
            const quantities = {};
            for (const p of dto.lines) {
                const line = w.lines.find((l) => l.id === p.lineId);
                if (!line)
                    throw new common_1.BadRequestException('Work order line not found');
                const next = line.completedQuantity.add(p.quantity);
                if (next.gt(line.plannedQuantity))
                    throw new common_1.BadRequestException(`The completed quantity exceeds the plan (${line.plannedQuantity.toFixed(0)})`);
                await tx.garmentWorkOrderLine.update({ where: { id: line.id }, data: { completedQuantity: next } });
                quantities[line.id] = String(p.quantity);
            }
            await tx.garmentWorkOrder.update({ where: { id }, data: { status: 'IN_PROGRESS', version: { increment: 1 } } });
            await tx.garmentWorkOrderLog.create({ data: { workOrderId: id, userId: actor.userId, note: dto.note.trim(), quantities: dto.lines.length ? quantities : client_1.Prisma.JsonNull } });
        }, module_support_1.TX);
        await this.log(actor, 'garment.work_order.progress', id, { lines: dto.lines.length });
        return this.workOrder(actor, id);
    }
    async forSalesOrder(actor, salesOrderId) {
        const [count, link] = await Promise.all([
            this.prisma.garmentWorkOrder.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId, salesOrderId } }),
            this.prisma.garmentMatrixOrder.findFirst({ where: { tenantId: actor.tenantId, companyId: actor.companyId, salesOrderId }, include: { model: { select: { id: true, name: true } } } }),
        ]);
        return { workOrderCount: count, model: link ? { id: link.model.id, name: link.model.name } : null };
    }
    async log(actor, action, entityId, payload, entity = 'GarmentWorkOrder') {
        await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity, entityId, payload });
    }
};
exports.GarmentService = GarmentService;
exports.GarmentService = GarmentService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        sales_service_1.SalesService])
], GarmentService);
//# sourceMappingURL=garment.service.js.map