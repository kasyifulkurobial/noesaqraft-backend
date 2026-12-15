import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { LandedCostsService } from './landed-costs.service';
import { CreateLandedCostDto, LandedCostVersionDto, QueryEligibleOperationsDto, QueryLandedCostsDto, UpdateLandedCostDto } from './dto/landed-costs.dto';
export declare class LandedCostsController {
    private readonly landedCosts;
    constructor(landedCosts: LandedCostsService);
    findAll(user: AuthenticatedRequestUser, q: QueryLandedCostsDto): Promise<import("@nusa-erp/core-manifest").PaginatedResult<import("@nusa-erp/core-manifest").LandedCostListItemDto>>;
    eligible(user: AuthenticatedRequestUser, q: QueryEligibleOperationsDto): Promise<import("@nusa-erp/core-manifest").LandedCostEligibleOperationDto[]>;
    billStatus(user: AuthenticatedRequestUser, invoiceId: string): Promise<{
        invoiceId: string;
        eligibleLineCount: number;
        landedCosts: import("@nusa-erp/core-manifest").LandedCostListItemDto[];
    }>;
    create(user: AuthenticatedRequestUser, dto: CreateLandedCostDto): Promise<import("@nusa-erp/core-manifest").LandedCostDetailDto>;
    fromBill(user: AuthenticatedRequestUser, invoiceId: string): Promise<import("@nusa-erp/core-manifest").LandedCostDetailDto>;
    get(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").LandedCostDetailDto>;
    update(user: AuthenticatedRequestUser, id: string, dto: UpdateLandedCostDto): Promise<import("@nusa-erp/core-manifest").LandedCostDetailDto>;
    remove(user: AuthenticatedRequestUser, id: string): Promise<void>;
    compute(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").LandedCostDetailDto>;
    validate(user: AuthenticatedRequestUser, id: string, dto: LandedCostVersionDto): Promise<import("@nusa-erp/core-manifest").LandedCostDetailDto>;
    cancel(user: AuthenticatedRequestUser, id: string, dto: LandedCostVersionDto): Promise<import("@nusa-erp/core-manifest").LandedCostDetailDto>;
}
