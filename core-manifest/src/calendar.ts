/**
 * Odoo 19 Calendar Parity Contracts
 * Covers calendar.event, calendar.recurrence, calendar.attendee, calendar.alarm, calendar.event.type, calendar.filters.
 */

export type CalendarPrivacy = 'PUBLIC' | 'PRIVATE' | 'CONFIDENTIAL';
export type CalendarShowAs = 'BUSY' | 'FREE';
export type CalendarAttendeeState = 'NEEDS_ACTION' | 'ACCEPTED' | 'TENTATIVE' | 'DECLINED';
export type CalendarAlarmType = 'NOTIFICATION' | 'EMAIL' | 'SMS';
export type CalendarAlarmInterval = 'MINUTES' | 'HOURS' | 'DAYS';
export type CalendarRruleType = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
export type CalendarRecurrenceEndType = 'COUNT' | 'END_DATE' | 'FOREVER';
export type CalendarRecurrenceMonthBy = 'DATE' | 'DAY';
export type CalendarWeekday = 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT' | 'SUN';
export type CalendarByDay = '1' | '2' | '3' | '4' | '-1';
export type CalendarRecurrenceUpdateScope = 'SELF_ONLY' | 'FUTURE_EVENTS' | 'ALL_EVENTS';
export type CalendarVideocallSource = 'NONE' | 'DISCUSS' | 'CUSTOM';
export type CalendarListFilter =
  | 'ALL'
  | 'MY'
  | 'BUSY'
  | 'FREE'
  | 'PUBLIC'
  | 'PRIVATE'
  | 'CONFIDENTIAL'
  | 'RECURRENT'
  | 'ARCHIVED';

