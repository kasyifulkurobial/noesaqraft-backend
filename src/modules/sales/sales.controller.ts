import { CreateLoyaltyProgramDto, QueryLoyaltyProgramDto } from './dto/loyalty-program.dto';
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
  ForbiddenException,
  Res,
  ParseUUIDPipe,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import { TenantContext } from '@nusa-erp/core-manifest';
import { SalesService } from './sales.service';
import { LoyaltyProgramsService } from '../../core/loyalty/loyalty-programs.service';
import { SalesRewardsService } from './sales-rewards.service';
import { SalesShippingService } from './sales-shipping.service';
import {
  CreateSalesOrderDto,
  UpdateSalesOrderDto,
  CancelSalesOrderDto,
  QuerySalesOrderDto,
  SendOrderEmailDto,
  QuerySalesCustomersDto,
  QueryReportingBreakdownDto,
  QuerySalesDashboardDto,
  ConfirmSalesOrderDto,
  QueryAvailablePriceListsDto,
  ApplyPromoCodeDto,
  ApplyRewardDto,
  ChooseShippingDto,
  QueryShippingOptionsDto,
  PriceSalesLinesDto,
} from './dto/sales.dto';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { ModuleActiveGuard } from '../../core/modules/module-active.guard';
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';

export const SalesOrdersActiveGuard = ModuleActiveGuard('sales', 'Sales');

@Controller('sales')
@UseGuards(AuthGuard, PermissionsGuard, SalesOrdersActiveGuard)
export class SalesController {
  constructor(
    private readonly salesService: SalesService,
    private readonly loyaltyPrograms: LoyaltyProgramsService,
    private readonly rewards: SalesRewardsService,
    private readonly shipping: SalesShippingService,
  ) { }

  private getActiveCompanyId(user: any): string {
    const companyId = user?.activeCompanyId || user?.companyId;
    if (!companyId) {
      throw new BadRequestException('No active company found in your session');
    }
    return companyId;
  }

