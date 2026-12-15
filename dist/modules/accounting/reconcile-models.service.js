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
exports.ReconcileModelsService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const invoicing_constants_1 = require("../invoicing/invoicing.constants");
const accounts_service_1 = require("./accounts.service");
const modelInclude = { lines: { orderBy: { sequence: 'asc' } } };
let ReconcileModelsService = class ReconcileModelsService {
    prisma;
    accounts;
    constructor(prisma, accounts) {
        this.prisma = prisma;
        this.accounts = accounts;
    }
    async list(actor, includeInactive = false) {
        const rows = await this.prisma.reconcileModel.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId, ...(includeInactive ? {} : { isActive: true }) },
            include: modelInclude,
            orderBy: { name: 'asc' },
        });
        return this.toDtos(actor, rows);
    }
    async get(actor, id) {
        const row = await this.prisma.reconcileModel.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: modelInclude });
        if (!row)
            throw new common_1.NotFoundException('Reconciliation model not found');
        return (await this.toDtos(actor, [row]))[0];
    }
    async create(actor, dto) {
        const name = dto.name.trim();
        await this.assertJournal(actor, dto.journalId);
        await this.assertLines(actor, dto.lines);
        try {
            const created = await this.prisma.reconcileModel.create({
                data: {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    name,
                    journalId: dto.journalId ?? null,
                    createdById: actor.userId,
                    lines: { create: dto.lines.map((l, i) => this.lineData(actor, l, i)) },
                },
            });
            await this.accounts.log(actor, 'accounting.reconcile-model.created', created.id, { name });
            return this.get(actor, created.id);
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException(`A model named "${name}" already exists`);
            throw err;
        }
    }
    async update(actor, id, dto) {
        const existing = await this.prisma.reconcileModel.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!existing)
            throw new common_1.NotFoundException('Reconciliation model not found');
        if (dto.journalId !== undefined)
            await this.assertJournal(actor, dto.journalId);
        if (dto.lines)
            await this.assertLines(actor, dto.lines);
        try {
            await this.prisma.$transaction(async (tx) => {
                if (dto.lines) {
                    await tx.reconcileModelLine.deleteMany({ where: { modelId: id } });
                    await tx.reconcileModelLine.createMany({ data: dto.lines.map((l, i) => ({ ...this.lineData(actor, l, i), modelId: id })) });
                }
                await tx.reconcileModel.update({
                    where: { id },
                    data: { name: dto.name?.trim(), isActive: dto.isActive, ...(dto.journalId !== undefined ? { journalId: dto.journalId } : {}) },
                });
            });
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException(`A model named "${dto.name?.trim()}" already exists`);
            throw err;
        }
        await this.accounts.log(actor, 'accounting.reconcile-model.updated', id, { ...dto, lines: dto.lines ? dto.lines.length : undefined });
        return this.get(actor, id);
    }
    lineData(actor, l, index) {
        return {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            sequence: (index + 1) * 10,
            accountId: l.accountId,
            label: l.label?.trim() || null,
            amountType: l.amountType,
            amount: (0, invoicing_constants_1.money)(l.amount),
        };
    }
    async assertJournal(actor, journalId) {
        if (!journalId)
            return;
        const j = await this.prisma.financialJournal.findFirst({ where: { id: journalId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true } });
        if (!j || (j.type !== 'BANK' && j.type !== 'CASH'))
            throw new common_1.BadRequestException('Choose an active bank or cash journal');
    }
    async assertLines(actor, lines) {
        const ids = Array.from(new Set(lines.map((l) => l.accountId)));
        const [accounts, banks] = await Promise.all([
            this.prisma.financialAccount.findMany({ where: { id: { in: ids }, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true }, select: { id: true, code: true, role: true } }),
            this.prisma.financialJournal.findMany({ where: { companyId: actor.companyId, type: { in: ['BANK', 'CASH'] }, defaultAccountId: { in: ids } }, select: { defaultAccountId: true } }),
        ]);
        if (accounts.length !== ids.length)
            throw new common_1.BadRequestException('An account of the model was not found or is inactive');
        const control = accounts.find((a) => (0, invoicing_constants_1.isControlRole)(a.role));
        if (control)
            throw new common_1.BadRequestException(`Account ${control.code} is a receivable or payable control account: it is settled with documents, not with a model`);
        if (banks.length > 0)
            throw new common_1.BadRequestException('A bank or cash account cannot be the counterpart of a bank statement line');
        for (const l of lines) {
            if (l.amountType === 'PERCENTAGE' && l.amount > 100)
                throw new common_1.BadRequestException('A percentage cannot be more than 100');
        }
        if (lines.every((l) => l.amountType === 'PERCENTAGE')) {
            const total = lines.reduce((s, l) => s.add((0, invoicing_constants_1.money)(l.amount)), invoicing_constants_1.ZERO);
            if (!total.equals(100))
                throw new common_1.BadRequestException(`The percentages add up to ${total.toFixed(2)}%, they must add up to 100%`);
        }
    }
    async toDtos(actor, rows) {
        const accountIds = Array.from(new Set(rows.flatMap((r) => r.lines.map((l) => l.accountId))));
        const journalIds = Array.from(new Set(rows.map((r) => r.journalId).filter((v) => Boolean(v))));
        const [accounts, journals] = await Promise.all([
            this.prisma.financialAccount.findMany({ where: { id: { in: accountIds }, companyId: actor.companyId }, select: { id: true, code: true, name: true } }),
            this.prisma.financialJournal.findMany({ where: { id: { in: journalIds }, companyId: actor.companyId }, select: { id: true, code: true } }),
        ]);
        const accountOf = new Map(accounts.map((a) => [a.id, a]));
        const journalOf = new Map(journals.map((j) => [j.id, j.code]));
        return rows.map((r) => ({
            id: r.id,
            name: r.name,
            isActive: r.isActive,
            journalId: r.journalId,
            journalCode: r.journalId ? journalOf.get(r.journalId) ?? null : null,
            lines: r.lines.map((l) => ({
                id: l.id,
                sequence: l.sequence,
                accountId: l.accountId,
                accountCode: accountOf.get(l.accountId)?.code ?? '',
                accountName: accountOf.get(l.accountId)?.name ?? '',
                label: l.label,
                amountType: l.amountType,
                amount: l.amount.toFixed(2),
            })),
        }));
    }
};
exports.ReconcileModelsService = ReconcileModelsService;
exports.ReconcileModelsService = ReconcileModelsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        accounts_service_1.AccountsService])
], ReconcileModelsService);
//# sourceMappingURL=reconcile-models.service.js.map