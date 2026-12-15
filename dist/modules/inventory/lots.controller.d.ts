import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { LotsService } from './lots.service';
import { LotFefoService } from './lot-fefo.service';
import { CreateLotSerialDto, QueryFefoDto, QueryLotsDto, UpdateLotSerialDto } from './dto/inventory.dto';
export declare class LotsController {
    private readonly lotsService;
    private readonly fefo;
    constructor(lotsService: LotsService, fefo: LotFefoService);
    findAll(user: AuthenticatedRequestUser, query: QueryLotsDto): Promise<import("@nusa-erp/core-manifest").PaginatedResult<import("@nusa-erp/core-manifest").LotSerialDto>>;
    suggest(user: AuthenticatedRequestUser, query: QueryFefoDto): Promise<import("@nusa-erp/core-manifest").FefoSuggestionDto>;
    assignFefo(user: AuthenticatedRequestUser, operationId: string): Promise<import("@nusa-erp/core-manifest").AssignFefoResultDto>;
    create(user: AuthenticatedRequestUser, dto: CreateLotSerialDto): Promise<import("@nusa-erp/core-manifest").LotSerialDto>;
    findById(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").LotSerialDto>;
    update(user: AuthenticatedRequestUser, id: string, dto: UpdateLotSerialDto): Promise<import("@nusa-erp/core-manifest").LotSerialDto>;
    getTraceability(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").LotTraceabilityReportDto>;
}
