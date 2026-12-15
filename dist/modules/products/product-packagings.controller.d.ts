import { TenantContext } from '@nusa-erp/core-manifest';
import { ProductPackagingsService } from './product-packagings.service';
import { CreateProductPackagingDto, UpdateProductPackagingDto } from './dto/product-packaging.dto';
export declare const ProductPackagingsActiveGuard: import("@nestjs/common").Type<import("@nestjs/common").CanActivate>;
export declare class ProductPackagingsController {
    private readonly packagingService;
    constructor(packagingService: ProductPackagingsService);
    private getActiveCompanyId;
    lookupBarcode(user: TenantContext, barcode: string): Promise<import("@nusa-erp/core-manifest").BarcodeLookupResultDto>;
    findByProductId(user: TenantContext, productId: string): Promise<import("@nusa-erp/core-manifest").ProductPackagingDto[]>;
    create(user: TenantContext, productId: string, dto: CreateProductPackagingDto): Promise<import("@nusa-erp/core-manifest").ProductPackagingDto>;
    findById(user: TenantContext, id: string): Promise<import("@nusa-erp/core-manifest").ProductPackagingDto>;
    update(user: TenantContext, id: string, dto: UpdateProductPackagingDto): Promise<import("@nusa-erp/core-manifest").ProductPackagingDto>;
    delete(user: TenantContext, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
}
