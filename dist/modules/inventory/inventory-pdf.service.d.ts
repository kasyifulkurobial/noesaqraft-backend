import { PrismaService } from '../../core/prisma/prisma.service';
import { CompanyProfileService } from '../../core/companies/company-profile.service';
import { StockOperationsService } from './stock-operations.service';
import type { InventoryActor } from './inventory-access';
export type StockOperationPdfFormat = 'delivery' | 'picking';
export declare class InventoryPdfService {
    private readonly prisma;
    private readonly companyProfile;
    private readonly operations;
    constructor(prisma: PrismaService, companyProfile: CompanyProfileService, operations: StockOperationsService);
    operationPdf(actor: InventoryActor, id: string, requestedFormat?: string): Promise<{
        buffer: Buffer;
        filename: string;
    }>;
    private renderPdf;
}
