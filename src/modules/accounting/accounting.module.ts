import { Module } from '@nestjs/common';
import { InvoicingModule } from '../invoicing/invoicing.module';
import { CompaniesModule } from '../../core/companies/companies.module';
import { PdfService } from '../../common/pdf/pdf.service';
import { AccountingActiveGuard, AccountingController } from './accounting.controller';
import { AccountsService } from './accounts.service';
import { EntriesService } from './entries.service';
import { ReportsService } from './reports.service';
import { BankService } from './bank.service';
import { ReconcileModelsService } from './reconcile-models.service';
import { MatchingService } from './matching.service';
import { AnalyticController } from './analytic.controller';
import { FollowUpsController } from './follow-ups.controller';
import { ReportingController } from './reporting.controller';
import { ManagementReportsService } from './management-reports.service';
import { CashFlowService } from './cash-flow.service';
import { AnalyticService } from './analytic.service';
import { FollowUpsService } from './follow-ups.service';
import { MailService } from '../../common/mail/mail.service';
import { FollowUpScheduler } from './follow-up.scheduler';
import { CollaborationModule } from '../../core/collaboration/collaboration.module';

// Builds on the Invoicing ledger (LedgerService, OrderQuantitiesService); never the other way round
@Module({
  imports: [InvoicingModule, CompaniesModule, CollaborationModule],
  controllers: [AccountingController, AnalyticController, FollowUpsController, ReportingController],
  providers: [AccountingActiveGuard, AccountsService, EntriesService, ReportsService, BankService, ReconcileModelsService, MatchingService, AnalyticService, FollowUpsService, FollowUpScheduler, CashFlowService, ManagementReportsService, MailService, PdfService],
})
export class AccountingModule {}
