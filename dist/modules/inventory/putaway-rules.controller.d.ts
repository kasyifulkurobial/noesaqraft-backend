import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { PutawayRulesService } from './putaway-rules.service';
import { CreatePutawayRuleDto, QueryPutawayRulesDto, UpdatePutawayRuleDto } from './dto/putaway.dto';
export declare class PutawayRulesController {
    private readonly rules;
    constructor(rules: PutawayRulesService);
    list(user: AuthenticatedRequestUser, q: QueryPutawayRulesDto): Promise<import("@nusa-erp/core-manifest").PaginatedResult<import("@nusa-erp/core-manifest").PutawayRuleDto>>;
    get(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").PutawayRuleDto>;
    create(user: AuthenticatedRequestUser, dto: CreatePutawayRuleDto): Promise<import("@nusa-erp/core-manifest").PutawayRuleDto>;
    update(user: AuthenticatedRequestUser, id: string, dto: UpdatePutawayRuleDto): Promise<import("@nusa-erp/core-manifest").PutawayRuleDto>;
    remove(user: AuthenticatedRequestUser, id: string): Promise<{
        deleted: true;
    }>;
}
