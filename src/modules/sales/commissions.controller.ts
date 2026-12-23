import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { ModuleActiveGuard } from '../../core/modules/module-active.guard';
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator';
import type { SalesActor } from './quotation-templates.service';
import type {
  CreateCommissionPlanInput,
  UpdateCommissionPlanInput,
} from '@nusa-erp/core-manifest';
import { CommissionsService } from './commissions.service';
import {
  CreateCommissionAdjustmentDto,
  CreateCommissionPlanDto,
  UpdateCommissionAdjustmentDto,
  UpdateCommissionPlanDto,
} from './dto/sales.dto';

function toActor(user: any): SalesActor {
  const companyId = user?.activeCompanyId || user?.companyId;
  if (!companyId) throw new BadRequestException('No active company found in your session');
  return {
    tenantId: user.tenantId,
    companyId,
    userId: user.userId || user.id,
    isSystemAdmin: user.roles?.includes('system-admin') ?? false,
    permissions: user.permissions ?? [],
  };
}

function canManageCommissions(user: any): boolean {
  if (user?.roles?.includes('system-admin')) return true;
  return Array.isArray(user?.permissions) && user.permissions.includes('sales.manage');
}

export const CommissionsActiveGuard = ModuleActiveGuard('sales', 'Sales');

@Controller('sales/commissions')
@UseGuards(AuthGuard, PermissionsGuard, CommissionsActiveGuard)
export class CommissionsController {
  constructor(private readonly service: CommissionsService) {}

  // -----------------------------------------------------------
  // COMMISSION PLANS
  // -----------------------------------------------------------

  @Get('plans')
  @RequirePermissions('sales.read')
  async listPlans(@CurrentUser() user: User) {
    return this.service.listPlans(toActor(user));
  }

  @Get('plans/:id')
  @RequirePermissions('sales.read')
  async getPlan(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.getPlan(toActor(user), id);
  }

  @Post('plans')
  @RequirePermissions('sales.manage')
  async createPlan(@CurrentUser() user: User, @Body() dto: CreateCommissionPlanDto) {
    return this.service.createPlan(toActor(user), dto as unknown as CreateCommissionPlanInput);
  }

  @Put('plans/:id')
  @RequirePermissions('sales.manage')
  async updatePlan(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateCommissionPlanDto,
  ) {
    return this.service.updatePlan(toActor(user), id, dto as unknown as UpdateCommissionPlanInput);
  }

  @Post('plans/:id/approve')
  @RequirePermissions('sales.manage')
  async approvePlan(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.transitionPlanState(toActor(user), id, 'APPROVED');
  }

  @Post('plans/:id/done')
  @RequirePermissions('sales.manage')
  async markPlanDone(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.transitionPlanState(toActor(user), id, 'DONE');
  }

  @Post('plans/:id/cancel')
  @RequirePermissions('sales.manage')
  async cancelPlan(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.transitionPlanState(toActor(user), id, 'CANCEL');
  }

  @Post('plans/:id/draft')
  @RequirePermissions('sales.manage')
  async resetPlanToDraft(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.transitionPlanState(toActor(user), id, 'DRAFT');
  }

  @Post('plans/:id/generate-targets')
  @RequirePermissions('sales.manage')
  async regenerateTargets(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.regenerateTargets(toActor(user), id);
  }

  @Delete('plans/:id')
  @RequirePermissions('sales.manage')
  async deletePlan(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.deletePlan(toActor(user), id);
  }

  // -----------------------------------------------------------
  // ADJUSTMENTS
  // -----------------------------------------------------------

  @Get('adjustments')
  @RequirePermissions('sales.read')
  async listAdjustments(@CurrentUser() user: User, @Query('planId') planId?: string) {
    return this.service.listAdjustments(toActor(user), planId);
  }

  @Post('adjustments')
  @RequirePermissions('sales.manage')
  async createAdjustment(@CurrentUser() user: User, @Body() dto: CreateCommissionAdjustmentDto) {
    return this.service.createAdjustment(toActor(user), dto);
  }

  @Put('adjustments/:id')
  @RequirePermissions('sales.manage')
  async updateAdjustment(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: UpdateCommissionAdjustmentDto,
  ) {
    return this.service.updateAdjustment(toActor(user), id, dto);
  }

  @Delete('adjustments/:id')
  @RequirePermissions('sales.manage')
  async deleteAdjustment(
    @CurrentUser() user: User,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.deleteAdjustment(toActor(user), id);
  }

  // -----------------------------------------------------------
  // ACHIEVEMENTS & COMMISSION REPORTS
  // -----------------------------------------------------------

  @Get('achievements')
  @RequirePermissions('sales.read')
  async listAchievements(
    @CurrentUser() user: User,
    @Query('my') my?: string,
    @Query('planId') planId?: string,
  ) {
    const forceMy = !canManageCommissions(user);
    return this.service.listAchievements(toActor(user), {
      myOnly: forceMy || my === '1' || my === 'true',
      planId,
    });
  }

  @Get('report')
  @RequirePermissions('sales.read')
  async getReport(
    @CurrentUser() user: User,
    @Query('my') my?: string,
    @Query('planId') planId?: string,
  ) {
    const forceMy = !canManageCommissions(user);
    return this.service.getReport(toActor(user), {
      myOnly: forceMy || my === '1' || my === 'true',
      planId,
    });
  }
}
