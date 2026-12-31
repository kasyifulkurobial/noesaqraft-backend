import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { assertOwned } from '../../core/commercial/ownership';
import { MailService } from '../../common/mail/mail.service';
import type {
  CalendarAlarmDto,
  CalendarAlarmInterval,
  CalendarAlarmType,
  CalendarAttendeeDto,
  CalendarAttendeeFilterDto,
  CalendarAttendeeInput,
  CalendarAttendeeState,
  CalendarByDay,
  CalendarEventDto,
  CalendarEventTypeDto,
  CalendarHolidayType,
  CalendarPrivacy,
  CalendarPublicHolidayDto,
  CalendarQueryDto,
  CalendarRecurrenceEndType,
  CalendarRecurrenceMonthBy,
  CalendarRruleType,
  CalendarShowAs,
  CalendarVideocallSource,
  CalendarWeekday,
  CreateCalendarAlarmDto,
  CreateCalendarEventDto,
  CreateCalendarEventTypeDto,
  CreateCalendarPublicHolidayDto,
  RsvpCalendarEventDto,
  SendInvitationsDto,
  SendInvitationsResultDto,
  SyncPublicHolidaysResultDto,
  UpdateCalendarAlarmDto,
  UpdateCalendarEventDto,
  UpdateCalendarEventTypeDto,
  UpdateCalendarFiltersDto,
  UpdateCalendarPublicHolidayDto,
} from '@nusa-erp/core-manifest';
import { fetchLiveIndonesiaHolidays } from './calendar-holidays.util';
import {
  buildRecurrenceName,
  buildRruleString,
  expandOccurrenceStarts,
  normalizeRecurrenceSpec,
} from './calendar-recurrence.util';

export interface CalendarActor {
  tenantId: string;
  companyId: string;
  userId: string;
  permissions?: string[];
  isSystemAdmin?: boolean;
}

const FILTER_PALETTE = [
  '#0F4F9C',
  '#0F766E',
  '#B45309',
  '#B91C1C',
  '#1D4ED8',
  '#047857',
  '#7C2D12',
  '#475569',
];

const DEFAULT_MEETING_TYPES = [
  { name: 'Customer Meeting', colorHex: '#0F4F9C', sequence: 10 },
  { name: 'Internal Sync', colorHex: '#0F766E', sequence: 20 },
  { name: 'Product Demo', colorHex: '#B45309', sequence: 30 },
  { name: 'Follow-up Call', colorHex: '#1D4ED8', sequence: 40 },
  { name: 'Project Kickoff', colorHex: '#7C2D12', sequence: 50 },
];

const DEFAULT_ALARMS: Array<{
  name: string;
  alarmType: CalendarAlarmType;
  duration: number;
  interval: CalendarAlarmInterval;
  durationMinutes: number;
}> = [
  { name: 'Notification - 15 Minutes', alarmType: 'NOTIFICATION', duration: 15, interval: 'MINUTES', durationMinutes: 15 },
  { name: 'Notification - 30 Minutes', alarmType: 'NOTIFICATION', duration: 30, interval: 'MINUTES', durationMinutes: 30 },
  { name: 'Email - 1 Hour', alarmType: 'EMAIL', duration: 1, interval: 'HOURS', durationMinutes: 60 },
  { name: 'Email - 1 Day', alarmType: 'EMAIL', duration: 1, interval: 'DAYS', durationMinutes: 1440 },
];

const EVENT_INCLUDE = {
  organizer: { select: { id: true, fullName: true, email: true } },
  opportunity: { select: { id: true, title: true } },
  recurrence: true,
  categories: {
    include: { eventType: true },
    orderBy: { eventType: { sequence: 'asc' } as const },
  },
  alarms: {
    include: {
      alarm: {
        include: { mailTemplate: { select: { id: true, name: true } } },
      },
    },
  },
  attendees: {
    orderBy: [{ isOrganizer: 'desc' as const }, { commonName: 'asc' as const }],
  },
  _count: {
    select: { activities: true },
  },
};

function computeDurationMinutes(duration: number, interval: CalendarAlarmInterval): number {
  if (interval === 'DAYS') return duration * 24 * 60;
  if (interval === 'HOURS') return duration * 60;
  return duration;
}

function defaultAlarmName(alarmType: CalendarAlarmType, duration: number, interval: CalendarAlarmInterval, notifyResponsible = false): string {
  const typeLabel = alarmType === 'EMAIL' ? 'Email' : alarmType === 'SMS' ? 'SMS Text Message' : 'Notification';
  const unitLabel =
    interval === 'DAYS' ? (duration === 1 ? 'Day' : 'Days') : interval === 'HOURS' ? (duration === 1 ? 'Hour' : 'Hours') : duration === 1 ? 'Minute' : 'Minutes';
  return `${typeLabel} - ${duration} ${unitLabel}${notifyResponsible ? ' - Notify Responsible' : ''}`;
}

@Injectable()
export class CalendarService {
  private readonly holidaySyncAttemptedAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  private token(): string {
    return randomBytes(16).toString('hex');
  }

