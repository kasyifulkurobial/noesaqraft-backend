import { Prisma } from '@prisma/client';
import type { AccountDto, AccountingPeriodDto, JournalConfigDto, LockDatesDto, StarterChartResult } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { LedgerService } from '../invoicing/ledger.service';
import { CreateAccountDto, CreatePeriodDto, QueryAccountsDto, UpdateAccountDto, UpdateJournalDto } from './dto/accounting.dto';
import { UpdateLockDatesDto } from './dto/reconcile.dto';
export interface AccountingActor {
    tenantId: string;
    companyId: string;
    userId: string | null;
}
export declare class AccountsService {
    private readonly prisma;
    private readonly audit;
    private readonly ledger;
    constructor(prisma: PrismaService, audit: AuditService, ledger: LedgerService);
    list(actor: AccountingActor, q?: QueryAccountsDto): Promise<AccountDto[]>;
    get(actor: AccountingActor, id: string): Promise<AccountDto>;
    create(actor: AccountingActor, dto: CreateAccountDto): Promise<AccountDto>;
    update(actor: AccountingActor, id: string, dto: UpdateAccountDto): Promise<AccountDto>;
    installStarterChart(actor: AccountingActor): Promise<StarterChartResult>;
    journals(actor: AccountingActor): Promise<JournalConfigDto[]>;
    updateJournal(actor: AccountingActor, id: string, dto: UpdateJournalDto): Promise<JournalConfigDto[]>;
    lockDates(actor: AccountingActor): Promise<LockDatesDto>;
    setLockDates(actor: AccountingActor, dto: UpdateLockDatesDto): Promise<LockDatesDto>;
    periods(actor: AccountingActor): Promise<AccountingPeriodDto[]>;
    createPeriod(actor: AccountingActor, dto: CreatePeriodDto): Promise<AccountingPeriodDto[]>;
    setPeriodStatus(actor: AccountingActor, id: string, status: 'OPEN' | 'LOCKED', reason?: string): Promise<AccountingPeriodDto[]>;
    private validGroup;
    private assertParent;
    private assertNoCycle;
    log(actor: AccountingActor, action: string, entityId: string | null, payload: Record<string, unknown>): Promise<void>;
    logIn(tx: Prisma.TransactionClient, actor: AccountingActor, action: string, entityId: string | null, payload: Record<string, unknown>): Promise<void>;
}
export declare function addDays(d: Date, days: number): Date;
