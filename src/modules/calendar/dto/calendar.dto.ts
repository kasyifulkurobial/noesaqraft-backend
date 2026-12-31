import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import type {
  CalendarAlarmInterval,
  CalendarAlarmType,
  CalendarAttendeeState,
  CalendarByDay,
  CalendarListFilter,
  CalendarPrivacy,
  CalendarRecurrenceEndType,
  CalendarRecurrenceMonthBy,
  CalendarRecurrenceUpdateScope,
  CalendarRruleType,
  CalendarShowAs,
  CalendarVideocallSource,
  CalendarWeekday,
} from '@nusa-erp/core-manifest';

export class AttendeeInputDto {
  @IsOptional()
  @IsUUID()
  userId?: string | null;

  @IsOptional()
  @IsUUID()
  contactId?: string | null;

  @IsOptional()
  @IsString()
  email?: string | null;

  @IsOptional()
  @IsString()
  commonName?: string | null;

  @IsOptional()
  @IsIn(['NEEDS_ACTION', 'ACCEPTED', 'TENTATIVE', 'DECLINED'])
  state?: CalendarAttendeeState;
}

export class CreateCalendarEventDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsNotEmpty()
  start!: string;

  @IsOptional()
  @IsString()
  stop?: string;

  @IsOptional()
  @IsBoolean()
  allday?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0)
  duration?: number;

  @IsOptional()
  @IsString()
  location?: string | null;

  @IsOptional()
  @IsIn(['NONE', 'DISCUSS', 'CUSTOM'])
  videocallSource?: CalendarVideocallSource;

  @IsOptional()
  @IsString()
  videocallLocation?: string | null;

  @IsOptional()
  @IsIn(['PUBLIC', 'PRIVATE', 'CONFIDENTIAL'])
  privacy?: CalendarPrivacy;

  @IsOptional()
  @IsIn(['BUSY', 'FREE'])
  showAs?: CalendarShowAs;

  @IsOptional()
  @IsString()
  notes?: string | null;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsUUID()
  organizerId?: string | null;

  @IsOptional()
  @IsString()
  documentType?: string | null;

  @IsOptional()
  @IsString()
  documentId?: string | null;

  @IsOptional()
  @IsString()
  documentNumber?: string | null;

  @IsOptional()
  @IsUUID()
  opportunityId?: string | null;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  categIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  alarmIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  userIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  contactIds?: string[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AttendeeInputDto)
  attendees?: AttendeeInputDto[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  // Recurrence fields (Odoo pseudo-related fields on calendar.event)
  @IsOptional()
  @IsBoolean()
  recurrency?: boolean;

  @IsOptional()
  @IsIn(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'])
  rruleType?: CalendarRruleType;

  @IsOptional()
  @IsString()
  eventTz?: string;

  @IsOptional()
  @IsIn(['COUNT', 'END_DATE', 'FOREVER'])
  endType?: CalendarRecurrenceEndType;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(99)
  interval?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(720)
  count?: number;

  @IsOptional() @IsBoolean() mon?: boolean;
  @IsOptional() @IsBoolean() tue?: boolean;
  @IsOptional() @IsBoolean() wed?: boolean;
  @IsOptional() @IsBoolean() thu?: boolean;
  @IsOptional() @IsBoolean() fri?: boolean;
  @IsOptional() @IsBoolean() sat?: boolean;
  @IsOptional() @IsBoolean() sun?: boolean;

  @IsOptional()
  @IsIn(['DATE', 'DAY'])
  monthBy?: CalendarRecurrenceMonthBy;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  day?: number;

  @IsOptional()
  @IsIn(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'])
  weekday?: CalendarWeekday | null;

  @IsOptional()
  @IsIn(['1', '2', '3', '4', '-1'])
  byday?: CalendarByDay | null;

  @IsOptional()
  @IsString()
  until?: string | null;

  @IsOptional()
  @IsIn(['SELF_ONLY', 'FUTURE_EVENTS', 'ALL_EVENTS'])
  recurrenceUpdate?: CalendarRecurrenceUpdateScope;
}

export class UpdateCalendarEventDto extends CreateCalendarEventDto {
  @IsOptional()
  @IsString()
  declare name: string;

  @IsOptional()
  @IsString()
  declare start: string;

  @IsOptional()
  @IsInt()
  version?: number;
}

export class QueryCalendarDto {
  @IsOptional() @IsString() startFrom?: string;
  @IsOptional() @IsString() startTo?: string;
  @IsOptional() @IsString() search?: string;
  @IsOptional()
  @IsIn(['ALL', 'MY', 'BUSY', 'FREE', 'PUBLIC', 'PRIVATE', 'CONFIDENTIAL', 'RECURRENT', 'ARCHIVED'])
  filter?: CalendarListFilter;
  @IsOptional() @IsString() userIds?: string;
  @IsOptional() @IsString() contactIds?: string;
  @IsOptional() @IsString() categIds?: string;
  @IsOptional() @IsString() documentType?: string;
  @IsOptional() @IsString() documentId?: string;
  @IsOptional() @IsString() opportunityId?: string;
  @IsOptional() @IsString() includeArchived?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) offset?: number;
}

export class RsvpDto {
  @IsIn(['NEEDS_ACTION', 'ACCEPTED', 'TENTATIVE', 'DECLINED'])
  state!: CalendarAttendeeState;

  @IsOptional()
  @IsUUID()
  attendeeId?: string;
}

export class SendInvitationsBodyDto {
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  attendeeIds?: string[];

  @IsOptional()
  @IsString()
  message?: string | null;
}

export class CalendarFilterItemDto {
  @IsOptional() @IsUUID() userId?: string | null;
  @IsOptional() @IsUUID() contactId?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsString() colorHex?: string;
}

export class UpdateCalendarFiltersBodyDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CalendarFilterItemDto)
  filters!: CalendarFilterItemDto[];
}

export class CreateCalendarAlarmBodyDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsIn(['NOTIFICATION', 'EMAIL', 'SMS']) alarmType?: CalendarAlarmType;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) duration?: number;
  @IsOptional() @IsIn(['MINUTES', 'HOURS', 'DAYS']) interval?: CalendarAlarmInterval;
  @IsOptional() @IsUUID() mailTemplateId?: string | null;
  @IsOptional() @IsString() body?: string | null;
  @IsOptional() @IsBoolean() notifyResponsible?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateCalendarEventTypeBodyDto {
  @IsString() @IsNotEmpty() name!: string;
  @IsOptional() @IsString() colorHex?: string;
  @IsOptional() @Type(() => Number) @IsInt() sequence?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateCalendarPublicHolidayBodyDto {
  @IsString() @IsNotEmpty() name!: string;
  @IsString() @IsNotEmpty() date!: string;
  @IsOptional() @IsString() countryCode?: string;
  @IsOptional() @IsIn(['NATIONAL', 'COLLECTIVE_LEAVE', 'COMPANY']) holidayType?: 'NATIONAL' | 'COLLECTIVE_LEAVE' | 'COMPANY';
  @IsOptional() @IsString() notes?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateCalendarPublicHolidayBodyDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() date?: string;
  @IsOptional() @IsString() countryCode?: string;
  @IsOptional() @IsIn(['NATIONAL', 'COLLECTIVE_LEAVE', 'COMPANY']) holidayType?: 'NATIONAL' | 'COLLECTIVE_LEAVE' | 'COMPANY';
  @IsOptional() @IsString() notes?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class SyncCalendarHolidaysBodyDto {
  @IsOptional()
  @IsArray()
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(2000, { each: true })
  @Max(2100, { each: true })
  years?: number[];
}