export interface CalendarEventTypeDto {
  id: string;
  companyId: string;
  name: string;
  colorHex: string;
  sequence: number;
  isActive: boolean;
  eventCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCalendarEventTypeDto {
  name: string;
  colorHex?: string;
  sequence?: number;
  isActive?: boolean;
}

export interface UpdateCalendarEventTypeDto extends Partial<CreateCalendarEventTypeDto> {}

export interface CalendarAlarmDto {
  id: string;
  companyId: string;
  name: string;
  alarmType: CalendarAlarmType;
  duration: number;
  interval: CalendarAlarmInterval;
  durationMinutes: number;
  mailTemplateId: string | null;
  mailTemplateName?: string | null;
  body: string | null;
  notifyResponsible: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCalendarAlarmDto {
  name?: string;
  alarmType?: CalendarAlarmType;
  duration?: number;
  interval?: CalendarAlarmInterval;
  mailTemplateId?: string | null;
  body?: string | null;
  notifyResponsible?: boolean;
  isActive?: boolean;
}

export interface UpdateCalendarAlarmDto extends Partial<CreateCalendarAlarmDto> {}

export interface CalendarAttendeeDto {
  id: string;
  eventId: string;
  userId: string | null;
  contactId: string | null;
  commonName: string;
  email: string | null;
  phone: string | null;
  state: CalendarAttendeeState;
  availability: CalendarShowAs;
  accessToken: string;
  isOrganizer: boolean;
}

export interface CalendarAttendeeInput {
  userId?: string | null;
  contactId?: string | null;
  email?: string | null;
  commonName?: string | null;
  state?: CalendarAttendeeState;
}

export interface CalendarEventRecurrenceDto {
  id: string;
  name: string;
  eventTz: string;
  rrule: string;
  rruleType: CalendarRruleType;
  endType: CalendarRecurrenceEndType;
  interval: number;
  count: number;
  mon: boolean;
  tue: boolean;
  wed: boolean;
  thu: boolean;
  fri: boolean;
  sat: boolean;
  sun: boolean;
  monthBy: CalendarRecurrenceMonthBy;
  day: number;
  weekday: CalendarWeekday | null;
  byday: CalendarByDay | null;
  until: string | null;
}

export interface CalendarRecurrenceInput {
  recurrency?: boolean;
  rruleType?: CalendarRruleType;
  eventTz?: string;
  endType?: CalendarRecurrenceEndType;
  interval?: number;
  count?: number;
  mon?: boolean;
  tue?: boolean;
  wed?: boolean;
  thu?: boolean;
  fri?: boolean;
  sat?: boolean;
  sun?: boolean;
  monthBy?: CalendarRecurrenceMonthBy;
  day?: number;
  weekday?: CalendarWeekday | null;
  byday?: CalendarByDay | null;
  until?: string | null;
  recurrenceUpdate?: CalendarRecurrenceUpdateScope;
}

export interface CalendarEventDto {
  id: string;
  companyId: string;
  name: string;
  description: string | null;
  notes: string | null;
  location: string | null;
  videocallSource: CalendarVideocallSource;
  videocallLocation: string | null;
  accessToken: string;
  organizerId: string | null;
  organizerName: string | null;
  start: string;
  stop: string;
  allday: boolean;
  duration: number; // hours
  privacy: CalendarPrivacy;
  showAs: CalendarShowAs;
  isActive: boolean;
  documentType: string | null;
  documentId: string | null;
  documentNumber: string | null;
  opportunityId: string | null;
  opportunityTitle: string | null;
  recurrency: boolean;
  recurrenceId: string | null;
  followRecurrence: boolean;
  recurrence: CalendarEventRecurrenceDto | null;
  categIds: string[];
  categories: CalendarEventTypeDto[];
  alarmIds: string[];
  alarms: CalendarAlarmDto[];
  attendees: CalendarAttendeeDto[];
  attendeesCount: number;
  acceptedCount: number;
  declinedCount: number;
  tentativeCount: number;
  awaitingCount: number;
  currentAttendeeState: CalendarAttendeeState | null;
  shouldShowStatus: boolean;
  isOrganizerAlone: boolean;
  activityCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCalendarEventDto extends CalendarRecurrenceInput {
  name: string;
  start: string;
  stop?: string;
  allday?: boolean;
  duration?: number;
  location?: string | null;
  videocallSource?: CalendarVideocallSource;
  videocallLocation?: string | null;
  privacy?: CalendarPrivacy;
  showAs?: CalendarShowAs;
  notes?: string | null;
  description?: string | null;
  organizerId?: string | null;
  documentType?: string | null;
  documentId?: string | null;
  documentNumber?: string | null;
  opportunityId?: string | null;
  categIds?: string[];
  alarmIds?: string[];
  userIds?: string[];
  contactIds?: string[];
  attendees?: CalendarAttendeeInput[];
  isActive?: boolean;
}

export interface UpdateCalendarEventDto extends Partial<CreateCalendarEventDto> {
  version?: number;
  recurrenceUpdate?: CalendarRecurrenceUpdateScope;
}

export interface CalendarQueryDto {
  startFrom?: string;
  startTo?: string;
  search?: string;
  filter?: CalendarListFilter;
  userIds?: string[];
  contactIds?: string[];
  categIds?: string[];
  documentType?: string;
  documentId?: string;
  opportunityId?: string;
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
}

export interface CalendarAttendeeFilterDto {
  id: string;
  userId: string | null;
  contactId: string | null;
  label: string;
  email: string | null;
  active: boolean;
  colorHex: string;
  isSelf: boolean;
}

export interface UpdateCalendarFiltersDto {
  filters: Array<{
    userId?: string | null;
    contactId?: string | null;
    active?: boolean;
    colorHex?: string;
  }>;
}

export interface RsvpCalendarEventDto {
  state: CalendarAttendeeState;
  attendeeId?: string;
}

export interface SendInvitationsDto {
  attendeeIds?: string[];
  message?: string | null;
}

export interface SendInvitationsResultDto {
  sentCount: number;
  failedCount: number;
  message: string;
}

export type CalendarHolidayType = 'NATIONAL' | 'COLLECTIVE_LEAVE' | 'COMPANY';

export interface CalendarPublicHolidayDto {
  id: string;
  companyId: string;
  name: string;
  date: string; // YYYY-MM-DD
  countryCode: string;
  holidayType: CalendarHolidayType;
  notes: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCalendarPublicHolidayDto {
  name: string;
  date: string;
  countryCode?: string;
  holidayType?: CalendarHolidayType;
  notes?: string | null;
  isActive?: boolean;
}

export interface UpdateCalendarPublicHolidayDto extends Partial<CreateCalendarPublicHolidayDto> {}

export interface SyncPublicHolidaysResultDto {
  seededCount: number;
  syncedOnlineCount: number;
  total: number;
  message: string;
}
