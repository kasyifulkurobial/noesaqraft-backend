import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { InventoryActiveGuard, assertOperationPermission, toActor } from './inventory-access';
import type { OperationAction } from './inventory.constants';
import { InventoryPdfService } from './inventory-pdf.service';
import { StockBatchesService } from './stock-batches.service';
import { BatchLinesDto, BatchTransfersDto, CreateStockBatchDto, QueryBatchesDto, QueryWaveLinesDto, SaveStockBatchDto, ValidateStockBatchDto } from './dto/inventory.dto';

const uuid = new ParseUUIDPipe();

/** Batches and waves. Who may work on the transfers of a kind may batch them: the permission depends on the record, so it is checked here. */
@Controller('inventory/batches')
@UseGuards(AuthGuard, PermissionsGuard, InventoryActiveGuard)
@RequirePermissions('inventory.read')
export class StockBatchesController {
  constructor(
    private readonly batches: StockBatchesService,
    private readonly pdf: InventoryPdfService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryBatchesDto) {
    return this.batches.list(toActor(user), q);
  }

  @Get('wave-lines')
  waveLines(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryWaveLinesDto) {
    return this.batches.waveLines(toActor(user), q);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.batches.get(toActor(user), id);
  }

  @Get(':id/pdf')
  async printPdf(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Res() res: Response): Promise<void> {
    const { buffer, filename } = await this.pdf.batchPdf(toActor(user), id);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`, 'Content-Length': String(buffer.length) });
    res.end(buffer);
  }

  @Post()
  async create(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateStockBatchDto) {
    const actor = toActor(user);
    assertOperationPermission(user, await this.batches.typeOf(actor, dto), 'create');
    return this.batches.create(actor, dto);
  }

  @Put(':id')
  async update(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: SaveStockBatchDto) {
    return this.batches.update(await this.allowed(user, id, 'create'), id, dto);
  }

  @Post(':id/transfers')
  @HttpCode(200)
  async add(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: BatchTransfersDto) {
    return this.batches.add(await this.allowed(user, id, 'create'), id, { operationIds: dto.operationIds });
  }

  @Post(':id/lines')
  @HttpCode(200)
  async addLines(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: BatchLinesDto) {
    return this.batches.add(await this.allowed(user, id, 'create'), id, { lineIds: dto.lineIds });
  }

  @Post(':id/remove-transfers')
  @HttpCode(200)
  async removeTransfers(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: BatchTransfersDto) {
    return this.batches.removeTransfers(await this.allowed(user, id, 'create'), id, dto.operationIds);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  async confirm(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.batches.confirm(await this.allowed(user, id, 'create'), id);
  }

  @Post(':id/reserve')
  @HttpCode(200)
  async reserve(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.batches.reserve(await this.allowed(user, id, 'create'), id);
  }

  @Post(':id/validate')
  @HttpCode(200)
  async validate(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: ValidateStockBatchDto) {
    return this.batches.validate(await this.allowed(user, id, 'validate'), id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.batches.cancel(await this.allowed(user, id, 'create'), id);
  }

  private async allowed(user: AuthenticatedRequestUser, id: string, action: OperationAction) {
    const actor = toActor(user);
    assertOperationPermission(user, await this.batches.typeOf(actor, { batchId: id }), action);
    return actor;
  }
}
