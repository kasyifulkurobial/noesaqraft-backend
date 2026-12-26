import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { AccountingActiveGuard } from './accounting.controller';
import type { AccountingActor } from './accounts.service';
import { AnalyticService } from './analytic.service';
import {
  CreateAnalyticAccountDto,
  CreateAnalyticPlanDto,
  QueryAnalyticAccountsDto,
  QueryAnalyticReportDto,
  UpdateAnalyticAccountDto,
  UpdateAnalyticPlanDto,
} from './dto/analytic.dto';

function actor(user: AuthenticatedRequestUser): AccountingActor {
  if (!user?.activeCompanyId) throw new BadRequestException('No active company was found in your session.');
  return { tenantId: user.tenantId, companyId: user.activeCompanyId, userId: user.id ?? null };
}

const uuid = new ParseUUIDPipe();

/** Analytic accounting: plans, accounts, report. Same guards as the rest of Accounting. */
@Controller('accounting')
@UseGuards(AuthGuard, PermissionsGuard, AccountingActiveGuard)
export class AnalyticController {
  constructor(private readonly analytic: AnalyticService) {}

  @Get('analytic/plans')
  @RequirePermissions('accounting.read')
  plans(@CurrentUser() user: AuthenticatedRequestUser, @Query('includeArchived') includeArchived?: string) {
    return this.analytic.listPlans(actor(user), includeArchived === 'true');
  }

  @Post('analytic/plans')
  @RequirePermissions('accounting.analytic.manage')
  createPlan(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateAnalyticPlanDto) {
    return this.analytic.createPlan(actor(user), dto);
  }

  @Put('analytic/plans/:id')
  @RequirePermissions('accounting.analytic.manage')
  updatePlan(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateAnalyticPlanDto) {
    return this.analytic.updatePlan(actor(user), id, dto);
  }

  @Get('analytic/accounts')
  @RequirePermissions('accounting.read')
  accounts(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryAnalyticAccountsDto) {
    return this.analytic.listAccounts(actor(user), q);
  }

  @Post('analytic/accounts')
  @RequirePermissions('accounting.analytic.manage')
  createAccount(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateAnalyticAccountDto) {
    return this.analytic.createAccount(actor(user), dto);
  }

  @Put('analytic/accounts/:id')
  @RequirePermissions('accounting.analytic.manage')
  updateAccount(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateAnalyticAccountDto) {
    return this.analytic.updateAccount(actor(user), id, dto);
  }

  @Get('analytic/report')
  @RequirePermissions('accounting.reports.read')
  report(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryAnalyticReportDto) {
    return this.analytic.report(actor(user), q);
  }
}
