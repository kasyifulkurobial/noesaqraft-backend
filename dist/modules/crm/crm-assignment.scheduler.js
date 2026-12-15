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
var CrmAssignmentScheduler_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.CrmAssignmentScheduler = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const crm_service_1 = require("./crm.service");
let CrmAssignmentScheduler = CrmAssignmentScheduler_1 = class CrmAssignmentScheduler {
    prisma;
    crm;
    logger = new common_1.Logger(CrmAssignmentScheduler_1.name);
    timer;
    running = false;
    constructor(prisma, crm) {
        this.prisma = prisma;
        this.crm = crm;
    }
    onModuleInit() {
        const minutes = Number(process.env.CRM_ASSIGNMENT_INTERVAL_MINUTES ?? 360);
        if (!(minutes > 0))
            return;
        this.timer = setInterval(() => void this.runOnce(), Math.max(1_000, minutes * 60_000));
        this.timer.unref();
    }
    onModuleDestroy() {
        if (this.timer)
            clearInterval(this.timer);
    }
    async runOnce() {
        if (this.running)
            return 0;
        this.running = true;
        let assigned = 0;
        try {
            const scopes = await this.prisma.salesTeam.findMany({
                where: { isActive: true, assignmentEnabled: true },
                distinct: ['tenantId', 'companyId'],
                select: { tenantId: true, companyId: true },
            });
            for (const scope of scopes) {
                const setting = await this.prisma.crmSetting.findUnique({ where: { companyId: scope.companyId }, select: { scheduledAssignmentEnabled: true } });
                if (setting && !setting.scheduledAssignmentEnabled)
                    continue;
                try {
                    const result = await this.crm.autoAssignLeads(scope.tenantId, scope.companyId);
                    assigned += result.totalAssigned;
                }
                catch (err) {
                    this.logger.debug(`Lead assignment skipped for company ${scope.companyId}: ${err instanceof Error ? err.message : String(err)}`);
                }
            }
            if (assigned > 0)
                this.logger.log(`Scheduled lead assignment: ${assigned} lead(s) assigned`);
        }
        finally {
            this.running = false;
        }
        return assigned;
    }
};
exports.CrmAssignmentScheduler = CrmAssignmentScheduler;
exports.CrmAssignmentScheduler = CrmAssignmentScheduler = CrmAssignmentScheduler_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        crm_service_1.CrmService])
], CrmAssignmentScheduler);
//# sourceMappingURL=crm-assignment.scheduler.js.map