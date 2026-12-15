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
exports.RestaurantService = void 0;
const common_1 = require("@nestjs/common");
const tax_amounts_1 = require("../../core/taxes/tax-amounts");
const client_1 = require("@prisma/client");
const crypto_1 = require("crypto");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const price_resolver_service_1 = require("../../core/events/price-resolver.service");
const pos_orders_service_1 = require("../pos/pos-orders.service");
const module_support_1 = require("../../common/module-support");
const CONCURRENCY = 'The order was changed by another user. Reload and try again.';
const NEXT = {
    QUEUED: ['PREPARING', 'CANCELLED'],
    PREPARING: ['READY', 'CANCELLED'],
    READY: ['SERVED', 'CANCELLED'],
    SERVED: [],
    CANCELLED: [],
};
const ticketInclude = {
    order: { select: { orderNumber: true, type: true, table: { select: { name: true } } } },
    lines: { include: { orderLine: { include: { product: { select: { name: true } } } } } },
};
function toTicketDto(t) {
    return {
        id: t.id,
        ticketNumber: t.ticketNumber,
        orderId: t.orderId,
        orderNumber: t.order.orderNumber,
        tableName: t.order.table?.name ?? null,
        orderType: t.order.type,
        status: t.status,
        version: t.version,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
        lines: t.lines.map((l) => ({ productName: l.orderLine.product.name, quantity: l.quantity.toFixed(4), note: l.orderLine.note })),
    };
}
let RestaurantService = class RestaurantService {
    prisma;
    audit;
    pricing;
    pos;
    constructor(prisma, audit, pricing, pos) {
        this.prisma = prisma;
        this.audit = audit;
        this.pricing = pricing;
        this.pos = pos;
    }
    async areas(actor) {
        const rows = await this.prisma.diningArea.findMany({ where: { tenantId: actor.tenantId, companyId: actor.companyId }, orderBy: [{ sequence: 'asc' }, { name: 'asc' }] });
        return rows.map((a) => ({ id: a.id, name: a.name, sequence: a.sequence, isActive: a.isActive }));
    }
    async createArea(actor, dto) {
        try {
            const a = await this.prisma.diningArea.create({ data: { tenantId: actor.tenantId, companyId: actor.companyId, name: dto.name.trim(), sequence: dto.sequence ?? 0 } });
            await this.log(actor, 'restaurant.area.created', a.id, { name: a.name }, 'DiningArea');
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException(`Area "${dto.name.trim()}" already exists`);
            throw err;
        }
        return this.areas(actor);
    }
    async tables(actor) {
        const rows = await this.prisma.restaurantTable.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId },
            include: { area: { select: { name: true, sequence: true } }, activeOrder: { select: { id: true, orderNumber: true, guestCount: true, createdAt: true } } },
            orderBy: [{ area: { sequence: 'asc' } }, { name: 'asc' }],
        });
        return rows.map((t) => ({
            id: t.id,
            areaId: t.areaId,
            areaName: t.area.name,
            name: t.name,
            capacity: t.capacity,
            isActive: t.isActive,
            version: t.version,
            activeOrder: t.activeOrder ? { id: t.activeOrder.id, orderNumber: t.activeOrder.orderNumber, guestCount: t.activeOrder.guestCount, openedAt: t.activeOrder.createdAt.toISOString() } : null,
        }));
    }
    async saveTable(actor, id, dto) {
        const area = await this.prisma.diningArea.findFirst({ where: { id: dto.areaId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
        if (!area)
            throw new common_1.BadRequestException('The area was not found in this company');
        try {
            if (id) {
                const current = await this.prisma.restaurantTable.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
                if (!current)
                    throw new common_1.NotFoundException('Table not found');
                if (dto.isActive === false && current.activeOrderId)
                    throw new common_1.BadRequestException('The table is in use by an order; finish the order first');
                await this.prisma.restaurantTable.update({ where: { id }, data: { areaId: dto.areaId, name: dto.name.trim(), capacity: dto.capacity, isActive: dto.isActive ?? current.isActive, version: { increment: 1 } } });
            }
            else {
                await this.prisma.restaurantTable.create({ data: { tenantId: actor.tenantId, companyId: actor.companyId, areaId: dto.areaId, name: dto.name.trim(), capacity: dto.capacity } });
            }
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException(`Table "${dto.name.trim()}" already exists`);
            throw err;
        }
        await this.log(actor, id ? 'restaurant.table.updated' : 'restaurant.table.created', id, { name: dto.name.trim(), areaId: dto.areaId }, 'RestaurantTable');
        return this.tables(actor);
    }
    async list(actor, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 20;
        const where = { tenantId: actor.tenantId, companyId: actor.companyId, ...(q.status ? { status: q.status } : {}) };
        const [total, rows] = await Promise.all([
            this.prisma.restaurantOrder.count({ where }),
            this.prisma.restaurantOrder.findMany({ where, include: this.orderInclude, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
        ]);
        const [prices, isPkp] = await Promise.all([this.priceMap(actor, rows), this.isPkp(actor)]);
        return { items: rows.map((o) => this.toListItem(o, prices, isPkp)), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }
    async get(actor, id) {
        const o = await this.prisma.restaurantOrder.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { ...this.orderInclude, posOrder: { select: { orderNumber: true, status: true } }, tickets: { include: ticketInclude, orderBy: { createdAt: 'asc' } } },
        });
        if (!o)
            throw new common_1.NotFoundException('Restaurant order not found');
        const [prices, isPkp] = await Promise.all([this.priceMap(actor, [o]), this.isPkp(actor)]);
        return {
            ...this.toListItem(o, prices, isPkp),
            tableId: o.tableId,
            registerId: o.registerId,
            version: o.version,
            posOrderId: o.posOrderId,
            posOrderNumber: o.posOrder?.orderNumber ?? null,
            posOrderStatus: o.posOrder?.status ?? null,
            cancelReason: o.cancelReason,
            paidAt: o.paidAt?.toISOString() ?? null,
            lines: o.lines.map((l) => ({
                id: l.id,
                productId: l.productId,
                productName: l.product.name,
                productType: l.product.productType,
                unitPrice: (prices.get(`${o.registerId}:${l.productId}`) ?? l.product.salePrice).toFixed(2),
                quantity: l.quantity.toFixed(4),
                sentQuantity: l.sentQuantity.toFixed(4),
                note: l.note,
            })),
            tickets: o.tickets.map(toTicketDto),
        };
    }
    orderInclude = {
        table: { select: { name: true } },
        register: { select: { name: true } },
        lines: { orderBy: { sequence: 'asc' }, include: { product: { select: { name: true, productType: true, salePrice: true, saleTaxCode: true } } } },
    };
    async priceMap(actor, orders) {
        const result = new Map();
        for (const registerId of new Set(orders.map((o) => o.registerId))) {
            const ids = Array.from(new Set(orders.filter((o) => o.registerId === registerId).flatMap((o) => o.lines.map((l) => l.productId))));
            const resolved = await this.pricing.resolve(this.prisma, { tenantId: actor.tenantId, companyId: actor.companyId, registerId, productIds: ids, at: new Date() });
            for (const [pid, r] of resolved)
                result.set(`${registerId}:${pid}`, r.price);
        }
        return result;
    }
    async isPkp(actor) {
        const c = await this.prisma.company.findFirst({ where: { id: actor.companyId, tenantId: actor.tenantId }, select: { isPkp: true } });
        return Boolean(c?.isPkp);
    }
    toListItem(o, prices, isPkp) {
        const total = (0, tax_amounts_1.documentTotals)(o.lines.map((l) => {
            const code = l.product.saleTaxCode;
            return (0, tax_amounts_1.taxedLine)(l.quantity, prices.get(`${o.registerId}:${l.productId}`) ?? l.product.salePrice, 0, isPkp && code?.isActive && code.scope === 'SALE' ? code : null);
        })).totalAmount;
        return {
            id: o.id,
            orderNumber: o.orderNumber,
            type: o.type,
            status: o.status,
            tableName: o.table?.name ?? null,
            guestCount: o.guestCount,
            customerName: o.customerName,
            registerName: o.register.name,
            estimatedTotal: total.toFixed(2),
            createdAt: o.createdAt.toISOString(),
        };
    }
    async create(actor, dto) {
        const register = await this.prisma.posRegister.findFirst({ where: { id: dto.registerId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true }, select: { id: true } });
        if (!register)
            throw new common_1.BadRequestException('The register was not found or is inactive');
        if (dto.type === 'DINE_IN' && !dto.tableId)
            throw new common_1.BadRequestException('A dine-in order needs a table');
        if (dto.type === 'TAKEAWAY' && dto.tableId)
            throw new common_1.BadRequestException('A takeaway order does not use a table');
        let id;
        try {
            id = await this.prisma.$transaction(async (tx) => {
                const orderNumber = await (0, module_support_1.nextDocumentNumber)(tx, actor.tenantId, actor.companyId, 'RESTAURANT_ORDER', 'RST');
                const order = await tx.restaurantOrder.create({
                    data: {
                        tenantId: actor.tenantId,
                        companyId: actor.companyId,
                        orderNumber,
                        type: dto.type,
                        registerId: register.id,
                        tableId: dto.tableId ?? null,
                        guestCount: dto.guestCount ?? 1,
                        customerName: dto.customerName?.trim() || null,
                        createdById: actor.userId,
                    },
                });
                if (dto.tableId) {
                    const seated = await tx.restaurantTable.updateMany({
                        where: { id: dto.tableId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, activeOrderId: null },
                        data: { activeOrderId: order.id, version: { increment: 1 } },
                    });
                    if (seated.count === 0)
                        throw new common_1.ConflictException('The table is not available: it is used by another order or inactive');
                }
                return order.id;
            }, module_support_1.TX);
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
                throw new common_1.ConflictException('The table was just taken by another order');
            throw err;
        }
        await this.log(actor, 'restaurant.order.created', id, { type: dto.type, tableId: dto.tableId ?? null });
        return this.get(actor, id);
    }
    async setLines(actor, id, dto) {
        const productIds = Array.from(new Set(dto.lines.map((l) => l.productId)));
        const products = await this.prisma.product.findMany({ where: { id: { in: productIds }, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, canBeSold: true }, select: { id: true } });
        if (products.length !== productIds.length)
            throw new common_1.BadRequestException('The menu item was not found, is inactive, or is not sold');
        await this.prisma.$transaction(async (tx) => {
            const order = await this.lock(tx, actor, id);
            if (order.status !== 'OPEN')
                throw new common_1.BadRequestException('The order is already closed');
            if (order.version !== dto.version)
                throw new common_1.ConflictException(CONCURRENCY);
            if (order.posOrderId || order.paymentKey)
                throw new common_1.BadRequestException('Payment has started; the order items cannot be changed');
            const existing = await tx.restaurantOrderLine.findMany({ where: { orderId: id } });
            for (const line of existing) {
                const next = dto.lines.find((l) => l.id === line.id);
                if (line.sentQuantity.gt(0) && (!next || new client_1.Prisma.Decimal(next.quantity).lt(line.sentQuantity) || next.productId !== line.productId)) {
                    throw new common_1.BadRequestException('Items already sent to the kitchen cannot be removed or reduced. Cancel their kitchen ticket first.');
                }
            }
            for (const l of dto.lines)
                if (l.id && !existing.some((e) => e.id === l.id))
                    throw new common_1.BadRequestException('Order line not found');
            const keep = new Set(dto.lines.map((l) => l.id).filter(Boolean));
            await tx.restaurantOrderLine.deleteMany({ where: { orderId: id, id: { notIn: Array.from(keep) }, sentQuantity: 0 } });
            for (const [i, l] of dto.lines.entries()) {
                const data = { sequence: i + 1, productId: l.productId, quantity: new client_1.Prisma.Decimal(l.quantity), note: l.note?.trim() || null };
                if (l.id)
                    await tx.restaurantOrderLine.update({ where: { id: l.id }, data });
                else
                    await tx.restaurantOrderLine.create({ data: { ...data, orderId: id } });
            }
            await tx.restaurantOrder.update({ where: { id }, data: { version: { increment: 1 } } });
        }, module_support_1.TX);
        return this.get(actor, id);
    }
    async send(actor, id, dto) {
        const existing = await this.prisma.kitchenTicket.findUnique({ where: { companyId_sendKey: { companyId: actor.companyId, sendKey: dto.sendKey } }, select: { orderId: true } });
        if (existing) {
            if (existing.orderId !== id)
                throw new common_1.ConflictException('The send key was already used by another order');
            return this.get(actor, id);
        }
        let ticketId;
        try {
            ticketId = await this.prisma.$transaction(async (tx) => {
                const order = await this.lock(tx, actor, id);
                if (order.status !== 'OPEN')
                    throw new common_1.BadRequestException('The order is already closed');
                if (order.version !== dto.version)
                    throw new common_1.ConflictException(CONCURRENCY);
                const lines = await tx.restaurantOrderLine.findMany({ where: { orderId: id }, orderBy: { sequence: 'asc' } });
                const pending = lines.filter((l) => l.quantity.gt(l.sentQuantity));
                if (pending.length === 0)
                    throw new common_1.BadRequestException('There are no new items to send to the kitchen');
                const ticketNumber = await (0, module_support_1.nextDocumentNumber)(tx, actor.tenantId, actor.companyId, 'KITCHEN_TICKET', 'KOT');
                const ticket = await tx.kitchenTicket.create({
                    data: {
                        tenantId: actor.tenantId,
                        companyId: actor.companyId,
                        orderId: id,
                        ticketNumber,
                        sendKey: dto.sendKey,
                        lines: { create: pending.map((l) => ({ orderLineId: l.id, quantity: l.quantity.sub(l.sentQuantity) })) },
                    },
                });
                for (const l of pending)
                    await tx.restaurantOrderLine.update({ where: { id: l.id }, data: { sentQuantity: l.quantity } });
                await tx.restaurantOrder.update({ where: { id }, data: { version: { increment: 1 } } });
                return ticket.id;
            }, module_support_1.TX);
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002' && String(err.meta?.target ?? '').includes('sendKey'))
                return this.get(actor, id);
            throw err;
        }
        await this.log(actor, 'restaurant.ticket.created', ticketId, { orderId: id }, 'KitchenTicket');
        return this.get(actor, id);
    }
    async kitchen(actor) {
        const since = new Date(Date.now() - 2 * 3600e3);
        const rows = await this.prisma.kitchenTicket.findMany({
            where: { tenantId: actor.tenantId, companyId: actor.companyId, OR: [{ status: { in: ['QUEUED', 'PREPARING', 'READY'] } }, { status: 'SERVED', updatedAt: { gte: since } }] },
            include: ticketInclude,
            orderBy: { createdAt: 'asc' },
            take: 200,
        });
        return rows.map(toTicketDto);
    }
    async setTicketStatus(actor, ticketId, dto) {
        const t = await this.prisma.kitchenTicket.findFirst({ where: { id: ticketId, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!t)
            throw new common_1.NotFoundException('Kitchen ticket not found');
        if (!NEXT[t.status].includes(dto.status))
            throw new common_1.BadRequestException(`The ticket status cannot change from ${t.status} to ${dto.status}`);
        if (dto.status === 'CANCELLED' && !actor.can('restaurant.orders.manage'))
            throw new common_1.ForbiddenException('Cancelling a ticket needs the manage orders permission');
        await this.prisma.$transaction(async (tx) => {
            const res = await tx.kitchenTicket.updateMany({ where: { id: ticketId, version: dto.version, status: t.status }, data: { status: dto.status, version: { increment: 1 } } });
            if (res.count === 0)
                throw new common_1.ConflictException('The ticket was changed by another user. Reload the kitchen screen.');
            if (dto.status === 'CANCELLED') {
                const lines = await tx.kitchenTicketLine.findMany({ where: { ticketId } });
                for (const l of lines) {
                    const orderLine = await tx.restaurantOrderLine.findUnique({ where: { id: l.orderLineId }, select: { quantity: true, sentQuantity: true } });
                    if (!orderLine)
                        continue;
                    const next = client_1.Prisma.Decimal.min(orderLine.quantity, client_1.Prisma.Decimal.max(new client_1.Prisma.Decimal(0), orderLine.sentQuantity.sub(l.quantity)));
                    await tx.restaurantOrderLine.update({ where: { id: l.orderLineId }, data: { sentQuantity: next } });
                }
            }
        }, module_support_1.TX);
        await this.log(actor, 'restaurant.ticket.status_changed', ticketId, { from: t.status, to: dto.status }, 'KitchenTicket');
        const fresh = await this.prisma.kitchenTicket.findUniqueOrThrow({ where: { id: ticketId }, include: ticketInclude });
        return toTicketDto(fresh);
    }
    async pay(actor, id, dto) {
        if (!actor.can('pos.sell'))
            throw new common_1.ForbiddenException('Charging an order needs the permission to sell on a POS register');
        const order = await this.prisma.restaurantOrder.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: { lines: true } });
        if (!order)
            throw new common_1.NotFoundException('Restaurant order not found');
        if (order.status !== 'OPEN')
            throw new common_1.BadRequestException('The order is already closed');
        if (order.version !== dto.version)
            throw new common_1.ConflictException(CONCURRENCY);
        if (order.lines.length === 0)
            throw new common_1.BadRequestException('The order has no menu items yet');
        const session = await this.prisma.posSession.findFirst({ where: { id: dto.sessionId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { registerId: true } });
        if (!session || session.registerId !== order.registerId)
            throw new common_1.BadRequestException('Use an open session of this order\'s register');
        let paymentKey = order.paymentKey;
        if (!paymentKey) {
            paymentKey = (0, crypto_1.randomUUID)();
            const res = await this.prisma.restaurantOrder.updateMany({ where: { id, version: dto.version, paymentKey: null }, data: { paymentKey } });
            if (res.count === 0)
                throw new common_1.ConflictException(CONCURRENCY);
        }
        let posOrder;
        try {
            posOrder = await this.pos.checkout(actor, {
                idempotencyKey: paymentKey,
                sessionId: dto.sessionId,
                customerId: dto.customerId ?? null,
                couponCode: dto.couponCode ?? null,
                loyaltyPointsSpent: dto.loyaltyPointsSpent ?? 0,
                lines: order.lines.sort((a, b) => a.sequence - b.sequence).map((l) => ({ productId: l.productId, quantity: Number(l.quantity) })),
                payments: dto.payments,
            });
        }
        catch (err) {
            const created = await this.prisma.posOrder.findFirst({ where: { tenantId: actor.tenantId, companyId: actor.companyId, idempotencyKey: paymentKey }, select: { id: true } });
            if (!created)
                await this.prisma.restaurantOrder.updateMany({ where: { id, posOrderId: null, paymentKey }, data: { paymentKey: null } });
            throw err;
        }
        await this.prisma.restaurantOrder.updateMany({ where: { id, posOrderId: null }, data: { posOrderId: posOrder.id } });
        await this.log(actor, 'restaurant.order.charged', id, { posOrderId: posOrder.id, posStatus: posOrder.status });
        return this.settle(actor, id);
    }
    async settle(actor, id) {
        await this.prisma.$transaction(async (tx) => {
            const order = await this.lock(tx, actor, id);
            if (order.status !== 'OPEN' || !order.posOrderId)
                return;
            const posOrder = await tx.posOrder.findUniqueOrThrow({ where: { id: order.posOrderId }, select: { status: true } });
            if (posOrder.status === 'COMPLETED') {
                await tx.restaurantOrder.update({ where: { id }, data: { status: 'PAID', paidAt: new Date(), version: { increment: 1 } } });
                await this.releaseTable(tx, actor, id);
            }
            else if (posOrder.status === 'CANCELLED') {
                await tx.restaurantOrder.update({ where: { id }, data: { posOrderId: null, paymentKey: null, version: { increment: 1 } } });
            }
        }, module_support_1.TX);
        return this.get(actor, id);
    }
    async cancel(actor, id, dto) {
        await this.prisma.$transaction(async (tx) => {
            const order = await this.lock(tx, actor, id);
            if (order.status !== 'OPEN')
                throw new common_1.BadRequestException('The order is already closed');
            if (order.version !== dto.version)
                throw new common_1.ConflictException(CONCURRENCY);
            if (order.posOrderId || order.paymentKey)
                throw new common_1.BadRequestException('The order is being paid in Point of Sale. Cancel its POS order first, then check the payment.');
            await tx.kitchenTicket.updateMany({ where: { orderId: id, status: { in: ['QUEUED', 'PREPARING', 'READY'] } }, data: { status: 'CANCELLED', version: { increment: 1 } } });
            await tx.restaurantOrder.update({ where: { id }, data: { status: 'CANCELLED', cancelReason: dto.reason.trim(), version: { increment: 1 } } });
            await this.releaseTable(tx, actor, id);
        }, module_support_1.TX);
        await this.log(actor, 'restaurant.order.cancelled', id, { reason: dto.reason.trim() });
        return this.get(actor, id);
    }
    async releaseTable(tx, actor, orderId, tableId) {
        const table = await tx.restaurantTable.findFirst({ where: { activeOrderId: orderId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true } });
        if (!table)
            return;
        const sibling = await tx.restaurantOrder.findFirst({
            where: { tableId: tableId ?? table.id, status: 'OPEN', id: { not: orderId }, tenantId: actor.tenantId, companyId: actor.companyId },
            orderBy: { createdAt: 'asc' },
            select: { id: true },
        });
        await tx.restaurantTable.update({ where: { id: table.id }, data: { activeOrderId: null } });
        if (sibling)
            await tx.restaurantTable.update({ where: { id: table.id }, data: { activeOrderId: sibling.id, version: { increment: 1 } } });
        else
            await tx.restaurantTable.update({ where: { id: table.id }, data: { version: { increment: 1 } } });
    }
    async transferTable(actor, id, dto) {
        await this.prisma.$transaction(async (tx) => {
            const order = await this.lock(tx, actor, id);
            if (order.status !== 'OPEN')
                throw new common_1.BadRequestException('The order is already closed');
            if (order.version !== dto.version)
                throw new common_1.ConflictException(CONCURRENCY);
            if (order.type !== 'DINE_IN' || !order.tableId)
                throw new common_1.BadRequestException('Only a dine-in order sits at a table');
            if (order.tableId === dto.tableId)
                throw new common_1.BadRequestException('The order is already at this table');
            const from = order.tableId;
            const old = await tx.restaurantTable.findFirst({ where: { id: from, activeOrderId: id } });
            if (old) {
                const sibling = await tx.restaurantOrder.findFirst({ where: { tableId: from, status: 'OPEN', id: { not: id }, tenantId: actor.tenantId, companyId: actor.companyId }, orderBy: { createdAt: 'asc' }, select: { id: true } });
                await tx.restaurantTable.update({ where: { id: from }, data: { activeOrderId: null } });
                await tx.restaurantTable.update({ where: { id: from }, data: { activeOrderId: sibling?.id ?? null, version: { increment: 1 } } });
            }
            const taken = await tx.restaurantTable.updateMany({
                where: { id: dto.tableId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true, activeOrderId: null },
                data: { activeOrderId: id, version: { increment: 1 } },
            });
            if (taken.count === 0)
                throw new common_1.ConflictException('The table is not available: it is used by another order or inactive');
            await tx.restaurantOrder.update({ where: { id }, data: { tableId: dto.tableId, version: { increment: 1 } } });
        }, module_support_1.TX);
        await this.log(actor, 'restaurant.order.table-transferred', id, { tableId: dto.tableId });
        return this.get(actor, id);
    }
    async split(actor, id, dto) {
        const created = [];
        await this.prisma.$transaction(async (tx) => {
            const order = await this.lock(tx, actor, id);
            if (order.status !== 'OPEN')
                throw new common_1.BadRequestException('The order is already closed');
            if (order.version !== dto.version)
                throw new common_1.ConflictException(CONCURRENCY);
            if (order.posOrderId || order.paymentKey)
                throw new common_1.BadRequestException('Payment has started; the bill cannot be split');
            const lines = await tx.restaurantOrderLine.findMany({ where: { orderId: id }, orderBy: { sequence: 'asc' } });
            if (lines.length === 0)
                throw new common_1.BadRequestException('The order has no menu items yet');
            const groups = [];
            if (dto.mode === 'EQUAL') {
                const parts = dto.parts ?? 2;
                for (let p = 1; p < parts; p++) {
                    groups.push(lines.map((line) => ({ line, qty: line.quantity.div(parts).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_DOWN) })).filter((m) => m.qty.gt(0)));
                }
            }
            else {
                const picked = new Map();
                for (const l of dto.lines ?? [])
                    picked.set(l.lineId, (picked.get(l.lineId) ?? new client_1.Prisma.Decimal(0)).add(l.quantity));
                const group = [];
                for (const [lineId, qty] of picked) {
                    const line = lines.find((x) => x.id === lineId);
                    if (!line)
                        throw new common_1.BadRequestException('Order line not found');
                    if (qty.gt(line.quantity))
                        throw new common_1.BadRequestException('Cannot move more than the ordered quantity');
                    group.push({ line, qty });
                }
                if (group.length === 0)
                    throw new common_1.BadRequestException('Choose the items to move to the new bill');
                groups.push(group);
            }
            const left = new Map(lines.map((l) => [l.id, l.quantity]));
            for (const g of groups)
                for (const m of g)
                    left.set(m.line.id, left.get(m.line.id).sub(m.qty));
            if (!Array.from(left.values()).some((q) => q.gt(0)))
                throw new common_1.BadRequestException('Leave at least one item on this bill');
            if (groups.every((g) => g.length === 0))
                throw new common_1.BadRequestException('Nothing to split');
            const sent = new Map(lines.map((l) => [l.id, l.sentQuantity]));
            const movedWhole = new Set();
            for (const g of groups) {
                const orderNumber = await (0, module_support_1.nextDocumentNumber)(tx, actor.tenantId, actor.companyId, 'RESTAURANT_ORDER', 'RST');
                const child = await tx.restaurantOrder.create({
                    data: {
                        tenantId: actor.tenantId,
                        companyId: actor.companyId,
                        orderNumber,
                        type: order.type,
                        registerId: order.registerId,
                        tableId: order.tableId,
                        guestCount: 1,
                        customerName: order.customerName,
                        createdById: actor.userId,
                    },
                });
                for (const [i, m] of g.entries()) {
                    if (dto.mode === 'LINES' && m.qty.eq(m.line.quantity)) {
                        await tx.restaurantOrderLine.update({ where: { id: m.line.id }, data: { orderId: child.id, sequence: i + 1 } });
                        movedWhole.add(m.line.id);
                        continue;
                    }
                    const unsentLeft = client_1.Prisma.Decimal.max(new client_1.Prisma.Decimal(0), m.line.quantity.sub(sent.get(m.line.id)));
                    const movedSent = client_1.Prisma.Decimal.max(new client_1.Prisma.Decimal(0), m.qty.sub(unsentLeft));
                    sent.set(m.line.id, sent.get(m.line.id).sub(movedSent));
                    await tx.restaurantOrderLine.create({
                        data: { orderId: child.id, sequence: i + 1, productId: m.line.productId, quantity: m.qty, sentQuantity: movedSent, note: m.line.note },
                    });
                }
                created.push({ id: child.id, orderNumber });
            }
            for (const l of lines) {
                const quantity = left.get(l.id);
                if (quantity.eq(l.quantity) || movedWhole.has(l.id))
                    continue;
                const keptSent = sent.get(l.id);
                if (quantity.lte(0))
                    await tx.restaurantOrderLine.delete({ where: { id: l.id } });
                else
                    await tx.restaurantOrderLine.update({ where: { id: l.id }, data: { quantity, sentQuantity: client_1.Prisma.Decimal.min(keptSent, quantity) } });
            }
            await tx.restaurantOrder.update({ where: { id }, data: { version: { increment: 1 } } });
        }, module_support_1.TX);
        await this.log(actor, 'restaurant.order.split', id, { mode: dto.mode, created: created.map((c) => c.orderNumber) });
        return { order: await this.get(actor, id), created };
    }
    async merge(actor, id, dto) {
        if (dto.sourceId === id)
            throw new common_1.BadRequestException('Choose a different order to merge');
        await this.prisma.$transaction(async (tx) => {
            const [first, second] = [id, dto.sourceId].sort();
            await this.lock(tx, actor, first);
            await this.lock(tx, actor, second);
            const target = await tx.restaurantOrder.findUniqueOrThrow({ where: { id } });
            const source = await tx.restaurantOrder.findUniqueOrThrow({ where: { id: dto.sourceId } });
            if (target.status !== 'OPEN' || source.status !== 'OPEN')
                throw new common_1.BadRequestException('Both orders must be open');
            if (target.version !== dto.version)
                throw new common_1.ConflictException(CONCURRENCY);
            if (target.posOrderId || source.posOrderId || target.paymentKey || source.paymentKey)
                throw new common_1.BadRequestException('Payment has started on one of the orders; they cannot be merged');
            if (target.registerId !== source.registerId)
                throw new common_1.BadRequestException('The orders belong to different registers');
            const count = await tx.restaurantOrderLine.count({ where: { orderId: id } });
            const moved = await tx.restaurantOrderLine.findMany({ where: { orderId: dto.sourceId }, orderBy: { sequence: 'asc' }, select: { id: true } });
            for (const [i, l] of moved.entries())
                await tx.restaurantOrderLine.update({ where: { id: l.id }, data: { orderId: id, sequence: count + i + 1 } });
            await tx.kitchenTicket.updateMany({ where: { orderId: dto.sourceId }, data: { orderId: id } });
            await tx.restaurantOrder.update({ where: { id: dto.sourceId }, data: { status: 'CANCELLED', cancelReason: `Merged into ${target.orderNumber}`, version: { increment: 1 } } });
            await this.releaseTable(tx, actor, dto.sourceId);
            await tx.restaurantOrder.update({ where: { id }, data: { guestCount: target.guestCount + source.guestCount, version: { increment: 1 } } });
        }, module_support_1.TX);
        await this.log(actor, 'restaurant.order.merged', id, { sourceId: dto.sourceId });
        return this.get(actor, id);
    }
    async forPosOrder(actor, posOrderId) {
        const o = await this.prisma.restaurantOrder.findFirst({ where: { posOrderId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true, orderNumber: true, _count: { select: { tickets: true } } } });
        return { orderId: o?.id ?? null, orderNumber: o?.orderNumber ?? null, ticketCount: o?._count.tickets ?? 0 };
    }
    async lock(tx, actor, id) {
        const rows = await tx.$queryRaw `
      SELECT id FROM mod_restaurant_orders WHERE id = ${id} AND "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId} FOR UPDATE`;
        if (rows.length === 0)
            throw new common_1.NotFoundException('Restaurant order not found');
        return tx.restaurantOrder.findUniqueOrThrow({ where: { id } });
    }
    async log(actor, action, entityId, payload, entity = 'RestaurantOrder') {
        await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity, entityId, payload });
    }
};
exports.RestaurantService = RestaurantService;
exports.RestaurantService = RestaurantService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        price_resolver_service_1.PriceResolverService,
        pos_orders_service_1.PosOrdersService])
], RestaurantService);
//# sourceMappingURL=restaurant.service.js.map