import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { SaveStorageCategoryDto, StorageCategoriesService } from './storage-categories.service';
export declare class StorageCategoriesController {
    private readonly categories;
    constructor(categories: StorageCategoriesService);
    list(user: AuthenticatedRequestUser, includeInactive?: string): Promise<import("@nusa-erp/core-manifest").StorageCategoryDto[]>;
    get(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").StorageCategoryDto>;
    create(user: AuthenticatedRequestUser, dto: SaveStorageCategoryDto): Promise<import("@nusa-erp/core-manifest").StorageCategoryDto>;
    update(user: AuthenticatedRequestUser, id: string, dto: SaveStorageCategoryDto): Promise<import("@nusa-erp/core-manifest").StorageCategoryDto>;
    remove(user: AuthenticatedRequestUser, id: string): Promise<{
        deleted: true;
    }>;
}
