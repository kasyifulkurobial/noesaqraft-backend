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
exports.AnalyticsService = void 0;
const common_1 = require("@nestjs/common");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const entitlements_service_1 = require("../../core/licensing/entitlements.service");
const utc_timestamp_1 = require("../../common/sql/utc-timestamp");
const MONTHS = 6;
const WIB_OFFSET_MS = 7 * 3_600_000;
function wibMonthStart(now, offset) {
    const wib = new Date(now + WIB_OFFSET_MS);
    return new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth() + offset, 1) - WIB_OFFSET_MS);
}
function monthKey(d) {
    const wib = new Date(d.getTime() + WIB_OFFSET_MS);
    return `${wib.getUTCFullYear()}-${String(wib.getUTCMonth() + 1).padStart(2, '0')}`;
}
const round2 = (n) => Math.round(n * 100) / 100;
let AnalyticsService = class AnalyticsService {
    prisma;
    entitlements;
    constructor(prisma, entitlements) {
        this.prisma = prisma;
        this.entitlements = entitlements;
    }
    async monthly(actor) {
        const now = Date.now();
        const start = wibMonthStart(now, -(MONTHS - 1));
        const rows = await this.prisma.$queryRaw `
      SELECT to_char(date_trunc('month', "confirmedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Jakarta'), 'YYYY-MM') AS month,
             SUM("totalAmount" - "taxTotal")::text AS revenue, COUNT(*)::int AS orders
      FROM mod_sales_orders
      WHERE "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId} AND status = 'CONFIRMED'
        AND "confirmedAt" >= ${(0, utc_timestamp_1.utcTimestamp)(start)}
      GROUP BY 1`;
        const byMonth = new Map(rows.map((r) => [r.month, r]));
        return Array.from({ length: MONTHS }, (_, i) => {
            const key = monthKey(wibMonthStart(now, i - (MONTHS - 1)));
            const r = byMonth.get(key);
            return { month: key, revenue: r ? round2(Number(r.revenue)) : 0, orders: r?.orders ?? 0 };
        });
    }
    async overview(actor) {
        await this.entitlements.assertModuleEntitlement('analytics');
        const [months, company, top] = await Promise.all([
            this.monthly(actor),
            this.prisma.company.findFirst({ where: { id: actor.companyId, tenantId: actor.tenantId }, select: { currency: true } }),
            this.prisma.$queryRaw `
        SELECT "customerNameSnapshot" AS name, SUM("totalAmount" - "taxTotal")::text AS revenue, COUNT(*)::int AS orders
        FROM mod_sales_orders
        WHERE "tenantId" = ${actor.tenantId} AND "companyId" = ${actor.companyId} AND status = 'CONFIRMED'
          AND "confirmedAt" >= ${(0, utc_timestamp_1.utcTimestamp)(wibMonthStart(Date.now(), -(MONTHS - 1)))}
        GROUP BY 1
        ORDER BY SUM("totalAmount" - "taxTotal") DESC
        LIMIT 5`,
        ]);
        const totalRevenue = round2(months.reduce((a, m) => a + m.revenue, 0));
        const totalOrders = months.reduce((a, m) => a + m.orders, 0);
        const last = months[MONTHS - 2];
        const prev = months[MONTHS - 3];
        return {
            currency: company?.currency ?? 'IDR',
            months,
            totalRevenue,
            totalOrders,
            averageOrderValue: totalOrders ? round2(totalRevenue / totalOrders) : 0,
            lastMonthChangePct: prev.revenue > 0 ? round2(((last.revenue - prev.revenue) / prev.revenue) * 100) : null,
            topCustomers: top.map((t) => ({ name: t.name, revenue: round2(Number(t.revenue)), orders: t.orders })),
        };
    }
    async forecast(actor) {
        await this.entitlements.assertModuleEntitlement('analytics');
        await this.entitlements.assertFeatureEntitlement(core_manifest_1.LICENSED_FEATURES.ANALYTICS_FORECASTS);
        const basis = await this.monthly(actor);
        if (basis.filter((m) => m.orders > 0).length < 3)
            return { method: 'LINEAR_TREND', basis, projection: [], insufficientData: true };
        const n = basis.length;
        const meanX = (n - 1) / 2;
        const meanY = basis.reduce((a, m) => a + m.revenue, 0) / n;
        let num = 0;
        let den = 0;
        basis.forEach((m, x) => {
            num += (x - meanX) * (m.revenue - meanY);
            den += (x - meanX) ** 2;
        });
        const slope = num / den;
        const now = Date.now();
        const projection = [1, 2, 3].map((k) => ({
            month: monthKey(wibMonthStart(now, k)),
            revenue: round2(Math.max(0, meanY + slope * (n - 1 + k - meanX))),
        }));
        return { method: 'LINEAR_TREND', basis, projection, insufficientData: false };
    }
};
exports.AnalyticsService = AnalyticsService;
exports.AnalyticsService = AnalyticsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        entitlements_service_1.EntitlementsService])
], AnalyticsService);
//# sourceMappingURL=analytics.service.js.map