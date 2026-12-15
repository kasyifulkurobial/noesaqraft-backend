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
exports.EntriesService = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const ledger_service_1 = require("../invoicing/ledger.service");
const invoicing_constants_1 = require("../invoicing/invoicing.constants");
const invoicing_repository_1 = require("../invoicing/invoicing.repository");
const accounts_service_1 = require("./accounts.service");
const analytic_distribution_1 = require("../../core/analytics/analytic-distribution");
const CONCURRENCY = 'Concurrency conflict: the journal entry was changed by another user. Reload and try again.';
const TX = { timeout: 20000, maxWait: 10000 };
const detailInclude = {
    journal: { select: { code: true } },
    createdBy: { select: { fullName: true } },
    journalEntry: { select: { entryNumber: true } },
    lines: { orderBy: { sequence: 'asc' }, include: { account: { select: { code: true, name: true } }, partner: { select: { name: true } } } },
};
let EntriesService = class EntriesService {
    prisma;
    ledger;
    accounts;
    constructor(prisma, ledger, accounts) {
        this.prisma = prisma;
        this.ledger = ledger;
        this.accounts = accounts;
    }
    async list(actor, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 20;
        const where = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            ...(q.status ? { status: q.status } : {}),
            ...(q.search ? { OR: [{ reference: { contains: q.search, mode: 'insensitive' } }, { journalEntry: { entryNumber: { contains: q.search, mode: 'insensitive' } } }] } : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.manualEntry.count({ where }),
            this.prisma.manualEntry.findMany({ where, include: detailInclude, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * limit, take: limit }),
        ]);
        return { items: rows.map((r) => this.toListDto(r)), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }
    async get(actor, id) {
        const e = await this.prisma.manualEntry.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: detailInclude });
        if (!e)
            throw new common_1.NotFoundException('Journal entry not found');
        const entries = e.journalEntryId
            ? await this.prisma.journalEntry.findMany({
                where: { OR: [{ id: e.journalEntryId }, { reversalOfId: e.journalEntryId }] },
                include: invoicing_repository_1.entryInclude,
                orderBy: { postedAt: 'asc' },
            })
            : [];
        const totals = this.totals(e.lines);
        return {
            ...this.toListDto(e),
            journalId: e.journalId,
            totalCredit: totals.credit.toFixed(2),
            isBalanced: totals.debit.equals(totals.credit) && totals.debit.gt(0),
            version: e.version,
            createdByName: e.createdBy?.fullName ?? null,
            postedAt: e.postedAt?.toISOString() ?? null,
            reversedAt: e.reversedAt?.toISOString() ?? null,
            reversalReason: e.reversalReason,
            lines: e.lines.map((l) => ({
                id: l.id,
                sequence: l.sequence,
                accountId: l.accountId,
                accountCode: l.account.code,
                accountName: l.account.name,
                partnerId: l.partnerId,
                partnerName: l.partner?.name ?? null,
                label: l.label,
                debit: l.debit.toFixed(2),
                credit: l.credit.toFixed(2),
                analyticDistribution: (0, analytic_distribution_1.readDistribution)(l.analyticDistribution),
            })),
            journalEntries: entries.map(invoicing_repository_1.toEntryDto),
        };
    }
    async create(actor, dto) {
        await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
        await this.assertJournal(actor, dto.journalId);
        const lines = await this.buildLines(actor, dto.lines);
        const e = await this.prisma.manualEntry.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                journalId: dto.journalId,
                date: new Date(dto.date.slice(0, 10)),
                reference: dto.reference.trim(),
                createdById: actor.userId,
                lines: { create: lines },
            },
        });
        await this.accounts.log(actor, 'accounting.entry.created', e.id, { reference: e.reference });
        return this.get(actor, e.id);
    }
    async update(actor, id, dto) {
        const existing = await this.prisma.manualEntry.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!existing)
            throw new common_1.NotFoundException('Journal entry not found');
        if (existing.status !== 'DRAFT')
            throw new common_1.BadRequestException('Posted journal entries cannot be changed. Reverse the entry instead.');
        if (dto.journalId)
            await this.assertJournal(actor, dto.journalId);
        const lines = dto.lines ? await this.buildLines(actor, dto.lines) : undefined;
        await this.prisma.$transaction(async (tx) => {
            const res = await tx.manualEntry.updateMany({
                where: { id, version: dto.version, status: 'DRAFT' },
                data: { journalId: dto.journalId, date: dto.date ? new Date(dto.date.slice(0, 10)) : undefined, reference: dto.reference?.trim(), version: { increment: 1 } },
            });
            if (res.count === 0)
                throw new common_1.ConflictException(CONCURRENCY);
            if (lines) {
                await tx.manualEntryLine.deleteMany({ where: { entryId: id } });
                await tx.manualEntryLine.createMany({ data: lines.map((l) => ({ ...l, entryId: id })) });
            }
        }, TX);
        await this.accounts.log(actor, 'accounting.entry.updated', id, {});
        return this.get(actor, id);
    }
    async post(actor, id, version) {
        await this.prisma.$transaction(async (tx) => {
            const e = await this.lock(tx, actor, id);
            if (e.status !== 'DRAFT')
                throw new common_1.ConflictException(`The journal entry is already ${e.status} and cannot be posted again`);
            if (e.version !== version)
                throw new common_1.ConflictException(CONCURRENCY);
            await this.buildLines(actor, e.lines.map((l) => ({ accountId: l.accountId, partnerId: l.partnerId, label: l.label, debit: Number(l.debit), credit: Number(l.credit), analyticDistribution: (0, analytic_distribution_1.readDistribution)(l.analyticDistribution) })));
            const journalEntryId = await this.ledger.post(tx, {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                journalId: e.journalId,
                sourceKey: `manual:${e.id}:post`,
                date: e.date,
                reference: e.reference,
                createdById: actor.userId,
                lines: e.lines.map((l) => ({ accountId: l.accountId, partnerId: l.partnerId, label: l.label, debit: l.debit, credit: l.credit, analyticDistribution: (0, analytic_distribution_1.readDistribution)(l.analyticDistribution) })),
            });
            const res = await tx.manualEntry.updateMany({
                where: { id, version, status: 'DRAFT' },
                data: { status: 'POSTED', journalEntryId, postedAt: new Date(), postedById: actor.userId, version: { increment: 1 } },
            });
            if (res.count === 0)
                throw new common_1.ConflictException(CONCURRENCY);
            const posted = (await tx.journalEntry.findUniqueOrThrow({ where: { id: journalEntryId }, select: { entryNumber: true, totalDebit: true } }));
            await this.accounts.logIn(tx, actor, 'accounting.entry.posted', id, { entryNumber: posted.entryNumber, total: posted.totalDebit.toFixed(2), reference: e.reference });
            return posted.entryNumber;
        }, TX);
        return this.get(actor, id);
    }
    async reverse(actor, id, dto) {
        const reason = dto.reason.trim();
        const reversalDate = dto.date ? new Date(dto.date.slice(0, 10)) : new Date();
        await this.prisma.$transaction(async (tx) => {
            const e = await this.lock(tx, actor, id);
            if (e.status !== 'POSTED' || !e.journalEntryId)
                throw new common_1.ConflictException('Only POSTED journal entries can be reversed');
            if (e.version !== dto.version)
                throw new common_1.ConflictException(CONCURRENCY);
            await this.ledger.lockEntries(tx, { tenantId: actor.tenantId, companyId: actor.companyId, where: { id: e.journalEntryId } });
            const reconciled = await tx.bankReconciliationMatch.count({ where: { status: 'ACTIVE', entryLine: { entryId: e.journalEntryId } } });
            if (reconciled > 0)
                throw new common_1.BadRequestException('This journal entry is reconciled with a bank statement line. Remove the match first.');
            await this.ledger.assertOriginalsInOpenPeriod(tx, { tenantId: actor.tenantId, companyId: actor.companyId, where: { id: e.journalEntryId }, what: 'This journal entry' });
            const count = await this.ledger.reverseEntries(tx, {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                where: { id: e.journalEntryId },
                reason,
                createdById: actor.userId,
                date: reversalDate,
            });
            if (count !== 1)
                throw new common_1.ConflictException('This journal entry was already reversed');
            const res = await tx.manualEntry.updateMany({
                where: { id, version: dto.version, status: 'POSTED' },
                data: { status: 'REVERSED', reversedAt: new Date(), reversedById: actor.userId, reversalReason: reason, version: { increment: 1 } },
            });
            if (res.count === 0)
                throw new common_1.ConflictException(CONCURRENCY);
            await this.accounts.logIn(tx, actor, 'accounting.entry.reversed', id, { reason, journalEntryId: e.journalEntryId });
        }, TX);
        return this.get(actor, id);
    }
    async cancel(actor, id, version) {
        const res = await this.prisma.manualEntry.updateMany({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId, version, status: 'DRAFT' },
            data: { status: 'CANCELLED', version: { increment: 1 } },
        });
        if (res.count === 0)
            throw new common_1.ConflictException('Only drafts can be cancelled (or the document was changed)');
        await this.accounts.log(actor, 'accounting.entry.cancelled', id, {});
        return this.get(actor, id);
    }
    async deleteDraft(actor, id) {
        const existing = await this.prisma.manualEntry.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!existing)
            throw new common_1.NotFoundException('Journal entry not found');
        const res = await this.prisma.manualEntry.deleteMany({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId, status: 'DRAFT', journalEntryId: null } });
        if (res.count === 0)
            throw new common_1.BadRequestException('Only draft journal entries can be deleted. Reverse a posted entry instead.');
        await this.accounts.log(actor, 'accounting.entry.deleted', id, { reference: existing.reference });
        return { id, deleted: true };
    }
    async duplicate(actor, id) {
        const src = await this.prisma.manualEntry.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: { lines: { orderBy: { sequence: 'asc' } } } });
        if (!src)
            throw new common_1.NotFoundException('Journal entry not found');
        await this.assertJournal(actor, src.journalId);
        const lines = await this.buildLines(actor, src.lines.map((l) => ({ accountId: l.accountId, partnerId: l.partnerId, label: l.label, debit: Number(l.debit), credit: Number(l.credit), analyticDistribution: (0, analytic_distribution_1.readDistribution)(l.analyticDistribution) })));
        const today = new Date(new Date().toISOString().slice(0, 10));
        const copy = await this.prisma.manualEntry.create({
            data: { tenantId: actor.tenantId, companyId: actor.companyId, journalId: src.journalId, date: today, reference: src.reference.slice(0, 255), createdById: actor.userId, lines: { create: lines } },
        });
        await this.accounts.log(actor, 'accounting.entry.duplicated', copy.id, { sourceId: id });
        return this.get(actor, copy.id);
    }
    async resetToDraft(actor, id, version) {
        const res = await this.prisma.manualEntry.updateMany({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId, status: 'CANCELLED', journalEntryId: null, ...(version !== undefined ? { version } : {}) },
            data: { status: 'DRAFT', version: { increment: 1 } },
        });
        if (res.count === 0) {
            const exists = await this.prisma.manualEntry.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
            if (!exists)
                throw new common_1.NotFoundException('Journal entry not found');
            throw new common_1.ConflictException('Only cancelled journal entries can be reset to draft (or the document was changed)');
        }
        await this.accounts.log(actor, 'accounting.entry.reset-to-draft', id, {});
        return this.get(actor, id);
    }
    async lock(tx, actor, id) {
        const rows = await tx.$queryRaw `
      SELECT id FROM mod_acc_manual_entries WHERE id = ${id} AND "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId} FOR UPDATE`;
        if (rows.length === 0)
            throw new common_1.NotFoundException('Journal entry not found');
        return tx.manualEntry.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { sequence: 'asc' } } } });
    }
    async assertJournal(actor, journalId) {
        const journal = await this.prisma.financialJournal.findFirst({ where: { id: journalId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true } });
        if (!journal)
            throw new common_1.BadRequestException('Journal not found, inactive, or belongs to another company');
        if (journal.type === 'SALES' || journal.type === 'PURCHASE') {
            throw new common_1.BadRequestException('Sales and purchase journals are filled only by invoices and bills. Use a General, Cash or Bank journal.');
        }
    }
    async buildLines(actor, input) {
        const accounts = await this.prisma.financialAccount.findMany({
            where: { id: { in: input.map((l) => l.accountId) }, tenantId: actor.tenantId, companyId: actor.companyId },
        });
        const partnerIds = input.map((l) => l.partnerId).filter((v) => Boolean(v));
        const partners = partnerIds.length ? await this.prisma.contact.findMany({ where: { id: { in: partnerIds }, companyId: actor.companyId }, select: { id: true } }) : [];
        const distributions = await Promise.all(input.map((l) => (0, analytic_distribution_1.validateDistribution)(this.prisma, actor.tenantId, actor.companyId, l.analyticDistribution)));
        return input.map((l, i) => {
            const account = accounts.find((a) => a.id === l.accountId);
            if (!account)
                throw new common_1.BadRequestException('Account not found or belongs to another company');
            if (!account.isActive)
                throw new common_1.BadRequestException(`Account ${account.code} is archived`);
            if ((0, invoicing_constants_1.isControlRole)(account.role)) {
                throw new common_1.BadRequestException(`Account ${account.code} ${account.name} is a control account, filled only by invoices, bills and payments`);
            }
            if (l.partnerId && !partners.some((p) => p.id === l.partnerId))
                throw new common_1.BadRequestException('Partner not found in this company');
            const debit = (0, invoicing_constants_1.money)(l.debit);
            const credit = (0, invoicing_constants_1.money)(l.credit);
            if ((debit.gt(0) && credit.gt(0)) || (debit.isZero() && credit.isZero())) {
                throw new common_1.BadRequestException(`Line ${i + 1}: enter either a debit or a credit (one of them, greater than 0)`);
            }
            return { tenantId: actor.tenantId, companyId: actor.companyId, sequence: i + 1, accountId: account.id, partnerId: l.partnerId ?? null, label: l.label.trim(), debit, credit, analyticDistribution: (0, analytic_distribution_1.distributionJson)(distributions[i] ?? null) };
        });
    }
    totals(lines) {
        return { debit: (0, invoicing_constants_1.sum)(lines.map((l) => l.debit)), credit: (0, invoicing_constants_1.sum)(lines.map((l) => l.credit)) };
    }
    toListDto(e) {
        return {
            id: e.id,
            entryNumber: e.journalEntry?.entryNumber ?? null,
            journalCode: e.journal.code,
            date: e.date.toISOString().slice(0, 10),
            reference: e.reference,
            status: e.status,
            totalDebit: (e.lines.length ? this.totals(e.lines).debit : invoicing_constants_1.ZERO).toFixed(2),
            createdAt: e.createdAt.toISOString(),
        };
    }
};
exports.EntriesService = EntriesService;
exports.EntriesService = EntriesService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        ledger_service_1.LedgerService,
        accounts_service_1.AccountsService])
], EntriesService);
//# sourceMappingURL=entries.service.js.map