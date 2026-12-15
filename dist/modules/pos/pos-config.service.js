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
exports.PosConfigService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const ledger_service_1 = require("../invoicing/ledger.service");
const registerInclude = {
    warehouse: { select: { name: true } },
    stockLocation: { select: { code: true } },
    cashJournal: { select: { code: true } },
    defaultCustomer: { select: { name: true } },
    differenceAccount: { select: { code: true } },
    sessions: {
        where: { status: { in: ['OPEN', 'CLOSING'] } },
        select: { id: true, sessionNumber: true, status: true, openedById: true, openedBy: { select: { fullName: true } } },
        take: 1,
    },
};
function toRegisterDto(r) {
    const s = r.sessions[0];
    return {
        id: r.id,
        code: r.code,
        name: r.name,
        warehouseId: r.warehouseId,
        warehouseName: r.warehouse.name,
        stockLocationId: r.stockLocationId,
        stockLocationCode: r.stockLocation.code,
        cashJournalId: r.cashJournalId,
        cashJournalCode: r.cashJournal.code,
        defaultCustomerId: r.defaultCustomerId,
        defaultCustomerName: r.defaultCustomer?.name ?? null,
        differenceAccountId: r.differenceAccountId,
        differenceAccountCode: r.differenceAccount?.code ?? null,
        maxDiscountPercent: r.maxDiscountPercent.toFixed(2),
        cashRoundingStep: r.cashRoundingStep,
        isActive: r.isActive,
        activeSession: s ? { id: s.id, sessionNumber: s.sessionNumber, status: s.status, openedById: s.openedById, openedByName: s.openedBy?.fullName ?? null } : null,
    };
}
let PosConfigService = class PosConfigService {
    prisma;
    audit;
    ledger;
    constructor(prisma, audit, ledger) {
        this.prisma = prisma;
        this.audit = audit;
        this.ledger = ledger;
    }
    async registers(actor, includeInactive = true) {
        const rows = await this.prisma.posRegister.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId, ...(includeInactive ? {} : { isActive: true }) },
            include: registerInclude,
            orderBy: { code: 'asc' },
        });
        return rows.map(toRegisterDto);
    }
    async register(actor, id) {
        const row = await this.prisma.posRegister.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: registerInclude });
        if (!row)
            throw new common_1.NotFoundException('Register not found');
        return toRegisterDto(row);
    }
    async createRegister(actor, dto) {
        await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
        await this.assertRegisterRefs(actor, dto);
        try {
            const row = await this.prisma.posRegister.create({
                data: {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    code: dto.code.toUpperCase(),
                    name: dto.name.trim(),
                    warehouseId: dto.warehouseId,
                    stockLocationId: dto.stockLocationId,
                    cashJournalId: dto.cashJournalId,
                    defaultCustomerId: dto.defaultCustomerId ?? null,
                    differenceAccountId: dto.differenceAccountId ?? null,
                    maxDiscountPercent: new client_1.Prisma.Decimal(dto.maxDiscountPercent),
                    cashRoundingStep: dto.cashRoundingStep ?? 0,
                    isActive: dto.isActive ?? true,
                },
            });
            await this.log(actor, 'pos.register.created', row.id, { code: row.code });
            return this.register(actor, row.id);
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException(`Register code ${dto.code.toUpperCase()} is already in use`);
            throw err;
        }
    }
    async updateRegister(actor, id, dto) {
        const current = await this.prisma.posRegister.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!current)
            throw new common_1.NotFoundException('Register not found');
        await this.assertRegisterRefs(actor, dto);
        const active = await this.prisma.posSession.count({ where: { registerId: id, status: { in: ['OPEN', 'CLOSING'] } } });
        const operational = current.stockLocationId !== dto.stockLocationId || current.cashJournalId !== dto.cashJournalId || dto.isActive === false;
        if (active > 0 && operational) {
            throw new common_1.BadRequestException('Close the active session before changing the stock location or cash journal, or deactivating the register');
        }
        try {
            await this.prisma.posRegister.update({
                where: { id },
                data: {
                    code: dto.code.toUpperCase(),
                    name: dto.name.trim(),
                    warehouseId: dto.warehouseId,
                    stockLocationId: dto.stockLocationId,
                    cashJournalId: dto.cashJournalId,
                    defaultCustomerId: dto.defaultCustomerId ?? null,
                    differenceAccountId: dto.differenceAccountId ?? null,
                    maxDiscountPercent: new client_1.Prisma.Decimal(dto.maxDiscountPercent),
                    cashRoundingStep: dto.cashRoundingStep,
                    isActive: dto.isActive ?? current.isActive,
                },
            });
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException(`Register code ${dto.code.toUpperCase()} is already in use`);
            throw err;
        }
        await this.log(actor, 'pos.register.updated', id, { before: { code: current.code, stockLocationId: current.stockLocationId, cashJournalId: current.cashJournalId, isActive: current.isActive }, changes: { ...dto } });
        return this.register(actor, id);
    }
    async assertRegisterRefs(actor, dto) {
        const scope = { tenantId: actor.tenantId, companyId: actor.companyId };
        const [warehouse, location, journal, customer, account] = await Promise.all([
            this.prisma.warehouse.findFirst({ where: { id: dto.warehouseId, ...scope, isActive: true }, select: { id: true } }),
            this.prisma.stockLocation.findFirst({ where: { id: dto.stockLocationId, ...scope, isActive: true }, select: { warehouseId: true, type: true } }),
            this.prisma.financialJournal.findFirst({ where: { id: dto.cashJournalId, ...scope, isActive: true }, select: { type: true, defaultAccountId: true } }),
            dto.defaultCustomerId ? this.prisma.contact.findFirst({ where: { id: dto.defaultCustomerId, ...scope, isActive: true }, select: { id: true } }) : null,
            dto.differenceAccountId ? this.prisma.financialAccount.findFirst({ where: { id: dto.differenceAccountId, ...scope, isActive: true }, select: { type: true, role: true } }) : null,
        ]);
        if (!warehouse)
            throw new common_1.BadRequestException('The warehouse was not found or is not active in this company');
        if (!location || location.type !== 'INTERNAL' || location.warehouseId !== dto.warehouseId) {
            throw new common_1.BadRequestException('The stock location must be an active internal location of the chosen warehouse');
        }
        if (!journal || journal.type !== 'CASH' || !journal.defaultAccountId) {
            throw new common_1.BadRequestException('The cash journal must be an active journal of type Cash with a cash account');
        }
        if (dto.defaultCustomerId && !customer)
            throw new common_1.BadRequestException('The default customer was not found or is not active');
        if (dto.differenceAccountId && (!account || account.role || (account.type !== 'EXPENSE' && account.type !== 'INCOME'))) {
            throw new common_1.BadRequestException('The cash difference account must be an active, non-system expense or income account');
        }
    }
    async paymentMethods(actor) {
        await this.ensureDefaultMethods(actor);
        const rows = await this.prisma.posPaymentMethod.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId },
            include: { journal: { select: { code: true } } },
            orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
        });
        return rows.map((m) => ({ id: m.id, name: m.name, type: m.type, journalId: m.journalId, journalCode: m.journal?.code ?? null, sequence: m.sequence, isActive: m.isActive }));
    }
    async createPaymentMethod(actor, dto) {
        await this.assertMethodJournal(actor, dto);
        try {
            const row = await this.prisma.posPaymentMethod.create({
                data: { tenantId: actor.tenantId, companyId: actor.companyId, name: dto.name.trim(), type: dto.type, journalId: dto.type === 'CASH' ? null : dto.journalId, sequence: dto.sequence ?? 0, isActive: dto.isActive ?? true },
            });
            await this.log(actor, 'pos.payment_method.created', row.id, { name: row.name, type: row.type });
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException(`Method "${dto.name.trim()}" already exists`);
            throw err;
        }
        return this.paymentMethods(actor);
    }
    async updatePaymentMethod(actor, id, dto) {
        const current = await this.prisma.posPaymentMethod.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!current)
            throw new common_1.NotFoundException('Payment method not found');
        if (current.type !== dto.type) {
            const used = await this.prisma.posPayment.count({ where: { paymentMethodId: id } });
            if (used > 0)
                throw new common_1.BadRequestException('The type of a method already used by orders cannot be changed');
        }
        await this.assertMethodJournal(actor, dto);
        try {
            await this.prisma.posPaymentMethod.update({
                where: { id },
                data: { name: dto.name.trim(), type: dto.type, journalId: dto.type === 'CASH' ? null : dto.journalId, sequence: dto.sequence ?? current.sequence, isActive: dto.isActive ?? current.isActive },
            });
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException(`Method "${dto.name.trim()}" already exists`);
            throw err;
        }
        await this.log(actor, 'pos.payment_method.updated', id, { before: { name: current.name, journalId: current.journalId, isActive: current.isActive }, changes: { ...dto } });
        return this.paymentMethods(actor);
    }
    async assertMethodJournal(actor, dto) {
        if (dto.type === 'CASH') {
            if (dto.journalId)
                throw new common_1.BadRequestException('A cash method uses the register\'s cash journal; leave the journal empty');
            return;
        }
        if (!dto.journalId)
            throw new common_1.BadRequestException('A bank transfer/QRIS method needs a bank journal');
        const journal = await this.prisma.financialJournal.findFirst({
            where: { id: dto.journalId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, type: { in: ['BANK', 'CASH'] }, defaultAccountId: { not: null } },
            select: { id: true },
        });
        if (!journal)
            throw new common_1.BadRequestException('The journal must be an active bank/cash journal of this company with a default account');
    }
    async ensureDefaultMethods(actor) {
        const existing = await this.prisma.posPaymentMethod.count({ where: { companyId: actor.companyId } });
        if (existing > 0)
            return;
        await this.ledger.ensureDefaults(actor.tenantId, actor.companyId);
        const bank = await this.prisma.financialJournal.findFirst({ where: { companyId: actor.companyId, code: 'BNK', isActive: true }, select: { id: true } });
        const defaults = [
            { name: 'Tunai', type: 'CASH', journalId: null, sequence: 10 },
            ...(bank
                ? [
                    { name: 'Transfer Bank', type: 'BANK_TRANSFER', journalId: bank.id, sequence: 20 },
                    { name: 'QRIS', type: 'QRIS', journalId: bank.id, sequence: 30 },
                ]
                : []),
        ];
        await this.prisma.posPaymentMethod.createMany({ data: defaults.map((d) => ({ ...d, tenantId: actor.tenantId, companyId: actor.companyId })), skipDuplicates: true });
    }
    async log(actor, action, entityId, payload, entity = 'PosConfig') {
        await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity, entityId, payload });
    }
};
exports.PosConfigService = PosConfigService;
exports.PosConfigService = PosConfigService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        ledger_service_1.LedgerService])
], PosConfigService);
//# sourceMappingURL=pos-config.service.js.map