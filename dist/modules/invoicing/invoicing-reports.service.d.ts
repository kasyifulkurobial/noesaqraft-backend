import type { AgedPartnerBalanceDto, FinancialAccountDto, FinancialJournalDto, InvoicingOverviewDto, PartnerBalanceRowDto, PartnerLedgerDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { InvoicingRepository } from './invoicing.repository';
import { LedgerService } from './ledger.service';
import { InvoicingActor } from './invoices.service';
import { CreatePaymentJournalDto, UpdateAccountDto } from './dto/invoicing.dto';
export declare class InvoicingReportsService {
    private readonly prisma;
    private readonly audit;
    private readonly repo;
    private readonly ledger;
    constructor(prisma: PrismaService, audit: AuditService, repo: InvoicingRepository, ledger: LedgerService);
    overview(actor: InvoicingActor): Promise<InvoicingOverviewDto>;
    partnerBalances(actor: InvoicingActor, side: 'CUSTOMER' | 'VENDOR', asOf?: string): Promise<PartnerBalanceRowDto[]>;
    agedBalances(actor: InvoicingActor, side: 'CUSTOMER' | 'VENDOR', asOf?: string): Promise<AgedPartnerBalanceDto>;
    partnerLedger(actor: InvoicingActor, q: {
        side?: 'CUSTOMER' | 'VENDOR' | 'ALL';
        partnerId?: string;
        dateFrom?: string;
        dateTo?: string;
    }): Promise<PartnerLedgerDto>;
    accounts(actor: InvoicingActor, withBalance?: boolean): Promise<FinancialAccountDto[]>;
    journals(actor: InvoicingActor): Promise<FinancialJournalDto[]>;
    createPaymentJournal(actor: InvoicingActor, dto: CreatePaymentJournalDto): Promise<FinancialJournalDto[]>;
    renameAccount(actor: InvoicingActor, id: string, dto: UpdateAccountDto, withBalance?: boolean): Promise<FinancialAccountDto[]>;
}
