import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UseGuards, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';
import { PrismaService } from '../../core/prisma/prisma.service';
import { companyUsers } from '../../core/modules/company-users';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { InventoryActiveGuard, CostVisibilityInterceptor, assertOperationPermission, toActor } from './inventory-access';
import { DropshipService } from './dropship.service';
import { WarehousesService } from './warehouses.service';
import { StockOperationsService } from './stock-operations.service';
import { InventoryReportsService } from './inventory-reports.service';
import { CreateRevaluationDto } from './dto/putaway.dto';
import { InventoryRevaluationService } from './inventory-revaluation.service';
import { DeliveryProofService } from './delivery-proof.service';
import { InventoryPdfService } from './inventory-pdf.service';
import { sendPdf } from './stock-tools.controller';
import {
  AnnualCountSettingDto,
  CancelStockOperationDto,
  CreateReturnOperationDto,
  CreateStockLocationDto,
  CreateStockOperationDto,
  CreateWarehouseDto,
  OperationVersionDto,
  QueryLocationsDto,
  QueryMovementsDto,
  QueryMovesAnalysisDto,
  QueryOperationsDto,
  QueryOverviewDto,
  QueryProductQuantitiesDto,
  QueryStockDto,
  QueryValuationDto,
  QueryValuationLayersDto,
  QueryWarehousesDto,
  SignOperationDto,
  UpdateOperationInfoDto,
  UpdateStockLocationDto,
  UpdateStockOperationDto,
  UpdateWarehouseDto,
  ValidateStockOperationDto,
} from './dto/inventory.dto';

const uuid = new ParseUUIDPipe();

@Controller('inventory')
@UseGuards(AuthGuard, PermissionsGuard, InventoryActiveGuard)
@UseInterceptors(CostVisibilityInterceptor)
export class InventoryController {
  constructor(
    private readonly warehouses: WarehousesService,
    private readonly operations: StockOperationsService,
    private readonly reports: InventoryReportsService,
    private readonly revaluation: InventoryRevaluationService,
    private readonly pdf: InventoryPdfService,
    private readonly prisma: PrismaService,
    private readonly dropship: DropshipService,
    private readonly proof: DeliveryProofService,
  ) { }

  @Get('overview')
  @RequirePermissions('inventory.read')
  overview(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryOverviewDto) {
    const a = toActor(user);
    return this.reports.overview(a.tenantId, a.companyId, q.limit, q.warehouseId);
  }

  @Get('stock')
  @RequirePermissions('inventory.reports.read')
  stock(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryStockDto) {
    return this.reports.stock(user.tenantId, toActor(user).companyId, q);
  }

  @Get('valuation')
  @RequirePermissions('inventory.reports.read')
  valuation(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryValuationDto) {
    const a = toActor(user);
    return this.reports.valuationReport(a.tenantId, a.companyId, q);
  }

  @Get('valuation/revaluations')
  @RequirePermissions('inventory.reports.read')
  revaluations(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryValuationLayersDto) {
    return this.revaluation.list(toActor(user), q);
  }

  @Post('valuation/revaluations')
  @RequirePermissions('inventory.manage')
  revalue(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateRevaluationDto) {
    return this.revaluation.revalueManually(toActor(user), dto);
  }

  @Get('valuation/layers')
  @RequirePermissions('inventory.reports.read')
  valuationLayers(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryValuationLayersDto) {
    const a = toActor(user);
    return this.reports.valuationLayers(a.tenantId, a.companyId, q);
  }

  @Get('movements')
  @RequirePermissions('inventory.read')
  movements(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryMovementsDto) {
    const a = toActor(user);
    return this.reports.movements(a.tenantId, a.companyId, q);
  }

  @Get('reports/moves-analysis')
  @RequirePermissions('inventory.reports.read')
  movesAnalysis(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryMovesAnalysisDto) {
    const a = toActor(user);
    return this.reports.movesAnalysis(a.tenantId, a.companyId, q);
  }

  @Get('users')
  @RequirePermissions('inventory.read')
  users(@CurrentUser() user: AuthenticatedRequestUser) {
    const a = toActor(user);
    return companyUsers(this.prisma, a.tenantId, a.companyId);
  }

  @Get('products/quantities')
  @RequirePermissions('inventory.read')
  productQuantities(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryProductQuantitiesDto) {
    return this.reports.productQuantities(toActor(user).companyId, q.ids, q.grouped ?? false);
  }

  @Get('products/:id/stock-summary')
  @RequirePermissions('inventory.read')
  productSummary(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    const a = toActor(user);
    return this.reports.productSummary(a.tenantId, a.companyId, id);
  }

  @Get('warehouses')
  @RequirePermissions('inventory.read')
  listWarehouses(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryWarehousesDto) {
    const a = toActor(user);
    return this.warehouses.listWarehouses(a.tenantId, a.companyId, q);
  }

