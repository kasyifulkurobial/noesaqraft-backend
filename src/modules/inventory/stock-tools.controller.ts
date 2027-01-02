import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UseGuards, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { CostVisibility, CostVisibilityInterceptor, InventoryActiveGuard, assertOperationPermission, toActor } from './inventory-access';
import { ScanService } from './scan.service';
import { StockLabelsService } from './stock-labels.service';
import { StockOperationsService } from './stock-operations.service';
import { StockToolsService } from './stock-tools.service';
import { LocationLabelsDto, LotLabelsDto, ProductLabelsDto, QueryScanDto, RelocateStockDto, RequestCountDto, ScanDto, SetScannedLineDto, SettleUncountedDto, StartScanDto } from './dto/stock-tools.dto';

const uuid = new ParseUUIDPipe();

export function sendPdf(res: Response, pdf: Buffer, filename: string): void {
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}.pdf"`, 'Content-Length': pdf.length });
  res.end(pdf);
}

@Controller('inventory')
@UseGuards(AuthGuard, PermissionsGuard, InventoryActiveGuard)
@UseInterceptors(CostVisibilityInterceptor)
@CostVisibility({ keys: ['value'] })
export class StockToolsController {
  constructor(
    private readonly scans: ScanService,
    private readonly tools: StockToolsService,
    private readonly labels: StockLabelsService,
    private readonly operations: StockOperationsService,
  ) {}

  @Get('scan/home')
  @RequirePermissions('inventory.read')
  home(@CurrentUser() user: AuthenticatedRequestUser) {
    return this.scans.home(toActor(user));
  }

  @Get('scan')
  @RequirePermissions('inventory.read')
  find(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryScanDto) {
    return this.scans.find(toActor(user), q.code);
  }

  @Post('scan/start')
  @RequirePermissions('inventory.read')
  async start(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: StartScanDto) {
    assertOperationPermission(user, await this.scans.typeToStart(toActor(user), dto), 'create');
    return this.scans.start(toActor(user), dto);
  }

  @Post('operations/:id/scan')
  @HttpCode(200)
  @RequirePermissions('inventory.read')
  async scan(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: ScanDto) {
    await this.assertMayEdit(user, id);
    return this.scans.scan(toActor(user), id, dto);
  }

  @Put('operations/:id/scanned-lines/:lineId')
  @RequirePermissions('inventory.read')
  async setLine(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Param('lineId', uuid) lineId: string, @Body() dto: SetScannedLineDto) {
    await this.assertMayEdit(user, id);
    return this.scans.setLine(toActor(user), id, lineId, dto);
  }

  @Delete('operations/:id/scanned-lines/:lineId')
  @RequirePermissions('inventory.read')
  async removeLine(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Param('lineId', uuid) lineId: string) {
    await this.assertMayEdit(user, id);
    return this.scans.removeLine(toActor(user), id, lineId);
  }

  @Put('operations/:id/uncounted')
  @RequirePermissions('inventory.adjustments.manage')
  settleUncounted(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: SettleUncountedDto) {
    return this.scans.settleUncounted(toActor(user), id, dto.mode);
  }

  @Post('stock/relocate')
  @RequirePermissions('inventory.transfers.validate')
  relocate(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: RelocateStockDto) {
    return this.tools.relocate(toActor(user), dto);
  }

  @Post('stock/request-count')
  @RequirePermissions('inventory.adjustments.manage')
  requestCount(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: RequestCountDto) {
    return this.tools.requestCount(toActor(user), dto);
  }

  @Get('labels/products')
  @RequirePermissions('inventory.read')
  async productLabels(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: ProductLabelsDto, @Res() res: Response) {
    sendPdf(res, await this.labels.products(toActor(user), q), 'LABEL-BARANG');
  }

  @Get('labels/lots')
  @RequirePermissions('inventory.read')
  async lotLabels(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: LotLabelsDto, @Res() res: Response) {
    sendPdf(res, await this.labels.lots(toActor(user), q), 'LABEL-LOT');
  }

  @Get('labels/locations')
  @RequirePermissions('inventory.read')
  async locationLabels(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: LocationLabelsDto, @Res() res: Response) {
    sendPdf(res, await this.labels.locations(toActor(user), q), 'LABEL-LOKASI');
  }

  @Get('labels/scan-sheet')
  @RequirePermissions('inventory.read')
  async scanSheet(@CurrentUser() user: AuthenticatedRequestUser, @Res() res: Response) {
    sendPdf(res, await this.labels.scanSheet(toActor(user)), 'KODE-SCAN');
  }

  private async assertMayEdit(user: AuthenticatedRequestUser, operationId: string): Promise<void> {
    assertOperationPermission(user, await this.operations.getOperationType(toActor(user), operationId), 'create');
  }
}
