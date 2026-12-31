import { Injectable, NotFoundException, BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { assertOwned } from '../commercial/ownership';
import { accessibleDocumentTypes, assertDocumentAccess } from './collaboration-access';
import { computeChainedActivityDueDate } from '../../modules/crm/crm-domain-engine';
import type {
  ActivityTypeDto,
  CreateActivityTypeDto,
  UpdateActivityTypeDto,
  RecordActivityDto,
  CreateRecordActivityDto,
  UpdateRecordActivityDto,
  MarkActivityDoneDto,
  MarkActivityDoneResultDto,
  ActivitySummaryDto,
  ActivityStatus,
  ActivityUrgency,
} from '@nusa-erp/core-manifest';

export interface CollaborationActor {
  tenantId: string;
  companyId: string;
  userId: string;
  /** Set for a request (controllers); absent for an internal caller. Drives the per-document-type access check. */
  permissions?: string[];
  isSystemAdmin?: boolean;
}

const DEFAULT_ACTIVITY_TYPES = [
  { name: 'Email', category: 'NONE', icon: 'mdi-email-outline', sequence: 10, defaultDelayDays: 2, defaultSummary: 'Send follow-up email' },
  { name: 'Call', category: 'PHONECALL', icon: 'mdi-phone-outline', sequence: 20, defaultDelayDays: 1, defaultSummary: 'Phone follow-up' },
  { name: 'Meeting', category: 'MEETING', icon: 'mdi-calendar-clock-outline', sequence: 30, defaultDelayDays: 3, defaultSummary: 'Schedule progress meeting' },
  { name: 'To-Do', category: 'NONE', icon: 'mdi-checkbox-marked-circle-outline', sequence: 40, defaultDelayDays: 4, defaultSummary: 'Review requirements' },
  { name: 'Upload Document', category: 'UPLOAD_DOCUMENT', icon: 'mdi-file-upload-outline', sequence: 50, defaultDelayDays: 5, defaultSummary: 'Upload supporting document' },
];

@Injectable()
export class ActivitiesService {
  private readonly logger = new Logger(ActivitiesService.name);

  constructor(private readonly prisma: PrismaService) { }

  private toTypeDto(
    t: any,
    lookup?: {
      typesById: Map<string, { id: string; name: string; icon: string }>;
      templatesById: Map<string, { id: string; name: string }>;
    },
  ): ActivityTypeDto {
    const suggestedIds: string[] = t.suggestedNextTypeIds ?? [];
    const tplIds: string[] = t.mailTemplateIds ?? [];
    return {
      id: t.id,
      companyId: t.companyId,
      name: t.name,
      category: (t.category as any) ?? 'NONE',
      defaultUserId: t.defaultUserId ?? null,
      defaultUserName: t.defaultUser?.fullName ?? null,
      icon: t.icon,
      decorationType: (t.decorationType as any) ?? null,
      sequence: t.sequence,
      defaultSummary: t.defaultSummary ?? null,
      defaultNote: t.defaultNote ?? null,
      defaultDelayDays: t.defaultDelayDays,
      delayUnit: (t.delayUnit as any) ?? 'DAYS',
      delayFrom: (t.delayFrom as any) ?? 'PREVIOUS_ACTIVITY',
      resModel: t.resModel ?? null,
      chainingType: (t.chainingType as any) ?? 'SUGGEST',
      suggestedNextTypeIds: suggestedIds,
      suggestedNextTypes: lookup
        ? suggestedIds.map((sid) => lookup.typesById.get(sid)).filter((x): x is { id: string; name: string; icon: string } => Boolean(x))
        : undefined,
      nextActivityTypeId: t.nextActivityTypeId ?? null,
      nextActivityTypeName: t.nextActivityType?.name ?? null,
      mailTemplateIds: tplIds,
      mailTemplates: lookup
        ? tplIds.map((mid) => lookup.templatesById.get(mid)).filter((x): x is { id: string; name: string } => Boolean(x))
        : undefined,
      keepDone: t.keepDone ?? false,
      isActive: t.isActive,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    };
  }

  private async buildTypeLookup(actor: CollaborationActor, rows: any[]) {
    const allSuggestedIds = Array.from(new Set(rows.flatMap((r) => r.suggestedNextTypeIds ?? [])));
    const allTemplateIds = Array.from(new Set(rows.flatMap((r) => r.mailTemplateIds ?? [])));
    const [extraTypes, templates] = await Promise.all([
      allSuggestedIds.length > 0
        ? this.prisma.activityType.findMany({
            where: { id: { in: allSuggestedIds }, tenantId: actor.tenantId, companyId: actor.companyId },
            select: { id: true, name: true, icon: true },
          })
        : Promise.resolve([]),
      allTemplateIds.length > 0
        ? this.prisma.mailTemplate.findMany({
            where: {
              id: { in: allTemplateIds },
              tenantId: actor.tenantId,
              OR: [{ companyId: actor.companyId }, { companyId: null }],
            },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
    ]);
    const typesById = new Map<string, { id: string; name: string; icon: string }>();
    for (const r of rows) typesById.set(r.id, { id: r.id, name: r.name, icon: r.icon });
    for (const r of extraTypes) typesById.set(r.id, r);
    const templatesById = new Map(templates.map((tpl) => [tpl.id, tpl]));
    return { typesById, templatesById };
  }

  private async assertValidMailTemplates(actor: CollaborationActor, templateIds?: string[]) {
    const ids = Array.from(new Set((templateIds ?? []).filter(Boolean)));
    if (ids.length === 0) return [];
    const found = await this.prisma.mailTemplate.count({
      where: {
        id: { in: ids },
        tenantId: actor.tenantId,
        OR: [{ companyId: actor.companyId }, { companyId: null }],
      },
    });
    if (found !== ids.length) {
      throw new BadRequestException('One or more selected email templates were not found in the active company');
    }
    return ids;
  }

  async listActivityTypes(actor: CollaborationActor, includeInactive = false): Promise<ActivityTypeDto[]> {
    const include = {
      defaultUser: { select: { fullName: true } },
      nextActivityType: { select: { name: true } },
    };
    let types = await this.prisma.activityType.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
      include,
    });

    // Auto-seed defaults if brand new company
    if (types.length === 0) {
      await this.seedDefaultTypes(actor);
      types = await this.prisma.activityType.findMany({
        where: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          ...(includeInactive ? {} : { isActive: true }),
        },
        orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
        include,
      });
    }

    const lookup = await this.buildTypeLookup(actor, types);
    return types.map((t) => this.toTypeDto(t, lookup));
  }

  async getActivityType(actor: CollaborationActor, id: string): Promise<ActivityTypeDto> {
    const t = await this.prisma.activityType.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: {
        defaultUser: { select: { fullName: true } },
        nextActivityType: { select: { name: true } },
      },
    });
    if (!t) throw new NotFoundException(`Activity type ${id} not found`);
    const lookup = await this.buildTypeLookup(actor, [t]);
    return this.toTypeDto(t, lookup);
  }

  async createActivityType(actor: CollaborationActor, dto: CreateActivityTypeDto): Promise<ActivityTypeDto> {
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('Name is required');

    await assertOwned(this.prisma, actor, {
      activityType: [dto.nextActivityTypeId, ...(dto.suggestedNextTypeIds ?? [])],
      user: [dto.defaultUserId],
    });
    const mailTemplateIds = await this.assertValidMailTemplates(actor, dto.mailTemplateIds);
    const chainingType = dto.chainingType ?? 'SUGGEST';
    const created = await this.prisma.activityType.create({
      data: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        name,
        category: dto.category ?? 'NONE',
        defaultUserId: dto.defaultUserId || null,
        icon: dto.icon?.trim() || 'mdi-checkbox-marked-circle-outline',
        decorationType: dto.decorationType || null,
        sequence: dto.sequence ?? 10,
        defaultSummary: dto.defaultSummary?.trim() || null,
        defaultNote: dto.defaultNote?.trim() || null,
        defaultDelayDays: dto.defaultDelayDays ?? 0,
        delayUnit: dto.delayUnit ?? 'DAYS',
        delayFrom: dto.delayFrom ?? 'PREVIOUS_ACTIVITY',
        resModel: dto.resModel?.trim() || null,
        chainingType,
        suggestedNextTypeIds: chainingType === 'SUGGEST' ? Array.from(new Set(dto.suggestedNextTypeIds ?? [])) : [],
        nextActivityTypeId: chainingType === 'TRIGGER' ? (dto.nextActivityTypeId || null) : null,
        mailTemplateIds,
        keepDone: dto.keepDone ?? false,
        isActive: dto.isActive ?? true,
      },
      include: {
        defaultUser: { select: { fullName: true } },
        nextActivityType: { select: { name: true } },
      },
    });

    const lookup = await this.buildTypeLookup(actor, [created]);
    return this.toTypeDto(created, lookup);
  }

  async updateActivityType(actor: CollaborationActor, id: string, dto: UpdateActivityTypeDto): Promise<ActivityTypeDto> {
    const existing = await this.getActivityType(actor, id);
    await assertOwned(this.prisma, actor, {
      activityType: [dto.nextActivityTypeId, ...(dto.suggestedNextTypeIds ?? [])],
      user: [dto.defaultUserId],
    });
    const mailTemplateIds =
      dto.mailTemplateIds !== undefined ? await this.assertValidMailTemplates(actor, dto.mailTemplateIds) : undefined;
    const nextChaining = dto.chainingType ?? existing.chainingType;
    const updated = await this.prisma.activityType.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.defaultUserId !== undefined ? { defaultUserId: dto.defaultUserId || null } : {}),
        ...(dto.icon !== undefined ? { icon: dto.icon.trim() } : {}),
        ...(dto.decorationType !== undefined ? { decorationType: dto.decorationType || null } : {}),
        ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
        ...(dto.defaultSummary !== undefined ? { defaultSummary: dto.defaultSummary?.trim() || null } : {}),
        ...(dto.defaultNote !== undefined ? { defaultNote: dto.defaultNote?.trim() || null } : {}),
        ...(dto.defaultDelayDays !== undefined ? { defaultDelayDays: dto.defaultDelayDays } : {}),
        ...(dto.delayUnit !== undefined ? { delayUnit: dto.delayUnit } : {}),
        ...(dto.delayFrom !== undefined ? { delayFrom: dto.delayFrom } : {}),
        ...(dto.resModel !== undefined ? { resModel: dto.resModel?.trim() || null } : {}),
        ...(dto.chainingType !== undefined ? { chainingType: dto.chainingType } : {}),
        ...(dto.suggestedNextTypeIds !== undefined || dto.chainingType === 'TRIGGER'
          ? {
            suggestedNextTypeIds:
              nextChaining === 'SUGGEST' ? Array.from(new Set(dto.suggestedNextTypeIds ?? existing.suggestedNextTypeIds)) : [],
          }
          : {}),
        ...(dto.nextActivityTypeId !== undefined || dto.chainingType === 'SUGGEST'
          ? {
            nextActivityTypeId: nextChaining === 'TRIGGER' ? (dto.nextActivityTypeId ?? existing.nextActivityTypeId) || null : null,
          }
          : {}),
        ...(mailTemplateIds !== undefined ? { mailTemplateIds } : {}),
        ...(dto.keepDone !== undefined ? { keepDone: dto.keepDone } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      include: {
        defaultUser: { select: { fullName: true } },
        nextActivityType: { select: { name: true } },
      },
    });

    const lookup = await this.buildTypeLookup(actor, [updated]);
    return this.toTypeDto(updated, lookup);
  }

  async deleteActivityType(actor: CollaborationActor, id: string): Promise<{ success: boolean }> {
    await this.getActivityType(actor, id);
    // The database would delete every activity of the type on every document with it (Odoo restricts that): archive it instead
    const inUse = await this.prisma.recordActivity.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId, activityTypeId: id } });
    if (inUse > 0) {
      throw new ConflictException(`${inUse} activities use this type. Archive the type instead of deleting it.`);
    }
    // A type that another type follows (next activity) is not removed from under it either
    const followed = await this.prisma.activityType.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId, nextActivityTypeId: id } });
    if (followed > 0) throw new ConflictException('Another activity type follows this one. Change it first.');
    try {
      await this.prisma.activityType.delete({ where: { id } });
    } catch (e) {
      // A plan template still points at it (foreign key): archive instead of a server error
      if ((e as { code?: string }).code === 'P2003') throw new ConflictException('An activity plan uses this type. Archive the type instead of deleting it.');
      throw e;
    }
    return { success: true };
  }

  private async seedDefaultTypes(actor: CollaborationActor): Promise<void> {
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
          category: item.category,
          icon: item.icon,
          sequence: item.sequence,
          defaultDelayDays: item.defaultDelayDays,
          defaultSummary: item.defaultSummary,
        },
        update: {},
      });
    }
  }

  private computeUrgency(dueDate: Date, status: string): ActivityUrgency {
    if (status === 'DONE') return 'DONE';
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const dueStr = dueDate.toISOString().slice(0, 10);

    if (dueStr < todayStr) return 'OVERDUE';
    if (dueStr === todayStr) return 'TODAY';
    return 'PLANNED';
  }

  async listActivities(
    actor: CollaborationActor,
    query: {
      documentType?: string;
      documentId?: string;
      assignedToId?: string;
      status?: ActivityStatus;
      myOnly?: boolean;
    } = {},
  ): Promise<RecordActivityDto[]> {
    const where: any = {
      tenantId: actor.tenantId,
      companyId: actor.companyId,
    };

    if (query.documentType) {
      assertDocumentAccess(actor, query.documentType);
      where.documentType = query.documentType;
    } else {
      // Without a type filter, only the documents the actor may read
      const allowed = accessibleDocumentTypes(actor);
      if (allowed) where.documentType = { in: allowed };
    }
    if (query.documentId) where.documentId = query.documentId;
    if (query.status) where.status = query.status;
    if (query.myOnly || query.assignedToId === 'me') {
      where.assignedToId = actor.userId;
    } else if (query.assignedToId) {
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
      status: r.status as ActivityStatus,
      urgency: this.computeUrgency(r.dueDate, r.status),
      doneAt: r.doneAt ? r.doneAt.toISOString() : null,
      feedback: r.feedback,
      calendarEventId: r.calendarEventId ?? null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async getActivitySummary(actor: CollaborationActor, myOnly = true): Promise<ActivitySummaryDto> {
    const where: any = {
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      status: 'PLANNED',
      ...(myOnly ? { assignedToId: actor.userId } : {}),
    };
    const allowedTypes = accessibleDocumentTypes(actor);
    if (allowedTypes) where.documentType = { in: allowedTypes };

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

    const byDocType: Record<string, { overdue: number; today: number; future: number; total: number }> = {};

    for (const act of planned) {
      const dueStr = act.dueDate.toISOString().slice(0, 10);
      const isOverdue = dueStr < todayStr;
      const isToday = dueStr === todayStr;

      if (!byDocType[act.documentType]) {
        byDocType[act.documentType] = { overdue: 0, today: 0, future: 0, total: 0 };
      }

      byDocType[act.documentType]!.total += 1;

      if (isOverdue) {
        overdue += 1;
        byDocType[act.documentType]!.overdue += 1;
      } else if (isToday) {
        today += 1;
        byDocType[act.documentType]!.today += 1;
      } else {
        future += 1;
        byDocType[act.documentType]!.future += 1;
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

  async createActivity(actor: CollaborationActor, dto: CreateRecordActivityDto): Promise<RecordActivityDto> {
    if (!dto.documentType || !dto.documentId) {
      throw new BadRequestException('documentType and documentId are required');
    }
    assertDocumentAccess(actor, dto.documentType);
    if (!dto.activityTypeId) throw new BadRequestException('activityTypeId is required');
    if (!dto.summary?.trim()) throw new BadRequestException('summary is required');
    if (!dto.dueDate) throw new BadRequestException('dueDate is required');

    const assignedToId = dto.assignedToId || actor.userId;
    // Both ids come from the client: the type must be this company's and the assignee an active member of it
    await assertOwned(this.prisma, actor, { activityType: [dto.activityTypeId], user: [assignedToId] });
    const dueDateStr = dto.dueDate.slice(0, 10);
    const dueDate = new Date(`${dueDateStr}T12:00:00Z`);

    let calendarEventId = dto.calendarEventId || null;
    if (!calendarEventId) {
      const actType = await this.prisma.activityType.findUnique({ where: { id: dto.activityTypeId }, select: { category: true, name: true } });
      if (actType && (actType.category === 'MEETING' || actType.name.toLowerCase() === 'meeting')) {
        const assignee = await this.prisma.user.findUnique({ where: { id: assignedToId }, select: { fullName: true, email: true } });
        const contact =
          dto.documentType === 'CONTACT'
            ? await this.prisma.contact.findFirst({ where: { id: dto.documentId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true, name: true, email: true, phone: true } })
            : null;
        const opp =
          dto.documentType === 'CRM_RECORD'
            ? await this.prisma.crmRecord.findFirst({ where: { id: dto.documentId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true, contactId: true } })
            : null;

        const attendees: Array<{ tenantId: string; companyId: string; userId?: string | null; contactId?: string | null; commonName: string; email: string | null; phone?: string | null; state: string; availability: string; accessToken: string; isOrganizer: boolean }> = [];
        if (assignee) {
          attendees.push({
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            userId: assignedToId,
            commonName: assignee.fullName,
            email: assignee.email,
            state: 'ACCEPTED',
            availability: 'BUSY',
            accessToken: randomBytes(16).toString('hex'),
            isOrganizer: true,
          });
        }
        if (contact) {
          attendees.push({
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            contactId: contact.id,
            commonName: contact.name,
            email: contact.email,
            phone: contact.phone,
            state: 'NEEDS_ACTION',
            availability: 'BUSY',
            accessToken: randomBytes(16).toString('hex'),
            isOrganizer: false,
          });
        }

        const start = new Date(`${dueDateStr}T09:00:00Z`);
        const stop = new Date(`${dueDateStr}T10:00:00Z`);
        const createdCal = await this.prisma.calendarEvent.create({
          data: {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            name: dto.summary.trim(),
            description: dto.note?.trim() || null,
            accessToken: randomBytes(16).toString('hex'),
            organizerId: assignedToId,
            start,
            stop,
            allday: false,
            duration: 1.0,
            privacy: 'PUBLIC',
            showAs: 'BUSY',
            documentType: dto.documentType,
            documentId: dto.documentId,
            documentNumber: dto.documentNumber || null,
            opportunityId: opp?.id ?? null,
            attendees: attendees.length > 0 ? { create: attendees } : undefined,
          },
        });
        calendarEventId = createdCal.id;
      }
    }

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
        calendarEventId,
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
      status: created.status as ActivityStatus,
      urgency: this.computeUrgency(created.dueDate, created.status),
      doneAt: null,
      feedback: null,
      calendarEventId: created.calendarEventId ?? null,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  }

  async updateActivity(actor: CollaborationActor, id: string, dto: UpdateRecordActivityDto): Promise<RecordActivityDto> {
    const existing = await this.prisma.recordActivity.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!existing) throw new NotFoundException(`Activity ${id} not found`);
    assertDocumentAccess(actor, existing.documentType);
    await assertOwned(this.prisma, actor, { activityType: [dto.activityTypeId], user: [dto.assignedToId] });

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
      status: updated.status as ActivityStatus,
      urgency: this.computeUrgency(updated.dueDate, updated.status),
      doneAt: updated.doneAt ? updated.doneAt.toISOString() : null,
      feedback: updated.feedback,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async markActivityDone(
    actor: CollaborationActor,
    id: string,
    dto: MarkActivityDoneDto = {},
  ): Promise<MarkActivityDoneResultDto> {
    const existing = await this.prisma.recordActivity.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { activityType: true },
    });
    if (!existing) throw new NotFoundException(`Activity ${id} not found`);
    assertDocumentAccess(actor, existing.documentType);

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

    let nextActivityType: ActivityTypeDto | null = null;
    let suggestedNextTypes: ActivityTypeDto[] = [];
    let triggeredActivity: RecordActivityDto | null = null;

    const currentType = existing.activityType;
    if (currentType?.chainingType === 'TRIGGER' && currentType.nextActivityTypeId) {
      try {
        const triggerType = await this.getActivityType(actor, currentType.nextActivityTypeId);
        if (triggerType.isActive) {
          nextActivityType = triggerType;
          const nextDue = computeChainedActivityDueDate(
            doneAt,
            existing.dueDate,
            triggerType.defaultDelayDays,
            triggerType.delayUnit,
            triggerType.delayFrom,
          );
          let nextAssigneeId = triggerType.defaultUserId || existing.assignedToId;
          try {
            await assertOwned(this.prisma, actor, { user: [nextAssigneeId] });
          } catch {
            nextAssigneeId = existing.assignedToId;
          }
          triggeredActivity = await this.createActivity(actor, {
            documentType: existing.documentType,
            documentId: existing.documentId,
            documentNumber: existing.documentNumber ?? undefined,
            activityTypeId: triggerType.id,
            summary: triggerType.defaultSummary || triggerType.name,
            note: triggerType.defaultNote ?? undefined,
            dueDate: nextDue.toISOString().slice(0, 10),
            assignedToId: nextAssigneeId,
          });
        }
      } catch {
        // Ignore if chained type was deleted or archived
      }
    } else if (currentType?.suggestedNextTypeIds?.length) {
      const rows = await this.prisma.activityType.findMany({
        where: {
          id: { in: currentType.suggestedNextTypeIds },
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          isActive: true,
        },
        include: {
          defaultUser: { select: { fullName: true } },
          nextActivityType: { select: { name: true } },
        },
        orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
      });
      const lookup = await this.buildTypeLookup(actor, rows);
      suggestedNextTypes = rows.map((r) => this.toTypeDto(r, lookup));
      nextActivityType = suggestedNextTypes[0] ?? null;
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
      suggestedNextTypes,
      triggeredActivity,
    };
  }

  async cancelActivity(actor: CollaborationActor, id: string): Promise<RecordActivityDto> {
    const existing = await this.prisma.recordActivity.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { activityType: true },
    });
    if (!existing) throw new NotFoundException(`Activity ${id} not found`);
    assertDocumentAccess(actor, existing.documentType);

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
}
