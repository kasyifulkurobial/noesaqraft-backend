import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { CalendarRecurrenceUpdateScope } from '@nusa-erp/core-manifest';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { CalendarActor, CalendarService } from './calendar.service';
import {
  CreateCalendarAlarmBodyDto,
  CreateCalendarEventDto,
  CreateCalendarEventTypeBodyDto,
  CreateCalendarPublicHolidayBodyDto,
  QueryCalendarDto,
  RsvpDto,
  SendInvitationsBodyDto,
  SyncCalendarHolidaysBodyDto,
  UpdateCalendarEventDto,
  UpdateCalendarFiltersBodyDto,
  UpdateCalendarPublicHolidayBodyDto,
} from './dto/calendar.dto';

function actorOf(user: AuthenticatedRequestUser): CalendarActor {
  const companyId = user?.activeCompanyId;
  if (!companyId) throw new BadRequestException('No active company found in your session');
  return {
    tenantId: user.tenantId,
    companyId,
    userId: user.id,
    permissions: user.permissions,
    isSystemAdmin: user.roles.includes('system-admin'),
  };
}

@Controller('calendar')
@UseGuards(AuthGuard, PermissionsGuard)
export class CalendarController {
  constructor(private readonly calendarService: CalendarService) {}

  @Get('events')
  @RequirePermissions('calendar.read')
  listEvents(@CurrentUser() user: AuthenticatedRequestUser, @Query() query: QueryCalendarDto) {
    return this.calendarService.listEvents(actorOf(user), query);
  }

  @Get('related-summary')
  @RequirePermissions('calendar.read')
  getRelatedSummary(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Query('contactId') contactId?: string,
    @Query('opportunityId') opportunityId?: string,
    @Query('documentType') documentType?: string,
    @Query('documentId') documentId?: string,
  ) {
    return this.calendarService.getRelatedSummary(actorOf(user), { contactId, opportunityId, documentType, documentId });
  }

  @Get('events/:id')
  @RequirePermissions('calendar.read')
  getEvent(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.calendarService.getEvent(actorOf(user), id);
  }

  @Post('events')
  @RequirePermissions('calendar.create')
  createEvent(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateCalendarEventDto) {
    return this.calendarService.createEvent(actorOf(user), dto);
  }

  @Patch('events/:id')
  @RequirePermissions('calendar.update')
  updateEvent(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateCalendarEventDto,
  ) {
    return this.calendarService.updateEvent(actorOf(user), id, dto);
  }

  @Delete('events/:id')
  @RequirePermissions('calendar.delete')
  deleteEvent(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('scope') scope?: CalendarRecurrenceUpdateScope,
  ) {
    return this.calendarService.deleteEvent(actorOf(user), id, scope ?? 'SELF_ONLY');
  }

  @Post('events/:id/rsvp')
  @RequirePermissions('calendar.update')
  rsvp(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RsvpDto,
  ) {
    return this.calendarService.rsvpEvent(actorOf(user), id, dto);
  }

  @Post('events/:id/send-invitations')
  @RequirePermissions('calendar.update')
  sendInvitations(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SendInvitationsBodyDto,
  ) {
    return this.calendarService.sendInvitations(actorOf(user), id, dto);
  }

  @Get('filters')
  @RequirePermissions('calendar.read')
  getFilters(@CurrentUser() user: AuthenticatedRequestUser) {
    return this.calendarService.getFilters(actorOf(user));
  }

  @Put('filters')
  @RequirePermissions('calendar.read')
  updateFilters(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: UpdateCalendarFiltersBodyDto) {
    return this.calendarService.updateFilters(actorOf(user), dto);
  }

  @Get('alarms')
  @RequirePermissions('calendar.read')
  listAlarms(@CurrentUser() user: AuthenticatedRequestUser, @Query('includeInactive') includeInactive?: string) {
    return this.calendarService.listAlarms(actorOf(user), includeInactive === 'true' || includeInactive === '1');
  }

  @Post('alarms')
  @RequirePermissions('calendar.manage')
  createAlarm(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateCalendarAlarmBodyDto) {
    return this.calendarService.createAlarm(actorOf(user), dto);
  }

  @Patch('alarms/:id')
  @RequirePermissions('calendar.manage')
  updateAlarm(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateCalendarAlarmBodyDto,
  ) {
    return this.calendarService.updateAlarm(actorOf(user), id, dto);
  }

  @Delete('alarms/:id')
  @RequirePermissions('calendar.manage')
  deleteAlarm(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.calendarService.deleteAlarm(actorOf(user), id);
  }

  @Get('types')
  @RequirePermissions('calendar.read')
  listEventTypes(@CurrentUser() user: AuthenticatedRequestUser, @Query('includeInactive') includeInactive?: string) {
    return this.calendarService.listEventTypes(actorOf(user), includeInactive === 'true' || includeInactive === '1');
  }

  @Post('types')
  @RequirePermissions('calendar.manage')
  createEventType(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateCalendarEventTypeBodyDto) {
    return this.calendarService.createEventType(actorOf(user), dto);
  }

  @Patch('types/:id')
  @RequirePermissions('calendar.manage')
  updateEventType(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateCalendarEventTypeBodyDto,
  ) {
    return this.calendarService.updateEventType(actorOf(user), id, dto);
  }

  @Delete('types/:id')
  @RequirePermissions('calendar.manage')
  deleteEventType(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.calendarService.deleteEventType(actorOf(user), id);
  }

  @Get('holidays')
  @RequirePermissions('calendar.read')
  listHolidays(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('includeInactive') includeInactive?: string,
    @Query('countryCode') countryCode?: string,
  ) {
    return this.calendarService.listHolidays(actorOf(user), {
      dateFrom,
      dateTo,
      includeInactive: includeInactive === 'true' || includeInactive === '1',
      countryCode,
    });
  }

  @Post('holidays')
  @RequirePermissions('calendar.manage')
  createHoliday(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateCalendarPublicHolidayBodyDto) {
    return this.calendarService.createHoliday(actorOf(user), dto);
  }

  @Patch('holidays/:id')
  @RequirePermissions('calendar.manage')
  updateHoliday(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateCalendarPublicHolidayBodyDto,
  ) {
    return this.calendarService.updateHoliday(actorOf(user), id, dto);
  }

  @Delete('holidays/:id')
  @RequirePermissions('calendar.manage')
  deleteHoliday(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.calendarService.deleteHoliday(actorOf(user), id);
  }

  @Post('holidays/sync')
  @RequirePermissions('calendar.manage')
  syncIndonesiaHolidays(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto?: SyncCalendarHolidaysBodyDto) {
    return this.calendarService.syncIndonesiaHolidays(actorOf(user), dto?.years);
  }
}
