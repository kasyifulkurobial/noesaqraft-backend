import type { GarmentMatrixOrderResult, GarmentModelDetailDto, GarmentModelListItemDto, GarmentWorkOrderDetailDto, GarmentWorkOrderListItemDto, PageResult } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import type { ModuleActor } from '../../core/modules/module-active.guard';
import { SalesService } from '../sales/sales.service';
import { GarmentModelDto, MatrixOrderDto, QueryWorkOrdersDto, WorkOrderDto, WorkOrderProgressDto, WorkOrderStatusDto } from './dto/garment.dto';
export declare class GarmentService {
    private readonly prisma;
    private readonly audit;
    private readonly sales;
    constructor(prisma: PrismaService, audit: AuditService, sales: SalesService);
    models(actor: ModuleActor): Promise<GarmentModelListItemDto[]>;
    private toModelItem;
    model(actor: ModuleActor, id: string): Promise<GarmentModelDetailDto>;
    private matrix;
    createModel(actor: ModuleActor, dto: GarmentModelDto): Promise<GarmentModelDetailDto>;
    createMatrixOrder(actor: ModuleActor, modelId: string, dto: MatrixOrderDto): Promise<GarmentMatrixOrderResult>;
    private matrixResult;
    private readonly woInclude;
    private toWoItem;
    workOrders(actor: ModuleActor, q: QueryWorkOrdersDto): Promise<PageResult<GarmentWorkOrderListItemDto>>;
    workOrder(actor: ModuleActor, id: string): Promise<GarmentWorkOrderDetailDto>;
    createWorkOrder(actor: ModuleActor, dto: WorkOrderDto): Promise<GarmentWorkOrderDetailDto>;
    setStatus(actor: ModuleActor, id: string, dto: WorkOrderStatusDto): Promise<GarmentWorkOrderDetailDto>;
    progress(actor: ModuleActor, id: string, dto: WorkOrderProgressDto): Promise<GarmentWorkOrderDetailDto>;
    forSalesOrder(actor: ModuleActor, salesOrderId: string): Promise<{
        workOrderCount: number;
        model: {
            id: string;
            name: string;
        } | null;
    }>;
    private log;
}
