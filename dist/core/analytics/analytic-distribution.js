"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readDistribution = readDistribution;
exports.validateDistribution = validateDistribution;
exports.distributionJson = distributionJson;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
function readDistribution(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return null;
    const out = {};
    for (const [k, v] of Object.entries(value))
        if (typeof v === 'number' && v > 0)
            out[k] = v;
    return Object.keys(out).length ? out : null;
}
async function validateDistribution(db, tenantId, companyId, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
        return null;
    const entries = Object.entries(input).filter(([, v]) => v !== null && v !== undefined);
    if (entries.length === 0)
        return null;
    for (const [, pct] of entries) {
        if (typeof pct !== 'number' || !Number.isFinite(pct) || pct <= 0 || pct > 100) {
            throw new common_1.BadRequestException('Analytic percentages must be between 0 and 100');
        }
    }
    const accounts = await db.analyticAccount.findMany({
        where: { id: { in: entries.map(([id]) => id) }, tenantId, companyId, isActive: true },
        select: { id: true, planId: true },
    });
    if (accounts.length !== entries.length) {
        throw new common_1.BadRequestException('An analytic account is missing, inactive, or belongs to another company');
    }
    const perPlan = new Map();
    for (const a of accounts)
        perPlan.set(a.planId, (perPlan.get(a.planId) ?? 0) + input[a.id]);
    for (const total of perPlan.values()) {
        if (total > 100.0001)
            throw new common_1.BadRequestException('The analytic percentages of one plan cannot exceed 100');
    }
    return Object.fromEntries(entries.map(([id, pct]) => [id, Math.round(pct * 100) / 100]));
}
function distributionJson(d) {
    return d ?? client_1.Prisma.DbNull;
}
//# sourceMappingURL=analytic-distribution.js.map