import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, ParseEnumPipe, ParseUUIDPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequireAnyPermission, RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { InventoryActiveGuard, assertOperationPermission, toActor } from './inventory-access';
import { QualityAlertsService } from './quality-alerts.service';
import { QualityAnalysisService } from './quality-analysis.service';
import { QualityChecksService } from './quality-checks.service';
import { QualityPointsService } from './quality-points.service';
import { QualitySetupService } from './quality-setup.service';
import { StockOperationsService } from './stock-operations.service';
import {
  CreateQualityCheckDto, QualityAnalysisQueryDto, QualityCheckResultDto, QualityCountsQueryDto, QualityDocumentDto, QueryQualityAlertsDto, QueryQualityChecksDto, QueryQualityPointsDto,
  SaveQualityAlertDto, SaveQualityPointDto, SaveQualitySetupDto,
} from './dto/quality.dto';

enum SetupKind {
  teams = 'teams',
  stages = 'stages',
  reasons = 'reasons',
  tags = 'tags',
}

const uuid = new ParseUUIDPipe();
const PRODUCE = 'manufacturing.orders.manage';
/** Whoever handles goods can report a problem with them */
const HANDLES_GOODS = ['inventory.manage', 'inventory.receipts.create', 'inventory.deliveries.create', 'inventory.transfers.validate', PRODUCE] as const;
const READS = ['inventory.read', 'manufacturing.read'] as const;

@Controller('inventory/quality')
@UseGuards(AuthGuard, PermissionsGuard, InventoryActiveGuard)
export class QualityController {
  constructor(
    private readonly setup: QualitySetupService,
    private readonly points: QualityPointsService,
    private readonly checks: QualityChecksService,
    private readonly alerts: QualityAlertsService,
    private readonly reports: QualityAnalysisService,
    private readonly operations: StockOperationsService,
  ) {}

  @Get('setup')
  @RequireAnyPermission(...READS)
  getSetup(@CurrentUser() user: AuthenticatedRequestUser) {
    return this.setup.get(toActor(user));
  }

  @Put('setup/:kind')
  @RequirePermissions('inventory.warehouses.manage')
  saveSetup(@CurrentUser() user: AuthenticatedRequestUser, @Param('kind', new ParseEnumPipe(SetupKind)) kind: SetupKind, @Body() dto: SaveQualitySetupDto) {
    return this.setup.save(toActor(user), kind, dto.items);
  }

  @Get('analysis')
  @RequirePermissions('inventory.reports.read')
  analysis(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QualityAnalysisQueryDto) {
    return this.reports.analysis(toActor(user), q);
  }

  /** Smart buttons of a product or a lot */
  @Get('counts')
  @RequirePermissions('inventory.read')
  counts(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QualityCountsQueryDto) {
    return this.checks.counts(toActor(user), q);
  }

  /** Checks and alerts of one transfer, batch or manufacturing order */
  @Get('document')
  @RequireAnyPermission(...READS)
  document(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QualityDocumentDto) {
    return this.checks.ofDocument(toActor(user), q);
  }

  @Get('points')
  @RequirePermissions('inventory.read')
  listPoints(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryQualityPointsDto) {
    return this.points.list(toActor(user), q);
  }

  @Get('points/:id')
  @RequirePermissions('inventory.read')
  getPoint(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.points.get(toActor(user), id);
  }

  @Post('points')
  @RequirePermissions('inventory.warehouses.manage')
  createPoint(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: SaveQualityPointDto) {
    return this.points.create(toActor(user), dto);
  }

  @Put('points/:id')
  @RequirePermissions('inventory.warehouses.manage')
  updatePoint(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: SaveQualityPointDto) {
    return this.points.update(toActor(user), id, dto);
  }

  @Delete('points/:id')
  @HttpCode(204)
  @RequirePermissions('inventory.warehouses.manage')
  removePoint(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.points.remove(toActor(user), id);
  }

  @Get('checks')
  @RequirePermissions('inventory.read')
  listChecks(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryQualityChecksDto) {
    return this.checks.list(toActor(user), q);
  }

  @Get('checks/:id')
  @RequireAnyPermission(...READS)
  getCheck(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.checks.get(toActor(user), id);
  }

  @Get('checks/:id/picture')
  @RequireAnyPermission(...READS)
  async picture(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Res() res: Response) {
    const { mimeType, image } = await this.checks.picture(toActor(user), id);
    res.set({ 'Content-Type': mimeType, 'Content-Length': image.length, 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-site', 'Cache-Control': 'private, no-cache' });
    res.end(image);
  }

  @Post('checks')
  @RequireAnyPermission(...HANDLES_GOODS)
  async createCheck(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateQualityCheckDto) {
    await this.assertMayCheck(user, { operationId: dto.operationId ?? null, productionId: dto.productionId ?? null });
    return this.checks.create(toActor(user), dto);
  }

  @Post('checks/:id/result')
  @HttpCode(200)
  @RequireAnyPermission(...HANDLES_GOODS)
  async completeCheck(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: QualityCheckResultDto) {
    await this.assertMayCheck(user, await this.checks.documentOf(toActor(user), id));
    return this.checks.complete(toActor(user), id, dto);
  }

  @Post('checks/:id/correct')
  @HttpCode(200)
  @RequireAnyPermission(...HANDLES_GOODS)
  async correctCheck(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    await this.assertMayCheck(user, await this.checks.documentOf(toActor(user), id));
    return this.checks.correct(toActor(user), id);
  }

  @Delete('checks/:id')
  @HttpCode(204)
  @RequireAnyPermission(...HANDLES_GOODS)
  async removeCheck(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    await this.assertMayCheck(user, await this.checks.documentOf(toActor(user), id));
    return this.checks.remove(toActor(user), id);
  }

  @Get('alerts')
  @RequirePermissions('inventory.read')
  listAlerts(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryQualityAlertsDto) {
    return this.alerts.list(toActor(user), q);
  }

  @Get('alerts/:id')
  @RequirePermissions('inventory.read')
  getAlert(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.alerts.get(toActor(user), id);
  }

  @Post('alerts')
  @RequireAnyPermission(...HANDLES_GOODS)
  createAlert(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: SaveQualityAlertDto) {
    return this.alerts.create(toActor(user), dto);
  }

  @Put('alerts/:id')
  @RequireAnyPermission(...HANDLES_GOODS)
  updateAlert(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: SaveQualityAlertDto) {
    return this.alerts.update(toActor(user), id, dto);
  }

  @Delete('alerts/:id')
  @HttpCode(204)
  @RequirePermissions('inventory.manage')
  removeAlert(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.alerts.remove(toActor(user), id);
  }

  /** Whoever may finish the document may do its checks: a check can hold it back, and send its goods elsewhere */
  private async assertMayCheck(user: AuthenticatedRequestUser, ref: { operationId: string | null; productionId: string | null }): Promise<void> {
    if (ref.operationId) return assertOperationPermission(user, await this.operations.getOperationType(toActor(user), ref.operationId), 'validate');
    if (ref.productionId && !user.roles?.includes('system-admin') && !user.permissions?.includes(PRODUCE)) throw new ForbiddenException(`Access denied: you do not have the permission [${PRODUCE}]`);
  }
}
