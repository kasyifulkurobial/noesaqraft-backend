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
exports.CrmConfigService = void 0;
exports.addDelay = addDelay;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const ownership_1 = require("../../core/commercial/ownership");
const crm_service_1 = require("./crm.service");
const planInclude = {
    templates: {
        orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
        include: {
            activityType: { select: { name: true } },
            responsibleUser: { select: { fullName: true } },
        },
    },
};
function addMonthsUtc(date, months) {
    const d = new Date(date.getTime());
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + months);
    const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, lastDay));
    return d;
}
function addDelay(base, count, unit) {
    if (unit === 'MONTHS')
        return addMonthsUtc(base, count);
    const d = new Date(base.getTime());
    d.setUTCDate(d.getUTCDate() + count * (unit === 'WEEKS' ? 7 : 1));
    return d;
}
let CrmConfigService = class CrmConfigService {
    prisma;
    audit;
    crm;
    constructor(prisma, audit, crm) {
        this.prisma = prisma;
        this.audit = audit;
        this.crm = crm;
    }
    paging(q) {
        const page = Math.max(1, q.page || 1);
        const limit = Math.min(100, Math.max(1, q.limit || 20));
        return { page, limit, skip: (page - 1) * limit };
    }
    async assertUniqueName(model, tenantId, companyId, name, excludeId) {
        const delegate = this.prisma[model];
        const clash = await delegate.findFirst({
            where: { tenantId, companyId, name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { NOT: { id: excludeId } } : {}) },
            select: { id: true },
        });
        if (clash)
            throw new common_1.ConflictException(`A plan named "${name}" already exists`);
    }
    toRecurringDto(p) {
        return {
            id: p.id,
            companyId: p.companyId,
            name: p.name,
            numberOfMonths: p.numberOfMonths,
            sequence: p.sequence,
            isActive: p.isActive,
            version: p.version,
            createdAt: p.createdAt.toISOString(),
            updatedAt: p.updatedAt.toISOString(),
        };
    }
    async listRecurringPlans(tenantId, companyId, q) {
        await this.crm.assertModuleActive(tenantId);
        const { page, limit, skip } = this.paging(q);
        const where = {
            tenantId,
            companyId,
            ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
            ...(q.search?.trim() ? { name: { contains: q.search.trim(), mode: 'insensitive' } } : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.crmRecurringPlan.count({ where }),
            this.prisma.crmRecurringPlan.findMany({ where, orderBy: [{ sequence: 'asc' }, { name: 'asc' }], skip, take: limit }),
        ]);
        return { data: rows.map((r) => this.toRecurringDto(r)), meta: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 } };
    }
    async createRecurringPlan(tenantId, companyId, userId, dto) {
        await this.crm.assertModuleActive(tenantId);
        const name = dto.name.trim();
        if (!name)
            throw new common_1.BadRequestException('Name is required');
        await this.assertUniqueName('crmRecurringPlan', tenantId, companyId, name);
        const created = await this.prisma.crmRecurringPlan.create({
            data: {
                tenantId, companyId, name,
                numberOfMonths: dto.numberOfMonths,
                sequence: dto.sequence ?? 10,
                isActive: dto.isActive ?? true,
                createdById: userId,
                updatedById: userId,
            },
        });
        await this.audit.log({ tenantId, companyId, userId, action: 'CRM_RECURRING_PLAN_CREATED', entity: 'CrmRecurringPlan', entityId: created.id, payload: { name, numberOfMonths: created.numberOfMonths } });
        return this.toRecurringDto(created);
    }
    async updateRecurringPlan(tenantId, companyId, userId, id, dto) {
        await this.crm.assertModuleActive(tenantId);
        const existing = await this.prisma.crmRecurringPlan.findFirst({ where: { id, tenantId, companyId } });
        if (!existing)
            throw new common_1.NotFoundException('Recurring plan not found');
        const name = dto.name?.trim();
        if (dto.name !== undefined && !name)
            throw new common_1.BadRequestException('Name is required');
        if (name && name.toLowerCase() !== existing.name.toLowerCase())
            await this.assertUniqueName('crmRecurringPlan', tenantId, companyId, name, id);
        const updated = await this.prisma.crmRecurringPlan.update({
            where: { id },
            data: {
                ...(name ? { name } : {}),
                ...(dto.numberOfMonths !== undefined ? { numberOfMonths: dto.numberOfMonths } : {}),
                ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
                ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
                updatedById: userId,
                version: { increment: 1 },
            },
        });
        await this.audit.log({ tenantId, companyId, userId, action: 'CRM_RECURRING_PLAN_UPDATED', entity: 'CrmRecurringPlan', entityId: id, payload: { name: updated.name, changed: Object.keys(dto) } });
        return this.toRecurringDto(updated);
    }
    async deleteRecurringPlan(tenantId, companyId, userId, id) {
        await this.crm.assertModuleActive(tenantId);
        const existing = await this.prisma.crmRecurringPlan.findFirst({ where: { id, tenantId, companyId } });
        if (!existing)
            throw new common_1.NotFoundException('Recurring plan not found');
        await this.prisma.crmRecurringPlan.delete({ where: { id } });
        await this.audit.log({ tenantId, companyId, userId, action: 'CRM_RECURRING_PLAN_DELETED', entity: 'CrmRecurringPlan', entityId: id, payload: { name: existing.name } });
        return { success: true };
    }
    toPlanDto(p) {
        return {
            id: p.id,
            companyId: p.companyId,
            name: p.name,
            isActive: p.isActive,
            version: p.version,
            templates: p.templates.map((t) => ({
                id: t.id,
                sequence: t.sequence,
                activityTypeId: t.activityTypeId,
                activityTypeName: t.activityType.name,
                summary: t.summary,
                note: t.note,
                responsibleType: t.responsibleType,
                responsibleUserId: t.responsibleUserId,
                responsibleUserName: t.responsibleUser?.fullName ?? null,
                delayCount: t.delayCount,
                delayUnit: t.delayUnit,
                delayFrom: t.delayFrom,
            })),
            createdAt: p.createdAt.toISOString(),
            updatedAt: p.updatedAt.toISOString(),
        };
    }
    async listActivityPlans(tenantId, companyId, q) {
        await this.crm.assertModuleActive(tenantId);
        const { page, limit, skip } = this.paging(q);
        const where = {
            tenantId,
            companyId,
            ...(q.isActive !== undefined ? { isActive: q.isActive } : {}),
            ...(q.search?.trim() ? { name: { contains: q.search.trim(), mode: 'insensitive' } } : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.crmActivityPlan.count({ where }),
            this.prisma.crmActivityPlan.findMany({ where, include: planInclude, orderBy: { name: 'asc' }, skip, take: limit }),
        ]);
        return { data: rows.map((r) => this.toPlanDto(r)), meta: { total, page, limit, totalPages: Math.ceil(total / limit) || 1 } };
    }
    async getActivityPlan(tenantId, companyId, id) {
        await this.crm.assertModuleActive(tenantId);
        const plan = await this.prisma.crmActivityPlan.findFirst({ where: { id, tenantId, companyId }, include: planInclude });
        if (!plan)
            throw new common_1.NotFoundException('Activity plan not found');
        return this.toPlanDto(plan);
    }
    async validateTemplates(tenantId, companyId, templates) {
        const scope = { tenantId, companyId };
        templates.forEach((t, i) => {
            const type = t.responsibleType ?? 'SALESPERSON';
            if (type === 'OTHER' && !t.responsibleUserId) {
                throw new common_1.BadRequestException(`Template ${i + 1}: choose the responsible user, or set the responsible to the salesperson`);
            }
        });
        await (0, ownership_1.assertOwned)(this.prisma, scope, {
            activityType: templates.map((t) => t.activityTypeId),
            user: templates.filter((t) => (t.responsibleType ?? 'SALESPERSON') === 'OTHER').map((t) => t.responsibleUserId),
        });
        const typeIds = Array.from(new Set(templates.map((t) => t.activityTypeId)));
        if (typeIds.length) {
            const inactive = await this.prisma.activityType.count({ where: { id: { in: typeIds }, isActive: false } });
            if (inactive > 0)
                throw new common_1.BadRequestException('An archived activity type cannot be used in a plan');
        }
    }
    templateRows(tenantId, companyId, templates) {
        return templates.map((t, i) => {
            const responsibleType = t.responsibleType ?? 'SALESPERSON';
            return {
                tenantId,
                companyId,
                sequence: t.sequence ?? (i + 1) * 10,
                activityTypeId: t.activityTypeId,
                summary: t.summary?.trim() || null,
                note: t.note?.trim() || null,
                responsibleType,
                responsibleUserId: responsibleType === 'OTHER' ? t.responsibleUserId ?? null : null,
                delayCount: t.delayCount ?? 0,
                delayUnit: t.delayUnit ?? 'DAYS',
                delayFrom: t.delayFrom ?? 'PLAN_DATE',
            };
        });
    }
    async createActivityPlan(tenantId, companyId, userId, dto) {
        await this.crm.assertModuleActive(tenantId);
        const name = dto.name.trim();
        if (!name)
            throw new common_1.BadRequestException('Name is required');
        await this.assertUniqueName('crmActivityPlan', tenantId, companyId, name);
        const templates = dto.templates ?? [];
        await this.validateTemplates(tenantId, companyId, templates);
        const id = await this.prisma.$transaction(async (tx) => {
            const plan = await tx.crmActivityPlan.create({
                data: { tenantId, companyId, name, isActive: dto.isActive ?? true, createdById: userId, updatedById: userId },
            });
            if (templates.length)
                await tx.crmActivityPlanTemplate.createMany({ data: this.templateRows(tenantId, companyId, templates).map((r) => ({ ...r, planId: plan.id })) });
            return plan.id;
        });
        await this.audit.log({ tenantId, companyId, userId, action: 'CRM_ACTIVITY_PLAN_CREATED', entity: 'CrmActivityPlan', entityId: id, payload: { name, templates: templates.length } });
        return this.getActivityPlan(tenantId, companyId, id);
    }
    async updateActivityPlan(tenantId, companyId, userId, id, dto) {
        await this.crm.assertModuleActive(tenantId);
        const existing = await this.prisma.crmActivityPlan.findFirst({ where: { id, tenantId, companyId } });
        if (!existing)
            throw new common_1.NotFoundException('Activity plan not found');
        const name = dto.name?.trim();
        if (dto.name !== undefined && !name)
            throw new common_1.BadRequestException('Name is required');
        if (name && name.toLowerCase() !== existing.name.toLowerCase())
            await this.assertUniqueName('crmActivityPlan', tenantId, companyId, name, id);
        if (dto.templates)
            await this.validateTemplates(tenantId, companyId, dto.templates);
        await this.prisma.$transaction(async (tx) => {
            await tx.crmActivityPlan.update({
                where: { id },
                data: {
                    ...(name ? { name } : {}),
                    ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
                    updatedById: userId,
                    version: { increment: 1 },
                },
            });
            if (dto.templates) {
                await tx.crmActivityPlanTemplate.deleteMany({ where: { planId: id } });
                if (dto.templates.length)
                    await tx.crmActivityPlanTemplate.createMany({ data: this.templateRows(tenantId, companyId, dto.templates).map((r) => ({ ...r, planId: id })) });
            }
        });
        await this.audit.log({ tenantId, companyId, userId, action: 'CRM_ACTIVITY_PLAN_UPDATED', entity: 'CrmActivityPlan', entityId: id, payload: { name: name ?? existing.name, changed: Object.keys(dto) } });
        return this.getActivityPlan(tenantId, companyId, id);
    }
    async deleteActivityPlan(tenantId, companyId, userId, id) {
        await this.crm.assertModuleActive(tenantId);
        const existing = await this.prisma.crmActivityPlan.findFirst({ where: { id, tenantId, companyId } });
        if (!existing)
            throw new common_1.NotFoundException('Activity plan not found');
        await this.prisma.crmActivityPlan.delete({ where: { id } });
        await this.audit.log({ tenantId, companyId, userId, action: 'CRM_ACTIVITY_PLAN_DELETED', entity: 'CrmActivityPlan', entityId: id, payload: { name: existing.name } });
        return { success: true };
    }
    async launchPlan(tenantId, companyId, userId, recordType, recordId, planId, date) {
        await this.crm.assertModuleActive(tenantId);
        const record = await this.prisma.crmRecord.findFirst({
            where: { id: recordId, tenantId, companyId, recordType },
            select: { id: true, title: true, ownerId: true, status: true },
        });
        if (!record)
            throw new common_1.NotFoundException(`${recordType === 'LEAD' ? 'Lead' : 'Opportunity'} not found`);
        if (record.status === 'ARCHIVED')
            throw new common_1.BadRequestException('An archived record cannot get new activities');
        const plan = await this.prisma.crmActivityPlan.findFirst({
            where: { id: planId, tenantId, companyId },
            include: { templates: { orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }], include: { activityType: true } } },
        });
        if (!plan)
            throw new common_1.NotFoundException('Activity plan not found');
        if (!plan.isActive)
            throw new common_1.BadRequestException('This activity plan is archived');
        if (plan.templates.length === 0)
            throw new common_1.BadRequestException('This activity plan has no activities to launch');
        const planDate = date ? new Date(`${date.slice(0, 10)}T12:00:00.000Z`) : new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00.000Z`);
        let previous = planDate;
        const planned = plan.templates.map((t) => {
            if (!t.activityType.isActive)
                throw new common_1.BadRequestException(`The activity type "${t.activityType.name}" is archived`);
            const assignee = t.responsibleType === 'OTHER' ? t.responsibleUserId : record.ownerId;
            if (!assignee) {
                throw new common_1.BadRequestException(t.responsibleType === 'OTHER'
                    ? `The activity "${t.activityType.name}" has no responsible user`
                    : 'Assign a salesperson to this record first: the plan gives its activities to the salesperson');
            }
            const base = t.delayFrom === 'PREVIOUS_ACTIVITY' ? previous : planDate;
            const dueDate = addDelay(base, t.delayCount, t.delayUnit);
            previous = dueDate;
            return { t, assignee, dueDate };
        });
        await (0, ownership_1.assertOwned)(this.prisma, { tenantId, companyId }, { user: planned.map((p) => p.assignee) });
        const created = await this.prisma.$transaction(async (tx) => {
            const out = [];
            for (const { t, assignee, dueDate } of planned) {
                const summary = t.summary?.trim() || t.activityType.defaultSummary?.trim() || t.activityType.name;
                const row = await tx.recordActivity.create({
                    data: {
                        tenantId, companyId,
                        documentType: 'CRM_RECORD',
                        documentId: record.id,
                        documentNumber: record.title.slice(0, 100),
                        activityTypeId: t.activityTypeId,
                        summary: summary.slice(0, 255),
                        note: t.note,
                        dueDate,
                        assignedToId: assignee,
                        createdById: userId,
                        status: 'PLANNED',
                    },
                });
                await tx.chatterMessage.create({
                    data: {
                        tenantId, companyId,
                        documentType: 'CRM_RECORD',
                        documentId: record.id,
                        messageType: 'TRACKING',
                        body: `Scheduled activity: ${t.activityType.name} "${row.summary}" due on ${dueDate.toISOString().slice(0, 10)} (plan "${plan.name}")`,
                        authorId: userId,
                    },
                });
                out.push(row.id);
            }
            return out;
        });
        await this.audit.log({
            tenantId, companyId, userId,
            action: 'CRM_ACTIVITY_PLAN_LAUNCHED', entity: 'CrmRecord', entityId: record.id,
            payload: { planId: plan.id, plan: plan.name, activities: created.length, date: planDate.toISOString().slice(0, 10) },
        });
        const rows = await this.prisma.recordActivity.findMany({
            where: { id: { in: created } },
            include: {
                activityType: true,
                assignedTo: { select: { fullName: true } },
                createdBy: { select: { fullName: true } },
            },
        });
        const byId = new Map(rows.map((r) => [r.id, r]));
        const todayStr = new Date().toISOString().slice(0, 10);
        return created.map((rid) => {
            const r = byId.get(rid);
            const due = r.dueDate.toISOString().slice(0, 10);
            return {
                id: r.id,
                companyId: r.companyId,
                documentType: r.documentType,
                documentId: r.documentId,
                documentNumber: r.documentNumber,
                activityTypeId: r.activityTypeId,
                activityTypeName: r.activityType.name,
                activityTypeIcon: r.activityType.icon,
                summary: r.summary,
                note: r.note,
                dueDate: due,
                assignedToId: r.assignedToId,
                assignedToName: r.assignedTo.fullName,
                createdById: r.createdById,
                createdByName: r.createdBy.fullName,
                status: 'PLANNED',
                urgency: due < todayStr ? 'OVERDUE' : due === todayStr ? 'TODAY' : 'PLANNED',
                doneAt: null,
                feedback: null,
                createdAt: r.createdAt.toISOString(),
                updatedAt: r.updatedAt.toISOString(),
            };
        });
    }
    async getSettings(tenantId, companyId) {
        await this.crm.assertModuleActive(tenantId);
        const row = await this.prisma.crmSetting.findUnique({ where: { companyId } });
        return this.toSettingsDto(row);
    }
    async updateSettings(tenantId, companyId, userId, dto) {
        await this.crm.assertModuleActive(tenantId);
        const data = {
            ...(dto.scheduledAssignmentEnabled !== undefined ? { scheduledAssignmentEnabled: dto.scheduledAssignmentEnabled } : {}),
            ...(dto.assignmentWindowDays !== undefined ? { assignmentWindowDays: dto.assignmentWindowDays } : {}),
        };
        const row = await this.prisma.crmSetting.upsert({
            where: { companyId },
            create: { tenantId, companyId, ...data, updatedById: userId },
            update: { ...data, updatedById: userId, version: { increment: 1 } },
        });
        await this.audit.log({ tenantId, companyId, userId, action: 'CRM_SETTINGS_UPDATED', entity: 'CrmSetting', entityId: row.id, payload: { ...data } });
        return this.toSettingsDto(row);
    }
    toSettingsDto(row) {
        const interval = Number(process.env.CRM_ASSIGNMENT_INTERVAL_MINUTES ?? 360);
        return {
            scheduledAssignmentEnabled: row?.scheduledAssignmentEnabled ?? true,
            assignmentWindowDays: row?.assignmentWindowDays ?? 30,
            schedulerIntervalMinutes: interval > 0 ? interval : 0,
            version: row?.version ?? 0,
            updatedAt: row ? row.updatedAt.toISOString() : null,
        };
    }
};
exports.CrmConfigService = CrmConfigService;
exports.CrmConfigService = CrmConfigService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        crm_service_1.CrmService])
], CrmConfigService);
//# sourceMappingURL=crm-config.service.js.map