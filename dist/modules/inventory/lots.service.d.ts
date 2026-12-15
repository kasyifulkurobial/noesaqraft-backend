import type { LotSerialDto, LotTraceabilityReportDto, PaginatedResult } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import type { InventoryActor } from './inventory-access';
import { CreateLotSerialDto, QueryLotsDto, UpdateLotSerialDto } from './dto/inventory.dto';
export declare class LotsService {
    private readonly prisma;
    private readonly audit;
    constructor(prisma: PrismaService, audit: AuditService);
    findAll(actor: InventoryActor, q: QueryLotsDto): Promise<PaginatedResult<LotSerialDto>>;
    findById(actor: InventoryActor, id: string): Promise<LotSerialDto>;
    getTraceability(actor: InventoryActor, id: string): Promise<LotTraceabilityReportDto>;
    create(actor: InventoryActor, dto: CreateLotSerialDto): Promise<LotSerialDto>;
    update(actor: InventoryActor, id: string, dto: UpdateLotSerialDto): Promise<LotSerialDto>;
}
