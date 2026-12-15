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
exports.ContactsRepository = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
function normalizeBankAccounts(items) {
    const valid = items
        .map((b) => ({
        bankName: b.bankName.trim(),
        accountNumber: b.accountNumber.trim(),
        accountHolder: b.accountHolder.trim(),
        branch: b.branch?.trim() || null,
        isPrimary: Boolean(b.isPrimary),
    }))
        .filter((b) => b.bankName && b.accountNumber && b.accountHolder);
    if (valid.length === 0)
        return [];
    const seen = new Set();
    for (const b of valid) {
        const key = b.accountNumber.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
        if (seen.has(key))
            throw new common_1.BadRequestException(`The bank account ${b.accountNumber} is listed twice for this contact`);
        seen.add(key);
    }
    const primaryIdx = valid.findIndex((b) => b.isPrimary);
    const effectivePrimaryIdx = primaryIdx >= 0 ? primaryIdx : 0;
    return valid.map((b, i) => ({
        ...b,
        isPrimary: i === effectivePrimaryIdx,
    }));
}
let ContactsRepository = class ContactsRepository {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async count(where) {
        return this.prisma.contact.count({ where });
    }
    async findMany(options) {
        return this.prisma.contact.findMany({
            where: options.where,
            skip: options.skip,
            take: options.take,
            orderBy: options.orderBy,
            include: {
                parentContact: {
                    select: { id: true, name: true, type: true },
                },
                addresses: {
                    where: { isPrimary: true },
                    take: 1,
                    select: { city: true, province: true, street: true },
                },
                bankAccounts: {
                    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
                },
                tags: { select: { tag: { select: { id: true, name: true, colorHex: true } } } },
            },
        });
    }
    async findById(tenantId, companyId, id) {
        return this.prisma.contact.findFirst({
            where: {
                id,
                tenantId,
                companyId,
            },
            include: {
                addresses: {
                    orderBy: { isPrimary: 'desc' },
                },
                bankAccounts: {
                    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
                },
                parentContact: {
                    select: { id: true, name: true, type: true, email: true, phone: true },
                },
                tags: { select: { tag: { select: { id: true, name: true, colorHex: true } } } },
                subContacts: {
                    where: { isActive: true },
                    select: {
                        id: true,
                        name: true,
                        type: true,
                        email: true,
                        phone: true,
                        mobile: true,
                        isActive: true,
                    },
                },
            },
        });
    }
    async findParentCandidate(tenantId, companyId, id) {
        return this.prisma.contact.findFirst({
            where: {
                id,
                tenantId,
                companyId,
            },
            select: {
                id: true,
                parentContactId: true,
            },
        });
    }
    async findAncestor(id) {
        return this.prisma.contact.findUnique({
            where: { id },
            select: { parentContactId: true },
        });
    }
    async createWithAddress(tenantId, companyId, userId, dto, tax) {
        return this.prisma.$transaction(async (tx) => {
            const created = await tx.contact.create({
                data: {
                    tenantId,
                    companyId,
                    type: dto.type,
                    name: dto.name.trim(),
                    email: dto.email?.trim().toLowerCase() || null,
                    phone: dto.phone?.trim() || null,
                    mobile: dto.mobile?.trim() || null,
                    website: dto.website?.trim() || null,
                    parentContactId: dto.parentContactId || null,
                    isCustomer: dto.isCustomer ?? false,
                    isVendor: dto.isVendor ?? false,
                    notes: dto.notes?.trim() || null,
                    creditLimit: new client_1.Prisma.Decimal(dto.isCustomer ? (dto.creditLimit ?? 0) : 0),
                    ...tax,
                    isActive: true,
                    createdById: userId,
                },
            });
            if (dto.address) {
                await tx.contactAddress.create({
                    data: {
                        tenantId,
                        contactId: created.id,
                        label: dto.address.label || 'Kantor Utama',
                        street: dto.address.street.trim(),
                        street2: dto.address.street2?.trim() || null,
                        city: dto.address.city.trim(),
                        province: (dto.address.province ?? '').trim(),
                        postalCode: (dto.address.postalCode ?? '').trim(),
                        countryCode: dto.address.countryCode || 'ID',
                        isPrimary: dto.address.isPrimary ?? true,
                    },
                });
            }
            if (dto.extraAddresses?.length) {
                await tx.contactAddress.createMany({ data: dto.extraAddresses.map((a) => ({
                        tenantId,
                        contactId: created.id,
                        type: a.type ?? 'CONTACT',
                        label: a.label || 'Alamat',
                        street: a.street.trim(),
                        street2: a.street2?.trim() || null,
                        city: a.city.trim(),
                        province: (a.province ?? '').trim(),
                        postalCode: (a.postalCode ?? '').trim(),
                        countryCode: a.countryCode || 'ID',
                        isPrimary: false,
                    })) });
            }
            if (dto.tagIds?.length) {
                await tx.contactTag.createMany({ data: Array.from(new Set(dto.tagIds)).map((tagId) => ({ contactId: created.id, tagId })) });
            }
            if (dto.bankAccounts && dto.bankAccounts.length > 0) {
                const normalized = normalizeBankAccounts(dto.bankAccounts);
                if (normalized.length > 0) {
                    await tx.contactBankAccount.createMany({
                        data: normalized.map((b) => ({
                            tenantId,
                            companyId,
                            contactId: created.id,
                            bankName: b.bankName,
                            accountNumber: b.accountNumber,
                            accountHolder: b.accountHolder,
                            branch: b.branch,
                            isPrimary: b.isPrimary,
                        })),
                    });
                }
            }
            return created;
        });
    }
    async updateWithAddress(tenantId, companyId, id, userId, dto, tax) {
        return this.prisma.$transaction(async (tx) => {
            const updateData = {
                updatedById: userId,
            };
            if (dto.type !== undefined)
                updateData.type = dto.type;
            if (dto.name !== undefined)
                updateData.name = dto.name.trim();
            if (dto.email !== undefined)
                updateData.email = dto.email ? dto.email.trim().toLowerCase() : null;
            if (dto.phone !== undefined)
                updateData.phone = dto.phone ? dto.phone.trim() : null;
            if (dto.mobile !== undefined)
                updateData.mobile = dto.mobile ? dto.mobile.trim() : null;
            if (dto.website !== undefined)
                updateData.website = dto.website ? dto.website.trim() : null;
            if (dto.parentContactId !== undefined)
                updateData.parentContact = dto.parentContactId ? { connect: { id: dto.parentContactId } } : { disconnect: true };
            if (dto.isCustomer !== undefined)
                updateData.isCustomer = dto.isCustomer;
            if (dto.isVendor !== undefined)
                updateData.isVendor = dto.isVendor;
            if (dto.notes !== undefined)
                updateData.notes = dto.notes ? dto.notes.trim() : null;
            if (dto.creditLimit !== undefined)
                updateData.creditLimit = new client_1.Prisma.Decimal(dto.creditLimit);
            if (tax)
                Object.assign(updateData, tax);
            const updated = await tx.contact.update({
                where: { id },
                data: updateData,
            });
            if (dto.address) {
                const existingPrimary = await tx.contactAddress.findFirst({
                    where: { contactId: id, isPrimary: true },
                });
                if (existingPrimary) {
                    await tx.contactAddress.update({
                        where: { id: existingPrimary.id },
                        data: {
                            label: dto.address.label || existingPrimary.label,
                            street: dto.address.street.trim(),
                            street2: dto.address.street2?.trim() || null,
                            city: dto.address.city.trim(),
                            province: (dto.address.province ?? '').trim(),
                            postalCode: (dto.address.postalCode ?? '').trim(),
                            countryCode: dto.address.countryCode || 'ID',
                        },
                    });
                }
                else {
                    await tx.contactAddress.create({
                        data: {
                            tenantId,
                            contactId: id,
                            label: dto.address.label || 'Kantor Utama',
                            street: dto.address.street.trim(),
                            street2: dto.address.street2?.trim() || null,
                            city: dto.address.city.trim(),
                            province: (dto.address.province ?? '').trim(),
                            postalCode: (dto.address.postalCode ?? '').trim(),
                            countryCode: dto.address.countryCode || 'ID',
                            isPrimary: true,
                        },
                    });
                }
            }
            if (dto.extraAddresses !== undefined) {
                await tx.contactAddress.deleteMany({ where: { contactId: id, isPrimary: false } });
                if (dto.extraAddresses.length > 0) {
                    await tx.contactAddress.createMany({ data: dto.extraAddresses.map((a) => ({
                            tenantId,
                            contactId: id,
                            type: a.type ?? 'CONTACT',
                            label: a.label || 'Alamat',
                            street: a.street.trim(),
                            street2: a.street2?.trim() || null,
                            city: a.city.trim(),
                            province: (a.province ?? '').trim(),
                            postalCode: (a.postalCode ?? '').trim(),
                            countryCode: a.countryCode || 'ID',
                            isPrimary: false,
                        })) });
                }
            }
            if (dto.tagIds !== undefined) {
                await tx.contactTag.deleteMany({ where: { contactId: id } });
                if (dto.tagIds.length > 0) {
                    await tx.contactTag.createMany({ data: Array.from(new Set(dto.tagIds)).map((tagId) => ({ contactId: id, tagId })) });
                }
            }
            if (dto.bankAccounts !== undefined) {
                const normalized = normalizeBankAccounts(dto.bankAccounts);
                const current = await tx.contactBankAccount.findMany({ where: { tenantId, companyId, contactId: id } });
                const keyOf = (n) => n.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
                const byKey = new Map(current.map((c) => [keyOf(c.accountNumber), c]));
                const keep = new Set();
                for (const b of normalized) {
                    const found = byKey.get(keyOf(b.accountNumber));
                    if (found) {
                        keep.add(found.id);
                        await tx.contactBankAccount.update({
                            where: { id: found.id },
                            data: { bankName: b.bankName, accountNumber: b.accountNumber, accountHolder: b.accountHolder, branch: b.branch, isPrimary: b.isPrimary },
                        });
                    }
                    else {
                        await tx.contactBankAccount.create({
                            data: { tenantId, companyId, contactId: id, bankName: b.bankName, accountNumber: b.accountNumber, accountHolder: b.accountHolder, branch: b.branch, isPrimary: b.isPrimary },
                        });
                    }
                }
                await tx.contactBankAccount.deleteMany({ where: { tenantId, companyId, contactId: id, id: { in: current.filter((c) => !keep.has(c.id)).map((c) => c.id) } } });
            }
            return updated;
        });
    }
    async setActiveState(id, isActive, userId) {
        return this.prisma.contact.update({
            where: { id },
            data: {
                isActive,
                updatedById: userId,
            },
        });
    }
};
exports.ContactsRepository = ContactsRepository;
exports.ContactsRepository = ContactsRepository = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], ContactsRepository);
//# sourceMappingURL=contacts.repository.js.map