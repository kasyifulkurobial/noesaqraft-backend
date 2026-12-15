import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
type Db = Prisma.TransactionClient | PrismaService;
export interface PriceQuery {
    tenantId: string;
    companyId: string;
    registerId: string | null;
    productIds: string[];
    quantities?: Map<string, Prisma.Decimal>;
    at: Date;
}
export interface ResolvedPrice {
    price: Prisma.Decimal;
    priceListId: string;
    priceListName: string;
    rule: 'PRODUCT_FIXED' | 'PRODUCT_DISCOUNT' | 'TEMPLATE_FIXED' | 'TEMPLATE_DISCOUNT';
}
type Resolver = (db: Db, q: PriceQuery) => Promise<Map<string, ResolvedPrice>>;
export declare class PriceResolverService {
    private resolver;
    register(resolver: Resolver): void;
    resolve(db: Db, q: PriceQuery): Promise<Map<string, ResolvedPrice>>;
}
export {};
