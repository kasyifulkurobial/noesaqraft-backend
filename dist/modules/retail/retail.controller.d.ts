import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RetailService } from './retail.service';
import { PriceListDto, RetailCatalogQueryDto } from './dto/retail.dto';
export declare const RetailActiveGuard: import("@nestjs/common").Type<import("@nestjs/common").CanActivate>;
type User = AuthenticatedRequestUser;
export declare class RetailController {
    private readonly retail;
    constructor(retail: RetailService);
    catalog(user: User, q: RetailCatalogQueryDto): Promise<import("@nusa-erp/core-manifest").RetailCatalogItemDto[]>;
    lookup(user: User, code: string, registerId?: string): Promise<import("@nusa-erp/core-manifest").RetailCatalogItemDto>;
    pricePreview(user: User, productId: string, registerId?: string): Promise<import("@nusa-erp/core-manifest").ResolvedPriceDto>;
    priceLists(user: User): Promise<import("@nusa-erp/core-manifest").PriceListDto[]>;
    priceList(user: User, id: string): Promise<import("@nusa-erp/core-manifest").PriceListDto>;
    createPriceList(user: User, dto: PriceListDto): Promise<import("@nusa-erp/core-manifest").PriceListDto>;
    updatePriceList(user: User, id: string, dto: PriceListDto): Promise<import("@nusa-erp/core-manifest").PriceListDto>;
}
export {};
