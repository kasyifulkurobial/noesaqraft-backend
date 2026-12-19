import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PageResult, ProjectDetailDto, ProjectListItemDto, ProjectTaskDto, TimeEntryDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { assertCompanyUser } from '../../core/modules/company-users';
import { isModuleInstalled, type ModuleActor } from '../../core/modules/module-active.guard';
import { jakartaDay } from '../../common/date-range';
import { assertActiveContactLocked } from '../../common/sql/contact-lock';
import {
  MilestoneDto,
  MoveTaskDto,
  ProjectDto,
  QueryProjectsDto,
  QueryTasksDto,
  QueryTimeEntriesDto,
  TaskDto,
  TimeEntryDto as TimeEntryInput,
  TimeEntryStatusDto,
  UpdateTimeEntryDto,
} from './dto/projects.dto';

const CONCURRENCY = 'The record was changed by another user. Reload and try again.';
const TX = { timeout: 15000, maxWait: 10000 };
const dateOnly = (v: string | null | undefined) => (v ? new Date(`${v.slice(0, 10)}T00:00:00.000Z`) : null);
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

const taskInclude = {
  project: { select: { number: true, title: true } },
  assignee: { select: { fullName: true } },
  milestone: { select: { name: true } },
} satisfies Prisma.ProjectTaskInclude;

function toTaskDto(t: Prisma.ProjectTaskGetPayload<{ include: typeof taskInclude }>, loggedMinutes: number): ProjectTaskDto {
  return {
    id: t.id,
    projectId: t.projectId,
    projectNumber: t.project.number,
    projectTitle: t.project.title,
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
    loggedMinutes,
  };
}

