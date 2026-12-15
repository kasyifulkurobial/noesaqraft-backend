import { FinancialAccount, FinancialJournal, Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AccountRole } from './invoicing.constants';
type Db = Prisma.TransactionClient | PrismaService;
export interface PostingLine {
    accountId: string;
    partnerId?: string | null;
    label: string;
    debit?: Prisma.Decimal;
    credit?: Prisma.Decimal;
    analyticDistribution?: Record<string, number> | null;
}
export interface PostingRequest {
    tenantId: string;
    companyId: string;
    journalId: string;
    sourceKey: string;
    date: Date;
    reference: string;
    invoiceId?: string;
    paymentId?: string;
    reversalOfId?: string;
    isReversal?: boolean;
    createdById: string | null;
    lines: PostingLine[];
}
export declare class LedgerService {
    private readonly prisma;
    constructor(prisma: PrismaService);
    ensureDefaults(tenantId: string, companyId: string, db?: Db): Promise<void>;
    assertPeriodOpen(db: Db, companyId: string, date: Date, scope?: {
        journalType?: string;
        taxed?: boolean;
    }): Promise<void>;
    assertLockDates(db: Db, companyId: string, day: Date, scope: {
        journalType?: string;
        taxed?: boolean;
    }): Promise<void>;
    assertOriginalsInOpenPeriod(db: Db, params: {
        tenantId: string;
        companyId: string;
        where: Prisma.JournalEntryWhereInput;
        what: string;
    }): Promise<void>;
    accountByRole(db: Db, companyId: string, role: AccountRole): Promise<FinancialAccount>;
    journalByCode(db: Db, companyId: string, code: string): Promise<FinancialJournal>;
    post(tx: Prisma.TransactionClient, request: PostingRequest): Promise<string>;
    private postAnalyticLines;
    lockEntries(tx: Prisma.TransactionClient, params: {
        tenantId: string;
        companyId: string;
        where: Prisma.JournalEntryWhereInput;
    }): Promise<void>;
    reverseEntries(tx: Prisma.TransactionClient, params: {
        tenantId: string;
        companyId: string;
        where: Prisma.JournalEntryWhereInput;
        reason: string;
        createdById: string | null;
        date: Date;
    }): Promise<number>;
    private nextEntryNumber;
    private createIgnoringRace;
}
export {};
