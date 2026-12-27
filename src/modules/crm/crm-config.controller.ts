import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { TenantContext } from '@nusa-erp/core-manifest';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { CrmConfigService } from './crm-config.service';
import {
  CreateActivityPlanDto,
  CreateLeadMiningRequestDto,
  CreateMemberLevelDto,
  CreateRecurringPlanDto,
  CreateVisitRuleDto,
  EvaluateVisitRuleDto,
  LaunchActivityPlanDto,
  QueryCrmPlansDto,
  UpdateActivityPlanDto,
  UpdateCrmSettingsBodyDto,
  UpdateLeadMiningRequestDto,
  UpdateMemberLevelDto,
  UpdateRecurringPlanDto,
  UpdateVisitRuleDto,
} from './dto/crm-config.dto';

/** CRM configuration: recurring plans, activity plans, settings, member levels, lead mining, and visits-to-leads rules. */
@Controller('crm')
@UseGuards(AuthGuard, PermissionsGuard)
export class CrmConfigController {
  constructor(private readonly config: CrmConfigService) {}

  private companyOf(user: any): string {
    const companyId = user?.activeCompanyId || user?.companyId;
    if (!companyId) throw new BadRequestException('No active company found in your session');
    return companyId;
  }

  @Get('recurring-plans')
  @RequirePermissions('crm.read')
  listRecurring(@CurrentUser() user: TenantContext, @Query() q: QueryCrmPlansDto) {
    return this.config.listRecurringPlans(user.tenantId, this.companyOf(user), q);
  }

  @Post('recurring-plans')
  @RequirePermissions('crm.manage')
  createRecurring(@CurrentUser() user: TenantContext, @Body() dto: CreateRecurringPlanDto) {
    return this.config.createRecurringPlan(user.tenantId, this.companyOf(user), user.userId, dto);
  }

  @Put('recurring-plans/:id')
  @RequirePermissions('crm.manage')
  updateRecurring(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateRecurringPlanDto) {
    return this.config.updateRecurringPlan(user.tenantId, this.companyOf(user), user.userId, id, dto);
  }

  @Delete('recurring-plans/:id')
  @RequirePermissions('crm.manage')
  deleteRecurring(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.config.deleteRecurringPlan(user.tenantId, this.companyOf(user), user.userId, id);
  }

  @Get('activity-plans')
  @RequirePermissions('crm.read')
  listPlans(@CurrentUser() user: TenantContext, @Query() q: QueryCrmPlansDto) {
    return this.config.listActivityPlans(user.tenantId, this.companyOf(user), q);
  }

  @Post('activity-plans')
  @RequirePermissions('crm.manage')
  createPlan(@CurrentUser() user: TenantContext, @Body() dto: CreateActivityPlanDto) {
    return this.config.createActivityPlan(user.tenantId, this.companyOf(user), user.userId, dto);
  }

  @Get('activity-plans/:id')
  @RequirePermissions('crm.read')
  getPlan(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.config.getActivityPlan(user.tenantId, this.companyOf(user), id);
  }

  @Put('activity-plans/:id')
  @RequirePermissions('crm.manage')
  updatePlan(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateActivityPlanDto) {
    return this.config.updateActivityPlan(user.tenantId, this.companyOf(user), user.userId, id, dto);
  }

  @Delete('activity-plans/:id')
  @RequirePermissions('crm.manage')
  deletePlan(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.config.deleteActivityPlan(user.tenantId, this.companyOf(user), user.userId, id);
  }

  @Post('leads/:id/launch-plan')
  @RequirePermissions('crm.update')
  launchOnLead(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: LaunchActivityPlanDto) {
    return this.config.launchPlan(user.tenantId, this.companyOf(user), user.userId, 'LEAD', id, dto.planId, dto.date);
  }

  @Post('opportunities/:id/launch-plan')
  @RequirePermissions('crm.update')
  launchOnOpportunity(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: LaunchActivityPlanDto) {
    return this.config.launchPlan(user.tenantId, this.companyOf(user), user.userId, 'OPPORTUNITY', id, dto.planId, dto.date);
  }

  @Get('settings')
  @RequirePermissions('crm.read')
  getSettings(@CurrentUser() user: TenantContext) {
    return this.config.getSettings(user.tenantId, this.companyOf(user));
  }

