import { AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import { CrmLostReasonsService } from './crm-lost-reasons.service';
import type { CreateCrmLostReasonDto, UpdateCrmLostReasonDto } from '@nusa-erp/core-manifest';
export declare class CrmLostReasonsController {
    private readonly service;
    constructor(service: CrmLostReasonsService);
    list(user: AuthenticatedRequestUser, inc?: string): Promise<import("@nusa-erp/core-manifest").CrmLostReasonDto[]>;
    create(user: AuthenticatedRequestUser, dto: CreateCrmLostReasonDto): Promise<import("@nusa-erp/core-manifest").CrmLostReasonDto>;
    update(user: AuthenticatedRequestUser, id: string, dto: UpdateCrmLostReasonDto): Promise<import("@nusa-erp/core-manifest").CrmLostReasonDto>;
    delete(user: AuthenticatedRequestUser, id: string): Promise<void>;
}
