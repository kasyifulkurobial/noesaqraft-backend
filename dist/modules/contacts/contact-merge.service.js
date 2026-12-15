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
exports.ContactMergeService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const digits = (v) => v.replace(/\D/g, '');
const accountKey = (v) => v.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
let ContactMergeService = class ContactMergeService {
    prisma;
    audit;
    constructor(prisma, audit) {
        this.prisma = prisma;
        this.audit = audit;
    }
    async findDuplicates(tenantId, companyId, q) {
        const email = q.email?.trim().toLowerCase() ?? '';
        const tax = q.taxIdNumber ? digits(q.taxIdNumber) : '';
        const name = q.name?.trim() ?? '';
        const or = [];
        if (email.includes('@'))
            or.push({ email: { equals: email, mode: 'insensitive' } });
        if (tax.length >= 10)
            or.push({ taxIdNumber: tax });
        if (name.length >= 3)
            or.push({ name: { equals: name, mode: 'insensitive' } });
        if (or.length === 0)
            return [];
        const rows = await this.prisma.contact.findMany({
            where: { tenantId, companyId, isActive: true, ...(q.excludeId ? { id: { not: q.excludeId } } : {}), OR: or },
            select: { id: true, name: true, type: true, email: true, taxIdNumber: true },
            orderBy: { createdAt: 'asc' },
            take: 5,
        });
        return rows.map((r) => ({
            id: r.id,
            name: r.name,
            type: r.type,
            email: r.email,
            taxIdNumber: r.taxIdNumber,
            reasons: [
                ...(email && r.email?.toLowerCase() === email ? ['EMAIL'] : []),
                ...(tax.length >= 10 && r.taxIdNumber === tax ? ['TAX_ID'] : []),
                ...(name && r.name.trim().toLowerCase() === name.toLowerCase() ? ['NAME'] : []),
            ],
        }));
    }
    async merge(tenantId, companyId, userId, targetId, sourceIds) {
        const sources = Array.from(new Set(sourceIds));
        if (sources.length === 0)
            throw new common_1.BadRequestException('Choose at least one contact to merge');
        if (sources.length > 10)
            throw new common_1.BadRequestException('At most 10 contacts can be merged at once');
        if (sources.includes(targetId))
            throw new common_1.BadRequestException('A contact cannot be merged into itself');
        const moved = {};
        await this.prisma.$transaction(async (tx) => {
            const all = await tx.contact.findMany({
                where: { id: { in: [targetId, ...sources] }, tenantId, companyId },
                include: { bankAccounts: true, tags: true },
            });
            const target = all.find((c) => c.id === targetId);
            if (!target)
                throw new common_1.NotFoundException(`Contact "${targetId}" was not found in the active company.`);
            if (!target.isActive)
                throw new common_1.BadRequestException('The contact to keep is archived: restore it first');
            const merged = sources.map((id) => all.find((c) => c.id === id));
            if (merged.some((c) => !c))
                throw new common_1.NotFoundException('A contact to merge was not found in the active company.');
            const sourceRows = merged;
            const where = { partnerId: { in: sources } };
            const [invoices, payments, entryLines, manualLines, certificates, dunning] = await Promise.all([
                tx.invoice.count({ where }),
                tx.payment.count({ where }),
                tx.journalEntryLine.count({ where }),
                tx.manualEntryLine.count({ where }),
                tx.withholdingCertificate.count({ where }),
                tx.dunningLog.count({ where }),
            ]);
            const financial = [
                invoices && `${invoices} invoice(s) or bill(s)`,
                payments && `${payments} payment(s)`,
                entryLines && `${entryLines} journal item(s)`,
                manualLines && `${manualLines} manual journal item(s)`,
                certificates && `${certificates} withholding certificate(s)`,
                dunning && `${dunning} reminder(s)`,
            ].filter(Boolean);
            if (financial.length > 0) {
                throw new common_1.BadRequestException(`These contacts cannot be merged: they have accounting records (${financial.join(', ')}) that stay with the contact they were posted for. Archive the duplicate instead.`);
            }
            const count = (key, n) => {
                if (n > 0)
                    moved[key] = (moved[key] ?? 0) + n;
            };
            const ancestors = new Set();
            for (let cur = target.parentContactId; cur && !ancestors.has(cur);) {
                ancestors.add(cur);
                cur = (await tx.contact.findUnique({ where: { id: cur }, select: { parentContactId: true } }))?.parentContactId ?? null;
            }
            if (sources.some((id) => ancestors.has(id)))
                await tx.contact.update({ where: { id: targetId }, data: { parentContactId: null } });
            count('sub-contacts', (await tx.contact.updateMany({ where: { parentContactId: { in: sources }, id: { not: targetId } }, data: { parentContactId: targetId } })).count);
            count('CRM leads and opportunities', (await tx.crmRecord.updateMany({ where: { contactId: { in: sources } }, data: { contactId: targetId } })).count);
            count('sales orders', (await tx.salesOrder.updateMany({ where: { customerId: { in: sources } }, data: { customerId: targetId } })).count);
            count('purchase orders', (await tx.purchaseOrder.updateMany({ where: { vendorId: { in: sources } }, data: { vendorId: targetId } })).count);
            count('vendor prices', (await tx.vendorProductPrice.updateMany({ where: { vendorId: { in: sources } }, data: { vendorId: targetId } })).count);
            count('stock operations', (await tx.stockOperation.updateMany({ where: { partnerId: { in: sources } }, data: { partnerId: targetId } })).count);
            count('reordering rules', (await tx.reorderingRule.updateMany({ where: { vendorId: { in: sources } }, data: { vendorId: targetId } })).count);
            count('POS orders', (await tx.posOrder.updateMany({ where: { customerId: { in: sources } }, data: { customerId: targetId } })).count);
            count('POS registers', (await tx.posRegister.updateMany({ where: { defaultCustomerId: { in: sources } }, data: { defaultCustomerId: targetId } })).count);
            count('projects', (await tx.project.updateMany({ where: { customerId: { in: sources } }, data: { customerId: targetId } })).count);
            count('analytic accounts', (await tx.analyticAccount.updateMany({ where: { partnerId: { in: sources } }, data: { partnerId: targetId } })).count);
            count('analytic lines', (await tx.analyticLine.updateMany({ where: { partnerId: { in: sources } }, data: { partnerId: targetId } })).count);
            count('manufacturing orders', (await tx.mrpProduction.updateMany({ where: { subcontractorId: { in: sources } }, data: { subcontractorId: targetId } })).count);
            const listed = await tx.mrpBomSubcontractor.findMany({ where: { partnerId: targetId }, select: { bomId: true } });
            await tx.mrpBomSubcontractor.deleteMany({ where: { partnerId: { in: sources }, bomId: { in: listed.map((l) => l.bomId) } } });
            count('subcontract recipes', (await tx.mrpBomSubcontractor.updateMany({ where: { partnerId: { in: sources } }, data: { partnerId: targetId } })).count);
            count('addresses', (await tx.contactAddress.updateMany({ where: { contactId: { in: sources } }, data: { contactId: targetId, isPrimary: false } })).count);
            const known = new Set(target.bankAccounts.map((b) => accountKey(b.accountNumber)));
            let keepsPrimary = target.bankAccounts.some((b) => b.isPrimary);
            for (const s of sourceRows) {
                for (const b of s.bankAccounts) {
                    const key = accountKey(b.accountNumber);
                    if (known.has(key)) {
                        await tx.contactBankAccount.delete({ where: { id: b.id } });
                        continue;
                    }
                    known.add(key);
                    await tx.contactBankAccount.update({ where: { id: b.id }, data: { contactId: targetId, isPrimary: !keepsPrimary } });
                    keepsPrimary = true;
                    count('bank accounts', 1);
                }
            }
            const tagIds = Array.from(new Set(sourceRows.flatMap((s) => s.tags.map((t) => t.tagId))));
            if (tagIds.length > 0) {
                count('tags', (await tx.contactTag.createMany({ data: tagIds.map((tagId) => ({ contactId: targetId, tagId })), skipDuplicates: true })).count);
            }
            const firstOf = (key) => sourceRows.find((s) => s[key])?.[key] ?? null;
            const withTax = sourceRows.find((s) => s.taxIdNumber);
            const note = `Merged: ${sourceRows.map((s) => s.name).join(', ')} (${new Date().toISOString().slice(0, 10)})`;
            await tx.contact.update({
                where: { id: targetId },
                data: {
                    email: target.email ?? firstOf('email'),
                    phone: target.phone ?? firstOf('phone'),
                    mobile: target.mobile ?? firstOf('mobile'),
                    website: target.website ?? firstOf('website'),
                    isCustomer: target.isCustomer || sourceRows.some((s) => s.isCustomer),
                    isVendor: target.isVendor || sourceRows.some((s) => s.isVendor),
                    creditLimit: client_1.Prisma.Decimal.max(target.creditLimit, ...sourceRows.map((s) => s.creditLimit)),
                    notes: target.notes ? `${target.notes}\n${note}` : note,
                    ...(!target.taxIdNumber && withTax
                        ? { taxIdType: withTax.taxIdType, taxIdNumber: withTax.taxIdNumber, nitku: withTax.nitku, isPkp: withTax.isPkp }
                        : {}),
                },
            });
            for (const s of sourceRows) {
                await tx.contact.update({
                    where: { id: s.id },
                    data: { isActive: false, notes: `${s.notes ? `${s.notes}\n` : ''}Merged into ${target.name} (${new Date().toISOString().slice(0, 10)})` },
                });
            }
        }, { timeout: 30_000 });
        await this.audit.log({
            tenantId,
            companyId,
            userId,
            action: 'CONTACT_MERGED',
            entity: 'Contact',
            entityId: targetId,
            payload: { mergedContactIds: sources, moved },
        });
        return { targetId, mergedContacts: sources.length, moved };
    }
};
exports.ContactMergeService = ContactMergeService;
exports.ContactMergeService = ContactMergeService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService])
], ContactMergeService);
//# sourceMappingURL=contact-merge.service.js.map