  @Put('settings')
  @RequirePermissions('crm.manage')
  updateSettings(@CurrentUser() user: TenantContext, @Body() dto: UpdateCrmSettingsBodyDto) {
    return this.config.updateSettings(user.tenantId, this.companyOf(user), user.userId, dto);
  }

  // Members > Levels
  @Get('member-levels')
  @RequirePermissions('crm.read')
  listMemberLevels(@CurrentUser() user: TenantContext, @Query() q: QueryCrmPlansDto) {
    return this.config.listMemberLevels(user.tenantId, this.companyOf(user), q);
  }

  @Post('member-levels')
  @RequirePermissions('crm.manage')
  createMemberLevel(@CurrentUser() user: TenantContext, @Body() dto: CreateMemberLevelDto) {
    return this.config.createMemberLevel(user.tenantId, this.companyOf(user), user.userId, dto);
  }

  @Put('member-levels/:id')
  @RequirePermissions('crm.manage')
  updateMemberLevel(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateMemberLevelDto) {
    return this.config.updateMemberLevel(user.tenantId, this.companyOf(user), user.userId, id, dto);
  }

  @Delete('member-levels/:id')
  @RequirePermissions('crm.manage')
  deleteMemberLevel(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.config.deleteMemberLevel(user.tenantId, this.companyOf(user), user.userId, id);
  }

  // Lead Generation > Lead Mining Requests
  @Get('lead-mining')
  @RequirePermissions('crm.read')
  listLeadMining(@CurrentUser() user: TenantContext, @Query() q: QueryCrmPlansDto) {
    return this.config.listLeadMiningRequests(user.tenantId, this.companyOf(user), q);
  }

  @Get('lead-mining/:id')
  @RequirePermissions('crm.read')
  getLeadMining(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.config.getLeadMiningRequest(user.tenantId, this.companyOf(user), id);
  }

  @Post('lead-mining')
  @RequirePermissions('crm.manage')
  createLeadMining(@CurrentUser() user: TenantContext, @Body() dto: CreateLeadMiningRequestDto) {
    return this.config.createLeadMiningRequest(user.tenantId, this.companyOf(user), user.userId, dto);
  }

  @Put('lead-mining/:id')
  @RequirePermissions('crm.manage')
  updateLeadMining(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateLeadMiningRequestDto) {
    return this.config.updateLeadMiningRequest(user.tenantId, this.companyOf(user), user.userId, id, dto);
  }

  @Post('lead-mining/:id/submit')
  @RequirePermissions('crm.manage')
  submitLeadMining(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.config.submitLeadMiningRequest(user.tenantId, this.companyOf(user), user.userId, id);
  }

  @Delete('lead-mining/:id')
  @RequirePermissions('crm.manage')
  deleteLeadMining(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.config.deleteLeadMiningRequest(user.tenantId, this.companyOf(user), user.userId, id);
  }

  // Lead Generation > Visits to Leads Rules
  @Get('visit-rules')
  @RequirePermissions('crm.read')
  listVisitRules(@CurrentUser() user: TenantContext, @Query() q: QueryCrmPlansDto) {
    return this.config.listVisitRules(user.tenantId, this.companyOf(user), q);
  }

  @Get('visit-rules/:id')
  @RequirePermissions('crm.read')
  getVisitRule(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.config.getVisitRule(user.tenantId, this.companyOf(user), id);
  }

  @Post('visit-rules')
  @RequirePermissions('crm.manage')
  createVisitRule(@CurrentUser() user: TenantContext, @Body() dto: CreateVisitRuleDto) {
    return this.config.createVisitRule(user.tenantId, this.companyOf(user), user.userId, dto);
  }

  @Put('visit-rules/:id')
  @RequirePermissions('crm.manage')
  updateVisitRule(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateVisitRuleDto) {
    return this.config.updateVisitRule(user.tenantId, this.companyOf(user), user.userId, id, dto);
  }

  @Delete('visit-rules/:id')
  @RequirePermissions('crm.manage')
  deleteVisitRule(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.config.deleteVisitRule(user.tenantId, this.companyOf(user), user.userId, id);
  }

  @Post('visit-rules/evaluate')
  @RequirePermissions('crm.manage')
  evaluateVisit(@CurrentUser() user: TenantContext, @Body() dto: EvaluateVisitRuleDto) {
    return this.config.evaluateVisit(user.tenantId, this.companyOf(user), user.userId, dto);
  }
}
