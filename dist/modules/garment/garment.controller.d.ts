import { PrismaService } from '../../core/prisma/prisma.service';
import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { GarmentService } from './garment.service';
import { GarmentModelDto, MatrixOrderDto, QueryWorkOrdersDto, WorkOrderDto, WorkOrderProgressDto, WorkOrderStatusDto } from './dto/garment.dto';
export declare const GarmentActiveGuard: import("@nestjs/common").Type<import("@nestjs/common").CanActivate>;
type User = AuthenticatedRequestUser;
export declare class GarmentController {
    private readonly garment;
    private readonly prisma;
    constructor(garment: GarmentService, prisma: PrismaService);
    models(user: User): Promise<import("@nusa-erp/core-manifest").GarmentModelListItemDto[]>;
    model(user: User, id: string): Promise<import("@nusa-erp/core-manifest").GarmentModelDetailDto>;
    createModel(user: User, dto: GarmentModelDto): Promise<import("@nusa-erp/core-manifest").GarmentModelDetailDto>;
    matrixOrder(user: User, id: string, dto: MatrixOrderDto): Promise<import("@nusa-erp/core-manifest").GarmentMatrixOrderResult>;
    workOrders(user: User, q: QueryWorkOrdersDto): Promise<import("@nusa-erp/core-manifest").PageResult<import("@nusa-erp/core-manifest").GarmentWorkOrderListItemDto>>;
    workOrder(user: User, id: string): Promise<import("@nusa-erp/core-manifest").GarmentWorkOrderDetailDto>;
    createWorkOrder(user: User, dto: WorkOrderDto): Promise<import("@nusa-erp/core-manifest").GarmentWorkOrderDetailDto>;
    status(user: User, id: string, dto: WorkOrderStatusDto): Promise<import("@nusa-erp/core-manifest").GarmentWorkOrderDetailDto>;
    progress(user: User, id: string, dto: WorkOrderProgressDto): Promise<import("@nusa-erp/core-manifest").GarmentWorkOrderDetailDto>;
    users(user: User): Promise<import("@nusa-erp/core-manifest").CompanyUserDto[]>;
    forSalesOrder(user: User, id: string): Promise<{
        workOrderCount: number;
        model: {
            id: string;
            name: string;
        } | null;
    }>;
}
export {};
