import type { PaymentTermDto } from '@nusa-erp/core-manifest';
import type { CreatePaymentTermDto, UpdatePaymentTermDto } from './dto/payment-term.dto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
export interface CommercialActor {
    tenantId: string;
    companyId: string;
    userId: string;
}
export declare class PaymentTermsService {
    private readonly prisma;
    private readonly audit;
    constructor(prisma: PrismaService, audit: AuditService);
    ensureDefaults(tenantId: string, companyId: string): Promise<void>;
    list(actor: CommercialActor, includeInactive?: boolean): Promise<PaymentTermDto[]>;
    get(actor: CommercialActor, id: string): Promise<PaymentTermDto>;
    create(actor: CommercialActor, dto: CreatePaymentTermDto): Promise<PaymentTermDto>;
    update(actor: CommercialActor, id: string, dto: UpdatePaymentTermDto): Promise<PaymentTermDto>;
    delete(actor: CommercialActor, id: string): Promise<void>;
}
