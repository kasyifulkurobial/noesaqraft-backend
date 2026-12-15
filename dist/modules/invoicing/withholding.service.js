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
exports.WithholdingService = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const invoicing_constants_1 = require("./invoicing.constants");
const invoicing_repository_1 = require("./invoicing.repository");
const TZ = 'Asia/Jakarta';
const localDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
let WithholdingService = class WithholdingService {
    prisma;
    audit;
    constructor(prisma, audit) {
        this.prisma = prisma;
        this.audit = audit;
    }
    async list(actor, q) {
        const where = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            ...(q.direction ? { direction: q.direction } : {}),
            ...(q.taxType ? { taxType: q.taxType } : {}),
            ...(q.status ? { status: q.status } : {}),
            ...(q.reportedPeriod ? { reportedPeriod: q.reportedPeriod } : {}),
            ...(q.from || q.to ? { certificateDate: this.dateFilter(q.from, q.to) } : {}),
            ...(q.search
                ? {
                    OR: [
                        { certificateNumber: { contains: q.search, mode: 'insensitive' } },
                        { partnerNameSnapshot: { contains: q.search, mode: 'insensitive' } },
                        { partnerTaxIdSnapshot: { contains: q.search, mode: 'insensitive' } },
                        { ntpn: { contains: q.search, mode: 'insensitive' } },
                        { invoice: { documentNumber: { contains: q.search, mode: 'insensitive' } } },
                    ],
                }
                : {}),
        };
        const rows = await this.prisma.withholdingCertificate.findMany({
            where,
            include: { invoice: { select: { documentNumber: true, documentType: true } } },
            orderBy: [{ certificateDate: 'desc' }, { createdAt: 'desc' }],
        });
        return rows.map((r) => (0, invoicing_repository_1.toWithholdingCertificateDto)(r, r.invoice.documentNumber, r.invoice.documentType));
    }
    async update(actor, id, dto) {
        const existing = await this.prisma.withholdingCertificate.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { invoice: { select: { documentNumber: true, documentType: true } } },
        });
        if (!existing)
            throw new common_1.NotFoundException('Withholding certificate (Bukti Potong) not found');
        if (existing.status === 'CANCELLED') {
            throw new common_1.BadRequestException('A cancelled withholding certificate cannot be edited');
        }
        const rank = { POSTED: 0, SETTLED: 1, REPORTED: 2 };
        if (dto.status && (rank[dto.status] ?? 0) < (rank[existing.status] ?? 0)) {
            throw new common_1.BadRequestException(`A ${existing.status.toLowerCase()} withholding certificate cannot go back to ${dto.status.toLowerCase()}`);
        }
        if (existing.status !== 'POSTED' && ((dto.ntpn !== undefined && !dto.ntpn) || (dto.settledAt !== undefined && !dto.settledAt))) {
            throw new common_1.BadRequestException('The NTPN and the settlement date of a settled or reported certificate cannot be cleared');
        }
        if (existing.taxAmount.lt(0) && (dto.ntpn || dto.status === 'SETTLED' || dto.settledAt)) {
            throw new common_1.BadRequestException('A correction certificate has no payment: record the NTPN on the original certificate');
        }
        const ntpn = dto.ntpn !== undefined ? (dto.ntpn ? dto.ntpn.trim().toUpperCase() : null) : existing.ntpn;
        const settledAt = dto.settledAt !== undefined
            ? dto.settledAt
                ? new Date(dto.settledAt)
                : null
            : ntpn && !existing.settledAt
                ? new Date()
                : existing.settledAt;
        let status = dto.status ?? existing.status;
        if ((dto.status === undefined || dto.status === existing.status) && ntpn && existing.status === 'POSTED') {
            status = 'SETTLED';
        }
        const written = await this.prisma.withholdingCertificate.updateMany({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId, status: existing.status },
            data: {
                certificateNumber: dto.certificateNumber?.trim(),
                certificateDate: dto.certificateDate ? new Date(dto.certificateDate) : undefined,
                ntpn,
                settledAt,
                reportedPeriod: dto.reportedPeriod !== undefined ? dto.reportedPeriod || null : undefined,
                status,
                notes: dto.notes !== undefined ? dto.notes?.trim() || null : undefined,
            },
        });
        if (written.count === 0)
            throw new common_1.ConflictException('This withholding certificate was changed or cancelled by someone else. Reload and try again');
        const updated = await this.prisma.withholdingCertificate.findFirstOrThrow({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { invoice: { select: { documentNumber: true, documentType: true } } },
        });
        await this.audit.log({
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            userId: actor.userId,
            action: 'WITHHOLDING_CERTIFICATE_UPDATED',
            entity: 'WithholdingCertificate',
            entityId: id,
            payload: { certificateNumber: updated.certificateNumber, updatedFields: (0, audit_service_1.providedFields)(dto) },
        });
        return (0, invoicing_repository_1.toWithholdingCertificateDto)(updated, updated.invoice.documentNumber, updated.invoice.documentType);
    }
    async summary(actor, from, to) {
        const range = this.range(from, to);
        const [invoices, certificates] = await Promise.all([
            this.prisma.invoice.findMany({
                where: {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    status: 'POSTED',
                    taxTotal: { gt: 0 },
                    invoiceDate: { gte: range.start, lt: range.end },
                },
                select: { documentType: true, taxTotal: true },
            }),
            this.prisma.withholdingCertificate.findMany({
                where: {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    status: { not: 'CANCELLED' },
                    certificateDate: { gte: range.start, lt: range.end },
                },
                orderBy: [{ direction: 'asc' }, { taxType: 'asc' }, { taxObjectCode: 'asc' }],
            }),
        ]);
        let ppnOutput = invoicing_constants_1.ZERO;
        let ppnInput = invoicing_constants_1.ZERO;
        for (const inv of invoices) {
            if (inv.documentType === 'CUSTOMER_INVOICE')
                ppnOutput = ppnOutput.add(inv.taxTotal);
            else if (inv.documentType === 'CUSTOMER_CREDIT_NOTE')
                ppnOutput = ppnOutput.sub(inv.taxTotal);
            else if (inv.documentType === 'VENDOR_BILL')
                ppnInput = ppnInput.add(inv.taxTotal);
            else if (inv.documentType === 'VENDOR_CREDIT_NOTE')
                ppnInput = ppnInput.sub(inv.taxTotal);
        }
        const rowMap = new Map();
        for (const c of certificates) {
            const key = `${c.direction}|${c.taxType}|${c.taxObjectCode}`;
            const isSettled = c.status === 'SETTLED' || c.status === 'REPORTED' || Boolean(c.ntpn);
            const existing = rowMap.get(key);
            if (existing) {
                existing.certificateCount += 1;
                existing.grossAmount = existing.grossAmount.add(c.grossAmount);
                existing.taxAmount = existing.taxAmount.add(c.taxAmount);
                if (isSettled)
                    existing.settledAmount = existing.settledAmount.add(c.taxAmount);
                else
                    existing.unsettledAmount = existing.unsettledAmount.add(c.taxAmount);
            }
            else {
                rowMap.set(key, {
                    taxType: c.taxType,
                    taxObjectCode: c.taxObjectCode,
                    taxName: c.taxNameSnapshot,
                    direction: c.direction,
                    certificateCount: 1,
                    grossAmount: c.grossAmount,
                    taxAmount: c.taxAmount,
                    settledAmount: isSettled ? c.taxAmount : invoicing_constants_1.ZERO,
                    unsettledAmount: isSettled ? invoicing_constants_1.ZERO : c.taxAmount,
                });
            }
        }
        const creditNotes = await this.prisma.invoice.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                status: 'POSTED',
                documentType: { in: ['CUSTOMER_CREDIT_NOTE', 'VENDOR_CREDIT_NOTE'] },
                invoiceDate: { gte: range.start, lt: range.end },
                lines: { some: { withholdingTaxAmount: { gt: 0 } } },
                withholdingCertificates: { none: {} },
            },
            include: { lines: { where: { withholdingTaxAmount: { gt: 0 } } } },
        });
        let outboundCredited = invoicing_constants_1.ZERO;
        let inboundCredited = invoicing_constants_1.ZERO;
        for (const cn of creditNotes) {
            const direction = cn.documentType === 'VENDOR_CREDIT_NOTE' ? 'OUTBOUND_VENDOR' : 'INBOUND_CUSTOMER';
            for (const line of cn.lines) {
                if (!line.withholdingTaxType)
                    continue;
                const objectCode = line.withholdingTaxObjectCode ?? '24-104-01';
                const key = `${direction}|${line.withholdingTaxType}|${objectCode}`;
                const row = rowMap.get(key) ?? {
                    taxType: line.withholdingTaxType,
                    taxObjectCode: objectCode,
                    taxName: line.withholdingTaxNameSnapshot ?? line.withholdingTaxType,
                    direction,
                    certificateCount: 0,
                    grossAmount: invoicing_constants_1.ZERO,
                    taxAmount: invoicing_constants_1.ZERO,
                    settledAmount: invoicing_constants_1.ZERO,
                    unsettledAmount: invoicing_constants_1.ZERO,
                };
                row.grossAmount = row.grossAmount.sub((0, invoicing_constants_1.lineUntaxed)(line));
                row.taxAmount = row.taxAmount.sub(line.withholdingTaxAmount);
                row.unsettledAmount = row.unsettledAmount.sub(line.withholdingTaxAmount);
                rowMap.set(key, row);
                if (direction === 'OUTBOUND_VENDOR')
                    outboundCredited = outboundCredited.add(line.withholdingTaxAmount);
                else
                    inboundCredited = inboundCredited.add(line.withholdingTaxAmount);
            }
        }
        const withholdingRows = Array.from(rowMap.values()).map((r) => ({
            taxType: r.taxType,
            taxObjectCode: r.taxObjectCode,
            taxName: r.taxName,
            direction: r.direction,
            certificateCount: r.certificateCount,
            grossAmount: r.grossAmount.toFixed(2),
            taxAmount: r.taxAmount.toFixed(2),
            settledAmount: r.settledAmount.toFixed(2),
            unsettledAmount: r.unsettledAmount.toFixed(2),
        }));
        const outboundWithholdingTotal = (0, invoicing_constants_1.sum)(certificates.filter((c) => c.direction === 'OUTBOUND_VENDOR').map((c) => c.taxAmount)).sub(outboundCredited);
        const inboundWithholdingTotal = (0, invoicing_constants_1.sum)(certificates.filter((c) => c.direction === 'INBOUND_CUSTOMER').map((c) => c.taxAmount)).sub(inboundCredited);
        return {
            from: range.from,
            to: range.to,
            ppnOutputTotal: ppnOutput.toFixed(2),
            ppnInputTotal: ppnInput.toFixed(2),
            ppnNetPayable: ppnOutput.sub(ppnInput).toFixed(2),
            withholdingRows,
            outboundWithholdingTotal: outboundWithholdingTotal.toFixed(2),
            inboundWithholdingTotal: inboundWithholdingTotal.toFixed(2),
        };
    }
    dateFilter(from, to) {
        const filter = {};
        if (from)
            filter.gte = new Date(`${from}T00:00:00+07:00`);
        if (to)
            filter.lt = new Date(new Date(`${to}T00:00:00+07:00`).getTime() + 86_400_000);
        return filter;
    }
    range(from, to) {
        const valid = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined);
        const today = localDate(new Date());
        const f = valid(from) ?? `${today.slice(0, 7)}-01`;
        const t = valid(to) ?? today;
        if (t < f)
            throw new common_1.BadRequestException('The end date cannot be before the start date');
        const start = new Date(`${f}T00:00:00+07:00`);
        const end = new Date(new Date(`${t}T00:00:00+07:00`).getTime() + 86_400_000);
        return { from: f, to: t, start, end };
    }
};
exports.WithholdingService = WithholdingService;
exports.WithholdingService = WithholdingService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService])
], WithholdingService);
//# sourceMappingURL=withholding.service.js.map