  @Get('warehouses/:id')
  @RequirePermissions('inventory.read')
  getWarehouse(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    const a = toActor(user);
    return this.warehouses.getWarehouse(a.tenantId, a.companyId, id);
  }

  @Post('warehouses')
  @RequirePermissions('inventory.warehouses.manage')
  createWarehouse(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateWarehouseDto) {
    const a = toActor(user);
    return this.warehouses.createWarehouse(a.tenantId, a.companyId, a.userId, dto);
  }

  @Put('warehouses/:id')
  @RequirePermissions('inventory.warehouses.manage')
  updateWarehouse(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateWarehouseDto) {
    const a = toActor(user);
    return this.warehouses.updateWarehouse(a.tenantId, a.companyId, a.userId, id, dto);
  }

  @Get('annual-count')
  @RequirePermissions('inventory.read')
  annualCount(@CurrentUser() user: AuthenticatedRequestUser) {
    return this.warehouses.annualCount(toActor(user).companyId);
  }

  @Put('annual-count')
  @RequirePermissions('inventory.warehouses.manage')
  setAnnualCount(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: AnnualCountSettingDto) {
    const a = toActor(user);
    return this.warehouses.setAnnualCount(a.tenantId, a.companyId, a.userId, dto);
  }

  @Get('locations')
  @RequirePermissions('inventory.read')
  listLocations(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryLocationsDto) {
    const a = toActor(user);
    return this.warehouses.listLocations(a.tenantId, a.companyId, q);
  }

  @Get('locations/:id')
  @RequirePermissions('inventory.read')
  getLocation(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    const a = toActor(user);
    return this.warehouses.getLocation(a.tenantId, a.companyId, id);
  }

  @Post('locations')
  @RequirePermissions('inventory.warehouses.manage')
  createLocation(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateStockLocationDto) {
    const a = toActor(user);
    return this.warehouses.createLocation(a.tenantId, a.companyId, a.userId, dto);
  }

  @Put('locations/:id')
  @RequirePermissions('inventory.warehouses.manage')
  updateLocation(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateStockLocationDto) {
    const a = toActor(user);
    return this.warehouses.updateLocation(a.tenantId, a.companyId, a.userId, id, dto);
  }

  @Get('operations')
  @RequirePermissions('inventory.read')
  listOperations(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryOperationsDto) {
    return this.operations.listOperations(toActor(user), q);
  }

  /** Odoo "Run scheduler": reserve the operations of a type that reserves by date and are now due */
  @Post('operations/reserve-due')
  @RequirePermissions('inventory.read')
  async reserveDue(@CurrentUser() user: AuthenticatedRequestUser) {
    assertOperationPermission(user, 'DELIVERY', 'create');
    const actor = toActor(user);
    return { reserved: await this.operations.reserveDueOperations({ tenantId: actor.tenantId, companyId: actor.companyId }) };
  }

  @Get('operations/:id')
  @RequirePermissions('inventory.read')
  getOperation(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.operations.getOperation(toActor(user), id);
  }

  /** What can be printed for a transfer now, the automatic ones of its operation type marked */
  @Get('operations/:id/prints')
  @RequirePermissions('inventory.read')
  prints(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.pdf.printsOf(toActor(user), id);
  }

  @Get('operations/:id/return-slip')
  @RequirePermissions('inventory.read')
  async returnSlip(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Res() res: Response) {
    const { buffer, filename } = await this.pdf.returnSlipPdf(toActor(user), id);
    sendPdf(res, buffer, filename);
  }

