import type { BarcodeLookupResultDto, ProductPackagingDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { CreateProductPackagingDto, UpdateProductPackagingDto } from './dto/product-packaging.dto';
export declare class ProductPackagingsService {
    private readonly prisma;
    private readonly audit;
    private readonly logger;
    constructor(prisma: PrismaService, audit: AuditService);
    findByProductId(tenantId: string, companyId: string, productId: string): Promise<ProductPackagingDto[]>;
    findById(tenantId: string, companyId: string, id: string): Promise<ProductPackagingDto>;
    create(tenantId: string, companyId: string, userId: string | null, productId: string, dto: CreateProductPackagingDto): Promise<ProductPackagingDto>;
    update(tenantId: string, companyId: string, userId: string | null, id: string, dto: UpdateProductPackagingDto): Promise<ProductPackagingDto>;
    delete(tenantId: string, companyId: string, userId: string | null, id: string): Promise<{
        success: boolean;
        message: string;
    }>;
    lookupBarcode(tenantId: string, companyId: string, barcode: string): Promise<BarcodeLookupResultDto>;
    private toDto;
}
