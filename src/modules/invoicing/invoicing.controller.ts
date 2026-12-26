import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { InvoiceDocumentType } from '@prisma/client';
import type { Response } from 'express';
import type { BulkPaymentResult } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../core/auth/decorators/require-permissions.decorator';
import { canSeeContactFinancials } from '../../core/commercial/contact-financials';
import { INVOICING_MODULE_ID } from './invoicing.constants';
import { InvoicesService, InvoicingActor } from './invoices.service';
import { CashRoundingsService } from './cash-roundings.service';
import { PaymentsService } from './payments.service';
import { BatchPaymentsService } from './batch-payments.service';
import { InvoicingRepository } from './invoicing.repository';
import { OrderInvoicingService } from './order-invoicing.service';
import { InvoicingReportsService } from './invoicing-reports.service';
import { InvoicingPdfService } from './invoicing-pdf.service';
import { EfakturService } from './efaktur.service';
import { WithholdingService } from './withholding.service';
import {
  ApplyCreditDto,
  BulkPaymentDto,
  CancelPaymentDto,
  CreateBatchPaymentDto,
  MarkSentDto,
  PaymentBlockDto,
  QueryBatchPaymentsDto,
  QueryPartnersDto,
  ReviewDto,
  UpdateBatchPaymentDto,
  UpdateDraftPaymentDto,
  CancelDto,
  CreateCreditNoteDto,
  SendInvoiceDto,
  CreateFromPurchaseOrderDto,
  CreateFromSalesOrderDto,
  CreateInvoiceDto,
  CreatePaymentJournalDto,
  ExportEfakturDto,
  QueryEfakturDto,
  UpdateEfakturDto,
  QueryInvoicesDto,
  QueryInvoiceGraphDto,
  QueryPaymentsDto,
  QueryPaymentGraphDto,
  RefundPaymentDto,
  RegisterPaymentDto,
  UpdateAccountDto,
  UpdateInvoiceDto,
  VersionDto,
  OptionalVersionDto,
  QueryAgedBalancesDto,
  QueryPartnerLedgerDto,
  QueryWithholdingCertificatesDto,
  UpdateWithholdingCertificateDto,
  CashRoundingDto,
} from './dto/invoicing.dto';

/** Rejects every invoicing request while the module is not installed for the tenant. Runs after AuthGuard. */
@Injectable()
export class InvoicingActiveGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest().user as AuthenticatedRequestUser | undefined;
    if (!user) throw new ForbiddenException('Akses ditolak: Autentikasi diperlukan');
    const inst = await this.prisma.moduleInstallation.findUnique({
      where: { tenantId_moduleId: { tenantId: user.tenantId, moduleId: INVOICING_MODULE_ID } },
      select: { status: true },
    });
    if (inst?.status !== 'INSTALLED') throw new ForbiddenException('The Invoicing module is not installed or is disabled for this tenant.');
    return true;
  }
}

function actor(user: AuthenticatedRequestUser): InvoicingActor {
  if (!user?.activeCompanyId) throw new BadRequestException('No active company was found in your session.');
  const can = (code: string) => Boolean(user.roles?.includes('system-admin') || user.permissions?.includes(code));
  return { tenantId: user.tenantId, companyId: user.activeCompanyId, userId: user.id ?? null, canPost: can('invoicing.post'), canReview: can('invoicing.manage') };
}

function sendPdf(res: Response, file: { buffer: Buffer; filename: string }) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.end(file.buffer);
}

const uuid = new ParseUUIDPipe();

