import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Query,
  Body,
  UseGuards,
  BadRequestException,
  ForbiddenException,
  Res,
  ParseUUIDPipe,
} from '@nestjs/common';
import type { Response } from 'express';
import type { PurchaseBulkAction } from '@nusa-erp/core-manifest';
import { TenantContext } from '@nusa-erp/core-manifest';
import { PurchaseService } from './purchase.service.js';
import { PurchaseAgreementsService } from './purchase-agreements.service.js';
import { PurchaseAgreementStatus, PurchaseAgreementType } from '@prisma/client';
import {
  CreatePurchaseAgreementDto,
  PURCHASE_AGREEMENT_STATUSES,
  PURCHASE_AGREEMENT_TYPES,
  UpdatePurchaseAgreementDto,
} from './dto/purchase-agreement.dto.js';
import {
  CreatePurchaseOrderDto,
  UpdatePurchaseOrderDto,
  ConfirmPurchaseOrderDto,
  CancelPurchaseOrderDto,
  SendPurchaseOrderEmailDto,
  PurchaseSettingsDto,
  PurchaseBulkActionDto,
  CreateAlternativeRfqDto,
  CreateVendorProductPriceDto,
  UpdateVendorProductPriceDto,
  PurchasePivotQueryDto,
  PurchaseReportLinesQueryDto,
} from './dto/purchase.dto.js';
import { AuthGuard } from '../../core/auth/guards/auth.guard.js';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard.js';
import { ModuleActiveGuard } from '../../core/modules/module-active.guard.js';
import { CurrentUser } from '../../core/auth/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator.js';
import { PurchaseOrderInvoiceStatus, PurchaseOrderReceiptStatus, PurchaseOrderStatus } from '@prisma/client';
import { PURCHASE_SORT } from './purchase-sort.js';
import { assertFilterDate } from '../../common/document-date.js';

