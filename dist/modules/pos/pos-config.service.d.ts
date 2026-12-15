import type { PosPaymentMethodDto, PosRegisterDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { LedgerService } from '../invoicing/ledger.service';
import { PosActor } from './pos-access';
import { PaymentMethodDto, RegisterDto } from './dto/pos.dto';
export declare class PosConfigService {
    private readonly prisma;
    private readonly audit;
    private readonly ledger;
    constructor(prisma: PrismaService, audit: AuditService, ledger: LedgerService);
    registers(actor: PosActor, includeInactive?: boolean): Promise<PosRegisterDto[]>;
    register(actor: PosActor, id: string): Promise<PosRegisterDto>;
    createRegister(actor: PosActor, dto: RegisterDto): Promise<PosRegisterDto>;
    updateRegister(actor: PosActor, id: string, dto: RegisterDto): Promise<PosRegisterDto>;
    private assertRegisterRefs;
    paymentMethods(actor: PosActor): Promise<PosPaymentMethodDto[]>;
    createPaymentMethod(actor: PosActor, dto: PaymentMethodDto): Promise<PosPaymentMethodDto[]>;
    updatePaymentMethod(actor: PosActor, id: string, dto: PaymentMethodDto): Promise<PosPaymentMethodDto[]>;
    private assertMethodJournal;
    private ensureDefaultMethods;
    log(actor: PosActor, action: string, entityId: string | null, payload: Record<string, unknown>, entity?: string): Promise<void>;
}
