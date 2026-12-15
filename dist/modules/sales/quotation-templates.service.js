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
exports.QuotationTemplatesService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
let QuotationTemplatesService = class QuotationTemplatesService {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async list(actor) {
        const templates = await this.prisma.quotationTemplate.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
            },
            orderBy: [{ sequence: 'asc' }, { createdAt: 'desc' }],
            include: {
                _count: {
                    select: { lines: true },
                },
            },
        });
        return templates.map((t) => ({
            id: t.id,
            companyId: t.companyId,
            name: t.name,
            validityDays: t.validityDays,
            notes: t.notes,
            termsAndConditions: t.termsAndConditions,
            isActive: t.isActive,
            sequence: t.sequence,
            linesCount: t._count.lines,
            createdAt: t.createdAt.toISOString(),
            updatedAt: t.updatedAt.toISOString(),
        }));
    }
    async getById(actor, id) {
        const template = await this.prisma.quotationTemplate.findFirst({
            where: {
                id,
                tenantId: actor.tenantId,
                companyId: actor.companyId,
            },
            include: {
                lines: {
                    orderBy: { sequence: 'asc' },
                    include: {
                        product: {
                            select: {
                                id: true,
                                name: true,
                                internalReference: true,
                            },
                        },
                        uom: {
                            select: {
                                id: true,
                                name: true,
                            },
                        },
                    },
                },
            },
        });
        if (!template) {
            throw new common_1.NotFoundException(`Quotation template with ID ${id} not found`);
        }
        const lines = template.lines.map((l) => ({
            id: l.id,
            templateId: l.templateId,
            sequence: l.sequence,
            lineType: l.lineType,
            productId: l.productId,
            productName: l.product?.name ?? null,
            productSku: l.product?.internalReference ?? null,
            name: l.name,
            quantity: l.quantity.toString(),
            uomId: l.uomId,
            uomName: l.uom?.name ?? null,
            unitPrice: l.unitPrice ? l.unitPrice.toString() : null,
            discountPercent: l.discountPercent.toString(),
            isOptional: l.isOptional,
        }));
        return {
            id: template.id,
            companyId: template.companyId,
            name: template.name,
            validityDays: template.validityDays,
            notes: template.notes,
            termsAndConditions: template.termsAndConditions,
            isActive: template.isActive,
            sequence: template.sequence,
            linesCount: lines.length,
            lines,
            createdAt: template.createdAt.toISOString(),
            updatedAt: template.updatedAt.toISOString(),
        };
    }
    async assertUoms(actor, ids) {
        const wanted = Array.from(new Set(ids.filter((v) => typeof v === 'string' && v.length > 0)));
        if (wanted.length === 0)
            return;
        const found = await this.prisma.uom.count({ where: { id: { in: wanted }, tenantId: actor.tenantId } });
        if (found !== wanted.length)
            throw new common_1.BadRequestException('The selected unit of measure was not found');
    }
    async create(actor, dto) {
        if (!dto.name || !dto.name.trim()) {
            throw new common_1.BadRequestException('Template name is required');
        }
        await assertOwnedProducts(this.prisma, actor, (dto.lines || []).map((l) => l.productId));
        await this.assertUoms(actor, (dto.lines || []).map((l) => l.uomId));
        const linesData = (dto.lines || []).map((l, index) => ({
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            sequence: l.sequence ?? (index + 1) * 10,
            lineType: l.lineType ?? 'PRODUCT',
            productId: l.productId || null,
            name: l.name.trim(),
            quantity: new client_1.Prisma.Decimal(l.quantity || 1),
            uomId: l.uomId || null,
            unitPrice: l.unitPrice != null ? new client_1.Prisma.Decimal(l.unitPrice) : null,
            discountPercent: new client_1.Prisma.Decimal(l.discountPercent || 0),
            isOptional: Boolean(l.isOptional),
        }));
        const created = await this.prisma.quotationTemplate.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                name: dto.name.trim(),
                validityDays: dto.validityDays ?? 30,
                notes: dto.notes?.trim() || null,
                termsAndConditions: dto.termsAndConditions?.trim() || null,
                isActive: dto.isActive ?? true,
                sequence: dto.sequence ?? 10,
                lines: {
                    create: linesData,
                },
            },
        });
        return this.getById(actor, created.id);
    }
    async update(actor, id, dto) {
        await this.getById(actor, id);
        if (dto.lines !== undefined) {
            await assertOwnedProducts(this.prisma, actor, dto.lines.map((l) => l.productId));
            await this.assertUoms(actor, dto.lines.map((l) => l.uomId));
        }
        const data = {};
        if (dto.name !== undefined)
            data.name = dto.name.trim();
        if (dto.validityDays !== undefined)
            data.validityDays = dto.validityDays;
        if (dto.notes !== undefined)
            data.notes = dto.notes?.trim() || null;
        if (dto.termsAndConditions !== undefined)
            data.termsAndConditions = dto.termsAndConditions?.trim() || null;
        if (dto.isActive !== undefined)
            data.isActive = dto.isActive;
        if (dto.sequence !== undefined)
            data.sequence = dto.sequence;
        await this.prisma.$transaction(async (tx) => {
            await tx.quotationTemplate.update({
                where: { id },
                data,
            });
            if (dto.lines !== undefined) {
                await tx.quotationTemplateLine.deleteMany({
                    where: { templateId: id },
                });
                if (dto.lines.length > 0) {
                    const linesData = dto.lines.map((l, index) => ({
                        tenantId: actor.tenantId,
                        companyId: actor.companyId,
                        templateId: id,
                        sequence: l.sequence ?? (index + 1) * 10,
                        lineType: l.lineType ?? 'PRODUCT',
                        productId: l.productId || null,
                        name: l.name.trim(),
                        quantity: new client_1.Prisma.Decimal(l.quantity || 1),
                        uomId: l.uomId || null,
                        unitPrice: l.unitPrice != null ? new client_1.Prisma.Decimal(l.unitPrice) : null,
                        discountPercent: new client_1.Prisma.Decimal(l.discountPercent || 0),
                        isOptional: Boolean(l.isOptional),
                    }));
                    await tx.quotationTemplateLine.createMany({
                        data: linesData,
                    });
                }
            }
        });
        return this.getById(actor, id);
    }
    async delete(actor, id) {
        await this.getById(actor, id);
        await this.prisma.quotationTemplate.delete({
            where: { id },
        });
        return { success: true, id };
    }
};
exports.QuotationTemplatesService = QuotationTemplatesService;
exports.QuotationTemplatesService = QuotationTemplatesService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], QuotationTemplatesService);
async function assertOwnedProducts(prisma, actor, ids) {
    const wanted = Array.from(new Set(ids.filter((v) => typeof v === 'string' && v.length > 0)));
    if (wanted.length === 0)
        return;
    const found = await prisma.product.count({ where: { id: { in: wanted }, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (found !== wanted.length)
        throw new common_1.BadRequestException('A product of the template was not found in the active company');
}
//# sourceMappingURL=quotation-templates.service.js.map