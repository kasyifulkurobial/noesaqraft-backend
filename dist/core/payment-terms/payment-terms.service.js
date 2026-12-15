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
exports.PaymentTermsService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../prisma/prisma.service");
const audit_service_1 = require("../audit/audit.service");
const DEFAULT_TERMS = [
    {
        name: 'Immediate Payment',
        note: 'Payment due upon receipt of invoice.',
        sequence: 10,
        lines: [{ valueType: 'BALANCE', value: 100, days: 0, endOfMonth: false, sequence: 10 }],
    },
    {
        name: '15 Days',
        note: 'Payment due within 15 days.',
        sequence: 20,
        lines: [{ valueType: 'BALANCE', value: 100, days: 15, endOfMonth: false, sequence: 10 }],
    },
    {
        name: '30 Days',
        note: 'Payment due within 30 days.',
        sequence: 30,
        lines: [{ valueType: 'BALANCE', value: 100, days: 30, endOfMonth: false, sequence: 10 }],
    },
    {
        name: 'End of Following Month',
        note: 'Payment due on the last day of the following month.',
        sequence: 40,
        lines: [{ valueType: 'BALANCE', value: 100, days: 30, endOfMonth: true, sequence: 10 }],
    },
    {
        name: '50% Advance, 50% on Delivery',
        note: '50% upfront down payment, remainder 50% net 30 days.',
        sequence: 50,
        lines: [
            { valueType: 'PERCENT', value: 50, days: 0, endOfMonth: false, sequence: 10 },
            { valueType: 'BALANCE', value: 50, days: 30, endOfMonth: false, sequence: 20 },
        ],
    },
];
function toLineDto(l) {
    return {
        id: l.id,
        paymentTermId: l.paymentTermId,
        valueType: l.valueType,
        value: l.value.toFixed(2),
        days: l.days,
        endOfMonth: l.endOfMonth,
        sequence: l.sequence,
    };
}
function toDto(t) {
    return {
        id: t.id,
        companyId: t.companyId,
        name: t.name,
        note: t.note,
        sequence: t.sequence,
        isActive: t.isActive,
        lines: (t.lines || []).map(toLineDto),
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
    };
}
let PaymentTermsService = class PaymentTermsService {
    prisma;
    audit;
    constructor(prisma, audit) {
        this.prisma = prisma;
        this.audit = audit;
    }
    async ensureDefaults(tenantId, companyId) {
        const count = await this.prisma.paymentTerm.count({ where: { companyId } });
        if (count > 0)
            return;
        for (const def of DEFAULT_TERMS) {
            await this.prisma.paymentTerm.create({
                data: {
                    tenantId,
                    companyId,
                    name: def.name,
                    note: def.note,
                    sequence: def.sequence,
                    lines: {
                        create: def.lines.map((l) => ({
                            valueType: l.valueType,
                            value: new client_1.Prisma.Decimal(l.value),
                            days: l.days,
                            endOfMonth: l.endOfMonth,
                            sequence: l.sequence,
                        })),
                    },
                },
            });
        }
    }
    async list(actor, includeInactive = false) {
        await this.ensureDefaults(actor.tenantId, actor.companyId);
        const rows = await this.prisma.paymentTerm.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                ...(includeInactive ? {} : { isActive: true }),
            },
            include: {
                lines: { orderBy: { sequence: 'asc' } },
            },
            orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
        });
        return rows.map(toDto);
    }
    async get(actor, id) {
        const row = await this.prisma.paymentTerm.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { lines: { orderBy: { sequence: 'asc' } } },
        });
        if (!row)
            throw new common_1.NotFoundException(`Payment term with id ${id} not found`);
        return toDto(row);
    }
    async create(actor, dto) {
        const name = dto.name.trim();
        if (!name)
            throw new common_1.BadRequestException('Payment term name is required');
        if (!dto.lines || dto.lines.length === 0) {
            throw new common_1.BadRequestException('Payment term must have at least one line');
        }
        const existing = await this.prisma.paymentTerm.findFirst({
            where: { companyId: actor.companyId, name },
            select: { id: true },
        });
        if (existing)
            throw new common_1.ConflictException(`Payment term "${name}" already exists`);
        const created = await this.prisma.paymentTerm.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                name,
                note: dto.note?.trim() || null,
                sequence: dto.sequence ?? 10,
                isActive: dto.isActive ?? true,
                createdById: actor.userId,
                lines: {
                    create: dto.lines.map((l, idx) => ({
                        valueType: l.valueType,
                        value: new client_1.Prisma.Decimal(l.value || 0),
                        days: l.days || 0,
                        endOfMonth: Boolean(l.endOfMonth),
                        sequence: l.sequence ?? (idx + 1) * 10,
                    })),
                },
            },
            include: { lines: { orderBy: { sequence: 'asc' } } },
        });
        await this.audit.log({
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            userId: actor.userId,
            action: 'payment-term.created',
            entity: 'PaymentTerm',
            entityId: created.id,
            payload: { name: created.name, lineCount: created.lines.length },
        });
        return toDto(created);
    }
    async update(actor, id, dto) {
        const term = await this.prisma.paymentTerm.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { lines: true },
        });
        if (!term)
            throw new common_1.NotFoundException(`Payment term with id ${id} not found`);
        if (dto.name) {
            const name = dto.name.trim();
            const existing = await this.prisma.paymentTerm.findFirst({
                where: { companyId: actor.companyId, name, NOT: { id } },
                select: { id: true },
            });
            if (existing)
                throw new common_1.ConflictException(`Payment term "${name}" already exists`);
        }
        const updated = await this.prisma.$transaction(async (tx) => {
            if (dto.lines) {
                await tx.paymentTermLine.deleteMany({ where: { paymentTermId: id } });
                await tx.paymentTermLine.createMany({
                    data: dto.lines.map((l, idx) => ({
                        paymentTermId: id,
                        valueType: l.valueType,
                        value: new client_1.Prisma.Decimal(l.value || 0),
                        days: l.days || 0,
                        endOfMonth: Boolean(l.endOfMonth),
                        sequence: l.sequence ?? (idx + 1) * 10,
                    })),
                });
            }
            return tx.paymentTerm.update({
                where: { id },
                data: {
                    ...(dto.name ? { name: dto.name.trim() } : {}),
                    ...(dto.note !== undefined ? { note: dto.note?.trim() || null } : {}),
                    ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
                    ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
                    version: { increment: 1 },
                },
                include: { lines: { orderBy: { sequence: 'asc' } } },
            });
        });
        await this.audit.log({
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            userId: actor.userId,
            action: 'payment-term.updated',
            entity: 'PaymentTerm',
            entityId: updated.id,
            payload: { changes: (0, audit_service_1.providedFields)(dto) },
        });
        return toDto(updated);
    }
    async delete(actor, id) {
        const term = await this.prisma.paymentTerm.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
        });
        if (!term)
            throw new common_1.NotFoundException(`Payment term with id ${id} not found`);
        await this.prisma.paymentTerm.delete({ where: { id } });
        await this.audit.log({
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            userId: actor.userId,
            action: 'payment-term.deleted',
            entity: 'PaymentTerm',
            entityId: id,
            payload: { name: term.name },
        });
    }
};
exports.PaymentTermsService = PaymentTermsService;
exports.PaymentTermsService = PaymentTermsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService])
], PaymentTermsService);
//# sourceMappingURL=payment-terms.service.js.map