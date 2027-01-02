import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../core/auth/decorators/require-permissions.decorator';
import { AllocateDto, AllocationLabelsDto, AllocationSourceDto, DeallocateDto } from './dto/allocation.dto';
import { InventoryActiveGuard, assertOperationPermission, toActor } from './inventory-access';
import { InventoryPdfService } from './inventory-pdf.service';
import { StockAllocationService } from './stock-allocation.service';
import { StockLabelsService } from './stock-labels.service';
import { sendPdf } from './stock-tools.controller';

const has = (user: AuthenticatedRequestUser, permission: string) => Boolean(user.roles?.includes('system-admin') || user.permissions?.includes(permission));

@Controller('inventory/allocation')
@UseGuards(AuthGuard, PermissionsGuard, InventoryActiveGuard)
@RequireAnyPermission('inventory.read', 'manufacturing.read')
export class StockAllocationController {
  constructor(
    private readonly allocation: StockAllocationService,
    private readonly pdf: InventoryPdfService,
    private readonly labels: StockLabelsService,
  ) {}

  @Get()
  report(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: AllocationSourceDto) {
    this.assertMaySee(user, q);
    return this.allocation.report(toActor(user), q);
  }

  @Get('pdf')
  async list(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: AllocationSourceDto, @Res() res: Response) {
    const report = await this.report(user, q);
    sendPdf(res, await this.pdf.allocationPdf(toActor(user), report), `ALOKASI-${report.number.replace(/\//g, '-')}`);
  }

  @Get('labels')
  async printLabels(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: AllocationLabelsDto, @Res() res: Response) {
    const report = await this.report(user, q);
    sendPdf(res, await this.labels.allocation(report, q.format), `LABEL-ALOKASI-${report.number.replace(/\//g, '-')}`);
  }

  @Post('assign')
  @HttpCode(200)
  async assign(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: AllocateDto) {
    await this.assertMayChange(user, dto, dto.lines.map((l) => l.demandId));
    return this.allocation.assign(toActor(user), dto);
  }

  @Post('unassign')
  @HttpCode(200)
  async unassign(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: DeallocateDto) {
    await this.assertMayChange(user, dto, [dto.demandId]);
    return this.allocation.unassign(toActor(user), dto);
  }

  private assertMaySee(user: AuthenticatedRequestUser, of: AllocationSourceDto): void {
    const needed = of.productionId ? 'manufacturing.read' : 'inventory.read';
    if (!has(user, needed)) throw new ForbiddenException(`Access denied: you do not have the permission [${needed}]`);
  }

  /** Giving goods to a document changes what that document reserves: whoever may edit it may do that */
  private async assertMayChange(user: AuthenticatedRequestUser, of: AllocationSourceDto, demandIds: string[]): Promise<void> {
    this.assertMaySee(user, of);
    for (const type of await this.allocation.typesOf(toActor(user), demandIds)) {
      if (type !== 'PRODUCTION') assertOperationPermission(user, type, 'create');
      else if (!has(user, 'manufacturing.orders.manage')) throw new ForbiddenException('Access denied: you do not have the permission [manufacturing.orders.manage]');
    }
  }
}