  @Get('dashboard')
  @RequirePermissions('sales.reports.read')
  async getDashboard(@CurrentUser() user: TenantContext, @Query() query: QuerySalesDashboardDto) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.getDashboardMetrics(user.tenantId, companyId, query);
  }

  @Get('products/:id/stats')
  @RequirePermissions('sales.read')
  async getProductStats(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('scope') scope?: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.getProductSalesStats(user.tenantId, companyId, id, scope === 'template' ? 'template' : 'product');
  }

  @Get('quotations')
  @RequirePermissions('sales.read')
  async findQuotations(
    @CurrentUser() user: TenantContext,
    @Query() query: QuerySalesOrderDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    if (query.myOnly) {
      query.salespersonId = user.userId;
    }
    return this.salesService.findQuotations(user.tenantId, companyId, query);
  }

  /** Documents per status for the whole filtered set (not just the loaded page); `status` itself is ignored so every column has a count */
  @Get('quotations/status-counts')
  @RequirePermissions('sales.read')
  async quotationStatusCounts(@CurrentUser() user: TenantContext, @Query() query: QuerySalesOrderDto) {
    return this.salesService.quotationStatusCounts(user.tenantId, this.getActiveCompanyId(user), query);
  }

  @Get('orders/status-counts')
  @RequirePermissions('sales.read')
  async orderStatusCounts(@CurrentUser() user: TenantContext, @Query() query: QuerySalesOrderDto) {
    return this.salesService.orderStatusCounts(user.tenantId, this.getActiveCompanyId(user), query);
  }

  @Get('orders')
  @RequirePermissions('sales.read')
  async findOrders(
    @CurrentUser() user: TenantContext,
    @Query() query: QuerySalesOrderDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.findOrders(user.tenantId, companyId, query);
  }

  @Get('customers')
  @RequirePermissions('sales.read')
  async findSalesCustomers(
    @CurrentUser() user: TenantContext,
    @Query() query: QuerySalesCustomersDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.findSalesCustomers(user.tenantId, companyId, {
      search: query.search,
      hasOrdersOnly: query.hasOrdersOnly === 'false' ? false : true,
      page: Math.max(1, parseInt(query.page ?? '1', 10) || 1),
      limit: Math.min(100, Math.max(1, parseInt(query.limit ?? '20', 10) || 20)),
    });
  }

  /** Price lists a quotation can use on a date: active and within their dates (the Pricelist dropdown of the quotation form) */
  @Get('price-lists')
  @RequirePermissions('sales.read')
  async findAvailablePriceLists(
    @CurrentUser() user: TenantContext,
    @Query() query: QueryAvailablePriceListsDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.findAvailablePriceLists(user.tenantId, companyId, query.date);
  }

  @Get('orders/upselling')
  @RequirePermissions('sales.read')
  async findOrdersToUpsell(
    @CurrentUser() user: TenantContext,
    @Query() query: QuerySalesOrderDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.findOrders(user.tenantId, companyId, {
      ...query,
      invoiceStatus: 'UPSELLING',
    });
  }

  @Get('loyalty-programs')
  @RequirePermissions('sales.read')
  async findLoyaltyPrograms(
    @CurrentUser() user: TenantContext,
    @Query() query: QueryLoyaltyProgramDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.loyaltyPrograms.findAll(user.tenantId, companyId, query, { requireSalesModule: true });
  }

  @Post('loyalty-programs')
  // These rows are what the Point of Sale applies to every sale: its configuration permission is needed too
  @RequirePermissions('sales.manage', 'pos.config.manage')
  async createLoyaltyProgram(
    @CurrentUser() user: TenantContext,
    @Body() dto: CreateLoyaltyProgramDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.loyaltyPrograms.create(user.tenantId, companyId, user.userId, dto, { requireSalesModule: true });
  }

  @Get('loyalty-programs/:id')
  @RequirePermissions('sales.read')
  async getLoyaltyProgram(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.loyaltyPrograms.get(user.tenantId, companyId, id, { requireSalesModule: true });
  }

  @Patch('loyalty-programs/:id')
  @RequirePermissions('sales.manage', 'pos.config.manage')
  async updateLoyaltyProgram(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CreateLoyaltyProgramDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.loyaltyPrograms.update(user.tenantId, companyId, user.userId, id, dto, { requireSalesModule: true });
  }

  @Delete('loyalty-programs/:id')
  @RequirePermissions('sales.manage', 'pos.config.manage')
  async deleteLoyaltyProgram(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.loyaltyPrograms.delete(user.tenantId, companyId, user.userId, id, { requireSalesModule: true });
  }

  @Get('reports/breakdown')
  @RequirePermissions('sales.reports.read')
  async getReportingBreakdown(
    @CurrentUser() user: TenantContext,
    @Query() query: QueryReportingBreakdownDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.getReportingBreakdown(user.tenantId, companyId, query);
  }

  @Get('orders/to-invoice')
  @RequirePermissions('sales.read')
  async findOrdersToInvoice(
    @CurrentUser() user: TenantContext,
    @Query() query: QuerySalesOrderDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.findOrders(user.tenantId, companyId, {
      ...query,
      invoiceStatus: 'TO_INVOICE',
    });
  }

  @Get('orders/:id')
  @RequirePermissions('sales.read')
  async findById(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.findById(user.tenantId, companyId, id);
  }

  @Post('price-lines')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('sales.read')
  priceLines(@CurrentUser() user: TenantContext, @Body() dto: PriceSalesLinesDto) {
    return this.salesService.priceLines(user.tenantId, this.getActiveCompanyId(user), dto);
  }

  @Post('orders')
  @RequirePermissions('sales.create')
  async createSalesOrder(
    @CurrentUser() user: TenantContext,
    @Body() dto: CreateSalesOrderDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.createSalesOrder(
      user.tenantId,
      companyId,
      user.userId,
      dto,
    );
  }

  @Patch('orders/:id')
  @RequirePermissions('sales.update')
  async updateSalesOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSalesOrderDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    // Raising a confirmed order over the credit limit is the same override as confirming over it
    if (dto.overrideCreditLimit && !user.roles?.includes('system-admin') && !user.permissions.includes('sales.credit.override')) {
      throw new ForbiddenException('Confirming over the customer credit limit needs the permission sales.credit.override.');
    }
    return this.salesService.updateSalesOrder(
      user.tenantId,
      companyId,
      user.userId,
      id,
      dto,
    );
  }

  // Discount & Loyalty on an order: a reward is only added when someone picks it (a code, or a promotion from the list)
  @Get('orders/:id/eligible-programs')
  @RequirePermissions('sales.read')
  async eligiblePrograms(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.rewards.eligiblePrograms({ tenantId: user.tenantId, companyId: this.getActiveCompanyId(user), userId: user.userId }, id);
  }

  @Post('orders/:id/promo-code')
  @RequirePermissions('sales.update')
  async applyPromoCode(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ApplyPromoCodeDto,
  ) {
    return this.rewards.applyCode({ tenantId: user.tenantId, companyId: this.getActiveCompanyId(user), userId: user.userId }, id, dto.code);
  }

  @Post('orders/:id/rewards')
  @RequirePermissions('sales.update')
  async applyReward(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ApplyRewardDto,
  ) {
    return this.rewards.applyProgram({ tenantId: user.tenantId, companyId: this.getActiveCompanyId(user), userId: user.userId }, id, dto.programId);
  }

  @Delete('orders/:id/rewards/:lineId')
  @RequirePermissions('sales.update')
  async removeReward(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('lineId', new ParseUUIDPipe()) lineId: string,
  ) {
    return this.rewards.removeReward({ tenantId: user.tenantId, companyId: this.getActiveCompanyId(user), userId: user.userId }, id, lineId);
  }

  @Get('orders/:id/shipping-options')
  @RequirePermissions('sales.update')
  async shippingOptions(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Query() q: QueryShippingOptionsDto) {
    return this.shipping.options({ tenantId: user.tenantId, companyId: this.getActiveCompanyId(user), userId: user.userId }, id, q.weight);
  }

  @Post('orders/:id/shipping')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('sales.update')
  async chooseShipping(@CurrentUser() user: TenantContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ChooseShippingDto) {
    return this.shipping.choose({ tenantId: user.tenantId, companyId: this.getActiveCompanyId(user), userId: user.userId }, id, dto);
  }

  @Post('orders/:id/duplicate')
  @RequirePermissions('sales.create')
  async duplicateOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.duplicateOrder(user.tenantId, companyId, user.userId, id);
  }

  // Erasing a document is as final as cancelling it: it needs the same permission (there is no separate delete permission)
  @Delete('orders/:id')
  @RequirePermissions('sales.cancel')
  async deleteOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.deleteOrder(user.tenantId, companyId, user.userId, id);
  }

  @Post('orders/:id/mark-sent')
  @RequirePermissions('sales.update')
  async markAsSent(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.markAsSent(
      user.tenantId,
      companyId,
      user.userId,
      id,
    );
  }

  @Post('orders/:id/confirm')
  @RequirePermissions('sales.confirm')
  async confirmOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto?: ConfirmSalesOrderDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    // Confirming over the credit limit is its own permission (a system administrator holds every one, as in PermissionsGuard)
    if (dto?.overrideCreditLimit && !user.roles?.includes('system-admin') && !user.permissions.includes('sales.credit.override')) {
      throw new ForbiddenException('Confirming over the customer credit limit needs the permission sales.credit.override.');
    }
    return this.salesService.confirmOrder(
      user.tenantId,
      companyId,
      user.userId,
      id,
      Boolean(dto?.overrideCreditLimit),
    );
  }

  @Post('orders/:id/cancel')
  @RequirePermissions('sales.cancel')
  async cancelOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CancelSalesOrderDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.cancelOrder(
      user.tenantId,
      companyId,
      user.userId,
      id,
      dto,
    );
  }

  @Get('orders/:id/pdf')
  @RequirePermissions('sales.read')
  async getOrderPdf(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('type') type: 'quotation' | 'order',
    @Res() res: Response,
  ) {
    const companyId = this.getActiveCompanyId(user);
    const pdfBuffer = await this.salesService.generateOrderPdf(
      user.tenantId,
      companyId,
      id,
      type || 'quotation',
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="sales-${id}.pdf"`);
    res.end(pdfBuffer);
  }

  @Post('orders/:id/lock')
  @RequirePermissions('sales.update')
  async lockOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.lockOrder(user.tenantId, companyId, user.userId, id);
  }

  @Post('orders/:id/unlock')
  // Unlocking reopens a locked, confirmed order for edits: a sales manager's action (Odoo: Unlock is for the sales manager)
  @RequirePermissions('sales.manage')
  async unlockOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.unlockOrder(user.tenantId, companyId, user.userId, id);
  }

  @Post('orders/:id/set-to-quotation')
  @RequirePermissions('sales.update')
  async setToQuotation(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    // The same rule as PermissionsGuard: a system administrator may do everything, anyone else needs the permission itself
    const canCancel =
      Boolean(user.roles?.includes('system-admin')) ||
      user.permissions.includes('sales.cancel') ||
      user.permissions.includes('sales.manage');
    return this.salesService.setToQuotation(user.tenantId, companyId, user.userId, id, canCancel);
  }

  @Post('orders/:id/send-email')
  @RequirePermissions('sales.update')
  async sendOrderEmail(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SendOrderEmailDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.sendOrderEmail(user.tenantId, companyId, user.userId, id, dto);
  }

  @Get('orders/:id/whatsapp-share')
  @RequirePermissions('sales.read')
  async getWhatsAppShare(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.salesService.getWhatsAppShare(user.tenantId, companyId, id);
  }
}