  private async ensureDefaults(actor: CalendarActor): Promise<void> {
    const [typeCount, alarmCount, holidayCount] = await Promise.all([
      this.prisma.calendarEventType.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId } }),
      this.prisma.calendarAlarm.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId } }),
      this.prisma.calendarPublicHoliday.count({ where: { tenantId: actor.tenantId, companyId: actor.companyId } }),
    ]);

    if (typeCount === 0) {
      await this.prisma.calendarEventType.createMany({
        data: DEFAULT_MEETING_TYPES.map((t) => ({
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          ...t,
        })),
        skipDuplicates: true,
      });
    }
    if (alarmCount === 0) {
      await this.prisma.calendarAlarm.createMany({
        data: DEFAULT_ALARMS.map((a) => ({
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          ...a,
        })),
      });
    }
    if (holidayCount === 0) {
      const yr = new Date().getUTCFullYear();
      await this.syncYearsIfMissing(actor, [yr, yr + 1]);
    }
  }

  private parseEventBounds(startRaw: string, stopRaw?: string, allday = false, durationHours?: number): { start: Date; stop: Date; duration: number } {
    const parsedStart = new Date(startRaw);
    if (Number.isNaN(parsedStart.getTime())) {
      throw new BadRequestException('Valid start date/time is required');
    }

    if (allday) {
      const s = new Date(Date.UTC(parsedStart.getUTCFullYear(), parsedStart.getUTCMonth(), parsedStart.getUTCDate(), 0, 0, 0));
      let e = stopRaw ? new Date(stopRaw) : new Date(s.getTime());
      if (Number.isNaN(e.getTime())) e = new Date(s.getTime());
      const endDay = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate(), 23, 59, 59));
      if (endDay.getTime() < s.getTime()) {
        throw new BadRequestException('Stop date cannot be earlier than start date');
      }
      const hours = Math.max(24, Math.round(((endDay.getTime() - s.getTime()) / 3_600_000) * 100) / 100);
      return { start: s, stop: endDay, duration: hours };
    }

    let stop: Date;
    if (stopRaw) {
      stop = new Date(stopRaw);
      if (Number.isNaN(stop.getTime())) {
        throw new BadRequestException('Valid stop date/time is required');
      }
    } else {
      const hours = durationHours !== undefined && durationHours > 0 ? durationHours : 1;
      stop = new Date(parsedStart.getTime() + hours * 3_600_000);
    }

    if (stop.getTime() <= parsedStart.getTime()) {
      stop = new Date(parsedStart.getTime() + 1_800_000); // min 30 min if invalid zero/negative span
    }

    const duration = Math.round(((stop.getTime() - parsedStart.getTime()) / 3_600_000) * 100) / 100;
    return { start: parsedStart, stop, duration };
  }

  private async resolveAttendees(
    db: PrismaService | Prisma.TransactionClient,
    actor: CalendarActor,
    organizerId: string | null,
    userIds: string[] = [],
    contactIds: string[] = [],
    explicitAttendees: CalendarAttendeeInput[] = [],
  ) {
    const allUserIds = Array.from(new Set([...(organizerId ? [organizerId] : []), ...userIds, ...explicitAttendees.map((a) => a.userId).filter((x): x is string => Boolean(x))]));
    const allContactIds = Array.from(new Set([...contactIds, ...explicitAttendees.map((a) => a.contactId).filter((x): x is string => Boolean(x))]));

    await assertOwned(db, actor, { user: allUserIds, contact: allContactIds });

    const [users, contacts] = await Promise.all([
      allUserIds.length > 0
        ? db.user.findMany({ where: { id: { in: allUserIds }, tenantId: actor.tenantId }, select: { id: true, fullName: true, email: true } })
        : Promise.resolve([]),
      allContactIds.length > 0
        ? db.contact.findMany({ where: { id: { in: allContactIds }, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true, name: true, email: true, phone: true, mobile: true } })
        : Promise.resolve([]),
    ]);

    const userMap = new Map(users.map((u) => [u.id, u]));
    const contactMap = new Map(contacts.map((c) => [c.id, c]));
    const stateOverrideByKey = new Map<string, CalendarAttendeeState>();
    for (const a of explicitAttendees) {
      if (a.state) {
        if (a.userId) stateOverrideByKey.set(`U:${a.userId}`, a.state);
        else if (a.contactId) stateOverrideByKey.set(`C:${a.contactId}`, a.state);
        else if (a.email) stateOverrideByKey.set(`E:${a.email.toLowerCase()}`, a.state);
      }
    }

    const seen = new Set<string>();
    const list: Array<{
      userId: string | null;
      contactId: string | null;
      commonName: string;
      email: string | null;
      phone: string | null;
      state: CalendarAttendeeState;
      isOrganizer: boolean;
    }> = [];

    for (const uid of allUserIds) {
      const u = userMap.get(uid);
      if (!u) continue;
      const key = `U:${uid}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const isOrganizer = organizerId === uid;
      list.push({
        userId: uid,
        contactId: null,
        commonName: u.fullName,
        email: u.email,
        phone: null,
        state: stateOverrideByKey.get(key) ?? (isOrganizer ? 'ACCEPTED' : 'NEEDS_ACTION'),
        isOrganizer,
      });
    }

    for (const cid of allContactIds) {
      const c = contactMap.get(cid);
      if (!c) continue;
      const key = `C:${cid}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        userId: null,
        contactId: cid,
        commonName: c.name,
        email: c.email ?? null,
        phone: c.mobile || c.phone || null,
        state: stateOverrideByKey.get(key) ?? 'NEEDS_ACTION',
        isOrganizer: false,
      });
    }

    for (const extra of explicitAttendees) {
      if (extra.userId || extra.contactId) continue;
      const email = extra.email?.trim() || null;
      const commonName = extra.commonName?.trim() || email || 'External Guest';
      const key = email ? `E:${email.toLowerCase()}` : `N:${commonName.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        userId: null,
        contactId: null,
        commonName,
        email,
        phone: null,
        state: extra.state ?? 'NEEDS_ACTION',
        isOrganizer: false,
      });
    }

    return list;
  }

  private toTypeDto(row: any, count?: number): CalendarEventTypeDto {
    return {
      id: row.id,
      companyId: row.companyId,
      name: row.name,
      colorHex: row.colorHex,
      sequence: row.sequence,
      isActive: row.isActive,
      ...(count !== undefined ? { eventCount: count } : {}),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toAlarmDto(row: any): CalendarAlarmDto {
    return {
      id: row.id,
      companyId: row.companyId,
      name: row.name,
      alarmType: row.alarmType as CalendarAlarmType,
      duration: row.duration,
      interval: row.interval as CalendarAlarmInterval,
      durationMinutes: row.durationMinutes,
      mailTemplateId: row.mailTemplateId ?? null,
      mailTemplateName: row.mailTemplate?.name ?? null,
      body: row.body ?? null,
      notifyResponsible: row.notifyResponsible,
      isActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toEventDto(row: any, actor: CalendarActor): CalendarEventDto {
    const attendees: CalendarAttendeeDto[] = (row.attendees ?? []).map((a: any) => ({
      id: a.id,
      eventId: a.eventId,
      userId: a.userId ?? null,
      contactId: a.contactId ?? null,
      commonName: a.commonName,
      email: a.email ?? null,
      phone: a.phone ?? null,
      state: a.state as CalendarAttendeeState,
      availability: (a.availability as CalendarShowAs) || 'BUSY',
      accessToken: a.accessToken,
      isOrganizer: Boolean(a.isOrganizer),
    }));

    const isParticipant =
      actor.isSystemAdmin ||
      row.organizerId === actor.userId ||
      attendees.some((a) => a.userId === actor.userId);
    const masked = row.privacy === 'PRIVATE' && !isParticipant;

    const currentAttendee = attendees.find((a) => a.userId === actor.userId) ?? null;
    const acceptedCount = attendees.filter((a) => a.state === 'ACCEPTED').length;
    const declinedCount = attendees.filter((a) => a.state === 'DECLINED').length;
    const tentativeCount = attendees.filter((a) => a.state === 'TENTATIVE').length;
    const awaitingCount = attendees.filter((a) => a.state === 'NEEDS_ACTION').length;
    const otherActive = attendees.some((a) => a.userId !== actor.userId && a.state !== 'DECLINED');

    return {
      id: row.id,
      companyId: row.companyId,
      name: masked ? (row.showAs === 'BUSY' ? 'Busy (Private)' : 'Private Event') : row.name,
      description: masked ? null : (row.description ?? null),
      notes: masked ? null : (row.notes ?? null),
      location: masked ? null : (row.location ?? null),
      videocallSource: (row.videocallSource as CalendarVideocallSource) || 'NONE',
      videocallLocation: masked ? null : (row.videocallLocation ?? null),
      accessToken: row.accessToken,
      organizerId: row.organizerId ?? null,
      organizerName: row.organizer?.fullName ?? null,
      start: row.start.toISOString(),
      stop: row.stop.toISOString(),
      allday: Boolean(row.allday),
      duration: Number(row.duration),
      privacy: row.privacy as CalendarPrivacy,
      showAs: row.showAs as CalendarShowAs,
      isActive: Boolean(row.isActive),
      documentType: masked ? null : (row.documentType ?? null),
      documentId: masked ? null : (row.documentId ?? null),
      documentNumber: masked ? null : (row.documentNumber ?? null),
      opportunityId: masked ? null : (row.opportunityId ?? null),
      opportunityTitle: masked ? null : (row.opportunity?.title ?? null),
      recurrency: Boolean(row.recurrency),
      recurrenceId: row.recurrenceId ?? null,
      followRecurrence: Boolean(row.followRecurrence),
      recurrence: row.recurrence
        ? {
            id: row.recurrence.id,
            name: row.recurrence.name,
            eventTz: row.recurrence.eventTz,
            rrule: row.recurrence.rrule,
            rruleType: row.recurrence.rruleType as CalendarRruleType,
            endType: row.recurrence.endType as CalendarRecurrenceEndType,
            interval: row.recurrence.interval,
            count: row.recurrence.count,
            mon: row.recurrence.mon,
            tue: row.recurrence.tue,
            wed: row.recurrence.wed,
            thu: row.recurrence.thu,
            fri: row.recurrence.fri,
            sat: row.recurrence.sat,
            sun: row.recurrence.sun,
            monthBy: row.recurrence.monthBy as CalendarRecurrenceMonthBy,
            day: row.recurrence.day,
            weekday: (row.recurrence.weekday as CalendarWeekday | null) ?? null,
            byday: (row.recurrence.byday as CalendarByDay | null) ?? null,
            until: row.recurrence.until ? row.recurrence.until.toISOString().slice(0, 10) : null,
          }
        : null,
      categIds: masked ? [] : (row.categories ?? []).map((c: any) => c.eventTypeId),
      categories: masked ? [] : (row.categories ?? []).map((c: any) => this.toTypeDto(c.eventType)),
      alarmIds: masked ? [] : (row.alarms ?? []).map((a: any) => a.alarmId),
      alarms: masked ? [] : (row.alarms ?? []).map((a: any) => this.toAlarmDto(a.alarm)),
      attendees: masked ? [] : attendees,
      attendeesCount: attendees.length,
      acceptedCount,
      declinedCount,
      tentativeCount,
      awaitingCount,
      currentAttendeeState: currentAttendee?.state ?? null,
      shouldShowStatus: Boolean(currentAttendee && attendees.some((a) => a.userId !== actor.userId)),
      isOrganizerAlone: attendees.length > 1 && !otherActive,
      activityCount: row._count?.activities ?? 0,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------

  async listEvents(
    actor: CalendarActor,
    query: Omit<CalendarQueryDto, 'userIds' | 'contactIds' | 'categIds' | 'includeArchived'> & {
      userIds?: string | string[];
      contactIds?: string | string[];
      categIds?: string | string[];
      includeArchived?: boolean | string;
    },
  ) {
    await this.ensureDefaults(actor);

    const parseIds = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter(Boolean) : typeof v === 'string' && v.trim() ? v.split(',').map((s) => s.trim()).filter(Boolean) : [];

    const userIds = parseIds(query.userIds);
    const contactIds = parseIds(query.contactIds);
    const categIds = parseIds(query.categIds);
    const includeArchived = query.includeArchived === true || query.includeArchived === 'true' || query.includeArchived === '1';

    const where: Prisma.CalendarEventWhereInput = {
      tenantId: actor.tenantId,
      companyId: actor.companyId,
    };

    if (query.filter === 'ARCHIVED') {
      where.isActive = false;
    } else if (!includeArchived) {
      where.isActive = true;
    }

    if (query.startFrom && query.startTo) {
      where.AND = [
        { start: { lte: new Date(query.startTo) } },
        { stop: { gte: new Date(query.startFrom) } },
      ];
    } else if (query.startFrom) {
      where.stop = { gte: new Date(query.startFrom) };
    } else if (query.startTo) {
      where.start = { lte: new Date(query.startTo) };
    }

    if (query.filter === 'MY') {
      where.OR = [
        { organizerId: actor.userId },
        { attendees: { some: { userId: actor.userId } } },
      ];
    } else if (query.filter === 'BUSY' || query.filter === 'FREE') {
      where.showAs = query.filter;
    } else if (query.filter === 'PUBLIC' || query.filter === 'PRIVATE' || query.filter === 'CONFIDENTIAL') {
      where.privacy = query.filter;
    } else if (query.filter === 'RECURRENT') {
      where.recurrency = true;
    }

    if (userIds.length > 0 && contactIds.length > 0) {
      where.OR = [
        { organizerId: { in: userIds } },
        { attendees: { some: { userId: { in: userIds } } } },
        { attendees: { some: { contactId: { in: contactIds } } } },
      ];
    } else if (userIds.length > 0) {
      where.OR = [
        { organizerId: { in: userIds } },
        { attendees: { some: { userId: { in: userIds } } } },
      ];
    } else if (contactIds.length > 0) {
      where.attendees = { some: { contactId: { in: contactIds } } };
    }

    if (categIds.length > 0) {
      where.categories = { some: { eventTypeId: { in: categIds } } };
    }

    if (query.opportunityId) {
      where.opportunityId = query.opportunityId;
    }
    if (query.documentType) {
      where.documentType = query.documentType;
    }
    if (query.documentId) {
      where.documentId = query.documentId;
    }

    const q = query.search?.trim();
    if (q) {
      const searchOr: Prisma.CalendarEventWhereInput[] = [
        { name: { contains: q, mode: 'insensitive' } },
        { location: { contains: q, mode: 'insensitive' } },
        { documentNumber: { contains: q, mode: 'insensitive' } },
        { attendees: { some: { commonName: { contains: q, mode: 'insensitive' } } } },
      ];
      where.AND = [...(Array.isArray(where.AND) ? where.AND : []), { OR: searchOr }];
    }

    const limit = Math.min(500, Math.max(1, Number(query.limit ?? 200) || 200));
    const offset = Math.max(0, Number(query.offset ?? 0) || 0);

    const [total, rows] = await Promise.all([
      this.prisma.calendarEvent.count({ where }),
      this.prisma.calendarEvent.findMany({
        where,
        include: EVENT_INCLUDE,
        orderBy: [{ start: 'asc' }, { name: 'asc' }],
        take: limit,
        skip: offset,
      }),
    ]);

    return {
      data: rows.map((r) => this.toEventDto(r, actor)),
      meta: { total, limit, offset },
    };
  }

  async getEvent(actor: CalendarActor, id: string): Promise<CalendarEventDto> {
    const row = await this.prisma.calendarEvent.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: EVENT_INCLUDE,
    });
    if (!row) throw new NotFoundException(`Calendar event ${id} not found`);
    return this.toEventDto(row, actor);
  }

  private async validateLinkedEntities(
    db: PrismaService | Prisma.TransactionClient,
    actor: CalendarActor,
    dto: { organizerId?: string | null; opportunityId?: string | null; alarmIds?: string[]; categIds?: string[] },
  ) {
    if (dto.organizerId) await assertOwned(db, actor, { user: [dto.organizerId] });
    if (dto.opportunityId) {
      const opp = await db.crmRecord.findFirst({
        where: { id: dto.opportunityId, tenantId: actor.tenantId, companyId: actor.companyId },
        select: { id: true },
      });
      if (!opp) throw new BadRequestException('Selected opportunity was not found in the active company');
    }
    if (dto.alarmIds?.length) {
      const found = await db.calendarAlarm.count({
        where: { id: { in: dto.alarmIds }, tenantId: actor.tenantId, companyId: actor.companyId },
      });
      if (found !== new Set(dto.alarmIds).size) {
        throw new BadRequestException('One or more selected reminders were not found');
      }
    }
    if (dto.categIds?.length) {
      const found = await db.calendarEventType.count({
        where: { id: { in: dto.categIds }, tenantId: actor.tenantId, companyId: actor.companyId },
      });
      if (found !== new Set(dto.categIds).size) {
        throw new BadRequestException('One or more selected meeting types were not found');
      }
    }
  }

  async createEvent(actor: CalendarActor, dto: CreateCalendarEventDto): Promise<CalendarEventDto> {
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('Meeting subject is required');

    const organizerId = dto.organizerId === undefined ? actor.userId : dto.organizerId;
    const { start, stop, duration } = this.parseEventBounds(dto.start, dto.stop, dto.allday ?? false, dto.duration);

    const createdId = await this.prisma.$transaction(async (tx) => {
      await this.validateLinkedEntities(tx, actor, {
        organizerId,
        opportunityId: dto.opportunityId,
        alarmIds: dto.alarmIds,
        categIds: dto.categIds,
      });

      const attendees = await this.resolveAttendees(
        tx,
        actor,
        organizerId,
        dto.userIds ?? [],
        dto.contactIds ?? [],
        dto.attendees ?? [],
      );

      const alarmIds = Array.from(new Set(dto.alarmIds ?? []));
      const categIds = Array.from(new Set(dto.categIds ?? []));
      const videocallSource: CalendarVideocallSource = dto.videocallSource ?? (dto.videocallLocation ? 'CUSTOM' : 'NONE');
      const showAs: CalendarShowAs = dto.showAs ?? 'BUSY';
      const privacy: CalendarPrivacy = dto.privacy ?? 'PUBLIC';

      let recurrenceId: string | null = null;
      let occurrenceStarts: Date[] = [start];

      if (dto.recurrency) {
        const spec = normalizeRecurrenceSpec(start, dto);
        const rec = await tx.calendarRecurrence.create({
          data: {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            name: buildRecurrenceName(spec),
            eventTz: spec.eventTz,
            rrule: buildRruleString(spec),
            rruleType: spec.rruleType,
            endType: spec.endType,
            interval: spec.interval,
            count: spec.count,
            mon: spec.mon,
            tue: spec.tue,
            wed: spec.wed,
            thu: spec.thu,
            fri: spec.fri,
            sat: spec.sat,
            sun: spec.sun,
            monthBy: spec.monthBy,
            day: spec.day,
            weekday: spec.weekday,
            byday: spec.byday,
            until: spec.until,
          },
        });
        recurrenceId = rec.id;
        occurrenceStarts = expandOccurrenceStarts(start, spec);
        if (occurrenceStarts.length === 0) occurrenceStarts = [start];
      }

      const spanMs = stop.getTime() - start.getTime();
      let firstEventId = '';

      for (let idx = 0; idx < occurrenceStarts.length; idx++) {
        const occStart = occurrenceStarts[idx]!;
        const occStop = new Date(occStart.getTime() + spanMs);
        const eventToken = this.token();
        const videocallLocation =
          videocallSource === 'DISCUSS'
            ? dto.videocallLocation?.trim() || `/calendar/join/${eventToken}`
            : videocallSource === 'CUSTOM'
              ? dto.videocallLocation?.trim() || null
              : null;

        const created = await tx.calendarEvent.create({
          data: {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            name,
            description: dto.description?.trim() || null,
            notes: dto.notes?.trim() || null,
            location: dto.location?.trim() || null,
            videocallSource,
            videocallLocation,
            accessToken: eventToken,
            organizerId,
            start: occStart,
            stop: occStop,
            allday: dto.allday ?? false,
            duration,
            privacy,
            showAs,
            isActive: dto.isActive ?? true,
            documentType: dto.documentType || (dto.opportunityId ? 'CRM_RECORD' : null),
            documentId: dto.documentId || dto.opportunityId || null,
            documentNumber: dto.documentNumber || null,
            opportunityId: dto.opportunityId || null,
            recurrency: Boolean(dto.recurrency),
            recurrenceId,
            followRecurrence: Boolean(dto.recurrency),
            categories: categIds.length > 0 ? { create: categIds.map((eventTypeId) => ({ eventTypeId })) } : undefined,
            alarms: alarmIds.length > 0 ? { create: alarmIds.map((alarmId) => ({ alarmId })) } : undefined,
            attendees:
              attendees.length > 0
                ? {
                    create: attendees.map((a) => ({
                      tenantId: actor.tenantId,
                      companyId: actor.companyId,
                      userId: a.userId,
                      contactId: a.contactId,
                      commonName: a.commonName,
                      email: a.email,
                      phone: a.phone,
                      state: a.state,
                      availability: showAs,
                      accessToken: this.token(),
                      isOrganizer: a.isOrganizer,
                    })),
                  }
                : undefined,
          },
        });

        if (idx === 0) firstEventId = created.id;
      }

      if (recurrenceId && firstEventId) {
        await tx.calendarRecurrence.update({
          where: { id: recurrenceId },
          data: { baseEventId: firstEventId },
        });
      }

      return firstEventId;
    });

    return this.getEvent(actor, createdId);
  }

  async updateEvent(actor: CalendarActor, id: string, dto: UpdateCalendarEventDto): Promise<CalendarEventDto> {
    const existing = await this.prisma.calendarEvent.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { ...EVENT_INCLUDE, recurrence: true },
    });
    if (!existing) throw new NotFoundException(`Calendar event ${id} not found`);

    if (dto.version !== undefined && dto.version !== existing.version) {
      throw new ConflictException('This meeting was modified by another user. Reload before saving.');
    }

    const scope = dto.recurrenceUpdate ?? 'SELF_ONLY';
    const nextStartRaw = dto.start ?? existing.start.toISOString();
    const nextStopRaw =
      dto.stop !== undefined
        ? dto.stop
        : dto.start !== undefined || dto.duration !== undefined || dto.allday !== undefined
          ? undefined
          : existing.stop.toISOString();
    const nextAllday = dto.allday ?? existing.allday;
    const { start, stop, duration } = this.parseEventBounds(
      nextStartRaw,
      nextStopRaw,
      nextAllday,
      dto.duration ?? Number(existing.duration),
    );

    const organizerId = dto.organizerId !== undefined ? dto.organizerId : existing.organizerId;
    const showAs = (dto.showAs ?? existing.showAs) as CalendarShowAs;
    const privacy = (dto.privacy ?? existing.privacy) as CalendarPrivacy;
    const videocallSource = (dto.videocallSource ?? existing.videocallSource) as CalendarVideocallSource;
    const videocallLocation =
      videocallSource === 'NONE'
        ? null
        : videocallSource === 'DISCUSS'
          ? dto.videocallLocation?.trim() || existing.videocallLocation || `/calendar/join/${existing.accessToken}`
          : dto.videocallLocation !== undefined
            ? dto.videocallLocation?.trim() || null
            : existing.videocallLocation;

    await this.prisma.$transaction(async (tx) => {
      await this.validateLinkedEntities(tx, actor, {
        organizerId,
        opportunityId: dto.opportunityId !== undefined ? dto.opportunityId : existing.opportunityId,
        alarmIds: dto.alarmIds,
        categIds: dto.categIds,
      });

      const targetEvents =
        existing.recurrenceId && scope === 'ALL_EVENTS'
          ? await tx.calendarEvent.findMany({ where: { recurrenceId: existing.recurrenceId, tenantId: actor.tenantId, companyId: actor.companyId }, select: { id: true, start: true, stop: true } })
          : existing.recurrenceId && scope === 'FUTURE_EVENTS'
            ? await tx.calendarEvent.findMany({ where: { recurrenceId: existing.recurrenceId, tenantId: actor.tenantId, companyId: actor.companyId, start: { gte: existing.start } }, select: { id: true, start: true, stop: true } })
            : [{ id: existing.id, start: existing.start, stop: existing.stop }];

      const targetIds = targetEvents.map((e) => e.id);
      const timeShiftMs = start.getTime() - existing.start.getTime();
      const spanMs = stop.getTime() - start.getTime();

      const scalarUpdate = {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
        ...(dto.location !== undefined ? { location: dto.location?.trim() || null } : {}),
        videocallSource,
        videocallLocation,
        organizerId,
        privacy,
        showAs,
        allday: nextAllday,
        duration,
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.opportunityId !== undefined ? { opportunityId: dto.opportunityId || null } : {}),
        ...(dto.documentType !== undefined ? { documentType: dto.documentType || null } : {}),
        ...(dto.documentId !== undefined ? { documentId: dto.documentId || null } : {}),
        ...(dto.documentNumber !== undefined ? { documentNumber: dto.documentNumber || null } : {}),
        ...(existing.recurrenceId && scope === 'SELF_ONLY' && dto.recurrency === false
          ? { recurrency: false, followRecurrence: false, recurrenceId: null }
          : {}),
      };

      for (const target of targetEvents) {
        const occStart =
          target.id === existing.id
            ? start
            : scope === 'FUTURE_EVENTS' || scope === 'ALL_EVENTS'
              ? new Date(target.start.getTime() + timeShiftMs)
              : target.start;
        const occStop = new Date(occStart.getTime() + spanMs);

        await tx.calendarEvent.update({
          where: { id: target.id },
          data: {
            ...scalarUpdate,
            start: occStart,
            stop: occStop,
            version: { increment: 1 },
          },
        });
      }

      if (dto.categIds !== undefined) {
        const categIds = Array.from(new Set(dto.categIds));
        await tx.calendarEventCategory.deleteMany({ where: { eventId: { in: targetIds } } });
        if (categIds.length > 0) {
          await tx.calendarEventCategory.createMany({
            data: targetIds.flatMap((eventId) => categIds.map((eventTypeId) => ({ eventId, eventTypeId }))),
          });
        }
      }

      if (dto.alarmIds !== undefined) {
        const alarmIds = Array.from(new Set(dto.alarmIds));
        await tx.calendarEventAlarm.deleteMany({ where: { eventId: { in: targetIds } } });
        if (alarmIds.length > 0) {
          await tx.calendarEventAlarm.createMany({
            data: targetIds.flatMap((eventId) => alarmIds.map((alarmId) => ({ eventId, alarmId }))),
          });
        }
      }

      if (dto.userIds !== undefined || dto.contactIds !== undefined || dto.attendees !== undefined || dto.organizerId !== undefined) {
        const resolved = await this.resolveAttendees(
          tx,
          actor,
          organizerId,
          dto.userIds ?? existing.attendees.map((a) => a.userId).filter((x): x is string => Boolean(x)),
          dto.contactIds ?? existing.attendees.map((a) => a.contactId).filter((x): x is string => Boolean(x)),
          dto.attendees ?? [],
        );
        await tx.calendarAttendee.deleteMany({ where: { eventId: { in: targetIds } } });
        if (resolved.length > 0) {
          await tx.calendarAttendee.createMany({
            data: targetIds.flatMap((eventId) =>
              resolved.map((a) => ({
                tenantId: actor.tenantId,
                companyId: actor.companyId,
                eventId,
                userId: a.userId,
                contactId: a.contactId,
                commonName: a.commonName,
                email: a.email,
                phone: a.phone,
                state: a.state,
                availability: showAs,
                accessToken: this.token(),
                isOrganizer: a.isOrganizer,
              })),
            ),
          });
        }
      }

      // Turning on recurrence on a single existing event generates remaining occurrences cleanly
      if (dto.recurrency === true && !existing.recurrenceId) {
        const spec = normalizeRecurrenceSpec(start, dto);
        const rec = await tx.calendarRecurrence.create({
          data: {
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            name: buildRecurrenceName(spec),
            baseEventId: existing.id,
            eventTz: spec.eventTz,
            rrule: buildRruleString(spec),
            rruleType: spec.rruleType,
            endType: spec.endType,
            interval: spec.interval,
            count: spec.count,
            mon: spec.mon,
            tue: spec.tue,
            wed: spec.wed,
            thu: spec.thu,
            fri: spec.fri,
            sat: spec.sat,
            sun: spec.sun,
            monthBy: spec.monthBy,
            day: spec.day,
            weekday: spec.weekday,
            byday: spec.byday,
            until: spec.until,
          },
        });

        await tx.calendarEvent.update({
          where: { id: existing.id },
          data: { recurrency: true, recurrenceId: rec.id, followRecurrence: true },
        });

        const fresh = await tx.calendarEvent.findUnique({ where: { id: existing.id }, include: EVENT_INCLUDE });
        const starts = expandOccurrenceStarts(start, spec);
        for (let i = 1; i < starts.length; i++) {
          const occStart = starts[i]!;
          const occStop = new Date(occStart.getTime() + spanMs);
          await tx.calendarEvent.create({
            data: {
              tenantId: actor.tenantId,
              companyId: actor.companyId,
              name: fresh?.name || existing.name,
              description: fresh?.description || null,
              notes: fresh?.notes || null,
              location: fresh?.location || null,
              videocallSource: fresh?.videocallSource || 'NONE',
              videocallLocation: fresh?.videocallLocation || null,
              accessToken: this.token(),
              organizerId,
              start: occStart,
              stop: occStop,
              allday: nextAllday,
              duration,
              privacy,
              showAs,
              isActive: fresh?.isActive ?? true,
              documentType: fresh?.documentType ?? null,
              documentId: fresh?.documentId ?? null,
              documentNumber: fresh?.documentNumber ?? null,
              opportunityId: fresh?.opportunityId ?? null,
              recurrency: true,
              recurrenceId: rec.id,
              followRecurrence: true,
              categories: fresh?.categories.length
                ? { create: fresh.categories.map((c) => ({ eventTypeId: c.eventTypeId })) }
                : undefined,
              alarms: fresh?.alarms.length
                ? { create: fresh.alarms.map((a) => ({ alarmId: a.alarmId })) }
                : undefined,
              attendees: fresh?.attendees.length
                ? {
                    create: fresh.attendees.map((a) => ({
                      tenantId: actor.tenantId,
                      companyId: actor.companyId,
                      userId: a.userId,
                      contactId: a.contactId,
                      commonName: a.commonName,
                      email: a.email,
                      phone: a.phone,
                      state: a.state,
                      availability: showAs,
                      accessToken: this.token(),
                      isOrganizer: a.isOrganizer,
                    })),
                  }
                : undefined,
            },
          });
        }
      }
    });

    return this.getEvent(actor, id);
  }

  async deleteEvent(actor: CalendarActor, id: string, scope: 'SELF_ONLY' | 'FUTURE_EVENTS' | 'ALL_EVENTS' = 'SELF_ONLY') {
    const existing = await this.prisma.calendarEvent.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!existing) throw new NotFoundException(`Calendar event ${id} not found`);

    if (existing.recurrenceId && scope === 'ALL_EVENTS') {
      const deleted = await this.prisma.calendarEvent.deleteMany({
        where: { recurrenceId: existing.recurrenceId, tenantId: actor.tenantId, companyId: actor.companyId },
      });
      await this.prisma.calendarRecurrence.deleteMany({ where: { id: existing.recurrenceId } });
      return { deleted: deleted.count };
    }

    if (existing.recurrenceId && scope === 'FUTURE_EVENTS') {
      const deleted = await this.prisma.calendarEvent.deleteMany({
        where: {
          recurrenceId: existing.recurrenceId,
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          start: { gte: existing.start },
        },
      });
      return { deleted: deleted.count };
    }

    await this.prisma.calendarEvent.delete({ where: { id } });
    return { deleted: 1 };
  }

  async rsvpEvent(actor: CalendarActor, id: string, dto: RsvpCalendarEventDto): Promise<CalendarEventDto> {
    const event = await this.prisma.calendarEvent.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { attendees: true },
    });
    if (!event) throw new NotFoundException(`Calendar event ${id} not found`);

    const target = dto.attendeeId
      ? event.attendees.find((a) => a.id === dto.attendeeId)
      : event.attendees.find((a) => a.userId === actor.userId);

    if (!target) {
      if (dto.attendeeId) {
        throw new NotFoundException('Attendee not found on this meeting');
      }
      // Allow a permitted user to RSVP by joining attendee list seamlessly
      const user = await this.prisma.user.findUnique({ where: { id: actor.userId }, select: { fullName: true, email: true } });
      if (!user) throw new ForbiddenException('Active user not found');
      await this.prisma.calendarAttendee.create({
        data: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          eventId: id,
          userId: actor.userId,
          commonName: user.fullName,
          email: user.email,
          state: dto.state,
          availability: event.showAs,
          accessToken: this.token(),
          isOrganizer: event.organizerId === actor.userId,
        },
      });
    } else {
      await this.prisma.calendarAttendee.update({
        where: { id: target.id },
        data: { state: dto.state },
      });
    }

    await this.prisma.chatterMessage.create({
      data: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        documentType: 'CALENDAR_EVENT',
        documentId: id,
        messageType: 'TRACKING',
        body: `Updated response to ${dto.state.replace('_', ' ').toLowerCase()}`,
        authorId: actor.userId,
      },
    });

    return this.getEvent(actor, id);
  }

  async sendInvitations(actor: CalendarActor, id: string, dto: SendInvitationsDto): Promise<SendInvitationsResultDto> {
    const event = await this.prisma.calendarEvent.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
      include: { attendees: true },
    });
    if (!event) throw new NotFoundException(`Calendar event ${id} not found`);

    const recipients = (event.attendees ?? []).filter((a) => {
      if (!a.email) return false;
      if (dto.attendeeIds?.length) return dto.attendeeIds.includes(a.id);
      return a.userId !== actor.userId;
    });

    let sentCount = 0;
    let failedCount = 0;
    const when = event.allday
      ? event.start.toISOString().slice(0, 10)
      : `${event.start.toISOString().replace('T', ' ').slice(0, 16)} UTC`;

    for (const r of recipients) {
      try {
        await this.mailService.sendDocumentEmail(
          { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId },
          {
            recipientEmail: r.email!,
            recipientName: r.commonName,
            subject: `Invitation: ${event.name} (${when})`,
            bodyText: [
              `You are invited to: ${event.name}`,
              `When: ${when}`,
              event.location ? `Where: ${event.location}` : null,
              event.videocallLocation ? `Video Call: ${event.videocallLocation}` : null,
              dto.message ? `\nNote:\n${dto.message}` : null,
            ]
              .filter(Boolean)
              .join('\n'),
            documentType: 'CALENDAR_EVENT',
            documentId: event.id,
            documentNumber: event.name.slice(0, 50),
          },
        );
        sentCount += 1;
      } catch {
        // sendDocumentEmail already logs the attempt in MailLog when SMTP is not configured
        failedCount += 1;
      }
    }

    await this.prisma.chatterMessage.create({
      data: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        documentType: 'CALENDAR_EVENT',
        documentId: id,
        messageType: 'TRACKING',
        body: `Sent calendar invitations to ${recipients.length} attendee(s) (${sentCount} delivered, ${failedCount} logged offline).`,
        authorId: actor.userId,
      },
    });

    return {
      sentCount,
      failedCount,
      message:
        recipients.length === 0
          ? 'No attendees with email addresses selected.'
          : sentCount > 0
            ? `Sent invitations to ${sentCount} attendee(s).`
            : `Logged ${failedCount} invitation(s) offline (SMTP not configured).`,
    };
  }

  // ---------------------------------------------------------------------------
  // Attendee Filters (Odoo calendar.filters right/left attendee list)
  // ---------------------------------------------------------------------------

  async getFilters(actor: CalendarActor): Promise<CalendarAttendeeFilterDto[]> {
    const [saved, users] = await Promise.all([
      this.prisma.calendarFilter.findMany({
        where: { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId },
        include: {
          targetUser: { select: { id: true, fullName: true, email: true } },
          targetContact: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.membership.findMany({
        where: { tenantId: actor.tenantId, companyId: actor.companyId, isActive: true },
        include: { user: { select: { id: true, fullName: true, email: true } } },
        take: 20,
      }),
    ]);

    if (saved.length === 0 && users.length > 0) {
      const defaults = users.map((m, i) => ({
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        userId: actor.userId,
        targetUserId: m.userId,
        active: m.userId === actor.userId,
        colorHex: FILTER_PALETTE[i % FILTER_PALETTE.length]!,
      }));
      await this.prisma.calendarFilter.createMany({ data: defaults });
      return this.getFilters(actor);
    }

    return saved.map((f, idx) => ({
      id: f.id,
      userId: f.targetUserId ?? null,
      contactId: f.targetContactId ?? null,
      label: f.targetUser?.fullName || f.targetContact?.name || 'Calendar',
      email: f.targetUser?.email || f.targetContact?.email || null,
      active: f.active,
      colorHex: f.colorHex || FILTER_PALETTE[idx % FILTER_PALETTE.length]!,
      isSelf: f.targetUserId === actor.userId,
    }));
  }

  async updateFilters(actor: CalendarActor, dto: UpdateCalendarFiltersDto): Promise<CalendarAttendeeFilterDto[]> {
    const targetUsers = (dto.filters ?? []).map((f) => f.userId).filter((x): x is string => Boolean(x));
    const targetContacts = (dto.filters ?? []).map((f) => f.contactId).filter((x): x is string => Boolean(x));
    await assertOwned(this.prisma, actor, { user: targetUsers, contact: targetContacts });

    await this.prisma.$transaction(async (tx) => {
      await tx.calendarFilter.deleteMany({
        where: { tenantId: actor.tenantId, companyId: actor.companyId, userId: actor.userId },
      });
      if (dto.filters.length > 0) {
        await tx.calendarFilter.createMany({
          data: dto.filters.map((f, idx) => ({
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            userId: actor.userId,
            targetUserId: f.userId || null,
            targetContactId: f.contactId || null,
            active: f.active ?? true,
            colorHex: f.colorHex || FILTER_PALETTE[idx % FILTER_PALETTE.length]!,
          })),
        });
      }
    });

    return this.getFilters(actor);
  }

  // ---------------------------------------------------------------------------
  // Reminders / Alarms (calendar.alarm)
  // ---------------------------------------------------------------------------

  async listAlarms(actor: CalendarActor, includeInactive = false): Promise<CalendarAlarmDto[]> {
    await this.ensureDefaults(actor);
    const rows = await this.prisma.calendarAlarm.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      include: { mailTemplate: { select: { id: true, name: true } } },
      orderBy: [{ durationMinutes: 'asc' }, { name: 'asc' }],
    });
    return rows.map((r) => this.toAlarmDto(r));
  }

  async createAlarm(actor: CalendarActor, dto: CreateCalendarAlarmDto): Promise<CalendarAlarmDto> {
    const alarmType: CalendarAlarmType = dto.alarmType ?? 'NOTIFICATION';
    const interval: CalendarAlarmInterval = dto.interval ?? 'MINUTES';
    const duration = Math.max(0, Number(dto.duration ?? 15) || 0);
    const durationMinutes = computeDurationMinutes(duration, interval);
    const name = dto.name?.trim() || defaultAlarmName(alarmType, duration, interval, dto.notifyResponsible ?? false);

    if (dto.mailTemplateId) {
      const tpl = await this.prisma.mailTemplate.findFirst({
        where: { id: dto.mailTemplateId, tenantId: actor.tenantId, OR: [{ companyId: actor.companyId }, { companyId: null }] },
      });
      if (!tpl) throw new BadRequestException('Selected mail template was not found');
    }

    const row = await this.prisma.calendarAlarm.create({
      data: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        name,
        alarmType,
        duration,
        interval,
        durationMinutes,
        mailTemplateId: alarmType === 'EMAIL' ? (dto.mailTemplateId || null) : null,
        body: dto.body?.trim() || null,
        notifyResponsible: dto.notifyResponsible ?? false,
        isActive: dto.isActive ?? true,
      },
      include: { mailTemplate: { select: { id: true, name: true } } },
    });
    return this.toAlarmDto(row);
  }

  async updateAlarm(actor: CalendarActor, id: string, dto: UpdateCalendarAlarmDto): Promise<CalendarAlarmDto> {
    const existing = await this.prisma.calendarAlarm.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!existing) throw new NotFoundException(`Calendar reminder ${id} not found`);

    const alarmType = (dto.alarmType ?? existing.alarmType) as CalendarAlarmType;
    const interval = (dto.interval ?? existing.interval) as CalendarAlarmInterval;
    const duration = dto.duration !== undefined ? Math.max(0, Number(dto.duration) || 0) : existing.duration;
    const durationMinutes = computeDurationMinutes(duration, interval);

    const notifyResponsible = dto.notifyResponsible ?? existing.notifyResponsible;
    const row = await this.prisma.calendarAlarm.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() || defaultAlarmName(alarmType, duration, interval, notifyResponsible) } : {}),
        alarmType,
        duration,
        interval,
        durationMinutes,
        ...(dto.mailTemplateId !== undefined ? { mailTemplateId: alarmType === 'EMAIL' ? (dto.mailTemplateId || null) : null } : {}),
        ...(dto.body !== undefined ? { body: dto.body?.trim() || null } : {}),
        ...(dto.notifyResponsible !== undefined ? { notifyResponsible: dto.notifyResponsible } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      include: { mailTemplate: { select: { id: true, name: true } } },
    });
    return this.toAlarmDto(row);
  }

  async deleteAlarm(actor: CalendarActor, id: string) {
    const existing = await this.prisma.calendarAlarm.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!existing) throw new NotFoundException(`Calendar reminder ${id} not found`);
    await this.prisma.calendarAlarm.delete({ where: { id } });
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------
  // Meeting Types / Tags (calendar.event.type)
  // ---------------------------------------------------------------------------

  async listEventTypes(actor: CalendarActor, includeInactive = false): Promise<CalendarEventTypeDto[]> {
    await this.ensureDefaults(actor);
    const rows = await this.prisma.calendarEventType.findMany({
      where: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        ...(includeInactive ? {} : { isActive: true }),
      },
      include: { _count: { select: { events: true } } },
      orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
    });
    return rows.map((r) => this.toTypeDto(r, r._count.events));
  }

  async createEventType(actor: CalendarActor, dto: CreateCalendarEventTypeDto): Promise<CalendarEventTypeDto> {
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('Meeting type name is required');
    const row = await this.prisma.calendarEventType.create({
      data: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        name,
        colorHex: dto.colorHex?.trim() || '#0F4F9C',
        sequence: dto.sequence ?? 10,
        isActive: dto.isActive ?? true,
      },
      include: { _count: { select: { events: true } } },
    });
    return this.toTypeDto(row, row._count.events);
  }

  async updateEventType(actor: CalendarActor, id: string, dto: UpdateCalendarEventTypeDto): Promise<CalendarEventTypeDto> {
    const existing = await this.prisma.calendarEventType.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!existing) throw new NotFoundException(`Meeting type ${id} not found`);
    const row = await this.prisma.calendarEventType.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.colorHex !== undefined ? { colorHex: dto.colorHex.trim() } : {}),
        ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      include: { _count: { select: { events: true } } },
    });
    return this.toTypeDto(row, row._count.events);
  }

  async deleteEventType(actor: CalendarActor, id: string) {
    const existing = await this.prisma.calendarEventType.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!existing) throw new NotFoundException(`Meeting type ${id} not found`);
    await this.prisma.calendarEventType.delete({ where: { id } });
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------
  // Related counts for Contact & CRM Smart Buttons
  // ---------------------------------------------------------------------------

  async getRelatedSummary(actor: CalendarActor, opts: { contactId?: string; opportunityId?: string; documentType?: string; documentId?: string }) {
    const where: Prisma.CalendarEventWhereInput = {
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      isActive: true,
    };
    if (opts.contactId) {
      where.OR = [
        { attendees: { some: { contactId: opts.contactId } } },
        { documentType: 'CONTACT', documentId: opts.contactId },
      ];
    } else if (opts.opportunityId) {
      where.OR = [
        { opportunityId: opts.opportunityId },
        { documentType: 'CRM_RECORD', documentId: opts.opportunityId },
      ];
    } else if (opts.documentType && opts.documentId) {
      where.documentType = opts.documentType;
      where.documentId = opts.documentId;
    }

    const total = await this.prisma.calendarEvent.count({ where });
    return { total };
  }

  // ---------------------------------------------------------------------------
  // Indonesia Public Holidays & Cuti Bersama
  // ---------------------------------------------------------------------------

  private toHolidayDto(row: any): CalendarPublicHolidayDto {
    return {
      id: row.id,
      companyId: row.companyId,
      name: row.name,
      date: row.date.toISOString().slice(0, 10),
      countryCode: row.countryCode,
      holidayType: row.holidayType as CalendarHolidayType,
      notes: row.notes ?? null,
      isActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private resolveRequestedHolidayYears(dateFrom?: string, dateTo?: string): number[] {
    const nowYear = new Date().getUTCFullYear();
    const minYr = nowYear - 5;
    const maxYr = nowYear + 5;
    const parsedFrom = dateFrom ? Number(dateFrom.slice(0, 4)) : NaN;
    const parsedTo = dateTo ? Number(dateTo.slice(0, 4)) : NaN;
    if (!Number.isInteger(parsedFrom) && !Number.isInteger(parsedTo)) {
      return [nowYear, nowYear + 1];
    }
    const start = Math.max(minYr, Number.isInteger(parsedFrom) ? parsedFrom : parsedTo);
    const end = Math.min(maxYr, Number.isInteger(parsedTo) ? parsedTo : parsedFrom);
    if (start > end) return [nowYear, nowYear + 1];
    const years: number[] = [];
    for (let y = start; y <= end; y++) years.push(y);
    return years;
  }

  private async syncYearsIfMissing(actor: CalendarActor, years: number[]): Promise<void> {
    const now = Date.now();
    const cooldownMs = 5 * 60 * 1000;
    const missing: number[] = [];
    for (const yr of years) {
      const key = `${actor.tenantId}:${actor.companyId}:${yr}`;
      const lastAttempt = this.holidaySyncAttemptedAt.get(key) ?? 0;
      if (now - lastAttempt < cooldownMs) continue;
      this.holidaySyncAttemptedAt.set(key, now);

      const count = await this.prisma.calendarPublicHoliday.count({
        where: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          countryCode: 'ID',
          holidayType: { not: 'COMPANY' },
          isActive: true,
          date: { gte: new Date(`${yr}-01-01T00:00:00Z`), lte: new Date(`${yr}-12-31T23:59:59Z`) },
        },
      });
      if (count === 0) missing.push(yr);
    }
    if (missing.length > 0) {
      await this.syncIndonesiaHolidays(actor, missing);
    }
  }

  async listHolidays(
    actor: CalendarActor,
    opts: { dateFrom?: string; dateTo?: string; includeInactive?: boolean; countryCode?: string } = {},
  ): Promise<CalendarPublicHolidayDto[]> {
    await this.ensureDefaults(actor);
    if (!opts.countryCode || opts.countryCode.toUpperCase() === 'ID') {
      const requestedYears = this.resolveRequestedHolidayYears(opts.dateFrom, opts.dateTo);
      await this.syncYearsIfMissing(actor, requestedYears);
    }
    const where: Prisma.CalendarPublicHolidayWhereInput = {
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      ...(opts.includeInactive ? {} : { isActive: true }),
      ...(opts.countryCode ? { countryCode: opts.countryCode } : {}),
    };
    if (opts.dateFrom || opts.dateTo) {
      where.date = {
        ...(opts.dateFrom ? { gte: new Date(`${opts.dateFrom.slice(0, 10)}T00:00:00Z`) } : {}),
        ...(opts.dateTo ? { lte: new Date(`${opts.dateTo.slice(0, 10)}T23:59:59Z`) } : {}),
      };
    }

    const rows = await this.prisma.calendarPublicHoliday.findMany({
      where,
      orderBy: [{ date: 'asc' }, { name: 'asc' }],
    });
    return rows.map((r) => this.toHolidayDto(r));
  }

  async createHoliday(actor: CalendarActor, dto: CreateCalendarPublicHolidayDto): Promise<CalendarPublicHolidayDto> {
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('Holiday name is required');
    const date = new Date(`${dto.date.slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) throw new BadRequestException('Valid date (YYYY-MM-DD) is required');

    const row = await this.prisma.calendarPublicHoliday.create({
      data: {
        tenantId: actor.tenantId,
        companyId: actor.companyId,
        name,
        date,
        countryCode: (dto.countryCode || 'ID').toUpperCase().slice(0, 5),
        holidayType: dto.holidayType ?? 'NATIONAL',
        notes: dto.notes?.trim() || null,
        isActive: dto.isActive ?? true,
      },
    });
    return this.toHolidayDto(row);
  }

  async updateHoliday(actor: CalendarActor, id: string, dto: UpdateCalendarPublicHolidayDto): Promise<CalendarPublicHolidayDto> {
    const existing = await this.prisma.calendarPublicHoliday.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!existing) throw new NotFoundException(`Public holiday ${id} not found`);
    const row = await this.prisma.calendarPublicHoliday.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.date !== undefined ? { date: new Date(`${dto.date.slice(0, 10)}T00:00:00Z`) } : {}),
        ...(dto.countryCode !== undefined ? { countryCode: dto.countryCode.toUpperCase().slice(0, 5) } : {}),
        ...(dto.holidayType !== undefined ? { holidayType: dto.holidayType } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
    return this.toHolidayDto(row);
  }

  async deleteHoliday(actor: CalendarActor, id: string) {
    const existing = await this.prisma.calendarPublicHoliday.findFirst({
      where: { id, tenantId: actor.tenantId, companyId: actor.companyId },
    });
    if (!existing) throw new NotFoundException(`Public holiday ${id} not found`);
    await this.prisma.calendarPublicHoliday.delete({ where: { id } });
    return { deleted: true };
  }

  async syncIndonesiaHolidays(actor: CalendarActor, requestedYears?: number[]): Promise<SyncPublicHolidaysResultDto> {
    const nowYear = new Date().getUTCFullYear();
    const years = Array.from(
      new Set(
        (requestedYears && requestedYears.length > 0
          ? requestedYears
          : [nowYear - 1, nowYear, nowYear + 1, nowYear + 2]
        ).filter((y) => Number.isInteger(y) && y >= 2000 && y <= 2100),
      ),
    );

    const { holidays: liveEntries, sourcesSucceeded } = await fetchLiveIndonesiaHolidays(years, {
      dayoffUrl: this.configService?.get<string>('HOLIDAY_FEED_DAYOFF_URL') ?? process.env.HOLIDAY_FEED_DAYOFF_URL,
      googleIcsUrl:
        this.configService?.get<string>('HOLIDAY_FEED_GOOGLE_ICS_URL') ?? process.env.HOLIDAY_FEED_GOOGLE_ICS_URL,
      nagerUrl: this.configService?.get<string>('HOLIDAY_FEED_NAGER_URL') ?? process.env.HOLIDAY_FEED_NAGER_URL,
    });
    const now = Date.now();
    for (const yr of years) {
      this.holidaySyncAttemptedAt.set(`${actor.tenantId}:${actor.companyId}:${yr}`, now);
    }

    let syncedOnlineCount = 0;
    if (liveEntries.length > 0 && years.length > 0) {
      const minYr = Math.min(...years);
      const maxYr = Math.max(...years);
      const existingRows = await this.prisma.calendarPublicHoliday.findMany({
        where: {
          tenantId: actor.tenantId,
          companyId: actor.companyId,
          countryCode: 'ID',
          date: {
            gte: new Date(`${minYr}-01-01T00:00:00Z`),
            lte: new Date(`${maxYr}-12-31T23:59:59Z`),
          },
        },
        select: { id: true, date: true, name: true, holidayType: true, notes: true },
      });

      const byDate = new Map<string, (typeof existingRows)[number]>();
      for (const row of existingRows) {
        const key = row.date.toISOString().slice(0, 10);
        if (!byDate.has(key) || row.holidayType !== 'COMPANY') {
          byDate.set(key, row);
        }
      }

      const toInsert: Prisma.CalendarPublicHolidayCreateManyInput[] = [];
      for (const entry of liveEntries) {
        const existing = byDate.get(entry.date);
        if (!existing) {
          toInsert.push({
            tenantId: actor.tenantId,
            companyId: actor.companyId,
            name: entry.name,
            date: new Date(`${entry.date}T00:00:00Z`),
            countryCode: 'ID',
            holidayType: entry.holidayType,
            notes: entry.notes,
            isActive: true,
          });
        } else if (
          existing.holidayType !== 'COMPANY' &&
          (existing.name !== entry.name || existing.holidayType !== entry.holidayType || existing.notes !== entry.notes)
        ) {
          await this.prisma.calendarPublicHoliday.update({
            where: { id: existing.id },
            data: { name: entry.name, holidayType: entry.holidayType, notes: entry.notes },
          });
          syncedOnlineCount += 1;
        }
      }

      if (toInsert.length > 0) {
        const created = await this.prisma.calendarPublicHoliday.createMany({
          data: toInsert,
          skipDuplicates: true,
        });
        syncedOnlineCount += created.count;
      }
    }

    const total = await this.prisma.calendarPublicHoliday.count({
      where: { tenantId: actor.tenantId, companyId: actor.companyId, countryCode: 'ID', isActive: true },
    });

    const sourceSummary = sourcesSucceeded.length > 0 ? sourcesSucceeded.join(', ') : 'offline / no external feed reachable';
    return {
      seededCount: 0,
      syncedOnlineCount,
      total,
      message: `Live holiday sync (${years.join(', ')}) via ${sourceSummary}: ${syncedOnlineCount} updated/added, ${total} active holidays.`,
    };
  }
}
