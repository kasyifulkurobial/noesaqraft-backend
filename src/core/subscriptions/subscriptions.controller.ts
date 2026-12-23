import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Query,
  Body,
  UseGuards,
  BadRequestException,
  ParseUUIDPipe,
} from '@nestjs/common';
import { TenantContext } from '@nusa-erp/core-manifest';
import { SubscriptionsService } from './subscriptions.service';
import {
  CreateSubscriptionPlanDto,
  UpdateSubscriptionPlanDto,
  CreateSubscriptionCloseReasonDto,
  UpdateSubscriptionCloseReasonDto,
  QuerySubscriptionsDto,
  CloseSubscriptionDto,
  UpdateSubscriptionSettingsDto,
} from './dto/subscriptions.dto';
import { AuthGuard } from '../auth/guards/auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequireAnyPermission } from '../auth/decorators/require-permissions.decorator';

@Controller('subscriptions')
@UseGuards(AuthGuard, PermissionsGuard)
export class SubscriptionsController {
  constructor(private readonly subscriptionsService: SubscriptionsService) {}

  private getActiveCompanyId(user: any): string {
    const companyId = user.activeCompanyId || user.companyId;
    if (!companyId) {
      throw new BadRequestException('Active company context is required');
    }
    return companyId;
  }

  @Get('plans')
  @RequireAnyPermission('sales.read', 'invoicing.read', 'modules.manage')
  async getPlans(@CurrentUser() user: TenantContext) {
    return this.subscriptionsService.getPlans(user.tenantId, this.getActiveCompanyId(user));
  }

  @Post('plans')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'modules.manage')
  async createPlan(@CurrentUser() user: TenantContext, @Body() dto: CreateSubscriptionPlanDto) {
    return this.subscriptionsService.createPlan(user.tenantId, this.getActiveCompanyId(user), dto);
  }

  @Patch('plans/:id')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'modules.manage')
  async updatePlan(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSubscriptionPlanDto,
  ) {
    return this.subscriptionsService.updatePlan(user.tenantId, this.getActiveCompanyId(user), id, dto);
  }

  @Delete('plans/:id')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'modules.manage')
  async deletePlan(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.subscriptionsService.deletePlan(user.tenantId, this.getActiveCompanyId(user), id);
  }

  @Get('close-reasons')
  @RequireAnyPermission('sales.read', 'invoicing.read', 'modules.manage')
  async getCloseReasons(@CurrentUser() user: TenantContext) {
    return this.subscriptionsService.getCloseReasons(user.tenantId, this.getActiveCompanyId(user));
  }

  @Post('close-reasons')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'modules.manage')
  async createCloseReason(@CurrentUser() user: TenantContext, @Body() dto: CreateSubscriptionCloseReasonDto) {
    return this.subscriptionsService.createCloseReason(user.tenantId, this.getActiveCompanyId(user), dto);
  }

  @Patch('close-reasons/:id')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'modules.manage')
  async updateCloseReason(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSubscriptionCloseReasonDto,
  ) {
    return this.subscriptionsService.updateCloseReason(user.tenantId, this.getActiveCompanyId(user), id, dto);
  }

  @Delete('close-reasons/:id')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'modules.manage')
  async deleteCloseReason(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.subscriptionsService.deleteCloseReason(user.tenantId, this.getActiveCompanyId(user), id);
  }

  @Get('kpis')
  @RequireAnyPermission('sales.read', 'invoicing.read', 'modules.manage')
  async getKpis(@CurrentUser() user: TenantContext) {
    return this.subscriptionsService.getSubscriptionKpis(user.tenantId, this.getActiveCompanyId(user));
  }

  @Get()
  @RequireAnyPermission('sales.read', 'invoicing.read', 'modules.manage')
  async findSubscriptions(@CurrentUser() user: TenantContext, @Query() query: QuerySubscriptionsDto) {
    return this.subscriptionsService.findSubscriptions(user.tenantId, this.getActiveCompanyId(user), query);
  }

  @Post(':id/pause')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'modules.manage')
  async pauseSubscription(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.subscriptionsService.pauseSubscription(user.tenantId, this.getActiveCompanyId(user), id, user.userId);
  }

  @Post(':id/resume')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'modules.manage')
  async resumeSubscription(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.subscriptionsService.resumeSubscription(user.tenantId, this.getActiveCompanyId(user), id, user.userId);
  }

  @Post(':id/close')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'modules.manage')
  async closeSubscription(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CloseSubscriptionDto,
  ) {
    return this.subscriptionsService.closeSubscription(user.tenantId, this.getActiveCompanyId(user), id, dto, user.userId);
  }

  @Post(':id/renew')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'modules.manage')
  async renewSubscription(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.subscriptionsService.renewSubscription(user.tenantId, this.getActiveCompanyId(user), id, user.userId);
  }

  @Patch(':id/settings')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'modules.manage')
  async updateSettings(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSubscriptionSettingsDto,
  ) {
    return this.subscriptionsService.updateSubscriptionSettings(user.tenantId, this.getActiveCompanyId(user), id, dto, user.userId);
  }

  @Post(':id/generate-invoice')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'modules.manage')
  async generateInvoice(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string) {
    const companyId = this.getActiveCompanyId(user);
    const actor = {
      tenantId: user.tenantId,
      companyId,
      userId: user.userId,
      roles: user.roles || [],
      permissions: user.permissions || [],
    };
    return this.subscriptionsService.generateInvoice(user.tenantId, companyId, id, actor);
  }

  @Post('process-recurring')
  @RequireAnyPermission('sales.manage', 'invoicing.manage', 'modules.manage')
  async processRecurring(@CurrentUser() user: TenantContext) {
    const companyId = this.getActiveCompanyId(user);
    const actor = {
      tenantId: user.tenantId,
      companyId,
      userId: user.userId,
      roles: user.roles || [],
      permissions: user.permissions || [],
    };
    return this.subscriptionsService.processDueSubscriptions(user.tenantId, companyId, actor);
  }
}
