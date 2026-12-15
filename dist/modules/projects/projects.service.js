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
exports.ProjectsService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../core/prisma/prisma.service");
const audit_service_1 = require("../../core/audit/audit.service");
const company_users_1 = require("../../core/modules/company-users");
const module_active_guard_1 = require("../../core/modules/module-active.guard");
const CONCURRENCY = 'The record was changed by another user. Reload and try again.';
const TX = { timeout: 15000, maxWait: 10000 };
const dateOnly = (v) => (v ? new Date(`${v.slice(0, 10)}T00:00:00.000Z`) : null);
const iso = (d) => (d ? d.toISOString().slice(0, 10) : null);
const taskInclude = { assignee: { select: { fullName: true } }, milestone: { select: { name: true } }, timeEntries: { select: { minutes: true } } };
function toTaskDto(t) {
    return {
        id: t.id,
        projectId: t.projectId,
        title: t.title,
        description: t.description,
        status: t.status,
        priority: t.priority,
        assigneeId: t.assigneeId,
        assigneeName: t.assignee?.fullName ?? null,
        milestoneId: t.milestoneId,
        milestoneName: t.milestone?.name ?? null,
        dueDate: iso(t.dueDate),
        sortOrder: t.sortOrder,
        completedAt: t.completedAt?.toISOString() ?? null,
        version: t.version,
        loggedMinutes: t.timeEntries.reduce((s, e) => s + e.minutes, 0),
    };
}
let ProjectsService = class ProjectsService {
    prisma;
    audit;
    constructor(prisma, audit) {
        this.prisma = prisma;
        this.audit = audit;
    }
    listInclude = {
        customer: { select: { name: true } },
        owner: { select: { fullName: true } },
        tasks: { select: { status: true } },
    };
    toListItem(p) {
        const done = p.tasks.filter((t) => t.status === 'DONE').length;
        return {
            id: p.id,
            number: p.number,
            title: p.title,
            customerId: p.customerId,
            customerName: p.customer.name,
            status: p.status,
            ownerName: p.owner?.fullName ?? null,
            startDate: iso(p.startDate),
            dueDate: iso(p.dueDate),
            taskCount: p.tasks.length,
            doneTaskCount: done,
            progress: p.tasks.length ? Math.round((done / p.tasks.length) * 100) : 0,
        };
    }
    async list(actor, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 20;
        const term = q.search?.trim();
        const where = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            ...(q.status ? { status: q.status } : {}),
            ...(q.customerId ? { customerId: q.customerId } : {}),
            ...(term ? { OR: [{ title: { contains: term, mode: 'insensitive' } }, { number: { contains: term, mode: 'insensitive' } }, { customer: { name: { contains: term, mode: 'insensitive' } } }] } : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.project.count({ where }),
            this.prisma.project.findMany({ where, include: this.listInclude, orderBy: [{ createdAt: 'desc' }], skip: (page - 1) * limit, take: limit }),
        ]);
        return { items: rows.map((p) => this.toListItem(p)), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }
    async get(actor, id) {
        const p = await this.prisma.project.findFirst({
            where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
            include: {
                ...this.listInclude,
                salesOrder: { select: { documentNumber: true } },
                milestones: { include: { tasks: { select: { status: true } } }, orderBy: [{ sequence: 'asc' }, { dueDate: 'asc' }] },
            },
        });
        if (!p)
            throw new common_1.NotFoundException('Project not found');
        const [logged, approved, invoiceCount] = await Promise.all([
            this.prisma.projectTimeEntry.aggregate({ where: { projectId: id, status: { not: 'REJECTED' } }, _sum: { minutes: true } }),
            this.prisma.projectTimeEntry.aggregate({ where: { projectId: id, status: 'APPROVED' }, _sum: { minutes: true } }),
            p.salesOrderId && (await (0, module_active_guard_1.isModuleInstalled)(this.prisma, actor.tenantId, 'invoicing'))
                ? this.prisma.invoice.count({ where: { companyId: actor.companyId, salesOrderId: p.salesOrderId, status: { not: 'CANCELLED' } } })
                : Promise.resolve(null),
        ]);
        return {
            ...this.toListItem(p),
            description: p.description,
            ownerId: p.ownerId,
            salesOrderId: p.salesOrderId,
            salesOrderNumber: p.salesOrder?.documentNumber ?? null,
            invoiceCount,
            version: p.version,
            loggedMinutes: logged._sum.minutes ?? 0,
            approvedMinutes: approved._sum.minutes ?? 0,
            milestones: p.milestones.map((m) => ({
                id: m.id,
                name: m.name,
                dueDate: iso(m.dueDate),
                completedAt: m.completedAt?.toISOString() ?? null,
                taskCount: m.tasks.length,
                doneTaskCount: m.tasks.filter((t) => t.status === 'DONE').length,
            })),
        };
    }
    async save(actor, id, dto) {
        const customer = await this.prisma.contact.findFirst({ where: { id: dto.customerId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true }, select: { id: true } });
        if (!customer)
            throw new common_1.BadRequestException('Customer not found or inactive in this company');
        await (0, company_users_1.assertCompanyUser)(this.prisma, actor.tenantId, actor.companyId, dto.ownerId, 'Project responsible');
        if (dto.salesOrderId) {
            const so = await this.prisma.salesOrder.findFirst({ where: { id: dto.salesOrderId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { customerId: true } });
            if (!so)
                throw new common_1.BadRequestException('Sales order not found in this company');
            if (so.customerId !== dto.customerId)
                throw new common_1.BadRequestException('The sales order must belong to the project customer');
        }
        const startDate = dateOnly(dto.startDate);
        const dueDate = dateOnly(dto.dueDate);
        if (startDate && dueDate && dueDate < startDate)
            throw new common_1.BadRequestException('The due date cannot be before the start date');
        const data = {
            customerId: dto.customerId,
            title: dto.title.trim(),
            description: dto.description?.trim() || null,
            status: dto.status ?? 'DRAFT',
            startDate,
            dueDate,
            ownerId: dto.ownerId ?? null,
            salesOrderId: dto.salesOrderId ?? null,
        };
        let projectId;
        if (id) {
            const res = await this.prisma.project.updateMany({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId, version: dto.version ?? -1 }, data: { ...data, version: { increment: 1 } } });
            if (res.count === 0) {
                const exists = await this.prisma.project.count({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
                if (!exists)
                    throw new common_1.NotFoundException('Project not found');
                throw new common_1.ConflictException(CONCURRENCY);
            }
            projectId = id;
        }
        else {
            projectId = await this.prisma.$transaction(async (tx) => {
                const year = new Date().getFullYear();
                const seq = await tx.$queryRaw `
          INSERT INTO core_document_sequences (id, "tenantId", "companyId", type, year, "lastNumber", "createdAt", "updatedAt")
          VALUES (gen_random_uuid()::text, ${actor.tenantId}, ${actor.companyId}, 'PROJECT', ${year}, 1, now(), now())
          ON CONFLICT ("companyId", type, year) DO UPDATE SET "lastNumber" = core_document_sequences."lastNumber" + 1, "updatedAt" = now()
          RETURNING "lastNumber"`;
                const row = await tx.project.create({ data: { ...data, tenantId: actor.tenantId, companyId: actor.companyId, number: `PRJ/${year}/${String(seq[0].lastNumber).padStart(5, '0')}` } });
                return row.id;
            }, TX);
        }
        await this.log(actor, id ? 'project.updated' : 'project.created', projectId, { title: data.title, status: data.status }, 'Project');
        return this.get(actor, projectId);
    }
    async addMilestone(actor, projectId, dto) {
        await this.project(actor, projectId);
        const count = await this.prisma.projectMilestone.count({ where: { projectId } });
        await this.prisma.projectMilestone.create({ data: { projectId, name: dto.name.trim(), dueDate: dateOnly(dto.dueDate), sequence: count, completedAt: dto.completed ? new Date() : null } });
        return this.get(actor, projectId);
    }
    async updateMilestone(actor, milestoneId, dto) {
        const m = await this.prisma.projectMilestone.findFirst({ where: { id: milestoneId, project: { tenantId: actor.tenantId, companyId: actor.companyId } } });
        if (!m)
            throw new common_1.NotFoundException('Milestone not found');
        await this.prisma.projectMilestone.update({
            where: { id: milestoneId },
            data: { name: dto.name.trim(), dueDate: dateOnly(dto.dueDate), completedAt: dto.completed ? (m.completedAt ?? new Date()) : null },
        });
        return this.get(actor, m.projectId);
    }
    async tasks(actor, projectId, q) {
        if (projectId)
            await this.project(actor, projectId);
        const rows = await this.prisma.projectTask.findMany({
            where: {
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                ...(projectId ? { projectId } : {}),
                ...(q.status ? { status: q.status } : {}),
                ...(q.assignee === 'me' ? { assigneeId: actor.userId ?? '-' } : {}),
            },
            include: taskInclude,
            orderBy: [{ status: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
            take: 500,
        });
        return rows.map(toTaskDto);
    }
    async task(actor, id) {
        const t = await this.prisma.projectTask.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: taskInclude });
        if (!t)
            throw new common_1.NotFoundException('Task not found');
        return toTaskDto(t);
    }
    async saveTask(actor, projectId, taskId, dto) {
        const existing = taskId ? await this.prisma.projectTask.findFirst({ where: { id: taskId, tenantId: actor.tenantId, companyId: actor.companyId } }) : null;
        if (taskId && !existing)
            throw new common_1.NotFoundException('Task not found');
        const pid = existing?.projectId ?? projectId;
        const project = await this.project(actor, pid);
        if (project.status === 'CANCELLED' || project.status === 'COMPLETED')
            throw new common_1.BadRequestException('The project is already completed or cancelled');
        await (0, company_users_1.assertCompanyUser)(this.prisma, actor.tenantId, actor.companyId, dto.assigneeId, 'Task assignee');
        if (dto.milestoneId) {
            const ms = await this.prisma.projectMilestone.count({ where: { id: dto.milestoneId, projectId: pid } });
            if (!ms)
                throw new common_1.BadRequestException('The milestone does not belong to this project');
        }
        if (existing && !actor.can('projects.manage')) {
            if (existing.assigneeId !== actor.userId)
                throw new common_1.ForbiddenException('Only the task assignee or a project manager can edit this task');
            if ((dto.assigneeId ?? null) !== (existing.assigneeId ?? null))
                throw new common_1.ForbiddenException('Only a project manager can reassign a task');
        }
        const status = dto.status ?? existing?.status ?? 'TODO';
        const data = {
            title: dto.title.trim(),
            description: dto.description?.trim() || null,
            status,
            priority: dto.priority ?? existing?.priority ?? 'MEDIUM',
            assigneeId: dto.assigneeId ?? null,
            milestoneId: dto.milestoneId ?? null,
            dueDate: dateOnly(dto.dueDate),
            completedAt: status === 'DONE' ? (existing?.completedAt ?? new Date()) : null,
        };
        let id;
        if (existing) {
            const res = await this.prisma.projectTask.updateMany({ where: { id: existing.id, version: dto.version ?? -1 }, data: { ...data, version: { increment: 1 } } });
            if (res.count === 0)
                throw new common_1.ConflictException(CONCURRENCY);
            id = existing.id;
        }
        else {
            if (!actor.can('projects.manage'))
                throw new common_1.ForbiddenException('Creating tasks requires the manage projects permission');
            const last = await this.prisma.projectTask.aggregate({ where: { projectId: pid, status }, _max: { sortOrder: true } });
            id = (await this.prisma.projectTask.create({ data: { ...data, tenantId: actor.tenantId, companyId: actor.companyId, projectId: pid, sortOrder: (last._max.sortOrder ?? -1) + 1 } })).id;
        }
        await this.log(actor, existing ? 'project.task.updated' : 'project.task.created', id, { projectId: pid, status }, 'ProjectTask');
        return this.task(actor, id);
    }
    async moveTask(actor, id, dto) {
        const t = await this.prisma.projectTask.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: { project: { select: { status: true } } } });
        if (!t)
            throw new common_1.NotFoundException('Task not found');
        if (t.project.status === 'CANCELLED' || t.project.status === 'COMPLETED')
            throw new common_1.BadRequestException('The project is already completed or cancelled');
        if (!actor.can('projects.manage') && t.assigneeId !== actor.userId)
            throw new common_1.ForbiddenException('Only the task assignee or a project manager can move this task');
        await this.prisma.$transaction(async (tx) => {
            const res = await tx.projectTask.updateMany({
                where: { id, version: dto.version },
                data: { status: dto.status, sortOrder: dto.sortOrder, completedAt: dto.status === 'DONE' ? (t.completedAt ?? new Date()) : null, version: { increment: 1 } },
            });
            if (res.count === 0)
                throw new common_1.ConflictException(CONCURRENCY);
            const column = await tx.projectTask.findMany({ where: { projectId: t.projectId, status: dto.status, id: { not: id } }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true } });
            let order = 0;
            for (const c of column) {
                if (order === dto.sortOrder)
                    order++;
                await tx.projectTask.update({ where: { id: c.id }, data: { sortOrder: order++ } });
            }
        }, TX);
        if (t.status !== dto.status)
            await this.log(actor, 'project.task.moved', id, { from: t.status, to: dto.status }, 'ProjectTask');
        return this.task(actor, id);
    }
    entryInclude = { user: { select: { fullName: true } }, approvedBy: { select: { fullName: true } }, task: { select: { title: true } } };
    toEntryDto(e) {
        return {
            id: e.id,
            projectId: e.projectId,
            taskId: e.taskId,
            taskTitle: e.task?.title ?? null,
            userId: e.userId,
            userName: e.user.fullName,
            date: e.date.toISOString().slice(0, 10),
            minutes: e.minutes,
            description: e.description,
            billable: e.billable,
            status: e.status,
            approvedByName: e.approvedBy?.fullName ?? null,
            version: e.version,
        };
    }
    async timeEntries(actor, q) {
        const page = q.page ?? 1;
        const limit = q.limit ?? 50;
        const where = {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            ...(q.projectId ? { projectId: q.projectId } : {}),
            ...(q.status ? { status: q.status } : {}),
            ...(q.user === 'me' || !actor.can('projects.time.approve') ? { userId: actor.userId ?? '-' } : {}),
        };
        const [total, rows] = await Promise.all([
            this.prisma.projectTimeEntry.count({ where }),
            this.prisma.projectTimeEntry.findMany({ where, include: this.entryInclude, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * limit, take: limit }),
        ]);
        return { items: rows.map((e) => this.toEntryDto(e)), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
    }
    async logTime(actor, projectId, dto) {
        if (!actor.userId)
            throw new common_1.ForbiddenException('Unknown user');
        const replay = await this.prisma.projectTimeEntry.findUnique({ where: { companyId_idempotencyKey: { companyId: actor.companyId, idempotencyKey: dto.idempotencyKey } }, include: this.entryInclude });
        if (replay) {
            if (replay.userId !== actor.userId || replay.projectId !== projectId)
                throw new common_1.ConflictException('This entry key is already in use');
            return this.toEntryDto(replay);
        }
        const project = await this.project(actor, projectId);
        if (project.status !== 'ACTIVE' && project.status !== 'ON_HOLD')
            throw new common_1.BadRequestException('Time can only be logged on active projects');
        if (dto.taskId) {
            const t = await this.prisma.projectTask.count({ where: { id: dto.taskId, projectId } });
            if (!t)
                throw new common_1.BadRequestException('The task does not belong to this project');
        }
        const date = dateOnly(dto.date);
        if (date > new Date(Date.now() + 864e5))
            throw new common_1.BadRequestException('Time cannot be logged for a future date');
        let id;
        try {
            id = await this.prisma.$transaction(async (tx) => {
                await tx.$queryRaw `SELECT pg_advisory_xact_lock(hashtextextended(${`timesheet:${actor.userId}:${dto.date.slice(0, 10)}`}, 0))::text AS locked`;
                const day = await tx.projectTimeEntry.aggregate({ where: { userId: actor.userId, date, status: { not: 'REJECTED' } }, _sum: { minutes: true } });
                if ((day._sum.minutes ?? 0) + dto.minutes > 1440)
                    throw new common_1.BadRequestException('Your total time on this date would exceed 24 hours');
                const row = await tx.projectTimeEntry.create({
                    data: {
                        tenantId: actor.tenantId,
                        companyId: actor.companyId,
                        projectId,
                        taskId: dto.taskId ?? null,
                        userId: actor.userId,
                        date,
                        minutes: dto.minutes,
                        description: dto.description.trim(),
                        billable: dto.billable,
                        idempotencyKey: dto.idempotencyKey,
                    },
                });
                return row.id;
            }, TX);
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
                const winner = await this.prisma.projectTimeEntry.findUnique({ where: { companyId_idempotencyKey: { companyId: actor.companyId, idempotencyKey: dto.idempotencyKey } }, include: this.entryInclude });
                if (winner)
                    return this.toEntryDto(winner);
            }
            throw err;
        }
        await this.log(actor, 'project.time.logged', id, { projectId, minutes: dto.minutes, billable: dto.billable }, 'ProjectTimeEntry');
        const row = await this.prisma.projectTimeEntry.findUniqueOrThrow({ where: { id }, include: this.entryInclude });
        return this.toEntryDto(row);
    }
    async setTimeStatus(actor, id, dto) {
        const e = await this.prisma.projectTimeEntry.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!e)
            throw new common_1.NotFoundException('Time entry not found');
        if (e.userId === actor.userId)
            throw new common_1.ForbiddenException('Your own time entries must be approved by someone else');
        if (e.status !== 'SUBMITTED')
            throw new common_1.BadRequestException('Only submitted time entries can be approved or rejected');
        const res = await this.prisma.projectTimeEntry.updateMany({
            where: { id, version: dto.version, status: 'SUBMITTED' },
            data: { status: dto.status, approvedById: actor.userId, approvedAt: new Date(), version: { increment: 1 } },
        });
        if (res.count === 0)
            throw new common_1.ConflictException(CONCURRENCY);
        await this.log(actor, `project.time.${dto.status.toLowerCase()}`, id, { minutes: e.minutes }, 'ProjectTimeEntry');
        const row = await this.prisma.projectTimeEntry.findUniqueOrThrow({ where: { id }, include: this.entryInclude });
        return this.toEntryDto(row);
    }
    async forContact(actor, contactId) {
        return { count: await this.prisma.project.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId, customerId: contactId } }) };
    }
    async project(actor, id) {
        const p = await this.prisma.project.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
        if (!p)
            throw new common_1.NotFoundException('Project not found');
        return p;
    }
    async log(actor, action, entityId, payload, entity) {
        await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity, entityId, payload });
    }
};
exports.ProjectsService = ProjectsService;
exports.ProjectsService = ProjectsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService])
], ProjectsService);
//# sourceMappingURL=projects.service.js.map