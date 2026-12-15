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
var ActivitiesService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ActivitiesService = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../prisma/prisma.service");
const ownership_1 = require("../commercial/ownership");
const collaboration_access_1 = require("./collaboration-access");
const DEFAULT_ACTIVITY_TYPES = [
    { name: 'Email', icon: 'mdi-email-outline', sequence: 10, defaultDelayDays: 2, defaultSummary: 'Send follow-up email' },
    { name: 'Call', icon: 'mdi-phone-outline', sequence: 20, defaultDelayDays: 1, defaultSummary: 'Phone follow-up' },
    { name: 'Meeting', icon: 'mdi-calendar-clock-outline', sequence: 30, defaultDelayDays: 3, defaultSummary: 'Schedule progress meeting' },
    { name: 'To-Do', icon: 'mdi-checkbox-marked-circle-outline', sequence: 40, defaultDelayDays: 4, defaultSummary: 'Review requirements' },
    { name: 'Upload Document', icon: 'mdi-file-upload-outline', sequence: 50, defaultDelayDays: 5, defaultSummary: 'Upload supporting document' },
];
let ActivitiesService = ActivitiesService_1 = class ActivitiesService {
    prisma;
    logger = new common_1.Logger(ActivitiesService_1.name);
    constructor(prisma) {
        this.prisma = prisma;
    }
    async listActivityTypes(actor, includeInactive = false) {
        let types = await this.prisma.activityType.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                ...(includeInactive ? {} : { isActive: true }),
            },
            orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
            include: {
                nextActivityType: {
                    select: { name: true },
                },
            },
        });
        if (types.length === 0) {
            await this.seedDefaultTypes(actor);
            types = await this.prisma.activityType.findMany({
                where: {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    ...(includeInactive ? {} : { isActive: true }),
                },
                orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
                include: {
                    nextActivityType: {
                        select: { name: true },
                    },
                },
            });
        }
        return types.map((t) => ({
            id: t.id,
            companyId: t.companyId,
            name: t.name,
            icon: t.icon,
            sequence: t.sequence,
            defaultSummary: t.defaultSummary,
            defaultDelayDays: t.defaultDelayDays,
            nextActivityTypeId: t.nextActivityTypeId,
            nextActivityTypeName: t.nextActivityType?.name ?? null,
            isActive: t.isActive,
            createdAt: t.createdAt.toISOString(),
            updatedAt: t.updatedAt.toISOString(),
        }));
    }
    async getActivityType(actor, id) {
        const t = await this.prisma.activityType.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { nextActivityType: { select: { name: true } } },
        });
        if (!t)
            throw new common_1.NotFoundException(`Activity type ${id} not found`);
        return {
            id: t.id,
            companyId: t.companyId,
            name: t.name,
            icon: t.icon,
            sequence: t.sequence,
            defaultSummary: t.defaultSummary,
            defaultDelayDays: t.defaultDelayDays,
            nextActivityTypeId: t.nextActivityTypeId,
            nextActivityTypeName: t.nextActivityType?.name ?? null,
            isActive: t.isActive,
            createdAt: t.createdAt.toISOString(),
            updatedAt: t.updatedAt.toISOString(),
        };
    }
    async createActivityType(actor, dto) {
        const name = dto.name?.trim();
        if (!name)
            throw new common_1.BadRequestException('Name is required');
        await (0, ownership_1.assertOwned)(this.prisma, actor, { activityType: [dto.nextActivityTypeId] });
        const created = await this.prisma.activityType.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                name,
                icon: dto.icon?.trim() || 'mdi-checkbox-marked-circle-outline',
                sequence: dto.sequence ?? 10,
                defaultSummary: dto.defaultSummary?.trim() || null,
                defaultDelayDays: dto.defaultDelayDays ?? 0,
                nextActivityTypeId: dto.nextActivityTypeId || null,
                isActive: dto.isActive ?? true,
            },
            include: { nextActivityType: { select: { name: true } } },
        });
        return {
            id: created.id,
            companyId: created.companyId,
            name: created.name,
            icon: created.icon,
            sequence: created.sequence,
            defaultSummary: created.defaultSummary,
            defaultDelayDays: created.defaultDelayDays,
            nextActivityTypeId: created.nextActivityTypeId,
            nextActivityTypeName: created.nextActivityType?.name ?? null,
            isActive: created.isActive,
            createdAt: created.createdAt.toISOString(),
            updatedAt: created.updatedAt.toISOString(),
        };
    }
    async updateActivityType(actor, id, dto) {
        await this.getActivityType(actor, id);
        await (0, ownership_1.assertOwned)(this.prisma, actor, { activityType: [dto.nextActivityTypeId] });
        const updated = await this.prisma.activityType.update({
            where: { id },
            data: {
                ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
                ...(dto.icon !== undefined ? { icon: dto.icon.trim() } : {}),
                ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
                ...(dto.defaultSummary !== undefined ? { defaultSummary: dto.defaultSummary?.trim() || null } : {}),
                ...(dto.defaultDelayDays !== undefined ? { defaultDelayDays: dto.defaultDelayDays } : {}),
                ...(dto.nextActivityTypeId !== undefined ? { nextActivityTypeId: dto.nextActivityTypeId || null } : {}),
                ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
            },
            include: { nextActivityType: { select: { name: true } } },
        });
        return {
            id: updated.id,
            companyId: updated.companyId,
            name: updated.name,
            icon: updated.icon,
            sequence: updated.sequence,
            defaultSummary: updated.defaultSummary,
            defaultDelayDays: updated.defaultDelayDays,
            nextActivityTypeId: updated.nextActivityTypeId,
            nextActivityTypeName: updated.nextActivityType?.name ?? null,
            isActive: updated.isActive,
            createdAt: updated.createdAt.toISOString(),
            updatedAt: updated.updatedAt.toISOString(),
        };
    }
    async deleteActivityType(actor, id) {
        await this.getActivityType(actor, id);
        const inUse = await this.prisma.recordActivity.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId, activityTypeId: id } });
        if (inUse > 0) {
            throw new common_1.ConflictException(`${inUse} activities use this type. Archive the type instead of deleting it.`);
        }
        const followed = await this.prisma.activityType.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId, nextActivityTypeId: id } });
        if (followed > 0)
            throw new common_1.ConflictException('Another activity type follows this one. Change it first.');
        try {
            await this.prisma.activityType.delete({ where: { id } });
        }
        catch (e) {
            if (e.code === 'P2003')
                throw new common_1.ConflictException('An activity plan uses this type. Archive the type instead of deleting it.');
            throw e;
        }
        return { success: true };
    }
    async seedDefaultTypes(actor) {
        for (const item of DEFAULT_ACTIVITY_TYPES) {
            await this.prisma.activityType.upsert({
                where: {
                    companyId_name: {
                        companyId: actor.companyId,
                        name: item.name,
                    },
                },
                create: {
                    tenantId: actor.tenantId,
                    companyId: actor.companyId,
                    name: item.name,
                    icon: item.icon,
                    sequence: item.sequence,
                    defaultDelayDays: item.defaultDelayDays,
                    defaultSummary: item.defaultSummary,
                },
                update: {},
            });
        }
    }
    computeUrgency(dueDate, status) {
        if (status === 'DONE')
            return 'DONE';
        const now = new Date();
        const todayStr = now.toISOString().slice(0, 10);
        const dueStr = dueDate.toISOString().slice(0, 10);
        if (dueStr < todayStr)
            return 'OVERDUE';
        if (dueStr === todayStr)
            return 'TODAY';
        return 'PLANNED';
    }
    async listActivities(actor, query = {}) {
        const where = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
        };
        if (query.documentType) {
            (0, collaboration_access_1.assertDocumentAccess)(actor, query.documentType);
            where.documentType = query.documentType;
        }
        else {
            const allowed = (0, collaboration_access_1.accessibleDocumentTypes)(actor);
            if (allowed)
                where.documentType = { in: allowed };
        }
        if (query.documentId)
            where.documentId = query.documentId;
        if (query.status)
            where.status = query.status;
        if (query.myOnly || query.assignedToId === 'me') {
            where.assignedToId = actor.userId;
        }
        else if (query.assignedToId) {
            where.assignedToId = query.assignedToId;
        }
        const records = await this.prisma.recordActivity.findMany({
            where,
            orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
            include: {
                activityType: true,
                assignedTo: { select: { id: true, fullName: true, email: true } },
                createdBy: { select: { id: true, fullName: true, email: true } },
            },
        });
        return records.map((r) => ({
            id: r.id,
            companyId: r.companyId,
            documentType: r.documentType,
            documentId: r.documentId,
            documentNumber: r.documentNumber,
            activityTypeId: r.activityTypeId,
            activityTypeName: r.activityType?.name || 'Activity',
            activityTypeIcon: r.activityType?.icon || 'mdi-checkbox-marked-circle-outline',
            summary: r.summary,
            note: r.note,
            dueDate: r.dueDate.toISOString().slice(0, 10),
            assignedToId: r.assignedToId,
            assignedToName: r.assignedTo?.fullName || 'Unassigned',
            createdById: r.createdById,
            createdByName: r.createdBy?.fullName || 'System',
            status: r.status,
            urgency: this.computeUrgency(r.dueDate, r.status),
            doneAt: r.doneAt ? r.doneAt.toISOString() : null,
            feedback: r.feedback,
            createdAt: r.createdAt.toISOString(),
            updatedAt: r.updatedAt.toISOString(),
        }));
    }
    async getActivitySummary(actor, myOnly = true) {
        const where = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            status: 'PLANNED',
            ...(myOnly ? { assignedToId: actor.userId } : {}),
        };
        const allowedTypes = (0, collaboration_access_1.accessibleDocumentTypes)(actor);
        if (allowedTypes)
            where.documentType = { in: allowedTypes };
        const planned = await this.prisma.recordActivity.findMany({
            where,
            select: {
                documentType: true,
                dueDate: true,
            },
        });
        const now = new Date();
        const todayStr = now.toISOString().slice(0, 10);
        let overdue = 0;
        let today = 0;
        let future = 0;
        const byDocType = {};
        for (const act of planned) {
            const dueStr = act.dueDate.toISOString().slice(0, 10);
            const isOverdue = dueStr < todayStr;
            const isToday = dueStr === todayStr;
            if (!byDocType[act.documentType]) {
                byDocType[act.documentType] = { overdue: 0, today: 0, future: 0, total: 0 };
            }
            byDocType[act.documentType].total += 1;
            if (isOverdue) {
                overdue += 1;
                byDocType[act.documentType].overdue += 1;
            }
            else if (isToday) {
                today += 1;
                byDocType[act.documentType].today += 1;
            }
            else {
                future += 1;
                byDocType[act.documentType].future += 1;
            }
        }
        return {
            totalPending: planned.length,
            overdue,
            today,
            future,
            byDocumentType: byDocType,
        };
    }
    async createActivity(actor, dto) {
        if (!dto.documentType || !dto.documentId) {
            throw new common_1.BadRequestException('documentType and documentId are required');
        }
        (0, collaboration_access_1.assertDocumentAccess)(actor, dto.documentType);
        if (!dto.activityTypeId)
            throw new common_1.BadRequestException('activityTypeId is required');
        if (!dto.summary?.trim())
            throw new common_1.BadRequestException('summary is required');
        if (!dto.dueDate)
            throw new common_1.BadRequestException('dueDate is required');
        const assignedToId = dto.assignedToId || actor.userId;
        await (0, ownership_1.assertOwned)(this.prisma, actor, { activityType: [dto.activityTypeId], user: [assignedToId] });
        const dueDate = new Date(`${dto.dueDate.slice(0, 10)}T12:00:00Z`);
        const created = await this.prisma.recordActivity.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                documentType: dto.documentType,
                documentId: dto.documentId,
                documentNumber: dto.documentNumber || null,
                activityTypeId: dto.activityTypeId,
                summary: dto.summary.trim(),
                note: dto.note?.trim() || null,
                dueDate,
                assignedToId,
                createdById: actor.userId,
                status: 'PLANNED',
            },
            include: {
                activityType: true,
                assignedTo: { select: { id: true, fullName: true, email: true } },
                createdBy: { select: { id: true, fullName: true, email: true } },
            },
        });
        await this.prisma.chatterMessage.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                documentType: dto.documentType,
                documentId: dto.documentId,
                messageType: 'TRACKING',
                body: `Scheduled activity: ${created.activityType?.name || 'Activity'} "${created.summary}" due on ${dto.dueDate.slice(0, 10)}`,
                authorId: actor.userId,
            },
        });
        return {
            id: created.id,
            companyId: created.companyId,
            documentType: created.documentType,
            documentId: created.documentId,
            documentNumber: created.documentNumber,
            activityTypeId: created.activityTypeId,
            activityTypeName: created.activityType?.name || 'Activity',
            activityTypeIcon: created.activityType?.icon || 'mdi-checkbox-marked-circle-outline',
            summary: created.summary,
            note: created.note,
            dueDate: created.dueDate.toISOString().slice(0, 10),
            assignedToId: created.assignedToId,
            assignedToName: created.assignedTo?.fullName || 'Unassigned',
            createdById: created.createdById,
            createdByName: created.createdBy?.fullName || 'System',
            status: created.status,
            urgency: this.computeUrgency(created.dueDate, created.status),
            doneAt: null,
            feedback: null,
            createdAt: created.createdAt.toISOString(),
            updatedAt: created.updatedAt.toISOString(),
        };
    }
    async updateActivity(actor, id, dto) {
        const existing = await this.prisma.recordActivity.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
        });
        if (!existing)
            throw new common_1.NotFoundException(`Activity ${id} not found`);
        (0, collaboration_access_1.assertDocumentAccess)(actor, existing.documentType);
        await (0, ownership_1.assertOwned)(this.prisma, actor, { activityType: [dto.activityTypeId], user: [dto.assignedToId] });
        const updated = await this.prisma.recordActivity.update({
            where: { id },
            data: {
                ...(dto.activityTypeId ? { activityTypeId: dto.activityTypeId } : {}),
                ...(dto.summary !== undefined ? { summary: dto.summary.trim() } : {}),
                ...(dto.note !== undefined ? { note: dto.note?.trim() || null } : {}),
                ...(dto.dueDate ? { dueDate: new Date(`${dto.dueDate.slice(0, 10)}T12:00:00Z`) } : {}),
                ...(dto.assignedToId ? { assignedToId: dto.assignedToId } : {}),
            },
            include: {
                activityType: true,
                assignedTo: { select: { id: true, fullName: true, email: true } },
                createdBy: { select: { id: true, fullName: true, email: true } },
            },
        });
        return {
            id: updated.id,
            companyId: updated.companyId,
            documentType: updated.documentType,
            documentId: updated.documentId,
            documentNumber: updated.documentNumber,
            activityTypeId: updated.activityTypeId,
            activityTypeName: updated.activityType?.name || 'Activity',
            activityTypeIcon: updated.activityType?.icon || 'mdi-checkbox-marked-circle-outline',
            summary: updated.summary,
            note: updated.note,
            dueDate: updated.dueDate.toISOString().slice(0, 10),
            assignedToId: updated.assignedToId,
            assignedToName: updated.assignedTo?.fullName || 'Unassigned',
            createdById: updated.createdById,
            createdByName: updated.createdBy?.fullName || 'System',
            status: updated.status,
            urgency: this.computeUrgency(updated.dueDate, updated.status),
            doneAt: updated.doneAt ? updated.doneAt.toISOString() : null,
            feedback: updated.feedback,
            createdAt: updated.createdAt.toISOString(),
            updatedAt: updated.updatedAt.toISOString(),
        };
    }
    async markActivityDone(actor, id, dto = {}) {
        const existing = await this.prisma.recordActivity.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { activityType: true },
        });
        if (!existing)
            throw new common_1.NotFoundException(`Activity ${id} not found`);
        (0, collaboration_access_1.assertDocumentAccess)(actor, existing.documentType);
        const doneAt = new Date();
        const updated = await this.prisma.recordActivity.update({
            where: { id },
            data: {
                status: 'DONE',
                doneAt,
                feedback: dto.feedback?.trim() || null,
            },
            include: {
                activityType: true,
                assignedTo: { select: { id: true, fullName: true, email: true } },
                createdBy: { select: { id: true, fullName: true, email: true } },
            },
        });
        const feedbackText = dto.feedback?.trim() ? `\nFeedback: ${dto.feedback.trim()}` : '';
        await this.prisma.chatterMessage.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                documentType: existing.documentType,
                documentId: existing.documentId,
                messageType: 'NOTE',
                body: `Activity completed: ${existing.activityType?.name || 'Activity'} "${existing.summary}"${feedbackText}`,
                authorId: actor.userId,
            },
        });
        let nextActivityType = null;
        if (existing.activityType?.nextActivityTypeId) {
            try {
                nextActivityType = await this.getActivityType(actor, existing.activityType.nextActivityTypeId);
            }
            catch {
            }
        }
        return {
            activity: {
                id: updated.id,
                companyId: updated.companyId,
                documentType: updated.documentType,
                documentId: updated.documentId,
                documentNumber: updated.documentNumber,
                activityTypeId: updated.activityTypeId,
                activityTypeName: updated.activityType?.name || 'Activity',
                activityTypeIcon: updated.activityType?.icon || 'mdi-checkbox-marked-circle-outline',
                summary: updated.summary,
                note: updated.note,
                dueDate: updated.dueDate.toISOString().slice(0, 10),
                assignedToId: updated.assignedToId,
                assignedToName: updated.assignedTo?.fullName || 'Unassigned',
                createdById: updated.createdById,
                createdByName: updated.createdBy?.fullName || 'System',
                status: 'DONE',
                urgency: 'DONE',
                doneAt: updated.doneAt?.toISOString() || null,
                feedback: updated.feedback,
                createdAt: updated.createdAt.toISOString(),
                updatedAt: updated.updatedAt.toISOString(),
            },
            nextActivityType,
        };
    }
    async cancelActivity(actor, id) {
        const existing = await this.prisma.recordActivity.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: { activityType: true },
        });
        if (!existing)
            throw new common_1.NotFoundException(`Activity ${id} not found`);
        (0, collaboration_access_1.assertDocumentAccess)(actor, existing.documentType);
        const updated = await this.prisma.recordActivity.update({
            where: { id },
            data: { status: 'CANCELLED' },
            include: {
                activityType: true,
                assignedTo: { select: { id: true, fullName: true, email: true } },
                createdBy: { select: { id: true, fullName: true, email: true } },
            },
        });
        await this.prisma.chatterMessage.create({
            data: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                documentType: existing.documentType,
                documentId: existing.documentId,
                messageType: 'TRACKING',
                body: `Cancelled activity: ${existing.activityType?.name || 'Activity'} "${existing.summary}"`,
                authorId: actor.userId,
            },
        });
        return {
            id: updated.id,
            companyId: updated.companyId,
            documentType: updated.documentType,
            documentId: updated.documentId,
            documentNumber: updated.documentNumber,
            activityTypeId: updated.activityTypeId,
            activityTypeName: updated.activityType?.name || 'Activity',
            activityTypeIcon: updated.activityType?.icon || 'mdi-checkbox-marked-circle-outline',
            summary: updated.summary,
            note: updated.note,
            dueDate: updated.dueDate.toISOString().slice(0, 10),
            assignedToId: updated.assignedToId,
            assignedToName: updated.assignedTo?.fullName || 'Unassigned',
            createdById: updated.createdById,
            createdByName: updated.createdBy?.fullName || 'System',
            status: 'CANCELLED',
            urgency: 'DONE',
            doneAt: null,
            feedback: null,
            createdAt: updated.createdAt.toISOString(),
            updatedAt: updated.updatedAt.toISOString(),
        };
    }
};
exports.ActivitiesService = ActivitiesService;
exports.ActivitiesService = ActivitiesService = ActivitiesService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], ActivitiesService);
//# sourceMappingURL=activities.service.js.map