@Controller('invoicing')
@UseGuards(AuthGuard, PermissionsGuard, InvoicingActiveGuard)
export class InvoicingController {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly payments: PaymentsService,
    private readonly batches: BatchPaymentsService,
    private readonly repo: InvoicingRepository,
    private readonly orders: OrderInvoicingService,
    private readonly reports: InvoicingReportsService,
    private readonly pdf: InvoicingPdfService,
    private readonly efaktur: EfakturService,
    private readonly withholding: WithholdingService,
    private readonly roundings: CashRoundingsService,
  ) {}
  @Get('overview')
  @RequirePermissions('invoicing.read')
  overview(@CurrentUser() user: AuthenticatedRequestUser) {
    return this.reports.overview(actor(user));
  }

  @Get('reports/partner-balances')
  @RequirePermissions('invoicing.reports.read')
  partnerBalances(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryAgedBalancesDto) {
    return this.reports.partnerBalances(actor(user), q.side === 'VENDOR' ? 'VENDOR' : 'CUSTOMER', q.asOf, {
      basedOn: q.basedOn,
      interval: q.interval,
      partnerIds: q.partnerIds,
      search: q.search,
    });
  }

  @Get('reports/aged-balances')
  @RequirePermissions('invoicing.reports.read')
  agedBalances(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryAgedBalancesDto) {
    return this.reports.agedBalances(actor(user), q.side === 'VENDOR' ? 'VENDOR' : 'CUSTOMER', q.asOf, {
      basedOn: q.basedOn,
      interval: q.interval,
      partnerIds: q.partnerIds,
      search: q.search,
    });
  }

  @Get('reports/partner-ledger')
  @RequirePermissions('invoicing.reports.read')
  partnerLedger(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryPartnerLedgerDto) {
    return this.reports.partnerLedger(actor(user), {
      side: q.side ?? 'ALL',
      partnerId: q.partnerId,
      partnerIds: q.partnerIds,
      journalIds: q.journalIds,
      unreconciled: q.unreconciled,
      search: q.search,
      dateFrom: q.dateFrom,
      dateTo: q.dateTo,
    });
  }
  @Get('invoices')
  @RequirePermissions('invoicing.read')
  list(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryInvoicesDto) {
    return this.invoices.list(actor(user), q);
  }

  @Get('invoices/graph')
  @RequirePermissions('invoicing.read')
  invoiceGraph(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryInvoiceGraphDto) {
    const a = actor(user);
    return this.repo.invoiceGraph(a.tenantId, a.companyId, q, q.groupBy);
  }

  @Get('documents-summary')
  @RequirePermissions('invoicing.read')
  documentsSummary(@CurrentUser() user: AuthenticatedRequestUser, @Query('type', new ParseEnumPipe(InvoiceDocumentType)) type: InvoiceDocumentType) {
    return this.invoices.documentsSummary(actor(user), type);
  }

  @Get('customers')
  @RequirePermissions('invoicing.read', 'contacts.read')
  customers(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryPartnersDto) {
    const a = actor(user);
    return this.repo.partners(a.tenantId, a.companyId, 'CUSTOMER', q);
  }

  @Get('vendors')
  @RequirePermissions('invoicing.read', 'contacts.read')
  vendors(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryPartnersDto) {
    const a = actor(user);
    return this.repo.partners(a.tenantId, a.companyId, 'VENDOR', q);
  }

  @Get('invoices/:id')
  @RequirePermissions('invoicing.read')
  get(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.invoices.get(actor(user), id);
  }

  @Post('invoices')
  @RequirePermissions('invoicing.create')
  create(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateInvoiceDto) {
    return this.invoices.create(actor(user), dto);
  }

  @Put('invoices/:id')
  @RequirePermissions('invoicing.update')
  update(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateInvoiceDto) {
    return this.invoices.update(actor(user), id, dto);
  }

  @Post('invoices/:id/post')
  @RequirePermissions('invoicing.post')
  post(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: VersionDto) {
    return this.invoices.post(actor(user), id, dto.version);
  }

  @Post('invoices/:id/cancel')
  @RequirePermissions('invoicing.cancel')
  cancel(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: CancelDto) {
    return this.invoices.cancel(actor(user), id, dto);
  }

  @Post('invoices/:id/credit-note')
  @RequirePermissions('invoicing.create')
  creditNote(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: CreateCreditNoteDto) {
    return this.invoices.createCreditNote(actor(user), id, dto ?? {});
  }

  @Post('invoices/:id/send')
  @RequirePermissions('invoicing.update')
  send(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: SendInvoiceDto) {
    return this.pdf.sendInvoice(actor(user), id, dto);
  }

  @Delete('invoices/:id')
  @RequirePermissions('invoicing.update')
  deleteDraft(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.invoices.deleteDraft(actor(user), id);
  }

  @Post('invoices/:id/duplicate')
  @RequirePermissions('invoicing.create')
  duplicate(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.invoices.duplicate(actor(user), id);
  }

  @Post('invoices/:id/reset-to-draft')
  @RequirePermissions('invoicing.cancel')
  resetToDraft(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: OptionalVersionDto) {
    return this.invoices.resetToDraft(actor(user), id, dto?.version);
  }

  /** A posted document: cancelled with reversal entries, its content goes on in a new draft */
  @Post('invoices/:id/redraft')
  @RequirePermissions('invoicing.cancel', 'invoicing.create')
  redraft(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: VersionDto) {
    return this.invoices.redraft(actor(user), id, dto.version);
  }

  @Post('invoices/:id/switch-type')
  @RequirePermissions('invoicing.update')
  switchType(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: VersionDto) {
    return this.invoices.switchType(actor(user), id, dto.version);
  }

  @Post('invoices/:id/review')
  @RequirePermissions('invoicing.manage')
  review(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: ReviewDto) {
    return this.invoices.setReviewed(actor(user), id, dto.reviewed);
  }

  @Post('invoices/:id/payment-block')
  @RequirePermissions('invoicing.post')
  paymentBlock(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: PaymentBlockDto) {
    return this.invoices.setPaymentBlocked(actor(user), id, dto.blocked);
  }

  @Get('invoices/:id/pdf')
  @RequirePermissions('invoicing.read')
  async invoicePdf(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Res() res: Response) {
    sendPdf(res, await this.pdf.invoicePdf(actor(user), id));
  }
  // e-FAKTUR CORETAX: XML for manual upload, NSFP recorded back
  @Get('efaktur')
  @RequirePermissions('invoicing.read')
  efakturList(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryEfakturDto) {
    return this.efaktur.list(actor(user), q.from, q.to);
  }

  @Post('efaktur/export')
  @RequirePermissions('invoicing.post')
  efakturExport(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: ExportEfakturDto) {
    return this.efaktur.exportXml(actor(user), dto.invoiceIds);
  }

  @Patch('invoices/:id/efaktur')
  @RequirePermissions('invoicing.post')
  efakturUpdate(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateEfakturDto) {
    return this.efaktur.update(actor(user), id, dto);
  }
  @Get('withholding-certificates')
  @RequirePermissions('invoicing.read')
  withholdingList(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryWithholdingCertificatesDto) {
    return this.withholding.list(actor(user), q);
  }

  @Get('withholding-certificates/summary')
  @RequirePermissions('invoicing.read')
  withholdingSummary(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryEfakturDto) {
    return this.withholding.summary(actor(user), q.from, q.to);
  }

  @Patch('withholding-certificates/:id')
  @RequirePermissions('invoicing.post')
  withholdingUpdate(
    @CurrentUser() user: AuthenticatedRequestUser,
    @Param('id', uuid) id: string,
    @Body() dto: UpdateWithholdingCertificateDto,
  ) {
    return this.withholding.update(actor(user), id, dto);
  }

  @Get('invoices/:id/credits')
  @RequirePermissions('invoicing.read')
  outstandingCredits(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.invoices.outstandingCredits(actor(user), id);
  }

  @Post('invoices/:id/credits')
  @RequirePermissions('invoicing.payments.register')
  applyCredit(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: ApplyCreditDto) {
    return this.invoices.applyCredit(actor(user), id, dto);
  }

  @Post('invoices/:id/credits/:allocationId/remove')
  @RequirePermissions('invoicing.payments.register')
  removeCredit(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Param('allocationId', uuid) allocationId: string) {
    return this.invoices.removeCredit(actor(user), id, allocationId);
  }
  @Get('payments')
  @RequirePermissions('invoicing.payments.read')
  listPayments(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryPaymentsDto) {
    return this.payments.list(actor(user), q);
  }

  @Get('payments/graph')
  @RequirePermissions('invoicing.payments.read')
  paymentGraph(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryPaymentGraphDto) {
    const a = actor(user);
    return this.repo.paymentGraph(a.tenantId, a.companyId, q, q.groupBy);
  }

  @Get('payments/:id')
  @RequirePermissions('invoicing.payments.read')
  getPayment(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.payments.get(actor(user), id);
  }

  @Post('payments')
  @RequirePermissions('invoicing.payments.register')
  registerPayment(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: RegisterPaymentDto) {
    return this.payments.register(actor(user), dto);
  }

  /** Several documents at once; with `createBatch` the bank payments made go into one batch */
  @Post('payments/bulk')
  @RequirePermissions('invoicing.payments.register')
  async registerPayments(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: BulkPaymentDto): Promise<BulkPaymentResult> {
    const result = await this.payments.registerMany(actor(user), dto);
    return { ...result, batch: dto.createBatch ? await this.batches.createFor(actor(user), result.payments.map((p) => p.id)) : null };
  }

  @Put('payments/:id')
  @RequirePermissions('invoicing.payments.register')
  updateDraftPayment(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateDraftPaymentDto) {
    return this.payments.updateDraft(actor(user), id, dto);
  }

  @Post('payments/:id/confirm')
  @RequirePermissions('invoicing.payments.register')
  confirmPayment(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: VersionDto) {
    return this.payments.confirm(actor(user), id, dto.version);
  }

  @Delete('payments/:id')
  @RequirePermissions('invoicing.payments.register')
  deleteDraftPayment(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.payments.deleteDraft(actor(user), id);
  }

  @Post('payments/:id/sent')
  @RequirePermissions('invoicing.payments.register')
  markPaymentSent(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: MarkSentDto) {
    return this.payments.setSent(actor(user), id, dto.sent);
  }

  @Post('payments/:id/refund')
  @RequirePermissions('invoicing.payments.register')
  refundPayment(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: RefundPaymentDto) {
    return this.payments.refund(actor(user), id, dto);
  }

  @Post('payments/:id/cancel')
  @RequirePermissions('invoicing.cancel', 'invoicing.payments.register')
  cancelPayment(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: CancelPaymentDto) {
    return this.payments.cancel(actor(user), id, dto);
  }

  @Post('payments/:id/reset-to-draft')
  @RequirePermissions('invoicing.cancel', 'invoicing.payments.register')
  resetPaymentToDraft(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: VersionDto) {
    return this.payments.resetToDraft(actor(user), id, dto.version);
  }

  @Get('payments/:id/pdf')
  @RequirePermissions('invoicing.payments.read')
  async paymentPdf(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Res() res: Response) {
    sendPdf(res, await this.pdf.paymentPdf(actor(user), id));
  }
  @Get('batch-payments')
  @RequirePermissions('invoicing.payments.read')
  listBatches(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryBatchPaymentsDto) {
    return this.batches.list(actor(user), q);
  }

  @Get('batch-payments/:id')
  @RequirePermissions('invoicing.payments.read')
  getBatch(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.batches.get(actor(user), id);
  }

  @Post('batch-payments')
  @RequirePermissions('invoicing.payments.register')
  createBatch(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreateBatchPaymentDto) {
    return this.batches.create(actor(user), dto);
  }

  @Put('batch-payments/:id')
  @RequirePermissions('invoicing.payments.register')
  updateBatch(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateBatchPaymentDto) {
    return this.batches.update(actor(user), id, dto);
  }

  @Post('batch-payments/:id/validate')
  @RequirePermissions('invoicing.payments.register')
  validateBatch(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: VersionDto) {
    return this.batches.setSent(actor(user), id, dto.version, true);
  }

  @Post('batch-payments/:id/take-back')
  @RequirePermissions('invoicing.payments.register')
  takeBackBatch(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: VersionDto) {
    return this.batches.setSent(actor(user), id, dto.version, false);
  }

  @Delete('batch-payments/:id')
  @RequirePermissions('invoicing.payments.register')
  deleteBatch(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.batches.remove(actor(user), id);
  }

  // It prints whole account numbers, which are for contacts.financial
  @Get('batch-payments/:id/pdf')
  @RequirePermissions('invoicing.payments.read', 'contacts.financial')
  async batchPdf(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Res() res: Response) {
    sendPdf(res, await this.pdf.batchPdf(actor(user), id));
  }
  @Get('integrations/sales-orders/:id')
  @RequirePermissions('invoicing.read')
  salesOrderSummary(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.orders.orderSummary(actor(user), 'sales', id);
  }

  @Post('integrations/sales-orders/:id/invoice')
  @RequirePermissions('invoicing.create')
  invoiceSalesOrder(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: CreateFromSalesOrderDto) {
    return this.orders.fromSalesOrder(actor(user), id, dto);
  }

  @Get('integrations/purchase-orders/:id')
  @RequirePermissions('invoicing.read')
  purchaseOrderSummary(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.orders.orderSummary(actor(user), 'purchase', id);
  }

  @Post('integrations/purchase-orders/:id/bill')
  @RequirePermissions('invoicing.create')
  billPurchaseOrder(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: CreateFromPurchaseOrderDto) {
    return this.orders.fromPurchaseOrder(actor(user), id, dto);
  }

  @Get('integrations/contacts/:id')
  @RequirePermissions('invoicing.read')
  async contactSummary(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    const summary = await this.orders.contactSummary(actor(user), id);
    // The credit limit is a financial detail of the contact: without contacts.financial the limit and what is left of it stay out
    // (the same rule as the contact itself; "exceeded" is only a yes/no and stays)
    if (canSeeContactFinancials(user)) return summary;
    return { ...summary, creditLimit: '0.00', availableCredit: '0.00' };
  }
  @Get('accounts')
  @RequirePermissions('invoicing.read')
  accounts(@CurrentUser() user: AuthenticatedRequestUser) {
    const mayReadLedger = user.roles.includes('system-admin') || user.permissions.some((p) => p === 'accounting.read' || p === 'accounting.reports.read');
    return this.reports.accounts(actor(user), mayReadLedger);
  }

  @Put('accounts/:id')
  @RequirePermissions('invoicing.manage')
  renameAccount(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateAccountDto) {
    const mayReadLedger = user.roles.includes('system-admin') || user.permissions.some((p) => p === 'accounting.read' || p === 'accounting.reports.read');
    return this.reports.renameAccount(actor(user), id, dto, mayReadLedger);
  }

  @Get('cash-roundings')
  @RequirePermissions('invoicing.read')
  cashRoundings(@CurrentUser() user: AuthenticatedRequestUser) {
    return this.roundings.list(actor(user));
  }

  @Get('cash-roundings/:id')
  @RequirePermissions('invoicing.read')
  cashRounding(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.roundings.get(actor(user), id);
  }

  @Post('cash-roundings')
  @RequirePermissions('invoicing.manage')
  createCashRounding(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CashRoundingDto) {
    return this.roundings.create(actor(user), dto);
  }

  @Put('cash-roundings/:id')
  @RequirePermissions('invoicing.manage')
  updateCashRounding(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string, @Body() dto: CashRoundingDto) {
    return this.roundings.update(actor(user), id, dto);
  }

  @Delete('cash-roundings/:id')
  @RequirePermissions('invoicing.manage')
  removeCashRounding(@CurrentUser() user: AuthenticatedRequestUser, @Param('id', uuid) id: string) {
    return this.roundings.remove(actor(user), id);
  }

  @Get('journals')
  @RequirePermissions('invoicing.read')
  journals(@CurrentUser() user: AuthenticatedRequestUser) {
    return this.reports.journals(actor(user));
  }

  @Post('journals')
  @RequirePermissions('invoicing.manage')
  createJournal(@CurrentUser() user: AuthenticatedRequestUser, @Body() dto: CreatePaymentJournalDto) {
    return this.reports.createPaymentJournal(actor(user), dto);
  }
}
