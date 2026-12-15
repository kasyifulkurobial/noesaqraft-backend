import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { ReorderingRulesService } from './reordering-rules.service';
import { CreateReorderingRuleDto, QueryReorderingRulesDto, RunReplenishmentDto, UpdateReorderingRuleDto } from './dto/inventory.dto';
export declare class ReorderingRulesController {
    private readonly reorderingRulesService;
    constructor(reorderingRulesService: ReorderingRulesService);
    findAll(user: AuthenticatedRequestUser, query: QueryReorderingRulesDto): Promise<import("@nusa-erp/core-manifest").PaginatedResult<import("@nusa-erp/core-manifest").ReorderingRuleDto>>;
    create(user: AuthenticatedRequestUser, dto: CreateReorderingRuleDto): Promise<import("@nusa-erp/core-manifest").ReorderingRuleDto>;
    findById(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").ReorderingRuleDto>;
    update(user: AuthenticatedRequestUser, id: string, dto: UpdateReorderingRuleDto): Promise<import("@nusa-erp/core-manifest").ReorderingRuleDto>;
    remove(user: AuthenticatedRequestUser, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
    getReplenishmentSuggestions(user: AuthenticatedRequestUser): Promise<import("@nusa-erp/core-manifest").ReplenishmentSuggestionDto[]>;
    runReplenishment(user: AuthenticatedRequestUser, dto: RunReplenishmentDto): Promise<import("@nusa-erp/core-manifest").RunReplenishmentResultDto>;
}
