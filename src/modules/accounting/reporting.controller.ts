import { BadRequestException, Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../../core/auth/guards/auth.guard';
import { PermissionsGuard } from '../../core/auth/guards/permissions.guard';
import { CurrentUser, type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../core/auth/decorators/require-permissions.decorator';
import { InvoicingActiveGuard } from '../invoicing/invoicing.controller';
import { InvoicingReportsService } from '../invoicing/invoicing-reports.service';
import type { AccountingActor } from './accounts.service';
import { ReportsService } from './reports.service';
import { CashFlowService } from './cash-flow.service';
import { ManagementReportsService } from './management-reports.service';
import {
  QueryAgedBalancesDto,
  QueryAgedBalancesExportDto,
  QueryPartnerLedgerDto,
  QueryPartnerLedgerExportDto,
} from '../invoicing/dto/invoicing.dto';
import { QueryAsOfDto, QueryBalanceSheetExportDto, QueryLedgerDto, QueryRangeDto, QueryReportExportDto } from './dto/accounting.dto';
import { QueryCashFlowDto, QueryInvoiceAnalysisDto, QueryInvoiceAnalysisExportDto } from './dto/analytic.dto';

function actor(user: AuthenticatedRequestUser): AccountingActor {
  if (!user?.activeCompanyId) throw new BadRequestException('No active company was found in your session.');
  return { tenantId: user.tenantId, companyId: user.activeCompanyId, userId: user.id ?? null };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function journalIds(raw?: string): string[] {
  const ids = (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (ids.some((id) => !UUID.test(id))) throw new BadRequestException('Invalid journal id');
  return ids;
}

// Each accepts the Invoicing permission or the Accounting one that did this before
const REPORTS = ['invoicing.reports.read', 'accounting.reports.read'];
const LEDGER = ['invoicing.reports.read', 'accounting.read'];

/** Financial reports: part of Invoicing > Reporting (Accounting is not needed). The URLs stay under /accounting. */
@Controller('accounting')
@UseGuards(AuthGuard, PermissionsGuard, InvoicingActiveGuard)
export class ReportingController {
  constructor(
    private readonly reports: ReportsService,
    private readonly invoicingReports: InvoicingReportsService,
    private readonly cashFlow: CashFlowService,
    private readonly management: ManagementReportsService,
  ) {}

  @Get('ledger')
  @RequireAnyPermission(...LEDGER)
  ledger(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryLedgerDto) {
    return this.reports.generalLedger(actor(user), q);
  }

  @Get('reports/trial-balance')
  @RequireAnyPermission(...REPORTS)
  trialBalance(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryRangeDto) {
    return this.reports.trialBalance(actor(user), q.dateFrom, q.dateTo, {
      compareFrom: q.compareFrom,
      compareTo: q.compareTo,
      journalIds: q.journalIds,
    });
  }

  @Get('reports/trial-balance/export')
  @RequireAnyPermission(...REPORTS)
  async trialBalanceExport(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryReportExportDto, @Res() res: Response) {
    const format = q.format === 'xlsx' ? 'xlsx' : 'pdf';
    const out = await this.reports.exportTrialBalance(actor(user), format, {
      dateFrom: q.dateFrom,
      dateTo: q.dateTo,
      compareFrom: q.compareFrom,
      compareTo: q.compareTo,
      journalIds: q.journalIds,
      rounding: q.rounding,
      hideZero: q.hideZero,
      splitColumns: q.splitColumns,
      groupByType: q.groupByType,
      search: q.search,
    });
    res.set({ 'Content-Type': out.contentType, 'Content-Disposition': `attachment; filename="${out.filename}"` });
    res.end(out.buffer);
  }

  @Get('reports/general-ledger/export')
  @RequireAnyPermission(...LEDGER)
  async generalLedgerExport(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryReportExportDto, @Res() res: Response) {
    const format = q.format === 'xlsx' ? 'xlsx' : 'pdf';
    const unfolded = (q.unfolded ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const out = await this.reports.exportGeneralLedger(actor(user), format, {
      dateFrom: q.dateFrom,
      dateTo: q.dateTo,
      journalIds: q.journalIds,
      accountId: q.accountId,
      rounding: q.rounding,
      unfoldAll: q.unfoldAll,
      hideZero: q.hideZero,
      unfolded,
      search: q.search,
    });
    res.set({ 'Content-Type': out.contentType, 'Content-Disposition': `attachment; filename="${out.filename}"` });
    res.end(out.buffer);
  }

  @Get('reports/profit-loss')
  @RequireAnyPermission(...REPORTS)
  profitLoss(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryRangeDto) {
    return this.reports.profitLoss(actor(user), q.dateFrom, q.dateTo, {
      compare: q.compare ?? false,
      compareFrom: q.compareFrom,
      compareTo: q.compareTo,
      journalIds: q.journalIds,
    });
  }

  @Get('reports/profit-loss/export')
  @RequireAnyPermission(...REPORTS)
  async profitLossExport(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryReportExportDto, @Res() res: Response) {
    const format = q.format === 'xlsx' ? 'xlsx' : 'pdf';
    const unfolded = (q.unfolded ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const out = await this.reports.exportProfitLoss(actor(user), format, {
      dateFrom: q.dateFrom,
      dateTo: q.dateTo,
      compare: q.compare,
      compareFrom: q.compareFrom,
      compareTo: q.compareTo,
      journalIds: q.journalIds,
      variant: q.variant,
      periodOrder: q.periodOrder,
      rounding: q.rounding,
      unfoldAll: q.unfoldAll,
      hideZero: q.hideZero,
      unfolded,
      search: q.search,
    });
    res.set({ 'Content-Type': out.contentType, 'Content-Disposition': `attachment; filename="${out.filename}"` });
    res.end(out.buffer);
  }

  @Get('reports/balance-sheet')
  @RequireAnyPermission(...REPORTS)
  balanceSheet(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryAsOfDto) {
    return this.reports.balanceSheet(actor(user), q.asOf, { compareAsOf: q.compareAsOf, journalIds: q.journalIds });
  }

  @Get('reports/balance-sheet/export')
  @RequireAnyPermission(...REPORTS)
  async balanceSheetExport(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryBalanceSheetExportDto, @Res() res: Response) {
    const format = q.format === 'xlsx' ? 'xlsx' : 'pdf';
    const unfolded = (q.unfolded ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const out = await this.reports.exportBalanceSheet(actor(user), format, {
      asOf: q.asOf,
      compareAsOf: q.compareAsOf,
      journalIds: q.journalIds,
      variant: q.variant,
      periodOrder: q.periodOrder,
      rounding: q.rounding,
      unfoldAll: q.unfoldAll,
      hideZero: q.hideZero,
      unfolded,
    });
    res.set({
      'Content-Type': out.contentType,
      'Content-Disposition': `attachment; filename="${out.filename}"`,
    });
    res.end(out.buffer);
  }

  @Get('reports/aged-balances')
  @RequireAnyPermission(...REPORTS)
  agedBalances(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryAgedBalancesDto) {
    return this.invoicingReports.agedBalances(actor(user), q.side === 'VENDOR' ? 'VENDOR' : 'CUSTOMER', q.asOf, {
      basedOn: q.basedOn,
      interval: q.interval,
      partnerIds: q.partnerIds,
      search: q.search,
    });
  }

  @Get('reports/aged-balances/export')
  @RequireAnyPermission(...REPORTS)
  async agedBalancesExport(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryAgedBalancesExportDto, @Res() res: Response) {
    const a = actor(user);
    const format = q.format === 'xlsx' ? 'xlsx' : 'pdf';
    const unfolded = (q.unfolded ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const dto = await this.invoicingReports.agedBalances(a, q.side === 'VENDOR' ? 'VENDOR' : 'CUSTOMER', q.asOf, {
      basedOn: q.basedOn,
      interval: q.interval,
      partnerIds: q.partnerIds,
      search: q.search,
    });
    const out = await this.management.exportAgedBalances(a, format, dto, {
      rounding: q.rounding,
      unfoldAll: q.unfoldAll,
      showAccount: q.showAccount,
      hideZero: q.hideZero,
      unfolded,
    });
    res.set({ 'Content-Type': out.contentType, 'Content-Disposition': `attachment; filename="${out.filename}"` });
    res.end(out.buffer);
  }

  @Get('reports/partner-ledger')
  @RequireAnyPermission(...REPORTS)
  partnerLedger(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryPartnerLedgerDto) {
    return this.invoicingReports.partnerLedger(actor(user), {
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

  @Get('reports/partner-ledger/export')
  @RequireAnyPermission(...REPORTS)
  async partnerLedgerExport(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryPartnerLedgerExportDto, @Res() res: Response) {
    const a = actor(user);
    const format = q.format === 'xlsx' ? 'xlsx' : 'pdf';
    const unfolded = (q.unfolded ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const dto = await this.invoicingReports.partnerLedger(a, {
      side: q.side ?? 'ALL',
      partnerId: q.partnerId,
      partnerIds: q.partnerIds,
      journalIds: q.journalIds,
      unreconciled: q.unreconciled,
      search: q.search,
      dateFrom: q.dateFrom,
      dateTo: q.dateTo,
    });
    const out = await this.reports.exportPartnerLedger(a, format, dto, {
      journalIds: q.journalIds,
      rounding: q.rounding,
      unfoldAll: q.unfoldAll,
      hideZero: q.hideZero,
      unfolded,
    });
    res.set({ 'Content-Type': out.contentType, 'Content-Disposition': `attachment; filename="${out.filename}"` });
    res.end(out.buffer);
  }

  @Get('reports/cash-flow')
  @RequireAnyPermission(...REPORTS)
  cashFlowReport(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryCashFlowDto) {
    return this.cashFlow.report(actor(user), { dateFrom: q.dateFrom, dateTo: q.dateTo, journalIds: journalIds(q.journalIds) });
  }

  @Get('reports/cash-flow/export')
  @RequireAnyPermission(...REPORTS)
  async cashFlowExport(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryCashFlowDto, @Res() res: Response) {
    const jIds = journalIds(q.journalIds);
    if (q.format === 'pdf' || q.format === 'xlsx') {
      const unfolded = (q.unfolded ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      const out = await this.cashFlow.exportReport(actor(user), q.format, {
        dateFrom: q.dateFrom,
        dateTo: q.dateTo,
        journalIds: jIds,
        rounding: q.rounding,
        unfoldAll: q.unfoldAll,
        hideZero: q.hideZero,
        unfolded,
        search: q.search,
      });
      res.set({ 'Content-Type': out.contentType, 'Content-Disposition': `attachment; filename="${out.filename}"` });
      res.end(out.buffer);
      return;
    }
    const report = await this.cashFlow.report(actor(user), { dateFrom: q.dateFrom, dateTo: q.dateTo, journalIds: jIds });
    const csv = this.cashFlow.toCsv(report);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="cash-flow-${report.dateFrom}-${report.dateTo}.csv"` });
    res.end(csv);
  }

  @Get('reports/tax')
  @RequireAnyPermission(...REPORTS)
  taxReport(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryRangeDto) {
    return this.management.taxReport(actor(user), q.dateFrom, q.dateTo, {
      compareFrom: q.compareFrom,
      compareTo: q.compareTo,
    });
  }

  @Get('reports/tax/export')
  @RequireAnyPermission(...REPORTS)
  async taxReportExport(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryReportExportDto, @Res() res: Response) {
    const format = q.format === 'xlsx' ? 'xlsx' : 'pdf';
    const unfolded = (q.unfolded ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const out = await this.management.exportTaxReport(actor(user), format, {
      dateFrom: q.dateFrom,
      dateTo: q.dateTo,
      compareFrom: q.compareFrom,
      compareTo: q.compareTo,
      grouping: q.grouping,
      periodOrder: q.periodOrder,
      rounding: q.rounding,
      unfoldAll: q.unfoldAll,
      hideZero: q.hideZero,
      unfolded,
      search: q.search,
    });
    res.set({ 'Content-Type': out.contentType, 'Content-Disposition': `attachment; filename="${out.filename}"` });
    res.end(out.buffer);
  }

  @Get('reports/invoice-analysis')
  @RequireAnyPermission(...REPORTS)
  invoiceAnalysis(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryInvoiceAnalysisDto) {
    return this.management.invoiceAnalysis(actor(user), q);
  }

  @Get('reports/invoice-analysis/export')
  @RequireAnyPermission(...REPORTS)
  async invoiceAnalysisExport(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryInvoiceAnalysisExportDto, @Res() res: Response) {
    const format = q.format === 'xlsx' ? 'xlsx' : 'pdf';
    const out = await this.management.exportInvoiceAnalysis(actor(user), format, {
      ...q,
      measure: q.measure,
      rounding: q.rounding,
    });
    res.set({ 'Content-Type': out.contentType, 'Content-Disposition': `attachment; filename="${out.filename}"` });
    res.end(out.buffer);
  }

  @Get('reports/executive-summary')
  @RequireAnyPermission(...REPORTS)
  executiveSummary(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryRangeDto) {
    return this.management.executiveSummary(actor(user), q.dateFrom, q.dateTo, {
      compareFrom: q.compareFrom,
      compareTo: q.compareTo,
    });
  }

  @Get('reports/executive-summary/export')
  @RequireAnyPermission(...REPORTS)
  async executiveSummaryExport(@CurrentUser() user: AuthenticatedRequestUser, @Query() q: QueryReportExportDto, @Res() res: Response) {
    const format = q.format === 'xlsx' ? 'xlsx' : 'pdf';
    const out = await this.management.exportExecutiveSummary(actor(user), format, {
      dateFrom: q.dateFrom,
      dateTo: q.dateTo,
      compareFrom: q.compareFrom,
      compareTo: q.compareTo,
      showComparison: Boolean(q.compare || (q.compareFrom && q.compareTo)),
      periodOrder: q.periodOrder,
      rounding: q.rounding,
      hideZero: q.hideZero,
    });
    res.set({ 'Content-Type': out.contentType, 'Content-Disposition': `attachment; filename="${out.filename}"` });
    res.end(out.buffer);
  }
}