/** Disabling the Purchase app stops its API too, not only its menus. */
export const PurchaseActiveGuard = ModuleActiveGuard('purchase', 'Purchase');
const PURCHASE_ORDER_STATUSES: PurchaseOrderStatus[] = Object.values(PurchaseOrderStatus);
/** Longest search text of the order list (the search is a substring match on three columns, so its cost grows with the text) */
const PURCHASE_SEARCH_MAX = 100;
const PURCHASE_ANALYSIS_GROUPS = ['purchase', 'vendor', 'product', 'buyer'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuidParam(value: string | undefined, message: string): void {
  if (value !== undefined && value !== '' && !UUID_RE.test(value)) {
    throw new BadRequestException(message);
  }
}

@Controller('purchase')
@UseGuards(AuthGuard, PermissionsGuard, PurchaseActiveGuard)
export class PurchaseController {
  constructor(
    private readonly purchaseService: PurchaseService,
    private readonly agreementsService: PurchaseAgreementsService,
  ) { }

  private getActiveCompanyId(user: any): string {
    const companyId = user?.activeCompanyId || user?.companyId;
    if (!companyId) {
      throw new BadRequestException('No active company was found in your session.');
    }
    return companyId;
  }

  /**
   * The same rule as PermissionsGuard on the single-order routes: the exact permission, or the system-admin role. `purchase.manage`
   * implies nothing here, so a mass action can never do what the same action on one order refuses.
   */
  private hasPermission(user: TenantContext, code: string): boolean {
    return user.roles.includes('system-admin') || user.permissions.includes(code);
  }

  /** Approving (skipping double validation) is its own permission: purchase.manage does not imply it, as on the approve route itself */
  private canApprove(user: TenantContext): boolean {
    return this.hasPermission(user, 'purchase.approve');
  }

  @Get('kpis')
  @RequirePermissions('purchase.read')
  async getKpis(@CurrentUser() user: TenantContext) {
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.getKpis(user.tenantId, companyId);
  }

  @Get('orders')
  @RequirePermissions('purchase.read')
  async getOrders(
    @CurrentUser() user: TenantContext,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Query('vendorId') vendorId?: string,
    @Query('buyerId') buyerId?: string,
    @Query('agreementId') agreementId?: string,
    @Query('salesOrderId') salesOrderId?: string,
    @Query('priority') priority?: string,
    @Query('lateRfq') lateRfq?: string,
    @Query('notAcknowledged') notAcknowledged?: string,
    @Query('lateReceipt') lateReceipt?: string,
    @Query('search') search?: string,
    @Query('isRfq') isRfq?: string,
    @Query('receiptStatus') receiptStatus?: string,
    @Query('invoiceStatus') invoiceStatus?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortOrder') sortOrder?: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    // One value or a comma-separated list, each a known status (an unknown one is a 400, not an empty list)
    const receiptStatuses = parseStatusList(receiptStatus, Object.values(PurchaseOrderReceiptStatus), 'receiptStatus');
    const invoiceStatuses = parseStatusList(invoiceStatus, Object.values(PurchaseOrderInvoiceStatus), 'invoiceStatus');
    // An unknown status or sort key is a 400 here, not a database error further down
    if (status && !PURCHASE_ORDER_STATUSES.includes(status as PurchaseOrderStatus)) {
      throw new BadRequestException(`Invalid status "${status}". Use one of: ${PURCHASE_ORDER_STATUSES.join(', ')}`);
    }
    assertUuidParam(vendorId, 'Invalid vendor ID');
    assertUuidParam(buyerId, 'Invalid buyer ID');
    assertUuidParam(agreementId, 'Invalid purchase agreement ID');
    assertUuidParam(salesOrderId, 'Invalid sales order ID');
    if (priority !== undefined && priority !== '0' && priority !== '1') {
      throw new BadRequestException('priority must be 0 or 1');
    }
    if (search && search.length > PURCHASE_SEARCH_MAX) throw new BadRequestException(`Search text must be at most ${PURCHASE_SEARCH_MAX} characters`);
    assertFilterDate(startDate, 'startDate');
    assertFilterDate(endDate, 'endDate');
    if (sortBy && !Object.prototype.hasOwnProperty.call(PURCHASE_SORT, sortBy)) {
      throw new BadRequestException(`Cannot sort by "${sortBy}". Sort by one of: ${Object.keys(PURCHASE_SORT).join(', ')}`);
    }
    if (sortOrder && sortOrder !== 'asc' && sortOrder !== 'desc') throw new BadRequestException('sortOrder must be asc or desc');
    const pageNumber = Number.parseInt(page ?? '', 10);
    const limitNumber = Number.parseInt(limit ?? '', 10);
    return this.purchaseService.getOrders(user.tenantId, companyId, {
      page: Number.isFinite(pageNumber) && pageNumber > 0 ? pageNumber : 1,
      limit: Number.isFinite(limitNumber) && limitNumber > 0 ? limitNumber : 20,
      status: status as PurchaseOrderStatus | undefined,
      vendorId,
      buyerId,
      agreementId,
      salesOrderId,
      priority: priority !== undefined ? Number(priority) : undefined,
      lateRfq: lateRfq === 'true' ? true : undefined,
      notAcknowledged: notAcknowledged === 'true' ? true : undefined,
      lateReceipt: lateReceipt === 'true' ? true : undefined,
      search,
      isRfq: isRfq !== undefined ? isRfq === 'true' : undefined,
      receiptStatuses,
      invoiceStatuses,
      startDate,
      endDate,
      sortBy,
      sortOrder,
    });
  }

  @Post('orders')
  @RequirePermissions('purchase.create')
  async createOrder(
    @CurrentUser() user: TenantContext,
    @Body() body: CreatePurchaseOrderDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.createOrder(
      user.tenantId,
      companyId,
      user.userId,
      body,
    );
  }

  @Get('orders/:id')
  @RequirePermissions('purchase.read')
  async getOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.getOrderById(user.tenantId, companyId, id);
  }

  @Put('orders/:id')
  @RequirePermissions('purchase.update')
  async updateOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UpdatePurchaseOrderDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.updateOrder(
      user.tenantId,
      companyId,
      user.userId,
      id,
      body,
      this.canApprove(user),
    );
  }

  @Post('orders/:id/send')
  @RequirePermissions('purchase.update')
  async markAsSent(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.markAsSent(user.tenantId, companyId, user.userId, id);
  }

  @Post('orders/:id/send-email')
  @RequirePermissions('purchase.update')
  async sendOrderEmail(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SendPurchaseOrderEmailDto,
  ) {
    return this.purchaseService.sendOrderEmail(user.tenantId, this.getActiveCompanyId(user), user.userId, id, dto);
  }

  @Post('orders/:id/confirm')
  @RequirePermissions('purchase.confirm')
  async confirmOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body?: ConfirmPurchaseOrderDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.confirmOrder(user.tenantId, companyId, user.userId, id, this.canApprove(user), {
      cancelAlternatives: body?.cancelAlternatives === true,
      version: body?.version,
    });
  }

  @Post('orders/:id/approve')
  @RequirePermissions('purchase.approve')
  async approveOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.approveOrder(user.tenantId, companyId, user.userId, id);
  }

  @Post('orders/:id/lock')
  @RequirePermissions('purchase.update')
  async lockOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.purchaseService.lockOrder(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
  }

  @Post('orders/:id/unlock')
  @RequirePermissions('purchase.manage')
  async unlockOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.purchaseService.unlockOrder(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
  }

  @Post('orders/:id/acknowledge')
  @RequirePermissions('purchase.update')
  async acknowledgeOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.purchaseService.acknowledgeOrder(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
  }

  @Post('orders/:id/priority')
  @RequirePermissions('purchase.update')
  async setPriority(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { priority?: number },
  ) {
    const val = Number(body?.priority);
    if (val !== 0 && val !== 1) throw new BadRequestException('priority must be 0 or 1');
    return this.purchaseService.setOrderPriority(user.tenantId, this.getActiveCompanyId(user), user.userId, id, val);
  }

  @Post('orders/:id/reset-to-draft')
  @RequirePermissions('purchase.update')
  async resetToDraft(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.purchaseService.resetToDraft(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
  }

  @Post('orders/:id/duplicate')
  @RequirePermissions('purchase.create')
  async duplicateOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.purchaseService.duplicateOrder(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
  }

  @Delete('orders/:id')
  @RequirePermissions('purchase.cancel')
  async deleteOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.purchaseService.deleteOrder(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
  }

  /** Mass action from the list: send | confirm | approve | cancel. Per-order results; permission checked per action. */
  @Post('orders-bulk/:action')
  @RequirePermissions('purchase.read')
  async bulkAction(
    @CurrentUser() user: TenantContext,
    @Param('action') action: string,
    @Body() body: PurchaseBulkActionDto,
  ) {
    const required: Record<string, string> = {
      send: 'purchase.update',
      confirm: 'purchase.confirm',
      approve: 'purchase.approve',
      cancel: 'purchase.cancel',
    };
    const permission = required[action];
    if (!permission) throw new BadRequestException('Unknown mass action');
    if (!(action === 'approve' ? this.canApprove(user) : this.hasPermission(user, permission))) {
      throw new ForbiddenException('You do not have permission to run this action');
    }
    if (action === 'cancel' && (!body.reason || body.reason.trim().length < 3)) {
      throw new BadRequestException('The cancellation reason must be at least 3 characters');
    }
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.bulkAction(user.tenantId, companyId, user.userId, action as PurchaseBulkAction, body.ids, {
      reason: body.reason,
      canApprove: this.canApprove(user),
    });
  }

  @Get('settings')
  @RequirePermissions('purchase.read')
  async getSettings(@CurrentUser() user: TenantContext) {
    return this.purchaseService.getSettings(user.tenantId, this.getActiveCompanyId(user));
  }

  @Put('settings')
  @RequirePermissions('purchase.manage')
  async saveSettings(@CurrentUser() user: TenantContext, @Body() body: PurchaseSettingsDto) {
    return this.purchaseService.saveSettings(user.tenantId, this.getActiveCompanyId(user), user.userId, body);
  }

  /** Purchase analysis (Odoo purchase.report): groupBy purchase (monthly) | vendor | product | buyer */
  @Get('reports/analysis')
  @RequirePermissions('purchase.reports.read')
  async getAnalysis(
    @CurrentUser() user: TenantContext,
    @Query('groupBy') groupBy?: 'purchase' | 'vendor' | 'product' | 'buyer',
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    if (groupBy !== undefined && !PURCHASE_ANALYSIS_GROUPS.includes(groupBy)) {
      throw new BadRequestException(`Invalid groupBy "${groupBy}". Use one of: ${PURCHASE_ANALYSIS_GROUPS.join(', ')}`);
    }
    assertFilterDate(startDate, 'startDate');
    assertFilterDate(endDate, 'endDate');
    return this.purchaseService.getAnalysis(user.tenantId, this.getActiveCompanyId(user), { groupBy, startDate, endDate });
  }

  /** Odoo 19 purchase.report 2D Pivot / Graph aggregation */
  @Get('reports/pivot')
  @RequirePermissions('purchase.reports.read')
  async getPivotReport(
    @CurrentUser() user: TenantContext,
    @Query() query: PurchasePivotQueryDto,
  ) {
    assertFilterDate(query.dateFrom, 'dateFrom');
    assertFilterDate(query.dateTo, 'dateTo');
    return this.purchaseService.getPivotReport(user.tenantId, this.getActiveCompanyId(user), query);
  }

  /** Odoo 19 purchase.report order-line level list */
  @Get('reports/lines')
  @RequirePermissions('purchase.reports.read')
  async getReportLines(
    @CurrentUser() user: TenantContext,
    @Query() query: PurchaseReportLinesQueryDto,
  ) {
    assertFilterDate(query.dateFrom, 'dateFrom');
    assertFilterDate(query.dateTo, 'dateTo');
    return this.purchaseService.getReportLines(user.tenantId, this.getActiveCompanyId(user), query);
  }

  @Post('orders/:id/cancel')
  @RequirePermissions('purchase.cancel')
  async cancelOrder(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: CancelPurchaseOrderDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.cancelOrder(
      user.tenantId,
      companyId,
      user.userId,
      id,
      body.reason,
    );
  }

  @Get('orders/:id/pdf')
  @RequirePermissions('purchase.read')
  async getOrderPdf(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('type') type: 'rfq' | 'po',
    @Res() res: Response,
  ) {
    if (type !== undefined && type !== 'rfq' && type !== 'po') {
      throw new BadRequestException('Invalid PDF type (expected rfq or po)');
    }
    const companyId = this.getActiveCompanyId(user);
    const pdfBuffer = await this.purchaseService.generateOrderPdf(
      user.tenantId,
      companyId,
      id,
      type || 'rfq',
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="purchase-${id}.pdf"`);
    res.end(pdfBuffer);
  }

  @Get('pricelists')
  @RequirePermissions('purchase.read')
  async getVendorPrices(
    @CurrentUser() user: TenantContext,
    @Query('vendorId') vendorId?: string,
    @Query('productId') productId?: string,
  ) {
    assertUuidParam(vendorId, 'Invalid vendor ID');
    assertUuidParam(productId, 'Invalid product ID');
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.getVendorPrices(user.tenantId, companyId, {
      vendorId,
      productId,
    });
  }

  @Post('pricelists')
  @RequirePermissions('purchase.pricelists.manage')
  async createVendorPrice(
    @CurrentUser() user: TenantContext,
    @Body() body: CreateVendorProductPriceDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.createVendorPrice(user.tenantId, companyId, user.userId, body);
  }

  @Put('pricelists/:id')
  @RequirePermissions('purchase.pricelists.manage')
  async updateVendorPrice(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UpdateVendorProductPriceDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.updateVendorPrice(user.tenantId, companyId, user.userId, id, body);
  }

  @Delete('pricelists/:id')
  @RequirePermissions('purchase.pricelists.manage')
  async deleteVendorPrice(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.deleteVendorPrice(user.tenantId, companyId, user.userId, id);
  }

  @Get('pricelists/suggest')
  @RequirePermissions('purchase.read')
  async getSuggestedPrice(
    @CurrentUser() user: TenantContext,
    @Query('vendorId') vendorId: string,
    @Query('productId') productId: string,
    @Query('quantity') quantity?: string,
    @Query('uomId') uomId?: string,
    @Query('date') date?: string,
    @Query('currencyCode') currencyCode?: string,
  ) {
    if (!vendorId || !productId) {
      throw new BadRequestException('The vendorId and productId parameters are required');
    }
    assertUuidParam(vendorId, 'Invalid vendor ID');
    assertUuidParam(productId, 'Invalid product ID');
    if (uomId && !UUID_RE.test(uomId)) throw new BadRequestException('Invalid unit of measure ID');
    assertFilterDate(date, 'date');
    if (currencyCode && !/^[A-Za-z]{3,10}$/.test(currencyCode)) throw new BadRequestException('Invalid currency code');
    const companyId = this.getActiveCompanyId(user);
    const qty = quantity ? Number(quantity) : 1;
    if (!Number.isFinite(qty) || qty <= 0) throw new BadRequestException('The quantity must be a number greater than 0');
    return this.purchaseService.getSuggestedVendorPrice(
      user.tenantId,
      companyId,
      vendorId,
      productId,
      qty,
      { uomId: uomId || null, date: date ? new Date(date) : undefined, currencyCode: currencyCode?.toUpperCase() },
    );
  }

  @Post('alternatives')
  @RequirePermissions('purchase.create')
  async createAlternative(
    @CurrentUser() user: TenantContext,
    @Body() body: CreateAlternativeRfqDto,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.createAlternativeRfq(
      user.tenantId,
      companyId,
      user.userId,
      body,
    );
  }

  @Get('comparison/:alternativeGroupId')
  @RequirePermissions('purchase.read')
  async getPriceComparison(
    @CurrentUser() user: TenantContext,
    @Param('alternativeGroupId', new ParseUUIDPipe()) alternativeGroupId: string,
  ) {
    const companyId = this.getActiveCompanyId(user);
    return this.purchaseService.getPriceComparison(
      user.tenantId,
      companyId,
      alternativeGroupId,
    );
  }

  // Purchase Agreements (Odoo 19 purchase.requisition)
  @Get('agreements')
  @RequirePermissions('purchase.read')
  async listAgreements(
    @CurrentUser() user: TenantContext,
    @Query('agreementType') agreementType?: string,
    @Query('status') status?: string,
    @Query('buyerId') buyerId?: string,
    @Query('vendorId') vendorId?: string,
    @Query('isActive') isActive?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    if (agreementType && !PURCHASE_AGREEMENT_TYPES.includes(agreementType as any)) {
      throw new BadRequestException('Invalid agreementType');
    }
    if (status && !PURCHASE_AGREEMENT_STATUSES.includes(status as any)) {
      throw new BadRequestException('Invalid agreement status');
    }
    assertUuidParam(buyerId, 'Invalid buyer ID');
    assertUuidParam(vendorId, 'Invalid vendor ID');
    const pageNumber = Number.parseInt(page ?? '', 10);
    const limitNumber = Number.parseInt(limit ?? '', 10);
    return this.agreementsService.list(user.tenantId, this.getActiveCompanyId(user), {
      agreementType: agreementType as PurchaseAgreementType | undefined,
      status: status as PurchaseAgreementStatus | undefined,
      buyerId,
      vendorId,
      isActive,
      search,
      page: Number.isFinite(pageNumber) && pageNumber > 0 ? pageNumber : 1,
      limit: Number.isFinite(limitNumber) && limitNumber > 0 ? limitNumber : 20,
    });
  }

  @Post('agreements')
  @RequirePermissions('purchase.create')
  async createAgreement(
    @CurrentUser() user: TenantContext,
    @Body() body: CreatePurchaseAgreementDto,
  ) {
    return this.agreementsService.create(user.tenantId, this.getActiveCompanyId(user), user.userId, body);
  }

  @Get('agreements/:id')
  @RequirePermissions('purchase.read')
  async getAgreement(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.agreementsService.findById(user.tenantId, this.getActiveCompanyId(user), id);
  }

  @Put('agreements/:id')
  @RequirePermissions('purchase.update')
  async updateAgreement(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UpdatePurchaseAgreementDto,
  ) {
    return this.agreementsService.update(user.tenantId, this.getActiveCompanyId(user), user.userId, id, body);
  }

  @Delete('agreements/:id')
  @RequirePermissions('purchase.cancel')
  async deleteAgreement(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.agreementsService.remove(user.tenantId, this.getActiveCompanyId(user), id);
  }

  @Post('agreements/:id/confirm')
  @RequirePermissions('purchase.confirm')
  async confirmAgreement(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.agreementsService.confirm(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
  }

  @Post('agreements/:id/close')
  @RequirePermissions('purchase.update')
  async closeAgreement(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.agreementsService.close(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
  }

  @Post('agreements/:id/cancel')
  @RequirePermissions('purchase.cancel')
  async cancelAgreement(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.agreementsService.cancel(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
  }

  @Post('agreements/:id/reset-to-draft')
  @RequirePermissions('purchase.update')
  async resetAgreementToDraft(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.agreementsService.resetToDraft(user.tenantId, this.getActiveCompanyId(user), user.userId, id);
  }

  @Post('agreements/:id/quotations')
  @RequirePermissions('purchase.create')
  async createQuotationFromAgreement(
    @CurrentUser() user: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body?: { vendorId?: string },
  ) {
    assertUuidParam(body?.vendorId, 'Invalid vendor ID');
    return this.agreementsService.createQuotation(user.tenantId, this.getActiveCompanyId(user), user.userId, id, body?.vendorId);
  }
}

function parseStatusList<T extends string>(value: string | undefined, allowed: T[], name: string): T[] | undefined {
  if (!value) return undefined;
  const list = value.split(',').map((v) => v.trim()).filter(Boolean);
  const unknown = list.find((v) => !allowed.includes(v as T));
  if (unknown) throw new BadRequestException(`Invalid ${name} "${unknown}". Use one of: ${allowed.join(', ')}`);
  return list as T[];
}
