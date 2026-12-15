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
exports.PosSessionsService = exports.SETTLED_STATUSES = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const ledger_service_1 = require("../invoicing/ledger.service");
const invoicing_constants_1 = require("../invoicing/invoicing.constants");
const invoicing_repository_1 = require("../invoicing/invoicing.repository");
const pos_config_service_1 = require("./pos-config.service");
const pos_constants_1 = require("./pos.constants");
const sessionInclude = {
    register: { select: { name: true } },
    openedBy: { select: { fullName: true } },
    closedBy: { select: { fullName: true } },
};
const fixed = (v) => (v === null ? null : v.toFixed(2));
function toSessionDto(s) {
    return {
        id: s.id,
        sessionNumber: s.sessionNumber,
        registerId: s.registerId,
        registerName: s.register.name,
        status: s.status,
        openingCash: s.openingCash.toFixed(2),
        expectedCash: fixed(s.expectedCash),
        countedCash: fixed(s.countedCash),
        cashDifference: fixed(s.cashDifference),
        differenceReason: s.differenceReason,
        openedById: s.openedById,
        openedByName: s.openedBy?.fullName ?? null,
        closedByName: s.closedBy?.fullName ?? null,
        openedAt: s.openedAt.toISOString(),
        closedAt: s.closedAt?.toISOString() ?? null,
        version: s.version,
    };
}
exports.SETTLED_STATUSES = ['COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED'];
let PosSessionsService = class PosSessionsService {
    prisma;
    ledger;
    config;
    constructor(prisma, ledger, config) {
        this.prisma = prisma;
        this.ledger = ledger;
        this.config = config;
    }
    async list(actor, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 20;
        const where = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            ...(q.registerId ? { registerId: q.registerId } : {}),
            ...(q.status ? { status: q.status } : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.posSession.count({ where }),
            this.prisma.posSession.findMany({ where, include: sessionInclude, orderBy: { openedAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
        ]);
        return { items: rows.map(toSessionDto), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }
    async summary(actor, id) {
        const s = await this.prisma.posSession.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: sessionInclude });
        if (!s)
            throw new common_1.NotFoundException('Session not found');
        const [figures, orders, drafts, sales, refunds, byMethod, diffEntry] = await Promise.all([
            this.cashFigures(this.prisma, s.id),
            this.prisma.posOrder.count({ where: { sessionId: s.id, status: { in: [...exports.SETTLED_STATUSES] } } }),
            this.prisma.posOrder.count({ where: { sessionId: s.id, status: 'DRAFT' } }),
            this.prisma.posOrder.aggregate({ where: { sessionId: s.id, status: { in: [...exports.SETTLED_STATUSES] } }, _sum: { totalAmount: true } }),
            this.prisma.posRefund.aggregate({ where: { sessionId: s.id }, _sum: { amount: true } }),
            this.prisma.posPayment.groupBy({
                by: ['methodName', 'methodType'],
                where: { verificationStatus: 'VERIFIED', order: { sessionId: s.id, status: { in: [...exports.SETTLED_STATUSES] } } },
                _sum: { amount: true },
                orderBy: { methodName: 'asc' },
            }),
            s.differenceEntryId ? this.prisma.journalEntry.findUnique({ where: { id: s.differenceEntryId }, include: invoicing_repository_1.entryInclude }) : null,
        ]);
        return {
            ...toSessionDto(s),
            orderCount: orders,
            draftOrderCount: drafts,
            salesTotal: (sales._sum.totalAmount ?? invoicing_constants_1.ZERO).toFixed(2),
            refundTotal: (refunds._sum.amount ?? invoicing_constants_1.ZERO).toFixed(2),
            payments: byMethod.map((m) => ({ methodName: m.methodName, methodType: m.methodType, amount: (m._sum.amount ?? invoicing_constants_1.ZERO).toFixed(2) })),
            cashRefunds: figures.cashRefunds.toFixed(2),
            currentExpectedCash: s.openingCash.add(figures.cashIn).sub(figures.cashRefunds).toFixed(2),
            differenceEntry: diffEntry ? (0, invoicing_repository_1.toEntryDto)(diffEntry) : null,
        };
    }
    async open(actor, dto) {
        const register = await this.prisma.posRegister.findFirst({
            where: { id: dto.registerId, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { cashJournal: { select: { isActive: true, defaultAccountId: true } }, stockLocation: { select: { isActive: true } } },
        });
        if (!register)
            throw new common_1.NotFoundException('Register not found');
        if (!register.isActive)
            throw new common_1.BadRequestException('The register is inactive');
        if (!register.cashJournal.isActive || !register.cashJournal.defaultAccountId || !register.stockLocation.isActive) {
            throw new common_1.BadRequestException('The register configuration is incomplete: the cash journal or stock location is not active');
        }
        let id;
        try {
            id = await this.prisma.$transaction(async (tx) => {
                const sessionNumber = await (0, pos_constants_1.nextDocumentNumber)(tx, actor.tenantId, actor.companyId, `POS_SESSION_${register.code}`, `${register.code}/SES`);
                const row = await tx.posSession.create({
                    data: {
                        tenantId: actor.tenantId,
                        companyId: actor.companyId,
                        registerId: register.id,
                        sessionNumber,
                        status: 'OPEN',
                        activeRegisterKey: register.id,
                        openingCash: (0, invoicing_constants_1.money)(dto.openingCash),
                        openedById: actor.userId,
                    },
                });
                return row.id;
            }, pos_constants_1.TX);
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
                throw new common_1.ConflictException(`Register ${register.name} already has an active session`);
            }
            throw err;
        }
        await this.config.log(actor, 'pos.session.opened', id, { registerId: register.id, openingCash: dto.openingCash }, 'PosSession');
        return this.summary(actor, id);
    }
    async setClosing(actor, id, version, closing) {
        const s = await this.load(actor, id);
        this.assertOwner(actor, s);
        const [from, to] = closing ? ['OPEN', 'CLOSING'] : ['CLOSING', 'OPEN'];
        if (s.status !== from)
            throw new common_1.ConflictException(closing ? 'Only an OPEN session can start closing' : 'Only a CLOSING session can be resumed');
        const res = await this.prisma.posSession.updateMany({
            where: { id, version, status: from },
            data: { status: to, closingStartedAt: closing ? new Date() : null, version: { increment: 1 } },
        });
        if (res.count === 0)
            throw new common_1.ConflictException(pos_constants_1.CONCURRENCY);
        await this.config.log(actor, closing ? 'pos.session.closing_started' : 'pos.session.resumed', id, {}, 'PosSession');
        return this.summary(actor, id);
    }
    async close(actor, id, dto) {
        const counted = (0, invoicing_constants_1.money)(dto.countedCash);
        const reason = dto.differenceReason?.trim() || null;
        const result = await this.prisma.$transaction(async (tx) => {
            const s = await this.lock(tx, actor, id);
            this.assertOwner(actor, s);
            if (s.status === 'CLOSED')
                throw new common_1.ConflictException('This session is already closed');
            if (s.version !== dto.version)
                throw new common_1.ConflictException(pos_constants_1.CONCURRENCY);
            const drafts = await tx.posOrder.count({ where: { sessionId: id, status: 'DRAFT' } });
            if (drafts > 0) {
                throw new common_1.BadRequestException(`${drafts} order(s) are still awaiting payment confirmation. Complete or cancel them before closing the session.`);
            }
            const figures = await this.cashFigures(tx, id);
            const expected = s.openingCash.add(figures.cashIn).sub(figures.cashRefunds);
            const difference = counted.sub(expected);
            let differenceEntryId = null;
            if (!difference.isZero()) {
                if (!reason || reason.length < 5)
                    throw new common_1.BadRequestException('There is a cash difference. Enter the reason (at least 5 characters).');
                const register = await tx.posRegister.findUniqueOrThrow({ where: { id: s.registerId }, include: { cashJournal: true } });
                if (!register.differenceAccountId) {
                    throw new common_1.BadRequestException('No cash difference account is set on this register. Set it in the register configuration before closing a session with a difference.');
                }
                const cashAccountId = register.cashJournal.defaultAccountId;
                const abs = difference.abs();
                const shortage = difference.isNegative();
                differenceEntryId = await this.ledger.post(tx, {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    journalId: register.cashJournalId,
                    sourceKey: `pos:session:${id}:difference`,
                    date: (0, pos_constants_1.ledgerDate)(),
                    reference: `Selisih kas sesi ${s.sessionNumber}: ${reason}`,
                    createdById: actor.userId,
                    lines: [
                        { accountId: register.differenceAccountId, label: shortage ? 'Kekurangan kas kasir' : 'Kelebihan kas kasir', debit: shortage ? abs : invoicing_constants_1.ZERO, credit: shortage ? invoicing_constants_1.ZERO : abs },
                        { accountId: cashAccountId, label: `Selisih kas ${s.sessionNumber}`, debit: shortage ? invoicing_constants_1.ZERO : abs, credit: shortage ? abs : invoicing_constants_1.ZERO },
                    ],
                });
            }
            const res = await tx.posSession.updateMany({
                where: { id, version: dto.version, status: { in: ['OPEN', 'CLOSING'] } },
                data: {
                    status: 'CLOSED',
                    activeRegisterKey: null,
                    expectedCash: expected,
                    countedCash: counted,
                    cashDifference: difference,
                    differenceReason: difference.isZero() ? null : reason,
                    differenceEntryId,
                    closedById: actor.userId,
                    closedAt: new Date(),
                    version: { increment: 1 },
                },
            });
            if (res.count === 0)
                throw new common_1.ConflictException(pos_constants_1.CONCURRENCY);
            return { expected, difference };
        }, pos_constants_1.TX);
        await this.config.log(actor, 'pos.session.closed', id, { expectedCash: result.expected.toFixed(2), countedCash: counted.toFixed(2), difference: result.difference.toFixed(2), reason }, 'PosSession');
        return this.summary(actor, id);
    }
    async lock(tx, actor, id) {
        const rows = await tx.$queryRaw `
      SELECT id FROM mod_pos_sessions WHERE id = ${id} AND "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId} FOR UPDATE`;
        if (rows.length === 0)
            throw new common_1.NotFoundException('Session not found');
        return tx.posSession.findUniqueOrThrow({ where: { id } });
    }
    assertOwner(actor, s) {
        if (s.openedById !== actor.userId && !actor.can('pos.sessions.manage')) {
            throw new common_1.ForbiddenException('This session was opened by another cashier. Only that cashier or a supervisor can use it.');
        }
    }
    async cashFigures(db, sessionId) {
        const [cashIn, cashRefunds] = await Promise.all([
            db.posPayment.aggregate({
                where: { methodType: 'CASH', verificationStatus: 'VERIFIED', order: { sessionId, status: { in: [...exports.SETTLED_STATUSES] } } },
                _sum: { amount: true },
            }),
            db.posRefund.aggregate({ where: { sessionId, methodType: 'CASH' }, _sum: { amount: true, roundingAmount: true } }),
        ]);
        return { cashIn: cashIn._sum.amount ?? invoicing_constants_1.ZERO, cashRefunds: (cashRefunds._sum.amount ?? invoicing_constants_1.ZERO).add(cashRefunds._sum.roundingAmount ?? invoicing_constants_1.ZERO) };
    }
    async load(actor, id) {
        const s = await this.prisma.posSession.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!s)
            throw new common_1.NotFoundException('Session not found');
        return s;
    }
};
exports.PosSessionsService = PosSessionsService;
exports.PosSessionsService = PosSessionsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        ledger_service_1.LedgerService,
        pos_config_service_1.PosConfigService])
], PosSessionsService);
//# sourceMappingURL=pos-sessions.service.js.map