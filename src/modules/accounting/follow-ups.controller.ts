import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../core/auth/decorators/require-permissions.decorator';
import { InvoicingActiveGuard } from '../invoicing/invoicing.controller';
import type { AccountingActor } from './accounts.service';
import { FollowUpsService } from './follow-ups.service';
import { QueryFollowUpLetterDto, QueryFollowUpLogDto, QueryFollowUpsDto, SendFollowUpDto, UpdateDunningLevelDto } from './dto/analytic.dto';

function actor(user: AuthenticatedRequestUser): AccountingActor {
  if (!user?.activeCompanyId) throw new BadRequestException('No active company was found in your session.');
  return { tenantId: user.tenantId, companyId: user.activeCompanyId, userId: user.id ?? null, isSystemAdmin: user.roles?.includes('system-admin') ?? false };
}

const uuid = new ParseUUIDPipe();

// Each accepts the Invoicing permission or the Accounting one that did this before
const SETUP = ['invoicing.read', 'accounting.read'];
const BALANCES = ['invoicing.reports.read', 'accounting.read'];
const MANAGE = ['invoicing.manage', 'accounting.followups.manage'];

/** Customer follow-ups: part of Invoicing (Accounting is not needed). The URLs stay under /accounting. */
@Controller('accounting')
@UseGuards(AuthGuard, PermissionsGuard, InvoicingActiveGuard)
export class FollowUpsController {
  constructor(private readonly followUps: FollowUpsService) {}

  @Get('follow-ups')
  @RequireAnyPermission(...BALANCES)
  followUpList(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryFollowUpsDto) {
    return this.followUps.list(actor(user), q.search);
  }

  @Get('follow-ups/levels')
  @RequireAnyPermission(...SETUP)
  levels(@CurrentUser() user: AuthenticatedRequestUser) {
    return this.followUps.listLevels(actor(user));
  }

  @Get('follow-ups/options')
  @RequireAnyPermission(...SETUP)
  followUpOptions(@CurrentUser() user: AuthenticatedRequestUser) {
    return this.followUps.options(actor(user));
  }

  @Post('follow-ups/levels')
  @RequireAnyPermission(...MANAGE)
  createLevel(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: UpdateDunningLevelDto) {
    return this.followUps.createLevel(actor(user), dto);
  }

  @Delete('follow-ups/levels/:id')
  @RequireAnyPermission(...MANAGE)
  deleteLevel(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.followUps.deleteLevel(actor(user), id);
  }

  @Put('follow-ups/levels/:id')
  @RequireAnyPermission(...MANAGE)
  updateLevel(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateDunningLevelDto) {
    return this.followUps.updateLevel(actor(user), id, dto);
  }

  @Get('follow-ups/:partnerId/letter')
  @RequireAnyPermission(...BALANCES)
  async letter(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('partnerId', uuid) partnerId: string,
    @Query() q: QueryFollowUpLetterDto,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.followUps.letter(actor(user), partnerId, q.levelId);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`, 'Content-Length': buffer.length });
    res.end(buffer);
  }

  @Get('follow-ups/log')
  @RequireAnyPermission(...BALANCES)
  logs(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryFollowUpLogDto) {
    return this.followUps.logs(actor(user), q.partnerId);
  }

  @Post('follow-ups/:partnerId/send')
  @RequireAnyPermission(...MANAGE)
  send(@CurrentUser() user: AuthenticatedRequestUser, @Param('partnerId', uuid) partnerId: string, @Body() dto: SendFollowUpDto) {
    return this.followUps.send(actor(user), partnerId, dto);
  }
}