/**
 * Customer projects with milestones, tasks (list/kanban) and timesheets. Related quotations and invoices
 * are read from the linked Sales Order only; nothing is invoiced from time entries.
 */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // -------------------------------------------------------------
  // PROJECTS
  // -------------------------------------------------------------

  private readonly listInclude = {
    customer: { select: { name: true } },
    owner: { select: { fullName: true } },
  } satisfies Prisma.ProjectInclude;

  private toListItem(
    p: Prisma.ProjectGetPayload<{ include: ProjectsService['listInclude'] }>,
    counts?: { total: number; done: number },
  ): ProjectListItemDto {
    const taskCount = counts?.total ?? 0;
    const doneTaskCount = counts?.done ?? 0;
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
      taskCount,
      doneTaskCount,
      progress: taskCount ? Math.round((doneTaskCount / taskCount) * 100) : 0,
    };
  }

  async list(actor: ModuleActor, q: QueryProjectsDto): Promise<PageResult<ProjectListItemDto>> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const term = q.search?.trim();
    const where: Prisma.ProjectWhereInput = {
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      ...(q.status ? { status: q.status } : {}),
      ...(q.customerId ? { customerId: q.customerId } : {}),
      ...(q.salesOrderId ? { salesOrderId: q.salesOrderId } : {}),
      ...(term ? { OR: [{ title: { contains: term, mode: 'insensitive' } }, { number: { contains: term, mode: 'insensitive' } }, { customer: { name: { contains: term, mode: 'insensitive' } } }] } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.project.count({ where }),
      this.prisma.project.findMany({ where, include: this.listInclude, orderBy: [{ createdAt: 'desc' }], skip: (page - 1) * limit, take: limit }),
    ]);

    const countByProject = new Map<string, { total: number; done: number }>();
    if (rows.length > 0) {
      const grouped = await this.prisma.projectTask.groupBy({
        by: ['projectId', 'status'],
        where: { tenantId: actor.tenantId, companyId: actor.companyId, projectId: { in: rows.map((r) => r.id) } },
        _count: { _all: true },
      });
      for (const g of grouped) {
        const entry = countByProject.get(g.projectId) ?? { total: 0, done: 0 };
        entry.total += g._count._all;
        if (g.status === 'DONE') entry.done += g._count._all;
        countByProject.set(g.projectId, entry);
      }
    }

    return {
      items: rows.map((p) => this.toListItem(p, countByProject.get(p.id))),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async get(actor: ModuleActor, id: string): Promise<ProjectDetailDto> {
    const p = await this.prisma.project.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: {
        ...this.listInclude,
        salesOrder: { select: { documentNumber: true } },
        milestones: { orderBy: [{ sequence: 'asc' }, { dueDate: 'asc' }] },
      },
    });
    if (!p) throw new NotFoundException('Project not found');

    const [taskByStatus, taskByMilestone, timeGrouped, invoiceCount] = await Promise.all([
      this.prisma.projectTask.groupBy({
        by: ['status'],
        where: { tenantId: actor.tenantId, companyId: actor.companyId, projectId: id },
        _count: { _all: true },
      }),
      p.milestones.length > 0
        ? this.prisma.projectTask.groupBy({
            by: ['milestoneId', 'status'],
            where: { tenantId: actor.tenantId, companyId: actor.companyId, projectId: id, milestoneId: { not: null } },
            _count: { _all: true },
          })
        : Promise.resolve([]),
      this.prisma.projectTimeEntry.groupBy({
        by: ['status', 'billable'],
        where: { tenantId: actor.tenantId, companyId: actor.companyId, projectId: id, status: { not: 'REJECTED' } },
        _sum: { minutes: true },
      }),
      // Invoices only through a real document link (the project's Sales Order) and only when Invoicing is installed
      p.salesOrderId && (await isModuleInstalled(this.prisma, actor.tenantId, 'invoicing'))
        ? this.prisma.invoice.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId, salesOrderId: p.salesOrderId, status: { not: 'CANCELLED' } } })
        : Promise.resolve(null),
    ]);

    const projectCounts = { total: 0, done: 0 };
    for (const g of taskByStatus) {
      projectCounts.total += g._count._all;
      if (g.status === 'DONE') projectCounts.done += g._count._all;
    }

    const msCounts = new Map<string, { total: number; done: number }>();
    for (const g of taskByMilestone) {
      if (!g.milestoneId) continue;
      const entry = msCounts.get(g.milestoneId) ?? { total: 0, done: 0 };
      entry.total += g._count._all;
      if (g.status === 'DONE') entry.done += g._count._all;
      msCounts.set(g.milestoneId, entry);
    }

    let loggedMinutes = 0;
    let approvedMinutes = 0;
    let billableMinutes = 0;
    let nonBillableMinutes = 0;
    for (const g of timeGrouped) {
      const m = g._sum.minutes ?? 0;
      loggedMinutes += m;
      if (g.status === 'APPROVED') approvedMinutes += m;
      if (g.billable) billableMinutes += m;
      else nonBillableMinutes += m;
    }

    return {
      ...this.toListItem(p, projectCounts),
      description: p.description,
      ownerId: p.ownerId,
      salesOrderId: p.salesOrderId,
      salesOrderNumber: p.salesOrder?.documentNumber ?? null,
      invoiceCount,
      version: p.version,
      loggedMinutes,
      approvedMinutes,
      billableMinutes,
      nonBillableMinutes,
      milestones: p.milestones.map((m) => {
        const mc = msCounts.get(m.id) ?? { total: 0, done: 0 };
        return {
          id: m.id,
          name: m.name,
          dueDate: iso(m.dueDate),
          completedAt: m.completedAt?.toISOString() ?? null,
          taskCount: mc.total,
          doneTaskCount: mc.done,
        };
      }),
    };
  }

  async save(actor: ModuleActor, id: string | null, dto: ProjectDto): Promise<ProjectDetailDto> {
    const customer = await this.prisma.contact.findFirst({ where: { id: dto.customerId, tenantId: actor.tenantId, companyId: actor.companyId, isActive: true }, select: { id: true } });
    if (!customer) throw new BadRequestException('Customer not found or inactive in this company');
    await assertCompanyUser(this.prisma, actor.tenantId, actor.companyId, dto.ownerId, 'Project responsible');
    if (dto.salesOrderId) {
      const so = await this.prisma.salesOrder.findFirst({ where: { id: dto.salesOrderId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { customerId: true } });
      if (!so) throw new BadRequestException('Sales order not found in this company');
      if (so.customerId !== dto.customerId) throw new BadRequestException('The sales order must belong to the project customer');
    }
    const startDate = dateOnly(dto.startDate);
    const dueDate = dateOnly(dto.dueDate);
    if (startDate && dueDate && dueDate < startDate) throw new BadRequestException('The due date cannot be before the start date');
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
    let projectId: string;
    if (id) {
      projectId = await this.prisma.$transaction(async (tx) => {
        await assertActiveContactLocked(tx, actor.tenantId, actor.companyId, dto.customerId, 'Customer not found or inactive in this company');
        const res = await tx.project.updateMany({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId, version: dto.version ?? -1 }, data: { ...data, version: { increment: 1 } } });
        if (res.count === 0) {
          const exists = await tx.project.count({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
          if (!exists) throw new NotFoundException('Project not found');
          throw new ConflictException(CONCURRENCY);
        }
        return id;
      }, TX);
    } else {
      projectId = await this.prisma.$transaction(async (tx) => {
        await assertActiveContactLocked(tx, actor.tenantId, actor.companyId, dto.customerId, 'Customer not found or inactive in this company');
        const year = jakartaDay().getUTCFullYear();
        const seq = await tx.$queryRaw<Array<{ lastNumber: number }>>`
          INSERT INTO core_document_sequences (id, "tenantId", "companyId", type, year, "lastNumber", "createdAt", "updatedAt")
          VALUES (gen_random_uuid()::text, ${actor.tenantId}, ${actor.companyId}, 'PROJECT', ${year}, 1, now(), now())
          ON CONFLICT ("companyId", type, year) DO UPDATE SET "lastNumber" = core_document_sequences."lastNumber" + 1, "updatedAt" = now()
          RETURNING "lastNumber"`;
        const row = await tx.project.create({ data: { ...data, tenantId: actor.tenantId, companyId: actor.companyId, number: `PRJ/${year}/${String(seq[0]!.lastNumber).padStart(5, '0')}` } });
        return row.id;
      }, TX);
    }
    await this.log(actor, id ? 'project.updated' : 'project.created', projectId, { title: data.title, status: data.status }, 'Project');
    return this.get(actor, projectId);
  }

  async deleteProject(actor: ModuleActor, id: string): Promise<{ id: string; deleted: true }> {
    const p = await this.project(actor, id);
    if (p.status !== 'DRAFT' && p.status !== 'CANCELLED') {
      throw new BadRequestException('Only draft or cancelled projects can be deleted');
    }
    const hasTime = await this.prisma.projectTimeEntry.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId, projectId: id } });
    if (hasTime > 0) throw new BadRequestException('Projects with logged time entries cannot be deleted; cancel the project instead');
    const res = await this.prisma.project.deleteMany({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId, status: { in: ['DRAFT', 'CANCELLED'] } } });
    if (res.count === 0) throw new ConflictException(CONCURRENCY);
    await this.log(actor, 'project.deleted', id, { number: p.number, title: p.title }, 'Project');
    return { id, deleted: true };
  }

  // -------------------------------------------------------------
  // MILESTONES
  // -------------------------------------------------------------

  async addMilestone(actor: ModuleActor, projectId: string, dto: MilestoneDto): Promise<ProjectDetailDto> {
    await this.project(actor, projectId);
    const count = await this.prisma.projectMilestone.count({ where: { projectId } });
    await this.prisma.projectMilestone.create({ data: { projectId, name: dto.name.trim(), dueDate: dateOnly(dto.dueDate), sequence: count, completedAt: dto.completed ? new Date() : null } });
    return this.get(actor, projectId);
  }

  async updateMilestone(actor: ModuleActor, milestoneId: string, dto: MilestoneDto): Promise<ProjectDetailDto> {
    const m = await this.prisma.projectMilestone.findFirst({ where: { id: milestoneId, project: { tenantId: actor.tenantId, companyId: actor.companyId } } });
    if (!m) throw new NotFoundException('Milestone not found');
    const res = await this.prisma.projectMilestone.updateMany({
      where: { id: milestoneId, project: { tenantId: actor.tenantId, companyId: actor.companyId } },
      data: { name: dto.name.trim(), dueDate: dateOnly(dto.dueDate), completedAt: dto.completed ? (m.completedAt ?? new Date()) : null },
    });
    if (res.count === 0) throw new NotFoundException('Milestone not found');
    return this.get(actor, m.projectId);
  }

  async deleteMilestone(actor: ModuleActor, milestoneId: string): Promise<ProjectDetailDto> {
    const m = await this.prisma.projectMilestone.findFirst({ where: { id: milestoneId, project: { tenantId: actor.tenantId, companyId: actor.companyId } } });
    if (!m) throw new NotFoundException('Milestone not found');
    await this.prisma.projectMilestone.deleteMany({ where: { id: milestoneId, project: { tenantId: actor.tenantId, companyId: actor.companyId } } });
    await this.log(actor, 'project.milestone.deleted', milestoneId, { projectId: m.projectId, name: m.name }, 'ProjectMilestone');
    return this.get(actor, m.projectId);
  }

  // -------------------------------------------------------------
  // TASKS
  // -------------------------------------------------------------

  private async loggedMinutesByTask(actor: ModuleActor, taskIds: string[]): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (taskIds.length === 0) return map;
    const grouped = await this.prisma.projectTimeEntry.groupBy({
      by: ['taskId'],
      where: { tenantId: actor.tenantId, companyId: actor.companyId, taskId: { in: taskIds }, status: { not: 'REJECTED' } },
      _sum: { minutes: true },
    });
    for (const g of grouped) if (g.taskId) map.set(g.taskId, g._sum.minutes ?? 0);
    return map;
  }

  async tasks(actor: ModuleActor, projectId: string | null, q: QueryTasksDto): Promise<ProjectTaskDto[]> {
    const effectiveProjectId = projectId ?? q.projectId ?? null;
    if (effectiveProjectId) await this.project(actor, effectiveProjectId);
    const term = q.search?.trim();
    const assigneeFilter = q.assignee === 'me' ? (actor.userId ?? '-') : q.assignee;
    const rows = await this.prisma.projectTask.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        ...(effectiveProjectId ? { projectId: effectiveProjectId } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.priority ? { priority: q.priority } : {}),
        ...(q.milestoneId ? { milestoneId: q.milestoneId } : {}),
        ...(assigneeFilter ? { assigneeId: assigneeFilter } : {}),
        ...(term ? { OR: [{ title: { contains: term, mode: 'insensitive' } }, { project: { title: { contains: term, mode: 'insensitive' } } }] } : {}),
      },
      include: taskInclude,
      orderBy: [{ status: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
      take: 250,
    });
    const mins = await this.loggedMinutesByTask(actor, rows.map((r) => r.id));
    return rows.map((t) => toTaskDto(t, mins.get(t.id) ?? 0));
  }

  async task(actor: ModuleActor, id: string): Promise<ProjectTaskDto> {
    const t = await this.prisma.projectTask.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: taskInclude });
    if (!t) throw new NotFoundException('Task not found');
    const mins = await this.loggedMinutesByTask(actor, [id]);
    return toTaskDto(t, mins.get(id) ?? 0);
  }

  async saveTask(actor: ModuleActor, projectId: string | null, taskId: string | null, dto: TaskDto): Promise<ProjectTaskDto> {
    const existing = taskId ? await this.prisma.projectTask.findFirst({ where: { id: taskId, tenantId: actor.tenantId, companyId: actor.companyId } }) : null;
    if (taskId && !existing) throw new NotFoundException('Task not found');
    const pid = existing?.projectId ?? projectId!;
    const project = await this.project(actor, pid);
    if (project.status === 'CANCELLED' || project.status === 'COMPLETED') throw new BadRequestException('The project is already completed or cancelled');
    await assertCompanyUser(this.prisma, actor.tenantId, actor.companyId, dto.assigneeId, 'Task assignee');
    if (dto.milestoneId) {
      const ms = await this.prisma.projectMilestone.count({ where: { id: dto.milestoneId, projectId: pid, project: { tenantId: actor.tenantId, companyId: actor.companyId } } });
      if (!ms) throw new BadRequestException('The milestone does not belong to this project');
    }
    if (existing && !actor.can('projects.manage')) {
      if (existing.assigneeId !== actor.userId) throw new ForbiddenException('Only the task assignee or a project manager can edit this task');
      if ((dto.assigneeId ?? null) !== (existing.assigneeId ?? null)) throw new ForbiddenException('Only a project manager can reassign a task');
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
    let id: string;
    if (existing) {
      const res = await this.prisma.projectTask.updateMany({ where: { id: existing.id, tenantId: actor.tenantId, companyId: actor.companyId, version: dto.version ?? -1 }, data: { ...data, version: { increment: 1 } } });
      if (res.count === 0) throw new ConflictException(CONCURRENCY);
      id = existing.id;
    } else {
      if (!actor.can('projects.manage')) throw new ForbiddenException('Creating tasks requires the manage projects permission');
      const last = await this.prisma.projectTask.aggregate({ where: { tenantId: actor.tenantId, companyId: actor.companyId, projectId: pid, status }, _max: { sortOrder: true } });
      id = (await this.prisma.projectTask.create({ data: { ...data, tenantId: actor.tenantId, companyId: actor.companyId, projectId: pid, sortOrder: (last._max.sortOrder ?? -1) + 1 } })).id;
    }
    await this.log(actor, existing ? 'project.task.updated' : 'project.task.created', id, { projectId: pid, status }, 'ProjectTask');
    return this.task(actor, id);
  }

  async deleteTask(actor: ModuleActor, id: string): Promise<{ id: string; deleted: true }> {
    const t = await this.prisma.projectTask.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!t) throw new NotFoundException('Task not found');
    const approved = await this.prisma.projectTimeEntry.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId, taskId: id, status: 'APPROVED' } });
    if (approved > 0) throw new BadRequestException('Tasks with approved time entries cannot be deleted');
    await this.prisma.projectTask.deleteMany({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    await this.log(actor, 'project.task.deleted', id, { projectId: t.projectId, title: t.title }, 'ProjectTask');
    return { id, deleted: true };
  }

  /** Kanban move (drag-and-drop or the status menu): serialized per column & batch-reordered in 1 SQL update. */
  async moveTask(actor: ModuleActor, id: string, dto: MoveTaskDto): Promise<ProjectTaskDto> {
    const t = await this.prisma.projectTask.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId }, include: { project: { select: { status: true } } } });
    if (!t) throw new NotFoundException('Task not found');
    if (t.project.status === 'CANCELLED' || t.project.status === 'COMPLETED') throw new BadRequestException('The project is already completed or cancelled');
    if (!actor.can('projects.manage') && t.assigneeId !== actor.userId) throw new ForbiddenException('Only the task assignee or a project manager can move this task');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`project-kanban:${t.projectId}:${dto.status}`}, 0))::text AS locked`;
      const res = await tx.projectTask.updateMany({
        where: { id, tenantId: actor.tenantId, companyId: actor.companyId, version: dto.version },
        data: { status: dto.status, sortOrder: dto.sortOrder, completedAt: dto.status === 'DONE' ? (t.completedAt ?? new Date()) : null, version: { increment: 1 } },
      });
      if (res.count === 0) throw new ConflictException(CONCURRENCY);
      const column = await tx.projectTask.findMany({
        where: { tenantId: actor.tenantId, companyId: actor.companyId, projectId: t.projectId, status: dto.status, id: { not: id } },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        select: { id: true, sortOrder: true },
      });
      const ids: string[] = [];
      const orders: number[] = [];
      let order = 0;
      for (const c of column) {
        if (order === dto.sortOrder) order++;
        if (c.sortOrder !== order) {
          ids.push(c.id);
          orders.push(order);
        }
        order++;
      }
      if (ids.length > 0) {
        await tx.$executeRaw`
          UPDATE mod_project_tasks AS t
          SET "sortOrder" = v.ord, "updatedAt" = now()
          FROM unnest(${ids}::text[], ${orders}::int[]) AS v(id, ord)
          WHERE t.id = v.id AND t."tenantId" = ${actor.tenantId} AND t."companyId" = ${actor.companyId}`;
      }
    }, TX);
    if (t.status !== dto.status) await this.log(actor, 'project.task.moved', id, { from: t.status, to: dto.status }, 'ProjectTask');
    return this.task(actor, id);
  }

  // -------------------------------------------------------------
  // TIME ENTRIES
  // -------------------------------------------------------------

  private readonly entryInclude = { user: { select: { fullName: true } }, approvedBy: { select: { fullName: true } }, task: { select: { title: true } } } satisfies Prisma.ProjectTimeEntryInclude;

  private toEntryDto(e: Prisma.ProjectTimeEntryGetPayload<{ include: ProjectsService['entryInclude'] }>): TimeEntryDto {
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

  async timeEntries(actor: ModuleActor, q: QueryTimeEntriesDto): Promise<PageResult<TimeEntryDto>> {
    const page = q.page ?? 1;
    const limit = q.limit ?? 50;
    const term = q.search?.trim();
    const from = dateOnly(q.dateFrom);
    const to = dateOnly(q.dateTo);
    const where: Prisma.ProjectTimeEntryWhereInput = {
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      ...(q.projectId ? { projectId: q.projectId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.billable !== undefined ? { billable: q.billable === 'true' } : {}),
      ...(from || to ? { date: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      ...(term ? { OR: [{ description: { contains: term, mode: 'insensitive' } }, { user: { fullName: { contains: term, mode: 'insensitive' } } }, { task: { title: { contains: term, mode: 'insensitive' } } }] } : {}),
      ...(q.user === 'me' || !actor.can('projects.time.approve') ? { userId: actor.userId ?? '-' } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.projectTimeEntry.count({ where }),
      this.prisma.projectTimeEntry.findMany({ where, include: this.entryInclude, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * limit, take: limit }),
    ]);
    return { items: rows.map((e) => this.toEntryDto(e)), total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
  }

  async logTime(actor: ModuleActor, projectId: string, dto: TimeEntryInput): Promise<TimeEntryDto> {
    if (!actor.userId) throw new ForbiddenException('Unknown user');
    const replay = await this.prisma.projectTimeEntry.findUnique({ where: { companyId_idempotencyKey: { companyId: actor.companyId, idempotencyKey: dto.idempotencyKey } }, include: this.entryInclude });
    if (replay) {
      if (replay.tenantId !== actor.tenantId || replay.userId !== actor.userId || replay.projectId !== projectId) throw new ConflictException('This entry key is already in use');
      return this.toEntryDto(replay);
    }
    const project = await this.project(actor, projectId);
    if (project.status !== 'ACTIVE' && project.status !== 'ON_HOLD') throw new BadRequestException('Time can only be logged on active projects');
    if (dto.taskId) {
      const t = await this.prisma.projectTask.count({ where: { id: dto.taskId, projectId, tenantId: actor.tenantId, companyId: actor.companyId } });
      if (!t) throw new BadRequestException('The task does not belong to this project');
    }
    const date = dateOnly(dto.date)!;
    if (date > jakartaDay()) throw new BadRequestException('Time cannot be logged for a future date');
    const targetStatus = dto.status ?? 'SUBMITTED';
    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`timesheet:${actor.tenantId}:${actor.companyId}:${actor.userId}:${dto.date.slice(0, 10)}`}, 0))::text AS locked`;
        const day = await tx.projectTimeEntry.aggregate({
          where: { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId!, date, status: { not: 'REJECTED' } },
          _sum: { minutes: true },
        });
        if ((day._sum.minutes ?? 0) + dto.minutes > 1440) throw new BadRequestException('Your total time on this date would exceed 24 hours');
        const row = await tx.projectTimeEntry.create({
          data: {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            projectId,
            taskId: dto.taskId ?? null,
            userId: actor.userId!,
            date,
            minutes: dto.minutes,
            description: dto.description.trim(),
            billable: dto.billable,
            status: targetStatus,
            idempotencyKey: dto.idempotencyKey,
          },
        });
        return row.id;
      }, TX);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const winner = await this.prisma.projectTimeEntry.findUnique({ where: { companyId_idempotencyKey: { companyId: actor.companyId, idempotencyKey: dto.idempotencyKey } }, include: this.entryInclude });
        if (winner) {
          if (winner.tenantId !== actor.tenantId || winner.userId !== actor.userId || winner.projectId !== projectId) throw new ConflictException('This entry key is already in use');
          return this.toEntryDto(winner);
        }
      }
      throw err;
    }
    await this.log(actor, 'project.time.logged', id, { projectId, minutes: dto.minutes, billable: dto.billable, status: targetStatus }, 'ProjectTimeEntry');
    const row = await this.prisma.projectTimeEntry.findUniqueOrThrow({ where: { id }, include: this.entryInclude });
    return this.toEntryDto(row);
  }

  async updateTimeEntry(actor: ModuleActor, id: string, dto: UpdateTimeEntryDto): Promise<TimeEntryDto> {
    const e = await this.prisma.projectTimeEntry.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!e) throw new NotFoundException('Time entry not found');
    if (e.userId !== actor.userId && !actor.can('projects.manage')) throw new ForbiddenException('Only the entry owner or a project manager can edit this time entry');
    if (e.status !== 'DRAFT' && e.status !== 'REJECTED') throw new BadRequestException('Only draft or rejected time entries can be edited');
    if (dto.taskId) {
      const t = await this.prisma.projectTask.count({ where: { id: dto.taskId, projectId: e.projectId, tenantId: actor.tenantId, companyId: actor.companyId } });
      if (!t) throw new BadRequestException('The task does not belong to this project');
    }
    const date = dateOnly(dto.date)!;
    if (date > jakartaDay()) throw new BadRequestException('Time cannot be logged for a future date');
    const nextStatus = dto.status ?? 'DRAFT';
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`timesheet:${actor.tenantId}:${actor.companyId}:${e.userId}:${dto.date.slice(0, 10)}`}, 0))::text AS locked`;
      const day = await tx.projectTimeEntry.aggregate({
        where: { tenantId: actor.tenantId, companyId: actor.companyId, userId: e.userId, date, id: { not: id }, status: { not: 'REJECTED' } },
        _sum: { minutes: true },
      });
      if ((day._sum.minutes ?? 0) + dto.minutes > 1440) throw new BadRequestException('Your total time on this date would exceed 24 hours');
      const res = await tx.projectTimeEntry.updateMany({
        where: { id, tenantId: actor.tenantId, companyId: actor.companyId, version: dto.version, status: { in: ['DRAFT', 'REJECTED'] } },
        data: { taskId: dto.taskId ?? null, date, minutes: dto.minutes, description: dto.description.trim(), billable: dto.billable, status: nextStatus, approvedById: null, approvedAt: null, version: { increment: 1 } },
      });
      if (res.count === 0) throw new ConflictException(CONCURRENCY);
    }, TX);
    await this.log(actor, 'project.time.updated', id, { minutes: dto.minutes, status: nextStatus }, 'ProjectTimeEntry');
    const row = await this.prisma.projectTimeEntry.findUniqueOrThrow({ where: { id }, include: this.entryInclude });
    return this.toEntryDto(row);
  }

  async submitTimeEntry(actor: ModuleActor, id: string): Promise<TimeEntryDto> {
    const e = await this.prisma.projectTimeEntry.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!e) throw new NotFoundException('Time entry not found');
    if (e.userId !== actor.userId && !actor.can('projects.manage')) throw new ForbiddenException('Only the entry owner or a project manager can submit this time entry');
    if (e.status !== 'DRAFT' && e.status !== 'REJECTED') throw new BadRequestException('Only draft or rejected time entries can be submitted');
    await this.prisma.$transaction(async (tx) => {
      const dateStr = e.date.toISOString().slice(0, 10);
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`timesheet:${actor.tenantId}:${actor.companyId}:${e.userId}:${dateStr}`}, 0))::text AS locked`;
      const day = await tx.projectTimeEntry.aggregate({
        where: { tenantId: actor.tenantId, companyId: actor.companyId, userId: e.userId, date: e.date, id: { not: id }, status: { not: 'REJECTED' } },
        _sum: { minutes: true },
      });
      if ((day._sum.minutes ?? 0) + e.minutes > 1440) throw new BadRequestException('Your total time on this date would exceed 24 hours');
      const res = await tx.projectTimeEntry.updateMany({
        where: { id, tenantId: actor.tenantId, companyId: actor.companyId, version: e.version, status: { in: ['DRAFT', 'REJECTED'] } },
        data: { status: 'SUBMITTED', approvedById: null, approvedAt: null, version: { increment: 1 } },
      });
      if (res.count === 0) throw new ConflictException(CONCURRENCY);
    }, TX);
    await this.log(actor, 'project.time.submitted', id, { minutes: e.minutes }, 'ProjectTimeEntry');
    const row = await this.prisma.projectTimeEntry.findUniqueOrThrow({ where: { id }, include: this.entryInclude });
    return this.toEntryDto(row);
  }

  async deleteTimeEntry(actor: ModuleActor, id: string): Promise<{ id: string; deleted: true }> {
    const e = await this.prisma.projectTimeEntry.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!e) throw new NotFoundException('Time entry not found');
    if (e.userId !== actor.userId && !actor.can('projects.manage')) throw new ForbiddenException('Only the entry owner or a project manager can delete this time entry');
    if (e.status !== 'DRAFT' && e.status !== 'REJECTED') throw new BadRequestException('Only draft or rejected time entries can be deleted');
    const res = await this.prisma.projectTimeEntry.deleteMany({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId, status: { in: ['DRAFT', 'REJECTED'] } } });
    if (res.count === 0) throw new ConflictException(CONCURRENCY);
    await this.log(actor, 'project.time.deleted', id, { minutes: e.minutes }, 'ProjectTimeEntry');
    return { id, deleted: true };
  }

  async setTimeStatus(actor: ModuleActor, id: string, dto: TimeEntryStatusDto): Promise<TimeEntryDto> {
    const e = await this.prisma.projectTimeEntry.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!e) throw new NotFoundException('Time entry not found');
    if (e.userId === actor.userId) throw new ForbiddenException('Your own time entries must be approved by someone else');
    if (e.status !== 'SUBMITTED') throw new BadRequestException('Only submitted time entries can be approved or rejected');
    const res = await this.prisma.projectTimeEntry.updateMany({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId, version: dto.version, status: 'SUBMITTED' },
      data: { status: dto.status, approvedById: actor.userId, approvedAt: new Date(), version: { increment: 1 } },
    });
    if (res.count === 0) throw new ConflictException(CONCURRENCY);
    await this.log(actor, `project.time.${dto.status.toLowerCase()}`, id, { minutes: e.minutes, ...(dto.reason?.trim() ? { reason: dto.reason.trim() } : {}) }, 'ProjectTimeEntry');
    const row = await this.prisma.projectTimeEntry.findUniqueOrThrow({ where: { id }, include: this.entryInclude });
    return this.toEntryDto(row);
  }

  /** Smart Button count on a contact. */
  async forContact(actor: ModuleActor, contactId: string): Promise<{ count: number }> {
    return { count: await this.prisma.project.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId, customerId: contactId } }) };
  }

  /** Smart Button count on a sales order. */
  async forSalesOrder(actor: ModuleActor, salesOrderId: string): Promise<{ count: number }> {
    return { count: await this.prisma.project.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId, salesOrderId } }) };
  }

  private async project(actor: ModuleActor, id: string) {
    const p = await this.prisma.project.findFirst({ where: { id, tenantId: actor.tenantId, companyId: actor.companyId } });
    if (!p) throw new NotFoundException('Project not found');
    return p;
  }

  private async log(actor: ModuleActor, action: string, entityId: string, payload: Record<string, unknown>, entity: string): Promise<void> {
    await this.audit.log({ tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId, action, entity, entityId, payload });
  }
}
