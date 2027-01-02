import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequireAnyPermission, RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { InventoryActiveGuard, assertOperationPermission, toActor } from './inventory-access';
import { AddPackageDto, ContainPackagesDto, PackOperationDto, PackageLabelsDto, QueryPackagesDto, SavePackageTypeDto, UnpackOperationLinesDto, UpdateStockPackageDto } from './dto/inventory.dto';
import { InventoryPdfService } from './inventory-pdf.service';
import { PackagesService } from './packages.service';
import { StockOperationsService } from './stock-operations.service';

const uuid = ParseUUIDPipe;

@Controller('inventory')
@UseGuards(AuthGuard, PermissionsGuard, InventoryActiveGuard)
export class PackagesController {
  constructor(
    private readonly packages: PackagesService,
    private readonly operations: StockOperationsService,
    private readonly pdf: InventoryPdfService,
  ) {}

  @Get('package-types')
  @RequirePermissions('inventory.read')
  listTypes(@CurrentUser() user: AuthenticatedRequestUser, @Query('includeInactive') includeInactive?: string) {
    return this.packages.listTypes(toActor(user), includeInactive === 'true');
  }

  @Post('package-types')
  @RequirePermissions('inventory.warehouses.manage')
  createType(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: SavePackageTypeDto) {
    return this.packages.createType(toActor(user), dto);
  }

  @Patch('package-types/:id')
  @RequirePermissions('inventory.warehouses.manage')
  updateType(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: SavePackageTypeDto) {
    return this.packages.updateType(toActor(user), id, dto);
  }

  @Delete('package-types/:id')
  @RequirePermissions('inventory.warehouses.manage')
  removeType(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.packages.removeType(toActor(user), id);
  }

  @Get('packages')
  @RequirePermissions('inventory.read')
  list(@CurrentUser() user: AuthenticatedRequestUser, @Query() query: QueryPackagesDto) {
    return this.packages.list(toActor(user), query);
  }

  @Get('packages/labels')
  @RequirePermissions('inventory.read')
  async labels(@CurrentUser() user: AuthenticatedRequestUser, @Query() query: PackageLabelsDto, @Res() res: Response) {
    const labels = await this.packages.labels(toActor(user), query);
    const buffer = await this.pdf.packageLabelsPdf(toActor(user), labels);
    const filename = `LABEL-${labels.length === 1 ? labels[0]!.number : `${labels.length}-PAKET`}.pdf`;
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`, 'Content-Length': buffer.length });
    res.end(buffer);
  }

  @Post('packages/contain')
  @RequireAnyPermission('inventory.transfers.create', 'inventory.deliveries.create', 'inventory.receipts.create')
  contain(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: ContainPackagesDto) {
    return this.packages.contain(toActor(user), dto);
  }

  @Get('packages/:id')
  @RequirePermissions('inventory.read')
  get(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.packages.get(toActor(user), id);
  }

  @Patch('packages/:id')
  @RequirePermissions('inventory.transfers.create')
  update(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateStockPackageDto) {
    return this.packages.update(toActor(user), id, dto);
  }

  @Post('packages/:id/unpack')
  @RequirePermissions('inventory.transfers.validate')
  unpack(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.packages.unpack(toActor(user), id);
  }

  @Post('operations/:id/pack')
  @RequirePermissions('inventory.read')
  async pack(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: PackOperationDto) {
    await this.assertMayEdit(user, id);
    return this.packages.pack(toActor(user), id, dto);
  }

  @Post('operations/:id/take-out')
  @RequirePermissions('inventory.read')
  async takeOut(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: UnpackOperationLinesDto) {
    await this.assertMayEdit(user, id);
    return this.packages.takeOut(toActor(user), id, dto);
  }

  @Post('operations/:id/add-package')
  @RequirePermissions('inventory.read')
  async addPackage(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: AddPackageDto) {
    await this.assertMayEdit(user, id);
    return this.packages.addToOperation(toActor(user), id, dto);
  }

  /** Packing changes the document: it needs the permission that editing this kind of document needs */
  private async assertMayEdit(user: AuthenticatedRequestUser, operationId: string): Promise<void> {
    assertOperationPermission(user, await this.operations.getOperationType(toActor(user), operationId), 'create');
  }
}
