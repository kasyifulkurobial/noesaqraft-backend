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
exports.CompaniesService = void 0;
exports.toProfile = toProfile;
const common_1 = require("@nestjs/common");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const prisma_service_1 = require("../prisma/prisma.service");
const audit_service_1 = require("../audit/audit.service");
const entitlements_service_1 = require("../licensing/entitlements.service");
const safe_logo_1 = require("../../common/pdf/safe-logo");
let CompaniesService = class CompaniesService {
    prisma;
    auditService;
    entitlements;
    constructor(prisma, auditService, entitlements) {
        this.prisma = prisma;
        this.auditService = auditService;
        this.entitlements = entitlements;
    }
    async findAll(tenantId, userId, hasManagePermission) {
        if (hasManagePermission) {
            return this.prisma.company.findMany({
                where: { tenantId },
                include: {
                    _count: {
                        select: { memberships: true },
                    },
                },
                orderBy: [{ isDefault: 'desc' }, { code: 'asc' }],
            });
        }
        const memberships = await this.prisma.membership.findMany({
            where: {
                tenantId,
                userId,
                isActive: true,
            },
            include: {
                company: {
                    include: {
                        _count: {
                            select: { memberships: true },
                        },
                    },
                },
            },
            orderBy: [{ isDefault: 'desc' }, { company: { code: 'asc' } }],
        });
        return memberships.map((m) => m.company);
    }
    async findById(tenantId, id, userId, canReadAll) {
        const company = await this.prisma.company.findFirst({
            where: { id, tenantId },
            include: {
                _count: {
                    select: { memberships: true },
                },
                logo: { select: { updatedAt: true } },
            },
        });
        if (!company || !(canReadAll || (await this.isMember(tenantId, id, userId)))) {
            throw new common_1.NotFoundException('Company not found');
        }
        return { ...toProfile(company, company.logo?.updatedAt ?? null), _count: company._count };
    }
    async isMember(tenantId, companyId, userId) {
        const m = await this.prisma.membership.findFirst({ where: { tenantId, companyId, userId, isActive: true }, select: { id: true } });
        return Boolean(m);
    }
    async create(tenantId, dto, actorId, actorIsSystemAdmin = false) {
        const codeClean = dto.code.trim().toUpperCase();
        const existing = await this.prisma.company.findUnique({
            where: {
                tenantId_code: { tenantId, code: codeClean },
            },
        });
        if (existing) {
            throw new common_1.ConflictException(`Company code '${codeClean}' is already in use`);
        }
        const companyAdminRole = await this.prisma.role.findFirst({
            where: { tenantId, code: 'company-admin' },
        });
        const systemAdminRole = actorIsSystemAdmin
            ? await this.prisma.role.findFirst({ where: { tenantId, code: 'system-admin' } })
            : null;
        const newCompany = await this.prisma.$transaction(async (tx) => {
            await this.entitlements.assertWithinUsageLimit(tx, 'maxCompanies');
            const company = await tx.company.create({
                data: {
                    tenantId,
                    code: codeClean,
                    name: dto.name.trim(),
                    currency: (dto.currency || 'IDR').toUpperCase(),
                    country: (dto.country || 'ID').toUpperCase(),
                    isDefault: false,
                    isActive: true,
                },
            });
            const membership = await tx.membership.create({
                data: {
                    tenantId,
                    userId: actorId,
                    companyId: company.id,
                    isDefault: false,
                    isActive: true,
                },
            });
            if (companyAdminRole) {
                await tx.membershipRole.create({
                    data: {
                        membershipId: membership.id,
                        roleId: companyAdminRole.id,
                    },
                });
            }
            if (systemAdminRole) {
                await tx.membershipRole.create({ data: { membershipId: membership.id, roleId: systemAdminRole.id } });
            }
            return company;
        });
        await this.auditService.log({
            tenantId,
            companyId: newCompany.id,
            userId: actorId,
            action: 'COMPANY_CREATED',
            entity: 'Company',
            entityId: newCompany.id,
            payload: { code: newCompany.code, name: newCompany.name },
        });
        return newCompany;
    }
    async update(tenantId, id, dto, actorId) {
        const company = await this.prisma.company.findFirst({
            where: { id, tenantId },
        });
        if (!company) {
            throw new common_1.NotFoundException('Company not found');
        }
        const updateData = {};
        if (dto.name)
            updateData.name = dto.name.trim();
        if (dto.currency)
            updateData.currency = dto.currency.toUpperCase();
        if (dto.country)
            updateData.country = dto.country.toUpperCase();
        if (typeof dto.isActive === 'boolean')
            updateData.isActive = dto.isActive;
        for (const key of TEXT_FIELDS) {
            if (dto[key] !== undefined)
                updateData[key] = dto[key]?.trim() || null;
        }
        if (dto.email !== undefined)
            updateData.email = dto.email?.trim().toLowerCase() || null;
        if (dto.pkpSince !== undefined)
            updateData.pkpSince = dto.pkpSince ? new Date(dto.pkpSince) : null;
        if (dto.npwp !== undefined || dto.nitku !== undefined || dto.isPkp !== undefined) {
            const tax = (0, core_manifest_1.validateTaxIdentity)({
                taxIdType: 'NPWP',
                taxIdNumber: dto.npwp !== undefined ? dto.npwp : company.npwp,
                nitku: dto.nitku !== undefined ? dto.nitku : company.nitku,
                isPkp: dto.isPkp ?? company.isPkp,
            });
            if (!tax.ok)
                throw new common_1.BadRequestException(tax.field === 'isPkp' ? 'A PKP company must have an NPWP' : tax.error);
            updateData.npwp = tax.value.taxIdNumber;
            updateData.nitku = tax.value.nitku;
            updateData.isPkp = tax.value.isPkp;
        }
        const reactivating = dto.isActive === true && !company.isActive;
        const updated = await this.prisma.$transaction(async (tx) => {
            if (reactivating)
                await this.entitlements.assertWithinUsageLimit(tx, 'maxCompanies');
            const saved = await tx.company.update({ where: { id }, data: updateData });
            await this.auditService.logIn(tx, {
                tenantId,
                companyId: id,
                userId: actorId,
                action: 'COMPANY_UPDATED',
                entity: 'Company',
                entityId: id,
                payload: {
                    updatedFields: (0, audit_service_1.providedFields)(dto),
                    ...(0, audit_service_1.changesOf)(company, saved, ['name', 'currency', 'country', 'isActive', 'npwp', 'nitku', 'isPkp', 'pkpSince', 'email', ...TEXT_FIELDS]),
                },
            });
            return saved;
        });
        const logo = await this.prisma.companyLogo.findUnique({ where: { companyId: id }, select: { updatedAt: true } });
        return toProfile(updated, logo?.updatedAt ?? null);
    }
    async setLogo(tenantId, id, body, actorId) {
        await this.assertCompany(tenantId, id);
        if (!Buffer.isBuffer(body) || body.length === 0)
            throw new common_1.BadRequestException('Upload the logo as a PNG or JPEG image');
        if (body.length > core_manifest_1.COMPANY_LOGO_MAX_BYTES)
            throw new common_1.BadRequestException('The logo can be at most 256 KB');
        const mimeType = imageType(body);
        if (!mimeType)
            throw new common_1.BadRequestException('The logo must be a PNG or JPEG image');
        if (!(0, safe_logo_1.isSafeLogoImage)(body))
            throw new common_1.BadRequestException(`The logo is not a valid image or is larger than ${safe_logo_1.LOGO_MAX_SIDE} x ${safe_logo_1.LOGO_MAX_SIDE} pixels`);
        const logo = await this.prisma.companyLogo.upsert({
            where: { companyId: id },
            create: { companyId: id, tenantId, mimeType, data: body },
            update: { mimeType, data: body },
            select: { updatedAt: true },
        });
        await this.auditService.log({
            tenantId,
            companyId: id,
            userId: actorId,
            action: 'COMPANY_LOGO_UPDATED',
            entity: 'Company',
            entityId: id,
            payload: { mimeType, bytes: body.length },
        });
        return { logoUpdatedAt: logo.updatedAt.toISOString() };
    }
    async removeLogo(tenantId, id, actorId) {
        await this.assertCompany(tenantId, id);
        const { count } = await this.prisma.companyLogo.deleteMany({ where: { companyId: id, tenantId } });
        if (count) {
            await this.auditService.log({ tenantId, companyId: id, userId: actorId, action: 'COMPANY_LOGO_REMOVED', entity: 'Company', entityId: id });
        }
        return { logoUpdatedAt: null };
    }
    async getLogo(tenantId, id, userId, canReadAll) {
        if (!(canReadAll || (await this.isMember(tenantId, id, userId))))
            throw new common_1.NotFoundException('Logo not found');
        const logo = await this.prisma.companyLogo.findFirst({ where: { companyId: id, tenantId } });
        if (!logo)
            throw new common_1.NotFoundException('Logo not found');
        return logo;
    }
    async assertCompany(tenantId, id) {
        const company = await this.prisma.company.findFirst({ where: { id, tenantId }, select: { id: true } });
        if (!company)
            throw new common_1.NotFoundException('Company not found');
    }
};
exports.CompaniesService = CompaniesService;
exports.CompaniesService = CompaniesService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        entitlements_service_1.EntitlementsService])
], CompaniesService);
const TEXT_FIELDS = ['legalName', 'street', 'street2', 'city', 'province', 'postalCode', 'phone', 'website', 'receiptHeader', 'receiptFooter'];
function imageType(buf) {
    if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
        return 'image/png';
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
        return 'image/jpeg';
    return null;
}
function toProfile(c, logoUpdatedAt) {
    return {
        id: c.id,
        code: c.code,
        name: c.name,
        legalName: c.legalName,
        currency: c.currency,
        country: c.country,
        isActive: c.isActive,
        isDefault: c.isDefault,
        npwp: c.npwp,
        nitku: c.nitku,
        isPkp: c.isPkp,
        pkpSince: c.pkpSince ? c.pkpSince.toISOString().slice(0, 10) : null,
        street: c.street,
        street2: c.street2,
        city: c.city,
        province: c.province,
        postalCode: c.postalCode,
        phone: c.phone,
        email: c.email,
        website: c.website,
        receiptHeader: c.receiptHeader,
        receiptFooter: c.receiptFooter,
        logoUpdatedAt: logoUpdatedAt ? logoUpdatedAt.toISOString() : null,
    };
}
//# sourceMappingURL=companies.service.js.map