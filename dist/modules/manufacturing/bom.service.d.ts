import { Prisma } from '@prisma/client';
import type { MrpBomDetailDto, MrpBomListItemDto, MrpBomRevisionDto, MrpWorkCenterDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import type { ModuleActor } from '../../core/modules/module-active.guard';
import { BomDto, QueryBomsDto, WorkCenterDto } from './dto/manufacturing.dto';
declare const bomInclude: {
    product: {
        select: {
            name: true;
            internalReference: true;
        };
    };
    uom: {
        select: {
            symbol: true;
        };
    };
    lines: {
        orderBy: {
            sequence: "asc";
        };
        include: {
            component: {
                select: {
                    name: true;
                    internalReference: true;
                    averageCost: true;
                    purchasePrice: true;
                    baseUom: {
                        select: {
                            conversionFactor: true;
                        };
                    };
                };
            };
            uom: {
                select: {
                    symbol: true;
                    conversionFactor: true;
                };
            };
        };
    };
    operations: {
        orderBy: {
            sequence: "asc";
        };
        include: {
            workCenter: {
                select: {
                    name: true;
                    costPerHour: true;
                };
            };
        };
    };
    byProducts: {
        orderBy: {
            sequence: "asc";
        };
        include: {
            product: {
                select: {
                    name: true;
                };
            };
            uom: {
                select: {
                    symbol: true;
                };
            };
        };
    };
    subcontractors: true;
};
type BomRow = Prisma.MrpBomGetPayload<{
    include: typeof bomInclude;
}>;
export declare function costBom(b: BomRow, kitCost?: Map<string, Prisma.Decimal>, serviceCost?: Prisma.Decimal): {
    lines: {
        l: {
            uom: {
                symbol: string;
                conversionFactor: Prisma.Decimal;
            };
            component: {
                name: string;
                internalReference: string | null;
                purchasePrice: Prisma.Decimal;
                averageCost: Prisma.Decimal;
                baseUom: {
                    conversionFactor: Prisma.Decimal;
                };
            };
        } & {
            id: string;
            sequence: number;
            quantity: Prisma.Decimal;
            uomId: string;
            bomId: string;
            componentId: string;
        };
        unitCost: Prisma.Decimal;
        lineCost: Prisma.Decimal;
        isKit: boolean;
    }[];
    operations: {
        o: {
            workCenter: {
                name: string;
                costPerHour: Prisma.Decimal;
            };
        } & {
            id: string;
            name: string;
            sequence: number;
            bomId: string;
            minutes: Prisma.Decimal;
            workCenterId: string;
        };
        cost: Prisma.Decimal;
    }[];
    materialCost: Prisma.Decimal;
    laborCost: Prisma.Decimal;
    totalCost: Prisma.Decimal;
    unitCost: Prisma.Decimal;
};
export declare class BomService {
    private readonly prisma;
    private readonly audit;
    constructor(prisma: PrismaService, audit: AuditService);
    workCenters(actor: ModuleActor, includeInactive?: boolean): Promise<MrpWorkCenterDto[]>;
    saveWorkCenter(actor: ModuleActor, id: string | null, dto: WorkCenterDto): Promise<MrpWorkCenterDto>;
    list(actor: ModuleActor, q: QueryBomsDto): Promise<MrpBomListItemDto[]>;
    get(actor: ModuleActor, id: string): Promise<MrpBomDetailDto>;
    private vendorPrices;
    private kitCosts;
    private toDetail;
    private assertNoKitLoop;
    private validate;
    revisions(actor: ModuleActor, id: string): Promise<MrpBomRevisionDto[]>;
    restore(actor: ModuleActor, id: string, revisionId: string): Promise<MrpBomDetailDto>;
    save(actor: ModuleActor, id: string | null, dto: BomDto): Promise<MrpBomDetailDto>;
}
export {};
