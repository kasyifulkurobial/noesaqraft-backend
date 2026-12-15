"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.assertOwned = assertOwned;
const common_1 = require("@nestjs/common");
const COMPANY_OWNED = {
    tag: 'tag',
    utmCampaign: 'campaign',
    utmMedium: 'medium',
    utmSource: 'source',
    crmLostReason: 'lost reason',
    crmStage: 'stage',
    salesTeam: 'sales team',
    priceList: 'price list',
    paymentTerm: 'payment term',
    quotationTemplate: 'quotation template',
    activityType: 'activity type',
    subscriptionPlan: 'subscription plan',
    warehouse: 'warehouse',
    contact: 'contact',
};
async function assertOwned(db, scope, refs) {
    for (const [model, given] of Object.entries(refs)) {
        const ids = Array.from(new Set((given ?? []).filter((v) => typeof v === 'string' && v.length > 0)));
        if (ids.length === 0)
            continue;
        const found = model === 'user'
            ? await db.membership.count({ where: { userId: { in: ids }, tenantId: scope.tenantId, companyId: scope.companyId, isActive: true } })
            : await db[model].count({
                where: { id: { in: ids }, tenantId: scope.tenantId, companyId: scope.companyId },
            });
        if (found !== ids.length) {
            const label = model === 'user' ? 'user' : COMPANY_OWNED[model];
            throw new common_1.BadRequestException(`The selected ${label} was not found in the active company`);
        }
    }
}
//# sourceMappingURL=ownership.js.map