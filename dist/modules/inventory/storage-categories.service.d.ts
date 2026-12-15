import type { StorageCategoryDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import type { InventoryActor } from './stock-operations.service';
export declare class StorageCapacityDto {
    productId: string;
    quantity: number;
}
export declare class SaveStorageCategoryDto {
    name: string;
    allowNewProduct?: 'EMPTY' | 'SAME' | 'MIXED';
    isActive?: boolean;
    capacities?: StorageCapacityDto[];
}
export declare class StorageCategoriesService {
    private readonly prisma;
    private readonly audit;
    constructor(prisma: PrismaService, audit: AuditService);
    list(actor: InventoryActor, includeInactive?: boolean): Promise<StorageCategoryDto[]>;
    get(actor: InventoryActor, id: string): Promise<StorageCategoryDto>;
    create(actor: InventoryActor, dto: SaveStorageCategoryDto): Promise<StorageCategoryDto>;
    update(actor: InventoryActor, id: string, dto: SaveStorageCategoryDto): Promise<StorageCategoryDto>;
    remove(actor: InventoryActor, id: string): Promise<{
        deleted: true;
    }>;
    private checkedCapacities;
    private toDtos;
}
