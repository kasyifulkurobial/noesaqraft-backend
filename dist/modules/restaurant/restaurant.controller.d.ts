import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { RestaurantService } from './restaurant.service';
import { AreaDto, CancelRestaurantOrderDto, CreateOrderDto, OrderLinesDto, PayOrderDto, QueryRestaurantOrdersDto, SendToKitchenDto, MergeOrderDto, SplitOrderDto, TableDto, TicketStatusDto, TransferTableDto } from './dto/restaurant.dto';
export declare const RestaurantActiveGuard: import("@nestjs/common").Type<import("@nestjs/common").CanActivate>;
type User = AuthenticatedRequestUser;
export declare class RestaurantController {
    private readonly restaurant;
    constructor(restaurant: RestaurantService);
    areas(user: User): Promise<import("@nusa-erp/core-manifest").DiningAreaDto[]>;
    createArea(user: User, dto: AreaDto): Promise<import("@nusa-erp/core-manifest").DiningAreaDto[]>;
    tables(user: User): Promise<import("@nusa-erp/core-manifest").RestaurantTableDto[]>;
    createTable(user: User, dto: TableDto): Promise<import("@nusa-erp/core-manifest").RestaurantTableDto[]>;
    updateTable(user: User, id: string, dto: TableDto): Promise<import("@nusa-erp/core-manifest").RestaurantTableDto[]>;
    list(user: User, q: QueryRestaurantOrdersDto): Promise<import("@nusa-erp/core-manifest").PageResult<import("@nusa-erp/core-manifest").RestaurantOrderListItemDto>>;
    get(user: User, id: string): Promise<import("@nusa-erp/core-manifest").RestaurantOrderDetailDto>;
    create(user: User, dto: CreateOrderDto): Promise<import("@nusa-erp/core-manifest").RestaurantOrderDetailDto>;
    setLines(user: User, id: string, dto: OrderLinesDto): Promise<import("@nusa-erp/core-manifest").RestaurantOrderDetailDto>;
    send(user: User, id: string, dto: SendToKitchenDto): Promise<import("@nusa-erp/core-manifest").RestaurantOrderDetailDto>;
    transfer(user: User, id: string, dto: TransferTableDto): Promise<import("@nusa-erp/core-manifest").RestaurantOrderDetailDto>;
    split(user: User, id: string, dto: SplitOrderDto): Promise<import("@nusa-erp/core-manifest").RestaurantSplitResultDto>;
    merge(user: User, id: string, dto: MergeOrderDto): Promise<import("@nusa-erp/core-manifest").RestaurantOrderDetailDto>;
    pay(user: User, id: string, dto: PayOrderDto): Promise<import("@nusa-erp/core-manifest").RestaurantOrderDetailDto>;
    settle(user: User, id: string): Promise<import("@nusa-erp/core-manifest").RestaurantOrderDetailDto>;
    cancel(user: User, id: string, dto: CancelRestaurantOrderDto): Promise<import("@nusa-erp/core-manifest").RestaurantOrderDetailDto>;
    kitchen(user: User): Promise<import("@nusa-erp/core-manifest").KitchenTicketDto[]>;
    ticketStatus(user: User, id: string, dto: TicketStatusDto): Promise<import("@nusa-erp/core-manifest").KitchenTicketDto>;
    forPosOrder(user: User, id: string): Promise<{
        orderId: string | null;
        orderNumber: string | null;
        ticketCount: number;
    }>;
}
export {};
