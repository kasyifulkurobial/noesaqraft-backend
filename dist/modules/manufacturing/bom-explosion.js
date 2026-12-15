"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_KIT_EXPANSION = void 0;
exports.explodeKits = explodeKits;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const MAX_DEPTH = 5;
exports.MAX_KIT_EXPANSION = 20_000;
function merge(lines) {
    const out = new Map();
    for (const l of lines) {
        const key = `${l.componentId}|${l.uomId}`;
        const seen = out.get(key);
        out.set(key, seen ? { ...seen, quantity: seen.quantity.add(l.quantity) } : l);
    }
    return Array.from(out.values());
}
async function explodeKits(db, tenantId, companyId, lines, depth = 0, budget = { left: exports.MAX_KIT_EXPANSION }) {
    if (depth > MAX_DEPTH)
        throw new common_1.BadRequestException('A kit contains itself, directly or through other kits');
    lines = merge(lines);
    const ids = Array.from(new Set(lines.map((l) => l.componentId)));
    const kits = await db.mrpBom.findMany({
        where: { tenantId, companyId, isActive: true, type: 'PHANTOM', productId: { in: ids } },
        orderBy: { createdAt: 'desc' },
        include: { lines: { orderBy: { sequence: 'asc' } }, uom: { select: { conversionFactor: true } } },
    });
    if (kits.length === 0)
        return merge(lines);
    const kitOf = new Map();
    for (const k of kits)
        if (!kitOf.has(k.productId))
            kitOf.set(k.productId, k);
    const uoms = await db.uom.findMany({ where: { id: { in: lines.map((l) => l.uomId) } }, select: { id: true, conversionFactor: true } });
    const plain = [];
    const inner = new Map();
    for (const l of lines) {
        const kit = kitOf.get(l.componentId);
        if (!kit) {
            plain.push(l);
            continue;
        }
        const factor = uoms.find((u) => u.id === l.uomId)?.conversionFactor ?? kit.uom.conversionFactor;
        const runs = l.quantity.mul(factor).div(kit.uom.conversionFactor).div(kit.quantity);
        budget.left -= kit.lines.length;
        if (budget.left < 0)
            throw new common_1.BadRequestException('The kits of this bill of materials expand into too many lines (nested kits are too wide)');
        for (const kl of kit.lines) {
            const add = kl.quantity.mul(runs).toDecimalPlaces(4, client_1.Prisma.Decimal.ROUND_HALF_UP);
            const key = `${kl.componentId}|${kl.uomId}`;
            const seen = inner.get(key);
            inner.set(key, seen ? { ...seen, quantity: seen.quantity.add(add) } : { componentId: kl.componentId, quantity: add, uomId: kl.uomId });
        }
    }
    const expanded = inner.size ? await explodeKits(db, tenantId, companyId, Array.from(inner.values()), depth + 1, budget) : [];
    return merge([...plain, ...expanded]);
}
//# sourceMappingURL=bom-explosion.js.map