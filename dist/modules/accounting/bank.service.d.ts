import type { AutoMatchResult, CreateStatementLinesResult, ImportBankCsvResult, PageResult, ReconciliationCandidateDto, StatementLineDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AccountingActor, AccountsService } from './accounts.service';
import { LedgerService } from '../invoicing/ledger.service';
import { CreateMatchDto, CreateStatementLinesDto, ImportBankCsvDto, QueryStatementLinesDto } from './dto/accounting.dto';
export declare class BankService {
    private readonly prisma;
    private readonly accounts;
    private readonly ledger;
    constructor(prisma: PrismaService, accounts: AccountsService, ledger: LedgerService);
    list(actor: AccountingActor, q: QueryStatementLinesDto): Promise<PageResult<StatementLineDto>>;
    get(actor: AccountingActor, id: string): Promise<StatementLineDto>;
    create(actor: AccountingActor, dto: CreateStatementLinesDto): Promise<CreateStatementLinesResult>;
    importCsv(actor: AccountingActor, dto: ImportBankCsvDto): Promise<ImportBankCsvResult>;
    remove(actor: AccountingActor, id: string): Promise<{
        deleted: boolean;
    }>;
    candidates(actor: AccountingActor, statementLineId: string): Promise<ReconciliationCandidateDto[]>;
    match(actor: AccountingActor, dto: CreateMatchDto): Promise<StatementLineDto>;
    applyModel(actor: AccountingActor, statementLineId: string, modelId: string): Promise<StatementLineDto>;
    autoMatch(actor: AccountingActor, journalId: string): Promise<AutoMatchResult>;
    unmatch(actor: AccountingActor, matchId: string): Promise<StatementLineDto>;
    private lockLine;
    private bankJournal;
}
