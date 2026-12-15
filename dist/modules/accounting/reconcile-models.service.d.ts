import type { ReconcileModelDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AccountingActor, AccountsService } from './accounts.service';
import { CreateReconcileModelDto, UpdateReconcileModelDto } from './dto/reconcile.dto';
export declare class ReconcileModelsService {
    private readonly prisma;
    private readonly accounts;
    constructor(prisma: PrismaService, accounts: AccountsService);
    list(actor: AccountingActor, includeInactive?: boolean): Promise<ReconcileModelDto[]>;
    get(actor: AccountingActor, id: string): Promise<ReconcileModelDto>;
    create(actor: AccountingActor, dto: CreateReconcileModelDto): Promise<ReconcileModelDto>;
    update(actor: AccountingActor, id: string, dto: UpdateReconcileModelDto): Promise<ReconcileModelDto>;
    private lineData;
    private assertJournal;
    private assertLines;
    private toDtos;
}
