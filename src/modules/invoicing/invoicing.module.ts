import { MailService } from '../../common/mail/mail.service';
import { JournalMailService } from './journal-mail.service';
import { CompaniesModule } from '../../core/companies/companies.module';
import { TaxesModule } from '../../core/taxes/taxes.module';
import { Module } from '@nestjs/common';
import { PdfService } from '../../common/pdf/pdf.service';
import { InvoicingActiveGuard, InvoicingController } from './invoicing.controller';
import { InvoicingRepository } from './invoicing.repository';
import { LedgerService } from './ledger.service';
import { InvoicesService } from './invoices.service';
import { CashRoundingsService } from './cash-roundings.service';
import { OrderQuantitiesService } from './order-quantities.service';
import { OrderInvoicingService } from './order-invoicing.service';
import { PaymentsService } from './payments.service';
import { InvoicingReportsService } from './invoicing-reports.service';
import { InvoicingPdfService } from './invoicing-pdf.service';
import { EfakturService } from './efaktur.service';
import { WithholdingService } from './withholding.service';
import { OrderCancelGuardService } from './order-cancel-guard.service';
import { CreditLimitGuardService } from './credit-limit-guard.service';
import { OrderStatusListener } from './order-status.listener';
import { BatchPaymentsService } from './batch-payments.service';
import { AutoPostScheduler } from './auto-post.scheduler';
import { DeferralsService } from './deferrals.service';

// PrismaModule and AuditModule are global
@Module({
  imports: [CompaniesModule, TaxesModule],
  controllers: [InvoicingController],
  providers: [
    InvoicingActiveGuard,
    InvoicingRepository,
    LedgerService,
    InvoicesService,
    CashRoundingsService,
    OrderQuantitiesService,
    OrderInvoicingService,
    PaymentsService,
    BatchPaymentsService,
    AutoPostScheduler,
    DeferralsService,
    InvoicingReportsService,
    InvoicingPdfService,
    EfakturService,
    WithholdingService,
    OrderCancelGuardService,
    CreditLimitGuardService,
    OrderStatusListener,
    PdfService,
    MailService,
    JournalMailService,
  ],
  // Shared ledger infrastructure for the Accounting module (no second ledger)
  exports: [LedgerService, OrderQuantitiesService, OrderInvoicingService, InvoicingRepository, InvoicingReportsService, InvoicingPdfService],
})
export class InvoicingModule {}
