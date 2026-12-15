import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { ScrapService } from './scrap.service';
import { CreateScrapOrderDto, QueryScrapOrdersDto, ValidateScrapOrderDto } from './dto/inventory.dto';
export declare class ScrapController {
    private readonly scrapService;
    constructor(scrapService: ScrapService);
    findAll(user: AuthenticatedRequestUser, query: QueryScrapOrdersDto): Promise<import("@nusa-erp/core-manifest").PaginatedResult<import("@nusa-erp/core-manifest").ScrapOrderDto>>;
    create(user: AuthenticatedRequestUser, dto: CreateScrapOrderDto): Promise<import("@nusa-erp/core-manifest").ScrapOrderDto>;
    findById(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").ScrapOrderDto>;
    validate(user: AuthenticatedRequestUser, id: string, dto: ValidateScrapOrderDto): Promise<import("@nusa-erp/core-manifest").ScrapOrderDto>;
    cancel(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").ScrapOrderDto>;
    remove(user: AuthenticatedRequestUser, id: string): Promise<void>;
}
