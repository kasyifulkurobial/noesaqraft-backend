"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.companyUsers = companyUsers;
exports.assertCompanyUser = assertCompanyUser;
const common_1 = require("@nestjs/common");
async function companyUsers(prisma, tenantId, companyId) {
    const rows = await prisma.membership.findMany({
        where: { tenantId, companyId, isActive: true, user: { isActive: true } },
        select: { user: { select: { id: true, fullName: true } } },
        orderBy: { user: { fullName: 'asc' } },
    });
    return rows.map((r) => ({ id: r.user.id, fullName: r.user.fullName }));
}
async function assertCompanyUser(prisma, tenantId, companyId, userId, label = 'User') {
    if (!userId)
        return;
    const found = await prisma.membership.findFirst({ where: { tenantId, companyId, userId, isActive: true, user: { isActive: true } }, select: { id: true } });
    if (!found)
        throw new common_1.BadRequestException(`${label} must be an active user of this company`);
}
//# sourceMappingURL=company-users.js.map