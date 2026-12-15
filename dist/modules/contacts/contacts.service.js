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
var ContactsService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ContactsService = void 0;
const sorting_1 = require("../../common/sorting");
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const ownership_1 = require("../../core/commercial/ownership");
const audit_service_1 = require("../../core/audit/audit.service");
const contacts_repository_1 = require("./contacts.repository");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const CONTACT_SORT = { name: 'name', type: 'type', createdAt: 'createdAt', updatedAt: 'updatedAt' };
let ContactsService = ContactsService_1 = class ContactsService {
    prisma;
    contactsRepo;
    audit;
    logger = new common_1.Logger(ContactsService_1.name);
    constructor(prisma, contactsRepo, audit) {
        this.prisma = prisma;
        this.contactsRepo = contactsRepo;
        this.audit = audit;
    }
    async assertModuleActive(tenantId) {
        const installation = await this.prisma.moduleInstallation.findUnique({
            where: {
                tenantId_moduleId: {
                    tenantId,
                    moduleId: 'contacts',
                },
            },
        });
        if (!installation || installation.status !== 'INSTALLED') {
            throw new common_1.ForbiddenException('The Contacts module is not installed or is disabled for this company.');
        }
    }
    checkTaxIdentity(input) {
        const r = (0, core_manifest_1.validateTaxIdentity)(input);
        if (!r.ok)
            throw new common_1.BadRequestException(r.error);
        return r.value;
    }
    async validateParentContact(tenantId, companyId, parentContactId, currentContactId) {
        if (currentContactId && parentContactId === currentContactId) {
            throw new common_1.BadRequestException('A contact cannot be its own parent.');
        }
        const parent = await this.contactsRepo.findParentCandidate(tenantId, companyId, parentContactId);
        if (!parent) {
            throw new common_1.BadRequestException('The parent contact was not found in this company.');
        }
        if (currentContactId) {
            let ancestorId = parent.parentContactId;
            const visited = new Set([currentContactId, parentContactId]);
            while (ancestorId) {
                if (ancestorId === currentContactId) {
                    throw new common_1.BadRequestException('Circular parent relationship: this contact is already a parent of the selected parent.');
                }
                if (visited.has(ancestorId))
                    break;
                visited.add(ancestorId);
                const ancestor = await this.contactsRepo.findAncestor(ancestorId);
                ancestorId = ancestor?.parentContactId || null;
            }
        }
    }
    async findAll(tenantId, companyId, query) {
        await this.assertModuleActive(tenantId);
        const { search, type, isCustomer, isVendor, tagId, isActive = true, page = 1, limit = 20, sortBy = 'createdAt', sortOrder = 'desc', } = query;
        const skip = (Math.max(1, page) - 1) * Math.min(100, Math.max(1, limit));
        const take = Math.min(100, Math.max(1, limit));
        const where = {
            tenantId,
            companyId,
        };
        if (isActive !== undefined) {
            where.isActive = isActive;
        }
        if (type) {
            where.type = type;
        }
        if (isCustomer !== undefined) {
            where.isCustomer = isCustomer;
        }
        if (isVendor !== undefined) {
            where.isVendor = isVendor;
        }
        if (tagId) {
            where.tags = { some: { tagId } };
        }
        if (search && search.trim() !== '') {
            const q = search.trim();
            where.OR = [
                { name: { contains: q, mode: 'insensitive' } },
                { email: { contains: q, mode: 'insensitive' } },
                { phone: { contains: q, mode: 'insensitive' } },
                { mobile: { contains: q, mode: 'insensitive' } },
            ];
            const taxDigits = q.replace(/[\s.\-/]/g, '');
            if (taxDigits.length >= 3)
                where.OR.push({ taxIdNumber: { contains: taxDigits } });
        }
        const orderBy = (0, sorting_1.resolveOrderBy)(sortBy, sortOrder, CONTACT_SORT, 'createdAt');
        const [total, contacts] = await Promise.all([
            this.contactsRepo.count(where),
            this.contactsRepo.findMany({
                tenantId,
                companyId,
                skip,
                take,
                where,
                orderBy,
            }),
        ]);
        const data = contacts.map((c) => ({
            id: c.id,
            companyId: c.companyId,
            type: c.type,
            name: c.name,
            email: c.email,
            phone: c.phone,
            mobile: c.mobile,
            website: c.website,
            parentContactId: c.parentContactId,
            parentContactName: c.parentContact?.name || null,
            isCustomer: c.isCustomer,
            isVendor: c.isVendor,
            notes: c.notes,
            isActive: c.isActive,
            primaryCity: c.addresses[0]?.city || null,
            tags: c.tags.map((t) => t.tag),
            taxIdType: c.taxIdType,
            taxIdNumber: c.taxIdNumber,
            nitku: c.nitku,
            isPkp: c.isPkp,
            creditLimit: c.creditLimit ? c.creditLimit.toFixed(2) : '0.00',
            bankAccounts: c.bankAccounts.map((b) => ({
                id: b.id,
                bankName: b.bankName,
                accountNumber: b.accountNumber,
                accountHolder: b.accountHolder,
                branch: b.branch,
                isPrimary: b.isPrimary,
            })),
            createdAt: c.createdAt.toISOString(),
            updatedAt: c.updatedAt.toISOString(),
        }));
        return {
            data,
            total,
            page,
            limit: take,
            totalPages: Math.ceil(total / take) || 1,
        };
    }
    async findOne(tenantId, companyId, id) {
        await this.assertModuleActive(tenantId);
        const contact = await this.contactsRepo.findById(tenantId, companyId, id);
        if (!contact) {
            throw new common_1.NotFoundException(`Contact "${id}" was not found in the active company.`);
        }
        return {
            id: contact.id,
            companyId: contact.companyId,
            type: contact.type,
            name: contact.name,
            email: contact.email,
            phone: contact.phone,
            mobile: contact.mobile,
            website: contact.website,
            parentContactId: contact.parentContactId,
            parentContactName: contact.parentContact?.name || null,
            parentContact: contact.parentContact,
            isCustomer: contact.isCustomer,
            isVendor: contact.isVendor,
            notes: contact.notes,
            isActive: contact.isActive,
            addresses: contact.addresses,
            tags: contact.tags.map((t) => t.tag),
            bankAccounts: contact.bankAccounts.map((b) => ({
                id: b.id,
                bankName: b.bankName,
                accountNumber: b.accountNumber,
                accountHolder: b.accountHolder,
                branch: b.branch,
                isPrimary: b.isPrimary,
            })),
            subContacts: contact.subContacts,
            taxIdType: contact.taxIdType,
            taxIdNumber: contact.taxIdNumber,
            nitku: contact.nitku,
            isPkp: contact.isPkp,
            creditLimit: contact.creditLimit ? contact.creditLimit.toFixed(2) : '0.00',
            createdAt: contact.createdAt.toISOString(),
            updatedAt: contact.updatedAt.toISOString(),
        };
    }
    async create(tenantId, companyId, userId, dto) {
        await this.assertModuleActive(tenantId);
        if (dto.parentContactId) {
            await this.validateParentContact(tenantId, companyId, dto.parentContactId);
        }
        await (0, ownership_1.assertOwned)(this.prisma, { tenantId, companyId }, { tag: dto.tagIds });
        const tax = this.checkTaxIdentity(dto);
        const contact = await this.contactsRepo.createWithAddress(tenantId, companyId, userId, dto, tax);
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'CONTACT_CREATED',
            entity: 'Contact',
            entityId: contact.id,
            payload: { name: contact.name, type: contact.type, isCustomer: contact.isCustomer, isVendor: contact.isVendor },
        });
        return this.findOne(tenantId, companyId, contact.id);
    }
    async update(tenantId, companyId, userId, id, dto) {
        await this.assertModuleActive(tenantId);
        const existing = await this.contactsRepo.findById(tenantId, companyId, id);
        if (!existing) {
            throw new common_1.NotFoundException(`Contact "${id}" was not found in the active company.`);
        }
        if (dto.parentContactId !== undefined && dto.parentContactId !== null && dto.parentContactId !== existing.parentContactId) {
            await this.validateParentContact(tenantId, companyId, dto.parentContactId, id);
        }
        await (0, ownership_1.assertOwned)(this.prisma, { tenantId, companyId }, { tag: dto.tagIds });
        const taxTouched = dto.taxIdType !== undefined || dto.taxIdNumber !== undefined || dto.nitku !== undefined || dto.isPkp !== undefined;
        const tax = taxTouched
            ? this.checkTaxIdentity({
                taxIdType: dto.taxIdType !== undefined ? dto.taxIdType : existing.taxIdType,
                taxIdNumber: dto.taxIdNumber !== undefined ? dto.taxIdNumber : existing.taxIdNumber,
                nitku: dto.nitku !== undefined ? dto.nitku : existing.nitku,
                isPkp: dto.isPkp ?? existing.isPkp,
            })
            : undefined;
        if (!(dto.isCustomer ?? existing.isCustomer) && (dto.creditLimit !== undefined || existing.creditLimit.gt(0)))
            dto.creditLimit = 0;
        await this.contactsRepo.updateWithAddress(tenantId, companyId, id, userId, dto, tax);
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'CONTACT_UPDATED',
            entity: 'Contact',
            entityId: id,
            payload: { updatedFields: (0, audit_service_1.providedFields)(dto) },
        });
        return this.findOne(tenantId, companyId, id);
    }
    async archive(tenantId, companyId, userId, id) {
        await this.assertModuleActive(tenantId);
        const contact = await this.contactsRepo.findById(tenantId, companyId, id);
        if (!contact) {
            throw new common_1.NotFoundException(`Contact "${id}" was not found in the active company.`);
        }
        await this.contactsRepo.setActiveState(id, false, userId);
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'CONTACT_ARCHIVED',
            entity: 'Contact',
            entityId: id,
            payload: { name: contact.name },
        });
        return {
            success: true,
            message: `Contact "${contact.name}" archived.`,
            isActive: false,
        };
    }
    async restore(tenantId, companyId, userId, id) {
        await this.assertModuleActive(tenantId);
        const contact = await this.contactsRepo.findById(tenantId, companyId, id);
        if (!contact) {
            throw new common_1.NotFoundException(`Contact "${id}" was not found in the active company.`);
        }
        await this.contactsRepo.setActiveState(id, true, userId);
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'CONTACT_RESTORED',
            entity: 'Contact',
            entityId: id,
            payload: { name: contact.name },
        });
        return {
            success: true,
            message: `Contact "${contact.name}" restored.`,
            isActive: true,
        };
    }
};
exports.ContactsService = ContactsService;
exports.ContactsService = ContactsService = ContactsService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        contacts_repository_1.ContactsRepository,
        audit_service_1.AuditService])
], ContactsService);
//# sourceMappingURL=contacts.service.js.map