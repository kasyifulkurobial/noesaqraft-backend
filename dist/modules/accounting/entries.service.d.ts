import type { ManualEntryDetailDto, ManualEntryListItemDto, PageResult } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { LedgerService } from '../invoicing/ledger.service';
import { AccountingActor, AccountsService } from './accounts.service';
import { CreateManualEntryDto, QueryEntriesDto, ReverseEntryDto, UpdateManualEntryDto } from './dto/accounting.dto';
export declare class EntriesService {
    private readonly prisma;
    private readonly ledger;
    private readonly accounts;
    constructor(prisma: PrismaService, ledger: LedgerService, accounts: AccountsService);
    list(actor: AccountingActor, q: QueryEntriesDto): Promise<PageResult<ManualEntryListItemDto>>;
    get(actor: AccountingActor, id: string): Promise<ManualEntryDetailDto>;
    create(actor: AccountingActor, dto: CreateManualEntryDto): Promise<ManualEntryDetailDto>;
    update(actor: AccountingActor, id: string, dto: UpdateManualEntryDto): Promise<ManualEntryDetailDto>;
    post(actor: AccountingActor, id: string, version: number): Promise<ManualEntryDetailDto>;
    reverse(actor: AccountingActor, id: string, dto: ReverseEntryDto): Promise<ManualEntryDetailDto>;
    cancel(actor: AccountingActor, id: string, version: number): Promise<ManualEntryDetailDto>;
    deleteDraft(actor: AccountingActor, id: string): Promise<{
        id: string;
        deleted: true;
    }>;
    duplicate(actor: AccountingActor, id: string): Promise<ManualEntryDetailDto>;
    resetToDraft(actor: AccountingActor, id: string, version?: number): Promise<ManualEntryDetailDto>;
    private lock;
    private assertJournal;
    private buildLines;
    private totals;
    private toListDto;
}
