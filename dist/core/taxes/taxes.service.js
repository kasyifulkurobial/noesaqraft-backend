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
exports.TaxesService = exports.withholdingRuleOfLine = exports.taxSnapshotOf = exports.taxRuleOfLine = void 0;
exports.assertWithholdingScope = assertWithholdingScope;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../prisma/prisma.service");
const audit_service_1 = require("../audit/audit.service");
const DEFAULT_TAX_CODES = [
    { code: 'PPN12-K', name: 'PPN Keluaran 12% (DPP 11/12)', scope: 'SALE', rate: 12, dppNumerator: 11, dppDenominator: 12, priceIncluded: false },
    { code: 'PPN12-KT', name: 'PPN Keluaran 12% (DPP 11/12), harga termasuk PPN', scope: 'SALE', rate: 12, dppNumerator: 11, dppDenominator: 12, priceIncluded: true },
    { code: 'PPN12-M', name: 'PPN Masukan 12% (DPP 11/12)', scope: 'PURCHASE', rate: 12, dppNumerator: 11, dppDenominator: 12, priceIncluded: false },
    { code: 'PPN12-MT', name: 'PPN Masukan 12% (DPP 11/12), harga termasuk PPN', scope: 'PURCHASE', rate: 12, dppNumerator: 11, dppDenominator: 12, priceIncluded: true },
];
const DEFAULT_WITHHOLDING_TAX_CODES = [
    { code: 'PPH23-JASA', name: 'PPh 23 Jasa Manajemen, Teknik & Konsultan (2%)', taxType: 'PPH_23', taxObjectCode: '24-104-01', scope: 'PURCHASE', rate: 2 },
    { code: 'PPH23-SEWA', name: 'PPh 23 Sewa Harta Selain Tanah/Bangunan (2%)', taxType: 'PPH_23', taxObjectCode: '24-100-01', scope: 'PURCHASE', rate: 2 },
    { code: 'PPH42-SEWA', name: 'PPh Final 4(2) Sewa Tanah & Bangunan (10%)', taxType: 'PPH_4_2', taxObjectCode: '28-403-01', scope: 'PURCHASE', rate: 10 },
    { code: 'PPH21-AHLI', name: 'PPh 21 Tenaga Ahli / Bukan Pegawai (Efektif 2.5%)', taxType: 'PPH_21', taxObjectCode: '21-100-07', scope: 'PURCHASE', rate: 2.5 },
    { code: 'PPH23-DIPOTONG', name: 'PPh 23 Dipotong Pelanggan (2%)', taxType: 'PPH_23', taxObjectCode: '24-104-01', scope: 'SALE', rate: 2 },
    { code: 'PPH42-DIPOTONG', name: 'PPh Final 4(2) Dipotong Pelanggan (10%)', taxType: 'PPH_4_2', taxObjectCode: '28-403-01', scope: 'SALE', rate: 10 },
];
var tax_amounts_1 = require("./tax-amounts");
Object.defineProperty(exports, "taxRuleOfLine", { enumerable: true, get: function () { return tax_amounts_1.taxRuleOfLine; } });
Object.defineProperty(exports, "taxSnapshotOf", { enumerable: true, get: function () { return tax_amounts_1.taxSnapshotOf; } });
Object.defineProperty(exports, "withholdingRuleOfLine", { enumerable: true, get: function () { return tax_amounts_1.withholdingRuleOfLine; } });
let TaxesService = class TaxesService {
    prisma;
    audit;
    constructor(prisma, audit) {
        this.prisma = prisma;
        this.audit = audit;
    }
    async ensureDefaults(tenantId, companyId) {
        if (await this.prisma.taxCode.count({ where: { companyId } }))
            return;
        await this.prisma.taxCode.createMany({ data: DEFAULT_TAX_CODES.map((c) => ({ ...c, tenantId, companyId })), skipDuplicates: true });
    }
    async ensureWithholdingDefaults(tenantId, companyId) {
        if (await this.prisma.withholdingTaxCode.count({ where: { companyId } }))
            return;
        await this.prisma.withholdingTaxCode.createMany({
            data: DEFAULT_WITHHOLDING_TAX_CODES.map((c) => ({ ...c, tenantId, companyId })),
            skipDuplicates: true,
        });
    }
    async list(actor, q) {
        await this.ensureDefaults(actor.tenantId, actor.companyId);
        const codes = await this.prisma.taxCode.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId, ...(q.scope ? { scope: q.scope } : {}), ...(q.includeInactive ? {} : { isActive: true }) },
            include: { _count: { select: { invoiceLines: true, salesOrderLines: true, purchaseOrderLines: true, posOrderLines: true } } },
            orderBy: [{ scope: 'asc' }, { code: 'asc' }],
        });
        return codes.map((c) => toDto(c, c._count.invoiceLines + c._count.salesOrderLines + c._count.purchaseOrderLines + c._count.posOrderLines > 0));
    }
    async create(actor, dto) {
        const code = dto.code.trim().toUpperCase();
        assertRule(dto.dppNumerator, dto.dppDenominator);
        try {
            const created = await this.prisma.taxCode.create({
                data: {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    code,
                    name: dto.name.trim(),
                    scope: dto.scope,
                    rate: new client_1.Prisma.Decimal(dto.rate),
                    dppNumerator: dto.dppNumerator,
                    dppDenominator: dto.dppDenominator,
                    priceIncluded: dto.priceIncluded,
                },
            });
            await this.log(actor, 'TAX_CODE_CREATED', created.id, { code, scope: dto.scope, rate: dto.rate });
            return toDto(created, false);
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException(`Tax code ${code} is already in use`);
            throw err;
        }
    }
    async update(actor, id, dto) {
        const existing = await this.prisma.taxCode.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!existing)
            throw new common_1.NotFoundException('Tax code not found');
        const inUse = await this.isInUse(id);
        const changesAmounts = dto.rate !== undefined || dto.dppNumerator !== undefined || dto.dppDenominator !== undefined || dto.priceIncluded !== undefined || dto.scope !== undefined;
        if (inUse && changesAmounts) {
            throw new common_1.BadRequestException('This tax code is already used on documents; its rate, DPP and scope cannot be changed. Create a new tax code.');
        }
        assertRule(dto.dppNumerator ?? existing.dppNumerator, dto.dppDenominator ?? existing.dppDenominator);
        const updated = await this.prisma.taxCode.update({
            where: { id },
            data: {
                name: dto.name?.trim(),
                isActive: dto.isActive,
                scope: dto.scope,
                rate: dto.rate !== undefined ? new client_1.Prisma.Decimal(dto.rate) : undefined,
                dppNumerator: dto.dppNumerator,
                dppDenominator: dto.dppDenominator,
                priceIncluded: dto.priceIncluded,
            },
        });
        await this.log(actor, 'TAX_CODE_UPDATED', id, {
            updatedFields: (0, audit_service_1.providedFields)(dto),
            ...(0, audit_service_1.changesOf)(existing, updated, ['name', 'isActive', 'scope', 'rate', 'dppNumerator', 'dppDenominator', 'priceIncluded']),
        });
        return toDto(updated, inUse);
    }
    async listWithholding(actor, q) {
        await this.ensureWithholdingDefaults(actor.tenantId, actor.companyId);
        const codes = await this.prisma.withholdingTaxCode.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                ...(q.scope ? { scope: q.scope } : {}),
                ...(q.includeInactive ? {} : { isActive: true }),
            },
            include: { _count: { select: { invoiceLines: true, purchaseOrderLines: true } } },
            orderBy: [{ scope: 'asc' }, { code: 'asc' }],
        });
        return codes.map((c) => toWithholdingDto(c, c._count.invoiceLines + c._count.purchaseOrderLines > 0));
    }
    async createWithholding(actor, dto) {
        assertWithholdingScope(dto.taxType, dto.scope);
        const code = dto.code.trim().toUpperCase();
        try {
            const created = await this.prisma.withholdingTaxCode.create({
                data: {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    code,
                    name: dto.name.trim(),
                    taxType: dto.taxType,
                    taxObjectCode: dto.taxObjectCode.trim(),
                    scope: dto.scope,
                    rate: new client_1.Prisma.Decimal(dto.rate),
                },
            });
            await this.audit.log({
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                userId: actor.userId,
                action: 'WITHHOLDING_TAX_CODE_CREATED',
                entity: 'WithholdingTaxCode',
                entityId: created.id,
                payload: { code, taxType: dto.taxType, taxObjectCode: dto.taxObjectCode, scope: dto.scope, rate: dto.rate },
            });
            return toWithholdingDto(created, false);
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
                throw new common_1.ConflictException(`Withholding tax code ${code} is already in use`);
            }
            throw err;
        }
    }
    async updateWithholding(actor, id, dto) {
        const existing = await this.prisma.withholdingTaxCode.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!existing)
            throw new common_1.NotFoundException('Withholding tax code not found');
        assertWithholdingScope(dto.taxType ?? existing.taxType, dto.scope ?? existing.scope);
        const inUse = await this.isWithholdingInUse(id);
        const changesAmounts = dto.rate !== undefined || dto.taxType !== undefined || dto.taxObjectCode !== undefined || dto.scope !== undefined;
        if (inUse && changesAmounts) {
            throw new common_1.BadRequestException('This withholding tax code is already used on documents; its rate, type, object code and scope cannot be changed. Create a new code.');
        }
        const updated = await this.prisma.withholdingTaxCode.update({
            where: { id },
            data: {
                name: dto.name?.trim(),
                isActive: dto.isActive,
                taxType: dto.taxType,
                taxObjectCode: dto.taxObjectCode?.trim(),
                scope: dto.scope,
                rate: dto.rate !== undefined ? new client_1.Prisma.Decimal(dto.rate) : undefined,
            },
        });
        await this.audit.log({
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            userId: actor.userId,
            action: 'WITHHOLDING_TAX_CODE_UPDATED',
            entity: 'WithholdingTaxCode',
            entityId: id,
            payload: {
                updatedFields: (0, audit_service_1.providedFields)(dto),
                ...(0, audit_service_1.changesOf)(existing, updated, ['name', 'isActive', 'taxType', 'taxObjectCode', 'scope', 'rate']),
            },
        });
        return toWithholdingDto(updated, inUse);
    }
    async resolveForLines(db, tenantId, companyId, ids, scope) {
        const unique = [...new Set(ids)];
        if (!unique.length)
            return new Map();
        const company = await db.company.findFirst({ where: { id: companyId, tenantId }, select: { isPkp: true } });
        if (!company?.isPkp)
            throw new common_1.BadRequestException('The company is not PKP; tax cannot be charged. Set the PKP status in the company profile.');
        const codes = await db.taxCode.findMany({ where: { id: { in: unique }, tenantId, companyId } });
        for (const id of unique) {
            const c = codes.find((x) => x.id === id);
            if (!c)
                throw new common_1.BadRequestException('Tax code not found or belongs to another company');
            if (!c.isActive)
                throw new common_1.BadRequestException(`Tax code ${c.code} is no longer active`);
            if (c.scope !== scope)
                throw new common_1.BadRequestException(`Tax code ${c.code} is for ${c.scope === 'SALE' ? 'sales' : 'purchases'} and cannot be used on this document`);
        }
        return new Map(codes.map((c) => [c.id, c]));
    }
    async resolveWithholdingForLines(db, tenantId, companyId, ids, scope) {
        const unique = [...new Set(ids)];
        if (!unique.length)
            return new Map();
        const codes = await db.withholdingTaxCode.findMany({ where: { id: { in: unique }, tenantId, companyId } });
        for (const id of unique) {
            const c = codes.find((x) => x.id === id);
            if (!c)
                throw new common_1.BadRequestException('Withholding tax code not found or belongs to another company');
            if (!c.isActive)
                throw new common_1.BadRequestException(`Withholding tax code ${c.code} is no longer active`);
            assertWithholdingScope(c.taxType, c.scope);
            if (c.scope !== scope) {
                throw new common_1.BadRequestException(`Withholding tax code ${c.code} is for ${c.scope === 'SALE' ? 'sales' : 'purchases'} and cannot be used on this document`);
            }
        }
        return new Map(codes.map((c) => [c.id, c]));
    }
    async assertDefaultCode(tenantId, companyId, id, scope) {
        if (!id)
            return;
        const code = await this.prisma.taxCode.findFirst({ where: { id, tenantId, companyId }, select: { scope: true, code: true } });
        if (!code)
            throw new common_1.BadRequestException('Default tax code not found or belongs to another company');
        if (code.scope !== scope)
            throw new common_1.BadRequestException(`Tax code ${code.code} is not for ${scope === 'SALE' ? 'sales' : 'purchases'}`);
    }
    async isInUse(id) {
        const counts = await Promise.all([
            this.prisma.invoiceLine.count({ where: { taxCodeId: id } }),
            this.prisma.salesOrderLine.count({ where: { taxCodeId: id } }),
            this.prisma.purchaseOrderLine.count({ where: { taxCodeId: id } }),
            this.prisma.posOrderLine.count({ where: { taxCodeId: id } }),
        ]);
        return counts.some((n) => n > 0);
    }
    async isWithholdingInUse(id) {
        const counts = await Promise.all([
            this.prisma.invoiceLine.count({ where: { withholdingTaxCodeId: id } }),
            this.prisma.purchaseOrderLine.count({ where: { withholdingTaxCodeId: id } }),
        ]);
        return counts.some((n) => n > 0);
    }
    log(actor, action, entityId, payload) {
        return this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity: 'TaxCode', entityId, payload });
    }
};
exports.TaxesService = TaxesService;
exports.TaxesService = TaxesService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService])
], TaxesService);
function assertRule(n, d) {
    if (n > d)
        throw new common_1.BadRequestException('The DPP factor cannot exceed 1 (numerator ≤ denominator)');
}
function toDto(c, inUse) {
    return {
        id: c.id,
        code: c.code,
        name: c.name,
        scope: c.scope,
        rate: c.rate.toFixed(2),
        dppNumerator: c.dppNumerator,
        dppDenominator: c.dppDenominator,
        priceIncluded: c.priceIncluded,
        isActive: c.isActive,
        inUse,
    };
}
function assertWithholdingScope(taxType, scope) {
    if (taxType === 'PPH_21' && scope === 'SALE') {
        throw new common_1.BadRequestException('PPh 21 withholding is only supported on the purchase side; it cannot be used on sales documents');
    }
}
function toWithholdingDto(c, inUse) {
    return {
        id: c.id,
        code: c.code,
        name: c.name,
        taxType: c.taxType,
        taxObjectCode: c.taxObjectCode,
        scope: c.scope,
        rate: c.rate.toFixed(2),
        isActive: c.isActive,
        inUse,
    };
}
//# sourceMappingURL=taxes.service.js.map