  @Get('operations/:id/pdf')
  @RequirePermissions('inventory.read')
  async operationPdf(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', uuid) id: string,
    @Query('format') format: string | undefined,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.pdf.operationPdf(toActor(user), id, format);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${filename}"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }

  @Put('operations/:id/signature')
  @RequirePermissions('inventory.read')
  async signOperation(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: SignOperationDto) {
    const actor = toActor(user);
    assertOperationPermission(user, await this.operations.getOperationType(actor, id), 'validate');
    return this.proof.sign(actor, id, dto);
  }

  @Get('operations/:id/signature')
  @RequirePermissions('inventory.read')
  async operationSignature(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Res() res: Response) {
    const image = await this.proof.signatureImage(toActor(user), id);
    res.set({ 'Content-Type': 'image/png', 'Content-Length': image.length, 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-site', 'Cache-Control': 'private, no-cache' });
    res.end(image);
  }

  @Post('operations/:id/email')
  @HttpCode(200)
  @RequirePermissions('inventory.read')
  async emailOperation(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    const actor = toActor(user);
    assertOperationPermission(user, await this.operations.getOperationType(actor, id), 'validate');
    return this.proof.sendSlip(actor, id);
  }

  @Delete('operations/:id')
  @HttpCode(204)
  @RequirePermissions('inventory.read')
  async deleteOperation(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    const actor = toActor(user);
    assertOperationPermission(user, await this.operations.getOperationType(actor, id), 'create');
    await this.operations.remove(actor, id);
  }

  @Post('operations')
  @RequirePermissions('inventory.read')
  createOperation(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateStockOperationDto) {
    assertOperationPermission(user, dto.type, 'create');
    return this.operations.create(toActor(user), dto);
  }

  @Put('operations/:id')
  @RequirePermissions('inventory.read')
  async updateOperation(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateStockOperationDto) {
    const actor = toActor(user);
    assertOperationPermission(user, await this.operations.getOperationType(actor, id), 'create');
    return this.operations.update(actor, id, dto);
  }

  @Put('operations/:id/info')
  @RequirePermissions('inventory.read')
  async updateOperationInfo(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateOperationInfoDto) {
    const actor = toActor(user);
    assertOperationPermission(user, await this.operations.getOperationType(actor, id), 'create');
    return this.operations.updateInfo(actor, id, dto);
  }

  @Post('operations/:id/ready')
  @RequirePermissions('inventory.read')
  async markReady(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: OperationVersionDto) {
    const actor = toActor(user);
    assertOperationPermission(user, await this.operations.getOperationType(actor, id), 'create');
    return this.operations.markReady(actor, id, dto.version);
  }

  @Post('operations/:id/unreserve')
  @RequirePermissions('inventory.read')
  async unreserve(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: OperationVersionDto) {
    const actor = toActor(user);
    assertOperationPermission(user, await this.operations.getOperationType(actor, id), 'create');
    return this.operations.unreserve(actor, id, dto.version);
  }

  @Post('operations/:id/take-from-stock')
  @HttpCode(200)
  @RequirePermissions('inventory.read')
  async takeFromStock(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: OperationVersionDto) {
    const actor = toActor(user);
    assertOperationPermission(user, await this.operations.getOperationType(actor, id), 'create');
    return this.operations.takeFromStock(actor, id, dto.version);
  }

  @Post('operations/:id/validate')
  @RequirePermissions('inventory.read')
  async validate(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: ValidateStockOperationDto) {
    const actor = toActor(user);
    assertOperationPermission(user, await this.operations.getOperationType(actor, id), 'validate');
    return this.operations.validate(actor, id, dto);
  }

  @Post('operations/:id/cancel')
  @RequirePermissions('inventory.read')
  async cancel(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: CancelStockOperationDto) {
    const actor = toActor(user);
    assertOperationPermission(user, await this.operations.getOperationType(actor, id), 'cancel');
    return this.operations.cancel(actor, id, dto);
  }

  @Post('operations/:id/return')
  @RequirePermissions('inventory.read')
  async createReturn(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', uuid) id: string,
    @Body() dto: CreateReturnOperationDto,
  ) {
    const actor = toActor(user);
    // A return is a new receipt (of a delivery), a new delivery (of a receipt) or a reversed transfer: whoever may not create
    // that kind of document may not create it through a return either (inventory.read used to be enough)
    const sourceType = await this.operations.getOperationType(actor, id);
    const returnType = sourceType === 'DELIVERY' ? 'RECEIPT' : sourceType === 'RECEIPT' ? 'DELIVERY' : sourceType;
    assertOperationPermission(user, returnType, 'create');
    return this.operations.createReturn(actor, id, dto);
  }

  @Get('integrations/sales-orders/:id')
  @RequirePermissions('inventory.read')
  salesOrderSummary(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    const a = toActor(user);
    return this.reports.linkedToSalesOrder(a.tenantId, a.companyId, id);
  }

  @Get('integrations/purchase-orders/:id')
  @RequirePermissions('inventory.read')
  purchaseOrderSummary(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    const a = toActor(user);
    return this.reports.linkedToPurchaseOrder(a.tenantId, a.companyId, id);
  }

  @Post('integrations/sales-orders/:id/delivery')
  @RequirePermissions('inventory.deliveries.create')
  createDeliveryForOrder(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.operations.ensureOperationForOrder(toActor(user), 'sales', id);
  }

  /** Buys what the dropshipped lines of a confirmed order still need: at confirmation this happens by itself */
  @Post('integrations/sales-orders/:id/dropship')
  @RequirePermissions('inventory.deliveries.create', 'purchase.create')
  createDropshipForOrder(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.dropship.syncOrder(toActor(user), id);
  }

  @Post('integrations/purchase-orders/:id/receipt')
  @RequirePermissions('inventory.receipts.create')
  createReceiptForOrder(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.operations.ensureOperationForOrder(toActor(user), 'purchase', id);
  }
}
