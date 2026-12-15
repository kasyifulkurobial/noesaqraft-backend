import { AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import { PaymentTermsService } from './payment-terms.service';
import { CreatePaymentTermDto, UpdatePaymentTermDto } from './dto/payment-term.dto';
export declare class PaymentTermsController {
    private readonly service;
    constructor(service: PaymentTermsService);
    list(user: AuthenticatedRequestUser, includeInactive?: string): Promise<import("@nusa-erp/core-manifest").PaymentTermDto[]>;
    get(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").PaymentTermDto>;
    create(user: AuthenticatedRequestUser, dto: CreatePaymentTermDto): Promise<import("@nusa-erp/core-manifest").PaymentTermDto>;
    update(user: AuthenticatedRequestUser, id: string, dto: UpdatePaymentTermDto): Promise<import("@nusa-erp/core-manifest").PaymentTermDto>;
    delete(user: AuthenticatedRequestUser, id: string): Promise<void>;
}
