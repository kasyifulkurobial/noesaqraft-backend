import type { Response } from 'express';
import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { CashFlowService } from './cash-flow.service';
import { QueryCashFlowDto } from './dto/analytic.dto';
export declare class CashFlowController {
    private readonly cashFlow;
    constructor(cashFlow: CashFlowService);
    report(user: AuthenticatedRequestUser, q: QueryCashFlowDto): Promise<import("@nusa-erp/core-manifest").CashFlowReportDto>;
    export(user: AuthenticatedRequestUser, q: QueryCashFlowDto, res: Response): Promise<void>;
}
