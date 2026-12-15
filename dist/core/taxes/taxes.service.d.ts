import { Prisma, TaxCode, TaxScope, WithholdingTaxCode } from '@prisma/client';
import type { TaxCodeDto, WithholdingTaxCodeDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateTaxCodeDto, CreateWithholdingTaxCodeDto, QueryTaxCodesDto, UpdateTaxCodeDto, UpdateWithholdingTaxCodeDto } from './dto/tax-code.dto';
type Db = PrismaService | Prisma.TransactionClient;
export interface TaxActor {
    tenantId: string;
    companyId: string;
    userId: string;
}
export { taxRuleOfLine, taxSnapshotOf, withholdingRuleOfLine } from './tax-amounts';
export declare class TaxesService {
    private readonly prisma;
    private readonly audit;
    constructor(prisma: PrismaService, audit: AuditService);
    ensureDefaults(tenantId: string, companyId: string): Promise<void>;
    ensureWithholdingDefaults(tenantId: string, companyId: string): Promise<void>;
    list(actor: TaxActor, q: QueryTaxCodesDto): Promise<TaxCodeDto[]>;
    create(actor: TaxActor, dto: CreateTaxCodeDto): Promise<TaxCodeDto>;
    update(actor: TaxActor, id: string, dto: UpdateTaxCodeDto): Promise<TaxCodeDto>;
    listWithholding(actor: TaxActor, q: QueryTaxCodesDto): Promise<WithholdingTaxCodeDto[]>;
    createWithholding(actor: TaxActor, dto: CreateWithholdingTaxCodeDto): Promise<WithholdingTaxCodeDto>;
    updateWithholding(actor: TaxActor, id: string, dto: UpdateWithholdingTaxCodeDto): Promise<WithholdingTaxCodeDto>;
    resolveForLines(db: Db, tenantId: string, companyId: string, ids: string[], scope: TaxScope): Promise<Map<string, TaxCode>>;
    resolveWithholdingForLines(db: Db, tenantId: string, companyId: string, ids: string[], scope: TaxScope): Promise<Map<string, WithholdingTaxCode>>;
    assertDefaultCode(tenantId: string, companyId: string, id: string | null | undefined, scope: TaxScope): Promise<void>;
    private isInUse;
    private isWithholdingInUse;
    private log;
}
export declare function assertWithholdingScope(taxType: string, scope: string): void;
